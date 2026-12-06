// パッケージの CLI(server/cli.ts)を Node で動く1つの JS にまとめる設定。画面のビルドは vite.config.ts が担う(`--config` で指定するので、こちらでは vite.config.ts を読まない)。
// Node は node_modules 以下の .ts を型除去で実行しないため、インストール先で動くように JS にしておく。
// SSR ビルドは node_modules の依存(Pi SDK・pino・sirv など)を外部のまま残し、インストール時に入ったものを読む。

import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  build: {
    ssr: "server/cli.ts",
    outDir: "dist-server",
    emptyOutDir: true,
    target: "node22",
    minify: false,
    rolldownOptions: {
      output: { entryFileNames: "cli.js", banner: "#!/usr/bin/env node" },
    },
  },
});
