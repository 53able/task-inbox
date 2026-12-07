// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { LocalApiError } from "../adapters/local-api";
import type { PiUpdateRun, PiUpdateStatusResponse, PiUpdateTarget } from "../pi-update-contract";
import { createPiUpdateControl } from "./pi-update-control";

const flush = () => new Promise((r) => { setTimeout(r, 0); });

const run = (over: Partial<PiUpdateRun> = {}): PiUpdateRun => ({ runId: "run-1", target: "self", state: "running", startedAt: 1000, output: "", ...over });

async function setup(opts: { status?: () => Promise<PiUpdateStatusResponse>; start?: (target: PiUpdateTarget) => Promise<PiUpdateStatusResponse> } = {}) {
  document.body.innerHTML = `
    <span id="g" hidden><button id="s" type="button">Pi を更新</button><button id="e" type="button">Pi の拡張を更新</button></span>
    <p id="st"></p><details id="d" hidden><summary>pi の出力</summary><pre id="o"></pre></details>`;
  const el = <T extends HTMLElement>(id: string) => document.querySelector(`#${id}`) as T;
  const group = el("g");
  const buttons = { self: el<HTMLButtonElement>("s"), extensions: el<HTMLButtonElement>("e") };
  const statusEl = el("st");
  const details = el<HTMLDetailsElement>("d");
  const output = el("o");
  const status = vi.fn(opts.status ?? (async () => ({ run: null })));
  const start = vi.fn(opts.start ?? (async (target: PiUpdateTarget) => ({ run: run({ target }) })));
  /** 状態を確かめる予約。テストから1回ずつ進める */
  const timers: Array<() => void> = [];
  createPiUpdateControl({ group, buttons, status: statusEl, details, output }, { api: { status, start }, schedule: (fn) => void timers.push(fn) });
  await flush();
  const tick = async () => {
    timers.shift()?.();
    await flush();
  };
  const disabled = () => [buttons.self, buttons.extensions].map((b) => b.getAttribute("aria-disabled"));
  return { group, buttons, statusEl, details, output, status, start, timers, tick, disabled };
}

