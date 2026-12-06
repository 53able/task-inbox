// 1回の「通知を取得」: Pi のエージェントにブラウザの道具を渡して読み取らせ、報告を検証して通知にする。
// モデルと呼び出し方(サブスクリプションの認証込み)は外から渡す。

import { Agent, type StreamFn } from "@earendil-works/pi-agent-core";
import type { FetchFailureCode, SiteFetchDiagnostic } from "../../src/browser-fetch-contract.ts";
import type { ObserveSite } from "./api.ts";
import { observeAiCalls } from "./ai-observation.ts";
import { type Browser, BrowserError } from "./browser.ts";
import { CALENDAR_WINDOW_MS } from "./calendar-window.ts";
import { copyAiModel, DIAGNOSTIC_TOOLS } from "./diagnostics.ts";
import { AgentRunError, type FetchResult, ModelUnavailableError } from "./errors.ts";
import { SITE, SITES, type Site } from "./sites.ts";
import { createBrowserTools, PROMPT_VERSION, systemPrompt } from "./tools.ts";
import { reportedToNotices } from "./to-notice.ts";

/** エージェントに渡すモデル(Pi のモデル定義) */
export type AgentModel = Parameters<StreamFn>[0];

/**
 * 使えるモデル(available)から取得に使うモデルを選ぶ。名前は「provider/id」。
 * 指定(wanted)があればそれだけを探し、なければ失敗にする。指定がなければ preferred の順に探し、どれもなければ先頭を使う
 */
export function pickModel<M extends { provider: string; id: string }>(available: readonly M[], wanted: string | undefined, preferred: readonly string[]): M {
  const names = wanted ? [wanted] : preferred;
  const model = names.map((w) => available.find((m) => `${m.provider}/${m.id}` === w)).find(Boolean) ?? (wanted ? undefined : available[0]);
  if (!model) throw new ModelUnavailableError(wanted ? `モデル ${wanted} を使えません` : "Pi で使えるモデルがありません");
  return model;
}

/** 例: 2026-12-06 09:30(土) Asia/Tokyo */
function localTime(t: number): string {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const f = new Intl.DateTimeFormat("ja-JP", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false });
  return `${f.format(new Date(t))} ${tz}`;
}

export interface RunOptions {
  browser: Browser;
  model: AgentModel;
  configuredModel?: string;
  streamFn: StreamFn;
  now?: () => number;
  /** 並列サイト間で共有する取得開始時刻。 */
  referenceAt?: number;
  /** 取得するサイト(既定は全部) */
  sites?: readonly Site[];
  /** 全体の制限時間(既定はサイト数から決める) */
  timeoutMs?: number;
  /** 道具を呼べる回数の上限(ページを延々とスクロールさせない。既定はサイト数から決める) */
  maxToolCalls?: number;
  observeSite?: ObserveSite;
}

function failureCode(err: unknown): FetchFailureCode {
  return err instanceof BrowserError || err instanceof AgentRunError ? err.code : "internal_error";
}

