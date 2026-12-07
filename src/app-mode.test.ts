import { describe, expect, it } from "vitest";
import { LEGACY_KEYS, adoptLegacyDoc, appMode, prepareInitialDoc } from "./app-mode";
import { sampleDoc } from "./sample";

describe("起動の種類", () => {
  it("通常起動はデモではなく、以前の版の保存(v1)は引き継がない", () => {
    expect(appMode("development")).toEqual({ demo: false, docKey: "task-notify-mock:v2:doc", convertedKey: "task-notify-mock:v2:converted" });
    expect(appMode("production").demo).toBe(false);
  });

  it("demo モードはデモで、保存キーを通常と分ける", () => {
    const d = appMode("demo");
    const n = appMode("development");
    expect(d.demo).toBe(true);
    expect(d.docKey).not.toBe(n.docKey);
    expect(d.convertedKey).not.toBe(n.convertedKey);
  });

  it("v1 の保存は、手を付けていないサンプルなら引き継がず、利用者のタスクなら引き継ぐ", () => {
    const sample = sampleDoc();
    // 以前に保存したサンプル(日付だけが違う)
    const oldSample = sample.replaceAll(/@\d{4}-\d{2}-\d{2}/g, "@2020-01-01");
    expect(adoptLegacyDoc(oldSample, sample)).toBeNull();
    expect(adoptLegacyDoc(`${sample}\n`, sample)).toBeNull();
    expect(adoptLegacyDoc(null, sample)).toBeNull();
    expect(adoptLegacyDoc("  \n", sample)).toBeNull();
    expect(adoptLegacyDoc("## 受信箱\n- [ ] 自分のタスク", sample)).toBe("## 受信箱\n- [ ] 自分のタスク");
    // サンプルを編集したものは利用者のデータとして引き継ぐ
    const edited = `${oldSample}\n- [ ] 追加したタスク`;
    expect(adoptLegacyDoc(edited, sample)).toBe(edited);
  });
});

/** Map を使う偽の保存先。failWrites なら書き込みを捨てる(createSafeStorage で握りつぶした後と同じふるまい) */
function fakeStorage(init: Record<string, string> = {}, failWrites = false) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (!failWrites) m.set(k, v);
    },
    m,
  };
}

describe("起動時のタスク文書", () => {
  const sample = () => "SAMPLE";
  const demo = appMode("demo");
  const normal = appMode("development");
  const none = new URLSearchParams("");
  const reset = new URLSearchParams("reset");

  it("デモ起動の ?reset は、サンプルと空のタスク化済みを保存してサンプルから始める", () => {
    const s = fakeStorage({ [demo.docKey]: "edited", [demo.convertedKey]: '["a"]' });
    expect(prepareInitialDoc(s, demo, reset, sample)).toEqual({ doc: "SAMPLE", resetConsumed: true });
    expect(s.m.get(demo.docKey)).toBe("SAMPLE");
    expect(s.m.get(demo.convertedKey)).toBe("[]");
  });

  it("デモ起動の ?reset は、保存に失敗しても(古い文書が残っていても)サンプルから始める", () => {
    expect(prepareInitialDoc(fakeStorage({}, true), demo, reset, sample)).toEqual({ doc: "SAMPLE", resetConsumed: true });
    const stale = fakeStorage({ [demo.docKey]: "old" }, true);
    expect(prepareInitialDoc(stale, demo, reset, sample)).toEqual({ doc: "SAMPLE", resetConsumed: true });
  });

  it("通常起動の ?reset は無視してデータを消さない", () => {
    const s = fakeStorage({ [normal.docKey]: "mine", [normal.convertedKey]: '["a"]' });
    expect(prepareInitialDoc(s, normal, reset, sample)).toEqual({ doc: "mine", resetConsumed: false });
    expect(s.m.get(normal.convertedKey)).toBe('["a"]');
  });

  it("保存がなければ、デモはサンプル・通常は空。保存があればどちらもそれを使う", () => {
    expect(prepareInitialDoc(fakeStorage(), demo, none, sample).doc).toBe("SAMPLE");
    expect(prepareInitialDoc(fakeStorage(), normal, none, sample).doc).toBe("");
    expect(prepareInitialDoc(fakeStorage({ [normal.docKey]: "mine" }), normal, none, sample).doc).toBe("mine");
    expect(prepareInitialDoc(fakeStorage({ [demo.docKey]: "" }), demo, none, sample).doc).toBe("");
  });

  it("通常起動で v2 がなければ v1 の利用者のタスクを引き継ぎ、タスク化済みも引き継ぐ(v1 は残す)", () => {
    const s = fakeStorage({ [LEGACY_KEYS.doc]: "old", [LEGACY_KEYS.converted]: '["x"]' });
    expect(prepareInitialDoc(s, normal, none, sample)).toEqual({ doc: "old", resetConsumed: false });
    expect(s.m.get(normal.docKey)).toBe("old");
    expect(s.m.get(normal.convertedKey)).toBe('["x"]');
    expect(s.m.get(LEGACY_KEYS.doc)).toBe("old");
  });

  it("v1 のタスク化済みがなければ空で引き継ぐ", () => {
    const s = fakeStorage({ [LEGACY_KEYS.doc]: "old" });
    prepareInitialDoc(s, normal, none, sample);
    expect(s.m.get(normal.convertedKey)).toBe("[]");
  });

  it("引き継ぎの保存に失敗しても、引き継いだ文書を返す", () => {
    const s = fakeStorage({ [LEGACY_KEYS.doc]: "old" }, true);
    expect(prepareInitialDoc(s, normal, none, sample).doc).toBe("old");
    expect(s.m.has(normal.docKey)).toBe(false);
  });

  it("v2 があれば v1 は読まない。手を付けていないサンプルの v1 は引き継がない。デモ起動は v1 を読まない", () => {
    expect(prepareInitialDoc(fakeStorage({ [normal.docKey]: "", [LEGACY_KEYS.doc]: "old" }), normal, none, sample).doc).toBe("");
    const s = fakeStorage({ [LEGACY_KEYS.doc]: "SAMPLE" });
    expect(prepareInitialDoc(s, normal, none, sample).doc).toBe("");
    expect(s.m.has(normal.docKey)).toBe(false);
    expect(prepareInitialDoc(fakeStorage({ [LEGACY_KEYS.doc]: "old" }), demo, none, sample).doc).toBe("SAMPLE");
  });
});
