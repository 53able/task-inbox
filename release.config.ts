/**
 * semantic-release の設定。
 * main に入った Conventional Commits から次の版を決め、Git タグ（v1.2.3）と GitHub Release を作る。
 * package.json は private なので npm には公開しない（@semantic-release/npm は使わない）。
 * preset は conventionalcommits（`feat!:` を破壊的変更として扱える）。既定の angular は `!` を解釈しない。
 *
 * semantic-release は cosmiconfig 経由で TypeScript の JS API（transpileModule）を使ってこのファイルを読む。
 * TypeScript 7 にはこの API がないため、release ジョブでは TypeScript 6 を一緒に入れて実行する。
 */
import type { Options } from "semantic-release";

const config: Options = {
  branches: ["main"],
  plugins: [
    ["@semantic-release/commit-analyzer", { preset: "conventionalcommits" }],
    ["@semantic-release/release-notes-generator", { preset: "conventionalcommits" }],
    "@semantic-release/github",
  ],
};

export default config;
