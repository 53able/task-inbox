// AI が使うブラウザの口。読むことしかできない(クリック・入力・任意の URL への移動は用意しない)。実装は ego-browser.ts。
// 通知のパネルを開くボタン(sites.ts の panelButton)だけは、open の中で実装がコードの決めたとおりに押す。

import type { BrowserErrorCode } from "../../src/browser-fetch-contract.ts";
import type { Site } from "./sites.ts";

export interface PageLink {
  text: string;
  href: string;
}

/** いま開いているページの見え方 */
export interface PageView {
  site: Site;
  url: string;
  /** ログイン画面に飛ばされた */
  loginRequired: boolean;
  /** アクセシビリティツリーの文字列(長すぎる分は切る) */
  text: string;
  links: PageLink[];
  /** 対象領域だけの内容を返せたときに記録する。 */
  coverage?: "read" | "empty";
}

export interface Browser {
  /** 決まったページを開く。signal で中止できる(時間切れのとき) */
  open(site: Site, signal?: AbortSignal): Promise<PageView>;
  /**
   * タスクに書かれたリンク(そのサイトの https の URL)を開いて読む。下調べで使う。
   * URL は呼ぶ側が isAllowedUrl で確かめたもの。実装も確かめ直す。読み直し・スクロールの対象にはしない
   */
  openLink(site: Site, url: string, signal?: AbortSignal): Promise<PageView>;
  /** いまのページを読み直す */
  read(signal?: AbortSignal): Promise<PageView>;
  scroll(direction: "down" | "up", signal?: AbortSignal): Promise<PageView>;
  /** 使ったタブを閉じる。失敗しても投げない */
  close(): Promise<void>;
}

/** ブラウザを使えないとき(ego lite が起動していない・応答しないなど) */
export class BrowserError extends Error {
  constructor(
    readonly code: BrowserErrorCode,
    detail?: string,
  ) {
    super(detail ? `${code}: ${detail}` : code);
  }
}
