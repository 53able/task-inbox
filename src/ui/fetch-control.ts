// 「通知を取得」ボタンと結果の表示。取得には1分ほどかかるので、その間は押せなくする。

import type { BrowserFetchResult } from "../adapters/browser-notification-source";
import { LocalApiError } from "../adapters/local-api";
import type { AiAuthenticationResult, AiCallDiagnostic, AiModelDiagnostic, DiagnosticTool, FetchDiagnostic, FetchErrorCode, NoticeExclusion, SiteFetchDiagnostic, SiteStatus } from "../browser-fetch-contract";
import { NOTICE_SOURCES, SOURCE_LABEL } from "../notifications/notice";
import type { NoticeSource } from "../notifications/notice";
import { h } from "./dom";

const FAILED = "通知の取得に失敗しました。";

// エラー名ごとの案内。契約(FetchErrorCode)に足したエラー名の文言がなければ型エラーになる
const MESSAGES: Record<FetchErrorCode, string> = {
  browser_unavailable: "ego lite(ego-browser)が見つかりません。インストールと起動を確認してください。",
  browser_failed: "ego lite のブラウザを操作できませんでした。ego lite が起動しているか確認してください。",
  browser_timeout: "ブラウザの応答がありませんでした。もう一度試してください。",
  browser_aborted: "読み取りが途中で止まりました(時間切れなど)。もう一度試してください。",
  model_unavailable: "AI を使えません。ターミナルで pi を起動し、/login でサブスクリプションにログインしてください。",
  model_failed: "AI の呼び出しに失敗しました。利用上限やログイン状態を確認してください。",
  timeout: "時間内に読み取りが終わりませんでした。もう一度試してください。",
  no_report: "AI が結果を報告しませんでした。もう一度試してください。",
  too_many_steps: "AI が読み取りを終えられませんでした。もう一度試してください。",
  unavailable: "この起動方法では通知を取得できません。pnpm dev または pnpm preview で起動してください。",
  no_sites: "取得するサイトを選んでください。",
  invalid_model: "選んだモデルの名前が正しくありません。モデルを選び直してください。",
  busy: "別の取得が実行中です。終わってからもう一度試してください。",
  forbidden_remote: "この PC 以外からは通知を取得できません。この PC のブラウザで localhost を開いてください。",
  forbidden_host: "この PC 以外からは通知を取得できません。この PC のブラウザで localhost を開いてください。",
  // 以下は画面の不具合や想定外の応答で、利用者にできることがないので一般の文言にする
  forbidden_origin: FAILED,
  missing_client_header: FAILED,
  body_not_accepted: FAILED,
  not_found: FAILED,
  internal_error: FAILED,
  unknown: FAILED,
};

// サーバーから届くエラー名は契約の外の値もありうる(そのまま画面に出さない)
const isFetchErrorCode = (code: string): code is FetchErrorCode => Object.hasOwn(MESSAGES, code);
const describe = (code: string) => (isFetchErrorCode(code) ? MESSAGES[code] : FAILED);

/** 結果の要約。読めなかったサイトは理由を添える */
export function summarize(r: BrowserFetchResult): string {
  if (r.discarded) return "一覧を初期データに戻したため、取得した結果は破棄しました";
  const count = (source: string) => r.notices.filter((n) => n.source === source).length;
  // 取得したサイトだけを、通知元の並び順で出す
  const sites = NOTICE_SOURCES.filter((site) => r.sites?.[site] !== undefined);
  const parts = sites.map((site) => {
    const s: SiteStatus | undefined = r.sites[site];
    if (s === "login_required") return `${SOURCE_LABEL[site]}: ego lite でログインが必要`;
    if (s === "ok") return `${SOURCE_LABEL[site]} ${count(site)}件`;
    return `${SOURCE_LABEL[site]}: 読めませんでした`;
  });
  return parts.length ? parts.join(" ・ ") : `${r.notices.length}件取得しました`;
}

const NO_SITES = "取得するサイトを選んでください";

