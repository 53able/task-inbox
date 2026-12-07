import fs from "node:fs";
import pino from "pino";
import type { DestinationStream, Logger } from "pino";

export type NotificationLogger = Pick<Logger, "info" | "warn" | "error">;

/** 通知の取得結果を返し、ログを出せなかったことだけを別の出力先に知らせる。 */
export function reportNotificationLogFailure(): void {
  try {
    fs.write(2, "[task-inbox] notification fetch log write failed\n", () => {});
  } catch {
    // 標準エラーにも書けないときは、取得処理への伝播を避ける。
  }
}

function openStdout(limit: number) {
  try {
    const stat = fs.fstatSync(1);
    // POSIX のパイプは Node の非ブロッキング stdout を使い、終了時に読み手を待たない。
    if (process.platform !== "win32" && (stat.isFIFO() || stat.isSocket())) return process.stdout;
  } catch {
    // fd を調べられないときも、下のストリームで書き込み失敗を扱う。
  }
  return fs.createWriteStream("", { fd: 1, autoClose: false, highWaterMark: limit });
}

function stdoutDestination(): DestinationStream {
  const limit = 64 * 1024;
  const destination = openStdout(limit);
  let warned = false;
  const warnOnce = () => {
    if (warned) return;
    warned = true;
    reportNotificationLogFailure();
  };
  destination.on("error", warnOnce);
  return {
    write(line) {
      if (!destination.writable || destination.writableNeedDrain
        || destination.writableLength + Buffer.byteLength(line) > limit) {
        warnOnce();
        return;
      }
      destination.write(line);
    },
  };
}

const options = { base: { service: "task-inbox" }, level: "info" };
let stdoutLogger: NotificationLogger | undefined;

/** Vite のローカルサーバーで通知取得のイベントを標準出力に書く。 */
export function createNotificationLogger(destination?: DestinationStream): NotificationLogger {
  if (destination) return pino(options, destination);
  return stdoutLogger ??= pino(options, stdoutDestination());
}
