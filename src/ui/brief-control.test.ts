// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { LocalApiError } from "../adapters/local-api";
import type { BriefResponse } from "../browser-fetch-contract";
import type { BriefSummary } from "../briefs";
import { parseTasks, planAiNote, type TaskKey } from "../tasks";
import { createBriefControl, summarizeBriefs } from "./brief-control";

const SLACK = "https://app.slack.com/client/T0123ABCD/C0123ABCD";

/** 文書を持ち、planAiNote で書き足す(エディタの代わり) */
function docHolder(initial: string) {
  let doc = initial;
  return {
    get: () => doc,
    tasks: () => parseTasks(doc),
    write: (key: TaskKey, lines: readonly string[]) => {
      const plan = planAiNote(doc, key, lines);
      if (!plan) return false;
      doc = doc.slice(0, plan.from) + plan.insert + doc.slice(plan.from);
      return true;
    },
  };
}

const deps = (d: ReturnType<typeof docHolder>, brief: (url: string, model?: string) => Promise<BriefResponse>) => ({
  tasks: d.tasks,
  write: d.write,
  brief,
  model: () => "anthropic/claude-haiku-5-5",
  blocked: () => undefined,
});

const summary = (s: Partial<BriefSummary>): BriefSummary => ({ noted: 0, stopped: 0, skipped: 0, ambiguous: 0, failure: null, deferred: 0, ...s });

describe("結果の文言", () => {
  it("見送り・残りの件数を伝える", () => {
    expect(summarizeBriefs(summary({ noted: 1, ambiguous: 2 }))).toContain("同じ件名");
    expect(summarizeBriefs(summary({ deferred: 2 }))).toContain("残り2件");
  });

  it("失敗はサーバーのエラー名から案内にする。知らないエラーは一般の文言", () => {
    expect(summarizeBriefs(summary({ failure: { error: new LocalApiError("model_unavailable") } }))).toContain("/login");
    expect(summarizeBriefs(summary({ noted: 1, failure: { error: new Error("x") } }))).toBe("1件に下調べを書きました。下調べに失敗しました。");
  });

  it("待っているタスクがなければ、@ai の付け方を案内する", () => {
    expect(summarizeBriefs(summary({}))).toContain("@ai");
  });
});

describe("ボタン", () => {
  it("使えないモデルを選んでいれば、理由を出して送らない", async () => {
    const button = document.createElement("button");
    const status = document.createElement("p");
    const brief = vi.fn();
    const d = docHolder(`- [ ] a @ai ${SLACK}\n`);
    createBriefControl({ button, status }, { ...deps(d, brief), blocked: () => "選んだモデルは使えません" });
    button.click();
    await Promise.resolve();
    expect(status.textContent).toBe("選んだモデルは使えません");
    expect(brief).not.toHaveBeenCalled();
  });

  it("実行中は押せず、終わったら結果を出す", async () => {
    const button = document.createElement("button");
    const status = document.createElement("p");
    let resolve!: (r: BriefResponse) => void;
    const d = docHolder(`- [ ] a @ai ${SLACK}\n`);
    createBriefControl({ button, status }, deps(d, () => new Promise((r) => (resolve = r))));
    button.click();
    await Promise.resolve();
    expect(button.disabled).toBe(true);
    resolve({ status: "noted", lines: ["要点"], runId: "r" });
    await vi.waitFor(() => expect(button.disabled).toBe(false));
    expect(status.textContent).toContain("1件に下調べを書きました");
  });
});
