// /api/pi の組み立て。具体的な pi コマンドの動かし方(子プロセス)をここで選ぶ。
// HTTP サーバーの種類には依存しない(Vite のプラグインとパッケージの CLI の両方から使う)。

import type { ApiMiddlewareOptions } from "../http/api-middleware.ts";
import { PI_API_PREFIX, createPiUpdateApi, type PiUpdateLogger, type PiUpdateStore } from "./api.ts";
import { createPiCli } from "./pi-cli.ts";

export interface PiUpdateOptions {
  /** pi コマンドの場所(PATH にない場合) */
  piBin?: string;
  logger?: PiUpdateLogger;
}

/**
 * 更新の状態は、このプロセスで1つにする。dev サーバーは vite.config.ts や server/ の変更でプラグインを作り直すが、
 * 動いている pi は残るので、作り直した API からも実行中の更新が見えるようにする(同時に2つ走らせない)
 */
const STORE_KEY = Symbol.for("task-inbox.pi-update.store");
const processStore = (): PiUpdateStore => {
  const g = globalThis as Record<symbol, PiUpdateStore | undefined>;
  return (g[STORE_KEY] ??= { current: null });
};

export function createPiUpdateEndpoint(opts: PiUpdateOptions = {}): ApiMiddlewareOptions {
  const handle = createPiUpdateApi({ runUpdate: createPiCli({ bin: opts.piBin }), logger: opts.logger, store: processStore() });
  return { prefix: PI_API_PREFIX, handle };
}
