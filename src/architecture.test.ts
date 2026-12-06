// 依存ルールの検査: 内側(タスク記法・下調べと通知のユースケース)は、外側(DOM・CodeMirror・描画・通知元の実装・保存・通信)に依存しない。
// ソースは Vite の import.meta.glob で文字列として読む(Node の型をアプリに持ち込まないため)。
// 型レベルの DOM 依存(KeyboardEvent 型など)は tsconfig の lib に DOM があるため、この検査では止められない。

import { describe, expect, it } from "vitest";

const sources = {
  ...import.meta.glob<string>("./{tasks,briefs}.ts", { query: "?raw", import: "default", eager: true }),
  ...import.meta.glob<string>("./notifications/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }),
};
const INNER = Object.entries(sources).filter(([path]) => !/\.test\.tsx?$/.test(path));

/** 内側から import してよいのは内側のファイルだけ(許可リスト)。パスは src からの相対 */
const ALLOWED = (resolved: string) => resolved === "tasks" || resolved === "briefs" || resolved.startsWith("notifications/");

/** import / export ... from / import() の指定子をすべて拾う */
const specifiersOf = (text: string) =>
  [...text.matchAll(/(?:^|[\s;])(?:import|export)\b[^"'`;]*?\bfrom\s*["']([^"']+)["']|(?:^|[\s;])import\s*["']([^"']+)["']|\bimport\s*\(\s*["'`]([^"'`]+)["'`]/gm)].map(
    (m) => m[1] ?? m[2] ?? m[3],
  );

