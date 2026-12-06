import { mkdtempSync, mkdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "node:http";
import { createAppHandler } from "./app-server.ts";
import { guard, json } from "./local-guard.ts";

describe("パッケージの CLI 用の HTTP サーバー", () => {
  let dir: string;
  let base: string;
  let close: () => Promise<void>;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "task-inbox-dist-"));
    writeFileSync(join(dir, "index.html"), "<!doctype html><title>画面</title>");
    mkdirSync(join(dir, "assets"));
    writeFileSync(join(dir, "assets", "app.js"), "console.log(1)");
    writeFileSync(join(dir, ".secret"), "x");
    writeFileSync(join(dir, "assets", "gone.js"), "console.log(2)");
    const server = createServer(createAppHandler({
      distDir: dir,
      apis: [{
        prefix: "/api/browser",
        handle: async (req) => guard(req) ?? json(200, { path: req.path, query: req.query }),
      }, {
        prefix: "/api/broken",
        handle: async () => { throw new Error("壊れた API"); },
      }],
    }));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as AddressInfo;
    base = `http://127.0.0.1:${port}`;
    close = () => new Promise((r) => server.close(() => r()));
  });

  afterAll(async () => {
    await close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("ビルド済みの画面を配信する", async () => {
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<title>画面</title>");
    const js = await fetch(`${base}/assets/app.js`);
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toContain("javascript");
  });

  it("画面を別のサイトの iframe に埋め込ませない", async () => {
    for (const path of ["/", "/somewhere"]) {
      const res = await fetch(`${base}${path}`);
      expect(res.headers.get("x-frame-options")).toBe("DENY");
      expect(res.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    }
  });

  it("画面の中の URL には index.html を返す", async () => {
    const res = await fetch(`${base}/somewhere?reset`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<title>画面</title>");
  });

  it("ドットで始まるファイルは配信しない(画面の index.html を返す)", async () => {
    const res = await fetch(`${base}/.secret`);
    expect(await res.text()).toContain("<title>画面</title>");
  });

  it("存在しない拡張子付きのファイルは index.html ではなく 404 を返す", async () => {
    const res = await fetch(`${base}/assets/missing.js`);
    expect(res.status).toBe(404);
  });

  it("API の要求は API に渡し、ガードを通す", async () => {
    const ok = await fetch(`${base}/api/browser/models`, { headers: { "x-task-notify": "1" } });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ path: "/models", query: {} });
    const root = await fetch(`${base}/api/browser?x=1`, { headers: { "x-task-notify": "1" } });
    expect(await root.json()).toEqual({ path: "/", query: { x: "1" } });
    const blocked = await fetch(`${base}/api/browser/models`);
    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toEqual({ error: "missing_client_header" });
  });

  it("どの API にも当たらない /api/* は index.html ではなく 404 の JSON を返す", async () => {
    for (const path of ["/api", "/api/unknown", "/api/browserx"]) {
      const res = await fetch(`${base}${path}`);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "not_found" });
    }
  });

  it("起動後に消えたファイルを要求されても、落ちずに次の要求に応える", async () => {
    // sirv は起動時にファイルの一覧を作るので、入れ直しなどで消えたファイルも配信しようとして読み込みに失敗する
    unlinkSync(join(dir, "assets", "gone.js"));
    await fetch(`${base}/assets/gone.js`).then((r) => r.text()).catch(() => "切断");
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
  });

  it("API が失敗したときは中身を出さずに 500 の JSON を返す", async () => {
    const res = await fetch(`${base}/api/broken`);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal_error" });
  });

  it("本文付きの API 要求は読まずに断る", async () => {
    const res = await fetch(`${base}/api/browser/fetch`, { method: "POST", body: "x", headers: { "x-task-notify": "1" } });
    expect(res.status).toBe(413);
  });
});
