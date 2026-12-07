// Pi の更新(pi 本体・pi の拡張)のボタンと結果の表示。押すとその場で始める(確認の画面を挟まない)。
// 更新は数十秒〜数分かかるので、サーバーの裏で走らせ、その間もタスクの編集や通知の取得は止めない。
// 結果は次の更新まで出したままにする(失敗を一時的な表示で消さない)。ページを開き直しても、サーバーが覚えている最後の1回を出す。

import { LocalApiError } from "../adapters/local-api";
import type { PiUpdateApi } from "../adapters/pi-update-api";
import type { PiUpdateErrorCode, PiUpdateFailure, PiUpdateRun, PiUpdateTarget } from "../pi-update-contract";

/** 実行中に状態を確かめる間隔 */
const POLL_MS = 1500;

const LABEL: Record<PiUpdateTarget, string> = { self: "Pi 本体", extensions: "Pi の拡張" };

// 失敗の理由ごとの案内。契約(PiUpdateFailure)に足した理由の文言がなければ型エラーになる
const FAILURES: Record<PiUpdateFailure, string> = {
  pi_unavailable: "pi コマンドが見つかりません。pi をインストールするか、PI_BIN に場所を設定してください。",
  exit_nonzero: "pi が失敗を報告しました。下の「pi の出力」を確認してください。",
  timeout: "時間内に終わらなかったため止めました。ターミナルで pi --version を確認し、もう一度試してください。",
  internal_error: "サーバーで問題が起きました。もう一度試してください。",
};

const START_FAILED = "更新を始められませんでした。もう一度試してください。";
// 始められなかった理由ごとの案内。契約(PiUpdateErrorCode)に足したエラー名の文言がなければ型エラーになる
const START_ERRORS: Record<PiUpdateErrorCode, string> = {
  busy: "別の更新が実行中です。終わってからもう一度試してください。",
  unavailable: "この起動方法では Pi を更新できません。pnpm dev または pnpm preview で起動してください。",
  forbidden_remote: "この PC 以外からは Pi を更新できません。この PC のブラウザで localhost を開いてください。",
  forbidden_host: "この PC 以外からは Pi を更新できません。この PC のブラウザで localhost を開いてください。",
  // 以下は画面の不具合や想定外の応答で、利用者にできることがないので一般の文言にする
  invalid_target: START_FAILED,
  not_found: START_FAILED,
  forbidden_origin: START_FAILED,
  missing_client_header: START_FAILED,
  body_not_accepted: START_FAILED,
  internal_error: START_FAILED,
  unknown: START_FAILED,
};
// サーバーから届くエラー名は契約の外の値もありうる(そのまま画面に出さない)
const isStartError = (code: string): code is PiUpdateErrorCode => Object.hasOwn(START_ERRORS, code);
const describeStartError = (err: unknown) => {
  const code = err instanceof LocalApiError ? err.code : "unknown";
  return isStartError(code) ? START_ERRORS[code] : START_FAILED;
};

const seconds = (ms: number | undefined) => (ms === undefined ? "" : `(${Math.max(1, Math.round(ms / 1000))}秒)`);

const isRun = (value: unknown): value is PiUpdateRun =>
  typeof value === "object" && value !== null
  && "runId" in value && typeof value.runId === "string"
  && "target" in value && (value.target === "self" || value.target === "extensions")
  && "state" in value && (value.state === "running" || value.state === "succeeded" || value.state === "failed");

