// 下調べのユースケース: `@ai` を付けたタスクのリンクを1件ずつ AI に読ませ、結果を引き継ぎノート(`AI:` 行)として書き足す。
// 読めないときは失敗で終わらせず、理由をノートに書いて人に戻す(タスクを放置しない)。
// 画面(DOM)・通信・エラーの文言を知らない。外側に求める口は BriefDeps に置き、ボタンと文言は src/ui/brief-control.ts が持つ。

import { AI_REQUEST_MAX_CHARS, type Task, type TaskKey, taskKey, tasksAwaitingAi } from "./tasks";

/** 1回の押下で下調べする上限(古い順に先頭から)。AI の呼び出しと外へ送る量を抑える */
export const BRIEF_LIMIT = 5;

/** 1件のタスクで試すリンクの数の上限 */
const MAX_LINKS_PER_TASK = 3;

/** 理由を書いて止まる場合(サーバーとの契約 browser-fetch-contract.ts の BriefStopReason と同じ値) */
export type BriefStopReason = "unsupported_link" | "login_required" | "empty_page" | "no_summary";

/** 1つのリンクを下調べした結果 */
export type BriefOutcome =
  | { status: "noted"; lines: readonly string[] }
  | { status: "stopped"; reason: BriefStopReason };

/** 止まった理由としてノートに書く文。文書に残るので、ユースケースが持つ */
export const STOP_TEXT: Record<BriefStopReason, string> = {
  unsupported_link: "読めるリンク(Slack のメッセージ・Linear の課題・Notion のページ・Google カレンダーの予定)がないため、下調べできません",
  login_required: "ego lite でログインが必要か、リンク先の画面に着きませんでした",
  empty_page: "リンク先に読める本文がありませんでした",
  no_summary: "リンク先から要点を読み取れませんでした",
};

/**
 * 下調べに使えそうなリンク(通知を読むサイトの https の URL、書かれた順)。
 * 読める形かの最終的な検査はサーバーが行い(sites.ts の briefLink)、合わなければ次のリンクを試す
 */
export function briefLinks(task: Task): string[] {
  return task.links
    .filter((l) => {
      try {
        const u = new URL(l.url);
        if (u.protocol !== "https:") return false;
        return l.service === "slack" || l.service === "linear" || l.service === "notion" || u.hostname === "calendar.google.com";
      } catch {
        return false;
      }
    })
    .map((l) => l.url)
    .slice(0, MAX_LINKS_PER_TASK);
}

export interface BriefDeps {
  /** いまの文書のタスク */
  tasks: () => Task[];
  /** 1つのリンクを下調べする。失敗(AI やブラウザを使えないなど)は例外で返す */
  brief: (url: string, model?: string, request?: string) => Promise<BriefOutcome>;
  /** 画面で選んだモデル(なければサーバーの既定) */
  model: () => string | undefined;
  /** ノートを書き足す。タスクが書き換わって見つからなければ false */
  write: (key: TaskKey, lines: readonly string[]) => boolean;
  /** 進み具合(n 件目 / 全 total 件) */
  onProgress?: (n: number, total: number) => void;
}

export interface BriefSummary {
  noted: number;
  stopped: number;
  /** 書いている間にタスクが書き換わったので書かなかった */
  skipped: number;
  /** 同じ案件・同じ件名のタスクが複数あり、どれに書くか決められないので見送った */
  ambiguous: number;
  /** 途中で止めた原因(残りは下調べしていない)。文言にするのは画面 */
  failure: { error: unknown } | null;
  /** 上限を超えたので今回は見送った件数 */
  deferred: number;
}

const stopLine = (text: string) => `止めました — ${text}`;

/** 待っているタスクを1件ずつ下調べする(サーバーは同時に1件しか受けない) */
export async function runBriefs(deps: BriefDeps): Promise<BriefSummary> {
  const all = tasksAwaitingAi(deps.tasks());
  // 同じ案件・同じ件名のタスクが複数あると、結果をどれに書くか決められない。読ませる前に外す(毎回読ませ続けない)
  const name = (t: Task) => `${t.project}\n${t.title}`;
  const counts = new Map<string, number>();
  for (const t of all) counts.set(name(t), (counts.get(name(t)) ?? 0) + 1);
  const waiting = all.filter((t) => counts.get(name(t)) === 1);
  const targets = waiting.slice(0, BRIEF_LIMIT);
  const out: BriefSummary = {
    noted: 0, stopped: 0, skipped: 0, ambiguous: all.length - waiting.length, failure: null, deferred: waiting.length - targets.length,
  };
  const model = deps.model();
  for (const [i, task] of targets.entries()) {
    deps.onProgress?.(i + 1, targets.length);
    const urls = briefLinks(task);
    let used: string | null = urls[0] ?? null;
    // 依頼が長すぎれば送らずに理由を書いて止まる(サーバーも断るが、外へ送る前に止める)
    if (task.aiRequest && task.aiRequest.length > AI_REQUEST_MAX_CHARS) {
      const written = deps.write(taskKey(task, used), [stopLine(`依頼が長すぎます(${AI_REQUEST_MAX_CHARS}文字以内にしてください)`)]);
      if (written) out.stopped++;
      else out.skipped++;
      continue;
    }
    // リンクを書かれた順に試す。サーバーが「使えないリンク」と返したら次へ(そのときは AI にもブラウザにも送っていない)。
    // 読めるリンクが1つもなければ、送らずに理由を書いて止まる
    let res: BriefOutcome = { status: "stopped", reason: "unsupported_link" };
    try {
      for (const url of urls) {
        used = url;
        res = await deps.brief(url, model, task.aiRequest ?? undefined);
        if (res.status !== "stopped" || res.reason !== "unsupported_link") break;
      }
    } catch (error) {
      out.failure = { error };
      break;
    }
    const lines = res.status === "noted" ? res.lines : [stopLine(STOP_TEXT[res.reason] ?? STOP_TEXT.no_summary)];
    if (!deps.write(taskKey(task, used), lines)) out.skipped++;
    else if (res.status === "noted") out.noted++;
    else out.stopped++;
  }
  return out;
}
