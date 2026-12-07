import { describe, expect, it } from "vitest";
import type { Notice } from "../notifications/notice";
import type { NotificationSource } from "../notifications/ports";
import { combineNotificationSources } from "./combined-notification-source";

const n = (id: string, t: number): Notice => ({ id, source: "slack", title: id, detail: "", url: "https://x/", receivedAt: t });
const fixed = (load: () => Promise<Array<Notice>>, emit?: (cb: (n: Notice) => void) => void): NotificationSource => ({
  load,
  subscribe: (cb) => (emit?.(cb), () => {}),
});

describe("通知元の統合", () => {
  it("すべての通知元の通知を新しい順にまとめる", async () => {
    const s = combineNotificationSources([fixed(async () => [n("a", 1), n("c", 3)]), fixed(async () => [n("b", 2)])]);
    expect((await s.load()).map((x) => x.id)).toEqual(["c", "b", "a"]);
  });

  it("一部が失敗しても残りを返し、失敗を知らせる", async () => {
    const errors: Array<unknown> = [];
    const s = combineNotificationSources([fixed(async () => [n("a", 1)]), fixed(async () => Promise.reject(new Error("x")))], {
      onError: (e) => errors.push(e),
    });
    expect((await s.load()).map((x) => x.id)).toEqual(["a"]);
    expect(errors).toHaveLength(1);
  });

  it("すべて失敗したら投げる", async () => {
    const s = combineNotificationSources([fixed(async () => Promise.reject(new Error("x")))]);
    await expect(s.load()).rejects.toThrow("x");
  });

  it("どの通知元から届いた通知も1つの購読者に渡す", () => {
    const got: Array<string> = [];
    combineNotificationSources([fixed(async () => [], (cb) => cb(n("a", 1))), fixed(async () => [], (cb) => cb(n("b", 2)))]).subscribe((x) =>
      got.push(x.id),
    );
    expect(got).toEqual(["a", "b"]);
  });
});
