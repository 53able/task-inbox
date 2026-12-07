import { describe, expect, it } from "vitest";
import type { Notice } from "../notifications/notice";
import { createDemoNotificationSource } from "./demo-notification-source";

const f9 = () => Object.assign(new Event("keydown", { cancelable: true }), { key: "F9" });

describe("デモ通知元", () => {
  it("F9 1回で、すべての購読者に同じ1件を配る", () => {
    const target = new EventTarget();
    const src = createDemoNotificationSource({ now: () => 5, keyTrigger: true, target });
    const a: Array<Notice> = [];
    const b: Array<Notice> = [];
    src.subscribe((n) => a.push(n));
    src.subscribe((n) => b.push(n));
    target.dispatchEvent(f9());
    expect(a.map((n) => n.id)).toEqual(["in1"]);
    expect(b.map((n) => n.id)).toEqual(["in1"]);
    expect(a[0].receivedAt).toBe(5);
  });

  it("rewind で F9 の通知を最初からやり直す。購読をやめたら届かない", () => {
    const target = new EventTarget();
    const src = createDemoNotificationSource({ now: () => 0, keyTrigger: true, target });
    const got: Array<string> = [];
    const off = src.subscribe((n) => got.push(n.id));
    target.dispatchEvent(f9());
    src.rewind();
    target.dispatchEvent(f9());
    off();
    target.dispatchEvent(f9());
    expect(got).toEqual(["in1", "in1"]);
  });

  it("keyTrigger がなければ F9 で届かない。既にある通知は非同期で返す", async () => {
    const target = new EventTarget();
    const src = createDemoNotificationSource({ now: () => 0, keyTrigger: false, target });
    const got: Array<string> = [];
    src.subscribe((n) => got.push(n.id));
    target.dispatchEvent(f9());
    expect(got).toEqual([]);
    expect((await src.load()).length).toBe(5);
  });
});
