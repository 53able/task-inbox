// 通知ユースケースが外側に求める口。所有者は内側(このディレクトリ)で、実装は外側のアダプターが持つ。

import type { Notice } from "./notice";

/** 通知元。デモ用のダミーと、ブラウザで読み取る Slack・Google カレンダーなどを差し替える */
export interface NotificationSource {
  /** 起動時点で既にある通知を取りに行く(新しい順)。実際の連携では API 呼び出しになるので非同期で、失敗しうる */
  load(): Promise<Array<Notice>>;
  /** 新しい通知が届くたびに呼ばれる。戻り値で購読を止める */
  subscribe(onNotice: (notice: Notice) => void): () => void;
}

/** タスク文書。正本のテキストを持つエディタが実装する */
export interface TaskDocument {
  /** 案件見出しの直下にブロックを入れ、そのタスク行の行番号を返す */
  insertUnderProject(project: string, block: string): number;
  /** 指定行を見せる */
  reveal(line: number): void;
}
