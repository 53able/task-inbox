import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { FetchDiagnostic, SiteFetchDiagnostic } from "../../src/browser-fetch-contract.ts";
import type { ApiRequest, ApiResponse } from "../http/local-guard.ts";
import { createBrowserApi } from "./api.ts";
import type { BrowserApiDeps } from "./api.ts";
import { AgentRunError, ModelUnavailableError } from "./errors.ts";
import type { FetchResult } from "./errors.ts";
import { BrowserError } from "./browser.ts";
import { createNotificationLogger } from "./logger.ts";

const req = (method: string, path: string, headers: Record<string, string | undefined> = {}, query: Record<string, string> = {}): ApiRequest => ({
  remoteAddress: "127.0.0.1",
  method,
  path,
  query,
  headers: { host: "localhost:5173", "x-task-notify": "1", ...headers },
});

const RESULT: FetchResult = { notices: [], sites: { slack: "ok", calendar: "login_required" } };
const getRunId = (response: ApiResponse) => (response.body as { runId: string }).runId;
const diag = (runId?: string) => req("GET", "/diagnostics", {}, runId === undefined ? {} : { runId });

function capture(deps: BrowserApiDeps) {
  const lines: Array<string> = [];
  const api = createBrowserApi({ ...deps, logger: createNotificationLogger({ write: (line) => { lines.push(line); } }) });
  return {
    api, lines,
    events: () => lines.map((line) => {
      expect(line.endsWith("\n")).toBe(true);
      const event: unknown = JSON.parse(line);
      return event;
    }),
  };
}

function completedSite(durationMs: number): SiteFetchDiagnostic {
  return {
    coverage: "empty", outcome: "completed", durationMs,
    toolCalls: {}, reportedCount: 0, acceptedCount: 0, excludedCounts: {},
  };
}

