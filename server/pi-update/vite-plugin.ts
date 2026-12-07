// Vite の開発サーバー・preview サーバーに /api/pi を足す。具体的な pi コマンドの動かし方(子プロセス)をここで選ぶ。

import type { Plugin } from "vite";
import { apiPlugin } from "../http/api-middleware.ts";
import { PI_API_PREFIX, createPiUpdateApi } from "./api.ts";
import type { PiUpdateLogger, PiUpdateStore } from "./api.ts";
import { createPiCli } from "./pi-cli.ts";

/**
 * 更新の状態は、このプロセスで1つにする。dev サーバーは vite.config.ts や server/ の変更でプラグインを作り直すが、
 * 動いている pi は残るので、作り直した API からも実行中の更新が見えるようにする(同時に2つ走らせない)
 */
const STORE_KEY = Symbol.for("task-inbox.pi-update.store");
const processStore = (): PiUpdateStore => {
  const g = globalThis as Record<symbol, PiUpdateStore | undefined>;
  return (g[STORE_KEY] ??= { current: null });
};

export function piUpdatePlugin(opts: { piBin?: string; logger?: PiUpdateLogger } = {}): Plugin {
  const handle = createPiUpdateApi({ runUpdate: createPiCli({ bin: opts.piBin }), logger: opts.logger, store: processStore() });
  return apiPlugin("task-notify-pi-update", { prefix: PI_API_PREFIX, handle });
}