/** ./notifications/x.ts から見た指定子を src からの相対パスに直す。相対でなければ null(パッケージ) */
function resolve(fromPath: string, spec: string): string | null {
  if (!spec.startsWith(".")) return null;
  const parts = fromPath.replace(/^\.\//, "").split("/").slice(0, -1);
  for (const seg of spec.split("/")) {
    if (seg === "..") {
      if (parts.length === 0 || parts[parts.length - 1] === "..") parts.push("..");
      else parts.pop();
    }
    else if (seg !== ".") parts.push(seg);
  }
  return parts.join("/").replace(/\.(js|ts|tsx)$/, "");
}

/** コメントを除く。文字列中の "https://" は残す */
const stripComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

const FORBIDDEN_GLOBALS =
  /\b(document|window|globalThis|self|localStorage|sessionStorage|indexedDB|location|history|navigator|fetch|XMLHttpRequest|WebSocket)\b/;

describe("依存ルール", () => {
  it.each(INNER)("%s は内側のファイルだけを import する", (path, text) => {
    const bad = specifiersOf(stripComments(text)).filter((spec) => {
      const r = resolve(path, spec);
      return r === null || !ALLOWED(r);
    });
    expect(bad).toEqual([]);
  });

  it.each(INNER)("%s はブラウザのグローバルや通信に触れない", (_path, text) => {
    expect(stripComments(text).match(FORBIDDEN_GLOBALS)?.[0] ?? null).toBeNull();
  });

  it("内側のファイルを検査対象として見つけている", () => {
    expect(INNER.map(([path]) => path)).toEqual(
      expect.arrayContaining([
        "./tasks.ts",
        "./briefs.ts",
        "./notifications/notice.ts",
        "./notifications/inbox.ts",
        "./notifications/convert.ts",
        "./notifications/ports.ts",
      ]),
    );
  });

  // 検査そのものの反証: 抜け道として指摘された書き方を、違反として拾えること
  it.each([
    ['import { h } from "../ui/dom";', "../ui/dom"],
    ['export { h } from "../ui/dom";', "../ui/dom"],
    ['const m = await import("../editor");', "../editor"],
    ['import { WebClient } from "@slack/web-api";', "@slack/web-api"],
    ['import type { X } from "../editor.js";', "../editor.js"],
    ['import "../style.css";', "../style.css"],
  ])("検査は %s を違反として拾う", (code, spec) => {
    const bad = specifiersOf(code).filter((s) => {
      const r = resolve("./notifications/x.ts", s);
      return r === null || !ALLOWED(r);
    });
    expect(bad).toEqual([spec]);
  });

  it.each([
    'const u = "https://a"; document.title = "x";',
    "const { localStorage: ls } = window;",
    'await fetch("https://slack.com/api")',
    "navigator.onLine",
  ])("検査は %s をグローバル利用として拾う", (code) => {
    expect(stripComments(code).match(FORBIDDEN_GLOBALS)).not.toBeNull();
  });

  it("内側同士の import は許可する", () => {
    const specs = specifiersOf('import { INBOX_PROJECT } from "../tasks";\nimport type { Notice } from "./notice";');
    expect(specs.map((s) => ALLOWED(resolve("./notifications/convert.ts", s) ?? ""))).toEqual([true, true]);
  });

  // ブラウザとローカルサーバーの境界: 画面のコードはサーバーのコード(トークンを扱う)を読み込まない。
  // サーバーが画面側から読み込んでよいのは通知の型(notifications/notice)と、取得の API の契約(browser-fetch-contract)だけ。
  const browser = Object.entries(
    import.meta.glob<string>(["./**/*.{ts,tsx}", "!./**/*.test.ts"], { query: "?raw", import: "default", eager: true }),
  );
  const server = Object.entries(
    import.meta.glob<string>(["../server/**/*.ts", "!../server/**/*.test.ts"], { query: "?raw", import: "default", eager: true }),
  );

  it.each(browser)("%s はサーバー側のコードを読み込まない", (path, text) => {
    const bad = specifiersOf(stripComments(text)).filter((spec) => {
      const r = resolve(path, spec);
      return r !== null && (r.startsWith("../") || r === "..");
    });
    expect(bad).toEqual([]);
  });

  const SERVER_MAY_IMPORT = new Set(["../src/notifications/notice", "../src/browser-fetch-contract", "../src/pi-update-contract"]);
  it.each(server)("%s が画面側から読み込むのは通知の型と API の契約だけ", (path, text) => {
    const bad = specifiersOf(stripComments(text)).filter((spec) => {
      const r = resolve(path, spec);
      return r !== null && r.startsWith("../src/") && !SERVER_MAY_IMPORT.has(r);
    });
    expect(bad).toEqual([]);
  });

  // 取得の契約は画面とサーバーの両方に読み込まれるので、型だけを置き、通知の型のほかは読み込まない
  const contract = browser.find(([p]) => p === "./browser-fetch-contract.ts")?.[1] ?? "";
  /** 実行時のコードになる書き方(型の宣言・型の import/export 以外) */
  const RUNTIME_CODE = /^\s*(?:export\s+)?(?:default\b|const\b|let\b|var\b|function\b|class\b|enum\b|async\b|import\s+(?!type\b)|export\s+(?!type\b|interface\b))/m;

  it("取得の契約は通知の型だけを型として読み込む", () => {
    expect(contract).not.toBe("");
    expect(specifiersOf(stripComments(contract)).map((spec) => resolve("./browser-fetch-contract.ts", spec))).toEqual(["notifications/notice"]);
    expect(stripComments(contract)).not.toMatch(/^\s*import\s+(?!type\b)/m);
  });

  it("取得の契約は実行時のコードを持たない", () => {
    expect(stripComments(contract).match(RUNTIME_CODE)?.[0] ?? null).toBeNull();
  });

  // Pi の更新の契約も同じ(型だけ)。通知とは関係がないので、何も読み込まない
  const piContract = browser.find(([p]) => p === "./pi-update-contract.ts")?.[1] ?? "";

  it("Pi の更新の契約は何も読み込まず、実行時のコードを持たない", () => {
    expect(piContract).not.toBe("");
    expect(specifiersOf(stripComments(piContract))).toEqual([]);
    expect(stripComments(piContract).match(RUNTIME_CODE)?.[0] ?? null).toBeNull();
  });

  it.each(["export const X = 1;", "const x = 1;", "export function f() {}", "export enum E { A }", 'import { a } from "./x";', "export { a };", "export default {};"])(
    "契約の検査は %s を実行時のコードとして拾う(反証)",
    (code) => expect(code).toMatch(RUNTIME_CODE),
  );

  // サーバー内部の層: ルーティング・変換・防御・AI の道具(ブラウザの口の内側)は Node・Vite・ファイル・子プロセスに依存しない。
  // 外側(Node・Vite・子プロセスとの接点)として除くファイルを列挙する。新しいファイルは既定で検査対象になる
  const SERVER_EDGES = new Set([
    "../server/browser-agent/ego-browser.ts",
    "../server/browser-agent/logger.ts",
    "../server/browser-agent/playbook-file.ts",
    "../server/browser-agent/vite-plugin.ts",
    "../server/http/api-middleware.ts",
    "../server/pi-update/pi-cli.ts",
    "../server/pi-update/vite-plugin.ts",
  ]);
  it.each(server.filter(([p]) => !SERVER_EDGES.has(p)))("%s は Node・Vite に依存しない", (_path, text) => {
    const bad = specifiersOf(stripComments(text)).filter((spec) => spec.startsWith("node:") || spec === "vite" || spec.startsWith("vite/"));
    expect(bad).toEqual([]);
    expect(stripComments(text).match(/\b(process|Buffer|require)\b/)?.[0] ?? null).toBeNull();
  });

  // サーバー内部の部品: 共通部品(http)は通知の取得(browser-agent)と Pi の更新(pi-update)を知らない。
  // 通知の取得と Pi の更新は別の理由で変わるので、互いを読み込まない(組み立ては vite.config.ts)
  const serverArea = (resolved: string) => resolved.match(/^\.\.\/server\/([^/]+)\//)?.[1] ?? null;
  const OTHER_AREAS: Record<string, string[]> = { http: ["browser-agent", "pi-update"], "browser-agent": ["pi-update"], "pi-update": ["browser-agent"] };

  it.each(server)("%s はサーバー内で読み込んではいけない部品を読み込まない", (path, text) => {
    const own = serverArea(resolve(path, "./x") ?? "");
    const banned = OTHER_AREAS[own ?? ""] ?? [];
    const bad = specifiersOf(stripComments(text)).filter((spec) => banned.includes(serverArea(resolve(path, spec) ?? "") ?? ""));
    expect(bad).toEqual([]);
  });

  it("サーバー内の部品の検査は、共通部品から通知の取得への読み込みを違反として拾う(反証)", () => {
    const from = "../server/http/api-middleware.ts";
    expect(serverArea(resolve(from, "../browser-agent/api.ts") ?? "")).toBe("browser-agent");
    expect(OTHER_AREAS[serverArea(resolve(from, "./x") ?? "") ?? ""]).toContain("browser-agent");
    expect(OTHER_AREAS[serverArea(resolve("../server/pi-update/api.ts", "./x") ?? "") ?? ""]).toContain(serverArea(resolve("../server/pi-update/api.ts", "../browser-agent/logger.ts") ?? ""));
  });

  // AI に渡す道具は読むことしかできない: ブラウザの口に、クリック・入力・任意の URL・スクリプト実行を足さない。
  // openLink は下調べ用で、コードがタスクのリンク(そのサイトの https の URL)を開いて読むだけ。AI には渡さない
  it("ブラウザの口と AI の道具は、読み取り以外の操作を持たない", () => {
    const port = server.find(([p]) => p.endsWith("/browser-agent/browser.ts"))?.[1] ?? "";
    const body = stripComments(port).match(/export interface Browser \{([\s\S]*?)\n\}/)?.[1] ?? "";
    // メソッド形式(name(…)・name?(…))もプロパティ形式(name: …)も数える
    const methods = [...body.matchAll(/^\s{2}(?:readonly\s+)?(\w+)\??\s*[(:]/gm)].map((m) => m[1]).sort();
    expect(methods).toEqual(["close", "open", "openLink", "read", "scroll"]);
    const tools = server.find(([p]) => p.endsWith("/browser-agent/tools.ts"))?.[1] ?? "";
    const names = [...stripComments(tools).matchAll(/name: "(\w+)"/g)].map((m) => m[1]).sort();
    expect(names).toEqual(["open_site", "read_page", "report_notices", "scroll"]);
    // 下調べの AI は道具を持たない(ページはコードが開いて読み、AI は要点を書くだけ)
    const brief = stripComments(server.find(([p]) => p.endsWith("/browser-agent/brief.ts"))?.[1] ?? "");
    expect(brief).toMatch(/tools: \[\]/);
    expect(brief).not.toMatch(/name: "/);
  });

  it("src の外への相対パスを src の外として解決する(境界検査の反証)", () => {
    expect(resolve("./main.ts", "../server/browser-agent/api")).toBe("../server/browser-agent/api");
    expect(resolve("./adapters/x.ts", "../../server/browser-agent/api")).toBe("../server/browser-agent/api");
    expect(resolve("../server/browser-agent/api.ts", "../../src/notifications/inbox")).toBe("../src/notifications/inbox");
  });

  it("サーバー側のファイルを検査対象として見つけている", () => {
    expect(server.map(([p]) => p)).toEqual(
      expect.arrayContaining(["../server/browser-agent/api.ts", "../server/browser-agent/tools.ts", "../server/browser-agent/ego-browser.ts", "../server/http/local-guard.ts"]),
    );
    expect(browser.length).toBeGreaterThan(10);
  });
});
