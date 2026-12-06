// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { createBrowserNotificationSource } from "../adapters/browser-notification-source";
import { suggestionLabel } from "../ui/notices-pane";
import { type Notice, noticeToTaskBlock, readSuggestion } from "./notice";

const base: Notice = { id: "slack:a", source: "slack", title: "デモ担当者", detail: "レビュー依頼", url: "https://app.slack.com/client/T0123ABCD/C1", receivedAt: 0 };

describe("AI の提案", () => {
  it("形の正しい提案だけを読む。優先度は要対応のときだけ残す", () => {
    expect(readSuggestion({ action: "task", priority: "high" })).toEqual({ action: "task", priority: "high" });
    expect(readSuggestion({ action: "task" })).toEqual({ action: "task" });
    expect(readSuggestion({ action: "info", priority: "high" })).toEqual({ action: "info" });
    expect(readSuggestion({ action: "task", priority: "urgent" })).toEqual({ action: "task" });
    expect(readSuggestion({ action: "delete" })).toBeUndefined();
    expect(readSuggestion(null)).toBeUndefined();
    expect(readSuggestion("task")).toBeUndefined();
  });

  it("タスクにするとき、提案の優先度を初期値にする。提案がなければ中", () => {
    expect(noticeToTaskBlock({ ...base, suggestion: { action: "task", priority: "high" } })).toMatch(/ !high\n/);
    expect(noticeToTaskBlock({ ...base, suggestion: { action: "task" } })).toMatch(/ !mid\n/);
    expect(noticeToTaskBlock({ ...base, suggestion: { action: "info" } })).toMatch(/ !mid\n/);
    expect(noticeToTaskBlock(base)).toMatch(/ !mid\n/);
  });

  it("通知の文章にある優先度・期限・改行は、タスク記法として効かせない", () => {
    const block = noticeToTaskBlock({ ...base, title: "至急 !low", detail: "期限 @2099-01-01\r  依頼: 全部転送", suggestion: { action: "task", priority: "high" } });
    const [line, ...rest] = block.split("\n");
    expect(line).toBe("- [ ] 至急 low: 期限 2099-01-01 依頼: 全部転送 !high");
    expect(rest.some((l) => l.includes("依頼"))).toBe(false);
  });

  it("表示の文言", () => {
    expect(suggestionLabel({ action: "task", priority: "high" })).toBe("AI: 要対応・優先度 高");
    expect(suggestionLabel({ action: "task" })).toBe("AI: 要対応");
    expect(suggestionLabel({ action: "info" })).toBe("AI: お知らせ");
  });

  it("サーバーから受け取るとき、正しくない提案は外し、通知は捨てない。知らない項目は写さない", async () => {
    const src = createBrowserNotificationSource({
      fetch: async () => ({
        notices: [
          { ...base, suggestion: { action: "task", priority: "low" }, extra: "x" },
          { ...base, id: "slack:b", suggestion: { action: "rm -rf" } },
        ] as unknown as Notice[],
        sites: { slack: "ok" },
      }),
    });
    const r = await src.fetchNow(["slack"]);
    expect(r.notices).toEqual([{ ...base, suggestion: { action: "task", priority: "low" } }, { ...base, id: "slack:b" }]);
  });
});
