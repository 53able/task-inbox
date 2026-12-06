// タスク文書(プレーンテキスト)のパーサ。エディタ装飾・カレンダー・件数表示の共通の正本。

export type Priority = "high" | "mid" | "low";
export type Service = "slack" | "linear" | "notion" | "claude" | "link";

export interface LinkRef {
  url: string;
  service: Service;
  /** 文書全体でのオフセット */
  from: number;
  to: number;
}

export interface Task {
  /** タスク行の行番号 (1始まり) */
  line: number;
  /** タスク行の先頭オフセット */
  from: number;
  /** ブロック(タスク行+インデント行)の末尾オフセット */
  to: number;
  /** ブロック最終行の行番号 */
  lastLine: number;
  title: string;
  done: boolean;
  priority: Priority | null;
  due: string | null;
  project: string;
  summary: string[];
  links: LinkRef[];
  /** タスク行に `@ai` があれば "ai"(AI に下調べを振った) */
  assignee: "ai" | null;
  /** 本文の `AI: …` 行(AI の引き継ぎノート)。要約(summary)には入れない */
  aiNotes: string[];
  /** 本文の `依頼: …` 行(人から AI への依頼。複数行は空白でつなぐ)。なければ null。要約には入れない */
  aiRequest: string | null;
}

export const TASK_RE = /^- \[( |x|X)\] (.*)$/;
export const PRIORITY_RE = /(^|\s)!(high|mid|low)(?=\s|$)/;
export const DUE_RE = /(^|\s)@(\d{4}-\d{2}-\d{2})(?=\s|$)/;
export const URL_RE = /https?:\/\/[^\s<>()]+/g;
/** AI に下調べを振る印(タスク行に置く) */
export const ASSIGN_AI_RE = /(^|\s)@ai(?=\s|$)/;
/** AI の引き継ぎノートの行(タスクの本文として2スペース以上下げる) */
export const AI_NOTE_RE = /^ {2,}AI: ?(.*)$/;
/** 人から AI への依頼の行(例: `  依頼: 返信の下書きを作って`)。下調べで AI に渡す */
export const AI_REQUEST_RE = /^ {2,}依頼[:：] ?(.*)$/;
/** 依頼の長さの上限(リンクと一緒にクエリで送るため) */
export const AI_REQUEST_MAX_CHARS = 300;
const HEADING_RE = /^##\s+(.+)$/;

/** 通知のタスク化・クイック追加でタスクを入れる案件 */
export const INBOX_PROJECT = "受信箱";
const BODY_RE = /^ {2,}\S/;

export function detectService(url: string): Service {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return "link";
  }
  const is = (d: string) => host === d || host.endsWith("." + d);
  if (is("slack.com")) return "slack";
  if (is("linear.app")) return "linear";
  if (is("notion.so") || is("notion.site")) return "notion";
  if (is("claude.ai")) return "claude";
  return "link";
}

export function findLinks(text: string, offset: number): LinkRef[] {
  const out: LinkRef[] = [];
  for (const m of text.matchAll(URL_RE)) {
    // 末尾の句読点はURLに含めない
    const url = m[0].replace(/[.,;:!?、。]+$/, "");
    const from = offset + (m.index ?? 0);
    out.push({ url, service: detectService(url), from, to: from + url.length });
  }
  return out;
}

export function parseTasks(doc: string): Task[] {
  const lines = doc.split("\n");
  const tasks: Task[] = [];
  let project = "";
  let offset = 0;
  let current: Task | null = null;

  for (let i = 0; i < lines.length; i++) {
    const text = lines[i];
    const lineFrom = offset;
    offset += text.length + 1;

    const head = TASK_RE.exec(text);
    if (head) {
      const rest = head[2];
      const priority = (PRIORITY_RE.exec(rest)?.[2] as Priority | undefined) ?? null;
      const rawDue = DUE_RE.exec(rest)?.[2] ?? null;
      const due = rawDue && isValidDate(rawDue) ? rawDue : null;
      const title = rest
        .replace(PRIORITY_RE, " ")
        .replace(DUE_RE, " ")
        .replace(ASSIGN_AI_RE, " ")
        .replace(/\s+/g, " ")
        .trim();
      current = {
        line: i + 1,
        from: lineFrom,
        to: lineFrom + text.length,
        lastLine: i + 1,
        title,
        done: head[1] !== " ",
        priority,
        due,
        project,
        summary: [],
        links: findLinks(text, lineFrom),
        assignee: ASSIGN_AI_RE.test(rest) ? "ai" : null,
        aiNotes: [],
        aiRequest: null,
      };
      tasks.push(current);
      continue;
    }

    if (current && BODY_RE.test(text)) {
      current.to = lineFrom + text.length;
      current.lastLine = i + 1;
      const note = AI_NOTE_RE.exec(text);
      if (note) {
        current.aiNotes.push(note[1].trim());
        continue;
      }
      const request = AI_REQUEST_RE.exec(text);
      if (request) {
        const r = request[1].trim();
        if (r) current.aiRequest = current.aiRequest ? `${current.aiRequest} ${r}` : r;
        // 依頼の行のリンクもタスクのリンクにする(チップに出し、下調べで読む)。要約には入れない
        current.links.push(...findLinks(text, lineFrom));
        continue;
      }
      const links = findLinks(text, lineFrom);
      current.links.push(...links);
      const plain = text.replace(URL_RE, "").trim();
      if (plain) current.summary.push(plain);
      continue;
    }

    current = null;
    const h = HEADING_RE.exec(text);
    if (h) project = h[1].trim();
  }
  return tasks;
}

