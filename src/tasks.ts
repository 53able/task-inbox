// タスク文書(プレーンテキスト)のパーサ。エディタ装飾・カレンダー・件数表示の共通の正本。

export type Priority = "high" | "mid" | "low";

const PRIORITIES: ReadonlySet<string> = new Set<Priority>(["high", "mid", "low"]);
/** 文字列が優先度の印(high・mid・low)か */
export const isPriority = (value: string | undefined): value is Priority => value !== undefined && PRIORITIES.has(value);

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
  summary: Array<string>;
  links: Array<LinkRef>;
}

export const TASK_RE = /^- \[( |x|X)\] (.*)$/;
export const PRIORITY_RE = /(^|\s)!(high|mid|low)(?=\s|$)/;
export const DUE_RE = /(^|\s)@(\d{4}-\d{2}-\d{2})(?=\s|$)/;
export const URL_RE = /https?:\/\/[^\s<>()]+/g;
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

export function findLinks(text: string, offset: number): Array<LinkRef> {
  const out: Array<LinkRef> = [];
  for (const m of text.matchAll(URL_RE)) {
    // 末尾の句読点はURLに含めない
    const url = m[0].replace(/[.,;:!?、。]+$/, "");
    const from = offset + (m.index ?? 0);
    out.push({ url, service: detectService(url), from, to: from + url.length });
  }
  return out;
}

export function parseTasks(doc: string): Array<Task> {
  const lines = doc.split("\n");
  const tasks: Array<Task> = [];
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
      const mark = PRIORITY_RE.exec(rest)?.[2];
      const priority = isPriority(mark) ? mark : null;
      const rawDue = DUE_RE.exec(rest)?.[2] ?? null;
      const due = rawDue && isValidDate(rawDue) ? rawDue : null;
      const title = rest
        .replace(PRIORITY_RE, " ")
        .replace(DUE_RE, " ")
        .replaceAll(/\s+/g, " ")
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
      };
      tasks.push(current);
      continue;
    }

    if (current && BODY_RE.test(text)) {
      current.to = lineFrom + text.length;
      current.lastLine = i + 1;
      const links = findLinks(text, lineFrom);
      current.links.push(...links);
      const plain = text.replaceAll(URL_RE, "").trim();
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

const RELATIVE_DAYS = { 今日: 0, 明日: 1, 明後日: 2 };

/** "@明日" などの相対日付を YYYY-MM-DD に置き換える */
export function expandRelativeDates(text: string, base: Date = new Date()): string {
  return text.replaceAll(/(^|\s)@(今日|明日|明後日)(?=\s|$)/g, (_, pre: string, word: keyof typeof RELATIVE_DAYS) => {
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
