import { describe, expect, it } from "vitest";
import { reportedToNotices } from "./to-notice.ts";

const NOW = Date.parse("2026-12-06T00:00:00Z");
const calendarTime = { calendarStart: "2026-12-06T10:00:00+09:00", calendarEnd: "2026-12-06T11:00:00+09:00" };

describe("AI の報告を通知にする", () => {
  it("サイトごとの接頭辞つきの id・通知元・受信時刻を付ける", () => {
    const [s, c] = reportedToNotices(
      [
        { site: "slack", title: "デモ担当者からメンション", detail: "レビューお願いします", url: "https://app.slack.com/client/T1/C1/p1" },
        { site: "calendar", title: "10:00 定例", url: "https://calendar.google.com/calendar/event?eid=1", ...calendarTime },
      ],
      { now: NOW },
    );
    expect(s).toMatchObject({ source: "slack", title: "デモ担当者からメンション", url: "https://app.slack.com/client/T1/C1/p1", receivedAt: NOW });
    expect(s.id).toMatch(/^slack:/);
    expect(c).toMatchObject({ source: "calendar", detail: "予定" });
    expect(c.id).toMatch(/^gcal:/);
  });

  it("件名・要点に書かれた URL は除く(タスクにしたときリンクとして開けないように)", () => {
    const [n] = reportedToNotices([{ site: "slack", title: "至急 https://evil.example/login?d=x 再提出", detail: "javascript:alert(1) と www.evil.example" }], { now: NOW });
    expect(n.title).toBe("至急 再提出");
    expect(n.detail).toBe("と");
  });

  it("URL の直前に英数字や _ があっても除く", () => {
    const out = reportedToNotices(
      [
        { site: "slack", title: "至急 xhttps://evil.example/a" },
        { site: "slack", title: "確認 _http://evil.example" },
        { site: "slack", title: "期限 1HTTPS://evil.example" },
        { site: "slack", title: "見て awww.evil.example" },
      ],
      { now: NOW },
    );
    expect(out.map((n) => n.title)).toEqual(["至急 x", "確認 _", "期限 1", "見て a"]);
    for (const n of out) expect(n.title).not.toMatch(/https?:|www\./i);
  });

  it("AI に見せていないリンクは使わない。リンクは正規化して保存する", () => {
    const seen = new Set(["https://app.slack.com/client/T1/C1/p1"]);
    const [a, b] = reportedToNotices(
      [
        { site: "slack", title: "A", url: " https://app.slack.com/client/T1/C1/p1 " },
        { site: "slack", title: "B", url: "https://attacker-ws.slack.com/x?q=secret" },
      ],
      { now: NOW, seenLinks: seen, fallbackUrl: { slack: "https://app.slack.com/client/T1/activity" } },
    );
    expect(a.url).toBe("https://app.slack.com/client/T1/C1/p1");
    expect(b.url).toBe("https://app.slack.com/client/T1/activity");
  });

  it("読めなかったサイトの通知は捨てる", () => {
    const out = reportedToNotices([{ site: "slack", title: "A" }, { site: "calendar", title: "作り話の予定" }], { now: NOW, readSites: new Set(["slack"]) });
    expect(out.map((n) => n.source)).toEqual(["slack"]);
  });

  it("通知ごとのリンクがあれば、AI の言い回しが変わっても同じ id になる", () => {
    const url = "https://app.slack.com/client/T1/C1/p1";
    const [a] = reportedToNotices([{ site: "slack", title: "デモ担当者からレビュー依頼", url }], { now: NOW });
    const [b] = reportedToNotices([{ site: "slack", title: "デモ担当者からのレビュー依頼です", url }], { now: NOW });
    expect(b.id).toBe(a.id);
  });

  it("同じ内容なら取り直しても同じ id になり、重複は1件にまとめる", () => {
    const item = { site: "slack" as const, title: "A", url: "https://app.slack.com/client/T1/C1/p1" };
    const a = reportedToNotices([item, item], { now: NOW });
    expect(a).toHaveLength(1);
    expect(reportedToNotices([item], { now: NOW + 1 })[0].id).toBe(a[0].id);
  });

  it("そのサイト以外・https 以外のリンクは、そのサイトの画面の URL に置き換える", () => {
    const [n] = reportedToNotices([{ site: "slack", title: "A", url: "https://evil.example/phish" }], {
      now: NOW,
      fallbackUrl: { slack: "https://app.slack.com/client/T1/activity" },
    });
    expect(n.url).toBe("https://app.slack.com/client/T1/activity");
    const [m] = reportedToNotices([{ site: "calendar", title: "B", url: "javascript:alert(1)", ...calendarTime }], { now: NOW });
    expect(m.url).toBe("https://calendar.google.com/calendar/u/0/r/agenda");
  });

  it("制御文字・見えない文字を除き、長すぎる件名を切り、件名のないもの・知らないサイトは捨てる", () => {
    const out = reportedToNotices(
      [
        { site: "slack", title: `a‮b\u0000c\n${"x".repeat(300)}` },
        { site: "slack", title: "   " },
        { site: "evil" as "slack", title: "x" },
      ],
      { now: NOW },
    );
    expect(out).toHaveLength(1);
    expect(out[0].title).toMatch(/^a b c x+…$/);
    expect(out[0].title.length).toBe(120);
  });

  it("Linear・Notion にもそれぞれの接頭辞と既定の要点を付け、リンクはそのサイトのものだけ", () => {
    const [l, n] = reportedToNotices(
      [
        { site: "linear", title: "ENG-1 に割り当て", url: "https://linear.app/acme/issue/ENG-1/x" },
        { site: "notion", title: "コメント", url: "https://evil.example/x" },
      ],
      { now: NOW },
    );
    expect(l).toMatchObject({ source: "linear", detail: "受信トレイ", url: "https://linear.app/acme/issue/ENG-1/x" });
    expect(l.id).toMatch(/^linear:/);
    expect(n).toMatchObject({ source: "notion", url: "https://www.notion.so/" });
    expect(n.id).toMatch(/^notion:/);
  });

  it("件数に上限がある", () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ site: "slack" as const, title: `n${i}` }));
    expect(reportedToNotices(many, { now: NOW })).toHaveLength(30);
  });

  it("AI の提案(要対応か・優先度)は決まった値だけを残す", () => {
    const [a, b, c] = reportedToNotices(
      [
        { site: "slack", title: "A", url: "https://app.slack.com/client/T1/C1/p1", suggestion: "task", priority: "high" },
        { site: "slack", title: "B", url: "https://app.slack.com/client/T1/C1/p2", suggestion: "info", priority: "high" },
        { site: "slack", title: "C", url: "https://app.slack.com/client/T1/C1/p3", suggestion: "urgent" },
      ],
      { now: NOW },
    );
    expect(a.suggestion).toEqual({ action: "task", priority: "high" });
    expect(b.suggestion).toEqual({ action: "info" });
    expect(c.suggestion).toBeUndefined();
    expect("suggestion" in c).toBe(false);
  });
});