export async function runBrowserAgent(o: RunOptions): Promise<FetchResult> {
  const started = performance.now();
  const now = o.now ?? Date.now;
  const referenceAt = o.referenceAt ?? now();
  const sites = o.sites?.length ? o.sites : SITES;
  // 1サイトにつき 開く・読み直す・スクロール数回 + 報告
  const maxToolCalls = o.maxToolCalls ?? 4 + sites.length * 4;
  const { tools, collected } = createBrowserTools(o.browser, sites);
  const toolCalls: SiteFetchDiagnostic["toolCalls"] = {};
  const exclusions = new Map<Site, SiteFetchDiagnostic["excludedCounts"]>();
  const ai = observeAiCalls(o.streamFn, now, o.configuredModel);
  let calls = 0;
  let blocked = 0;
  const agent = new Agent({
    initialState: { systemPrompt: systemPrompt(sites), model: o.model, thinkingLevel: "low", tools },
    streamFn: ai.streamFn,
    toolExecution: "sequential",
    beforeToolCall: async ({ toolCall, assistantMessage }) => {
      calls++;
      const name = DIAGNOSTIC_TOOLS.find((tool) => tool === toolCall.name);
      if (name) toolCalls[name] = (toolCalls[name] ?? 0) + 1;
      // 同じ返答に報告があれば、報告以外は実行せずに終える(報告より前に並んでいても)
      if (toolCall.name !== "report_notices" && assistantMessage.content.some((c) => c.type === "toolCall" && c.name === "report_notices")) {
        return { block: true, reason: "報告と同時に呼ばれたため実行しません。", terminate: true };
      }
      // 上限を超えたら報告だけを受け付ける。それでも他の道具を呼び続けるなら、そこで打ち切る
      if (calls > maxToolCalls && toolCall.name !== "report_notices") {
        blocked++;
        return { block: true, reason: "道具を使える回数の上限に達しました。読めた分だけで report_notices を呼んでください。", terminate: blocked >= 2 };
      }
      return undefined;
    },
    // 報告を受け取ったら、同じ返答で他の道具を呼んでいても終える
    afterToolCall: async () => (collected.reported ? { terminate: true } : undefined),
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    agent.abort();
  }, o.timeoutMs ?? 90_000 + sites.length * 60_000);
  let notices: FetchResult["notices"] = [];
  let failure: FetchFailureCode | undefined;
  try {
    try {
      const calendarWindow = sites.includes("calendar")
        ? ` カレンダーの取得範囲は ${new Date(referenceAt).toISOString()} から ${new Date(referenceAt + CALENDAR_WINDOW_MS).toISOString()} までです。`
        : "";
      await agent.prompt(`いまは ${localTime(referenceAt)} です。${sites.map((s) => SITE[s].label).join("・")} の通知を読み取って報告してください。${calendarWindow}`);
    } finally {
      clearTimeout(timer);
      await o.browser.close();
    }
    // 報告が成立していれば、直後の時間切れでは捨てない
    if (timedOut && !collected.reported) throw new AgentRunError("timeout");
    if (collected.browserError && Object.values(collected.status).every((s) => s === "not_read")) throw collected.browserError;
    if (!collected.reported) {
      if (agent.state.errorMessage) throw new AgentRunError("model_failed");
      throw new AgentRunError(blocked > 0 ? "too_many_steps" : "no_report");
    }
    notices = reportedToNotices(collected.reported, {
      now: now(),
      referenceAt,
      fallbackUrl: collected.lastUrl,
      seenLinks: collected.seenLinks,
      readSites: new Set(sites.filter((s) => collected.status[s] === "ok")),
      onExclude(site, reason) {
        const counts = exclusions.get(site) ?? {};
        counts[reason] = (counts[reason] ?? 0) + 1;
        exclusions.set(site, counts);
      },
    });
    return { notices, sites: collected.status };
  } catch (err) {
    failure = failureCode(err);
    throw err;
  } finally {
    const durationMs = Math.round(performance.now() - started);
    for (const site of sites) {
      const status = collected.status[site];
      const siteError = collected.siteErrors[site];
      const siteFailure = status === "login_required" ? status : siteError ? failureCode(siteError) : undefined;
      const reason = failure ?? siteFailure ?? (status === "not_read" ? "target_not_read" : undefined);
      o.observeSite?.(site, {
        durationMs,
        coverage: collected.coverage[site] ?? "not_read",
        outcome: !reason && status === "ok" ? "completed" : "failed",
        failure: reason,
        toolCalls,
        reportedCount: collected.reported?.filter((item) => item.site === site).length ?? null,
        acceptedCount: notices.filter((notice) => notice.source === site).length,
        excludedCounts: exclusions.get(site) ?? {},
        model: copyAiModel(o.model) ?? undefined,
        ai: ai.diagnostic,
        promptVersion: PROMPT_VERSION,
      });
    }
  }
}
