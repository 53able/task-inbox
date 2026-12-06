// CodeMirror 6 拡張: タスク文書をカード風に装飾する。
// 正本はプレーンテキスト。カーソルがある行は生テキストを見せ、それ以外はウィジェット表示。

import { minimalSetup } from "codemirror";
import { EditorSelection, EditorState, Prec, type Range } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
  keymap,
} from "@codemirror/view";
import { indentWithTab } from "@codemirror/commands";
import {
  AI_NOTE_RE,
  AI_REQUEST_RE,
  ASSIGN_AI_RE,
  DUE_RE,
  PRIORITY_RE,
  type TaskKey,
  type Priority,
  type Service,
  isOverdue,
  parseTasks,
  planAiNote,
  planInsertUnderProject,
  toISODate,
} from "./tasks";
import type { TaskDocument } from "./notifications/ports";

const SERVICE_LABEL: Record<Service, string> = {
  slack: "Slack",
  linear: "Linear",
  notion: "Notion",
  claude: "Claude",
  link: "Link",
};
const PRIORITY_LABEL: Record<Priority, string> = { high: "高", mid: "中", low: "低" };
const WEEK = ["日", "月", "火", "水", "木", "金", "土"];

class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  eq(o: CheckboxWidget) {
    return o.checked === this.checked;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-cb" + (this.checked ? " is-checked" : "");
    el.setAttribute("role", "checkbox");
    el.setAttribute("aria-checked", String(this.checked));
    el.title = this.checked ? "未解決に戻す" : "解決済みにする";
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

class PriorityWidget extends WidgetType {
  constructor(readonly p: Priority) {
    super();
  }
  eq(o: PriorityWidget) {
    return o.p === this.p;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = `cm-badge cm-prio cm-prio-${this.p}`;
    el.textContent = `優先度 ${PRIORITY_LABEL[this.p]}`;
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

class DueWidget extends WidgetType {
  constructor(readonly date: string, readonly overdue: boolean, readonly today: string) {
    super();
  }
  eq(o: DueWidget) {
    return o.date === this.date && o.overdue === this.overdue && o.today === this.today;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-badge cm-due" + (this.overdue ? " is-overdue" : "") + (this.date === this.today ? " is-today" : "");
    const d = new Date(this.date + "T00:00:00");
    const label = Number.isNaN(d.getTime())
      ? this.date
      : `${d.getMonth() + 1}/${d.getDate()}(${WEEK[d.getDay()]})`;
    el.textContent = (this.overdue ? "期限切れ " : this.date === this.today ? "今日 " : "") + label;
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

/** `@ai` の印。ノートがあれば「AI から戻った」、なければ「AI が下調べ待ち」 */
class AssigneeWidget extends WidgetType {
  constructor(readonly returned: boolean) {
    super();
  }
  eq(o: AssigneeWidget) {
    return o.returned === this.returned;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-badge cm-ai" + (this.returned ? " is-returned" : "");
    el.textContent = this.returned ? "AI → 人" : "AI 下調べ待ち";
    el.title = this.returned ? "AI の下調べが終わり、判断が人に戻っています(AI: の行を消すともう一度下調べします)" : "「AI に下調べ」で、このタスクのリンクを AI が読みます";
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

class LinkChipWidget extends WidgetType {
  constructor(readonly url: string, readonly service: Service) {
    super();
  }
  eq(o: LinkChipWidget) {
    return o.url === this.url;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = `cm-chip cm-chip-${this.service}`;
    el.dataset.url = this.url;
    el.title = `${this.url}\n⌘/Ctrl+クリックで開く・クリックで編集`;
    const icon = document.createElement("span");
    icon.className = "cm-chip-icon";
    icon.textContent = SERVICE_LABEL[this.service].charAt(0);
    const text = document.createElement("span");
    text.textContent = `${SERVICE_LABEL[this.service]} · ${shortUrl(this.url)}`;
    el.append(icon, text);
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname.replace(/\/$/, "");
    const s = path.split("/").filter(Boolean).slice(-2).join("/");
    return s ? (s.length > 32 ? "…" + s.slice(-31) : s) : u.hostname;
  } catch {
    return url;
  }
}

function selectionTouchesLine(state: EditorState, from: number, to: number): boolean {
  return state.selection.ranges.some((r) => r.from <= to && r.to >= from);
}

function buildDecorations(view: EditorView, today: string): DecorationSet {
  const { state } = view;
  const doc = state.doc;
  const decos: Range<Decoration>[] = [];
  const tasks = parseTasks(doc.toString());

  // 案件見出し
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    const m = /^##\s+/.exec(line.text);
    if (!m) continue;
    decos.push(Decoration.line({ class: "cm-project" }).range(line.from));
    // 編集中でなければ "## " を隠す
    if (!selectionTouchesLine(state, line.from, line.to)) {
      decos.push(Decoration.replace({}).range(line.from, line.from + m[0].length));
    }
  }

  for (const t of tasks) {
    const prioClass = t.priority ? ` cm-card-${t.priority}` : "";
    const doneClass = t.done ? " cm-card-done" : "";
    const overdueClass = isOverdue(t, today) ? " cm-card-overdue" : "";
    for (let n = t.line; n <= t.lastLine; n++) {
      const line = doc.line(n);
      let cls = "cm-card" + prioClass + doneClass + overdueClass;
      if (n === t.line) cls += " cm-card-head";
      else cls += " cm-card-body";
      if (n === t.lastLine) cls += " cm-card-last";
      decos.push(Decoration.line({ class: cls }).range(line.from));
    }

    const head = doc.line(t.line);
    const editingHead = selectionTouchesLine(state, head.from, head.to);
    if (!editingHead) {
      // "- [ ] " → チェックボックス
      decos.push(Decoration.replace({ widget: new CheckboxWidget(t.done) }).range(head.from, head.from + 6));
      const rest = head.text.slice(6);
      const p = PRIORITY_RE.exec(rest);
      if (p) {
        const s = head.from + 6 + p.index + p[1].length;
        decos.push(Decoration.replace({ widget: new PriorityWidget(p[2] as Priority) }).range(s, s + p[0].length - p[1].length));
      }
      const d = DUE_RE.exec(rest);
      if (d) {
        const s = head.from + 6 + d.index + d[1].length;
        decos.push(
          Decoration.replace({ widget: new DueWidget(d[2], isOverdue(t, today), today) }).range(s, s + d[0].length - d[1].length),
        );
      }
      const a = ASSIGN_AI_RE.exec(rest);
      if (a) {
        const s = head.from + 6 + a.index + a[1].length;
        decos.push(Decoration.replace({ widget: new AssigneeWidget(t.aiNotes.length > 0) }).range(s, s + a[0].length - a[1].length));
      }
    }
    // AI の引き継ぎノートの行は、人が書いた本文と見分けられるようにする
    for (let n = t.line + 1; n <= t.lastLine; n++) {
      const line = doc.line(n);
      if (AI_NOTE_RE.test(line.text)) decos.push(Decoration.line({ class: "cm-ai-note" }).range(line.from));
      else if (AI_REQUEST_RE.test(line.text)) decos.push(Decoration.line({ class: "cm-ai-request" }).range(line.from));
    }

    for (const l of t.links) {
      const line = doc.lineAt(l.from);
      if (selectionTouchesLine(state, line.from, line.to)) continue;
      decos.push(Decoration.replace({ widget: new LinkChipWidget(l.url, l.service) }).range(l.from, l.to));
    }
  }
  return Decoration.set(decos, true);
}

const taskDecorations = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    today = toISODate(new Date());
    constructor(view: EditorView) {
      this.decorations = buildDecorations(view, this.today);
    }
    update(u: ViewUpdate) {
      const today = toISODate(new Date());
      if (u.docChanged || u.selectionSet || today !== this.today) {
        this.today = today;
        this.decorations = buildDecorations(u.view, today);
      }
    }
  },
  {
    decorations: (v) => v.decorations,
    eventHandlers: {
      mousedown(e, view) {
        if (e.button !== 0) return false;
        const target = e.target as HTMLElement;
        const cb = target.closest(".cm-cb");
        if (cb) {
          e.preventDefault();
          toggleTaskAt(view, view.posAtDOM(cb));
          return true;
        }
        const chip = target.closest<HTMLElement>(".cm-chip");
        if (chip?.dataset.url && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          window.open(chip.dataset.url, "_blank", "noopener,noreferrer");
          return true;
        }
        return false;
      },
    },
  },
);

export function toggleTaskAt(view: EditorView, pos: number): boolean {
  const line = view.state.doc.lineAt(pos);
  const m = /^- \[( |x|X)\] /.exec(line.text);
  if (!m) return false;
  view.dispatch({
    changes: { from: line.from + 3, to: line.from + 4, insert: m[1] === " " ? "x" : " " },
    userEvent: "input.toggle",
  });
  return true;
}

/** Mod-Enter: カーソル行のタスクを解決/未解決切替 */
const toggleKeymap = keymap.of([
  {
    key: "Mod-Enter",
    run: (view) => toggleTaskAt(view, view.state.selection.main.head),
  },
  indentWithTab,
]);

export function createEditor(parent: HTMLElement, doc: string, onChange: (doc: string) => void): EditorView {
  return new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        minimalSetup,
        EditorView.lineWrapping,
        Prec.high(toggleKeymap), // minimalSetup の Mod-Enter(insertBlankLine) より優先
        taskDecorations,
        EditorView.contentAttributes.of({ "aria-label": "タスクリスト" }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) onChange(u.state.doc.toString());
        }),
      ],
    }),
  });
}

