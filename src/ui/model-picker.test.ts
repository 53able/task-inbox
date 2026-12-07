// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { LocalApiError } from "../adapters/local-api";
import type { ModelListResponse } from "../browser-fetch-contract";
import { createModelPicker, loadModel } from "./model-picker";

const memory = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

const LIST: ModelListResponse = {
  models: [
    { provider: "anthropic", id: "claude-haiku-5-5", name: "Claude Haiku 5.5" },
    { provider: "openai-codex", id: "gpt-6-luna", name: "GPT-6 Luna" },
    { provider: "openai-codex", id: "gpt-6.1-sol", name: "GPT-6.1 Sol" },
  ],
  defaultModel: null,
  autoModel: "openai-codex/gpt-6-luna",
};

const flush = () => new Promise((r) => { setTimeout(r, 0); });

async function setup(opts: { storage?: ReturnType<typeof memory>; load?: () => Promise<ModelListResponse>; now?: () => number } = {}) {
  document.body.innerHTML = '<select id="m"></select><p id="n"></p>';
  const select = document.querySelector("#m") as HTMLSelectElement;
  const notice = document.querySelector("#n") as HTMLElement;
  const storage = opts.storage ?? memory();
  const load = vi.fn(opts.load ?? (async () => LIST));
  const onChange = vi.fn();
  const picker = createModelPicker({ select, notice }, { storage, load, onChange, now: opts.now });
  await flush();
  const choose = (value: string) => {
    select.value = value;
    select.dispatchEvent(new Event("change"));
  };
  const labels = () => [...select.options].map((o) => o.textContent);
  return { select, notice, storage, load, onChange, picker, choose, labels };
}

