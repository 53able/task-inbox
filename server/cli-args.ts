// `task-inbox` コマンドの引数の解釈。起動(副作用)と分けてテストできるようにする。

import { parseArgs } from "node:util";

/** 既定は Vite の開発サーバーと同じ番号。localStorage はオリジン(ポートを含む)ごとなので、dev で書いたタスクをそのまま開ける */
export const DEFAULT_PORT = 5173;

export const HELP = `使い方: task-inbox [--port <番号>]

ビルド済みのタスク通知の画面とローカル API を http://localhost:<番号>/ で配信する。

  --port <番号>  待ち受けるポート(既定: ${DEFAULT_PORT})
  -h, --help     この説明を表示する

環境変数:
  BROWSER_AGENT_MODEL  通知の取得に使うモデル(例: anthropic/claude-haiku-5-5)
  EGO_BROWSER_BIN      ego lite のコマンドの場所(PATH にない場合)
  PI_BIN               pi コマンドの場所(PATH にない場合)
`;

export type CliCommand =
  | { kind: "help" }
  | { kind: "run"; port: number }
  | { kind: "error"; message: string };

/** 先頭の 0 や符号・小数は受け付けない(どのポートを指したつもりか曖昧になるため) */
function parsePort(raw: string): number | null {
  if (!/^[1-9]\d{0,4}$/.test(raw)) return null;
  const port = Number(raw);
  return port <= 65535 ? port : null;
}

export function parseCliArgs(argv: readonly string[]): CliCommand {
  let values: { port?: string; help?: boolean };
  try {
    ({ values } = parseArgs({ args: [...argv], options: { port: { type: "string" }, help: { type: "boolean", short: "h" } }, strict: true, allowPositionals: false }));
  } catch (err) {
    return { kind: "error", message: err instanceof Error ? err.message : String(err) };
  }
  if (values.help) return { kind: "help" };
  if (values.port === undefined) return { kind: "run", port: DEFAULT_PORT };
  const port = parsePort(values.port);
  return port === null ? { kind: "error", message: `--port には 1〜65535 の数を指定する: ${values.port}` } : { kind: "run", port };
}