describe("通知の取得 API", () => {
  it("取得の結果を返す", async () => {
    const { api } = capture({ fetchNotices: async () => RESULT });
    expect(await api(req("POST", "/fetch"))).toEqual({ status: 200, body: { ...RESULT, runId: expect.any(String) } });
  });

  it("通知0件の成功でも、診断と同じ実行ID・全体時間・サイト別時間をJSON 1行に残す", async () => {
    const { api, events } = capture({
      fetchNotices: async (_sites, observe) => {
        observe("slack", completedSite(123));
        observe("linear", completedSite(47));
        return { notices: [], sites: { slack: "ok", linear: "ok" } };
      },
    });
    const response = await api(req("POST", "/fetch", {}, { sites: "slack,linear" }));
    const runId = getRunId(response);
    const diagnostic = (await api(diag(runId))).body as FetchDiagnostic;
    expect(response).toMatchObject({ status: 200, body: { notices: [] } });
    expect(diagnostic.durationMs).toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(diagnostic.durationMs)).toBe(true);
    expect(events()).toEqual([{
      level: 30, time: expect.any(Number), service: "task-inbox", event: "notification_fetch_completed",
      runId, requestCount: 1, durationMs: diagnostic.durationMs, outcome: "success",
      sites: {
        slack: { outcome: "completed", durationMs: 123 },
        linear: { outcome: "completed", durationMs: 47 },
      },
    }]);
    expect(diagnostic.sites.slack?.durationMs).toBe(123);
    expect(diagnostic.sites.linear?.durationMs).toBe(47);
  });

  it("すべてのサイトにログインが必要なときもHTTP 200と取得の失敗を分けて記録する", async () => {
    const { api, events } = capture({
      fetchNotices: async () => ({ notices: [], sites: { slack: "login_required", linear: "login_required" } }),
    });
    const response = await api(req("POST", "/fetch", {}, { sites: "slack,linear" }));
    expect(response.status).toBe(200);
    expect(events()).toMatchObject([{
      level: 50, runId: getRunId(response), outcome: "failure",
      sites: {
        slack: { outcome: "failed", failure: "login_required", durationMs: 0 },
        linear: { outcome: "failed", failure: "login_required", durationMs: 0 },
      },
    }]);
  });

  it("?sites= で選んだサイトだけを読む。指定がなければ全部、知っているサイトがなければ 400", async () => {
    const fetchNotices = vi.fn(async () => RESULT);
    const { api, lines } = capture({ fetchNotices });
    await api(req("POST", "/fetch", {}, { sites: "notion,slack,jira" }));
    expect(fetchNotices).toHaveBeenLastCalledWith(["slack", "notion"], expect.any(Function), undefined);
    await api(req("POST", "/fetch"));
    expect(fetchNotices).toHaveBeenLastCalledWith(["slack", "linear", "notion", "calendar"], expect.any(Function), undefined);
    expect(await api(req("POST", "/fetch", {}, { sites: "jira" }))).toEqual({ status: 400, body: { error: "no_sites" } });
    expect(await api(req("POST", "/fetch", {}, { sites: "" }))).toEqual({ status: 400, body: { error: "no_sites" } });
    expect(fetchNotices).toHaveBeenCalledTimes(2);
    expect(lines).toHaveLength(2);
  });

  it("取得中に別のサイトで要求されたら 409 で断り、実行中の取得は続ける", async () => {
    let release!: (r: FetchResult) => void;
    const fetchNotices = vi.fn(async () => RESULT).mockImplementationOnce(() => new Promise<FetchResult>((r) => { release = r; }));
    const { api, events, lines } = capture({ fetchNotices });
    const first = api(req("POST", "/fetch", {}, { sites: "slack" }));
    await vi.waitFor(() => expect(fetchNotices).toHaveBeenCalledTimes(1));
    expect(await api(req("POST", "/fetch", {}, { sites: "linear" }))).toEqual({ status: 409, body: { error: "busy" } });
    expect(lines).toEqual([]);
    release(RESULT);
    const response = await first;
    expect(response.status).toBe(200);
    expect(fetchNotices).toHaveBeenCalledTimes(1);
    expect((await api(diag(getRunId(response)))).body).toMatchObject({ requestCount: 1, requestedSiteCount: 1 });
    expect(events()).toMatchObject([{ runId: getRunId(response), requestCount: 1 }]);
  });

  it("同時に押されても、読み取りは1回だけ", async () => {
    let release!: (r: FetchResult) => void;
    const fetchNotices = vi.fn(async () => RESULT).mockImplementationOnce(() => new Promise<FetchResult>((r) => { release = r; }));
    const { api, events } = capture({ fetchNotices });
    const both = Promise.all([
      api(req("POST", "/fetch", {}, { sites: "slack,calendar" })),
      api(req("POST", "/fetch", {}, { sites: "calendar,SLACK,calendar" })),
    ]);
    await vi.waitFor(() => expect(fetchNotices).toHaveBeenCalled());
    release(RESULT);
    const [first, second] = await both;
    expect([first.status, second.status]).toEqual([200, 200]);
    const runId = getRunId(first);
    expect(getRunId(second)).toBe(runId);
    expect((await api(diag(runId))).body).toMatchObject({
      runId, requestedSites: ["slack", "calendar"], requestCount: 2, requestedSiteCount: 4, executedSiteCount: 2,
    });
    expect(fetchNotices).toHaveBeenCalledTimes(1);
    const partial = {
      level: 40, runId, requestCount: 2, outcome: "partial",
      sites: {
        slack: { outcome: "completed", durationMs: 0 },
        calendar: { outcome: "failed", durationMs: 0, failure: "login_required" },
      },
    };
    expect(events()).toMatchObject([partial]);
    // 終わった後は、もう一度読み取れる
    const nextRunId = getRunId(await api(req("POST", "/fetch")));
    expect(nextRunId).not.toBe(runId);
    expect(fetchNotices).toHaveBeenCalledTimes(2);
    expect(events()).toMatchObject([partial, { runId: nextRunId, requestCount: 1 }]);
  });

  it.each([
    [new BrowserError("browser_unavailable"), 503, "browser_unavailable"],
    [new BrowserError("browser_timeout"), 504, "browser_timeout"],
    [new ModelUnavailableError("no login"), 503, "model_unavailable"],
    [new AgentRunError("model_failed", "secret page text"), 502, "model_failed"],
    [new AgentRunError("timeout"), 504, "timeout"],
    [new Error("bug"), 500, "internal_error"],
  ])("失敗 %s はエラー名と実行IDを返す", async (err, status, error) => {
    const { api, events, lines } = capture({ fetchNotices: async () => { throw err; } });
    const response = await api(req("POST", "/fetch"));
    const runId = getRunId(response);
    expect(response).toEqual({ status, body: { error, runId: expect.any(String) } });
    expect(events()).toMatchObject([{
      level: 50, runId, error, outcome: "failure",
      sites: { slack: { outcome: "not_started", durationMs: 0, failure: error } },
    }]);
    expect((await api(diag(runId))).body).toMatchObject({
      runId, error, executedSiteCount: 0,
      sites: { slack: { outcome: "not_started", failure: error }, calendar: { outcome: "not_started", failure: error } },
    });
    expect(lines.join("")).not.toContain("secret page text");
  });

  it("既知の失敗コードへ文字列化できる値でも、生データとしてログに残さない", async () => {
    const code = { toString: () => "timeout", detail: "private-error-code" };
    const { api, events, lines } = capture({
      fetchNotices: async () => { throw Object.assign(new AgentRunError("timeout"), { code }); },
    });
    const response = await api(req("POST", "/fetch", {}, { sites: "slack" }));
    expect(response).toMatchObject({ status: 500, body: { error: "internal_error" } });
    expect(events()).toMatchObject([{ outcome: "failure", error: "internal_error" }]);
    expect(lines.join("")).not.toContain(code.detail);
  });

  it.each([
    ["custom/private-notice-marker", null],
    ["google/gemini-2.5-flash", { provider: "google", id: "gemini-2.5-flash" }],
  ])("選択に失敗した場合も公開モデルの設定値だけを保持して呼び出しを0件にする (%s)", async (configuredModel, model) => {
    const { api, lines } = capture({
      configuredModel,
      fetchNotices: async () => { throw new ModelUnavailableError("未選択の候補 other-provider/private"); },
    });
    const response = await api(req("POST", "/fetch", {}, { sites: "slack" }));
    const result = (await api(diag(getRunId(response)))).body as FetchDiagnostic;
    expect(response.status).toBe(503);
    expect(result.sites.slack).toMatchObject({
      failure: "model_unavailable", outcome: "not_started",
      ai: { configuration: { mode: "explicit", model }, callCount: 0, calls: [] },
    });
    expect(result.sites.slack?.model).toBeUndefined();
    expect(JSON.stringify([result, lines])).not.toContain("private-notice-marker");
    expect(JSON.stringify([result, lines])).not.toContain("other-provider");
  });

  it("全サイト失敗でも、各サイトの診断を許可した属性だけ残す", async () => {
    const marker = "https://secret.example/hidden-body";
    const failed: SiteFetchDiagnostic = {
      coverage: "not_read",
      outcome: "failed",
      failure: "browser_timeout",
      durationMs: 1000,
      toolCalls: { open_site: 1 },
      reportedCount: null,
      acceptedCount: 0,
      excludedCounts: {},
      model: { provider: "openai-codex", id: "gpt-6-luna" },
      promptVersion: 2,
    };
    const fetchNotices: BrowserApiDeps["fetchNotices"] = async (_sites, observe) => {
      const withExtraFields = {
        ...failed,
        url: marker,
        model: { ...failed.model!, prompt: marker },
        toolCalls: { open_site: 1, [marker]: 5 },
        excludedCounts: { duplicate: 0, [marker]: 3 },
      };
      observe("slack", withExtraFields);
      observe("linear", { ...failed, failure: "timeout" });
      observe("notion", completedSite(20));
      const error = new BrowserError("browser_timeout", marker);
      error.stack = "private-error-stack";
      throw error;
    };
    const { api, events, lines } = capture({ fetchNotices });
    const response = await api(req("POST", "/fetch"));
    expect(response.status).toBe(504);
    const diagnostic = (await api(diag(getRunId(response)))).body;
    expect(diagnostic).toMatchObject({
      executedSiteCount: 3,
      sites: { slack: failed, linear: { failure: "timeout", reportedCount: null } },
    });
    expect(events()).toMatchObject([{
      outcome: "failure", level: 50, error: "browser_timeout",
      sites: {
        slack: { failure: "browser_timeout" },
        linear: { failure: "timeout" },
        notion: { outcome: "completed", durationMs: 20 },
        calendar: { outcome: "not_started", durationMs: 0, failure: "browser_timeout" },
      },
    }]);
    expect(JSON.stringify([diagnostic, response, lines])).not.toContain(marker);
    expect(lines.join("")).not.toContain("private-error-stack");
  });

  it("ログには通知・ヘッダー・任意の診断属性や許可外の成否・失敗コードを含めない", async () => {
    const { api, events, lines } = capture({
      fetchNotices: async (_sites, observe) => {
        const untrusted = {
          ...completedSite(33),
          outcome: "private-outcome" as SiteFetchDiagnostic["outcome"],
          failure: "private-failure" as SiteFetchDiagnostic["failure"],
          model: { provider: "openai-codex", id: "gpt-6-luna", detail: "private-model-detail" },
          input: "private-input",
          output: "private-output",
          ai: {
            useCase: "notification_fetch", configuration: { mode: "auto" }, callCount: 1, confirmedRevisionCount: 0,
            calls: [{
              requestedModel: null, targetModel: null, reportedModel: "gpt-6.1-terra", confirmedRevision: null,
              responseCount: 0, lastResponse: null, outcome: "completed", durationMs: 31,
            }],
          } satisfies NonNullable<SiteFetchDiagnostic["ai"]>,
        };
        observe("slack", untrusted);
        observe("notion", completedSite(2));
        return { notices: [{
          source: "slack", id: "private-user-id", title: "private-title", detail: "private-body",
          url: "https://example.test/private-url", receivedAt: 0,
        }], sites: { slack: "ok", notion: "ok" } };
      },
    });
    const response = await api(req("POST", "/fetch", { authorization: "private-header" }, { sites: "slack,notion" }));
    expect(response.status).toBe(200);
    const runId = getRunId(response);
    expect((await api(diag(runId))).body).toMatchObject({ sites: { slack: { ai: { calls: [{ reportedModel: "gpt-6.1-terra" }] } } } });
    expect(events()).toEqual([{
      level: 40, time: expect.any(Number), service: "task-inbox", event: "notification_fetch_completed",
      runId, requestCount: 1, durationMs: expect.any(Number), outcome: "partial",
      sites: { slack: { outcome: "unknown", durationMs: 33, aiMs: 31 }, notion: { outcome: "completed", durationMs: 2 } },
    }]);
    expect(lines.join("")).not.toContain("private-");
    expect(lines.join("")).not.toContain("gpt-6-luna");
    expect(lines.join("")).not.toContain("gpt-6.1-terra");
  });

  it.each([false, true])("ログの書き込みが失敗しても取得結果と履歴を返す (stderr失敗: %s)", async (stderrFails) => {
    const lines: Array<string> = [];
    const sink = vi.fn<(line: string) => void>((line) => { lines.push(line); });
    sink.mockImplementationOnce(() => { throw new Error("private-sink-error"); });
    const stderr = vi.spyOn(fs, "write").mockImplementation(() => {
      if (stderrFails) throw new Error("private-stderr-error");
    });
    try {
      const api = createBrowserApi({ logger: createNotificationLogger({ write: sink }), fetchNotices: async () => RESULT });
      const response = await api(req("POST", "/fetch"));
      const runId = getRunId(response);
      expect(response).toMatchObject({ status: 200, body: { ...RESULT, runId } });
      expect((await api(diag(runId))).body).toMatchObject({ runId });
      expect(lines).toEqual([]);
      expect(stderr).toHaveBeenCalledExactlyOnceWith(2, "[task-inbox] notification fetch log write failed\n", expect.any(Function));
      const next = await api(req("POST", "/fetch"));
      const nextRunId = getRunId(next);
      expect(nextRunId).not.toBe(runId);
      expect(sink).toHaveBeenCalledTimes(2);
      expect(lines).toHaveLength(1);
      expect(lines[0]).not.toContain("private-");
      expect(JSON.parse(lines[0])).toMatchObject({ runId: nextRunId });
    } finally {
      stderr.mockRestore();
    }
  });

  it("履歴には直近の20実行を新しい順で保持する", async () => {
    const { api } = capture({ fetchNotices: async () => RESULT });
    const runIds = [];
    for (let i = 0; i <= 20; i++) runIds.push(getRunId(await api(req("POST", "/fetch"))));
    const { runs } = (await api(diag())).body as { runs: Array<FetchDiagnostic> };
    expect(runs.map((r) => r.runId)).toEqual(runIds.slice(1).reverse());
    expect((await api(diag(runIds[0]))).status).toBe(404);
  });

  it("同一オリジンの防御がすべての経路に掛かる", async () => {
    const fetchNotices = vi.fn(async () => RESULT);
    const { api, lines } = capture({ fetchNotices });
    for (const [m, p] of [["POST", "/fetch"], ["GET", "/diagnostics"]]) {
      expect((await api(req(m, p, { "x-task-notify": undefined }))).status).toBe(403);
      expect((await api(req(m, p, { origin: "http://localhost:3000" }))).status).toBe(403);
      expect((await api({ ...req(m, p), remoteAddress: "192.168.1.5" })).status).toBe(403);
    }
    expect(fetchNotices).not.toHaveBeenCalled();
    expect(lines).toEqual([]);
  });

  it("知らない経路は 404", async () => {
    const { api, lines } = capture({ fetchNotices: async () => RESULT });
    expect((await api(req("GET", "/fetch"))).status).toBe(404);
    expect(lines).toEqual([]);
  });
});

