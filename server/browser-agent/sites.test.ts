import { describe, expect, it } from "vitest";
import { NOTICE_SOURCES } from "../../src/notifications/notice.ts";
import { SITE, SITES, isAllowedUrl, isLoginPage, isPending, nextUrl, parseSiteList } from "./sites.ts";

describe("読みに行くページの決まり", () => {
  it("Slack のワークスペース画面からアクティビティの URL を作る", () => {
    expect(nextUrl("slack", "https://app.slack.com/client/T0123ABCD/C0456EFGH")).toBe("https://app.slack.com/client/T0123ABCD/activity");
    expect(nextUrl("slack", "https://app.slack.com/client/T0123ABCD")).toBe("https://app.slack.com/client/T0123ABCD/activity");
  });

  it.each(["https://slack.com/signin", "https://evil.example/client/T0123ABCD/x", "https://app.slack.com/client/../x", "not a url"])(
    "ワークスペース画面でなければアクティビティの URL を作らない: %s",
    (url) => expect(nextUrl("slack", url)).toBeNull(),
  );

  it.each([
    ["slack", "https://app.slack.com/client/T1/C1/p123", true],
    ["slack", "https://myteam.slack.com/archives/C1/p123", true],
    ["slack", "http://app.slack.com/client/T1", false],
    ["slack", "https://slack.com.evil.example/x", false],
    ["slack", "https://user:pass@app.slack.com/client", false],
    ["slack", "javascript:alert(1)", false],
    ["calendar", "https://calendar.google.com/calendar/event?eid=1", true],
    ["calendar", "https://accounts.google.com/x", false],
    ["calendar", "https://app.slack.com/client/T1", false],
    ["linear", "https://linear.app/acme/issue/ENG-1/x", true],
    ["linear", "https://linear.app.evil.example/x", false],
    ["notion", "https://app.notion.com/p/acme/Page-123", true],
    ["notion", "https://www.notion.so/acme/Page-123", false],
    ["notion", "https://acme.notion.site/Page", false],
    ["notion", "https://linear.app/acme/inbox", false],
  ] as const)("%s のリンク %s を認めるか: %s", (site, url, ok) => expect(isAllowedUrl(site, url)).toBe(ok));

  it.each([
    ["slack", "https://app.slack.com/client/T1/activity", false],
    ["slack", "https://slack.com/signin", true],
    ["slack", "https://app.slack.com/ssb/signin", true],
    ["calendar", "https://calendar.google.com/calendar/u/0/r/agenda", false],
    ["calendar", "https://accounts.google.com/v3/signin/confirmidentifier", true],
    ["linear", "https://linear.app/acme/inbox", false],
    ["linear", "https://linear.app/login", true],
    ["linear", "https://linear.app/login/email", true],
    ["linear", "https://linear.app/docs/inbox", true],
    ["linear", "https://linear.app/changelog/2026-12-01", true],
    ["notion", "https://app.notion.com/p/acme/Page-123", false],
    ["notion", "https://www.notion.so/", true],
    ["notion", "https://www.notion.so/login", true],
  ] as const)("%s の %s はログイン画面か: %s", (site, url, login) => expect(isLoginPage(site, url)).toBe(login));

  it("Linear は着いたワークスペースの受信トレイを開く。ログイン画面などからは作らない", () => {
    expect(nextUrl("linear", "https://linear.app/acme/team/ENG/active")).toBe("https://linear.app/acme/inbox");
    expect(nextUrl("linear", "https://linear.app/login/email")).toBeNull();
    expect(nextUrl("linear", "https://evil.example/acme/x")).toBeNull();
    expect(nextUrl("calendar", "https://calendar.google.com/calendar/u/0/r/agenda")).toBeNull();
  });

  it("読み込みの途中(移る前)とログイン画面を区別する", () => {
    expect(isPending("slack", "https://app.slack.com/client")).toBe(true);
    expect(isPending("linear", "https://linear.app/")).toBe(true);
    expect(isPending("linear", "https://linear.app/login")).toBe(false);
    expect(isPending("calendar", "https://accounts.google.com/x")).toBe(false);
  });

  it("取得するサイトの指定を表の順で読み、知らない名前は除く", () => {
    expect(parseSiteList(" Linear , slack ,jira")).toEqual(["slack", "linear"]);
    expect(parseSiteList("jira")).toEqual([]);
    expect(parseSiteList("")).toEqual([]);
  });

  it("読むサイトの順は通知元の並び順と同じ", () => {
    expect(SITES).toEqual(NOTICE_SOURCES);
  });

  it("Notion の受信トレイの正規表現は、共通の名前から作っても元の書き方と同じ", () => {
    const { panel, focusLine } = SITE.notion;
    expect(focusLine?.source).toBe(/^\s*-?\s*region "(受信トレイ|Inbox)"/m.source);
    expect(focusLine?.flags).toBe("m");
    expect(panel?.label.source).toBe(/^(受信トレイ|Inbox)$/.source);
    expect(panel?.region?.source).toBe(/^(受信トレイ|Inbox)$/.source);
    expect(focusLine?.test('  - region "受信トレイ" [ref=e1]')).toBe(true);
    expect(panel?.label.test("Inbox")).toBe(true);
    expect(panel?.label.test("Inbox 2")).toBe(false);
  });
});
