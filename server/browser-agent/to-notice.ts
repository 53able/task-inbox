// AI が報告した通知を、検証してから通知一覧の形(Notice)にする。AI の出力はページ由来の文字列を含むので信用しない。

import { type Notice, readSuggestion } from "../../src/notifications/notice.ts";
import type { NoticeExclusion } from "../../src/browser-fetch-contract.ts";
import { calendarExclusion } from "./calendar-window.ts";
import { SITE, type Site, isAllowedUrl, isSite, safeUrl } from "./sites.ts";
import { replaceInvisible } from "./text.ts";

export interface ReportedNotice {
  site: Site;
  title: string;
  detail?: string;
  url?: string;
  calendarStart?: string;
  calendarEnd?: string;
  /** AI の提案: 自分の対応が要るか(task)、知らせだけか(info)。AI の出力なので検査してから使う */
  suggestion?: string;
  /** 対応が要るときの優先度(high・mid・low) */
  priority?: string;
}

const MAX_NOTICES = 30;
const MAX_TITLE = 120;
const MAX_DETAIL = 200;

/** 本文中の URL。タスクにしたときリンクとして開けてしまうので、件名・要点からは除く(リンクは url だけで渡す) */
// 単語の境界は求めない(「xhttps://…」も、タスク側のリンク抽出 src/tasks.ts の URL_RE は拾うため)
const URL_LIKE_RE = /(?:https?|ftp|javascript|data|file|vbscript):\/*\S*|www\.\S+/gi;

/** 見えない文字・URL を除き、空白をまとめ、長すぎる分を切る */
function clean(s: unknown, max: number): string {
  const t = replaceInvisible(typeof s === "string" ? s : "").replace(URL_LIKE_RE, " ").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** 同じ通知を取り直したときに同じ id になるよう、内容から決める(FNV-1a) */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export interface ToNoticeOptions {
  now: number;
  /** 取得の基準時刻。通知の受信時刻とは別。 */
  referenceAt?: number;
  /** リンクが使えないときの代わり(そのサイトで最後に開いた画面) */
  fallbackUrl?: Partial<Record<Site, string>>;
  /** AI に見せたリンク。指定したときは、報告のリンクがこの中にあるものだけを使う */
  seenLinks?: ReadonlySet<string>;
  /** 実際に読めたサイト。指定したときは、ここにないサイトの通知を捨てる */
  readSites?: ReadonlySet<Site>;
  onExclude?: (site: Site, reason: NoticeExclusion) => void;
}

/**
 * 報告を通知にする。
 * - リンクは、そのサイトの https の URL で、かつ AI に見せたページのリンクにあるものだけ。それ以外はそのサイトの画面の URL に置き換える
 * - id は、通知ごとのリンク(スレッド・予定)があればそれだけから作る(AI の言い回しが変わっても同じ通知と分かる)。なければ件名も混ぜる
 * - 件名のないもの、読めなかったサイトのもの、同じものは捨てる。件数にも上限を設ける
 */
export function reportedToNotices(items: readonly ReportedNotice[], opts: ToNoticeOptions): Notice[] {
  const out = new Map<string, Notice>();
  for (const item of items) {
    if (!isSite(item.site)) {
      opts.onExclude?.(item.site, "invalid_site");
      continue;
    }
    if (opts.readSites && !opts.readSites.has(item.site)) {
      opts.onExclude?.(item.site, "site_not_read");
      continue;
    }
    if (item.site === "calendar") {
      const reason = calendarExclusion(item.calendarStart, item.calendarEnd, opts.referenceAt ?? opts.now);
      if (reason) {
        opts.onExclude?.(item.site, reason);
        continue;
      }
    }
    if (out.size >= MAX_NOTICES) {
      opts.onExclude?.(item.site, "limit");
      continue;
    }
    const title = clean(item.title, MAX_TITLE);
    if (!title) {
      opts.onExclude?.(item.site, "empty_title");
      continue;
    }
    const detail = clean(item.detail, MAX_DETAIL);
    const reported = typeof item.url === "string" ? (safeUrl(item.url.trim())?.href ?? null) : null;
    const own = reported && isAllowedUrl(item.site, reported) && (!opts.seenLinks || opts.seenLinks.has(reported)) ? reported : null;
    const fallback = opts.fallbackUrl?.[item.site];
    const url = own ?? (fallback && isAllowedUrl(item.site, fallback) ? fallback : SITE[item.site].startUrl);
    const id = `${SITE[item.site].idPrefix}${hash(own ? `url\n${own}` : `text\n${title}\n${url}`)}`;
    if (out.has(id)) {
      opts.onExclude?.(item.site, "duplicate");
      continue;
    }
    const suggestion = readSuggestion({ action: item.suggestion, priority: item.priority });
    out.set(id, {
      id,
      source: item.site,
      title,
      detail: detail || SITE[item.site].defaultDetail,
      url,
      receivedAt: opts.now,
      ...(suggestion ? { suggestion } : {}),
    });
  }
  return [...out.values()];
}
