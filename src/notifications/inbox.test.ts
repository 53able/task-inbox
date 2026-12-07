import { describe, expect, it, vi } from "vitest";
import { convertNoticeToTask } from "./convert";
import { NotificationInbox } from "./inbox";
import type { Notice } from "./notice";
import type { TaskDocument } from "./ports";

const inboxWith = (notices: Array<Notice>, converted: Array<string> = []) => {
  const inbox = new NotificationInbox(converted);
  inbox.load(notices);
  return inbox;
};
const n = (id: string): Notice => ({ id, source: "slack", title: `t${id}`, detail: "d", url: `https://x.slack.com/${id}`, receivedAt: 0 });

describe("NotificationInbox", () => {
  it("届いた通知を先頭に足し、新着として数える", () => {
    const inbox = inboxWith([n("a"), n("b")]);
    inbox.receive(n("c"));
    expect(inbox.items().map((i) => i.notice.id)).toEqual(["c", "a", "b"]);
    expect(inbox.items()[0]).toMatchObject({ arrived: true, unread: true });
    expect(inbox.items()[1]).toMatchObject({ arrived: false, unread: false });
    expect(inbox.unreadCount()).toBe(1);
  });

  it("同じ通知が二重に届いても1件として扱う", () => {
    const inbox = inboxWith([n("a")]);
    inbox.receive(n("c"));
    inbox.receive(n("c"));
    inbox.receive(n("a"));
    expect(inbox.items()).toHaveLength(2);
  });

  it("タスク化すると新着から外れる。保存済みのタスク化状態を引き継げる", () => {
    const inbox = inboxWith([n("a")], ["a"]);
    expect(inbox.isConverted("a")).toBe(true);
    inbox.receive(n("c"));
    inbox.markConverted("c");
    expect(inbox.unreadCount()).toBe(0);
    expect(inbox.convertedIds().sort()).toEqual(["a", "c"]);
  });

  it("変化があったときだけ購読者に知らせる", () => {
    const inbox = inboxWith([n("a")]);
    const spy = vi.fn();
    const off = inbox.subscribe(spy);
    inbox.receive(n("c"));
    inbox.receive(n("c")); // 重複: 変化なし
    inbox.markConverted("c");
    inbox.markConverted("c"); // 変化なし
    expect(spy).toHaveBeenCalledTimes(2);
    off();
    inbox.receive(n("d"));
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("reset で一覧・到着・タスク化の状態をすべて消す", () => {
    const inbox = inboxWith([n("a")], ["a"]);
    inbox.receive(n("c"));
    inbox.reset();
    expect(inbox.items()).toEqual([]);
    expect(inbox.convertedIds()).toEqual([]);
    inbox.receive(n("c"));
    expect(inbox.unreadCount()).toBe(1);
  });

  it("load は新着扱いにしない。取り込みより先に届いた通知は先頭に残し、重複は除く", () => {
    const inbox = new NotificationInbox();
    inbox.receive(n("c"));
    inbox.load([n("c"), n("a"), n("b")]);
    expect(inbox.items().map((i) => i.notice.id)).toEqual(["c", "a", "b"]);
    expect(inbox.items().map((i) => i.arrived)).toEqual([true, false, false]);
    expect(inbox.unreadCount()).toBe(1);
  });

  it("load をやり直すと既にある通知を入れ替える", () => {
    const inbox = inboxWith([n("a"), n("b")]);
    inbox.load([n("x")]);
    expect(inbox.items().map((i) => i.notice.id)).toEqual(["x"]);
  });
});

describe("convertNoticeToTask", () => {
  function fakeDoc(): TaskDocument & { inserted: Array<[string, string]>; revealed: Array<number> } {
    const inserted: Array<[string, string]> = [];
    const revealed: Array<number> = [];
    return {
      inserted,
      revealed,
      insertUnderProject: (project, block) => (inserted.push([project, block]), 7),
      reveal: (line) => void revealed.push(line),
    };
  }

  it("受信箱にタスクを入れ、タスク化済みにして、その行を見せる", () => {
    const inbox = inboxWith([n("a")]);
    const doc = fakeDoc();
    expect(convertNoticeToTask(n("a"), inbox, doc)).toBe(7);
    expect(doc.inserted).toEqual([["受信箱", "- [ ] ta: d !mid\n  Slackの通知から作成\n  https://x.slack.com/a"]]);
    expect(doc.revealed).toEqual([7]);
    expect(inbox.isConverted("a")).toBe(true);
  });

  it("タスク化済みの通知は二重に入れない", () => {
    const inbox = inboxWith([n("a")], ["a"]);
    const doc = fakeDoc();
    expect(convertNoticeToTask(n("a"), inbox, doc)).toBeNull();
    expect(doc.inserted).toEqual([]);
  });

  it("文書への挿入が失敗したらタスク化済みにしない", () => {
    const inbox = inboxWith([n("a")]);
    const doc = fakeDoc();
    doc.insertUnderProject = () => {
      throw new Error("editor gone");
    };
    expect(() => convertNoticeToTask(n("a"), inbox, doc)).toThrow("editor gone");
    expect(inbox.isConverted("a")).toBe(false);
  });
});
