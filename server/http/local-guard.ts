// ローカルサーバーの API(/api/*)に共通の型と防御。HTTP サーバーの種類には依存しない。

/** 同一オリジンの画面からの呼び出しであることを示すヘッダー。別オリジンからは事前確認(CORS)なしに付けられない */
const CLIENT_HEADER = "x-task-notify";

export interface ApiRequest {
  /** 接続元の IP アドレス(Node の socket.remoteAddress) */
  remoteAddress: string | undefined;
  method: string;
  /** API の接頭辞より後ろ(例: "/fetch") */
  path: string;
  /** クエリ文字列(例: { sites: "slack,linear" })。同じ名前が複数あれば最初の値 */
  query: Record<string, string>;
  headers: Record<string, string | undefined>;
}

export interface ApiResponse {
  status: number;
  body?: unknown;
}

export const json = (status: number, body: unknown): ApiResponse => ({ status, body });

/** Host ヘッダーとして受け付ける値(ポートは任意) */
const LOCAL_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/;
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/**
 * この PC の、同じオリジンの画面からの呼び出しだけを通す。問題がなければ null。
 * - 接続元: ループバック以外(vite --host で LAN に公開した場合など)は断る
 * - Host: localhost 以外は断る(DNS リバインディング対策)
 * - Origin / Sec-Fetch-Site: 別オリジンのページからの呼び出しを断る(Vite の CORS 設定に頼らない)
 * - 独自ヘッダー: 付いていない呼び出し(フォーム送信などの CSRF)を断る
 */
export function guard(req: Pick<ApiRequest, "remoteAddress" | "headers">): ApiResponse | null {
  const h = req.headers;
  if (!LOOPBACK.has(req.remoteAddress ?? "")) return json(403, { error: "forbidden_remote" });
  if (!LOCAL_HOST_RE.test(h.host ?? "")) return json(403, { error: "forbidden_host" });
  // 同じ host:port で http と https を同時に待ち受けることはないので、どちらのスキームも同一オリジンとみなす(server.https 対応)
  if (h.origin !== undefined && h.origin !== `http://${h.host}` && h.origin !== `https://${h.host}`) return json(403, { error: "forbidden_origin" });
  if (h["sec-fetch-site"] !== undefined && h["sec-fetch-site"] !== "same-origin") return json(403, { error: "forbidden_origin" });
  if (h[CLIENT_HEADER] !== "1") return json(403, { error: "missing_client_header" });
  return null;
}
