// Browser の実装: ego lite(ログイン済みの利用者のブラウザ)を `ego-browser nodejs` で操作する。
// 1回の取得で1つの作業スペース(タブのまとまり)を使い、終わったら閉じる。スクリプトに埋める値はすべてこのコードが決めたもの。

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { BrowserError, type Browser, type PageLink, type PageView } from "./browser.ts";
import { SITE, type Site, isBriefUrl, isLoginPage, isPending, nextUrl, safeUrl } from "./sites.ts";

/** スクリプトを ego-browser に渡して出力を返す。signal で中止したら子プロセスも止める */
export type EgoRunner = (script: string, signal?: AbortSignal) => Promise<string>;

const MAX_TEXT = 24_000;
const MAX_LINKS = 300;

interface RawView {
  spaceId: number;
  url: string;
  text: string;
  links: PageLink[];
  /** 読み始めの行(focusLine)が見つかったか(focusLine があるサイトだけ) */
  focus?: boolean;
  /** ページの描画が済んでいるか(本文にある程度の文字がある) */
  ready?: boolean;
  coverage?: PageView["coverage"];
}

/** これより本文が短ければ、まだ描画されていないとみなす */
const READY_CHARS = 200;

/**
 * 作業スペースを作って id だけを出すスクリプト。作った直後に出すので、id を取りこぼして閉じ損ねることがない。
 * 作業スペースの名前は ego lite の中で一意なので、サイトを同時に読めるよう取得ごとに変える
 */
const createSpace = (mark: string, name: string) => `
const task = await taskSpace(${JSON.stringify(name)});
console.log(${JSON.stringify(mark)} + JSON.stringify({ spaceId: task.spaceId }));
`;

/** 出力から印の付いた最後の行を JSON として読む。印は実行ごとに変えるので、ページ側からは偽装できない */
function lastMarked(stdout: string, mark: string): Record<string, unknown> {
  const line = stdout.split("\n").reverse().find((l) => l.includes(mark));
  if (!line) throw new BrowserError("browser_failed", "結果を読み取れませんでした");
  try {
    const v: unknown = JSON.parse(line.slice(line.indexOf(mark) + mark.length));
    if (typeof v !== "object" || v === null) throw new Error();
    return v as Record<string, unknown>;
  } catch {
    throw new BrowserError("browser_failed", "結果の形が違います");
  }
}

function parseSpaceId(stdout: string, mark: string): number {
  const id = lastMarked(stdout, mark).spaceId;
  if (typeof id !== "number") throw new BrowserError("browser_failed", "作業スペースを作れませんでした");
  return id;
}

const regexp = (re: RegExp | undefined) => (re ? `new RegExp(${JSON.stringify(re.source)}, ${JSON.stringify(re.flags)})` : "null");

/**
 * 作業スペースを開き直してページを用意し、action のあとページを読み取って結果を印付きで出すスクリプト。
 * - focus があれば、ページの文字列をその行から読む(パネルがページの後ろの方にあるサイト)
 * - region があれば、その名前で開いている領域を一意に特定できた場合に本文とリンクを集める
 */
