import { describe, expect, it, vi } from "vitest";
import type { Notice } from "../../src/notifications/notice.ts";
import { BrowserError } from "./browser.ts";
import type { FetchResult } from "./errors.ts";
import { fetchAllSites } from "./fetch-all.ts";
import type { Site } from "./sites.ts";

const n = (source: Site, id: string): Notice => ({ id, source, title: id, detail: "d", url: "https://x", receivedAt: 1 });
const ok = (site: Site, ...notices: Array<Notice>): FetchResult => ({ notices, sites: { [site]: "ok" } });

describe("サイトを同時に読んでまとめる", () => {
  it("すべてのサイトを同時に読み始め、通知はサイトの順に並べる", async () => {
    const started: Array<Site> = [];
    const release: Record<string, () => void> = {};
    const runSite = (s: Site) => {
      started.push(s);
      return new Promise<FetchResult>((r) => {
        release[s] = () => r(ok(s, n(s, `${s}:1`)));
      });
    };
    const p = fetchAllSites(["slack", "linear", "notion"], runSite);
    // どれも終わっていない時点で、3サイトとも始まっている
    expect(started).toEqual(["slack", "linear", "notion"]);
    release.notion();
    release.slack();
    release.linear();
    const r = await p;
    expect(r.notices.map((x) => x.id)).toEqual(["slack:1", "linear:1", "notion:1"]);
    expect(r.sites).toEqual({ slack: "ok", linear: "ok", notion: "ok" });
  });

  it("一部のサイトが失敗しても、他のサイトの結果を返し、失敗したサイトは読めなかったにする", async () => {
    const onSiteError = vi.fn();
    const err = new BrowserError("browser_timeout");
    const r = await fetchAllSites(
      ["slack", "notion"],
      async (s) => (s === "notion" ? Promise.reject(err) : ok(s, n(s, "slack:1"))),
      { onSiteError },
    );
    expect(r).toEqual({ notices: [n("slack", "slack:1")], sites: { slack: "ok", notion: "not_read" } });
    expect(onSiteError).toHaveBeenCalledWith("notion", err);
  });

  it("すべてのサイトが失敗したら、最初のサイトの失敗を投げる", async () => {
    const first = new BrowserError("browser_unavailable");
    await expect(fetchAllSites(["slack", "calendar"], async (s) => { throw s === "slack" ? first : new Error("x"); })).rejects.toBe(first);
  });

  it("ログインが必要なサイトはその状態を返す。他のサイトの通知・同じ id は受け付けない", async () => {
    const r = await fetchAllSites(["slack", "calendar"], async (s) =>
      s === "calendar" ? { notices: [n("slack", "slack:x")], sites: { calendar: "login_required" } } : ok(s, n(s, "slack:1"), n(s, "slack:1")),
    );
    expect(r.notices.map((x) => x.id)).toEqual(["slack:1"]);
    expect(r.sites).toEqual({ slack: "ok", calendar: "login_required" });
  });
});
