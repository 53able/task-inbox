import { describe, expect, it, vi } from "vitest";
import type { PiUpdateRun, PiUpdateTarget } from "../../src/pi-update-contract.ts";
import type { ApiRequest } from "../http/local-guard.ts";
import { createPiUpdateApi } from "./api.ts";
import type { PiCommandResult, PiUpdateLogEntry, PiUpdateStore } from "./api.ts";

const request = (method: string, path: string, query: Record<string, string> = {}, headers: Record<string, string> = {}): ApiRequest => ({
  remoteAddress: "127.0.0.1",
  method,
  path,
  query,
  headers: { host: "localhost:5173", "x-task-notify": "1", ...headers },
});

const flush = () => new Promise((r) => { setTimeout(r, 0); });

/** 終わり方をテストから決められる、にせの pi */
function setup() {
  const calls: Array<{ target: PiUpdateTarget; output: (chunk: string) => void; finish: (result: PiCommandResult) => void; fail: (err: unknown) => void }> = [];
  const logs: Array<{ level: "info" | "error"; entry: PiUpdateLogEntry }> = [];
  let time = 1000;
  let id = 0;
  const handle = createPiUpdateApi({
    runUpdate: (target, onOutput) => new Promise((resolve, reject) => {
      calls.push({ target, output: onOutput, finish: resolve, fail: reject });
    }),
    logger: { info: (entry) => logs.push({ level: "info", entry }), error: (entry) => logs.push({ level: "error", entry }) },
    now: () => time,
    newId: () => `run-${++id}`,
  });
  const start = (target: string) => handle(request("POST", "/update", { target }));
  const status = async () => ((await handle(request("GET", "/update"))).body as { run: PiUpdateRun | null }).run;
  return { handle, calls, logs, start, status, advance: (ms: number) => (time += ms) };
}