function script(mark: string, spaceId: number, action: string, focus?: RegExp, region?: RegExp): string {
  return `
const task = await taskSpace(${JSON.stringify(spaceId)});
const page = (await task.pages())[0] ?? task.page("p1");
const flags = {};
${action}
const snap = await page.snapshot();
const focus = ${regexp(focus)};
const at = focus ? snap.search(focus) : 0;
if (focus) flags.focus = at >= 0;
const start = Math.max(0, at);
// パネルを読む場合、同じ階層に続く隣の文書のテキストを含めない。
let text = snap.slice(start);
if (focus && at >= 0) {
  const lines = text.split("\\n");
  const rootLine = lines.findIndex((line) => line.trim());
  const depth = lines[rootLine].search(/\\S/);
  const nextSibling = lines.findIndex((line, i) => i > rootLine && line.trim() && line.search(/\\S/) <= depth);
  if (nextSibling >= 0) text = lines.slice(rootLine, nextSibling).join("\\n");
}
text = text.slice(0, ${MAX_TEXT});
const region = ${region ? JSON.stringify({ source: region.source, flags: region.flags }) : "null"};
const read = await page.evaluate(([max, region, readyChars]) => {
  const nameOf = (e) => e.getAttribute("aria-label") || (e.getAttribute("aria-labelledby") || "").split(/\\s+/).map((id) => document.getElementById(id)?.innerText || "").join(" ").trim();
  const re = region && new RegExp(region.source, region.flags);
  const regions = re ? [...document.querySelectorAll('[role="region"]')].filter((e) =>
    re.test(nameOf(e)) && e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
    !e.closest('[contenteditable="true"], [aria-hidden="true"]')
  ) : [];
  const root = re ? (regions.length === 1 ? regions[0] : null) : document;
  const links = root ? [...root.querySelectorAll("a[href]")].slice(0, max).map((a) => ({
    text: (a.innerText || a.getAttribute("aria-label") || "").trim().slice(0, 100),
    href: a.href,
  })) : [];
  const regionText = re && root ? root.innerText.trim() : null;
  const body = regionText?.split("\\n").map((line) => line.trim()).filter((line) => line && !re.test(line)).join(" ");
  const emptyText = /^(?:通知はありません[。]?|No notifications(?: yet)?[.]?)$/i;
  const empty = re && root && body && emptyText.test(body) && links.length === 0 &&
    [...root.querySelectorAll('[role="status"]')].some((e) => emptyText.test(e.innerText.trim()) &&
      e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
      !e.closest('a, button, [role="button"], [contenteditable="true"], [aria-hidden="true"]'));
  const coverage = empty ? "empty" : body && links.length > 0 ? "read" : undefined;
  return { links, coverage, ready: (document.body?.innerText.length ?? 0) >= readyChars };
}, [${MAX_LINKS}, region, ${READY_CHARS}]);
// 操作が付けた印(flags)は先に置き、結果の項目を上書きさせない
console.log(${JSON.stringify(mark)} + JSON.stringify({ ...flags, spaceId: task.spaceId, url: await page.url(), text, links: read.links, ready: read.ready, coverage: flags.focus ? read.coverage : undefined }));
`;
}

/** 決まった URL を開き、描画されるまで待つ(読み込み完了を待たない。待ち続けるサイトがあるため) */
const gotoAction = (url: string) => `
await page.goto(${JSON.stringify(url)}, { timeout: 30000, waitUntil: "commit" });
await page.waitForFunction((n) => (document.body?.innerText.length ?? 0) >= n, ${READY_CHARS}, { timeout: 20000 }).catch(() => {});
await page.waitForTimeout(2000);
`;

/**
 * タスクのリンクを開く(下調べ)。移る先が決まっているサイト(Slack のメッセージのリンクはアプリの画面へ移る)は、
 * そこへ移るまで待ってから描画を待つ
 */
const linkAction = (site: Site, url: string) => {
  const { waitUrl } = SITE[site];
  if (!waitUrl) return gotoAction(url);
  return `
await page.goto(${JSON.stringify(url)}, { timeout: 30000, waitUntil: "commit" });
await page.waitForFunction(([src, flags]) => new RegExp(src, flags).test(location.href), [${JSON.stringify(waitUrl.source)}, ${JSON.stringify(waitUrl.flags)}], { timeout: 20000 }).catch(() => {});
await page.waitForFunction((n) => (document.body?.innerText.length ?? 0) >= n, ${READY_CHARS}, { timeout: 20000 }).catch(() => {});
await page.waitForTimeout(2000);
`;
};

