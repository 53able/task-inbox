// モック用の初期データ。日付は今日からの相対で作るので、いつ開いても見え方が崩れない。

import type { Notice } from "./notifications/notice";
import { toISODate } from "./tasks";

function day(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return toISODate(d);
}

export function sampleDoc(): string {
  return `## 受信箱
- [ ] 来週の定例アジェンダを決める !mid @${day(2)}
  https://example.slack.com/archives/C000000/p1000000000000001

## 案件A: 営業支援エージェント
- [ ] 提案資料の初稿を作る !high @${day(1)}
  先方の業務フロー図を反映。デモの画面イメージも入れる
  https://www.notion.so/example/proposal-draft-0001
  https://claude.ai/chat/00000000-0000-0000-0000-000000000001
- [ ] 見積もりの前提を確認する !high @${day(-1)}
  工数の根拠をLinearのチケットから拾う
  https://linear.app/example/issue/SALES-12
- [x] キックオフ議事録を共有 @${day(-3)}
  https://example.slack.com/archives/C000001/p1000000000000002

## 案件B: 社内ツール改善
- [ ] 通知の集約方法を調べる !low @${day(6)}
  Slack・Linear・カレンダーの通知を1か所で見たい
  https://linear.app/example/issue/OPS-3
- [ ] 画面レイアウト案をまとめる !mid @${day(9)}
  左: 通知一覧 / 中央: タスク / 右: カレンダー
`;
}

/** 通知のダミーデータ。受信時刻は「何分前に届いたか」で書き、実行時の現在時刻から作る */
type SampleNotice = Omit<Notice, "receivedAt"> & { minutesAgo: number };

const NOTICES: Array<SampleNotice> = [
  {
    id: "n1",
    source: "slack",
    title: "#sales-demo でメンション",
    detail: "提案資料、金曜までに一度見せてもらえますか？",
    url: "https://example.slack.com/archives/C000002/p1000000000000003",
    minutesAgo: 4,
  },
  {
    id: "n2",
    source: "linear",
    title: "SALES-15 がアサインされました",
    detail: "デモ環境のデータ準備",
    url: "https://linear.app/example/issue/SALES-15",
    minutesAgo: 22,
  },
  {
    id: "n3",
    source: "calendar",
    title: "15:00 先方定例",
    detail: "事前に論点を3つ用意",
    url: "https://calendar.google.com/calendar/u/0/r",
    minutesAgo: 45,
  },
  {
    id: "n4",
    source: "notion",
    title: "議事録にコメント",
    detail: "「次回までの宿題」の担当を決めてください",
    url: "https://www.notion.so/example/minutes-0002",
    minutesAgo: 90,
  },
  {
    id: "n5",
    source: "slack",
    title: "DM: 経理チーム",
    detail: "今月の経費精算の締めは25日です",
    url: "https://example.slack.com/archives/D000003/p1000000000000004",
    minutesAgo: 180,
  },
];

/** 起動時点で既にある通知 */
export function sampleNotices(now: number): Array<Notice> {
  return NOTICES.map(({ minutesAgo, ...n }) => ({ ...n, receivedAt: now - minutesAgo * 60_000 }));
}

/** デモで「届く」通知。届いた時点の時刻を受信時刻にする */
export const INCOMING: Array<Omit<Notice, "receivedAt">> = [
  {
    id: "in1",
    source: "slack",
    title: "DM: デモ担当者",
    detail: "明日の定例資料、午前中に共有してもらえますか？",
    url: "https://example.slack.com/archives/D000004/p1000000000000005",
  },
  {
    id: "in2",
    source: "linear",
    title: "SALES-18 にコメント",
    detail: "見積もりの前提を更新しました。確認お願いします",
    url: "https://linear.app/example/issue/SALES-18",
  },
];
