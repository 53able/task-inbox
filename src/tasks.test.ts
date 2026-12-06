import { describe, expect, it } from "vitest";
import { detectService, expandRelativeDates, isOverdue, parseTasks, planInsertUnderProject } from "./tasks";

const doc = [
  "## 案件A",
  "- [ ] 見積もり作成 !high @2026-12-10",
  "  先方の要件を反映する",
  "  https://example.slack.com/archives/C1/p1",
  "- [x] キックオフ @2026-12-01",
  "",
  "## 案件B",
  "- [ ] 調査 !low",
  "  https://linear.app/team/issue/AB-1.",
  "メモ(タスク外)",
  "  インデントでもタスク外",
].join("\n");

describe("parseTasks", () => {
  const tasks = parseTasks(doc);

  it("タスク行とブロックを抽出する", () => {
    expect(tasks.map((t) => t.title)).toEqual(["見積もり作成", "キックオフ", "調査"]);
    expect(tasks[0]).toMatchObject({ line: 2, lastLine: 4, project: "案件A", priority: "high", due: "2026-12-10", done: false });
    expect(tasks[0].summary).toEqual(["先方の要件を反映する"]);
  });

  it("解決済み・案件見出しを扱う", () => {
    expect(tasks[1]).toMatchObject({ done: true, priority: null, due: "2026-12-01", lastLine: 5 });
    expect(tasks[2].project).toBe("案件B");
  });

  it("URLのオフセットとサービスを判定し、末尾句読点を除く", () => {
    const l = tasks[0].links[0];
    expect(l.service).toBe("slack");
    expect(doc.slice(l.from, l.to)).toBe(l.url);
    expect(tasks[2].links[0].url).toBe("https://linear.app/team/issue/AB-1");
  });

  it("非インデント行でブロックが終わる", () => {
    expect(tasks[2].lastLine).toBe(9);
  });
});

describe("期日の検証", () => {
  it("存在しない日付は期日なしとして扱う", () => {
    const [t] = parseTasks("- [ ] x @2026-02-30");
    expect(t.due).toBeNull();
    expect(t.title).toBe("x");
  });
});

describe("detectService", () => {
  it.each([
    ["https://x.slack.com/a", "slack"],
    ["https://linear.app/a", "linear"],
    ["https://www.notion.so/a", "notion"],
    ["https://claude.ai/chat/1", "claude"],
    ["https://example.com", "link"],
    ["https://notslack.com", "link"],
    ["not a url", "link"],
  ])("%s → %s", (url, svc) => expect(detectService(url)).toBe(svc));
});

describe("isOverdue", () => {
  const [a, b] = parseTasks(doc);
  it("未解決かつ期日が過去なら期限切れ", () => {
    expect(isOverdue(a, "2026-12-11")).toBe(true);
    expect(isOverdue(a, "2026-12-10")).toBe(false);
    expect(isOverdue(b, "2026-12-31")).toBe(false);
  });
});

describe("expandRelativeDates", () => {
  const base = new Date(2026, 11, 31);
  it("今日・明日・明後日を日付にする(月またぎ含む)", () => {
    expect(expandRelativeDates("a @今日 !high", base)).toBe("a @2026-12-31 !high");
    expect(expandRelativeDates("a @明日", base)).toBe("a @2027-01-01");
    expect(expandRelativeDates("@明後日 a", base)).toBe("@2027-01-02 a");
  });
  it("語の一部や他の記法は変えない", () => {
    expect(expandRelativeDates("x@明日 @2026-01-01 @来週", base)).toBe("x@明日 @2026-01-01 @来週");
  });
});

describe("planInsertUnderProject", () => {
  const apply = (doc: string, p: { from: number; insert: string }) => doc.slice(0, p.from) + p.insert + doc.slice(p.from);

  it("見出しの直下に入れ、タスク行の行番号を返す", () => {
    const doc = "## A\n- [ ] a\n\n## 受信箱\n- [ ] old";
    const p = planInsertUnderProject(doc, "受信箱", "- [ ] new");
    expect(apply(doc, p)).toBe("## A\n- [ ] a\n\n## 受信箱\n- [ ] new\n- [ ] old");
    expect(apply(doc, p).split("\n")[p.line - 1]).toBe("- [ ] new");
  });

  it("見出しの前後の空白は無視して一致させる", () => {
    expect(planInsertUnderProject("  ## 受信箱  \nx", "受信箱", "b").line).toBe(2);
  });

  it("見出しがなければ文書先頭に見出しごと作る", () => {
    const p = planInsertUnderProject("## A\n- [ ] a", "受信箱", "- [ ] new");
    expect(apply("## A\n- [ ] a", p)).toBe("## 受信箱\n- [ ] new\n\n## A\n- [ ] a");
    expect(p.line).toBe(2);
  });

  it("似た名前の見出しには入れない", () => {
    expect(planInsertUnderProject("## 受信箱2\nx", "受信箱", "b").from).toBe(0);
  });
});