export function createPiUpdateControl(
  root: {
    /** 2つのボタンのまとまり。API を使えると分かるまで隠しておく */
    group: HTMLElement;
    buttons: Record<PiUpdateTarget, HTMLButtonElement>;
    status: HTMLElement;
    details: HTMLDetailsElement;
    output: HTMLElement;
  },
  opts: { api: PiUpdateApi; schedule?: (fn: () => void, ms: number) => void },
): void {
  const schedule = opts.schedule ?? ((fn, ms) => void window.setTimeout(fn, ms));
  /** 画面が追っている更新 */
  let run: PiUpdateRun | null = null;
  /** 始める要求を送ってから応答が来るまで(二重に押させない) */
  let starting: PiUpdateTarget | null = null;
  let polling = false;

  const busy = () => starting !== null || run?.state === "running";

  function setStatus(text: string, error = false) {
    if (root.status.textContent !== text) root.status.textContent = text;
    root.status.classList.toggle("is-error", error);
  }

  function showOutput(text: string, open: boolean) {
    root.details.hidden = text === "";
    if (root.output.textContent !== text) root.output.textContent = text;
    // 失敗は開いて見せる。成功は閉じたままにし、利用者が開いたものは閉じない
    if (open) root.details.open = true;
  }

  function render() {
    for (const target of ["self", "extensions"] as const) {
      const button = root.buttons[target];
      // disabled にするとキーボードのフォーカスが外れるので、aria-disabled で押せないことを伝える(押しても start が断る)
      button.setAttribute("aria-disabled", String(busy()));
      // 実行中の対象を、ボタンでも読み上げでも分かるようにする
      const active = starting === target || (run?.state === "running" && run.target === target);
      button.setAttribute("aria-busy", String(active));
    }
    if (starting) return setStatus(`${LABEL[starting]}の更新を始めています…`);
    if (!run) return;
    const label = LABEL[run.target];
    const output = typeof run.output === "string" ? run.output : "";
    if (run.state === "running") {
      setStatus(`${label}を更新しています…(数分かかることがあります。この間も他の操作を続けられます)`);
      showOutput(output, false);
    } else if (run.state === "succeeded") {
      setStatus(`${label}の更新が終わりました${seconds(run.durationMs)}。結果は「pi の出力」で確認できます`);
      showOutput(output, false);
    } else {
      const reason = run.failure && Object.hasOwn(FAILURES, run.failure) ? FAILURES[run.failure] : FAILURES.internal_error;
      setStatus(`${label}の更新に失敗しました。${reason}`, true);
      showOutput(output, true);
    }
  }

  /** 実行中の間、状態を確かめ続ける。確かめられないときも、実行中の表示は消さずに続ける */
  function poll() {
    if (polling) return;
    polling = true;
    const tick = async () => {
      const watching = run;
      if (watching?.state !== "running") return void (polling = false);
      try {
        const next = (await opts.api.status()).run;
        if (isRun(next) && next.runId === watching.runId) {
          run = next;
        } else if (isRun(next) && next.startedAt >= watching.startedAt) {
          // 追っていた更新が終わった後に、別のタブが次の更新を始めた。新しいほうを追う
          run = next;
        } else {
          // サーバーが再起動すると、実行中だった更新の記録が消える(更新そのものは続いていることがある)
          run = null;
          polling = false;
          render();
          setStatus(`${LABEL[watching.target]}の更新の結果を確認できません(サーバーが再起動しました)。ターミナルで pi --version を確認してください`, true);
          return;
        }
        render();
      } catch {
        setStatus(`${LABEL[watching.target]}の更新の状態を確認できません。確認を続けています…`, true);
      }
      if (run?.state === "running") schedule(() => void tick(), POLL_MS);
      else polling = false;
    };
    schedule(() => void tick(), POLL_MS);
  }

  async function start(target: PiUpdateTarget) {
    if (busy()) return;
    starting = target;
    render();
    try {
      const next = (await opts.api.start(target)).run;
      starting = null;
      if (!isRun(next)) throw new LocalApiError("unknown");
      run = next;
      render();
      poll();
    } catch (error) {
      // 別のタブが先に始めていたら、その更新を追う。状態を確かめ終えるまで starting を保つ(その間に押されても始めない)
      if (error instanceof LocalApiError && error.code === "busy") {
        const other = await opts.api.status().then((r) => r.run, () => null);
        if (isRun(other) && other.state === "running") {
          starting = null;
          run = other;
          render();
          return poll();
        }
      }
      starting = null;
      render();
      setStatus(describeStartError(error), true);
    }
  }

  for (const target of ["self", "extensions"] as const) {
    root.buttons[target].addEventListener("click", () => void start(target));
  }

  // 開いたときに、サーバーが覚えている状態を出す(実行中に開き直しても続きを追える)。
  // API がない起動方法(静的ホスティングなど)ではボタンを出さない
  void opts.api.status().then(
    (res) => {
      root.group.hidden = false;
      // 応答を待つ間に押して始めた更新を、古い状態で上書きしない
      if (run === null && starting === null && isRun(res.run)) run = res.run;
      render();
      if (run?.state === "running") poll();
    },
    () => {},
  );
}
