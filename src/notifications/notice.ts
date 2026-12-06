// 通知のドメイン: 通知そのものと、通知からタスク文を作る規則。外部(DOM・CodeMirror・保存先)に依存しない。

export type NoticeSource = "slack" | "linear" | "notion" | "calendar";

/**
 * AI の提案: 自分の対応が要る(task)か、知らせだけ(info)か。対応が要るなら優先度も。
 * 表示とタスク化したときの優先度の初期値にだけ使う。通知を隠したり並べ替えたりはしない(提案が外れても取りこぼさない)
 */
export interface NoticeSuggestion {
  action: "task" | "info";
  priority?: "high" | "mid" | "low";
}

const ACTIONS = new Set(["task", "info"]);
const PRIORITIES = new Set(["high", "mid", "low"]);

/** 形の正しい提案だけを取り出す(AI やサーバーからの値を信用しない)。正しくなければ undefined */
export function readSuggestion(v: unknown): NoticeSuggestion | undefined {
  const o = v as Record<string, unknown> | null;
  if (typeof o !== "object" || o === null || !ACTIONS.has(o.action as string)) return undefined;
  const action = o.action as NoticeSuggestion["action"];
  // 優先度は対応が要るときだけ意味がある
  const priority = action === "task" && PRIORITIES.has(o.priority as string) ? (o.priority as NoticeSuggestion["priority"]) : undefined;
  return priority ? { action, priority } : { action };
}

export interface Notice {
  id: string;
  source: NoticeSource;
  title: string;
  detail: string;
  url: string;
  /** 受信時刻(epoch ms)。実際の通知元はこの形で返す */
  receivedAt: number;
  /** AI の提案(取得のときだけ付く。なければ提案なし) */
  suggestion?: NoticeSuggestion;
}

export const SOURCE_LABEL: Record<NoticeSource, string> = {
  slack: "Slack",
  linear: "Linear",
  notion: "Notion",
  calendar: "カレンダー",
};

/** 通知元の並び順(画面の表示順・取得するサイトの順) */
export const NOTICE_SOURCES: readonly NoticeSource[] = Object.keys(SOURCE_LABEL) as NoticeSource[];

/** 通知からタスク記法のブロック(タスク行 + 概要 + 通知元URL)を作る */
export function noticeToTaskBlock(n: Notice): string {
  // 他人の文章から、タスク記法の印を持ち込ませない: AI に振る印(@ai)・優先度(!high など)・期限(@2026-12-31)。
  // 付けるのは人(と、優先度の初期値はこのコード)だけ。改行・制御文字(\r 単独でもエディタは行を分ける)もまとめる
  const title = `${n.title}: ${n.detail}`
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ")
    .replace(/(^|\s)@ai(?=\s|$)/gi, "$1ai")
    // 件名と要点は「件名: 要点」とつなぐので、直後が記号でも外す(つないだ後で印として読まれないように)
    .replace(/(^|\s)!(high|mid|low)(?![A-Za-z0-9])/gi, "$1$2")
    .replace(/(^|\s)@(\d{4}-\d{2}-\d{2})(?!\d)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
  // 優先度は AI の提案があればそれを初期値にする(タスクにするかどうかと、優先度の最終判断は人がエディタで行う)
  const priority = n.suggestion?.action === "task" ? (n.suggestion.priority ?? "mid") : "mid";
  return `- [ ] ${title} !${priority}\n  ${SOURCE_LABEL[n.source]}の通知から作成\n  ${n.url}`;
}

/** 受信時刻を「たった今 / N分前 / N時間前」で表す */
export function relativeTimeLabel(receivedAt: number, now: number): string {
  const m = Math.floor((now - receivedAt) / 60000);
  if (m <= 0) return "たった今";
  if (m < 60) return `${m}分前`;
  return `${Math.floor(m / 60)}時間前`;
}
