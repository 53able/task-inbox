/**
 * semantic-release の設定。
 * main に入った Conventional Commits から次の版を決め、Git タグ（v1.2.3）と GitHub Release を作る。
 * npm には公開しない。@semantic-release/npm は npmPublish: false で使い、作業ツリーの package.json に版を書いて
 * `npm pack` した tarball を GitHub Release に添付する（リポジトリへは書き戻さない）。
 * 利用者は添付の tarball を `npm i -g` で入れ、`task-inbox` コマンドで起動する。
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
    ["@semantic-release/npm", { npmPublish: false, tarballDir: "release" }],
    ["@semantic-release/github", { assets: [{ path: "release/*.tgz", label: "npm パッケージ(npm i -g で入れる)" }] }],
  ],
};

export default config;
