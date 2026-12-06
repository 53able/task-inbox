// ブラウザ向けの API(/api/browser/*)。「通知を取得」を受けて1回分の読み取りを走らせ、結果を返す。HTTP サーバーの種類に依存しない。

import type { FetchDiagnostic, FetchErrorCode, FetchFailureCode, FetchResponse, SiteFetchDiagnostic } from "../../src/browser-fetch-contract.ts";
import { type ApiRequest, type ApiResponse, guard, json } from "../http/local-guard.ts";
import { BrowserError } from "./browser.ts";
import { copySiteDiagnostic, emptyAiDiagnostic } from "./diagnostics.ts";
import { AgentRunError, type FetchResult, ModelUnavailableError } from "./errors.ts";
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
  configuredModel?: string;
  logger?: NotificationLogger;
  /** 1回分の読み取り(ブラウザとモデルの用意を含む)。sites は読むサイト(1つ以上) */
  fetchNotices: (sites: readonly Site[], observeSite: ObserveSite) => Promise<FetchResult>;
}

const STATUS: Record<FetchFailureCode, number> = {
  browser_unavailable: 503,
  model_unavailable: 503,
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
  return "internal_error";
}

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
      durationMs: typeof elapsed === "number" && Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : undefined,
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

export function createBrowserApi(deps: BrowserApiDeps) {
  const history = new Map<string, FetchDiagnostic>();
  const logger = deps.logger ?? createNotificationLogger();
  /** 同時に押されても読み取りは1回だけ(ブラウザのタブを取り合わない) */
  let running: RunningFetch | null = null;

  async function execute(sites: readonly Site[], requestCount: () => number): Promise<ApiResponse> {
    const runId = crypto.randomUUID();
    const startedAt = performance.now();
    const observations: FetchDiagnostic["sites"] = {};
    const observeSite: ObserveSite = (site, diagnostic) => {
      if (sites.includes(site)) observations[site] = copySiteDiagnostic(diagnostic);
    };
    let result: FetchResult | undefined;
    let error: FetchFailureCode | undefined;
    try {
      result = await deps.fetchNotices(sites, observeSite);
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
        ...(status === undefined && error === "model_unavailable" ? { ai: emptyAiDiagnostic(deps.configuredModel) } : {}),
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

  /** 読むサイト: ?sites=slack,linear(画面で選んだもの)。指定がなければ全部 */
  async function fetchOnce(req: ApiRequest): Promise<ApiResponse> {
    const sites = req.query.sites === undefined ? SITES : parseSiteList(req.query.sites);
    if (sites.length === 0) return json(400, { error: "no_sites" satisfies FetchErrorCode });
    // 取得中に同じサイトで押されたら実行中の結果を返す。別のサイトなら断る(違うサイトの結果を返さない)
    const key = sites.join(",");
    if (running) {
      if (running.key !== key) return json(409, { error: "busy" satisfies FetchErrorCode });
      running.requestCount++;
      return running.response;
    }
    const run: RunningFetch = {
      key,
      requestCount: 1,
      response: Promise.resolve().then(() => execute(sites, () => run.requestCount)).finally(() => (running = null)),
    };
    running = run;
    return run.response;
  }

  return async function handle(req: ApiRequest): Promise<ApiResponse> {
    const denied = guard(req);
    if (denied) return denied;
    switch (`${req.method} ${req.path}`) {
      case "POST /fetch":
        return fetchOnce(req);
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
