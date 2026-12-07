# 取り込み元

- リポジトリ: https://github.com/dmmulroy/anti-slop
- コミット: 63dbb09(2026-11-20)
- 取り込んだもの: `src/` のうち、テスト(`*.test.ts`)と Effect 用のルール(`effect/`)を除いたもの。`LICENSE` も同梱する
- 取り込み元の動作確認は oxlint 1.78.0。このリポジトリでは oxlint・@oxlint/plugins 1.95.0 で動かしている

更新するときは、取り込み元の差分を読んでから手で反映する(このリポジトリでの変更を上書きしない)。
