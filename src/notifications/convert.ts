// ユースケース: 通知をタスクにする。

import { INBOX_PROJECT } from "../tasks";
import type { NotificationInbox } from "./inbox";
import { noticeToTaskBlock } from "./notice";
import type { Notice } from "./notice";
import type { TaskDocument } from "./ports";

/** 通知を受信箱のタスクにし、タスク化済みにする。既にタスク化済みなら何もしない。入れた行番号を返す。 */
export function convertNoticeToTask(notice: Notice, inbox: NotificationInbox, doc: TaskDocument): number | null {
  if (inbox.isConverted(notice.id)) return null;
  const line = doc.insertUnderProject(INBOX_PROJECT, noticeToTaskBlock(notice));
  inbox.markConverted(notice.id);
  doc.reveal(line);
  return line;
}
