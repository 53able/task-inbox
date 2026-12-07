// 通知を取得するサイトの選択。「通知を取得」の横のチップで、その場で切り替えて保存する(確認・保存ボタンなし)。
// 選択はこのブラウザに保存する。保存できない環境(プライベートブラウズなど)でも、画面上の選択で取得はできる。

import { NOTICE_SOURCES, SOURCE_LABEL } from "../notifications/notice";
import type { NoticeSource } from "../notifications/notice";
import type { SafeStorage } from "../storage";

const STORAGE_KEY = "task-notify:fetch-sites";
const ALL = NOTICE_SOURCES;

/** 選択の保存先。例外を投げない契約(読めなければ null、書けなければ何もしない)。storage.ts の createSafeStorage で包んで渡す */
export type SiteStorage = SafeStorage;

/** 保存した選択を読む。なければ・壊れていれば全サイト */
export function loadSites(storage: SiteStorage | null): Array<NoticeSource> {
  const raw = storage?.getItem(STORAGE_KEY);
  if (raw == null) return [...ALL];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? ALL.filter((s) => v.includes(s)) : [...ALL];
  } catch {
    return [...ALL];
  }
}

// 保存できなくても(storage 側で握りつぶす)、この画面の間は選択どおりに取得する
function saveSites(storage: SiteStorage | null, sites: Array<NoticeSource>): void {
  storage?.setItem(STORAGE_KEY, JSON.stringify(sites));
}

export interface SitePicker {
  /** いま選んでいるサイト(通知元の並び順) */
  selected(): Array<NoticeSource>;
}

/** root にサイトごとのチェックボックス(チップ)を並べる。切り替えるたびに保存して onChange を呼ぶ */
export function createSitePicker(root: HTMLElement, opts: { storage: SiteStorage | null; onChange?: (sites: Array<NoticeSource>) => void }): SitePicker {
  const initial = new Set(loadSites(opts.storage));
  root.replaceChildren(
    ...ALL.map((site) => {
      const label = document.createElement("label");
      label.className = `site-chip site-chip-${site}`;
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = site;
      input.checked = initial.has(site);
      label.append(input, document.createTextNode(SOURCE_LABEL[site]));
      return label;
    }),
  );
  const selected = () => ALL.filter((s) => root.querySelector<HTMLInputElement>(`input[value="${s}"]`)?.checked);
  root.addEventListener("change", () => {
    const sites = selected();
    saveSites(opts.storage, sites);
    opts.onChange?.(sites);
  });
  return { selected };
}
