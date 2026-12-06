// Vite の開発サーバー・preview サーバーに /api/pi を足す。組み立ては assemble.ts にある。

import type { Plugin } from "vite";
import { apiPlugin } from "../http/api-middleware.ts";
import { createPiUpdateEndpoint, type PiUpdateOptions } from "./assemble.ts";

export function piUpdatePlugin(opts: PiUpdateOptions = {}): Plugin {
  return apiPlugin("task-notify-pi-update", createPiUpdateEndpoint(opts));
}
