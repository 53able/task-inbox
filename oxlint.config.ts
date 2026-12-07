// lint の設定。anti-slop の作者が勧める @cloudflare/oxlint-config を使う。
// 移行の途中: 違反のあるルールを一時的に無効にしている。ルールごとに、直して有効にするか、理由を書いて無効のままにする
import cloudflare from '@cloudflare/oxlint-config';
import { defineConfig } from 'oxlint';

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  ignorePatterns: cloudflare.ignorePatterns,
  rules: {
    // 1行で書いた if・for は波括弧なしを許す。複数行にわたる本体だけ波括弧を求める
    'curly': ['error', 'multi-line'],
    // null と undefined をまとめて調べる == null だけは許す
    'eqeqeq': ['error', 'always', { null: 'ignore' }],
    'quality/no-array-filter-map': 'off', // 3件
    'quality/no-conditional-empty-object-spread': 'off', // 14件
    'quality/no-object-parameters': 'off', // 3件
    'quality/no-unknown-returns': 'off', // 5件
    'quality/no-unsafe-dictionary-type': 'off', // 6件
    'typescript/no-explicit-any': 'off', // 2件
    'typescript/no-non-null-assertion': 'off', // 4件
    // 型情報を使うルール(件数は CI で確認)
    'typescript/no-misused-promises': 'off', // 3件
    'typescript/no-unnecessary-type-assertion': 'off', // 5件
    'typescript/no-unsafe-assignment': 'off', // 1件
    'typescript/no-unsafe-return': 'off', // 3件
    'typescript/no-unsafe-type-assertion': 'off', // 78件
    'typescript/use-unknown-in-catch-callback-variable': 'off', // 2件
    // 無効のまま: 補助関数を使う場所(テスト・組み立て関数)の近くに置く書き方を保つ。外へ出すと読む場所が離れる
    'unicorn/consistent-function-scoping': 'off',
  },
  overrides: [
    // 共有設定が TypeScript のファイルで有効にし直すため、ここで一時的に無効にする(1件)
    { files: ['**/*.ts'], rules: { 'typescript/only-throw-error': 'off' } },
    // 見えない文字・端末の制御列を取り除くための正規表現で、制御文字を意図して書いている
    { files: ['server/browser-agent/text.ts', 'server/pi-update/output.ts'], rules: { 'no-control-regex': 'off' } },
    // テストは壊れた入力をわざと作るため、二重アサーションを許す
    { files: ['**/*.test.ts'], rules: { 'quality/no-chained-type-assertions': 'off' } },
  ],
});
