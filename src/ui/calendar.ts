// 期日カレンダーと選んだ日の期日一覧の描画。表示する月と選んだ日はここで持ち、タスクの行へ移る操作をコールバックで返す。

import { isOverdue, toISODate } from "../tasks";
import type { Task } from "../tasks";
import { h } from "./dom";

const WEEK = ["日", "月", "火", "水", "木", "金", "土"];

export interface CalendarElements {
  grid: HTMLElement;
  title: HTMLElement;
  dayTitle: HTMLElement;
  dayList: HTMLElement;
  prev: HTMLElement;
  next: HTMLElement;
}

export interface Calendar {
  render(tasks: Array<Task>): void;
}

export function createCalendar(els: CalendarElements, opts: { onPick: (line: number) => void; today?: () => Date }): Calendar {
  const today = opts.today ?? (() => new Date());
  const initial = today();
  let calMonth = new Date(initial.getFullYear(), initial.getMonth(), 1);
  let selectedDate = toISODate(initial);
  let tasks: Array<Task> = [];

  function renderCalendar(): void {
    const y = calMonth.getFullYear();
    const m = calMonth.getMonth();
    els.title.textContent = `${y}年${m + 1}月`;

    const byDate = new Map<string, Array<Task>>();
    for (const t of tasks) {
      if (!t.due) continue;
      const arr = byDate.get(t.due) ?? [];
      arr.push(t);
      byDate.set(t.due, arr);
    }

    const todayISO = toISODate(today());
    const first = new Date(y, m, 1);
    const start = new Date(y, m, 1 - first.getDay());
    const cells: Array<HTMLElement> = WEEK.map((w, i) => h("div", { className: "cal-week" + (i === 0 ? " is-sun" : i === 6 ? " is-sat" : "") }, w));

    for (let i = 0; i < 42; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const iso = toISODate(d);
      const items = byDate.get(iso) ?? [];
      const open = items.filter((t) => !t.done);
      const cls = ["cal-day"];
      if (d.getMonth() !== m) cls.push("is-out");
      if (iso === todayISO) cls.push("is-today");
      if (iso === selectedDate) cls.push("is-selected");
      const dots = h("span", { className: "cal-dots" });
      for (const t of items.slice(0, 3)) {
        dots.append(h("span", { className: `cal-dot dot-${t.done ? "done" : (t.priority ?? "none")}` + (isOverdue(t, todayISO) ? " is-overdue" : "") }));
      }
      const cell = h(
        "button",
        {
          className: cls.join(" "),
          type: "button",
          title: items.map((t) => `${t.done ? "✓ " : ""}${t.title}`).join("\n"),
        },
        h("span", { className: "cal-num" }, String(d.getDate())),
        dots,
      );
      cell.setAttribute("aria-label", `${d.getMonth() + 1}月${d.getDate()}日 タスク${open.length}件`);
      cell.addEventListener("click", () => {
        selectedDate = iso;
        if (d.getMonth() !== m) calMonth = new Date(d.getFullYear(), d.getMonth(), 1);
        renderCalendar();
        if (items[0]) opts.onPick(items[0].line);
      });
      cells.push(cell);
    }
    els.grid.replaceChildren(...cells);
    renderDayList(byDate.get(selectedDate) ?? []);
  }

  function renderDayList(items: Array<Task>): void {
    const d = new Date(selectedDate + "T00:00:00");
    els.dayTitle.textContent = `${d.getMonth() + 1}/${d.getDate()}(${WEEK[d.getDay()]}) の期日`;
    const list = els.dayList;
    if (!items.length) {
      list.replaceChildren(h("li", { className: "day-empty" }, "期日のタスクはありません"));
      return;
    }
    list.replaceChildren(
      ...items.map((t) => {
        const b = h(
          "button",
          { type: "button", className: "day-item" + (t.done ? " is-done" : "") },
          h("span", { className: `cal-dot dot-${t.done ? "done" : (t.priority ?? "none")}` }),
          h("span", { className: "day-item-title" }, t.title || "(無題)"),
          h("span", { className: "day-item-proj" }, t.project),
        );
        b.addEventListener("click", () => opts.onPick(t.line));
        return h("li", {}, b);
      }),
    );
  }

  els.prev.addEventListener("click", () => {
    calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1);
    renderCalendar();
  });
  els.next.addEventListener("click", () => {
    calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1);
    renderCalendar();
  });

  return {
    render(next) {
      tasks = next;
      renderCalendar();
    },
  };
}
