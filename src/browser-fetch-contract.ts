// 「通知を取得」の API(/api/browser/fetch)の契約: 結果の形とエラー名。画面(src)とローカルサーバー(server)の両方が使う。
// 型だけを置く(実行時のコードを持たない)。読み込んでよいのは通知の型(notifications/notice)だけ。

import type { Notice, NoticeSource } from "./notifications/notice";

export type SiteStatus = "ok" | "login_required" | "not_read";

export interface FetchResult {
  notices: Notice[];
  /** 取得したサイトごとの状態(取得しないサイトは含まない) */
  sites: Partial<Record<NoticeSource, SiteStatus>>;
}

export interface FetchResponse extends FetchResult {
  runId: string;
}

/** 通知の取得に使えるモデル(Pi で認証済みのもの)。名前は「provider/id」で指す */
export interface SelectableModel {
  provider: string;
  id: string;
  /** 表示名(例: GPT-6 Luna) */
  name: string;
}

/** GET /api/browser/models の応答 */
export interface ModelListResponse {
  models: SelectableModel[];
  /** サーバーの既定(BROWSER_AGENT_MODEL)。なければ null */
  defaultModel: string | null;
  /** モデルを指定しないときに実際に使うモデル。使えるものがなければ null */
  autoModel: string | null;
}

export type DiagnosticTool = "open_site" | "read_page" | "scroll" | "report_notices";
export type NoticeExclusion =
  | "invalid_site" | "site_not_read" | "empty_title" | "duplicate" | "limit"
  | "calendar_time_unverified" | "calendar_outside_window";

export interface AiModelDiagnostic {
  provider: string;
  id: string;
}

export type AiAuthenticationResult = "request_accepted" | "rejected" | "unknown";

export interface AiCallDiagnostic {
  requestedModel: AiModelDiagnostic | null;
  /** 接続先を Pi のコールバックから確認できた場合。 */
  targetModel: AiModelDiagnostic | null;
  /** プロバイダーの応答に含まれたモデルID。別名を含む。 */
  reportedModel: string | null;
  confirmedRevision: string | null;
  /** 観測できたHTTP応答数。Pi 内の全試行数を示す値ではない。 */
  responseCount: number;
  /** 最後に確認できた応答。認証結果は証拠を解釈できる接続先に限る。 */
  lastResponse: { status: number; at: number; authentication: AiAuthenticationResult } | null;
  outcome: "completed" | "failed" | "aborted" | "unknown";
  durationMs: number;
}

export interface AiFetchDiagnostic {
  useCase: "notification_fetch";
  configuration: { mode: "auto" } | { mode: "explicit"; model: AiModelDiagnostic | null };
  callCount: number;
  confirmedRevisionCount: number;
  /** 終わった呼び出しすべての時間の合計(ミリ秒)。calls から外れた古い呼び出しも含む */
  totalDurationMs?: number;
  /** 直近の呼び出し。集計値にはそれ以前の呼び出しも含む。 */
  calls: AiCallDiagnostic[];
}

export interface SiteFetchDiagnostic {
  coverage: "not_read" | "unknown" | "read" | "empty";
  outcome: "completed" | "failed" | "not_started";
  /** target_not_read は診断用。レスポンスのエラーコードには使わない。 */
  failure?: FetchFailureCode | "login_required" | "target_not_read";
  durationMs: number;
  toolCalls: Partial<Record<DiagnosticTool, number>>;
  /** 道具ごとの実行時間の合計(ミリ秒)。ブラウザ操作の時間。AI の時間は ai.calls にある */
  toolDurationMs?: Partial<Record<DiagnosticTool, number>>;
  /** 報告そのものがなければ null。0 は AI が 0 件と報告したことを示す。 */
  reportedCount: number | null;
  acceptedCount: number;
  excludedCounts: Partial<Record<NoticeExclusion, number>>;
  /** 選択したモデル。旧診断との互換性のためここに残す。 */
  model?: AiModelDiagnostic;
  ai?: AiFetchDiagnostic;
  promptVersion?: number;
}

export interface FetchDiagnostic {
  runId: string;
  requestedSites: NoticeSource[];
  /** この実行の結果を要求したリクエスト数。409 は含まない。 */
  requestCount: number;
  requestedSiteCount: number;
  executedSiteCount: number;
  durationMs: number;
  sites: Partial<Record<NoticeSource, SiteFetchDiagnostic>>;
  error?: FetchFailureCode;
}

/** ブラウザ(ego lite)の操作の失敗(server/browser-agent/browser.ts の BrowserError) */
export type BrowserErrorCode = "browser_unavailable" | "browser_timeout" | "browser_failed" | "browser_aborted";

/** エージェントの実行の失敗(server/browser-agent/errors.ts の AgentRunError) */
export type AgentRunErrorCode = "no_report" | "too_many_steps" | "timeout" | "model_failed";

/** 取得の失敗としてサーバー(server/browser-agent/api.ts)が返すエラー名 */
export type FetchFailureCode = BrowserErrorCode | AgentRunErrorCode | "model_unavailable" | "playbook_unreadable" | "internal_error";

/**
 * 画面が受け取りうるエラー名。
 * - 取得の失敗、要求の誤り(no_sites・invalid_model・busy・not_found)
 * - 共通部品(server/http)の防御・変換が返すもの(forbidden_*・missing_client_header・body_not_accepted)
 * - 画面側で作るもの(src/adapters/local-api.ts の unavailable・unknown)
 */
export type FetchErrorCode =
  | FetchFailureCode
  | "no_sites"
  | "invalid_model"
  | "busy"
  | "not_found"
  | "forbidden_remote"
  | "forbidden_host"
  | "forbidden_origin"
  | "missing_client_header"
  | "body_not_accepted"
  | "unavailable"
  | "unknown";

// ---- 下調べ(POST /api/browser/brief?url=…): AI に振ったタスクのリンクを読み、引き継ぎノートを返す ----

/** 理由を書いて止まる場合。失敗ではなく、人に判断を戻す正常な結果 */
export type BriefStopReason =
  /** 下調べに使えるリンクではない(対応サイトの https の URL ではない) */
  | "unsupported_link"
  /** ログイン画面になった(または対象の画面に着かなかった) */
  | "login_required"
  /** ページに読める本文がなかった */
  | "empty_page"
  /** AI が要点を返さなかった */
  | "no_summary";

export type BriefResult =
  | { status: "noted"; lines: string[] }
  | { status: "stopped"; reason: BriefStopReason };

export type BriefResponse = BriefResult & { runId: string };

/** 下調べの失敗としてサーバーが返すエラー名(取得と共通のもの + 同時実行) */
export type BriefErrorCode = BrowserErrorCode | "timeout" | "model_failed" | "model_unavailable" | "invalid_model" | "invalid_request" | "busy" | "playbook_unreadable" | "internal_error";
