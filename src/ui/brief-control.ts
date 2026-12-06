// 「AI に下調べ」ボタン: 押すと src/briefs.ts のユースケースを動かし、進み具合と結果を文言にして見せる。
// 確認の画面は挟まない。書き足しはエディタの変更なので ⌘/Ctrl+Z で戻せる。外へ送るのはボタンを押したときだけ。

import { LocalApiError } from "../adapters/local-api";
import { type BriefDeps, type BriefSummary, runBriefs } from "../briefs";
import { AI_REQUEST_MAX_CHARS } from "../tasks";

const FAILED = "下調べに失敗しました。";
const ERRORS: Record<string, string> = {
  browser_unavailable: "ego lite(ego-browser)が見つかりません。インストールと起動を確認してください。",
  browser_failed: "ego lite のブラウザを操作できませんでした。ego lite が起動しているか確認してください。",
  browser_timeout: "ブラウザの応答がありませんでした。もう一度試してください。",
  browser_aborted: "読み取りが途中で止まりました(時間切れなど)。もう一度試してください。",
  timeout: "時間内に下調べが終わりませんでした。もう一度試してください。",
  model_unavailable: "AI を使えません。ターミナルで pi を起動し、/login でサブスクリプションにログインしてください。",
  model_failed: "AI の呼び出しに失敗しました。利用上限やログイン状態を確認してください。",
  playbook_unreadable: "playbooks/ の方針のファイル(notices・brief の .md・.local.md)を読めません。ファイルの権限や形式を確認してください。",
  invalid_model: "選んだモデルの名前が正しくありません。モデルを選び直してください。",
  invalid_request: `依頼が長すぎます。${AI_REQUEST_MAX_CHARS}文字以内にしてください。`,
  busy: "通知の取得か別の下調べが実行中です。終わってからもう一度試してください。",
  unavailable: "この起動方法では下調べできません。pnpm dev または pnpm preview で起動してください。",
};
const describeError = (err: unknown) => {
  const code = err instanceof LocalApiError ? err.code : "unknown";
  return Object.hasOwn(ERRORS, code) ? ERRORS[code] : FAILED;
};

export function summarizeBriefs(s: BriefSummary): string {
  const parts = [];
  if (s.noted) parts.push(`${s.noted}件に下調べを書きました`);
  if (s.stopped) parts.push(`${s.stopped}件は理由を書いて止めました`);
  if (s.skipped) parts.push(`${s.skipped}件は書いている間にタスクが変わったので書きませんでした`);
  if (s.ambiguous) parts.push(`${s.ambiguous}件は同じ案件に同じ件名のタスクがあるため見送りました(件名を変えてください)`);
  if (s.deferred) parts.push(`残り${s.deferred}件はもう一度押すと続けます`);
  const text = parts.join(" ・ ");
  if (s.failure) {
    const error = describeError(s.failure.error);
    return text ? `${text}。${error}` : error;
  }
  return text || "下調べを待つタスクがありません(タスク行に @ai を付けると、AI がリンク先を読みます)";
}

export interface BriefControlDeps extends Omit<BriefDeps, "onProgress"> {
  /** 下調べを止める理由(使えないモデルを選んだままなど)。なければ undefined */
  blocked: () => string | undefined;
}

export function createBriefControl(els: { button: HTMLButtonElement; status: HTMLElement }, deps: BriefControlDeps) {
  let running = false;
  els.button.addEventListener("click", async () => {
    if (running) return;
    const problem = deps.blocked();
    if (problem) {
      els.status.textContent = problem;
      return;
    }
    running = true;
    els.button.disabled = true;
    els.status.textContent = "下調べしています…";
    try {
      const summary = await runBriefs({ ...deps, onProgress: (n, total) => (els.status.textContent = `下調べしています(${n}/${total})…`) });
      els.status.textContent = summarizeBriefs(summary);
    } finally {
      running = false;
      els.button.disabled = false;
    }
  });
}