/** 指定行の行末にカーソルを置いて中央にスクロール */
export function revealLine(view: EditorView, lineNo: number): void {
  const line = view.state.doc.line(Math.min(Math.max(lineNo, 1), view.state.doc.lines));
  view.dispatch({
    selection: EditorSelection.cursor(line.to),
    effects: EditorView.scrollIntoView(line.from, { y: "center" }),
  });
  view.focus();
}

/** 見出し "## {project}" の直下にブロックを挿入し、挿入したタスク行の行番号を返す。規則は tasks.ts 側に置く。 */
export function insertUnderProject(view: EditorView, project: string, block: string): number {
  const plan = planInsertUnderProject(view.state.doc.toString(), project, block);
  view.dispatch({ changes: { from: plan.from, insert: plan.insert }, userEvent: "input.notification" });
  return plan.line;
}

/**
 * AI の引き継ぎノートを書き足す。エディタの1回の変更として入れるので、⌘/Ctrl+Z で取り消せる(確認は挟まない)。
 * 書いている間にタスクが書き換わって見つからなければ書かずに false を返す
 */
export function appendAiNote(view: EditorView, key: TaskKey, lines: readonly string[]): boolean {
  const plan = planAiNote(view.state.doc.toString(), key, lines);
  if (!plan) return false;
  view.dispatch({ changes: { from: plan.from, insert: plan.insert }, userEvent: "input.ai" });
  return true;
}

/** 通知ユースケースから見たタスク文書(TaskDocument)を、このエディタで実装する */
export function createTaskDocument(view: EditorView): TaskDocument {
  return {
    insertUnderProject: (project, block) => insertUnderProject(view, project, block),
    reveal: (line) => revealLine(view, line),
  };
}
