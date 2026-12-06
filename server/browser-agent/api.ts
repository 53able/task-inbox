// ブラウザ向けの API(/api/browser/*)。「通知を取得」を受けて1回分の読み取りを走らせ、結果を返す。HTTP サーバーの種類に依存しない。

import type { BriefErrorCode, BriefResponse, BriefResult, FetchDiagnostic, FetchErrorCode, FetchFailureCode, FetchResponse, ModelListResponse, SiteFetchDiagnostic } from "../../src/browser-fetch-contract.ts";
import { type ApiRequest, type ApiResponse, guard, json } from "../http/local-guard.ts";
import { BrowserError } from "./browser.ts";
import { copySiteDiagnostic, emptyAiDiagnostic } from "./diagnostics.ts";
import { AgentRunError, type FetchResult, ModelUnavailableError, PlaybookUnreadableError } from "./errors.ts";
import { MAX_REQUEST_CHARS } from "./brief.ts";
import { isModelName } from "./models.ts";
import { createNotificationLogger, reportNotificationLogFailure, type NotificationLogger } from "./logger.ts";
import { SITES, type Site, parseSiteList } from "./sites.ts";

export const API_PREFIX = "/api/browser";
const DIAGNOSTIC_LIMIT = 20;

export type ObserveSite = (site: Site, diagnostic: SiteFetchDiagnostic) => void;

interface RunningFetch {
  key: string;
  requestCount: number;
  response: Promise<ApiResponse>;
}

export interface BrowserApiDeps {
  /** サーバーの既定のモデル(BROWSER_AGENT_MODEL) */
  configuredModel?: string;
  logger?: NotificationLogger;
  /**
   * 1回分の読み取り(ブラウザとモデルの用意を含む)。sites は読むサイト(1つ以上)。
   * model は画面で選んだモデル(「provider/id」)。undefined ならサーバーの既定に従う
   */
  fetchNotices: (sites: readonly Site[], observeSite: ObserveSite, model: string | undefined) => Promise<FetchResult>;
  /**
   * 下調べの1回分(ブラウザとモデルの用意を含む)。url はタスクに書かれたリンク(検査は実装側の siteOfLink)。
   * なければ下調べを使えない(not_found)
   */
  briefTask?: (url: string, model: string | undefined, request: string | undefined) => Promise<BriefResult>;
  /** 画面で選べるモデルの一覧。なければ一覧を出せない(model_unavailable) */
  listModels?: () => Promise<ModelListResponse>;
}

const STATUS: Record<FetchFailureCode, number> = {
  browser_unavailable: 503,
  model_unavailable: 503,
  playbook_unreadable: 500,
  browser_timeout: 504,
  browser_aborted: 504,
  timeout: 504,
  browser_failed: 502,
  model_failed: 502,
  no_report: 502,
  too_many_steps: 502,
  internal_error: 500,
};

function errorName(err: unknown): FetchFailureCode {
  if (err instanceof BrowserError || err instanceof AgentRunError) {
    const code = err.code;
    if (typeof code === "string" && Object.hasOwn(STATUS, code)) return code;
  }
  if (err instanceof ModelUnavailableError) return "model_unavailable";
  if (err instanceof PlaybookUnreadableError) return "playbook_unreadable";
  return "internal_error";
}

const milliseconds = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined);
/** 有効な値がなければ undefined(ログに項目を出さない) */
const total = (values: unknown[]) => {
  const valid = values.map(milliseconds).filter((v): v is number => v !== undefined);
  return valid.length ? Math.round(valid.reduce((a, b) => a + b, 0)) : undefined;
};

