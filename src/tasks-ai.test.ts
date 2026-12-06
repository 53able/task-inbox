import { describe, expect, it } from "vitest";
import { cleanNoteLine, parseTasks, planAiNote, taskKey, tasksAwaitingAi } from "./tasks";

const THREAD = "https://app.slack.com/client/T0123ABCD/C0123ABCD";
const DOC = `## 案件
- [ ] レビュー依頼に返す @ai !high
  ${THREAD}
  人が書いたメモ
- [ ] 自分でやる
- [x] 終わった @ai
`;

describe("人と AI の作業台の記法", () => {
  it("@ai は担当の印で、件名には入れない", () => {
    const [t, mine, done] = parseTasks(DOC);
    expect(t.assignee).toBe("ai");
    expect(t.title).toBe("レビュー依頼に返す");
    expect(mine.assignee).toBeNull();
    expect(done.assignee).toBe("ai");
  });

  it("@aim や foo@ai は印にしない", () => {
    expect(parseTasks("- [ ] a @aim\n- [ ] b foo@ai\n").map((t) => t.assignee)).toEqual([null, null]);
  });

  it("AI: 行はノートで、要約やリンクに入れない", () => {
    const [t] = parseTasks(DOC.replace("  人が書いたメモ", "  人が書いたメモ\n  AI: 件の要点 https://example.com/x"));
    expect(t.aiNotes).toEqual(["件の要点 https://example.com/x"]);
    expect(t.summary).toEqual(["人が書いたメモ"]);
    expect(t.links.map((l) => l.url)).toEqual([THREAD]);
  });

  it("依頼: 行は AI への依頼で、要約に入れない。複数行はつなぐ", () => {
    const [t] = parseTasks(DOC.replace("  人が書いたメモ", "  人が書いたメモ\n  依頼: 返信の下書きを作って\n  依頼：丁寧に"));
    expect(t.aiRequest).toBe("返信の下書きを作って 丁寧に");
    expect(t.summary).toEqual(["人が書いたメモ"]);
    expect(parseTasks(DOC)[0].aiRequest).toBeNull();
  });

  it("依頼の行に書いたリンクもタスクのリンクにする", () => {
    const [t] = parseTasks("- [ ] 返事 @ai\n  依頼: https://linear.app/demo/issue/ABC-1 を読んで返信を下書き\n");
    expect(t.links.map((l) => l.url)).toEqual(["https://linear.app/demo/issue/ABC-1"]);
    expect(t.summary).toEqual([]);
  });

  it("下調べを待つのは、AI に振った未解決でノートのないタスク", () => {
    expect(tasksAwaitingAi(parseTasks(DOC)).map((t) => t.title)).toEqual(["レビュー依頼に返す"]);
    const noted = DOC.replace("  人が書いたメモ", "  人が書いたメモ\n  AI: 済み");
    expect(tasksAwaitingAi(parseTasks(noted))).toEqual([]);
  });
});

describe("ノートを書き足す変更", () => {
  it("タスクのブロックの末尾に AI: 行を足す", () => {
    const [t] = parseTasks(DOC);
    const plan = planAiNote(DOC, taskKey(t, THREAD), ["要点1", "判断が必要: 誰が返すか"])!;
    const next = DOC.slice(0, plan.from) + plan.insert + DOC.slice(plan.from);
    expect(next).toContain("  人が書いたメモ\n  AI: 要点1\n  AI: 判断が必要: 誰が返すか\n- [ ] 自分でやる");
    expect(parseTasks(next)[0].aiNotes).toEqual(["要点1", "判断が必要: 誰が返すか"]);
  });

  it("書いている間に上に行が増えても、同じタスクを見つけ直す", () => {
    const [t] = parseTasks(DOC);
    const edited = "## 別の案件\n- [ ] 追加\n\n" + DOC;
    const plan = planAiNote(edited, taskKey(t, THREAD), ["要点"])!;
    expect(edited.slice(0, plan.from)).toMatch(/人が書いたメモ$/);
  });

  it("件名が変わった・リンクが消えた・すでにノートがある・同じタスクが2つあるときは書かない", () => {
    const [t] = parseTasks(DOC);
    const key = taskKey(t, THREAD);
    expect(planAiNote(DOC.replace("レビュー依頼に返す", "別件"), key, ["x"])).toBeNull();
    expect(planAiNote(DOC.replace(THREAD, ""), key, ["x"])).toBeNull();
    expect(planAiNote(DOC.replace("  人が書いたメモ", "  AI: 前のノート"), key, ["x"])).toBeNull();
    expect(planAiNote(DOC + DOC.replace("## 案件\n", ""), key, ["x"])).toBeNull();
  });

  it("空の行しかなければ書かない。行数と長さを切る", () => {
    const [t] = parseTasks(DOC);
    expect(planAiNote(DOC, taskKey(t, THREAD), ["", "  "])).toBeNull();
    const plan = planAiNote(DOC, taskKey(t, THREAD), Array.from({ length: 20 }, (_, i) => String(i)))!;
    expect(plan.insert.match(/AI:/g)).toHaveLength(12);
    expect(cleanNoteLine("あ".repeat(300))).toHaveLength(200);
    expect(cleanNoteLine("a\nb\tc")).toBe("a b c");
  });
});
