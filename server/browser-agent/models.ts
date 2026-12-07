// 通知の取得に使うモデルの決まり: 名前の形、自動で選ぶ順番、画面に出す一覧。Pi の実体(ModelRuntime)には依存しない。

import type { ModelListResponse } from "../../src/browser-fetch-contract.ts";
import { ModelUnavailableError } from "./errors.ts";

/** 指定がなければ、使えるものを上から選ぶ(安く速いモデル) */
export const PREFERRED_MODELS: ReadonlyArray<string> = ["openai-codex/gpt-6-luna", "anthropic/claude-haiku-5-5"];

/**
 * 「provider/id」の形。id には「/」も入る(例: openrouter/anthropic/claude-…)。Pi 同梱のモデルの id に使われる文字に合わせる。
 * 画面から受け取る名前はこの形だけを受け付け、一覧にもこの形のモデルだけを出す(出したモデルを 400 にしない)
 */
const MODEL_RE = /^[a-z0-9][a-z0-9-]{0,39}\/[A-Za-z0-9._:/@~-]{1,120}$/;
export const isModelName = (value: string) => MODEL_RE.test(value);

/**
 * 使えるモデル(available)から取得に使うモデルを選ぶ。名前は「provider/id」。
 * 指定(wanted)があればそれだけを探し、なければ失敗にする。指定がなければ preferred の順に探し、どれもなければ先頭を使う
 */
export function pickModel<M extends { provider: string; id: string }>(available: ReadonlyArray<M>, wanted: string | undefined, preferred: ReadonlyArray<string>): M {
  const names = wanted ? [wanted] : preferred;
  const model = names.map((w) => available.find((m) => `${m.provider}/${m.id}` === w)).find(Boolean) ?? (wanted ? undefined : available[0]);
  if (!model) throw new ModelUnavailableError(wanted ? `モデル ${wanted} を使えません` : "Pi で使えるモデルがありません");
  return model;
}

const nameOf = (m: { provider: string; id: string }) => `${m.provider}/${m.id}`;

/** 使えるモデル(available)から、画面に出す一覧を作る。configured はサーバーの既定(BROWSER_AGENT_MODEL) */
export function describeModels(
  available: ReadonlyArray<{ provider: string; id: string; name?: unknown }>,
  configured: string | undefined,
): ModelListResponse {
  let autoModel: string | null = null;
  try {
    autoModel = nameOf(pickModel(available, configured, PREFERRED_MODELS));
  } catch {
    // 既定のモデルが使えない。一覧は返し、画面で別のモデルを選べるようにする
  }
  return {
    models: available.flatMap(({ provider, id, name }) =>
      isModelName(nameOf({ provider, id })) ? [{ provider, id, name: typeof name === "string" && name ? name : id }] : [],
    ),
    defaultModel: configured ?? null,
    autoModel,
  };
}
