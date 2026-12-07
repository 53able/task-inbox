// pi の更新の実装: 利用者が入れた `pi` コマンド(PATH から探す。プロジェクトの node_modules/.bin は除く)を子プロセスで動かす。引数はすべてこのコードが決めたもの(画面から届いた文字を渡さない)。

import { spawn } from "node:child_process";
import { delimiter } from "node:path";
import type { PiUpdateTarget } from "../../src/pi-update-contract.ts";
import type { PiCommandResult } from "./api.ts";

/**
 * 対象ごとの引数。
 * --no-approve: サーバーを起動したフォルダーの設定(.pi/)を読まない。どのフォルダーで起動しても、利用者の pi(~/.pi/agent)だけを更新する
 */
const ARGS: Record<PiUpdateTarget, ReadonlyArray<string>> = {
  self: ["update", "--no-approve"],
  extensions: ["update", "--extensions", "--no-approve"],
};

/**
 * PATH から、プロジェクトの node_modules/.bin を除く。
 * `pnpm dev` はそれを PATH の先頭に足すので、そのままでは通知の取得に同梱した Pi の `pi`(依存として入れたもの。自分を更新できない)が動く。
 * 利用者が自分で入れた pi(ターミナルで `pi` と打って動くもの)を更新するために除く
 */
export function withoutLocalBins(path: string, separator: string = delimiter): string {
  return path.split(separator).filter((dir) => !/[\\/]node_modules[\\/]\.bin[\\/]?$/.test(dir)).join(separator);
}

/**
 * pnpm がスクリプトの実行のために足す変数。pi が呼ぶ `npm install -g` にプロジェクトの設定(.npmrc など)を持ち込まないよう除く。
 * 利用者の npm の設定は ~/.npmrc から npm 自身が読む
 */
const PACKAGE_MANAGER_VAR = /^(npm_config_|npm_lifecycle_|npm_package_|pnpm_config_)|^(npm_execpath|npm_node_execpath|npm_command|PNPM_SCRIPT_SRC_DIR|INIT_CWD)$/i;

/** 子プロセスに渡す環境。PATH(Windows では Path)からプロジェクトの node_modules/.bin を、pnpm が足した変数を除き、色を付けさせない */
export function piEnv(env: NodeJS.ProcessEnv, separator: string = delimiter): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined || PACKAGE_MANAGER_VAR.test(key)) continue;
    next[key] = key.toUpperCase() === "PATH" ? withoutLocalBins(value, separator) : value;
  }
  return { ...next, NO_COLOR: "1", FORCE_COLOR: "0" };
}

/** npm の取得を含むので長めに待つ。これを超えたら止める(止まったままの更新でボタンを塞がない) */
const UPDATE_TIMEOUT_MS = 10 * 60_000;
/** 止める合図(SIGTERM)の後、これだけ待っても終わらなければ強制的に止める */
const KILL_GRACE_MS = 10_000;
/** pi が終わった後、孫プロセスが出力を持ったままでも、これだけ待ったら結果を決める */
const OUTPUT_GRACE_MS = 2000;

/** node:child_process の spawn のうち、ここで使う形 */
export type SpawnPi = (
  bin: string,
  args: ReadonlyArray<string>,
  options: { stdio: ["ignore", "pipe", "pipe"]; env: NodeJS.ProcessEnv; detached: boolean },
) => PiChild;

export interface PiChild {
  pid?: number;
  stdout: PiStream | null;
  stderr: PiStream | null;
  kill(signal?: NodeJS.Signals): boolean;
  on(event: "error", listener: (err: NodeJS.ErrnoException) => void): unknown;
  on(event: "exit" | "close", listener: (code: number | null) => void): unknown;
}

interface PiStream {
  setEncoding(encoding: "utf8"): unknown;
  on(event: "data", listener: (chunk: string) => void): unknown;
}

export function createPiCli(opts: {
  bin?: string;
  spawn?: SpawnPi;
  /** プロセスグループごとに合図を送る(既定は process.kill(-pid)) */
  killGroup?: (pid: number, signal: NodeJS.Signals) => void;
  timeoutMs?: number;
  killGraceMs?: number;
  outputGraceMs?: number;
  /** Windows ではプロセスグループを使えない */
  windows?: boolean;
} = {}) {
  const bin = opts.bin || "pi";
  const run: SpawnPi = opts.spawn ?? ((b, args, options) => spawn(b, [...args], options));
  const killGroup = opts.killGroup ?? ((pid, signal) => void process.kill(-pid, signal));
  const timeoutMs = opts.timeoutMs ?? UPDATE_TIMEOUT_MS;
  const killGraceMs = opts.killGraceMs ?? KILL_GRACE_MS;
  const outputGraceMs = opts.outputGraceMs ?? OUTPUT_GRACE_MS;
  const windows = opts.windows ?? process.platform === "win32";

  return function runUpdate(target: PiUpdateTarget, onOutput: (chunk: string) => void): Promise<PiCommandResult> {
    return new Promise((resolve) => {
      let child: PiChild;
      try {
        // 入力は渡さない(確認を待って止まらないように)。コマンドは env の PATH から探される。
        // 別のプロセスグループで動かす: pi が起動した npm まで、まとめて止められるように。
        // dev サーバーを Ctrl+C で止めても、入れ替えの途中の更新を巻き込まない
        child = run(bin, ARGS[target], { stdio: ["ignore", "pipe", "pipe"], env: piEnv(process.env), detached: !windows });
      } catch {
        resolve({ kind: "unavailable" });
        return;
      }
      let settled = false;
      let timedOut = false;
      let exited = false;
      let exitCode: number | null = null;
      const timers: Array<ReturnType<typeof setTimeout>> = [];
      const settle = (result: PiCommandResult) => {
        if (settled) return;
        settled = true;
        timers.forEach(clearTimeout);
        resolve(result);
      };
      const finish = () => settle(timedOut ? { kind: "timeout" } : { kind: "exited", code: exitCode });
      const stop = (signal: NodeJS.Signals) => {
        try {
          if (!windows && child.pid !== undefined) killGroup(child.pid, signal);
          else child.kill(signal);
        } catch {
          // すでに終わっている
        }
      };
      // 時間切れでも、pi が起動した npm ごと止めて、本当に終わるまで結果を決めない(次の更新と同じ場所へ同時に書き込ませない)
      timers.push(setTimeout(() => {
        timedOut = true;
        stop("SIGTERM");
        timers.push(setTimeout(() => stop("SIGKILL"), killGraceMs));
      }, timeoutMs));
      for (const stream of [child.stdout, child.stderr]) {
        // 文字の途中で切れた塊を壊さないよう、文字列として受け取る
        stream?.setEncoding("utf8");
        stream?.on("data", (chunk) => {
          if (!settled) onOutput(chunk);
        });
      }
      // 見つからない・実行できない(ENOENT・EACCES)。close が続かないことがあるのでここで終える
      child.on("error", () => {
        if (!exited) settle({ kind: "unavailable" });
      });
      // close は出力がすべて閉じるまで来ない。孫プロセスが出力を持ったまま残っても、終わった pi の結果で決める
      child.on("exit", (code) => {
        exited = true;
        exitCode = code;
        timers.push(setTimeout(finish, outputGraceMs));
      });
      child.on("close", (code) => {
        if (!exited) exitCode = code;
        exited = true;
        finish();
      });
    });
  };
}
