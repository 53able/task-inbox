// Vite の開発サーバー・preview サーバーに /api/browser を足す。具体的なブラウザ(ego lite)とモデル(Pi のサブスクリプション)をここで選ぶ。

import type { StreamFn } from "@earendil-works/pi-agent-core";
import type { Plugin } from "vite";
import { apiPlugin } from "../http/api-middleware.ts";
import { type AgentModel, pickModel, runBrowserAgent } from "./agent.ts";
import { API_PREFIX, createBrowserApi } from "./api.ts";
import { createEgoBrowser, spawnEgoBrowser } from "./ego-browser.ts";
import { fetchAllSites } from "./fetch-all.ts";
import { ModelUnavailableError } from "./errors.ts";

/** 指定がなければ、使えるものを上から選ぶ(安く速いモデル) */
const PREFERRED = ["openai-codex/gpt-6-luna", "anthropic/claude-haiku-5-5"];

export function browserAgentPlugin(opts: { model?: string; egoBin?: string } = {}): Plugin {
  // Pi の認証(~/.pi/agent/auth.json のサブスクリプション)は、最初に取得したときに読み込む
  let runtime: Promise<{ model: AgentModel; streamFn: StreamFn }> | null = null;

  const loadModel = () =>
    (runtime ??= (async () => {
      const { ModelRuntime } = await import("@earendil-works/pi-coding-agent");
      const rt = await ModelRuntime.create();
      const model = pickModel(await rt.getAvailable(), opts.model, PREFERRED);
      const streamFn: StreamFn = (m, c, o) => rt.streamSimple(m, c, o);
      return { model, streamFn };
    })().catch((err) => {
      runtime = null; // ログインし直した後に再試行できるように
      throw err instanceof ModelUnavailableError ? err : new ModelUnavailableError(String(err));
    }));

  const handle = createBrowserApi({
    configuredModel: opts.model,
    fetchNotices: async (sites, observeSite) => {
      const referenceAt = Date.now();
      const { model, streamFn } = await loadModel();
      // サイトごとに別々のエージェント・作業スペースで同時に読む
      return fetchAllSites(sites, (site) => runBrowserAgent({
        browser: createEgoBrowser(spawnEgoBrowser({ bin: opts.egoBin })), model, configuredModel: opts.model, streamFn, sites: [site], observeSite, referenceAt,
      }));
    },
  });
  return apiPlugin("task-notify-browser-agent", { prefix: API_PREFIX, handle });
}
