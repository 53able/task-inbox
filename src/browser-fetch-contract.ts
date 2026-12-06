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

export type DiagnosticTool = "open_site" | "read_page" | "scroll" | "report_notices";
export type NoticeExclusion =
  | "invalid_site" | "site_not_read" | "empty_title" | "duplicate" | "limit"
  | "calendar_time_unverified" | "calendar_outside_window";

export interface SiteFetchDiagnostic {
  coverage: "not_read" | "unknown" | "read" | "empty";
  outcome: "completed" | "failed" | "not_started";
  /** target_not_read は診断用。レスポンスのエラーコードには使わない。 */
  failure?: FetchFailureCode | "login_required" | "target_not_read";
  durationMs: number;
  toolCalls: Partial<Record<DiagnosticTool, number>>;
  /** 報告そのものがなければ null。0 は AI が 0 件と報告したことを示す。 */
  reportedCount: number | null;
  acceptedCount: number;
  excludedCounts: Partial<Record<NoticeExclusion, number>>;
  model?: { provider: string; id: string };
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
export type FetchFailureCode = BrowserErrorCode | AgentRunErrorCode | "model_unavailable" | "internal_error";

/**
 * 画面が受け取りうるエラー名。
 * - 取得の失敗、要求の誤り(no_sites・busy・not_found)
 * - 共通部品(server/http)の防御・変換が返すもの(forbidden_*・missing_client_header・body_not_accepted)
 * - 画面側で作るもの(src/adapters/local-api.ts の unavailable・unknown)
 */
export type FetchErrorCode =
  | FetchFailureCode
  | "no_sites"
  | "busy"
  | "not_found"
  | "forbidden_remote"
  | "forbidden_host"
  | "forbidden_origin"
  | "missing_client_header"
  | "body_not_accepted"
  | "unavailable"
  | "unknown";
