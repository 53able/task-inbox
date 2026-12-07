import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ApiRequest } from "./local-guard.ts";
import { createApiMiddleware } from "./api-middleware.ts";

/** 応答として書き込まれた内容 */
interface Captured {
  status?: number;
  headers: Record<string, string>;
  body?: string;
  next?: boolean;
}

function call(opts: { method: string; url: string; headers?: Record<string, string>; body?: string; remote?: string }) {
  const seen: Array<ApiRequest> = [];
  const mw = createApiMiddleware({
    prefix: "/api/x",
    handle: async (r) => (seen.push(r), ({ status: 200, body: { ok: true } })),
  });
  const stream = Readable.from(opts.body ? [Buffer.from(opts.body)] : []);
  const req = Object.assign(stream, {
    method: opts.method,
    url: opts.url,
    headers: { host: "localhost:5173", "x-task-notify": "1", ...opts.headers },
    socket: { remoteAddress: opts.remote ?? "127.0.0.1" },
  }) as unknown as IncomingMessage;
  const out: Captured = { headers: {} };
  const res = {
    set statusCode(v: number) { out.status = v; },
    setHeader: (k: string, v: string) => void (out.headers[k.toLowerCase()] = v),
    end: (b?: string) => void (out.body = b),
  } as unknown as ServerResponse;
  return mw(req, res, () => void (out.next = true)).then(() => ({ out, seen }));
}

describe("API ミドルウェア", () => {
  it("接頭辞の外は次へ回す", async () => {
    expect((await call({ method: "GET", url: "/src/main.ts" })).out.next).toBe(true);
  });

  it("本文のない POST を API に渡す", async () => {
    const { out, seen } = await call({ method: "POST", url: "/api/x/fetch" });
    expect(out.status).toBe(200);
    expect(out.headers["cache-control"]).toBe("no-store");
    expect(seen[0]).toMatchObject({ method: "POST", path: "/fetch", remoteAddress: "127.0.0.1", query: {} });
  });

  it("クエリ文字列を渡す(同じ名前は最初の値)", async () => {
    const { seen } = await call({ method: "POST", url: "/api/x/fetch?sites=slack,linear&sites=notion" });
    expect(seen[0]).toMatchObject({ path: "/fetch", query: { sites: "slack,linear" } });
  });

  it("本文付きの要求は読まずに断る", async () => {
    const r = await call({ method: "POST", url: "/api/x/fetch", headers: { "content-type": "application/json", "content-length": "2" }, body: "{}" });
    expect(r.out.status).toBe(413);
    expect(r.seen).toEqual([]);
  });

  it("API が投げたら 500 internal_error", async () => {
    const mw = createApiMiddleware({ prefix: "/api/x", handle: async () => Promise.reject(new Error("bug")) });
    const out: Partial<Captured> = {};
    const req = Object.assign(Readable.from([]), { method: "GET", url: "/api/x/s", headers: { host: "localhost:5173" }, socket: { remoteAddress: "127.0.0.1" } }) as unknown as IncomingMessage;
    const res = { set statusCode(v: number) { out.status = v; }, setHeader: () => {}, end: (b?: string) => void (out.body = b) } as unknown as ServerResponse;
    await mw(req, res, () => {});
    expect(out).toEqual({ status: 500, body: '{"error":"internal_error"}' });
  });
});
