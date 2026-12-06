import { describe, expect, it } from "vitest";
import { createSafeStorage } from "./storage";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } as unknown as Storage;
};
const denied = () => {
  throw new Error("denied");
};

describe("失敗しても動く保存先", () => {
  it("読み書きはそのまま渡す", () => {
    const backing = memory();
    const t = createSafeStorage(() => backing);
    expect(t.getItem("k")).toBeNull();
    t.setItem("k", "v");
    expect(t.getItem("k")).toBe("v");
  });

  it("保存先がない・取り出せないときは、読むと null、書いても何もしない", () => {
    for (const s of [createSafeStorage(() => null), createSafeStorage(denied)]) {
      expect(s.getItem("k")).toBeNull();
      expect(() => s.setItem("k", "v")).not.toThrow();
    }
  });

  it("読み書きが例外を投げても握りつぶす", () => {
    const s = createSafeStorage(() => ({ getItem: denied, setItem: denied }) as unknown as Storage);
    expect(s.getItem("k")).toBeNull();
    expect(() => s.setItem("k", "v")).not.toThrow();
  });
});
