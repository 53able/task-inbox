// Vite の開発サーバー・preview サーバーに API を足すための共通部品。Node の req/res と ApiRequest/ApiResponse の変換だけを行う。
// 防御(local-guard の guard)は各 API の handle が掛ける。

import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import type { ApiRequest, ApiResponse } from "./local-guard.ts";

function send(res: ServerResponse, out: ApiResponse): void {
  res.statusCode = out.status;
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(out.body ?? {}));
}

export interface ApiMiddlewareOptions {
  /** 例: "/api/browser" */
  prefix: string;
  handle: (req: ApiRequest) => Promise<ApiResponse>;
}

export function createApiMiddleware(opts: ApiMiddlewareOptions) {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (!req.url?.startsWith(opts.prefix)) return next();
    const url = new URL(req.url, "http://localhost");
    if (url.pathname !== opts.prefix && !url.pathname.startsWith(opts.prefix + "/")) return next();
    const headers: ApiRequest["headers"] = {};
    for (const [k, v] of Object.entries(req.headers)) headers[k] = Array.isArray(v) ? v[0] : v;
    // 本文を受け取る API はないので、本文付きの要求は読まずに断る
    if (req.headers["transfer-encoding"] !== undefined || Number(req.headers["content-length"] ?? 0) > 0) {
      req.resume();
      return send(res, { status: 413, body: { error: "body_not_accepted" } });
    }
    try {
      const query: ApiRequest["query"] = {};
      for (const [k, v] of url.searchParams) if (!Object.hasOwn(query, k)) query[k] = v;
      send(res, await opts.handle({ remoteAddress: req.socket.remoteAddress, method: req.method ?? "GET", path: url.pathname.slice(opts.prefix.length) || "/", query, headers }));
    } catch {
      send(res, { status: 500, body: { error: "internal_error" } });
    }
  };
}

/** API を開発サーバーと preview サーバーの両方に足す Vite プラグイン */
export function apiPlugin(name: string, opts: ApiMiddlewareOptions): Plugin {
  const middleware = createApiMiddleware(opts);
  // connect はミドルウェアの戻り値の Promise を待たない。失敗は中で 500 の応答にしている
  const handler = (req: IncomingMessage, res: ServerResponse, next: () => void): void => void middleware(req, res, next);
  return {
    name,
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
  };
}
