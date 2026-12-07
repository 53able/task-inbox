// 通知のドメイン: 通知そのものと、通知からタスク文を作る規則。外部(DOM・CodeMirror・保存先)に依存しない。

export type NoticeSource = "slack" | "linear" | "notion" | "calendar";

export interface Notice {
  id: string;
  source: NoticeSource;
  title: string;
  detail: string;
  url: string;
  /** 受信時刻(epoch ms)。実際の通知元はこの形で返す */
  receivedAt: number;
}

export const SOURCE_LABEL: Record<NoticeSource, string> = {
  slack: "Slack",
  linear: "Linear",
  notion: "Notion",
  calendar: "カレンダー",
};

/** 値が通知元の名前か */
export const isNoticeSource = (value: unknown): value is NoticeSource => typeof value === "string" && Object.hasOwn(SOURCE_LABEL, value);

/** 通知元の並び順(画面の表示順・取得するサイトの順) */
export const NOTICE_SOURCES: ReadonlyArray<NoticeSource> = Object.keys(SOURCE_LABEL).filter(isNoticeSource);

/** 通知からタスク記法のブロック(タスク行 + 概要 + 通知元URL)を作る */
export function noticeToTaskBlock(n: Notice): string {
  const title = `${n.title}: ${n.detail}`.replaceAll(/\s*\n\s*/g, " ").trim();
  return `- [ ] ${title} !mid\n  ${SOURCE_LABEL[n.source]}の通知から作成\n  ${n.url}`;
}

/** 受信時刻を「たった今 / N分前 / N時間前」で表す */
export function relativeTimeLabel(receivedAt: number, now: number): string {
  const m = Math.floor((now - receivedAt) / 60_000);
  if (m <= 0) return "たった今";
  if (m < 60) return `${m}分前`;
  return `${Math.floor(m / 60)}時間前`;
}
