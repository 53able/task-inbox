// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { parseTasks } from "../tasks";
import { createCalendar } from "./calendar";

function setup() {
  document.body.innerHTML =
    '<div id="t"></div><button id="p"></button><button id="n"></button><div id="g"></div><div id="dt"></div><ul id="dl"></ul>';
  const $ = (s: string) => document.querySelector(s) as HTMLElement;
  const onPick = vi.fn();
  const cal = createCalendar(
    { grid: $("#g"), title: $("#t"), dayTitle: $("#dt"), dayList: $("#dl"), prev: $("#p"), next: $("#n") },
    { onPick, today: () => new Date(2026, 11, 6) },
  );
  const day = (n: number) => [...$("#g").querySelectorAll<HTMLButtonElement>(".cal-day:not(.is-out)")].find((b) => b.querySelector(".cal-num")?.textContent === String(n))!;
  return { $, cal, onPick, day };
}

const doc = ["## 仕事", "- [ ] 資料を作る @2026-12-10", "- [x] 送る @2026-12-10", "- [ ] 別の日 @2026-12-20"].join("\n");

describe("期日カレンダー", () => {
  it("曜日の見出しと 42 マスを描き、今日を選んだ状態で始める", () => {
    const s = setup();
    s.cal.render(parseTasks(doc));
    expect(s.$("#t").textContent).toBe("2026年12月");
    expect(s.$("#g").querySelectorAll(".cal-week")).toHaveLength(7);
    expect(s.$("#g").querySelectorAll(".cal-day")).toHaveLength(42);
    expect(s.day(6).className).toBe("cal-day is-today is-selected");
    expect(s.$("#dt").textContent).toBe("12/6(日) の期日");
    expect(s.$("#dl").textContent).toBe("期日のタスクはありません");
  });

  it("日付を押すとその日の期日一覧を出し、最初のタスクの行を onPick に渡す", () => {
    const s = setup();
    s.cal.render(parseTasks(doc));
    s.day(10).click();
    expect(s.onPick).toHaveBeenLastCalledWith(2);
    expect(s.day(10).classList.contains("is-selected")).toBe(true);
    expect(s.$("#dt").textContent).toBe("12/10(木) の期日");
    const items = s.$("#dl").querySelectorAll<HTMLButtonElement>(".day-item");
    expect([...items].map((b) => b.querySelector(".day-item-title")?.textContent)).toEqual(["資料を作る", "送る"]);
    expect(items[1].className).toBe("day-item is-done");
  });

  it("期日一覧の項目を押すとその行番号を onPick に渡す", () => {
    const s = setup();
    s.cal.render(parseTasks(doc));
    s.day(10).click();
    s.$("#dl").querySelectorAll<HTMLButtonElement>(".day-item")[1].click();
    expect(s.onPick).toHaveBeenLastCalledWith(3);
  });

  it("タスクのない日を押しても onPick は呼ばない", () => {
    const s = setup();
    s.cal.render(parseTasks(doc));
    s.day(11).click();
    expect(s.onPick).not.toHaveBeenCalled();
  });

  it("前月・翌月で見出しが変わる", () => {
    const s = setup();
    s.cal.render([]);
    s.$("#n").click();
    expect(s.$("#t").textContent).toBe("2027年1月");
    s.$("#p").click();
    s.$("#p").click();
    expect(s.$("#t").textContent).toBe("2026年11月");
    expect(s.$("#g").querySelectorAll(".cal-day")).toHaveLength(42);
  });

  it("月の外のマスを押すとその月に移り、その日を選ぶ", () => {
    const s = setup();
    s.cal.render(parseTasks(doc));
    const out = [...s.$("#g").querySelectorAll<HTMLButtonElement>(".cal-day.is-out")].find((b) => b.querySelector(".cal-num")?.textContent === "30")!;
    out.click();
    expect(s.$("#t").textContent).toBe("2026年11月");
    expect(s.day(30).classList.contains("is-selected")).toBe(true);
    expect(s.$("#dt").textContent).toBe("11/30(月) の期日");
  });

  it("文書が変わって描き直しても、表示している月と選んだ日は保つ", () => {
    const s = setup();
    s.cal.render(parseTasks(doc));
    s.$("#n").click();
    s.day(5).click();
    s.cal.render(parseTasks(`${doc}\n- [ ] 追加 @2027-01-05`));
    expect(s.$("#t").textContent).toBe("2027年1月");
    expect(s.day(5).classList.contains("is-selected")).toBe(true);
    expect(s.$("#dl").textContent).toContain("追加");
  });
});
