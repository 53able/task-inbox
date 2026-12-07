// 通知元: ローカルサーバーが ego lite のブラウザを AI に読ませて取った Slack・Google カレンダー・Linear・Notion の通知。
// 自動では取りに行かず、fetchNow()(「通知を取得」ボタン)のときだけ取得する。

import type { FetchDiagnostic, FetchResponse, FetchResult, ModelListResponse } from "../browser-fetch-contract";
import { isNoticeSource } from "../notifications/notice";
import type { Notice, NoticeSource } from "../notifications/notice";
import type { NotificationSource } from "../notifications/ports";
import { createLocalApiCaller } from "./local-api";
import type { Fetch } from "./local-api";

export type BrowserFetchResult = FetchResult & Partial<Pick<FetchResponse, "runId">> & {
  /** 取得中に一覧を初期データに戻したため、結果を捨てた */
  discarded?: boolean;
  /** このタブの一覧に今回初めて入った件数 */
  addedCounts?: Partial<Record<NoticeSource, number>>;
};

export interface BrowserNoticesApi {
  /** sites のサイトだけを読む(1つ以上)。model(「provider/id」)を省くとサーバーの既定のモデルを使う */
  fetch(sites: ReadonlyArray<NoticeSource>, model?: string): Promise<BrowserFetchResult>;
}

export function createBrowserNoticesApi(fetchImpl?: Fetch) {
  const call = createLocalApiCaller("/api/browser", fetchImpl);
  // 本文は使わない(サーバーは本文付きの要求を断る)ので、選んだサイトはクエリで渡す
  return {
    fetch: (sites: ReadonlyArray<NoticeSource>, model?: string) =>
      call<FetchResponse>("POST", `/fetch?sites=${encodeURIComponent(sites.join(","))}${model ? `&model=${encodeURIComponent(model)}` : ""}`),
    models: () => call<ModelListResponse>("GET", "/models"),
    diagnose: (runId: string) => call<FetchDiagnostic>("GET", `/diagnostics?runId=${encodeURIComponent(runId)}`),
  };
}

const isNotice = (n: unknown): n is Notice =>
  typeof n === "object" && n !== null &&
  "id" in n && typeof n.id === "string" &&
  "title" in n && typeof n.title === "string" &&
  "detail" in n && typeof n.detail === "string" &&
  "url" in n && typeof n.url === "string" && /^https:\/\//.test(n.url) &&
  "source" in n && isNoticeSource(n.source) &&
  "receivedAt" in n && typeof n.receivedAt === "number";

export interface BrowserNotificationSource extends NotificationSource {
  /** sites のサイトを1回取得し、届いた通知を購読者に渡す。結果(サイトごとの状態)も返す。model は使うモデル(省くとサーバーの既定) */
  fetchNow(sites: ReadonlyArray<NoticeSource>, model?: string): Promise<BrowserFetchResult>;
  /** 取得中の結果を捨てる(一覧を初期データに戻したとき、後から届いた分で戻した状態を崩さない) */
  discardPending(): void;
}

export function createBrowserNotificationSource(api: BrowserNoticesApi, isListed?: (id: string) => boolean): BrowserNotificationSource {
  const listeners = new Set<(n: Notice) => void>();
  let generation = 0;
  return {
    // 起動時には取りに行かない(ブラウザを勝手に動かさない)
    load: async () => [],
    subscribe(onNotice) {
      listeners.add(onNotice);
      return () => listeners.delete(onNotice);
    },
    async fetchNow(sites, model) {
      const started = generation;
      const result = await api.fetch(sites, model);
      const { runId, sites: status } = result;
      if (started !== generation) return { runId, notices: [], sites: status, discarded: true };
      const notices = Array.isArray(result.notices) ? result.notices.filter(isNotice) : [];
      const addedCounts: BrowserFetchResult["addedCounts"] = {};
      // 一覧は先頭に足していくので、報告の先頭が一番上に来るよう後ろから渡す
      for (const n of [...notices].reverse()) {
        const wasListed = isListed?.(n.id);
        for (const l of listeners) l(n);
        if (!wasListed && isListed?.(n.id)) addedCounts[n.source] = (addedCounts[n.source] ?? 0) + 1;
      }
      return { runId, notices, sites: status, addedCounts: isListed ? addedCounts : undefined };
    },
    discardPending() {
      generation++;
    },
  };
}
