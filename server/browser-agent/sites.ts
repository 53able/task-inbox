// 通知を読みに行くサイトの表。AI が開けるのはここに書いたページだけで、URL・押すボタンは AI ではなくこのコードが決める。
// サイトの画面仕様が変わったときは、この表だけを直す。

import { NOTICE_SOURCES, type NoticeSource } from "../../src/notifications/notice.ts";

export type Site = NoticeSource;

export const safeUrl = (s: string) => {
  try {
    return new URL(s);
  } catch {
    return null;
  }
};

export interface SiteSpec {
  label: string;
  /** AI への説明: このサイトで何を読むか */
  readHint: string;
  /** 最初に開く URL */
  startUrl: string;
  /** 通知のリンクとして認めるホスト */
  ownHost(host: string): boolean;
  /** ログイン済みの画面か(違えば人が ego lite でログインする必要がある) */
  isLoggedIn(u: URL): boolean;
  /** 開いたあと、URL がこれに合うまで待つ(ログイン済みなら移る先)。なければ一定時間待つ */
  waitUrl?: RegExp;
  /** 着いた画面から、通知の画面の URL を決める(決まらなければ null) */
  next?(u: URL): string | null;
  /** 待ち切れずに読み込みの途中のままか(ログイン画面と区別する) */
  pending?(u: URL): boolean;
  /**
   * 通知のパネルを開くボタン(URL がないサイト)。コードが決めたボタンだけを押す。
   * ページの本文に同じ名前のボタンを置かれても押さないよう、aria-label の完全一致・置き場所(within)・1件だけ、に限る
   */
  panel?: { label: RegExp; within: string; region?: RegExp };
  /** ページの文字列のうち、この行から読む(パネルがページの後ろの方にあるサイト)。見つからなければ読まずに失敗にする */
  focusLine?: RegExp;
  /**
   * 下調べで開いてよいタスクのリンクの形(ホストは ownHost で確かめた後)。
   * 読むための画面(スレッド・課題・ページ・予定)だけを通す。ログアウト・認可・ファイルなど、開くだけで何かが起きうる画面は通さない
   */
  briefLink(u: URL): boolean;
  /** 通知 id の接頭辞 */
  idPrefix: string;
  /** 要点がないときの文言 */
  defaultDetail: string;
}

// ワークスペース名ではないパス(ログイン・公開ページ)
const LINEAR_RESERVED = new Set([
  "login", "signup", "join", "oauth", "logout", "docs", "changelog", "features", "pricing", "blog", "customers", "method",
  "integrations", "about", "careers", "download", "security", "enterprise", "now", "contact", "legal", "privacy", "terms",
]);
const linearWorkspace = (u: URL) => {
  const m = u.host === "linear.app" ? u.pathname.match(/^\/([a-z0-9-]{1,50})\/./) : null;
  return m && !LINEAR_RESERVED.has(m[1]) ? m[1] : null;
};

/** クエリが決まった名前と形だけか(どれも省略可) */
const onlyQuery = (u: URL, allowed: Record<string, RegExp>) =>
  [...u.searchParams].every(([k, v]) => Object.hasOwn(allowed, k) && allowed[k].test(v));

/** Notion の受信トレイの名前(パネルを開くボタン・開いたパネル・読み始める行で同じものを使う) */
const NOTION_INBOX = "(受信トレイ|Inbox)";