export function toISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** 2026-02-30 のような存在しない日付を弾く (Date は繰り上げてしまうため往復一致で確認) */
export function isValidDate(iso: string): boolean {
  const d = new Date(iso + "T00:00:00");
  return !Number.isNaN(d.getTime()) && toISODate(d) === iso;
}

export function isOverdue(task: Task, today: string): boolean {
  return !task.done && task.due !== null && task.due < today;
}

const RELATIVE_DAYS: Record<string, number> = { 今日: 0, 明日: 1, 明後日: 2 };

/** "@明日" などの相対日付を YYYY-MM-DD に置き換える */
export function expandRelativeDates(text: string, base: Date = new Date()): string {
  return text.replace(/(^|\s)@(今日|明日|明後日)(?=\s|$)/g, (_, pre: string, word: string) => {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + RELATIVE_DAYS[word]);
    return `${pre}@${toISODate(d)}`;
  });
}

export interface InsertPlan {
  /** 挿入位置(文書全体のオフセット) */
  from: number;
  insert: string;
  /** 挿入したブロック先頭(タスク行)の行番号(1始まり) */
  line: number;
}

/** 見出し "## {project}" の直下にブロックを入れる変更を計算する。見出しがなければ文書先頭に作る。 */
export function planInsertUnderProject(doc: string, project: string, block: string): InsertPlan {
  const lines = doc.split("\n");
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === `## ${project}`) {
      return { from: offset + lines[i].length, insert: "\n" + block, line: i + 2 };
    }
    offset += lines[i].length + 1;
  }
  return { from: 0, insert: `## ${project}\n${block}\n\n`, line: 2 };
}

// ---- 人と AI の作業台: `@ai` を付けたタスクを AI が下調べし、`AI:` 行(引き継ぎノート)を書き足す ----

/** 下調べを待っているタスク: AI に振られ、未解決で、まだノートがない(ノートを消せばもう一度下調べする) */
export function tasksAwaitingAi(tasks: readonly Task[]): Task[] {
  return tasks.filter((t) => t.assignee === "ai" && !t.done && t.aiNotes.length === 0);
}

/**
 * 一度に書くノートの上限(行数・1行の文字数)。AI の出力が長くてもタスクを埋めない。
 * 依頼がなければ要点だけ(4行)、依頼があれば下書きなどを書けるよう 12 行まで(サーバーの brief.ts と同じ)
 */
export const AI_NOTE_MAX_LINES = 12;
export const AI_NOTE_SUMMARY_LINES = 4;
export const AI_NOTE_MAX_CHARS = 200;

/** ノートの1行を整える: 改行・制御文字を除き、長すぎる分を切る */
export function cleanNoteLine(line: string): string {
  // 制御文字・書字方向の制御・幅のない文字(見た目を偽る文字)を除く
  const s = line
    .replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]|[\u{e0000}-\u{e007f}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s.length > AI_NOTE_MAX_CHARS ? s.slice(0, AI_NOTE_MAX_CHARS - 1) + "…" : s;
}

/** タスクの印(書いている間に文書が変わっても、同じタスクを見つけ直すために使う) */
export interface TaskKey {
  title: string;
  project: string;
  /** 下調べに使ったリンク(なければ null) */
  url: string | null;
}

export const taskKey = (t: Task, url: string | null): TaskKey => ({ title: t.title, project: t.project, url });

/**
 * ノートを書き足す変更を計算する。いまの文書で、同じ印の・まだ下調べを待っているタスクが1件だけあるときに、
 * そのブロックの末尾へ `  AI: …` 行を足す。見つからない・複数ある・すでにノートがある場合は null(書かない)
 */
export function planAiNote(doc: string, key: TaskKey, lines: readonly string[]): InsertPlan | null {
  const cleaned = lines.map(cleanNoteLine).filter(Boolean).slice(0, AI_NOTE_MAX_LINES);
  if (cleaned.length === 0) return null;
  const found = tasksAwaitingAi(parseTasks(doc)).filter(
    (t) => t.title === key.title && t.project === key.project && (key.url === null || t.links.some((l) => l.url === key.url)),
  );
  if (found.length !== 1) return null;
  const t = found[0];
  return { from: t.to, insert: cleaned.map((l) => `\n  AI: ${l}`).join(""), line: t.line };
}
