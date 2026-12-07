// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { createSafeStorage } from "../storage";
import { createSitePicker, loadSites } from "./site-picker";
import type { SiteStorage } from "./site-picker";

const memory = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

function setup(storage: SiteStorage | null, onChange = vi.fn()) {
  document.body.innerHTML = '<span id="p"></span>';
  const root = document.querySelector("#p") as HTMLElement;
  const picker = createSitePicker(root, { storage, onChange });
  const box = (site: string) => root.querySelector<HTMLInputElement>(`input[value="${site}"]`)!;
  return { root, picker, box, onChange };
}

describe("取得するサイトの選択", () => {
  it("初めては全サイトを選んだ状態で、通知元の名前のチップを並べる", () => {
    const s = setup(memory());
    expect(s.picker.selected()).toEqual(["slack", "linear", "notion", "calendar"]);
    expect(s.root.textContent).toBe("SlackLinearNotionカレンダー");
  });

  it("切り替えるとその場で保存し、次に開いたときも残る", () => {
    const storage = memory();
    const s = setup(storage);
    s.box("notion").click();
    expect(s.onChange).toHaveBeenLastCalledWith(["slack", "linear", "calendar"]);
    const reopened = setup(storage);
    expect(reopened.picker.selected()).toEqual(["slack", "linear", "calendar"]);
    // もう一度押せば戻る
    reopened.box("notion").click();
    expect(loadSites(storage)).toEqual(["slack", "linear", "notion", "calendar"]);
  });

  it("全部外した状態も保存する(勝手に全サイトに戻さない)", () => {
    const storage = memory();
    const s = setup(storage);
    for (const site of ["slack", "linear", "notion", "calendar"]) s.box(site).click();
    expect(s.onChange).toHaveBeenLastCalledWith([]);
    expect(loadSites(storage)).toEqual([]);
  });

  it("保存できない・壊れた値・知らないサイト名でも動く", () => {
    expect(loadSites(null)).toEqual(["slack", "linear", "notion", "calendar"]);
    expect(loadSites(memory({ "task-notify:fetch-sites": "{broken" }))).toEqual(["slack", "linear", "notion", "calendar"]);
    expect(loadSites(memory({ "task-notify:fetch-sites": '["jira","linear"]' }))).toEqual(["linear"]);
    const throwing = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    const s = setup(createSafeStorage(() => throwing as unknown as Storage));
    expect(s.picker.selected()).toEqual(["slack", "linear", "notion", "calendar"]);
    s.box("slack").click();
    expect(s.picker.selected()).toEqual(["linear", "notion", "calendar"]);
  });
});
