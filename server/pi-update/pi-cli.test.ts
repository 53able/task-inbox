import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPiCli, piEnv, withoutLocalBins } from "./pi-cli.ts";
import type { PiChild, SpawnPi } from "./pi-cli.ts";

/** にせの子プロセス。出力と終わり方をテストから決める */
function fakeSpawn() {
  const spawned: Array<{ bin: string; args: ReadonlyArray<string>; options: Parameters<SpawnPi>[2]; child: EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; kill: ReturnType<typeof vi.fn>; pid: number | undefined } }> = [];
  const spawn: SpawnPi = (bin, args, options) => {
    const stream = () => Object.assign(new EventEmitter(), { setEncoding: vi.fn() });
    const child = Object.assign(new EventEmitter(), { stdout: stream(), stderr: stream(), kill: vi.fn(() => true), pid: undefined as number | undefined });
    spawned.push({ bin, args, options, child });
    return child as unknown as PiChild;
  };
  return { spawn, spawned };
}

afterEach(() => vi.useRealTimers());

describe("pi コマンドで更新する", () => {
  it("pi 本体は `pi update`、拡張は `pi update --extensions` を、起動フォルダーの設定を読まずに動かす", async () => {
    const f = fakeSpawn();
    const run = createPiCli({ spawn: f.spawn });
    void run("self", () => {});
    void run("extensions", () => {});
    expect(f.spawned.map((s) => [s.bin, ...s.args])).toEqual([
      ["pi", "update", "--no-approve"],
      ["pi", "update", "--extensions", "--no-approve"],
    ]);
  });

  it("入力は渡さず(確認待ちで止まらない)、色を付けさせない", () => {
    const f = fakeSpawn();
    void createPiCli({ spawn: f.spawn })("self", () => {});
    expect(f.spawned[0].options.stdio).toEqual(["ignore", "pipe", "pipe"]);
    expect(f.spawned[0].options.env).toMatchObject({ NO_COLOR: "1", FORCE_COLOR: "0" });
  });

  it("別のプロセスグループで動かす(Windows を除く)", () => {
    const f = fakeSpawn();
    void createPiCli({ spawn: f.spawn, windows: false })("self", () => {});
    void createPiCli({ spawn: f.spawn, windows: true })("self", () => {});
    expect(f.spawned.map((s) => s.options.detached)).toEqual([true, false]);
  });

  it("pnpm が足した変数(npm_config_* など)は渡さない", () => {
    const env = piEnv({ PATH: "/usr/bin", HOME: "/home/x", npm_config_registry: "https://registry.example", npm_execpath: "/x/pnpm.cjs", npm_lifecycle_event: "dev", npm_package_name: "task-inbox", INIT_CWD: "/work/app" }, ":");
    expect(env).toEqual({ PATH: "/usr/bin", HOME: "/home/x", NO_COLOR: "1", FORCE_COLOR: "0" });
  });

  it("PATH からプロジェクトの node_modules/.bin を除く(pnpm dev が足す、同梱の Pi の pi を動かさない)", () => {
    expect(withoutLocalBins("/work/app/node_modules/.bin:/work/app/node_modules/.pnpm/node_modules/.bin/:/usr/local/bin:/usr/bin", ":")).toBe("/usr/local/bin:/usr/bin");
    expect(withoutLocalBins(String.raw`C:\app\node_modules\.bin;C:\nodejs`, ";")).toBe(String.raw`C:\nodejs`);
    // 名前が似ているだけのフォルダーは残す
    expect(withoutLocalBins("/opt/node_modules/.bin-tools:/opt/my.bin:/usr/bin", ":")).toBe("/opt/node_modules/.bin-tools:/opt/my.bin:/usr/bin");
  });

  it("子プロセスの環境は、PATH(大文字小文字を問わない)だけを書き換え、ほかは引き継ぐ", () => {
    expect(piEnv({ PATH: "/a/node_modules/.bin:/usr/bin", HOME: "/home/x" }, ":")).toEqual({ PATH: "/usr/bin", HOME: "/home/x", NO_COLOR: "1", FORCE_COLOR: "0" });
    expect(piEnv({ Path: String.raw`C:\a\node_modules\.bin;C:\nodejs` }, ";").Path).toBe(String.raw`C:\nodejs`);
  });

  it("起動するときの PATH に node_modules/.bin を残さない", () => {
    const f = fakeSpawn();
    const before = process.env.PATH;
    process.env.PATH = `/work/app/node_modules/.bin${before ? `:${before}` : ""}`;
    try {
      void createPiCli({ spawn: f.spawn })("self", () => {});
    } finally {
      process.env.PATH = before;
    }
    expect(f.spawned[0].options.env.PATH ?? "").not.toMatch(/node_modules\/\.bin(:|$)/);
  });

  it("pi の場所を指定できる。空なら PATH の pi を使う", () => {
    const f = fakeSpawn();
    void createPiCli({ spawn: f.spawn, bin: "/opt/pi/bin/pi" })("self", () => {});
    void createPiCli({ spawn: f.spawn, bin: "" })("self", () => {});
    expect(f.spawned.map((s) => s.bin)).toEqual(["/opt/pi/bin/pi", "pi"]);
  });

  it("標準出力と標準エラーの両方を届け、終了コードを返す", async () => {
    const f = fakeSpawn();
    const chunks: Array<string> = [];
    const result = createPiCli({ spawn: f.spawn })("self", (c) => chunks.push(c));
    const { child } = f.spawned[0];
    child.stdout.emit("data", "Updating pi...\n");
    child.stderr.emit("data", "Error: npm failed\n");
    child.emit("close", 1);
    expect(await result).toEqual({ kind: "exited", code: 1 });
    expect(chunks).toEqual(["Updating pi...\n", "Error: npm failed\n"]);
  });

  it("pi が見つからなければ unavailable を返す", async () => {
    const f = fakeSpawn();
    const result = createPiCli({ spawn: f.spawn })("self", () => {});
    f.spawned[0].child.emit("error", Object.assign(new Error("spawn pi ENOENT"), { code: "ENOENT" }));
    expect(await result).toEqual({ kind: "unavailable" });
  });

  it("起動そのものが例外を投げても unavailable を返す", async () => {
    const run = createPiCli({ spawn: () => { throw new Error("EACCES"); } });
    expect(await run("self", () => {})).toEqual({ kind: "unavailable" });
  });

  it("時間内に終わらなければ、pi が起動した npm ごと(プロセスグループに)止める合図を送り、本当に終わってから timeout を返す", async () => {
    vi.useFakeTimers();
    const f = fakeSpawn();
    const killGroup = vi.fn();
    let settled = false;
    const result = createPiCli({ spawn: f.spawn, killGroup, timeoutMs: 1000, windows: false })("self", () => {});
    void result.then(() => (settled = true));
    const { child } = f.spawned[0];
    child.pid = 4321;
    await vi.advanceTimersByTimeAsync(1000);
    expect(killGroup).toHaveBeenCalledWith(4321, "SIGTERM");
    // 止まるまでは結果を決めない(次の更新を重ねさせない)
    expect(settled).toBe(false);
    child.emit("exit", null);
    child.emit("close", null);
    expect(await result).toEqual({ kind: "timeout" });
  });

  it("止める合図の後も終わらなければ、強制的に止める", async () => {
    vi.useFakeTimers();
    const f = fakeSpawn();
    const killGroup = vi.fn();
    void createPiCli({ spawn: f.spawn, killGroup, timeoutMs: 1000, killGraceMs: 500, windows: false })("self", () => {});
    f.spawned[0].child.pid = 4321;
    await vi.advanceTimersByTimeAsync(1500);
    expect(killGroup.mock.calls).toEqual([[4321, "SIGTERM"], [4321, "SIGKILL"]]);
  });

  it("Windows では子プロセスだけに合図を送る", async () => {
    vi.useFakeTimers();
    const f = fakeSpawn();
    const killGroup = vi.fn();
    void createPiCli({ spawn: f.spawn, killGroup, timeoutMs: 1000, windows: true })("self", () => {});
    f.spawned[0].child.pid = 4321;
    await vi.advanceTimersByTimeAsync(1000);
    expect(killGroup).not.toHaveBeenCalled();
    expect(f.spawned[0].child.kill).toHaveBeenCalledWith("SIGTERM");
  });

  it("pi が終わった後、孫プロセスが出力を閉じなくても、少し待って pi の終了コードで決める", async () => {
    vi.useFakeTimers();
    const f = fakeSpawn();
    const chunks: Array<string> = [];
    const result = createPiCli({ spawn: f.spawn, outputGraceMs: 200 })("self", (c) => chunks.push(c));
    const { child } = f.spawned[0];
    child.emit("exit", 0);
    child.stdout.emit("data", "tail\n");
    await vi.advanceTimersByTimeAsync(200);
    expect(await result).toEqual({ kind: "exited", code: 0 });
    // 結果を決めた後の出力は届けない
    child.stdout.emit("data", "late\n");
    expect(chunks).toEqual(["tail\n"]);
  });

  it("終わった後に error が届いても、結果を unavailable に変えない", async () => {
    const f = fakeSpawn();
    const result = createPiCli({ spawn: f.spawn })("self", () => {});
    const { child } = f.spawned[0];
    child.emit("exit", 1);
    child.emit("error", new Error("EPIPE"));
    child.emit("close", 1);
    expect(await result).toEqual({ kind: "exited", code: 1 });
  });

  it("時間内に終われば、後から止めない", async () => {
    vi.useFakeTimers();
    const f = fakeSpawn();
    const result = createPiCli({ spawn: f.spawn, timeoutMs: 1000 })("self", () => {});
    f.spawned[0].child.emit("close", 0);
    expect(await result).toEqual({ kind: "exited", code: 0 });
    await vi.advanceTimersByTimeAsync(5000);
    expect(f.spawned[0].child.kill).not.toHaveBeenCalled();
  });
});