function logFetch(logger: NotificationLogger, diagnostic: FetchDiagnostic): void {
  const { runId, requestedSites, requestCount, durationMs, sites, error } = diagnostic;
  const loggedSites = Object.fromEntries(requestedSites.map((site) => {
    const entry = sites[site];
    const state = entry?.outcome;
    const outcome = state === "completed" || state === "failed" || state === "not_started" ? state : "unknown";
    const elapsed = entry?.durationMs;
    const failure = entry?.failure;
    return [site, {
      outcome,
      durationMs: milliseconds(elapsed),
      // 時間の内訳: ブラウザ操作(道具の実行)と AI 呼び出しの合計。数値だけを残す
      browserMs: total(Object.values(entry?.toolDurationMs ?? {})),
      aiMs: milliseconds(entry?.ai?.totalDurationMs) ?? total(entry?.ai?.calls.map((call) => call.durationMs) ?? []),
      failure: typeof failure === "string" && (failure === "login_required" || failure === "target_not_read" || Object.hasOwn(STATUS, failure))
        ? failure : undefined,
    }];
  }));
  const completed = Object.values(loggedSites).filter((site) => site.outcome === "completed").length;
  const outcome = error || completed === 0 ? "failure" : completed === requestedSites.length ? "success" : "partial";
  const level = outcome === "failure" ? "error" : outcome === "partial" ? "warn" : "info";
  try {
    logger[level]({ event: "notification_fetch_completed", runId, requestCount, durationMs, outcome, sites: loggedSites, error });
  } catch {
    reportNotificationLogFailure();
  }
}

/** 下調べのログ。URL・ページの本文・ノートは出さない(実行 ID・時間・決まった成否と理由のコードだけ) */
function logBrief(logger: NotificationLogger, entry: { runId: string; durationMs: number; result?: BriefResult; error?: FetchFailureCode }): void {
  const { runId, durationMs, result, error } = entry;
  const outcome = error ? "failure" : result!.status;
  const reason = result?.status === "stopped" ? result.reason : undefined;
  try {
    logger[error ? "error" : "info"]({ event: "task_brief_completed", runId, durationMs, outcome, reason, error });
  } catch {
    reportNotificationLogFailure();
  }
}

