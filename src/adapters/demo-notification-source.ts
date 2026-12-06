// デモ用の通知元(`pnpm dev:demo` のときだけ使う)。既にある通知はダミーデータ、新しい通知は F9 で1件ずつ届く。
// 別の通知元を足すときは、同じ NotificationSource を実装したアダプターを main.ts でまとめる。

import type { Notice } from "../notifications/notice";
import type { NotificationSource } from "../notifications/ports";
import { INCOMING, sampleNotices } from "../sample";

export interface DemoNotificationSource extends NotificationSource {
  /** F9 で届く通知を最初からやり直す。デモ専用の操作なのでポートには含めない */
  rewind(): void;
}

export function createDemoNotificationSource(opts: {
  now: () => number;
  /** F9 で通知を届けるキー操作を有効にするか */
  keyTrigger: boolean;
  target?: Pick<Window, "addEventListener" | "removeEventListener">;
}): DemoNotificationSource {
  const target = opts.target ?? window;
  // キューと購読者は通知元に1つだけ持つ。購読者が複数でも F9 1回で同じ1件を配る
  let queue = [...INCOMING];
  const listeners = new Set<(n: Notice) => void>();
  const onKey = (e: Event) => {
    if ((e as KeyboardEvent).key !== "F9") return;
    e.preventDefault();
    const next = queue.shift();
    if (!next) return;
    const notice = { ...next, receivedAt: opts.now() };
    for (const l of listeners) l(notice);
  };

  return {
    load: async () => sampleNotices(opts.now()),
    subscribe(onNotice) {
      if (!opts.keyTrigger) return () => {};
      if (listeners.size === 0) target.addEventListener("keydown", onKey);
      listeners.add(onNotice);
      return () => {
        listeners.delete(onNotice);
        if (listeners.size === 0) target.removeEventListener("keydown", onKey);
      };
    },
    rewind() {
      queue = [...INCOMING];
    },
  };
}