/** 最初の画面を開く。移る先が決まっているサイトは、そこへ移るまで待つ(ログイン画面ならそのまま) */
const startAction = (site: Site) => {
  const { startUrl, waitUrl } = SITE[site];
  if (!waitUrl) return gotoAction(startUrl);
  return `
await page.goto(${JSON.stringify(startUrl)}, { timeout: 30000, waitUntil: "commit" });
// 移る先に着いたらすぐ次へ進む(次の操作が、通知の画面の描画・パネルのボタンをそれぞれ待つ)
await page.waitForFunction(([src, flags]) => new RegExp(src, flags).test(location.href), [${JSON.stringify(waitUrl.source)}, ${JSON.stringify(waitUrl.flags)}], { timeout: 20000 }).catch(() => {});
`;
};

/**
 * 通知のパネルを開く。押すのはコードが決めたボタンだけ:
 * - 置き場所(within)の中の、aria-label が完全一致するボタン。本文・編集できる場所・リンクの中のものは除く
 * - 候補がちょうど1件のときだけ押す(本文に同じ名前のボタンを置かれても押さない)
 * - パネルがもう開いていれば押さない(押すと閉じるため)
 */
const panelAction = (panel: { label: RegExp; within: string }, focus: RegExp | undefined) => `
const target = ${JSON.stringify({ label: panel.label.source, labelFlags: panel.label.flags, within: panel.within })};
const opened = ${regexp(focus)};
await page.waitForFunction((t) => {
  const re = new RegExp(t.label, t.labelFlags);
  return [...document.querySelectorAll(t.within)].some((root) => [...root.querySelectorAll('[role="button"],button')].some((e) => re.test((e.getAttribute("aria-label") || "").trim())));
}, target, { timeout: 15000 }).catch(() => {});
if (!(opened && opened.test(await page.snapshot()))) {
  const box = await page.evaluate((t) => {
    const re = new RegExp(t.label, t.labelFlags);
    const found = [...document.querySelectorAll(t.within)].flatMap((root) => [...root.querySelectorAll('[role="button"],button')])
      .filter((e) => !e.closest('main, a[href], [contenteditable="true"]') && re.test((e.getAttribute("aria-label") || "").trim()));
    if (found.length !== 1) return null;
    const r = found[0].getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  }, target);
  if (box) {
    await page.mouse.click(box.x, box.y, { label: "通知の一覧を開く" });
    await page.waitForTimeout(4000);
  }
}
`;

const scrollAction = (direction: "down" | "up") => `
const vp = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
await page.mouse.move(Math.round(vp.w * 0.6), Math.round(vp.h * 0.5), { label: "通知の一覧" });
await page.mouse.wheel(0, ${direction === "down" ? 900 : -900}, { label: "通知の続きを見る" });
await page.waitForTimeout(1500);
`;

export function parseResult(stdout: string, mark: string): RawView {
  const v = lastMarked(stdout, mark) as Partial<RawView>;
  if (typeof v.spaceId !== "number" || typeof v.url !== "string" || typeof v.text !== "string" || !Array.isArray(v.links)) {
    throw new BrowserError("browser_failed", "結果の形が違います");
  }
  const links = (v.links as unknown[]).filter((l): l is PageLink => typeof (l as PageLink)?.text === "string" && typeof (l as PageLink)?.href === "string");
  return {
    spaceId: v.spaceId,
    url: v.url,
    text: v.text,
    links,
    ...(typeof v.focus === "boolean" ? { focus: v.focus } : {}),
    ...(typeof v.ready === "boolean" ? { ready: v.ready } : {}),
    ...(v.coverage === "empty" || v.coverage === "read" ? { coverage: v.coverage } : {}),
  };
}

/**
 * 前に着いた通知の画面(サイトごと)。最初の画面から移る手順(数秒かかる)を省くために覚える。
 * 次の画面が決まるサイト(Slack・Linear)だけが使う。値はコードが nextUrl で作った URL だけ
 */
export type Destinations = Map<Site, string>;