describe("Pi の更新の API", () => {
  it("まだ更新していなければ、状態は空", async () => {
    const s = setup();
    expect(await s.handle(request("GET", "/update"))).toEqual({ status: 200, body: { run: null } });
  });

  it("始めるとすぐに実行中として返し、pi が終わると成功になる", async () => {
    const s = setup();
    const res = await s.start("self");
    expect(res).toEqual({ status: 202, body: { run: { runId: "run-1", target: "self", state: "running", startedAt: 1000, output: "" } } });
    await flush();
    expect(s.calls.map((c) => c.target)).toEqual(["self"]);

    s.calls[0].output("pi is already up to date (v1.8.0)\n");
    expect((await s.status())?.output).toBe("pi is already up to date (v1.8.0)");
    s.advance(2400);
    s.calls[0].finish({ kind: "exited", code: 0 });
    await flush();
    expect(await s.status()).toEqual({ runId: "run-1", target: "self", state: "succeeded", startedAt: 1000, durationMs: 2400, output: "pi is already up to date (v1.8.0)" });
  });

  it("拡張の更新は extensions として pi に渡す", async () => {
    const s = setup();
    await s.start("extensions");
    await flush();
    expect(s.calls.map((c) => c.target)).toEqual(["extensions"]);
  });

  it.each<[PiCommandResult, string]>([
    [{ kind: "exited", code: 1 }, "exit_nonzero"],
    [{ kind: "exited", code: null }, "exit_nonzero"],
    [{ kind: "unavailable" }, "pi_unavailable"],
    [{ kind: "timeout" }, "timeout"],
  ])("pi が %o で終わったら、失敗と理由を返す", async (result, failure) => {
    const s = setup();
    await s.start("self");
    await flush();
    s.calls[0].finish(result);
    await flush();
    expect(await s.status()).toMatchObject({ state: "failed", failure });
  });

  it("pi を動かす部品が例外を投げても、失敗として終える(実行中のまま残さない)", async () => {
    const s = setup();
    await s.start("self");
    await flush();
    s.calls[0].fail(new Error("boom"));
    await flush();
    expect(await s.status()).toMatchObject({ state: "failed", failure: "internal_error" });
  });

  it("実行中に同じ対象を押されたら実行中のものを返し、pi をもう一度は動かさない", async () => {
    const s = setup();
    await s.start("self");
    const again = await s.start("self");
    await flush();
    expect(again.status).toBe(202);
    expect((again.body as { run: PiUpdateRun }).run.runId).toBe("run-1");
    expect(s.calls).toHaveLength(1);
  });

  it("実行中に違う対象を押されたら断る", async () => {
    const s = setup();
    await s.start("self");
    expect(await s.start("extensions")).toEqual({ status: 409, body: { error: "busy" } });
    await flush();
    expect(s.calls).toHaveLength(1);
  });

  it("終わった後は、次の更新を始められる", async () => {
    const s = setup();
    await s.start("self");
    await flush();
    s.calls[0].finish({ kind: "exited", code: 1 });
    await flush();
    const next = await s.start("extensions");
    expect((next.body as { run: PiUpdateRun }).run).toMatchObject({ runId: "run-2", target: "extensions", state: "running", output: "" });
  });

  it("終わった後に届いた出力では、結果を書き換えない", async () => {
    const s = setup();
    await s.start("self");
    await flush();
    s.calls[0].output("done\n");
    s.calls[0].finish({ kind: "exited", code: 0 });
    await flush();
    s.calls[0].output("late\n");
    expect((await s.status())?.output).toBe("done");
  });

  it.each([undefined, "", "all", "self,extensions", "--force", "self --force"])("対象が %s なら断り、pi を動かさない", async (target) => {
    const s = setup();
    const res = await s.handle(request("POST", "/update", target === undefined ? {} : { target }));
    await flush();
    expect(res).toEqual({ status: 400, body: { error: "invalid_target" } });
    expect(s.calls).toHaveLength(0);
  });

  it("決めていない経路・メソッドは断る", async () => {
    const s = setup();
    expect((await s.handle(request("GET", "/"))).status).toBe(404);
    expect((await s.handle(request("DELETE", "/update"))).status).toBe(404);
    expect((await s.handle(request("POST", "/install", { target: "self" }))).status).toBe(404);
  });

  it.each<[string, Partial<ApiRequest>]>([
    ["別の PC から", { remoteAddress: "192.168.1.5" }],
    ["localhost 以外の Host", { headers: { host: "evil.example", "x-task-notify": "1" } }],
    ["別オリジンのページから", { headers: { host: "localhost:5173", origin: "https://evil.example", "x-task-notify": "1" } }],
    ["独自ヘッダーなし(フォーム送信など)", { headers: { host: "localhost:5173" } }],
  ])("%s の要求では更新を始めず、状態も返さない", async (_name, override) => {
    const s = setup();
    for (const method of ["POST", "GET"]) {
      const res = await s.handle({ ...request(method, "/update", { target: "self" }), ...override });
      expect(res.status).toBe(403);
      expect(res.body).not.toHaveProperty("run");
    }
    await flush();
    expect(s.calls).toHaveLength(0);
  });

  it("同じ入れ物を渡して作り直した API でも、実行中の更新が見え、2つ目を走らせない(dev サーバーの再読み込み)", async () => {
    const store: PiUpdateStore = { current: null };
    const finishes: Array<(r: PiCommandResult) => void> = [];
    const make = () => createPiUpdateApi({ store, runUpdate: () => new Promise((r) => { finishes.push(r); }), newId: () => `run-${finishes.length + 1}` });
    const first = make();
    await first(request("POST", "/update", { target: "self" }));
    await flush();
    const second = make();
    expect((await second(request("GET", "/update"))).body).toMatchObject({ run: { runId: "run-1", state: "running" } });
    expect(await second(request("POST", "/update", { target: "extensions" }))).toEqual({ status: 409, body: { error: "busy" } });
    await second(request("POST", "/update", { target: "self" }));
    await flush();
    expect(finishes).toHaveLength(1);
    // 古い API が走らせた更新が終われば、新しい API からも終わったと見える
    finishes[0]({ kind: "exited", code: 0 });
    await flush();
    expect((await second(request("GET", "/update"))).body).toMatchObject({ run: { runId: "run-1", state: "succeeded" } });
  });

  describe("ログ", () => {
    it("成功は info、失敗は error で、実行 ID・対象・成否・理由・時間だけを出す", async () => {
      const s = setup();
      await s.start("self");
      await flush();
      s.advance(500);
      s.calls[0].finish({ kind: "exited", code: 0 });
      await flush();
      await s.start("extensions");
      await flush();
      s.advance(300);
      s.calls[1].finish({ kind: "timeout" });
      await flush();
      expect(s.logs).toEqual([
        { level: "info", entry: { event: "pi_update_completed", runId: "run-1", target: "self", outcome: "success", durationMs: 500 } },
        { level: "error", entry: { event: "pi_update_completed", runId: "run-2", target: "extensions", outcome: "failure", failure: "timeout", durationMs: 300 } },
      ]);
    });

    it("pi の出力(パッケージ名・場所を含みうる)はログに出さない", async () => {
      const s = setup();
      await s.start("extensions");
      await flush();
      s.calls[0].output("Updated 1 package:\n  npm:secret-extension 1.0.0 -> 1.1.0\nLocation: /home/someone/.pi/agent\n");
      s.calls[0].finish({ kind: "exited", code: 1 });
      await flush();
      const logged = JSON.stringify(s.logs);
      expect(logged).not.toContain("secret-extension");
      expect(logged).not.toContain("/home/someone");
      expect(Object.keys(s.logs[0].entry).sort()).toEqual(["durationMs", "event", "failure", "outcome", "runId", "target"]);
    });

    it("ログを出せなくても、更新の結果は返す", async () => {
      const handle = createPiUpdateApi({
        runUpdate: async () => ({ kind: "exited", code: 0 }),
        logger: { info: vi.fn(() => { throw new Error("EPIPE"); }), error: vi.fn() },
      });
      await handle(request("POST", "/update", { target: "self" }));
      await flush();
      expect((await handle(request("GET", "/update"))).body).toMatchObject({ run: { state: "succeeded" } });
    });
  });
});
