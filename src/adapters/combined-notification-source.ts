// 複数の通知元を1つにまとめる。どれかが失敗しても、取れた通知元の分は表示する。

import type { Notice } from "../notifications/notice";
import type { NotificationSource } from "../notifications/ports";

export function combineNotificationSources(
  sources: Array<NotificationSource>,
  opts: { onError?: (err: unknown) => void } = {},
): NotificationSource {
  return {
    async load() {
      const results = await Promise.allSettled(sources.map((s) => s.load()));
      const ok = results.filter((r): r is PromiseFulfilledResult<Array<Notice>> => r.status === "fulfilled");
      for (const r of results) if (r.status === "rejected") opts.onError?.(r.reason);
      const rejected = results.find((r) => r.status === "rejected");
      if (!ok.length && rejected) throw rejected.reason;
      return ok.flatMap((r) => r.value).sort((a, b) => b.receivedAt - a.receivedAt);
    },
    subscribe(onNotice) {
      const offs = sources.map((s) => s.subscribe(onNotice));
      return () => offs.forEach((off) => off());
    },
  };
}