describe("Pi の更新のボタン", () => {
  it("API を使えると分かったらボタンを出す。まだ更新していなければ何も表示しない", async () => {
    const s = await setup();
    expect(s.group.hidden).toBe(false);
    expect(s.disabled()).toEqual(["false", "false"]);
    expect(s.statusEl.textContent).toBe("");
    expect(s.details.hidden).toBe(true);
  });

  it("API がない起動方法では、ボタンを出さない", async () => {
    const s = await setup({ status: async () => { throw new LocalApiError("unavailable"); } });
    expect(s.group.hidden).toBe(true);
    expect(s.statusEl.textContent).toBe("");
  });

  it("押すと確認なしで始め、実行中は両方のボタンを押せなくする(フォーカスは外さない)", async () => {
    const s = await setup();
    s.buttons.self.focus();
    s.buttons.self.click();
    await flush();
    expect(s.start).toHaveBeenCalledWith("self");
    expect(s.disabled()).toEqual(["true", "true"]);
    expect(s.buttons.self.disabled).toBe(false);
    expect(document.activeElement).toBe(s.buttons.self);
    expect(s.buttons.self.getAttribute("aria-busy")).toBe("true");
    expect(s.buttons.extensions.getAttribute("aria-busy")).toBe("false");
    expect(s.statusEl.textContent).toContain("Pi 本体を更新しています");
  });

  it("実行中に押しても、もう一度は始めない", async () => {
    const s = await setup();
    s.buttons.extensions.click();
    s.buttons.extensions.click();
    s.buttons.self.click();
    await flush();
    s.buttons.self.click();
    await flush();
    expect(s.start).toHaveBeenCalledTimes(1);
    expect(s.start).toHaveBeenCalledWith("extensions");
  });

  it("実行中は状態を確かめ続け、途中の出力を出し、終わったら結果を出してボタンを戻す", async () => {
    const states = [run({ output: "Updating pi..." }), run({ state: "succeeded", durationMs: 12_300, output: "Updating pi...\nUpdated pi from 1.8.0 to 1.9.0" })];
    const s = await setup();
    s.status.mockImplementation(async () => ({ run: states.shift() ?? null }));
    s.buttons.self.click();
    await flush();
    await s.tick();
    expect(s.output.textContent).toBe("Updating pi...");
    expect(s.details.hidden).toBe(false);
    expect(s.disabled()).toEqual(["true", "true"]);
    await s.tick();
    expect(s.statusEl.textContent).toBe("Pi 本体の更新が終わりました(12秒)。結果は「pi の出力」で確認できます");
    expect(s.statusEl.classList.contains("is-error")).toBe(false);
    expect(s.output.textContent).toContain("Updated pi from 1.8.0 to 1.9.0");
    expect(s.details.open).toBe(false);
    expect(s.disabled()).toEqual(["false", "false"]);
    // 終わったら確かめるのをやめる
    expect(s.timers).toHaveLength(0);
  });

  it.each<[PiUpdateRun["failure"], string]>([
    ["pi_unavailable", "pi コマンドが見つかりません"],
    ["exit_nonzero", "pi が失敗を報告しました"],
    ["timeout", "時間内に終わらなかった"],
    ["internal_error", "サーバーで問題が起きました"],
  ])("失敗(%s)は理由を出したままにし、出力を開いて見せる", async (failure, text) => {
    const s = await setup();
    s.status.mockResolvedValue({ run: run({ target: "extensions", state: "failed", failure, output: "Error: npm failed" }) });
    s.buttons.extensions.click();
    await flush();
    await s.tick();
    expect(s.statusEl.textContent).toContain("Pi の拡張の更新に失敗しました");
    expect(s.statusEl.textContent).toContain(text);
    expect(s.statusEl.classList.contains("is-error")).toBe(true);
    expect(s.details.open).toBe(true);
    expect(s.output.textContent).toBe("Error: npm failed");
    expect(s.disabled()).toEqual(["false", "false"]);
  });

  it("契約にない失敗の理由は、そのまま画面に出さない", async () => {
    const s = await setup({ status: async () => ({ run: run({ state: "failed", failure: "<b>x</b>" as never }) }) });
    expect(s.statusEl.textContent).toBe("Pi 本体の更新に失敗しました。サーバーで問題が起きました。もう一度試してください。");
  });

  it("開いたときに実行中の更新があれば、続きを追う(開き直しても状態を失わない)", async () => {
    const s = await setup({ status: async () => ({ run: run({ target: "extensions", output: "Updating..." }) }) });
    expect(s.disabled()).toEqual(["true", "true"]);
    expect(s.statusEl.textContent).toContain("Pi の拡張を更新しています");
    expect(s.timers).toHaveLength(1);
    s.status.mockResolvedValue({ run: run({ target: "extensions", state: "succeeded", durationMs: 4000 }) });
    await s.tick();
    expect(s.statusEl.textContent).toContain("Pi の拡張の更新が終わりました(4秒)");
  });

  it("開いたときに、前の失敗が残っていれば出す", async () => {
    const s = await setup({ status: async () => ({ run: run({ state: "failed", failure: "exit_nonzero", output: "Error" }) }) });
    expect(s.statusEl.textContent).toContain("Pi 本体の更新に失敗しました");
    expect(s.disabled()).toEqual(["false", "false"]);
    expect(s.timers).toHaveLength(0);
  });

  it("状態を確かめられない間も実行中のままにし、確かめられたら表示を戻す", async () => {
    const s = await setup();
    s.buttons.self.click();
    await flush();
    s.status.mockRejectedValueOnce(new LocalApiError("unavailable"));
    await s.tick();
    expect(s.statusEl.textContent).toContain("状態を確認できません");
    expect(s.disabled()).toEqual(["true", "true"]);
    s.status.mockResolvedValue({ run: run({ state: "succeeded", durationMs: 1000 }) });
    await s.tick();
    expect(s.statusEl.textContent).toContain("Pi 本体の更新が終わりました");
    expect(s.statusEl.classList.contains("is-error")).toBe(false);
  });

  it.each<[string, PiUpdateRun | null]>([
    ["記録がない", null],
    ["自分より前に始まった別の更新になっている", run({ runId: "run-9", startedAt: 0 })],
  ])("サーバーが再起動して実行中の更新が%sときは、結果を確認できないと出してボタンを戻す", async (_name, next) => {
    const s = await setup();
    s.buttons.self.click();
    await flush();
    s.status.mockResolvedValue({ run: next });
    await s.tick();
    expect(s.statusEl.textContent).toContain("結果を確認できません");
    expect(s.statusEl.classList.contains("is-error")).toBe(true);
    expect(s.disabled()).toEqual(["false", "false"]);
    expect(s.timers).toHaveLength(0);
  });

  it("別のタブが先に始めていたら(busy)、その更新を追う", async () => {
    const s = await setup({ start: async () => { throw new LocalApiError("busy"); } });
    s.status.mockResolvedValue({ run: run({ target: "extensions" }) });
    s.buttons.self.click();
    await flush();
    expect(s.statusEl.textContent).toContain("Pi の拡張を更新しています");
    expect(s.disabled()).toEqual(["true", "true"]);
    expect(s.timers).toHaveLength(1);
  });

  it.each<[string, string]>([
    ["busy", "別の更新が実行中です"],
    ["forbidden_remote", "この PC 以外からは Pi を更新できません"],
    ["internal_error", "更新を始められませんでした"],
    ["<script>", "更新を始められませんでした"],
  ])("始められなかったとき(%s)は理由を出し、ボタンを戻す", async (code, text) => {
    const s = await setup({ start: async () => { throw new LocalApiError(code); } });
    s.buttons.self.click();
    await flush();
    expect(s.statusEl.textContent).toContain(text);
    expect(s.statusEl.textContent).not.toContain("<script>");
    expect(s.statusEl.classList.contains("is-error")).toBe(true);
    expect(s.disabled()).toEqual(["false", "false"]);
  });

  it("形の違う応答は実行中として扱わない", async () => {
    const s = await setup({ start: async () => ({ run: { runId: 1 } as never }) });
    s.buttons.self.click();
    await flush();
    expect(s.statusEl.textContent).toContain("更新を始められませんでした");
    expect(s.disabled()).toEqual(["false", "false"]);
  });

  it("追っていた更新の後に別のタブが始めた更新は、再起動と見なさずに追う", async () => {
    const s = await setup();
    s.buttons.self.click();
    await flush();
    s.status.mockResolvedValue({ run: run({ runId: "run-2", target: "extensions", startedAt: 5000 }) });
    await s.tick();
    expect(s.statusEl.textContent).toContain("Pi の拡張を更新しています");
    expect(s.statusEl.classList.contains("is-error")).toBe(false);
    expect(s.timers).toHaveLength(1);
  });

  it("busy の後に状態を確かめている間は、押しても始めない", async () => {
    let resolveStatus: (r: PiUpdateStatusResponse) => void = () => {};
    const s = await setup({ start: async () => { throw new LocalApiError("busy"); } });
    s.status.mockImplementation(() => new Promise((r) => { resolveStatus = r; }));
    s.buttons.self.click();
    await flush();
    s.buttons.extensions.click();
    await flush();
    expect(s.start).toHaveBeenCalledTimes(1);
    expect(s.disabled()).toEqual(["true", "true"]);
    resolveStatus({ run: null });
    await flush();
    expect(s.statusEl.textContent).toContain("別の更新が実行中です");
    expect(s.disabled()).toEqual(["false", "false"]);
    expect(s.buttons.self.getAttribute("aria-busy")).toBe("false");
  });

  it("開いたときの状態の応答が、始める応答より後に届いても、始めた更新を上書きしない", async () => {
    let resolveStatus: (r: PiUpdateStatusResponse) => void = () => {};
    let resolveStart: (r: PiUpdateStatusResponse) => void = () => {};
    const s = await setup({ status: () => new Promise((r) => { resolveStatus = r; }), start: () => new Promise((r) => { resolveStart = r; }) });
    s.buttons.self.click();
    await flush();
    // 始める応答を待っている間に、古い状態が届く
    resolveStatus({ run: run({ runId: "old", state: "failed", failure: "timeout" }) });
    await flush();
    expect(s.statusEl.textContent).toContain("Pi 本体の更新を始めています");
    resolveStart({ run: run() });
    await flush();
    expect(s.statusEl.textContent).toContain("Pi 本体を更新しています");
  });

  it("開いたときの状態の応答が遅れても、その間に始めた更新を上書きしない", async () => {
    let resolveStatus: (r: PiUpdateStatusResponse) => void = () => {};
    const s = await setup({ status: () => new Promise((r) => { resolveStatus = r; }) });
    // ボタンは API を確かめるまで隠れているが、押された場合も壊れないこと
    s.buttons.self.click();
    await flush();
    resolveStatus({ run: run({ runId: "old", state: "failed", failure: "timeout" }) });
    await flush();
    expect(s.statusEl.textContent).toContain("Pi 本体を更新しています");
  });
});
