// 通知一覧ペインの描画。NotificationInbox の状態を表示に整形し、操作をコールバックで返す。

import type { NoticeItem } from "../notifications/inbox";
import { type Notice, type NoticeSuggestion, SOURCE_LABEL, relativeTimeLabel } from "../notifications/notice";
import { h } from "./dom";

const PRIORITY_LABEL = { high: "高", mid: "中", low: "低" } as const;

/** AI の提案の表示。提案は参考なので、通知を隠したり並べ替えたりしない */
export function suggestionLabel(s: NoticeSuggestion): string {
  if (s.action === "info") return "AI: お知らせ";
  return s.priority ? `AI: 要対応・優先度 ${PRIORITY_LABEL[s.priority]}` : "AI: 要対応";
}

export interface NoticesPane {
  render(items: NoticeItem[], unread: number): void;
}

export function createNoticesPane(
  list: HTMLElement,
  badge: HTMLElement,
  opts: { onConvert: (notice: Notice) => void; now: () => number },
): NoticesPane {
  // 描画済みの通知。初めて描く「届いた通知」だけに到着アニメーションを付ける
  const shown = new Set<string>();
  let firstRender = true;

  return {
    render(items, unread) {
      const now = opts.now();
      list.replaceChildren(
        ...items.map(({ notice: n, converted, unread: isUnread, arrived }) => {
          const btn = h("button", { className: "btn-small", type: "button", disabled: converted }, converted ? "タスク化済み" : "タスク化");
          btn.addEventListener("click", () => opts.onConvert(n));
          const open = h("a", { href: n.url, target: "_blank", rel: "noopener noreferrer", className: "notice-open" }, "開く");
          const isNew = arrived && !firstRender && !shown.has(n.id);
          const cls = `notice notice-${n.source}` + (converted ? " is-done" : "") + (isUnread ? " is-unread" : "") + (isNew ? " is-new" : "");
          const meta = h("div", { className: "notice-meta" }, h("span", { className: "notice-src" }, SOURCE_LABEL[n.source]));
          if (isUnread) meta.append(h("span", { className: "notice-newtag" }, "新着"));
          meta.append(h("span", { className: "notice-time" }, relativeTimeLabel(n.receivedAt, now)));
          if (n.suggestion) {
            const cls = `notice-suggest is-${n.suggestion.action}` + (n.suggestion.priority ? ` is-${n.suggestion.priority}` : "");
            meta.append(h("span", { className: cls, title: "AI の提案(参考)。タスクにするかは自分で決めます" }, suggestionLabel(n.suggestion)));
          }
          return h(
            "li",
            { className: cls },
            meta,
            h("div", { className: "notice-title" }, n.title),
            h("div", { className: "notice-detail" }, n.detail),
            h("div", { className: "notice-actions" }, btn, open),
          );
        }),
      );
      const arrivedNow = items.some((i) => i.arrived && !shown.has(i.notice.id));
      // 一覧から消えた通知は忘れる(「初期データに戻す」の後にもう一度届いたら、また到着として見せる)
      shown.clear();
      for (const i of items) shown.add(i.notice.id);
      firstRender = false;
      badge.textContent = unread ? `新着 ${unread}` : "";
      badge.hidden = unread === 0;
      if (arrivedNow) list.parentElement?.scrollTo({ top: 0, behavior: "smooth" });
    },
  };
}
