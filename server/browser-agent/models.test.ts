import { getBuiltinModels, getBuiltinProviders } from "@earendil-works/pi-ai/providers/all";
import { describe, expect, it } from "vitest";
import { describeModels, isModelName, PREFERRED_MODELS } from "./models.ts";

const m = (provider: string, id: string, name?: unknown) => ({ provider, id, name });

describe("画面に出すモデルの一覧", () => {
  it("Pi 同梱のモデルはすべて形の検査を通る(一覧に出たモデルを 400 にしない)", () => {
    const names = getBuiltinProviders().flatMap((provider) => getBuiltinModels(provider).map(({ id }) => `${provider}/${id}`));
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((name) => !isModelName(name))).toEqual([]);
  });

  it("既定がなければ、PREFERRED の順で自動のモデルを決める", () => {
    const available = [m("anthropic", "claude-haiku-5-5", "Claude Haiku 5.5"), m("openai-codex", "gpt-6-luna", "GPT-6 Luna")];
    expect(describeModels(available, undefined)).toEqual({
      models: [
        { provider: "anthropic", id: "claude-haiku-5-5", name: "Claude Haiku 5.5" },
        { provider: "openai-codex", id: "gpt-6-luna", name: "GPT-6 Luna" },
      ],
      defaultModel: null,
      autoModel: PREFERRED_MODELS[0],
    });
  });

  it("既定(BROWSER_AGENT_MODEL)が使えれば自動はそれ、使えなければ null(一覧は返す)", () => {
    const available = [m("anthropic", "claude-haiku-5-5"), m("openai-codex", "gpt-6-luna")];
    expect(describeModels(available, "anthropic/claude-haiku-5-5")).toMatchObject({ defaultModel: "anthropic/claude-haiku-5-5", autoModel: "anthropic/claude-haiku-5-5" });
    expect(describeModels(available, "custom/x")).toMatchObject({ defaultModel: "custom/x", autoModel: null, models: { length: 2 } });
  });

  it("名前のないモデルは id で出し、受け付けない形のモデル(独自設定など)は一覧に出さない", () => {
    const listed = describeModels([m("anthropic", "a", ""), m("Custom", "x"), m("local", "has space"), m("local", "ok", 3)], undefined);
    expect(listed.models).toEqual([{ provider: "anthropic", id: "a", name: "a" }, { provider: "local", id: "ok", name: "ok" }]);
  });
});
