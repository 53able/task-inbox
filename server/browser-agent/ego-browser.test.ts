import { type HTMLElement, Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { BrowserError } from "./browser.ts";
import { createEgoBrowser, type Destinations, parseResult } from "./ego-browser.ts";

const MARK = "@@TEST_MARK@@";
const view = (url: string, spaceId = 7, extra: object = {}) => `log line\n${MARK}${JSON.stringify({ spaceId, url, text: "page", links: [{ text: "a", href: "https://app.slack.com/x" }, { bad: 1 }], ...extra })}\n`;
const created = (spaceId = 7) => `${MARK}${JSON.stringify({ spaceId })}\n`;

/** 作業スペースの作成・ページの操作・片付けを、渡した URL の順に返す偽の ego-browser */
/** 生成したスクリプトが JavaScript として組み立てられるか(ego-browser はトップレベルの await を使えるので async 関数として確かめる) */
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (code: string) => unknown;

function fakeRunner(urls: string[], o: { failOn?: (script: string) => boolean; focus?: (script: string) => boolean; ready?: (script: string) => boolean } = {}) {
  const scripts: string[] = [];
  const run = async (s: string) => {
    scripts.push(s);
    new AsyncFunction(s);
    if (o.failOn?.(s)) throw new BrowserError("browser_timeout");
    if (s.includes("finish(")) return "";
    if (s.includes("taskSpace(\"task-notify")) return created();
    return view(urls.shift() ?? "about:blank", 7, {
      ...(s.includes("const focus = new RegExp") ? { focus: o.focus ? o.focus(s) : s.includes("通知の一覧を開く") } : {}),
      ready: o.ready ? o.ready(s) : true,
    });
  };
  return { run, scripts, browser: () => createEgoBrowser(run, { mark: MARK }) };
}

describe("ego lite のブラウザ", () => {
  it("結果の行を読み取り、形の違うリンクは捨てる。壊れた結果は BrowserError にする", () => {
    expect(parseResult(view("https://app.slack.com/client/T1/activity"), MARK)).toEqual({
      spaceId: 7,
      url: "https://app.slack.com/client/T1/activity",
      text: "page",
      links: [{ text: "a", href: "https://app.slack.com/x" }],
    });
    expect(() => parseResult("no result", MARK)).toThrow(BrowserError);
    expect(() => parseResult(`${MARK}{"spaceId":"x"}`, MARK)).toThrow(BrowserError);
    expect(() => parseResult(`${MARK}{broken`, MARK)).toThrow(BrowserError);
    // 行頭に何か付いていても読める
    expect(parseResult(`[ego] ${view("https://a").trim()}`, MARK).url).toBe("https://a");
  });

  it("印は実行ごとに変わる(ページ側から結果の行を偽装できない)", () => {
    expect(() => parseResult(view("https://evil"), "@@OTHER@@")).toThrow(BrowserError);
  });

  it("Slack はワークスペース画面に移ってから、アクティビティを開く", async () => {
    const f = fakeRunner(["https://app.slack.com/client/T0123ABCD/C1", "https://app.slack.com/client/T0123ABCD/activity-inbox"]);
    const v = await f.browser().open("slack");
    expect(v).toMatchObject({ site: "slack", loginRequired: false, url: "https://app.slack.com/client/T0123ABCD/activity-inbox" });
    expect(f.scripts.at(-1)).toContain('page.goto("https://app.slack.com/client/T0123ABCD/activity"');
  });

  it("Slack がワークスペース画面に移り切らなかったら、ログインが必要とは言わずに時間切れにする", async () => {
    const f = fakeRunner(["https://app.slack.com/client"], { ready: () => false });
    await expect(f.browser().open("slack")).rejects.toMatchObject({ code: "browser_timeout" });
  });

  it("Linear は最後に開いたワークスペースに移ってから、受信トレイを開く", async () => {
    const f = fakeRunner(["https://linear.app/acme/team/ENG/active", "https://linear.app/acme/inbox"]);
    const v = await f.browser().open("linear");
    expect(v).toMatchObject({ site: "linear", loginRequired: false, url: "https://linear.app/acme/inbox" });
    expect(f.scripts.at(-1)).toContain('page.goto("https://linear.app/acme/inbox"');
  });

  it("Linear が最初の画面のまま描画されていなければ読み込みの途中、描画されていれば未ログインの公開ページとみなす", async () => {
    const loading = fakeRunner(["https://linear.app/"], { ready: () => false });
    await expect(loading.browser().open("linear")).rejects.toMatchObject({ code: "browser_timeout" });
    const loggedOut = fakeRunner(["https://linear.app/"]);
    expect(await loggedOut.browser().open("linear")).toMatchObject({ loginRequired: true });
  });

  it("ログイン済みでも受信トレイが描画されなければ、空のページを読ませずに時間切れにする", async () => {
    const f = fakeRunner(["https://linear.app/acme/team/ENG/active", "https://linear.app/acme/inbox"], { ready: (s) => !s.includes("/inbox") });
    await expect(f.browser().open("linear")).rejects.toMatchObject({ code: "browser_timeout" });
  });

  it("ログイン画面は描画が少なくても時間切れにしない", async () => {
    const f = fakeRunner(["https://accounts.google.com/v3/signin"], { ready: () => false });
    expect(await f.browser().open("calendar")).toMatchObject({ loginRequired: true });
  });

  it("Linear がログイン画面なら、受信トレイには移らずログインが必要と返す", async () => {
    const f = fakeRunner(["https://linear.app/login"]);
    expect(await f.browser().open("linear")).toMatchObject({ site: "linear", loginRequired: true });
    expect(f.scripts.some((s) => s.includes("/inbox"))).toBe(false);
  });

  it("Notion はサイドバーの受信トレイのボタンを押してパネルを開き、パネルから読む", async () => {
    const f = fakeRunner(["https://app.notion.com/p/acme/Home-1", "https://app.notion.com/p/acme/Home-1"]);
    const v = await f.browser().open("notion");
    expect(v).toMatchObject({ site: "notion", loginRequired: false });
    const panel = f.scripts.at(-1)!;
    expect(panel).toContain("通知の一覧を開く");
    // 押すのはサイドバーの中の、aria-label が一致するボタンが1件だけのとき。本文・編集できる場所・リンクの中は除く
    expect(panel).toContain('"within":"nav .notion-sidebar"');
    expect(panel).toContain("found.length !== 1");
    expect(panel).toContain(`!e.closest('main, a[href], [contenteditable="true"]')`);
    expect(panel.slice(0, panel.indexOf("const snap ="))).not.toContain("e.innerText");
    // パネルがもう開いていれば押さない。読むのはパネルの見出しの行から、リンクはパネルの中から
    expect(panel).toContain("opened.test(await page.snapshot())");
    expect(panel).toContain('const focus = new RegExp("^\\\\s*-?\\\\s*region');
    expect(panel).toContain('const region = {"source":"^(受信トレイ|Inbox)$"');
  });

  it("Notion の空表示は、一意で表示中の受信トレイのステータスだけで判断する", async () => {
    async function open(inbox: string) {
      const { document } = new Window();
      document.body.innerHTML = `<main><p role="status">通知はありません</p>${"別の文書".repeat(80)}</main>${inbox}`;
      const url = "https://app.notion.com/p/acme/Home-1";
      const page = {
        goto: async () => {},
        waitForFunction: async () => {},
        waitForTimeout: async () => {},
        snapshot: async () => `  region "受信トレイ"\n    ${document.querySelector<HTMLElement>('[role="region"]')?.innerText.split("\n").at(-1)}\n  main「別の文書」`,
        url: async () => url,
        evaluate: <T, A>(fn: (arg: A) => T, arg: A) => fn(arg),
      };
      const browser = createEgoBrowser(async (script) => {
        if (script.includes('taskSpace("task-notify')) return created();
        let output = "";
        const Run = AsyncFunction as unknown as new (...args: string[]) => (
          space: () => Promise<{ spaceId: number; pages: () => unknown[] }>, logger: { log: (value: string) => void }, doc: typeof document,
        ) => Promise<void>;
        await new Run("taskSpace", "console", "document", script)(
          async () => ({ spaceId: 7, pages: () => [page] }), { log: (value) => (output = value) }, document,
        );
        return output;
      }, { mark: MARK });
      return browser.open("notion");
    }
    const region = (body: string) => `<section role="region" aria-label="受信トレイ">受信トレイ<br>${body}</section>`;
    expect((await open(region("<p>確認中</p>"))).coverage).toBeUndefined();
    expect((await open(region("<p>通知はありません</p>"))).coverage).toBeUndefined();
    expect((await open(region('<p role="status">通知はありません</p>'))).coverage).toBe("empty");
    expect((await open(region('<p role="status">通知はありません</p>') + region("確認中"))).coverage).toBeUndefined();
    const read = await open(region('<a href="https://app.notion.com/abc">レビュー依頼</a>'));
    expect(read.coverage).toBe("read");
    expect(read.text).toContain("レビュー依頼");
    expect(read.text).not.toContain("別の文書");
  });

  it("Notion のパネルが開けなければ(見出しの行がない)、ページ全体を読ませずに失敗にし、読み直しもさせない", async () => {
    const f = fakeRunner(["https://app.notion.com/p/acme/Home-1", "https://app.notion.com/p/acme/Home-1", "https://app.notion.com/p/acme/Home-1"], { focus: () => false });
    const b = f.browser();
    await expect(b.open("notion")).rejects.toMatchObject({ code: "browser_failed" });
    const before = f.scripts.length;
    await expect(b.read()).rejects.toMatchObject({ code: "browser_failed" });
    expect(f.scripts).toHaveLength(before);
  });

  it("Notion のパネルが途中で閉じたら、読み直し・スクロールでもページ全体は渡さない", async () => {
    let open = true;
    const f = fakeRunner(Array(4).fill("https://app.notion.com/p/acme/Home-1"), { focus: () => open });
    const b = f.browser();
    await b.open("notion");
    open = false;
    await expect(b.scroll("down")).rejects.toMatchObject({ code: "browser_failed" });
  });

  it("開くのに失敗したサイトのあとは、読み直し・スクロールできない(前のサイトのままにもならない)", async () => {
    const f = fakeRunner(["https://calendar.google.com/calendar/u/0/r/agenda", "https://app.slack.com/client"], { ready: (s) => !s.includes("app.slack.com") });
    const b = f.browser();
    await b.open("calendar");
    await expect(b.open("slack")).rejects.toMatchObject({ code: "browser_timeout" });
    await expect(b.read()).rejects.toThrow("ページを開いていません");
  });

  it("Notion がログインしていなければ、ボタンは押さない", async () => {
    const f = fakeRunner(["https://www.notion.so/"]);
    expect(await f.browser().open("notion")).toMatchObject({ site: "notion", loginRequired: true });
    expect(f.scripts.some((s) => s.includes("通知の一覧を開く"))).toBe(false);
  });

  it("ログイン画面に飛ばされたら、その旨を返す", async () => {
    const f = fakeRunner(["https://accounts.google.com/v3/signin/confirmidentifier"]);
    expect(await f.browser().open("calendar")).toMatchObject({ site: "calendar", loginRequired: true });
  });

  it("1回の取得では最初に作った作業スペースを使い続け、閉じるときに片付ける", async () => {
    const f = fakeRunner(["https://calendar.google.com/calendar/u/0/r/agenda", "https://calendar.google.com/calendar/u/0/r/agenda"]);
    const b = f.browser();
    await b.open("calendar");
    await b.scroll("down");
    await b.close();
    await b.close(); // 2回目は何もしない
    expect(f.scripts.filter((s) => s.includes('taskSpace("task-notify'))).toHaveLength(1);
    expect(f.scripts.filter((s) => s.includes("await taskSpace(7)"))).toHaveLength(3);
    expect(f.scripts.some((s) => s.includes("mouse.wheel(0, 900"))).toBe(true);
    expect(f.scripts.filter((s) => s.includes("finish({ keep: [] })"))).toHaveLength(1);
  });

  it("最初のページ操作が失敗しても、作った作業スペースは閉じる", async () => {
    const f = fakeRunner([], { failOn: (s) => s.includes("page.goto") });
    const b = f.browser();
    await expect(b.open("calendar")).rejects.toMatchObject({ code: "browser_timeout" });
    await b.close();
    expect(f.scripts.at(-1)).toContain("await taskSpace(7); await task.finish({ keep: [] })");
  });

  it("作業スペースの名前は取得ごとに変える(サイトを同時に読んでも取り合わない)", async () => {
    const a = fakeRunner(["https://calendar.google.com/calendar/u/0/r/agenda"]);
    const b = fakeRunner(["https://calendar.google.com/calendar/u/0/r/agenda"]);
    await Promise.all([a.browser().open("calendar"), b.browser().open("calendar")]);
    const name = (scripts: string[]) => scripts.find((x) => x.includes('taskSpace("task-notify'))!.match(/taskSpace\("([^"]+)"\)/)![1];
    expect(name(a.scripts)).toMatch(/^task-notify: Google カレンダー [0-9a-f]{8}$/);
    expect(name(a.scripts)).not.toBe(name(b.scripts));
  });

  it("ページを開く前に読み直し・スクロールはできない", async () => {
    const b = fakeRunner([]).browser();
    await expect(b.read()).rejects.toThrow(BrowserError);
    await expect(b.scroll("down")).rejects.toThrow(BrowserError);
  });

  it("片付けに失敗しても投げない", async () => {
    const f = fakeRunner(["https://calendar.google.com/calendar/u/0/r/agenda"], { failOn: (s) => s.includes("finish(") });
    const b = f.browser();
    await b.open("calendar");
    await expect(b.close()).resolves.toBeUndefined();
  });

  it("中止の合図を ego-browser の呼び出しに渡す", async () => {
    const signals: (AbortSignal | undefined)[] = [];
    const b = createEgoBrowser(async (s, signal) => (signals.push(signal), s.includes('taskSpace("task-notify') ? created() : view("https://calendar.google.com/calendar/u/0/r/agenda")), { mark: MARK });
    const ac = new AbortController();
    await b.open("calendar", ac.signal);
    expect(signals).toEqual([ac.signal, ac.signal]);
  });
});

describe("前に着いた通知の画面", () => {
  const SLACK_HOME = "https://app.slack.com/client/T0123ABCD/C1";
  const SLACK_ACTIVITY = "https://app.slack.com/client/T0123ABCD/activity-inbox";
  const KNOWN = "https://app.slack.com/client/T0123ABCD/activity";
  const pageScripts = (scripts: string[]) => scripts.filter((s) => !s.includes("finish(") && !s.includes('taskSpace("task-notify'));

  it("一度着いた通知の画面を覚え、次は最初の画面を経ずに直接開く", async () => {
    const destinations: Destinations = new Map();
    const first = fakeRunner([SLACK_HOME, SLACK_ACTIVITY]);
    await createEgoBrowser(first.run, { mark: MARK, destinations }).open("slack");
    expect(destinations.get("slack")).toBe(KNOWN);
    const second = fakeRunner([SLACK_ACTIVITY]);
    const v = await createEgoBrowser(second.run, { mark: MARK, destinations }).open("slack");
    expect(v).toMatchObject({ loginRequired: false, url: SLACK_ACTIVITY });
    expect(pageScripts(second.scripts)).toHaveLength(1);
    expect(pageScripts(second.scripts)[0]).toContain(`page.goto(${JSON.stringify(KNOWN)}`);
  });

  it.each([
    ["ログイン画面", "https://slack.com/signin", true],
    ["別の画面", "https://app.slack.com/client/T9999ZZZZ/activity-inbox", true],
    ["描画されない", SLACK_ACTIVITY, false],
  ])("覚えた画面が使えなければ(%s)捨てて、最初の画面からの手順に戻る", async (_name, landed, ready) => {
    const destinations: Destinations = new Map([["slack", KNOWN]]);
    let n = 0;
    const f = fakeRunner([landed, SLACK_HOME, SLACK_ACTIVITY], { ready: () => (n++ === 0 ? ready : true) });
    const v = await createEgoBrowser(f.run, { mark: MARK, destinations }).open("slack");
    expect(v.url).toBe(SLACK_ACTIVITY);
    expect(pageScripts(f.scripts)).toHaveLength(3);
    expect(pageScripts(f.scripts)[1]).toContain("location.href");
    // 手順をやり直して着いた画面を覚え直す
    expect(destinations.get("slack")).toBe(KNOWN);
  });

  it.each(["browser_unavailable", "browser_timeout"] as const)("ブラウザがない・時間切れ(%s)は、やり直さずに投げ、覚えた画面は残す", async (code) => {
    const destinations: Destinations = new Map([["slack", KNOWN]]);
    const scripts: string[] = [];
    const run = async (s: string) => {
      scripts.push(s);
      if (s.includes('taskSpace("task-notify')) return created();
      throw new BrowserError(code);
    };
    await expect(createEgoBrowser(run, { mark: MARK, destinations }).open("slack")).rejects.toMatchObject({ code });
    expect(pageScripts(scripts)).toHaveLength(1);
    expect(destinations.get("slack")).toBe(KNOWN);
  });

  it("覚えた画面を開くスクリプトが失敗したら、最初の画面からの手順に戻る。中止のときは戻らない", async () => {
    const destinations: Destinations = new Map([["slack", KNOWN]]);
    let failed = false;
    const f = fakeRunner([SLACK_HOME, SLACK_ACTIVITY]);
    const run = async (s: string) => {
      if (!failed && s.includes(KNOWN)) {
        failed = true;
        throw new BrowserError("browser_failed");
      }
      return f.run(s);
    };
    expect((await createEgoBrowser(run, { mark: MARK, destinations }).open("slack")).url).toBe(SLACK_ACTIVITY);

    const controller = new AbortController();
    const aborting = async (s: string) => {
      if (s.includes('taskSpace("task-notify')) return created();
      controller.abort();
      throw new BrowserError("browser_aborted");
    };
    await expect(createEgoBrowser(aborting, { mark: MARK, destinations }).open("slack", controller.signal)).rejects.toMatchObject({ code: "browser_aborted" });
    expect(destinations.get("slack")).toBe(KNOWN);
  });

  it("次の画面が決まらないサイト(Notion・カレンダー)は覚えない", async () => {
    const destinations: Destinations = new Map();
    const f = fakeRunner(["https://calendar.google.com/calendar/u/0/r/agenda"]);
    await createEgoBrowser(f.run, { mark: MARK, destinations }).open("calendar");
    expect(destinations.size).toBe(0);
  });

  describe("下調べでタスクのリンクを開く", () => {
    it("リンクを開き、通知のパネルや読み始めの行を使わずにページ全体を読む", async () => {
      const url = "https://app.notion.com/demo/Spec-0123456789abcdef0123456789abcdef";
      const f = fakeRunner([url]);
      const v = await f.browser().openLink("notion", url);
      expect(v).toMatchObject({ site: "notion", url, loginRequired: false, text: "page" });
      const script = f.scripts.at(-1)!;
      expect(script).toContain(`page.goto(${JSON.stringify(url)}`);
      expect(script).toContain("const focus = null");
      expect(script).not.toContain("通知の一覧を開く");
    });

    it("Slack のメッセージのリンクは、アプリの画面へ移るのを待つ", async () => {
      const url = "https://demo.slack.com/archives/C0123ABCD/p1700000000123456";
      const f = fakeRunner(["https://app.slack.com/client/T0123ABCD/C0123ABCD"]);
      expect(await f.browser().openLink("slack", url)).toMatchObject({ loginRequired: false });
      expect(f.scripts.at(-1)).toContain("app\\\\.slack\\\\.com");
    });

    it("表で決めた形でないリンクは、スクリプトを動かさずに断る", async () => {
      const f = fakeRunner([]);
      await expect(f.browser().openLink("linear", "https://linear.app/logout")).rejects.toMatchObject({ code: "browser_failed" });
      await expect(f.browser().openLink("slack", 'https://app.slack.com/client/T1"); evil(); ("')).rejects.toMatchObject({ code: "browser_failed" });
      expect(f.scripts).toEqual([]);
    });

    it("着いた先がサイトの外・ログイン画面なら loginRequired にする", async () => {
      const f = fakeRunner(["https://accounts.google.com/v3/signin"]);
      expect(await f.browser().openLink("calendar", "https://calendar.google.com/calendar/event?eid=abc")).toMatchObject({ loginRequired: true });
    });

    it("ログイン済みのまま描画されなければ時間切れにする", async () => {
      const url = "https://linear.app/demo/issue/ABC-1";
      const f = fakeRunner([url], { ready: () => false });
      await expect(f.browser().openLink("linear", url)).rejects.toMatchObject({ code: "browser_timeout" });
    });
  });
});