export function createEgoBrowser(run: EgoRunner, opts: { mark?: string; destinations?: Destinations } = {}): Browser {
  const mark = opts.mark ?? `@@TASK_NOTIFY_${randomUUID()}@@`;
  let spaceId: number | null = null;
  let site: Site | null = null;

  /** whole: 通知のパネルではなくページ全体を読む(下調べでタスクのリンクを開くとき) */
  async function exec(s: Site, action: string, signal?: AbortSignal, whole = false): Promise<RawView> {
    spaceId ??= parseSpaceId(await run(createSpace(mark, `task-notify: ${SITE[s].label} ${randomUUID().slice(0, 8)}`), signal), mark);
    return parseResult(await run(script(mark, spaceId, action, whole ? undefined : SITE[s].focusLine, whole ? undefined : SITE[s].panel?.region), signal), mark);
  }
  const timedOut = (s: Site) => new BrowserError("browser_timeout", `${SITE[s].label} の読み込みが終わりませんでした`);
  /** 読み始めの行が決まっているサイトで見つからなければ、ページ全体を AI に渡さずに失敗にする */
  const focused = (s: Site, raw: RawView): RawView => {
    if (SITE[s].focusLine && raw.focus === false && !isLoginPage(s, raw.url)) {
      throw new BrowserError("browser_failed", `${SITE[s].label} の通知の一覧を開けませんでした`);
    }
    return raw;
  };
  const view = (s: Site, raw: RawView): PageView => ({
    site: s, url: raw.url, loginRequired: isLoginPage(s, raw.url), text: raw.text, links: raw.links,
    ...(SITE[s].panel?.region && raw.coverage ? { coverage: raw.coverage } : {}),
  });
  /**
   * 前に着いた通知の画面を直接開く。同じ通知の画面に着いて描画されたときだけ使う。
   * ログイン画面・別の画面・描画されない・失敗のときは覚えた画面を捨て、最初の画面からの手順に戻る(中止は戻らずに投げる)
   */
  async function reuseDestination(s: Site, signal?: AbortSignal): Promise<RawView | null> {
    const known = opts.destinations?.get(s);
    // パネルを開く・読み始めの行を確かめるサイトでは使わない(その手順を飛ばしてページ全体を読ませない)
    if (!known || SITE[s].panel || SITE[s].focusLine) return null;
    try {
      const raw = await exec(s, gotoAction(known), signal);
      if (raw.ready !== false && nextUrl(s, raw.url) === known) return raw;
    } catch (err) {
      // 中止・ブラウザがない・時間切れは、やり直しても同じになるので覚えた画面を残して投げる
      if (signal?.aborted || (err instanceof BrowserError && ["browser_aborted", "browser_unavailable", "browser_timeout"].includes(err.code))) throw err;
    }
    opts.destinations?.delete(s);
    return null;
  }
  const currentSite = () => {
    if (!site) throw new BrowserError("browser_failed", "ページを開いていません");
    return site;
  };

  return {
    // サイトの表に従って開く: 最初の画面 → (決まった通知の画面へ移る) → (通知のパネルを開く)
    // 開き切ったときだけ「いまのサイト」にする(途中で失敗したサイトを、読み直し・スクロールで読ませない)
    async open(s, signal) {
      site = null;
      const spec = SITE[s];
      const reused = await reuseDestination(s, signal);
      if (reused) {
        site = s;
        return view(s, reused);
      }
      let raw = await exec(s, startAction(s), signal);
      const next = nextUrl(s, raw.url);
      if (next) {
        raw = await exec(s, gotoAction(next), signal);
        // 通知の画面に着いて描画されたときだけ、次回のために覚える
        if (raw.ready !== false && nextUrl(s, raw.url) === next) opts.destinations?.set(s, next);
      }
      // 最初の画面のまま: 描画が済んでいれば未ログインの公開ページ、済んでいなければ読み込みの途中
      else if (isPending(s, raw.url) && raw.ready === false) throw timedOut(s);
      if (spec.panel && !isLoginPage(s, raw.url)) raw = await exec(s, panelAction(spec.panel, spec.focusLine), signal);
      // ログイン済みなのに描画されない(サイトが読み込みの途中で止まっている)
      if (raw.ready === false && !isLoginPage(s, raw.url)) throw timedOut(s);
      raw = focused(s, raw);
      site = s;
      return view(s, raw);
    },
    async openLink(s, url, signal) {
      site = null;
      // 呼ぶ側が確かめていても、スクリプトに埋める前にもう一度確かめる(表で決めた形の、そのサイトの https の URL だけ)
      if (!isBriefUrl(s, url)) throw new BrowserError("browser_failed", "開けないリンクです");
      const raw = await exec(s, linkAction(s, safeUrl(url)!.href), signal, true);
      // 着いた先がログイン画面・サイトの外なら、loginRequired として本文を AI に渡さない(isLoginPage が判定する)
      if (raw.ready === false && !isLoginPage(s, raw.url)) throw timedOut(s);
      return { site: s, url: raw.url, loginRequired: isLoginPage(s, raw.url), text: raw.text, links: raw.links };
    },
    async read(signal) {
      const s = currentSite();
      return view(s, focused(s, await exec(s, "await page.waitForTimeout(1000);", signal)));
    },
    async scroll(direction, signal) {
      const s = currentSite();
      return view(s, focused(s, await exec(s, scrollAction(direction), signal)));
    },
    async close() {
      if (spaceId === null) return;
      const id = spaceId;
      spaceId = null;
      site = null;
      // 中止・時間切れの後でも必ず閉じる。待つのは短くする
      await run(`const task = await taskSpace(${JSON.stringify(id)}); await task.finish({ keep: [] });`, AbortSignal.timeout(15_000)).catch(() => {});
    },
  };
}