export function createBrowserApi(deps: BrowserApiDeps) {
  const history = new Map<string, FetchDiagnostic>();
  const logger = deps.logger ?? createNotificationLogger();
  /** 同時に押されても読み取りは1回だけ(ブラウザのタブを取り合わない) */
  let running: RunningFetch | null = null;
  /** 下調べは同時に1件だけ(ブラウザのタブを取り合わない。押した順に画面が1件ずつ呼ぶ) */
  let briefing = false;

  async function execute(sites: readonly Site[], model: string | undefined, requestCount: () => number): Promise<ApiResponse> {
    const runId = crypto.randomUUID();
    const startedAt = performance.now();
    const observations: FetchDiagnostic["sites"] = {};
    const observeSite: ObserveSite = (site, diagnostic) => {
      if (sites.includes(site)) observations[site] = copySiteDiagnostic(diagnostic);
    };
    let result: FetchResult | undefined;
    let error: FetchFailureCode | undefined;
    try {
      result = await deps.fetchNotices(sites, observeSite, model);
    } catch (err) {
      error = errorName(err);
    }
    const executionSites: FetchDiagnostic["sites"] = {};
    for (const site of sites) {
      const status = result?.sites[site];
      executionSites[site] = observations[site] ?? {
        coverage: status === "ok" ? "unknown" : "not_read",
        outcome: status === undefined ? "not_started" : status === "ok" ? "completed" : "failed",
        failure: status === "login_required" ? status : error,
        durationMs: 0,
        toolCalls: {},
        reportedCount: null,
        acceptedCount: result?.notices.filter((notice) => notice.source === site).length ?? 0,
        excludedCounts: {},
        ...(status === undefined && error === "model_unavailable" ? { ai: emptyAiDiagnostic(model ?? deps.configuredModel) } : {}),
      };
    }
    const count = requestCount();
    const diagnostic: FetchDiagnostic = {
      runId,
      requestedSites: [...sites],
      requestCount: count,
      requestedSiteCount: count * sites.length,
      executedSiteCount: Object.values(executionSites).filter((site) => site.outcome !== "not_started").length,
      durationMs: Math.round(performance.now() - startedAt),
      sites: executionSites,
      ...(error ? { error } : {}),
    };
    history.set(runId, diagnostic);
    const oldest = history.keys().next();
    if (history.size > DIAGNOSTIC_LIMIT && !oldest.done) history.delete(oldest.value);
    logFetch(logger, diagnostic);
    if (result) return json(200, { ...result, runId } satisfies FetchResponse);
    const failure = error ?? "internal_error";
    return json(STATUS[failure], { error: failure, runId });
  }

  /**
   * 読むサイト: ?sites=slack,linear(画面で選んだもの)。指定がなければ全部。
   * 使うモデル: ?model=provider/id(画面で選んだもの)。指定がなければサーバーの既定
   */
  async function fetchOnce(req: ApiRequest): Promise<ApiResponse> {
    const sites = req.query.sites === undefined ? SITES : parseSiteList(req.query.sites);
    if (sites.length === 0) return json(400, { error: "no_sites" satisfies FetchErrorCode });
    const model = req.query.model || undefined;
    if (model !== undefined && !isModelName(model)) return json(400, { error: "invalid_model" satisfies FetchErrorCode });
    // 取得中に同じサイト・同じモデルで押されたら実行中の結果を返す。違えば断る(違う条件の結果を返さない)
    const key = `${sites.join(",")}|${model ?? ""}`;
    // 下調べの実行中は取得しない(ego lite の作業スペースを同時に動かさない)
    if (briefing) return json(409, { error: "busy" satisfies FetchErrorCode });
    if (running) {
      if (running.key !== key) return json(409, { error: "busy" satisfies FetchErrorCode });
      running.requestCount++;
      return running.response;
    }
    const run: RunningFetch = {
      key,
      requestCount: 1,
      response: Promise.resolve().then(() => execute(sites, model, () => run.requestCount)).finally(() => (running = null)),
    };
    running = run;
    return run.response;
  }

  /** 下調べ: ?url=…(タスクのリンク)・?model=provider/id(画面で選んだもの)・?request=…(タスクの `依頼:` 行。任意) */
  async function brief(req: ApiRequest): Promise<ApiResponse> {
    if (!deps.briefTask) return json(404, { error: "not_found" satisfies FetchErrorCode });
    const url = req.query.url ?? "";
    const model = req.query.model || undefined;
    if (model !== undefined && !isModelName(model)) return json(400, { error: "invalid_model" satisfies BriefErrorCode });
    // 依頼は利用者の文章。長すぎるものは切らずに断る(黙って途中で切った依頼で書かせない)
    const request = req.query.request || undefined;
    if (request !== undefined && request.length > MAX_REQUEST_CHARS) return json(400, { error: "invalid_request" satisfies BriefErrorCode });
    // 取得の実行中・別の下調べの実行中は断る(ego lite の作業スペースを同時に動かさない)
    if (briefing || running) return json(409, { error: "busy" satisfies BriefErrorCode });
    briefing = true;
    const runId = crypto.randomUUID();
    const startedAt = performance.now();
    try {
      const result = await deps.briefTask(url, model, request);
      logBrief(logger, { runId, durationMs: Math.round(performance.now() - startedAt), result });
      return json(200, { ...result, runId } satisfies BriefResponse);
    } catch (err) {
      const error = errorName(err);
      logBrief(logger, { runId, durationMs: Math.round(performance.now() - startedAt), error });
      return json(STATUS[error], { error, runId });
    } finally {
      briefing = false;
    }
  }

  return async function handle(req: ApiRequest): Promise<ApiResponse> {
    const denied = guard(req);
    if (denied) return denied;
    switch (`${req.method} ${req.path}`) {
      case "POST /fetch":
        return fetchOnce(req);
      case "POST /brief":
        return brief(req);
      case "GET /models": {
        if (!deps.listModels) return json(503, { error: "model_unavailable" satisfies FetchErrorCode });
        try {
          return json(200, await deps.listModels());
        } catch {
          return json(503, { error: "model_unavailable" satisfies FetchErrorCode });
        }
      }
      case "GET /diagnostics": {
        if (req.query.runId === undefined) return json(200, { runs: [...history.values()].reverse() });
        const diagnostic = history.get(req.query.runId);
        return diagnostic ? json(200, diagnostic) : json(404, { error: "not_found" satisfies FetchErrorCode });
      }
      default:
        return json(404, { error: "not_found" satisfies FetchErrorCode });
    }
  };
}
