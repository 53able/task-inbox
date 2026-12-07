import { getBuiltinModels, getBuiltinProviders } from "@earendil-works/pi-ai/providers/all";
import type { AiFetchDiagnostic, AiModelDiagnostic, DiagnosticTool, NoticeExclusion, SiteFetchDiagnostic } from "../../src/browser-fetch-contract.ts";

export const DIAGNOSTIC_TOOLS: ReadonlyArray<DiagnosticTool> = ["open_site", "read_page", "scroll", "report_notices"];
export const DIAGNOSTIC_CALL_LIMIT = 12;
const EXCLUSIONS: ReadonlyArray<NoticeExclusion> = [
  "invalid_site", "site_not_read", "empty_title", "duplicate", "limit",
  "calendar_time_unverified", "calendar_outside_window",
];

function copyCounts<K extends string>(counts: Partial<Record<K, number>>, keys: ReadonlyArray<K>): Partial<Record<K, number>> {
  const out: Partial<Record<K, number>> = {};
  for (const key of keys) {
    const value = counts[key];
    if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) out[key] = value;
  }
  return out;
}

// Pi に同梱された公開一覧を使う。実行環境の設定や認証はここで読み込まない。
const BUILTIN_MODELS = new Map<string, ReadonlySet<string>>(getBuiltinProviders().map((provider) => [
  provider, new Set(getBuiltinModels(provider).map(({ id }) => id)),
]));

export type ResponseModelProvider = "anthropic" | "openai-codex";
const REVISION_SUFFIX: Record<ResponseModelProvider, RegExp> = {
  anthropic: /-(20\d{6})$/,
  "openai-codex": /-(20\d{2}-\d{2}-\d{2})$/,
};

export function reportedModelEvidence(provider: ResponseModelProvider, value: unknown) {
  if (typeof value !== "string" || value.length > 120) return null;
  const models = BUILTIN_MODELS.get(provider);
  const suffix = REVISION_SUFFIX[provider];
  const match = suffix.exec(value);
  const exact = models?.has(value);
  const base = match ? value.slice(0, match.index) : "";
  const revision = match && match.index + match[0].length === value.length
    && isCalendarDate(match[1]) && (exact || (!suffix.test(base) && models?.has(base)));
  return exact || revision ? { reportedModel: value, confirmedRevision: revision ? value : null } : null;
}

function isCalendarDate(date: string): boolean {
  const iso = date.length === 8 ? `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}` : date;
  const time = new Date(iso);
  return Number.isFinite(time.getTime()) && time.toISOString().slice(0, 10) === iso;
}

export function copyAiModel(model: AiModelDiagnostic | null | undefined): AiModelDiagnostic | null {
  if (!model || !BUILTIN_MODELS.get(model.provider)?.has(model.id)) return null;
  return { provider: model.provider, id: model.id };
}

export function emptyAiDiagnostic(configuredModel?: string): AiFetchDiagnostic {
  const split = configuredModel?.indexOf("/") ?? -1;
  const model = configuredModel && split > 0
    ? copyAiModel({ provider: configuredModel.slice(0, split), id: configuredModel.slice(split + 1) })
    : null;
  return {
    useCase: "notification_fetch",
    configuration: configuredModel
      ? { mode: "explicit", model }
      : { mode: "auto" },
    callCount: 0,
    confirmedRevisionCount: 0,
    calls: [],
  };
}

function copyAiDiagnostic(diagnostic: AiFetchDiagnostic): AiFetchDiagnostic {
  const { configuration, callCount, confirmedRevisionCount } = diagnostic;
  return {
    useCase: "notification_fetch",
    configuration: configuration.mode === "explicit"
      ? { mode: "explicit", model: copyAiModel(configuration.model) }
      : { mode: "auto" },
    callCount,
    confirmedRevisionCount,
    ...(typeof diagnostic.totalDurationMs === "number" && Number.isSafeInteger(diagnostic.totalDurationMs) && diagnostic.totalDurationMs >= 0
      ? { totalDurationMs: diagnostic.totalDurationMs } : {}),
    calls: diagnostic.calls.slice(-DIAGNOSTIC_CALL_LIMIT).map((call) => {
      // 応答は計装側で接続先も確認済み。履歴にも公開モデル形式の値だけをコピーする。
      const evidence = reportedModelEvidence("anthropic", call.reportedModel) ?? reportedModelEvidence("openai-codex", call.reportedModel);
      return {
        requestedModel: copyAiModel(call.requestedModel),
        targetModel: copyAiModel(call.targetModel),
        reportedModel: evidence?.reportedModel ?? null,
        confirmedRevision: evidence?.confirmedRevision === call.confirmedRevision ? call.confirmedRevision : null,
        responseCount: call.responseCount,
        lastResponse: call.lastResponse && {
          status: call.lastResponse.status,
          at: call.lastResponse.at,
          authentication: call.lastResponse.authentication,
        },
        outcome: call.outcome,
        durationMs: call.durationMs,
      };
    }),
  };
}

/** 実行側の記録から、履歴を返してよい項目だけを取り出す。 */
export function copySiteDiagnostic(diagnostic: SiteFetchDiagnostic): SiteFetchDiagnostic {
  const { coverage, outcome, failure, durationMs, reportedCount, acceptedCount, model, ai, promptVersion } = diagnostic;
  return {
    coverage,
    outcome,
    failure,
    durationMs,
    reportedCount,
    acceptedCount,
    toolCalls: copyCounts(diagnostic.toolCalls, DIAGNOSTIC_TOOLS),
    ...(diagnostic.toolDurationMs ? { toolDurationMs: copyCounts(diagnostic.toolDurationMs, DIAGNOSTIC_TOOLS) } : {}),
    excludedCounts: copyCounts(diagnostic.excludedCounts, EXCLUSIONS),
    model: copyAiModel(model) ?? undefined,
    ...(ai ? { ai: copyAiDiagnostic(ai) } : {}),
    promptVersion,
  };
}