describe("時間の内訳", () => {
  it("診断にブラウザ操作の時間を残し、ログにはブラウザ操作と AI の合計時間だけを出す", async () => {
    const { api, events } = capture({
      fetchNotices: async (_sites, observe) => {
        observe("slack", {
          ...completedSite(9000),
          toolDurationMs: { open_site: 4200, scroll: 800, read_page: -5, private: 7 } as SiteFetchDiagnostic["toolDurationMs"],
          ai: {
            useCase: "notification_fetch", configuration: { mode: "auto" }, callCount: 2, confirmedRevisionCount: 0,
            calls: [1000, 2500].map((durationMs) => ({
              requestedModel: null, targetModel: null, reportedModel: null, confirmedRevision: null,
              responseCount: 0, lastResponse: null, outcome: "completed" as const, durationMs,
            })),
          },
        });
        return { notices: [], sites: { slack: "ok" } };
      },
    });
    const response = await api(req("POST", "/fetch", {}, { sites: "slack" }));
    const diagnostic = (await api(diag(getRunId(response)))).body as FetchDiagnostic;
    expect(diagnostic.sites.slack?.toolDurationMs).toEqual({ open_site: 4200, scroll: 800 });
    expect(events()[0]).toHaveProperty("sites", { slack: { outcome: "completed", durationMs: 9000, browserMs: 5000, aiMs: 3500 } });
  });

  it("AI の時間は、診断から外れた古い呼び出しも含む全体の合計をログに出す", async () => {
    const { api, events } = capture({
      fetchNotices: async (_sites, observe) => {
        observe("slack", {
          ...completedSite(30_000),
          ai: {
            useCase: "notification_fetch", configuration: { mode: "auto" }, callCount: 14, confirmedRevisionCount: 0, totalDurationMs: 21_000,
            calls: [{ requestedModel: null, targetModel: null, reportedModel: null, confirmedRevision: null, responseCount: 0, lastResponse: null, outcome: "completed", durationMs: 1000 }],
          },
        });
        return { notices: [], sites: { slack: "ok" } };
      },
    });
    await api(req("POST", "/fetch", {}, { sites: "slack" }));
    expect(events()[0]).toHaveProperty("sites.slack.aiMs", 21_000);
  });
});

