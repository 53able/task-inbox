// `task-inbox` コマンドの入口。ビルド済みの画面と /api/browser・/api/pi を1つのプロセスで配信する。
// 通知の取得と Pi の更新の両方を組み立てるのは、ここと vite.config.ts だけ。

import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createBrowserAgentEndpoint } from "./browser-agent/assemble.ts";
import { createNotificationLogger } from "./browser-agent/logger.ts";
import { HELP, parseCliArgs } from "./cli-args.ts";
import { createAppHandler } from "./http/app-server.ts";
import { createPiUpdateEndpoint } from "./pi-update/assemble.ts";

function main(): void {
  const command = parseCliArgs(process.argv.slice(2));
  if (command.kind === "help") {
    process.stdout.write(HELP);
    return;
  }
  if (command.kind === "error") {
    process.stderr.write(`${command.message}\n\n${HELP}`);
    process.exit(2);
  }
  const { port } = command;

  // バンドル後は dist-server/cli.js から見た ../dist に画面がある
  const distDir = fileURLToPath(new URL("../dist", import.meta.url));
  if (!existsSync(join(distDir, "index.html"))) {
    process.stderr.write("画面のビルド(dist/index.html)が見つからない。pnpm build を実行してから起動する\n");
    process.exit(1);
  }

  const env = process.env;
  const handler = createAppHandler({
    distDir,
    apis: [
      createBrowserAgentEndpoint({ model: env.BROWSER_AGENT_MODEL || undefined, egoBin: env.EGO_BROWSER_BIN || undefined }),
      createPiUpdateEndpoint({ piBin: env.PI_BIN || undefined, logger: createNotificationLogger() }),
    ],
  });

  // ループバックだけで待ち受ける(API の guard も接続元をループバックに限る)。
  // localhost は IPv6(::1)に先に解決されることが多い。127.0.0.1 だけで待ち受けると、pnpm dev(::1)と同じポートで
  // 起動できてしまい、ブラウザが dev の画面に繋がっても気づけない。両方で待ち受け、どちらかが使用中なら起動しない
  const listen = (host: string) =>
    new Promise<void>((done, fail) => {
      const server = createServer(handler);
      const onListenError = (err: NodeJS.ErrnoException) => {
        // IPv6 を切った環境では ::1 を使えない。そのときは IPv4 だけで動かす
        if (host === "::1" && (err.code === "EADDRNOTAVAIL" || err.code === "EAFNOSUPPORT")) return done();
        fail(err);
      };
      server.once("error", onListenError);
      server.listen(port, host, () => {
        server.off("error", onListenError);
        // 起動した後のサーバーの失敗(ファイル記述子の不足など)は、黙って捨てずに理由を出して終わる
        server.on("error", (err: NodeJS.ErrnoException) => {
          process.stderr.write(`サーバーが止まった(${err.code ?? "unknown"})\n`);
          process.exit(1);
        });
        done();
      });
    });

  Promise.all([listen("127.0.0.1"), listen("::1")]).then(
    () => {
      process.stdout.write(`task-inbox: http://localhost:${port}/ で起動した(Ctrl+C で終了)\n`);
      // 待ち受けを閉じても、ブラウザの持続的な接続が残ると終わらないので、閉じずに終了する(慣例どおり 128 + シグナル番号)
      process.once("SIGINT", () => process.exit(130));
      process.once("SIGTERM", () => process.exit(143));
    },
    (err: NodeJS.ErrnoException) => {
      const reason = err.code === "EADDRINUSE"
        ? `ポート ${port} は使用中(pnpm dev が動いていないか確認する)。別の番号は --port で指定する`
        : `起動できない(${err.code ?? "unknown"})`;
      process.stderr.write(`${reason}\n`);
      process.exit(1);
    },
  );
}

main();