describe("取得に使うモデルの選択", () => {
  it("初めては自動で、自動で選ばれるモデルの名前と、プロバイダーごとの使えるモデルを並べる", async () => {
    const s = await setup();
    expect(s.picker.selected()).toBeUndefined();
    expect(s.select.value).toBe("");
    expect(s.labels()).toEqual(["自動(GPT-6 Luna(openai-codex/gpt-6-luna))", "Claude Haiku 5.5", "GPT-6 Luna", "GPT-6.1 Sol"]);
    expect([...s.select.querySelectorAll("optgroup")].map((g) => g.label)).toEqual(["anthropic", "openai-codex"]);
    expect(s.picker.problem()).toBeUndefined();
    expect(s.notice.textContent).toBe("");
  });

  it("サーバーの既定(BROWSER_AGENT_MODEL)があれば、先頭は「既定」と出す", async () => {
    const s = await setup({ load: async () => ({ ...LIST, defaultModel: "anthropic/claude-haiku-5-5", autoModel: "anthropic/claude-haiku-5-5" }) });
    expect(s.labels()[0]).toBe("既定(Claude Haiku 5.5(anthropic/claude-haiku-5-5))");
  });

  it("選ぶとその場で保存し、次に開いたときも残る。自動に戻せる", async () => {
    const storage = memory();
    const s = await setup({ storage });
    s.choose("anthropic/claude-haiku-5-5");
    expect(s.picker.selected()).toBe("anthropic/claude-haiku-5-5");
    expect(s.onChange).toHaveBeenCalledTimes(1);
    const reopened = await setup({ storage });
    expect(reopened.picker.selected()).toBe("anthropic/claude-haiku-5-5");
    expect(reopened.select.value).toBe("anthropic/claude-haiku-5-5");
    reopened.choose("");
    expect(reopened.picker.selected()).toBeUndefined();
    expect(loadModel(storage)).toBe("");
  });

  it("保存したモデルが使えなくなっても勝手に切り替えず、理由を出して取得を止める", async () => {
    const storage = memory({ "task-notify:fetch-model": "anthropic/claude-opus-9" });
    const s = await setup({ storage });
    expect(s.picker.selected()).toBe("anthropic/claude-opus-9");
    expect(s.select.value).toBe("anthropic/claude-opus-9");
    expect(s.labels()[1]).toBe("anthropic/claude-opus-9(使えません)");
    expect(s.picker.problem()).toContain("anthropic/claude-opus-9 は今は使えません");
    // 一覧から選び直せば取得できる
    s.choose("openai-codex/gpt-6.1-sol");
    expect(s.picker.problem()).toBeUndefined();
    expect(s.labels()).not.toContain("anthropic/claude-opus-9(使えません)");
  });

  it("自動で使えるモデルがなければ取得を止め、既定の有無で案内を変える", async () => {
    const none = await setup({ load: async () => ({ models: [], defaultModel: null, autoModel: null }) });
    expect(none.labels()).toEqual(["自動(使えるモデルなし)"]);
    expect(none.picker.problem()).toContain("/login");
    const badDefault = await setup({ load: async () => ({ ...LIST, defaultModel: "custom/x", autoModel: null }) });
    expect(badDefault.picker.problem()).toContain("既定のモデル custom/x は使えません");
  });

  it("一覧を読めなくても取得は止めず、保存した選択のまま案内だけを出す", async () => {
    const storage = memory({ "task-notify:fetch-model": "anthropic/claude-haiku-5-5" });
    const s = await setup({ storage, load: async () => { throw new LocalApiError("model_unavailable"); } });
    expect(s.picker.problem()).toBeUndefined();
    expect(s.picker.selected()).toBe("anthropic/claude-haiku-5-5");
    expect(s.labels()).toEqual(["自動", "anthropic/claude-haiku-5-5"]);
    expect(s.notice.textContent).toContain("モデルの一覧を読めませんでした");
    const stat = await setup({ load: async () => { throw new LocalApiError("unavailable"); } });
    expect(stat.notice.textContent).toBe("この起動方法ではモデルの一覧を読めません(取得は自動で選ぶモデルで行います)");
  });

  it("長すぎる保存値は自動として扱う", () => {
    expect(loadModel(memory({ "task-notify:fetch-model": "x".repeat(201) }))).toBe("");
    expect(loadModel(null)).toBe("");
  });

  it("フォーカスで一覧を読み直す(10秒に1回まで)。使えるかが変わったら onChange で知らせる", async () => {
    let t = 0;
    let list: ModelListResponse = { models: [], defaultModel: null, autoModel: null };
    const s = await setup({ now: () => t, load: async () => list });
    // 初回の読み込みで「取得できない」に変わったことも知らせる
    expect(s.picker.problem()).toBeDefined();
    expect(s.onChange).toHaveBeenCalledTimes(1);
    list = LIST;
    t = 5000;
    s.select.dispatchEvent(new Event("focus"));
    await flush();
    expect(s.load).toHaveBeenCalledTimes(1);
    t = 10_000;
    s.select.dispatchEvent(new Event("focus"));
    await flush();
    expect(s.load).toHaveBeenCalledTimes(2);
    expect(s.picker.problem()).toBeUndefined();
    expect(s.onChange).toHaveBeenCalledTimes(2);
  });

  it("読み直しで内容が変わらなければ選択肢を作り直さない", async () => {
    const s = await setup();
    const first = s.select.options[1];
    await s.picker.reload();
    expect(s.select.options[1]).toBe(first);
  });

  it("読み込み中に選択を変えても、最後に知らせた状態と比べて知らせる", async () => {
    let resolve!: (l: ModelListResponse) => void;
    let first = true;
    const broken = { ...LIST, defaultModel: "anthropic/claude-haiku-5-5", autoModel: null };
    const s = await setup({
      storage: memory({ "task-notify:fetch-model": "openai-codex/gpt-6-luna" }),
      load: () => (first ? ((first = false), Promise.resolve(broken)) : new Promise((r) => { resolve = r; })),
    });
    expect(s.picker.problem()).toBeUndefined();
    const pending = s.picker.reload();
    s.choose(""); // 既定に切り替える → 既定のモデルは使えない
    expect(s.picker.problem()).toContain("既定のモデル");
    const calls = s.onChange.mock.calls.length;
    resolve({ ...broken, autoModel: "anthropic/claude-haiku-5-5" });
    await pending;
    expect(s.picker.problem()).toBeUndefined();
    expect(s.onChange.mock.calls.length).toBe(calls + 1);
  });

  it("選択肢を開いている(フォーカス中)間は作り直さず、フォーカスが外れたら反映する", async () => {
    let list = LIST;
    const s = await setup({ load: async () => list });
    s.select.focus();
    const before = s.select.options[1];
    list = { ...LIST, models: [...LIST.models, { provider: "anthropic", id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" }] };
    await s.picker.reload();
    expect(s.select.options[1]).toBe(before);
    expect(s.labels()).toHaveLength(4);
    s.select.blur();
    expect(s.labels()).toHaveLength(5);
  });

  it("後から届いた古い一覧で新しい一覧を上書きしない", async () => {
    const resolvers: Array<(l: ModelListResponse) => void> = [];
    const s = await setup({ load: () => new Promise((r) => { resolvers.push(r); }) });
    const second = s.picker.reload();
    resolvers[1](LIST);
    await second;
    resolvers[0]({ models: [], defaultModel: null, autoModel: null });
    await flush();
    expect(s.labels()).toHaveLength(4);
  });
});