describe("画面で選んだモデル", () => {
  it("?model= のモデルを読み取りに渡す。空なら既定(undefined)", async () => {
    const fetchNotices = vi.fn(async () => RESULT);
    const { api } = capture({ fetchNotices });
    await api(req("POST", "/fetch", {}, { sites: "slack", model: "anthropic/claude-haiku-5-5" }));
    expect(fetchNotices).toHaveBeenLastCalledWith(["slack"], expect.any(Function), "anthropic/claude-haiku-5-5");
    await api(req("POST", "/fetch", {}, { sites: "slack", model: "" }));
    expect(fetchNotices).toHaveBeenLastCalledWith(["slack"], expect.any(Function), undefined);
    // id に「/」などを含むモデル(openrouter などの一覧に出るもの)も受け付ける
    for (const model of ["openrouter/anthropic/claude-haiku-5-5", "vercel-ai-gateway/x-ai/grok:free", "baseten/deepseek-ai/DeepSeek-V4@0731~1"]) {
      await api(req("POST", "/fetch", {}, { sites: "slack", model }));
      expect(fetchNotices).toHaveBeenLastCalledWith(["slack"], expect.any(Function), model);
    }
  });

  it.each(["claude", "/id", "Anthropic/x", "anthropic/", "a/b c", "a/b?x=1", "a/b|c", `a/${"x".repeat(121)}`])(
    "形の正しくないモデル名(%s)は読み取りを始めずに 400",
    async (model) => {
      const fetchNotices = vi.fn(async () => RESULT);
      const { api, lines } = capture({ fetchNotices });
      expect(await api(req("POST", "/fetch", {}, { sites: "slack", model }))).toEqual({ status: 400, body: { error: "invalid_model" } });
      expect(fetchNotices).not.toHaveBeenCalled();
      expect(lines).toEqual([]);
    },
  );

  it("使えないモデルを選んだときは、選んだ公開モデルを明示指定として診断に残す", async () => {
    const { api } = capture({
      configuredModel: "openai-codex/gpt-6-luna",
      fetchNotices: async () => { throw new ModelUnavailableError("モデル anthropic/claude-haiku-5-5 を使えません"); },
    });
    const response = await api(req("POST", "/fetch", {}, { sites: "slack", model: "anthropic/claude-haiku-5-5" }));
    expect(response).toMatchObject({ status: 503, body: { error: "model_unavailable" } });
    const result = (await api(diag(getRunId(response)))).body as FetchDiagnostic;
    expect(result.sites.slack?.ai?.configuration).toEqual({ mode: "explicit", model: { provider: "anthropic", id: "claude-haiku-5-5" } });
  });

  it("取得中に別のモデルで押されたら断り、同じモデルなら実行中の結果を返す", async () => {
    let release!: (r: FetchResult) => void;
    const fetchNotices = vi.fn(() => new Promise<FetchResult>((r) => { release = r; }));
    const { api } = capture({ fetchNotices });
    const first = api(req("POST", "/fetch", {}, { sites: "slack", model: "anthropic/claude-haiku-5-5" }));
    expect(await api(req("POST", "/fetch", {}, { sites: "slack" }))).toEqual({ status: 409, body: { error: "busy" } });
    expect(await api(req("POST", "/fetch", {}, { sites: "slack", model: "openai-codex/gpt-6-luna" }))).toEqual({ status: 409, body: { error: "busy" } });
    const same = api(req("POST", "/fetch", {}, { sites: "slack", model: "anthropic/claude-haiku-5-5" }));
    await Promise.resolve();
    release(RESULT);
    expect((await first).status).toBe(200);
    expect(await same).toEqual(await first);
    expect(fetchNotices).toHaveBeenCalledTimes(1);
  });

  it("GET /models は使えるモデルの一覧を返し、読めなければ 503", async () => {
    const list = { models: [{ provider: "anthropic", id: "claude-haiku-5-5", name: "Claude Haiku 5.5" }], defaultModel: null, autoModel: "anthropic/claude-haiku-5-5" };
    const ok = capture({ fetchNotices: async () => RESULT, listModels: async () => list });
    expect(await ok.api(req("GET", "/models"))).toEqual({ status: 200, body: list });
    const failing = capture({ fetchNotices: async () => RESULT, listModels: async () => { throw new Error("private-auth-detail"); } });
    expect(await failing.api(req("GET", "/models"))).toEqual({ status: 503, body: { error: "model_unavailable" } });
    const none = capture({ fetchNotices: async () => RESULT });
    expect(await none.api(req("GET", "/models"))).toEqual({ status: 503, body: { error: "model_unavailable" } });
  });

  it("GET /models も同じ防御を通る(別オリジン・印なしは断る)", async () => {
    const listModels = vi.fn(async () => ({ models: [], defaultModel: null, autoModel: null }));
    const { api } = capture({ fetchNotices: async () => RESULT, listModels });
    expect((await api(req("GET", "/models", { "x-task-notify": undefined }))).status).toBe(403);
    expect((await api(req("GET", "/models", { origin: "https://evil.example" }))).status).toBe(403);
    expect(listModels).not.toHaveBeenCalled();
  });
});
