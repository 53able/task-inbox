// Vite の開発サーバー・preview サーバーに /api/browser を足す。具体的なブラウザ(ego lite)とモデル(Pi のサブスクリプション)をここで選ぶ。

import type { StreamFn } from "@earendil-works/pi-agent-core";
import type { Plugin } from "vite";
import { apiPlugin } from "../http/api-middleware.ts";
import { type AgentModel, runBrowserAgent } from "./agent.ts";
import { API_PREFIX, createBrowserApi } from "./api.ts";
import { runBrief, siteOfLink } from "./brief.ts";
import { loadPlaybook } from "./playbook-file.ts";
import { createEgoBrowser, type Destinations, spawnEgoBrowser } from "./ego-browser.ts";
import { fetchAllSites } from "./fetch-all.ts";
import { ModelUnavailableError } from "./errors.ts";
import { describeModels, pickModel, PREFERRED_MODELS } from "./models.ts";

export function browserAgentPlugin(opts: { model?: string; egoBin?: string } = {}): Plugin {
  // Pi の認証(~/.pi/agent/auth.json のサブスクリプション)は、最初に使うときに読み込む。
  // 使えるモデルは呼ぶたびに問い合わせる(起動後に pi で /login し直しても反映する)
  let runtime: Promise<{ getAvailable: () => Promise<readonly AgentModel[]>; streamFn: StreamFn }> | null = null;

  const loadRuntime = () =>
    (runtime ??= (async () => {
      const { ModelRuntime } = await import("@earendil-works/pi-coding-agent");
      const rt = await ModelRuntime.create();
      const streamFn: StreamFn = (m, c, o) => rt.streamSimple(m, c, o);
      return { getAvailable: () => rt.getAvailable(), streamFn };
    })().catch((err) => {
      runtime = null; // ログインし直した後に再試行できるように
      throw err instanceof ModelUnavailableError ? err : new ModelUnavailableError(String(err));
    }));

  const available = async () => {
    const rt = await loadRuntime();
    try {
      return { rt, models: await rt.getAvailable() };
    } catch (err) {
      throw new ModelUnavailableError(String(err));
    }
  };

  // 前に着いた通知の画面(Slack・Linear)。このサーバーが動いている間だけ覚え、次の取得で最初の画面からの移動を省く
  const destinations: Destinations = new Map();

  /** 画面で選んだモデル(なければサーバーの既定)。使えなければ別のモデルに替えずに失敗させる */
  const modelFor = async (requested: string | undefined) => {
    const { rt, models } = await available();
    const configuredModel = requested ?? opts.model;
    return { rt, configuredModel, model: pickModel(models, configuredModel, PREFERRED_MODELS) };
  };

  const handle = createBrowserApi({
    configuredModel: opts.model,
    listModels: async () => describeModels((await available()).models, opts.model),
    briefTask: async (url, requested, request) => {
      // 使えないリンクなら、モデルもブラウザも用意しない
      if (!siteOfLink(url)) return { status: "stopped", reason: "unsupported_link" };
      const { rt, model } = await modelFor(requested);
      return runBrief({ browser: createEgoBrowser(spawnEgoBrowser({ bin: opts.egoBin })), model, streamFn: rt.streamFn, url, request, playbook: await loadPlaybook("brief") });
    },
    fetchNotices: async (sites, observeSite, requested) => {
      const referenceAt = Date.now();
      const { rt, models } = await available();
      // 画面で選んだモデルがあればそれだけを使う(使えなければ別のモデルに替えずに失敗させる)
      const configuredModel = requested ?? opts.model;
      const model = pickModel(models, configuredModel, PREFERRED_MODELS);
      // 利用者の方針は取得ごとに読む(編集は再起動なしで次の取得から効く)
      const playbook = await loadPlaybook("notices");
      // サイトごとに別々のエージェント・作業スペースで同時に読む
      return fetchAllSites(sites, (site) => runBrowserAgent({
        browser: createEgoBrowser(spawnEgoBrowser({ bin: opts.egoBin }), { destinations }), model, configuredModel, streamFn: rt.streamFn, sites: [site], observeSite, referenceAt, playbook,
      }));
    },
  });
  return apiPlugin("task-notify-browser-agent", { prefix: API_PREFIX, handle });
}
