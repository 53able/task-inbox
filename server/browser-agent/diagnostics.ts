import type { DiagnosticTool, NoticeExclusion, SiteFetchDiagnostic } from "../../src/browser-fetch-contract.ts";

export const DIAGNOSTIC_TOOLS: readonly DiagnosticTool[] = ["open_site", "read_page", "scroll", "report_notices"];
const EXCLUSIONS: readonly NoticeExclusion[] = [
  "invalid_site", "site_not_read", "empty_title", "duplicate", "limit",
  "calendar_time_unverified", "calendar_outside_window",
];

function copyCounts<K extends string>(counts: Partial<Record<K, number>>, keys: readonly K[]): Partial<Record<K, number>> {
  const out: Partial<Record<K, number>> = {};
  for (const key of keys) {
    const value = counts[key];
    if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) out[key] = value;
  }
  return out;
}

/** 実行側の記録から、履歴を返してよい項目だけを取り出す。 */
export function copySiteDiagnostic(diagnostic: SiteFetchDiagnostic): SiteFetchDiagnostic {
  const { coverage, outcome, failure, durationMs, reportedCount, acceptedCount, model, promptVersion } = diagnostic;
  return {
    coverage,
    outcome,
    failure,
    durationMs,
    reportedCount,
    acceptedCount,
    toolCalls: copyCounts(diagnostic.toolCalls, DIAGNOSTIC_TOOLS),
    excludedCounts: copyCounts(diagnostic.excludedCounts, EXCLUSIONS),
    model: model && { provider: model.provider, id: model.id },
    promptVersion,
  };
}
