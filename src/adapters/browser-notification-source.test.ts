import { describe, expect, it, vi } from "vitest";
import type { Notice } from "../notifications/notice";
import { NotificationInbox } from "../notifications/inbox";
import { type BrowserFetchResult, createBrowserNoticesApi, createBrowserNotificationSource } from "./browser-notification-source";

const n = (id: string, extra: Partial<Notice> = {}): Notice => ({ id, source: "slack", title: id, detail: "d", url: "https://app.slack.com/x", receivedAt: 1, ...extra });

describe("ブラウザで取る通知元", () => {
  it("起動時には取りに行かない", async () => {
    let called = false;
    const src = createBrowserNotificationSource({ fetch: async () => ((called = true), { notices: [], sites: { slack: "ok", calendar: "ok" } }) });
    expect(await src.load()).toEqual([]);
    expect(called).toBe(false);
  });

  it("取得したら、報告の先頭が一覧の一番上に来る順で購読者に渡す。形の違う通知は捨てる", async () => {
    const result = {
      notices: [n("slack:a"), n("slack:b"), { ...n("x"), url: "javascript:alert(1)" }, { ...n("y"), source: "evil" }, null],
      sites: { slack: "ok", calendar: "login_required" },
    } as unknown as BrowserFetchResult;
    const src = createBrowserNotificationSource({ fetch: async () => result });
    const got: string[] = [];
    src.subscribe((x) => got.push(x.id));
    const r = await src.fetchNow(["slack"]);
    expect(got).toEqual(["slack:b", "slack:a"]);
    expect(r.notices.map((x) => x.id)).toEqual(["slack:a", "slack:b"]);
    expect(r.sites).toEqual({ slack: "ok", calendar: "login_required" });
  });

  it("Linear・Notion の通知も受け付ける", async () => {
    const src = createBrowserNotificationSource({
      fetch: async () => ({ notices: [n("linear:a", { source: "linear" }), n("notion:b", { source: "notion" })], sites: { linear: "ok", notion: "ok" } }),
    });
    expect((await src.fetchNow(["slack"])).notices.map((x) => x.source)).toEqual(["linear", "notion"]);
  });

  it("購読をやめたら渡さない", async () => {
    const src = createBrowserNotificationSource({ fetch: async () => ({ notices: [n("slack:a")], sites: { slack: "ok", calendar: "ok" } }) });
    const got: string[] = [];
    const off = src.subscribe((x) => got.push(x.id));
    off();
    await src.fetchNow(["slack"]);
    expect(got).toEqual([]);
  });

  it("取得中に一覧を戻したら、後から届いた結果は渡さない", async () => {
    let resolve!: (r: BrowserFetchResult) => void;
    const src = createBrowserNotificationSource({ fetch: () => new Promise((r) => (resolve = r)) });
    const got: string[] = [];
    src.subscribe((x) => got.push(x.id));
    const p = src.fetchNow(["slack"]);
    src.discardPending();
    resolve({ runId: "reset-run", notices: [n("slack:a")], sites: { slack: "ok", calendar: "ok" } });
    expect(await p).toMatchObject({ runId: "reset-run", notices: [], discarded: true });
    expect(got).toEqual([]);
  });

  it("API は本文なしの POST /api/browser/fetch を、選んだサイトをクエリに付け、同一オリジンの印付きで呼ぶ", async () => {
    let seen: [string, RequestInit | undefined] | null = null;
    const api = createBrowserNoticesApi(async (u, init) => {
      seen = [u, init];
      return new Response(JSON.stringify({ notices: [], sites: {} }), { status: 200, headers: { "content-type": "application/json" } });
    });
    await api.fetch(["slack", "notion"]);
    expect(seen![0]).toBe("/api/browser/fetch?sites=slack%2Cnotion");
    expect(seen![1]).toMatchObject({ method: "POST", headers: { "X-Task-Notify": "1" } });
    expect(seen![1]?.body).toBeUndefined();
  });

  it("選んだモデルはクエリに付け、一覧は GET /api/browser/models で読む", async () => {
    const seen: [string, RequestInit | undefined][] = [];
    const api = createBrowserNoticesApi(async (u, init) => {
      seen.push([u, init]);
      return new Response(JSON.stringify({ notices: [], sites: {}, models: [] }), { status: 200, headers: { "content-type": "application/json" } });
    });
    await api.fetch(["slack"], "openai-codex/gpt-6.1-sol");
    await api.models();
    expect(seen[0][0]).toBe("/api/browser/fetch?sites=slack&model=openai-codex%2Fgpt-6.1-sol");
    expect(seen[1][0]).toBe("/api/browser/models");
    expect(seen[1][1]).toMatchObject({ method: "GET", headers: { "X-Task-Notify": "1" } });
  });

  it("fetchNow は選んだモデルを API に渡す(なければ undefined)", async () => {
    const fetch = vi.fn(async (..._args: unknown[]) => ({ notices: [], sites: {} }));
    const src = createBrowserNotificationSource({ fetch });
    await src.fetchNow(["slack"]);
    await src.fetchNow(["slack"], "anthropic/claude-haiku-5-5");
    expect(fetch.mock.calls).toEqual([[["slack"], undefined], [["slack"], "anthropic/claude-haiku-5-5"]]);
  });

  it("同じ通知を再取得しても、このタブに実際に入った件数を報告する", async () => {
    const inbox = new NotificationInbox();
    const result: BrowserFetchResult = { runId: "run", notices: [n("slack:a"), n("notion:b", { source: "notion" })], sites: { slack: "ok", notion: "ok" } };
    const src = createBrowserNotificationSource({ fetch: async () => result }, (id) => inbox.has(id));
    src.subscribe((notice) => inbox.receive(notice));
    inbox.receive(result.notices[0]);
    expect(await src.fetchNow(["slack", "notion"])).toMatchObject({ runId: "run", addedCounts: { notion: 1 } });
    expect((await src.fetchNow(["slack", "notion"])).addedCounts).toEqual({});
  });

  it("失敗レスポンスの実行IDを、そのIDで取得する診断に引き継ぐ", async () => {
    const calls: Array<[string, RequestInit | undefined]> = [];
    const api = createBrowserNoticesApi(async (url, init) => {
      calls.push([url, init]);
      const body = init?.method === "POST" ? { runId: "failed/run", error: "timeout" } : { runId: "failed/run" };
      return new Response(JSON.stringify(body), {
        status: init?.method === "POST" ? 504 : 200,
        headers: { "content-type": "application/json" },
      });
    });
    await expect(api.fetch(["slack"])).rejects.toMatchObject({ code: "timeout", runId: "failed/run" });
    await expect(api.diagnose("failed/run")).resolves.toMatchObject({ runId: "failed/run" });
    expect(calls[1]).toMatchObject([
      "/api/browser/diagnostics?runId=failed%2Frun",
      { method: "GET", credentials: "same-origin", headers: { "X-Task-Notify": "1" } },
    ]);
  });

  it("200 でも形の違う応答は取得の失敗にする。正しい空の一覧は0件として扱う", async () => {
    const json = (body: unknown) => async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    const fetchWith = (body: unknown) => createBrowserNotificationSource(createBrowserNoticesApi(json(body))).fetchNow(["slack"]);
    await expect(fetchWith({})).rejects.toMatchObject({ code: "unknown" });
    await expect(fetchWith({ runId: "r", notices: [], sites: null })).rejects.toMatchObject({ code: "unknown", runId: "r" });
    await expect(fetchWith({ runId: "r", notices: "x", sites: {} })).rejects.toMatchObject({ code: "unknown" });
    await expect(fetchWith({ runId: "r", notices: [], sites: { slack: "ok" } })).resolves.toMatchObject({ notices: [], sites: { slack: "ok" } });
  });
});
