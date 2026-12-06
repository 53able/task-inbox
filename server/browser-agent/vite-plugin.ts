// Vite の開発サーバー・preview サーバーに /api/browser を足す。組み立ては assemble.ts にある。

import type { Plugin } from "vite";
import { apiPlugin } from "../http/api-middleware.ts";
import { type BrowserAgentOptions, createBrowserAgentEndpoint } from "./assemble.ts";

export function browserAgentPlugin(opts: BrowserAgentOptions = {}): Plugin {
  return apiPlugin("task-notify-browser-agent", createBrowserAgentEndpoint(opts));
}
