// 「通知を取得」1回分: サイトごとに別々のエージェント・別々の作業スペースで同時に読み、結果を1つにまとめる。
// 1サイトの失敗(時間切れ・ブラウザの失敗など)は、そのサイトを「読めなかった」にするだけで、他のサイトの結果は返す。

import type { FetchResult } from "./errors.ts";
import type { Site } from "./sites.ts";

/** 1サイト分を読む(そのサイトだけを渡したエージェントの実行) */
export type RunSite = (site: Site) => Promise<FetchResult>;

export interface FetchAllOptions {
  /** 失敗したサイトを知らせる(サーバーのログ用) */
  onSiteError?: (site: Site, err: unknown) => void;
}

/**
 * サイトを同時に読み、通知を合わせる。
 * - 通知はサイトの順に並べ、同じ id は1件にする
 * - 失敗したサイトは not_read。すべてのサイトが失敗したときだけ、最初のサイトの失敗を投げる
 */
export async function fetchAllSites(sites: ReadonlyArray<Site>, runSite: RunSite, opts: FetchAllOptions = {}): Promise<FetchResult> {
  const settled = await Promise.allSettled(sites.map((s) => runSite(s)));
  if (settled.every((r) => r.status === "rejected")) throw (settled[0] as PromiseRejectedResult).reason;
  const result: FetchResult = { notices: [], sites: {} };
  const seen = new Set<string>();
  settled.forEach((r, i) => {
    const site = sites[i];
    if (r.status === "rejected") {
      opts.onSiteError?.(site, r.reason);
      result.sites[site] = "not_read";
      return;
    }
    result.sites[site] = r.value.sites[site] ?? "not_read";
    for (const n of r.value.notices) {
      // そのサイトのエージェントが報告した、そのサイトの通知だけを受け付ける
      if (n.source !== site || seen.has(n.id)) continue;
      seen.add(n.id);
      result.notices.push(n);
    }
  });
  return result;
}
