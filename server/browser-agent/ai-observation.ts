import type { StreamFn } from "@earendil-works/pi-agent-core";
import type { AiAuthenticationResult, AiCallDiagnostic, AiModelDiagnostic } from "../../src/browser-fetch-contract.ts";
import { copyAiModel, DIAGNOSTIC_CALL_LIMIT, emptyAiDiagnostic, reportedModelEvidence } from "./diagnostics.ts";
import type { ResponseModelProvider } from "./diagnostics.ts";

type Model = Parameters<StreamFn>[0];

function observedProvider({ provider, api, baseUrl }: Model): ResponseModelProvider | null {
  // Pi がコールバックに渡した接続先だけを見る。独自のプロキシやゲートウェイは不明扱い。
  if (provider === "anthropic" && api === "anthropic-messages" && /^https:\/\/api\.anthropic\.com\/*$/.test(baseUrl)) return provider;
  if (provider === "openai-codex" && api === "openai-codex-responses"
    && /^https:\/\/chatgpt\.com\/backend-api(?:\/codex(?:\/responses)?)?\/*$/.test(baseUrl)) return provider;
  return null;
}

function responseModel(data: unknown, provider: ResponseModelProvider) {
  if (!data || typeof data !== "object" || !("type" in data)) return null;
  let response: unknown;
  if (provider === "anthropic" && data.type === "message_start" && "message" in data) response = data.message;
  if (provider === "openai-codex" && "response" in data
    && (data.type === "response.completed" || data.type === "response.done" || data.type === "response.incomplete")) {
    response = data.response;
  }
  return response && typeof response === "object" && "model" in response ? reportedModelEvidence(provider, response.model) : null;
}

function authentication(provider: ResponseModelProvider | null, status: number): AiAuthenticationResult {
  if (!provider) return "unknown";
  if (status === 401) return "rejected";
  if (status >= 200 && status < 300) return "request_accepted";
  return "unknown";
}

function sameModel(a: AiModelDiagnostic | null, b: AiModelDiagnostic | null): boolean {
  return a?.provider === b?.provider && a?.id === b?.id;
}

/** 記録の寿命はサイト別のエージェント1回分。ストリーム本体は従来どおり Agent が読む。 */
export function observeAiCalls(stream: StreamFn, now: () => number, configuredModel?: string) {
  const diagnostic = emptyAiDiagnostic(configuredModel);
  const streamFn: StreamFn = async (model, context, options) => {
    const started = performance.now();
    const call: AiCallDiagnostic = {
      requestedModel: copyAiModel(model),
      targetModel: null,
      reportedModel: null,
      confirmedRevision: null,
      responseCount: 0,
      lastResponse: null,
      outcome: "unknown",
      durationMs: 0,
    };
    diagnostic.callCount++;
    diagnostic.calls.push(call);
    if (diagnostic.calls.length > DIAGNOSTIC_CALL_LIMIT) diagnostic.calls.shift();

    let lastProvider: ResponseModelProvider | null = null;
    function setTarget(model: Model) {
      const provider = observedProvider(model);
      const target = provider ? copyAiModel(model) : null;
      if (provider !== lastProvider || !sameModel(target, call.targetModel)) {
        lastProvider = provider;
        call.targetModel = target;
        call.lastResponse = null;
        call.reportedModel = null;
        call.confirmedRevision = null;
      }
      return provider;
    }

    function finish(outcome: AiCallDiagnostic["outcome"]) {
      call.outcome = outcome;
      call.durationMs = Math.round(performance.now() - started);
      diagnostic.totalDurationMs = (diagnostic.totalDurationMs ?? 0) + call.durationMs;
      if (call.confirmedRevision) diagnostic.confirmedRevisionCount++;
    }

    try {
      const response = await stream(model, context, {
        ...options,
        onResponse(value, target) {
          const provider = setTarget(target);
          call.reportedModel = null;
          call.confirmedRevision = null;
          if (Number.isInteger(value.status) && value.status >= 100 && value.status <= 599) {
            call.responseCount++;
            call.lastResponse = { status: value.status, at: now(), authentication: authentication(provider, value.status) };
          } else {
            call.lastResponse = null;
          }
          return options?.onResponse?.(value, target);
        },
        onProviderStreamEvent(data, target) {
          const provider = setTarget(target);
          const evidence = provider && responseModel(data, provider);
          if (evidence) {
            call.reportedModel = evidence.reportedModel;
            call.confirmedRevision = evidence.confirmedRevision;
          }
          return options?.onProviderStreamEvent?.(data, target);
        },
      });
      void response.result().then(
        ({ stopReason }) => {
          if (stopReason === "error") finish("failed");
          else if (stopReason === "aborted") finish("aborted");
          else if (stopReason === "pending" || stopReason === "deferred") finish("unknown");
          else finish("completed");
        },
        () => finish(options?.signal?.aborted ? "aborted" : "failed"),
      );
      return response;
    } catch (error) {
      finish(options?.signal?.aborted ? "aborted" : "failed");
      throw error;
    }
  };
  return { streamFn, diagnostic };
}
