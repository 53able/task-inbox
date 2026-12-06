import { describe, expect, it, vi } from "vitest";
import type { FetchDiagnostic, SiteFetchDiagnostic } from "../../src/browser-fetch-contract.ts";
import type { ApiRequest, ApiResponse } from "../http/local-guard.ts";
import { createBrowserApi, type BrowserApiDeps } from "./api.ts";
import { AgentRunError, type FetchResult, ModelUnavailableError } from "./errors.ts";
import { BrowserError } from "./browser.ts";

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

describe("通知の取得 API", () => {
  it("取得の結果を返す", async () => {
    const api = createBrowserApi({ fetchNotices: async () => RESULT });
    expect(await api(req("POST", "/fetch"))).toEqual({ status: 200, body: { ...RESULT, runId: expect.any(String) } });
  });

  it("?sites= で選んだサイトだけを読む。指定がなければ全部、知っているサイトがなければ 400", async () => {
    const fetchNotices = vi.fn(async () => RESULT);
    const api = createBrowserApi({ fetchNotices });
    await api(req("POST", "/fetch", {}, { sites: "notion,slack,jira" }));
    expect(fetchNotices).toHaveBeenLastCalledWith(["slack", "notion"], expect.any(Function));
    await api(req("POST", "/fetch"));
    expect(fetchNotices).toHaveBeenLastCalledWith(["slack", "linear", "notion", "calendar"], expect.any(Function));
    expect(await api(req("POST", "/fetch", {}, { sites: "jira" }))).toEqual({ status: 400, body: { error: "no_sites" } });
    expect(await api(req("POST", "/fetch", {}, { sites: "" }))).toEqual({ status: 400, body: { error: "no_sites" } });
    expect(fetchNotices).toHaveBeenCalledTimes(2);
  });

  it("取得中に別のサイトで要求されたら 409 で断り、実行中の取得は続ける", async () => {
    let release!: (r: FetchResult) => void;
    const fetchNotices = vi.fn(async () => RESULT).mockImplementationOnce(() => new Promise<FetchResult>((r) => (release = r)));
    const api = createBrowserApi({ fetchNotices });
    const first = api(req("POST", "/fetch", {}, { sites: "slack" }));
    await vi.waitFor(() => expect(fetchNotices).toHaveBeenCalledTimes(1));
    expect(await api(req("POST", "/fetch", {}, { sites: "linear" }))).toEqual({ status: 409, body: { error: "busy" } });
    release(RESULT);
    const response = await first;
    expect(response.status).toBe(200);
    expect(fetchNotices).toHaveBeenCalledTimes(1);
    expect((await api(diag(getRunId(response)))).body).toMatchObject({ requestCount: 1, requestedSiteCount: 1 });
  });

  it("同時に押されても、読み取りは1回だけ", async () => {
    let release!: (r: FetchResult) => void;
    const fetchNotices = vi.fn(async () => RESULT).mockImplementationOnce(() => new Promise<FetchResult>((r) => (release = r)));
    const api = createBrowserApi({ fetchNotices });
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
    // 終わった後は、もう一度読み取れる
    expect(getRunId(await api(req("POST", "/fetch")))).not.toBe(runId);
    expect(fetchNotices).toHaveBeenCalledTimes(2);
  });

  it.each([
    [new BrowserError("browser_unavailable"), 503, "browser_unavailable"],
    [new BrowserError("browser_timeout"), 504, "browser_timeout"],
    [new ModelUnavailableError("no login"), 503, "model_unavailable"],
    [new AgentRunError("model_failed", "secret page text"), 502, "model_failed"],
    [new AgentRunError("timeout"), 504, "timeout"],
    [new Error("bug"), 500, "internal_error"],
  ])("失敗 %s はエラー名と実行IDを返す", async (err, status, error) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const api = createBrowserApi({ fetchNotices: async () => Promise.reject(err) });
    const response = await api(req("POST", "/fetch"));
    const runId = getRunId(response);
    expect(response).toEqual({ status, body: { error, runId: expect.any(String) } });
    expect(warn).toHaveBeenCalledExactlyOnceWith(`[task-notify] 通知の取得に失敗: ${error}`);
    expect((await api(diag(runId))).body).toMatchObject({
      runId, error, executedSiteCount: 0,
      sites: { slack: { outcome: "not_started", failure: error }, calendar: { outcome: "not_started", failure: error } },
    });
    warn.mockRestore();
  });

  it.each([
    ["custom/private-notice-marker", null],
    ["google/gemini-2.5-flash", { provider: "google", id: "gemini-2.5-flash" }],
  ])("選択に失敗した場合も公開モデルの設定値だけを保持して呼び出しを0件にする (%s)", async (configuredModel, model) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const api = createBrowserApi({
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
      expect(JSON.stringify([result, warn.mock.calls])).not.toContain("private-notice-marker");
      expect(JSON.stringify([result, warn.mock.calls])).not.toContain("other-provider");
    } finally {
      warn.mockRestore();
    }
  });

  it("全サイト失敗でも、各サイトの診断を許可した属性だけ残す", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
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
      throw new BrowserError("browser_timeout", marker);
    };
    const api = createBrowserApi({ fetchNotices });
    const response = await api(req("POST", "/fetch", {}, { sites: "slack,linear" }));
    expect(response.status).toBe(504);
    const diagnostic = (await api(diag(getRunId(response)))).body;
    expect(diagnostic).toMatchObject({
      executedSiteCount: 2,
      sites: { slack: failed, linear: { failure: "timeout", reportedCount: null } },
    });
    expect(JSON.stringify([diagnostic, response, warn.mock.calls])).not.toContain(marker);
    warn.mockRestore();
  });

  it("履歴には直近の20実行を新しい順で保持する", async () => {
    const api = createBrowserApi({ fetchNotices: async () => RESULT });
    const runIds = [];
    for (let i = 0; i <= 20; i++) runIds.push(getRunId(await api(req("POST", "/fetch"))));
    const { runs } = (await api(diag())).body as { runs: FetchDiagnostic[] };
    expect(runs.map((r) => r.runId)).toEqual(runIds.slice(1).reverse());
    expect((await api(diag(runIds[0]))).status).toBe(404);
  });

  it("同一オリジンの防御がすべての経路に掛かる", async () => {
    const fetchNotices = vi.fn(async () => RESULT);
    const api = createBrowserApi({ fetchNotices });
    for (const [m, p] of [["POST", "/fetch"], ["GET", "/diagnostics"]]) {
      expect((await api(req(m, p, { "x-task-notify": undefined }))).status).toBe(403);
      expect((await api(req(m, p, { origin: "http://localhost:3000" }))).status).toBe(403);
      expect((await api({ ...req(m, p), remoteAddress: "192.168.1.5" })).status).toBe(403);
    }
    expect(fetchNotices).not.toHaveBeenCalled();
  });

  it("知らない経路は 404", async () => {
    expect((await createBrowserApi({ fetchNotices: async () => RESULT })(req("GET", "/fetch"))).status).toBe(404);
  });
});
