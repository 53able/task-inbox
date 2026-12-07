// 起動の種類。`pnpm dev:demo`(vite --mode demo)で開いたときだけ、デモ用のサンプルデータを使う。
// 通常起動はサンプルを読み込まず、空のタスクから始める。デモの保存先は通常と分け、通常のデータに混ぜない。

import type { SafeStorage } from "./storage";

export interface AppMode {
  /** デモ起動か(サンプルのタスク・通知、F9 の通知、「初期データに戻す」を使う) */
  demo: boolean;
  /** タスク文書の保存キー */
  docKey: string;
  /** タスク化済みの通知 id の保存キー */
  convertedKey: string;
}

/** vite の mode から起動の種類を決める */
export function appMode(viteMode: string): AppMode {
  const demo = viteMode === "demo";
  // 通常起動は v2。v1 には以前の版が自動で保存したサンプルが入っていることがあるので、そのままは読まない。
  // サンプルでない v1(利用者のタスク)は adoptLegacyDoc で v2 へ引き継ぐ(v1 は消さずに残す)
  const prefix = demo ? "task-notify-mock:demo" : "task-notify-mock:v2";
  return { demo, docKey: `${prefix}:doc`, convertedKey: `${prefix}:converted` };
}

/** 以前の版(v1)の保存キー。通常起動で v2 が空のときだけ引き継ぎ元として読む */
export const LEGACY_KEYS = { doc: "task-notify-mock:v1:doc", converted: "task-notify-mock:v1:converted" } as const;

// サンプルの日付は開いた日からの相対なので、日付を伏せて比べる
const normalize = (doc: string) => doc.replaceAll(/@\d{4}-\d{2}-\d{2}/g, "@D").trim();

/**
 * v1 の文書を v2 に引き継ぐか。引き継ぐならその文書、引き継がないなら null。
 * - 保存がない・空・手を付けていないサンプル(日付だけ違う)は引き継がない
 * - サンプルを編集したものも含め、それ以外は利用者のデータとして引き継ぐ
 */
export function adoptLegacyDoc(legacy: string | null, sample: string): string | null {
  if (legacy == null || legacy.trim() === "") return null;
  return normalize(legacy) === normalize(sample) ? null : legacy;
}

export interface InitialDoc {
  doc: string;
  resetConsumed: boolean;
}

/**
 * 起動時のタスク文書を決める。必要なら保存も書き換える(URL の書き換えは呼び出し側)。
 * - デモ起動で ?reset 付きなら初期データから始める(デモ録画・確認用)。通常起動では無視する(データを消さない)
 * - 通常起動で v2 の保存がなければ、v1 の利用者のタスクを引き継ぐ(手を付けていないサンプルは引き継がない。v1 は残す)
 * - 保存がなければ、デモはサンプル・通常は空。?reset・引き継ぎの保存に失敗しても、その文書を返す
 * resetConsumed は ?reset を使ったか(呼び出し側が URL から外す)
 */
export function prepareInitialDoc(
  storage: SafeStorage,
  mode: AppMode,
  params: URLSearchParams,
  sample: () => string,
): InitialDoc {
  const resetConsumed = mode.demo && params.has("reset");
  if (resetConsumed) {
    // 保存に失敗しても(古い文書が残っていても)初期データから始める
    const doc = sample();
    storage.setItem(mode.docKey, doc);
    storage.setItem(mode.convertedKey, "[]");
    return { doc, resetConsumed };
  }
  let adopted: string | null = null;
  if (!mode.demo && storage.getItem(mode.docKey) === null) {
    adopted = adoptLegacyDoc(storage.getItem(LEGACY_KEYS.doc), sample());
    if (adopted !== null) {
      storage.setItem(mode.docKey, adopted);
      storage.setItem(mode.convertedKey, storage.getItem(LEGACY_KEYS.converted) ?? "[]");
    }
  }
  const doc = storage.getItem(mode.docKey) ?? adopted ?? (mode.demo ? sample() : "");
  return { doc, resetConsumed };
}