/** `ego-browser nodejs` を子プロセスで動かす。見つからない・時間切れ・異常終了を BrowserError にする */
const SCRIPT_TIMEOUT_MS = 90_000;

export function spawnEgoBrowser(opts: { bin?: string } = {}): EgoRunner {
  const bin = opts.bin ?? "ego-browser";
  return (code, signal) =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new BrowserError("browser_aborted"));
      const child = spawn(bin, ["nodejs"], { stdio: ["pipe", "pipe", "pipe"] });
      const onAbort = () => {
        child.kill("SIGKILL");
        reject(new BrowserError("browser_aborted"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      let out = "";
      let err = "";
      // 出力が大きすぎるときは打ち切る(ページの内容を延々と溜めない)
      const MAX_OUTPUT = 4 * 1024 * 1024;
      const append = (which: "out" | "err", d: Buffer) => {
        if (which === "out") out += d;
        else err += d;
        if (out.length + err.length > MAX_OUTPUT) {
          child.kill("SIGKILL");
          reject(new BrowserError("browser_failed", "出力が大きすぎます"));
        }
      };
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new BrowserError("browser_timeout"));
      }, SCRIPT_TIMEOUT_MS);
      child.stdout.on("data", (d: Buffer) => append("out", d));
      child.stderr.on("data", (d: Buffer) => append("err", d));
      // 子プロセスが先に終わったときの書き込みの失敗で、サーバーごと落ちないようにする
      child.stdin.on("error", () => {});
      child.on("error", (e: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        reject(new BrowserError(e.code === "ENOENT" ? "browser_unavailable" : "browser_failed", e.code));
      });
      child.on("close", (status) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        // ego-browser はターミナル以外から呼ばれると、スクリプトの console.log を標準エラーに出すので両方を返す
        if (status === 0) resolve(`${out}\n${err}`);
        else reject(new BrowserError("browser_failed"));
      });
      child.stdin.end(code);
    });
}