export const SITE: Record<Site, SiteSpec> = {
  slack: {
    label: "Slack",
    readHint: "アクティビティ(自分宛てのメンション・返信・リアクションなど)",
    startUrl: "https://app.slack.com/client",
    ownHost: (h) => h === "app.slack.com" || /^[a-z0-9-]+\.slack\.com$/.test(h),
    isLoggedIn: (u) => u.host === "app.slack.com" && u.pathname.startsWith("/client/"),
    waitUrl: /^https:\/\/app\.slack\.com\/client\/[A-Z0-9]+/,
    next: (u) => {
      const m = u.host === "app.slack.com" ? u.pathname.match(/^\/client\/([A-Z0-9]{5,20})(?:\/|$)/) : null;
      return m ? `https://app.slack.com/client/${m[1]}/activity` : null;
    },
    pending: (u) => u.host === "app.slack.com" && /^\/client\/?$/.test(u.pathname),
    // アプリの画面(チャンネル・スレッド)と、メッセージのリンク(<ワークスペース>.slack.com/archives/…)
    briefLink: (u) =>
      ((u.host === "app.slack.com" && /^\/client\/[A-Z0-9]{5,20}(?:\/[A-Za-z0-9.-]{1,40}){1,3}\/?$/.test(u.pathname)) ||
        (u.host !== "app.slack.com" && u.host !== "files.slack.com" && /^\/archives\/[A-Z0-9]{5,20}(?:\/p\d{10,20})?\/?$/.test(u.pathname))) &&
      onlyQuery(u, { thread_ts: /^\d{1,12}\.\d{1,8}$/, cid: /^[A-Z0-9]{5,20}$/ }),
    idPrefix: "slack:",
    defaultDetail: "アクティビティ",
  },
  calendar: {
    label: "Google カレンダー",
    readHint: "予定リスト(取得開始から24時間の枠に重なる予定、進行中と終日を含む)",
    startUrl: "https://calendar.google.com/calendar/u/0/r/agenda",
    ownHost: (h) => h === "calendar.google.com",
    isLoggedIn: (u) => u.host === "calendar.google.com",
    // 予定の詳細のリンク(…/calendar/event?eid=…)。予定の編集画面や、操作を引数で渡すリンクは通さない
    briefLink: (u) =>
      /^\/calendar\/(?:u\/\d\/)?(?:r\/)?event$/.test(u.pathname) && u.searchParams.has("eid") &&
      onlyQuery(u, { eid: /^[A-Za-z0-9_-]{1,300}$/, ctz: /^[A-Za-z_]{1,30}(?:\/[A-Za-z_]{1,30}){0,2}$/, action: /^VIEW$/ }),
    idPrefix: "gcal:",
    defaultDetail: "予定",
  },
  linear: {
    label: "Linear",
    readHint: "受信トレイ(自分宛てのメンション・割り当て・コメントなど)",
    startUrl: "https://linear.app/",
    ownHost: (h) => h === "linear.app",
    isLoggedIn: (u) => linearWorkspace(u) !== null,
    waitUrl: /^https:\/\/linear\.app\/[a-z0-9-]+\/./,
    next: (u) => {
      const ws = linearWorkspace(u);
      return ws ? `https://linear.app/${ws}/inbox` : null;
    },
    pending: (u) => u.host === "linear.app" && u.pathname === "/",
    // 課題・プロジェクト・文書の画面だけ(ワークスペース名ではないパス、ログアウトや認可は通さない)
    briefLink: (u) =>
      linearWorkspace(u) !== null && /^\/[a-z0-9-]{1,50}\/(?:issue|project|document)\/[A-Za-z0-9-]{1,120}(?:\/[A-Za-z0-9-]{0,120})?$/.test(u.pathname) &&
      u.search === "",
    idPrefix: "linear:",
    defaultDetail: "受信トレイ",
  },
  notion: {
    label: "Notion",
    readHint: "受信トレイ(自分宛てのメンション・コメント・ページの更新など)",
    startUrl: "https://www.notion.so/",
    // 通知のリンクはアプリの画面のものだけ(www.notion.so は公開ページも指せる)
    ownHost: (h) => h === "app.notion.com",
    isLoggedIn: (u) => u.host === "app.notion.com",
    waitUrl: /^https:\/\/app\.notion\.com\//,
    // region: 開いたパネル(role="region")の名前。通知のリンクはこの中からだけ集める(サイドバーのページのリンクを混ぜない)
    panel: { label: new RegExp(`^${NOTION_INBOX}$`), within: "nav .notion-sidebar", region: new RegExp(`^${NOTION_INBOX}$`) },
    focusLine: new RegExp(`^\\s*-?\\s*region "${NOTION_INBOX}"`, "m"),
    // ページのリンク(app.notion.com/<ワークスペース>/<ページ> または /p/<ページ>)。末尾のページ ID(32桁の16進数)を必須にし、
    // /logout・/settings のようなアプリの機能の画面は通さない
    briefLink: (u) =>
      /^\/(?:[A-Za-z0-9-]{1,60}\/)?(?:p\/)?(?:[A-Za-z0-9-]{0,200}-)?[a-f0-9]{32}$/.test(u.pathname) &&
      onlyQuery(u, { pvs: /^\d{1,3}$/, p: /^[a-f0-9]{32}$/ }),
    idPrefix: "notion:",
    defaultDetail: "受信トレイ",
  },
};

/** 読む順(通知元の並び順) */
export const SITES: readonly Site[] = NOTICE_SOURCES;
export const isSite = (s: unknown): s is Site => typeof s === "string" && Object.hasOwn(SITE, s);

/** 「slack,linear」のような指定から、取得するサイトを表の順で返す。知らない名前は除く */
export function parseSiteList(spec: string): Site[] {
  const names = spec.split(",").map((s) => s.trim().toLowerCase());
  return SITES.filter((s) => names.includes(s));
}

/** 通知のリンクとして認めるか。そのサイトの https の URL だけ(ページ中の他サイトへのリンクは通知に載せない) */
export function isAllowedUrl(site: Site, url: string): boolean {
  const u = safeUrl(url);
  return !!u && u.protocol === "https:" && !u.username && !u.password && SITE[site].ownHost(u.host);
}

/** 下調べで開いてよいタスクのリンクか: そのサイトの https の URL で、表で決めた読むための画面の形のもの */
export function isBriefUrl(site: Site, url: string): boolean {
  const u = safeUrl(url);
  return !!u && !u.hash && isAllowedUrl(site, url) && SITE[site].briefLink(u);
}

/** ログイン画面(またはサイトの外)に飛ばされたか */
export function isLoginPage(site: Site, url: string): boolean {
  const u = safeUrl(url);
  return !u || !SITE[site].isLoggedIn(u);
}

/** 着いた画面から次に開く通知の画面の URL */
export function nextUrl(site: Site, url: string): string | null {
  const u = safeUrl(url);
  return u && SITE[site].next ? SITE[site].next(u) : null;
}

/** 待ち切れずに読み込みの途中か */
export function isPending(site: Site, url: string): boolean {
  const u = safeUrl(url);
  return !!u && !!SITE[site].pending?.(u);
}
