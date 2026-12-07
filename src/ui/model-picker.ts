// 通知の取得に使う AI モデルの選択。「通知を取得」の横の select で、その場で切り替えて保存する(確認・保存ボタンなし)。
// 選択は次の取得から効く(取得中に変えても、実行中の取得は変わらない)。選択はこのブラウザに保存する。
// 保存したモデルが使えなくなっても、勝手に別のモデルへ切り替えない(理由を出し、取得を止める)。

import { LocalApiError } from "../adapters/local-api";
import type { ModelListResponse, SelectableModel } from "../browser-fetch-contract";
import type { SafeStorage } from "../storage";

const STORAGE_KEY = "task-notify:fetch-model";
/** select にフォーカスしたときに一覧を読み直す間隔の下限 */
const RELOAD_INTERVAL_MS = 10_000;
/** 保存値の長さの上限。名前の形はサーバー(server/browser-agent/models.ts)が確かめる */
const MAX_MODEL_LENGTH = 200;

export type ModelStorage = SafeStorage;

/** 保存した選択。なければ・長すぎれば自動("")。一覧にない値は残す(画面で「使えません」と出す) */
export function loadModel(storage: ModelStorage | null): string {
  const raw = storage?.getItem(STORAGE_KEY);
  return raw && raw.length <= MAX_MODEL_LENGTH ? raw : "";
}

const nameOf = (m: Pick<SelectableModel, "provider" | "id">) => `${m.provider}/${m.id}`;

export interface ModelPicker {
  /** 使うモデル(「provider/id」)。自動なら undefined */
  selected(): string | undefined;
  /** いまの選択では取得できない理由(一覧で確かめられたときだけ)。取得できるなら undefined */
  problem(): string | undefined;
  /** 一覧を読み直す */
  reload(): Promise<void>;
}

/**
 * select に「自動」と使えるモデルを並べる。notice には一覧を読めなかったときなど、取得は止めない案内を出す。
 * 選択を変えたとき・一覧を読み直して取得できるかが変わったときに onChange を呼ぶ
 */
export function createModelPicker(
  root: { select: HTMLSelectElement; notice: HTMLElement },
  opts: { storage: ModelStorage | null; load: () => Promise<ModelListResponse>; onChange?: () => void; now?: () => number },
): ModelPicker {
  const now = opts.now ?? Date.now;
  let chosen = loadModel(opts.storage);
  let list: ModelListResponse | null = null;
  let loadError: string | null = null;
  let loadedAt = -Infinity;
  let seq = 0;
  /** 最後に描いた内容。同じなら描き直さない(開いている選択肢を閉じない) */
  let drawn = "";
  /** 最後に onChange で知らせた(または初期の)取得できない理由 */
  let reported: string | undefined;

  const listed = (model: string) => list?.models.some((m) => nameOf(m) === model) ?? false;
  const label = (model: string) => {
    const found = list?.models.find((m) => nameOf(m) === model);
    return found ? `${found.name}(${model})` : model;
  };

  const problem = () => {
    if (!list) return undefined;
    if (chosen && !listed(chosen)) return `選んだモデル ${chosen} は今は使えません。別のモデルか「自動」を選んでください`;
    if (!chosen && list.autoModel === null) {
      return list.defaultModel
        ? `既定のモデル ${list.defaultModel} は使えません。一覧から別のモデルを選んでください`
        : "使えるモデルがありません。ターミナルで pi を起動し、/login でログインしてください";
    }
    return undefined;
  };

  const option = (value: string, text: string) => {
    const o = document.createElement("option");
    o.value = value;
    o.textContent = text;
    return o;
  };

  /** force: 選択肢を開いていても作り直す(選び終えた後・フォーカスが外れた後) */
  function render(force = false) {
    const auto = !list
      ? "自動"
      : `${list.defaultModel ? "既定" : "自動"}(${list.autoModel ? label(list.autoModel) : "使えるモデルなし"})`;
    const items: Array<HTMLElement> = [option("", auto)];
    // 一覧にない保存値も選択として残す(勝手に自動へ戻さない)
    if (chosen && !listed(chosen)) items.push(option(chosen, list ? `${chosen}(使えません)` : chosen));
    if (list) {
      const providers = [...new Set(list.models.map((m) => m.provider))];
      for (const provider of providers) {
        const group = document.createElement("optgroup");
        group.label = provider;
        group.append(...list.models.filter((m) => m.provider === provider).map((m) => option(nameOf(m), m.name)));
        items.push(group);
      }
    }
    const signature = JSON.stringify([chosen, auto, list?.models.map((m) => [nameOf(m), m.name])]);
    // 選択肢を開いている間(フォーカス中)は作り直さない(開いた一覧が閉じたり入れ替わったりしない)。
    // 選び終えたとき(change)かフォーカスが外れたとき(blur)に反映する
    const open = document.activeElement === root.select;
    if (signature !== drawn && (force || !open || drawn === "")) {
      drawn = signature;
      root.select.replaceChildren(...items);
    }
    root.select.value = chosen;
    root.select.title = chosen ? label(chosen) : auto;
    const notice = loadError && !problem() ? loadError : "";
    if (root.notice.textContent !== notice) root.notice.textContent = notice;
  }

  async function reload() {
    const mine = ++seq;
    loadedAt = now();
    try {
      const next = await opts.load();
      if (mine !== seq) return;
      list = { ...next, models: Array.isArray(next.models) ? next.models : [] };
      loadError = null;
    } catch (error) {
      if (mine !== seq) return;
      // 一覧を読めないときは前の一覧を捨てる(古い一覧で取得を止めない)。判定はサーバーに任せる
      list = null;
      const what = chosen ? "選んだモデル" : "自動で選ぶモデル";
      loadError = error instanceof LocalApiError && error.code === "unavailable"
        ? `この起動方法ではモデルの一覧を読めません(取得は${what}で行います)`
        : `モデルの一覧を読めませんでした。ターミナルで pi を起動し、/login でログインしてください(取得は${what}で行います)`;
    }
    render();
    notify();
  }

  /** 取得できるかが、最後に知らせたときから変わっていれば知らせる */
  function notify(always = false) {
    const current = problem();
    if (!always && current === reported) return;
    reported = current;
    opts.onChange?.();
  }

  root.select.addEventListener("change", () => {
    chosen = root.select.value;
    opts.storage?.setItem(STORAGE_KEY, chosen);
    render(true);
    notify(true);
  });
  root.select.addEventListener("blur", () => render(true));
  // 開く前に一覧を新しくする(pi で /login し直したときなど)。頻繁には読まない
  root.select.addEventListener("focus", () => {
    if (now() - loadedAt >= RELOAD_INTERVAL_MS) void reload();
  });

  render();
  void reload();
  return { selected: () => chosen || undefined, problem, reload };
}
