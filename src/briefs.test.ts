import { describe, expect, it, vi } from "vitest";
import { BRIEF_LIMIT, type BriefOutcome, briefLinks, runBriefs, STOP_TEXT } from "./briefs";
import { parseTasks, planAiNote, type TaskKey } from "./tasks";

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

const deps = (d: ReturnType<typeof docHolder>, brief: (url: string, model?: string) => Promise<BriefOutcome>) => ({
  tasks: d.tasks,
  write: d.write,
  brief,
  model: () => "anthropic/claude-haiku-5-5",
});

describe("下調べに使うリンク", () => {
  it("Slack・Linear・Notion・カレンダーの https のリンクを書かれた順に選び、ほかは選ばない", () => {
    const [a, b, c] = parseTasks(
      `- [ ] a https://example.com/x https://www.notion.so/x ${SLACK} http://linear.app/demo/issue/A-1\n- [ ] b https://calendar.google.com/calendar/event?eid=x\n- [ ] c https://example.com/\n`,
    );
    expect(briefLinks(a)).toEqual(["https://www.notion.so/x", SLACK]);
    expect(briefLinks(b)).toEqual(["https://calendar.google.com/calendar/event?eid=x"]);
    expect(briefLinks(c)).toEqual([]);
  });
});

describe("下調べを1件ずつ進める", () => {
  it("AI の要点を AI: 行として書き、モデルとリンクを API に渡す", async () => {
    const d = docHolder(`- [ ] 返事 @ai ${SLACK}\n`);
    const brief = vi.fn(async () => ({ status: "noted", lines: ["要点"] }) as BriefOutcome);
    const s = await runBriefs(deps(d, brief));
    expect(brief).toHaveBeenCalledWith(SLACK, "anthropic/claude-haiku-5-5", undefined);
    expect(d.get()).toBe(`- [ ] 返事 @ai ${SLACK}\n  AI: 要点\n`);
    expect(s).toMatchObject({ noted: 1, stopped: 0, skipped: 0, failure: null });
  });

  it("依頼: 行があれば依頼として API に渡し、長すぎれば送らずに止まる", async () => {
    const d = docHolder(`- [ ] 返事 @ai\n  ${SLACK}\n  依頼: 返信の下書きを作って\n`);
    const brief = vi.fn(async () => ({ status: "noted", lines: ["下書き"] }) as BriefOutcome);
    await runBriefs(deps(d, brief));
    expect(brief).toHaveBeenCalledWith(SLACK, "anthropic/claude-haiku-5-5", "返信の下書きを作って");

    const long = docHolder(`- [ ] 返事 @ai\n  ${SLACK}\n  依頼: ${"あ".repeat(301)}\n`);
    const brief2 = vi.fn();
    const s = await runBriefs(deps(long, brief2));
    expect(brief2).not.toHaveBeenCalled();
    expect(long.get()).toContain("AI: 止めました — 依頼が長すぎます");
    expect(s.stopped).toBe(1);
  });

  it("読めるリンクがなければ、何も送らずに理由を書いて止まる", async () => {
    const d = docHolder("- [ ] 調べる @ai https://example.com/\n");
    const brief = vi.fn();
    const s = await runBriefs(deps(d, brief));
    expect(brief).not.toHaveBeenCalled();
    expect(d.get()).toContain(`AI: 止めました — ${STOP_TEXT.unsupported_link}`);
    expect(s.stopped).toBe(1);
  });

  it("サーバーが使えないリンクと返したら、次のリンクを試す", async () => {
    const LINEAR = "https://linear.app/demo/issue/ABC-1";
    const d = docHolder(`- [ ] 仕様確認 @ai https://www.notion.so/foo-123 ${LINEAR}\n`);
    const brief = vi.fn(async (url: string) =>
      (url === LINEAR ? { status: "noted", lines: ["要点"] } : { status: "stopped", reason: "unsupported_link" }) as BriefOutcome);
    const s = await runBriefs(deps(d, brief));
    expect(brief.mock.calls.map((c) => c[0])).toEqual(["https://www.notion.so/foo-123", LINEAR]);
    expect(d.get()).toContain("AI: 要点");
    expect(s.noted).toBe(1);
  });

  it("同じ案件に同じ件名のタスクが複数あれば、読ませずに見送る", async () => {
    // リンクは本文の行に置く(タスク行に書くと件名に含まれ、件名が別になる)
    const d = docHolder(`- [ ] 返事 @ai\n  ${SLACK}\n- [ ] 返事 @ai\n  ${SLACK}/x\n- [ ] 別 @ai\n  ${SLACK}/y\n`);
    const brief = vi.fn(async () => ({ status: "noted", lines: ["要点"] }) as BriefOutcome);
    const s = await runBriefs(deps(d, brief));
    expect(brief).toHaveBeenCalledTimes(1);
    expect(s).toMatchObject({ noted: 1, ambiguous: 2 });
  });

  it("サーバーが止まった理由を返したら、それをノートに書く", async () => {
    const d = docHolder(`- [ ] 返事 @ai ${SLACK}\n`);
    await runBriefs(deps(d, async () => ({ status: "stopped", reason: "login_required" })));
    expect(d.get()).toContain(`AI: 止めました — ${STOP_TEXT.login_required}`);
  });

  it("失敗したら何も書かずに残りを止め、原因を返す(もう一度押せばやり直せる)", async () => {
    const d = docHolder(`- [ ] a @ai ${SLACK}\n- [ ] b @ai ${SLACK}/x\n`);
    const error = new Error("AI を使えない");
    const brief = vi.fn(async () => {
      throw error;
    });
    const s = await runBriefs(deps(d, brief));
    expect(brief).toHaveBeenCalledTimes(1);
    expect(d.get()).not.toContain("AI:");
    expect(s.failure?.error).toBe(error);
  });

  it("待っている間にタスクが書き換わったら書かない", async () => {
    const d = docHolder(`- [ ] 返事 @ai ${SLACK}\n`);
    const s = await runBriefs({
      ...deps(d, async () => ({ status: "noted", lines: ["要点"] })),
      write: () => false,
    });
    expect(s.skipped).toBe(1);
  });

  it(`1回に ${BRIEF_LIMIT} 件まで。残りは件数を伝える`, async () => {
    const doc = Array.from({ length: BRIEF_LIMIT + 2 }, (_, i) => `- [ ] t${i} @ai ${SLACK}/${i}`).join("\n") + "\n";
    const d = docHolder(doc);
    const brief = vi.fn(async () => ({ status: "noted", lines: ["要点"] }) as BriefOutcome);
    const s = await runBriefs(deps(d, brief));
    expect(brief).toHaveBeenCalledTimes(BRIEF_LIMIT);
    expect(s.deferred).toBe(2);
  });

  it("待っているタスクがなければ、何も送らない", async () => {
    const brief = vi.fn();
    const s = await runBriefs(deps(docHolder("- [ ] a\n"), brief));
    expect(brief).not.toHaveBeenCalled();
    expect(s).toMatchObject({ noted: 0, stopped: 0, skipped: 0, ambiguous: 0, deferred: 0, failure: null });
  });
});

