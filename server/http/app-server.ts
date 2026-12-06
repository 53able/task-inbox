// パッケージの CLI 用の HTTP サーバー。ビルド済みの画面(dist)と API を1つのプロセスで配信する。
// Vite の preview は本番用ではないため使わず、node:http と sirv(Vite の preview も内部で使う静的配信)で組む。

import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import sirv from "sirv";
import { type ApiMiddlewareOptions, createApiMiddleware, send } from "./api-middleware.ts";

type Middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => void | Promise<void>;

export interface AppServerOptions {
  /** vite build の出力先(index.html があるディレクトリ) */
  distDir: string;
  apis: readonly ApiMiddlewareOptions[];
}

const isApiPath = (url: string | undefined) => {
  const path = (url ?? "/").split("?")[0];
  return path === "/api" || path.startsWith("/api/");
};

/** どの API にも当たらなかった /api/* は、画面の index.html ではなく 404 を返す(呼び出し側が JSON を期待するため) */
const apiNotFound: Middleware = (req, res, next) => {
  if (!isApiPath(req.url)) return next();
  send(res, { status: 404, body: { error: "not_found" } });
};

/** 処理の途中で失敗したときの応答。/api/* は画面が JSON を期待するので JSON で返す */
const fail = (req: IncomingMessage, res: ServerResponse, status: number) => {
  if (res.writableEnded) return; // 応答を送り終えた後の失敗は、送った応答を壊さない
  if (res.headersSent) return void res.destroy();
  if (isApiPath(req.url)) return send(res, { status, body: { error: status === 404 ? "not_found" : "internal_error" } });
  res.statusCode = status;
  res.end();
};

/**
 * 画面を別のサイトの iframe に埋め込ませない(埋め込んだ画面で「Pi を更新」などを押させるクリックジャッキングを防ぐ)。
 * iframe の中からの要求は同一オリジンになり、API の guard では断れないため、画面の側で断る
 */
const setPageHeaders = (res: ServerResponse) => {
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
  res.setHeader("X-Content-Type-Options", "nosniff");
};

/** 1つのプロセスで IPv4・IPv6 の両方を待ち受けられるように、サーバーではなく要求の処理を返す */
export function createAppHandler(opts: AppServerOptions): RequestListener {
  // single: 画面の中の URL(?reset など)も index.html を返す。dotfiles は既定で配信しない
  const assets = sirv(opts.distDir, { single: true, etag: true, setHeaders: setPageHeaders });
  const chain: Middleware[] = [...opts.apis.map((api) => createApiMiddleware(api)), apiNotFound, assets];
  return (req, res) => {
    // sirv はファイルの読み込みストリームの error を受けない。配信中にファイルが消えると(起動したまま入れ直したなど)
    // 未処理の error でプロセスごと落ちるので、ここで受けて接続だけを切る
    res.on("pipe", (src) => src.on("error", () => res.destroy()));
    const run = (i: number): void => {
      const mw = chain[i];
      if (!mw) return fail(req, res, 404);
      // 同期的に投げた例外も Promise の失敗として受ける(Promise.resolve(mw(...)) では受けられない)
      new Promise<void>((resolve) => resolve(mw(req, res, () => run(i + 1)))).catch(() => fail(req, res, 500));
    };
    run(0);
  };
}