const COVERAGE: Record<SiteFetchDiagnostic["coverage"], string> = {
  not_read: "対象領域は未読",
  unknown: "読み取り範囲を確認できませんでした",
  read: "対象領域を読み取りました",
  empty: "対象領域で空表示を確認しました",
};
const OUTCOME: Record<SiteFetchDiagnostic["outcome"], string> = {
  completed: "取得処理完了",
  failed: "取得処理失敗",
  not_started: "取得処理未実行",
};
const TOOLS: Record<DiagnosticTool, string> = {
  open_site: "ページを開く",
  read_page: "読み直す",
  scroll: "スクロール",
  report_notices: "報告する",
};
const EXCLUSIONS: Record<NoticeExclusion, string> = {
  invalid_site: "対象外のサイト",
  site_not_read: "サイト未読",
  empty_title: "件名なし",
  duplicate: "重複",
  limit: "件数上限",
  calendar_time_unverified: "時刻を確認できず除外",
  calendar_outside_window: "対象時間外",
};

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}秒`;

/** 表のキーを、表の型のキーとして並べる */
const keysOf = <K extends string>(table: Record<K, string>): Array<K> => Object.keys(table).filter((key): key is K => Object.hasOwn(table, key));

/** 時間の内訳: ブラウザ操作(道具ごと)と AI 呼び出し。どちらも記録がなければ出さない */
export function describeTiming(entry: SiteFetchDiagnostic): string | undefined {
  const tools = keysOf(TOOLS).filter((tool) => (entry.toolDurationMs?.[tool] ?? 0) > 0);
  const browserMs = tools.reduce((sum, tool) => sum + (entry.toolDurationMs?.[tool] ?? 0), 0);
  const calls = entry.ai?.calls ?? [];
  // 全体の合計があればそれを使う(古い呼び出しも含む)。なければ診断に残る直近の呼び出しだけを足す
  const aiMs = entry.ai?.totalDurationMs ?? calls.reduce((sum, call) => sum + call.durationMs, 0);
  const partial = entry.ai?.totalDurationMs === undefined && calls.length !== entry.ai?.callCount;
  const parts = [
    tools.length && `ブラウザ操作 ${seconds(browserMs)}(${tools.map((tool) => `${TOOLS[tool]} ${seconds(entry.toolDurationMs?.[tool] ?? 0)}`).join("・")})`,
    // 診断に残る呼び出しは直近の分だけなので、全体の回数と違えば「直近」と添える
    calls.length && `AI ${seconds(aiMs)}(${partial ? `直近${calls.length}` : entry.ai?.callCount ?? calls.length}回)`,
  ].filter(Boolean);
  return parts.length ? `時間の内訳 ${parts.join(" ・ ")}` : undefined;
}

function describeCounts<K extends string>(counts: Partial<Record<K, number>>, labels: Record<K, string>, unit: string): string {
  return keysOf(labels)
    .filter((key) => (counts[key] ?? 0) > 0)
    .map((key) => `${labels[key]} ${counts[key]}${unit}`)
    .join("・");
}

function describeSiteFailure(reason: SiteFetchDiagnostic["failure"]): string | undefined {
  if (reason === "login_required") return "ego lite でログインが必要です。";
  if (reason === "target_not_read") return "AIが対象ページを読み取る前に結果を報告しました。もう一度取得してください。";
  return reason && describe(reason);
}

const AI_OUTCOME: Record<AiCallDiagnostic["outcome"], string> = {
  completed: "完了", failed: "失敗", aborted: "中断", unknown: "不明",
};
const AI_AUTHENTICATION: Record<AiAuthenticationResult, string> = {
  request_accepted: "要求受付", rejected: "認証拒否", unknown: "不明",
};
const modelName = (model: AiModelDiagnostic | null | undefined) => model ? `${model.provider}/${model.id}` : "不明";

function describeAi(entry: SiteFetchDiagnostic): Array<string> {
  const ai = entry.ai;
  if (!ai) return entry.model ? [`選択モデル ${modelName(entry.model)} ・ 実行モデル情報なし`] : [];

  const configuration = ai.configuration.mode === "auto"
    ? "自動選択"
    : ai.configuration.model ? modelName(ai.configuration.model) : "明示指定（モデル不明）";
  const summary = `用途 通知取得 ・ 設定 ${configuration} ・ 選択モデル ${modelName(entry.model)}`;
  if (!ai.callCount) return [summary, "AI 呼び出し未実行"];

  return [
    summary,
    `実行モデルのリビジョンを確認 ${ai.confirmedRevisionCount}/${ai.callCount}件`,
    ...ai.calls.map((call, index) => {
      const number = ai.callCount - ai.calls.length + index + 1;
      const auth = AI_AUTHENTICATION[call.lastResponse?.authentication ?? "unknown"];
      const response = call.lastResponse
        ? ` ・ HTTP ${call.lastResponse.status} ・ 確認時刻 ${new Date(call.lastResponse.at).toLocaleString("ja-JP")}`
        : "";
      const responses = call.responseCount > 1 ? ` ・ HTTP 応答 ${call.responseCount}回` : "";
      return [
        `呼び出し ${number} ・ ${AI_OUTCOME[call.outcome]} ・ ${seconds(call.durationMs)}`,
        `要求モデル ${modelName(call.requestedModel)} ・ 接続先 ${modelName(call.targetModel)}`,
        `認証結果 ${auth}${response}${responses}`,
        `応答モデル ${call.reportedModel ?? "不明"} ・ 実行リビジョン ${call.confirmedRevision ?? "不明"}`,
      ].join(" ・ ");
    }),
  ];
}

function diagnosticView(diagnostic: FetchDiagnostic, result?: BrowserFetchResult): HTMLElement {
  const sites = h("div", { className: "fetch-diagnostic-sites" });
  for (const site of NOTICE_SOURCES) {
    const entry = diagnostic.sites[site];
    if (!entry) continue;
    const failure = describeSiteFailure(entry.failure);
    const reported = entry.reportedCount === null ? "AIの報告なし" : `AI報告 ${entry.reportedCount}件`;
    const added = result?.discarded
      ? "一覧には追加せず結果を破棄"
      : result?.addedCounts && `このタブの一覧に追加 ${result.addedCounts[site] ?? 0}件`;
    const stepCounts = describeCounts(entry.toolCalls, TOOLS, "回");
    const exclusions = describeCounts(entry.excludedCounts, EXCLUSIONS, "件");
    const promptVersion = (entry.promptVersion !== undefined || entry.model) && `プロンプト版 ${entry.promptVersion ?? "不明"}`;
    const observation = entry.coverage === "read" && entry.reportedCount === 0
      ? "読み取った範囲でAIの報告は0件でした"
      : COVERAGE[entry.coverage];
    sites.append(h("section", { className: "fetch-diagnostic-site" },
      h("div", { className: "fetch-site-heading" },
        h("h2", {}, SOURCE_LABEL[site]),
        h("span", { className: `fetch-site-outcome is-${entry.outcome}` }, OUTCOME[entry.outcome]),
      ),
      h("p", { className: "fetch-site-observation" }, `${observation} ・ ${seconds(entry.durationMs)}`),
      h("p", { className: "fetch-site-counts" }, [reported, `サーバー採用 ${entry.acceptedCount}件`, added].filter(Boolean).join(" ・ ")),
      ...(failure ? [h("p", { className: "fetch-site-error" }, failure)] : []),
      ...[exclusions, stepCounts && `ツール呼び出し要求 ${stepCounts}`, describeTiming(entry), ...describeAi(entry), promptVersion]
        .flatMap((value) => (value ? [h("p", { className: "fetch-site-meta" }, value)] : [])),
    ));
  }
  return h("div", {},
    h("p", { className: "fetch-run-summary" }, `取得要求 ${diagnostic.requestCount}回 ・ 延べ ${diagnostic.requestedSiteCount}サイトを要求 ・ この実行で ${diagnostic.executedSiteCount}サイトを処理 ・ ${seconds(diagnostic.durationMs)}`),
    sites,
  );
}

/** 最後の取得の結果・失敗 */
interface LastAttempt {
  text: string;
  error: boolean;
  runId?: string;
  result?: BrowserFetchResult;
}

/**
 * 「通知を取得」。押した時点で選んでいるサイト(sites)を読む。
 * 1つも選んでいなければ押せなくし、理由を横に残す。選択を変えたら refresh() を呼ぶ
 */
export function createFetchControl(
  root: { button: HTMLButtonElement; status: HTMLElement; details: HTMLDetailsElement; diagnosticBody: HTMLElement; warning: HTMLElement },
  opts: {
    fetchNow: (sites: Array<NoticeSource>) => Promise<BrowserFetchResult>;
    diagnose: (runId: string) => Promise<FetchDiagnostic>;
    sites: () => Array<NoticeSource>;
    /** サイト以外で取得できない理由(選んだモデルが使えないなど)。なければ undefined */
    blocked?: () => string | undefined;
    /** 取得が終わったとき(成功・失敗とも) */
    onSettled?: () => void;
  },
) {
  let running = false;
  // 最後の取得の結果・失敗。選択を変えても消さない
  let last: LastAttempt = { text: "", error: false };
  const show = (text: string, error = false) => {
    root.status.textContent = text;
    root.status.classList.toggle("is-error", error);
  };
  const blockedReason = () => (opts.sites().length === 0 ? NO_SITES : opts.blocked?.());
  const refresh = () => {
    const reason = blockedReason();
    root.button.disabled = running || reason !== undefined;
    if (running) return;
    // 押せない理由は、最後の結果に添える(結果を上書きしない)
    if (reason) show(last.text ? `${last.text}(${reason})` : reason, last.error);
    else show(last.text, last.error);
  };
  const updateDiagnostic = async (attempt: typeof last) => {
    root.warning.textContent = "";
    const runId = attempt.runId;
    root.details.hidden = !runId;
    if (!runId) {
      root.details.open = false;
      root.diagnosticBody.replaceChildren();
      return;
    }
    const runLabel = h("p", { className: "fetch-run-id" }, "実行ID ", h("code", {}, runId));
    root.diagnosticBody.replaceChildren(runLabel, h("p", {}, "取得の内訳を読み込んでいます…"));
    try {
      const diagnostic = await opts.diagnose(runId);
      if (last !== attempt) return;
      if (diagnostic.runId !== runId) throw new Error("実行IDが一致しません");
      root.diagnosticBody.replaceChildren(diagnosticView(diagnostic, attempt.result), runLabel);
      const unverified = diagnostic.sites.calendar?.excludedCounts.calendar_time_unverified ?? 0;
      if (unverified > 0) root.warning.textContent = `カレンダーで時刻を確認できなかった予定 ${unverified}件を除外しました。`;
    } catch {
      if (last === attempt) root.diagnosticBody.replaceChildren(runLabel, h("p", {}, "取得の内訳を表示できませんでした。"));
    }
  };
  const fetchClicked = async () => {
    const sites = opts.sites();
    if (running || blockedReason() !== undefined) return;
    running = true;
    refresh();
    show("取得中…(ブラウザで読み取っています。1分ほどかかります)");
    try {
      const result = await opts.fetchNow(sites);
      last = { text: summarize(result), error: false, runId: result.runId, result };
    } catch (error) {
      last = error instanceof LocalApiError
        ? { text: describe(error.code), error: true, runId: error.runId }
        : { text: FAILED, error: true };
    } finally {
      running = false;
      refresh();
    }
    opts.onSettled?.();
    void updateDiagnostic(last);
  };
  // 失敗は fetchClicked の中で画面に出すので、ここでは Promise を待たない
  root.button.addEventListener("click", () => void fetchClicked());
  refresh();
  return { refresh };
}
