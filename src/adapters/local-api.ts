// ブラウザから、ローカルサーバーの API(/api/*)を呼ぶ共通部品。

/** API の失敗。code はサーバーが返したエラー名(unavailable は API がない・届かない状態) */
export class LocalApiError extends Error {
  constructor(readonly code: string, readonly runId?: string) {
    super(`ローカル API エラー: ${code}`);
  }
}

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export function createLocalApiCaller(base: string, fetchImpl: Fetch = (i, init) => fetch(i, init)) {
  return async function call<T>(method: string, path: string): Promise<T> {
    let res: Response;
    try {
      res = await fetchImpl(base + path, {
        method,
        credentials: "same-origin",
        headers: { "X-Task-Notify": "1" },
      });
    } catch {
      throw new LocalApiError("unavailable");
    }
    const type = res.headers.get("content-type") ?? "";
    // 静的ホスティングや vite build 後のファイル直開きでは API がない
    if (!type.includes("application/json")) throw new LocalApiError("unavailable");
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) throw new LocalApiError(String(data.error ?? "unknown"), typeof data.runId === "string" ? data.runId : undefined);
    return data as T;
  };
}
