# AGENTS.md

AI エージェント(Claude Code・Codex・Cursor など)向けの作業ガイド。使い方と機能の説明は README.md にある。ここには、コードを読んでも分からない決まりと、作業でつまずきやすい点だけを書く。

## コマンド

```sh
pnpm install
pnpm test     # vitest。DOM を使うテストはファイル先頭の `// @vitest-environment happy-dom`
pnpm build    # src と server/設定ファイルの型チェック(tsconfig.json・tsconfig.node.json)→ vite build
pnpm dev      # http://localhost:5173。通知の取得(/api/browser/*)と Pi の更新(/api/pi/*)は dev か preview でだけ動く
```

- 完了と言う前に `pnpm test` と `pnpm build` の両方を通す。CI(`.github/workflows/release.yml`)も同じ2つを実行する
- テストだけでは server 側の型エラーを見落とす。`pnpm build` か `pnpm exec tsc --noEmit -p tsconfig.node.json` まで実行する

## 構成と依存の向き

- `src/tasks.ts`・`src/briefs.ts`(下調べのユースケース)・`src/notifications/` は内側。DOM・通信・保存・外部パッケージに依存しない(`src/architecture.test.ts` が検査する)。外側に求める口は `src/notifications/ports.ts`(下調べは `src/briefs.ts` の `BriefDeps`)に置く
- `src/browser-fetch-contract.ts`(通知の取得)・`src/pi-update-contract.ts`(Pi の更新)は画面とローカルサーバーの API 契約。型だけを置き、実行時のコードを持たない
- `server/browser-agent/`(通知の取得)と `server/pi-update/`(Pi の更新)は互いを読み込まない。両方を組み立てるのは `vite.config.ts` だけ。子プロセスに触れるのは `server/pi-update/pi-cli.ts` だけで、状態と決まりは `server/pi-update/api.ts` に置く
- `server/browser-agent/vite-plugin.ts` は組み立てだけを担う(Pi・ego lite の具体実装を選んで渡す)。決まりは、Pi なしでテストできるモジュールに置く(モデルの選び方・形式の検査・一覧の作り方は `server/browser-agent/models.ts`)
- サイトごとの URL・ボタン・読み始めの行は `server/browser-agent/sites.ts` の表だけで決める。サイトを足すときは `docs/add-site-gamebook.md` の手順に沿う

## 守ること

### ログと診断に出してよいもの

- ログ(pino、`server/browser-agent/api.ts` の `logFetch`)に出すのは、実行 ID・件数・時間・決まった成否とエラーコードだけ。モデル名・ページの本文・通知の内容・ヘッダー・任意の診断属性は出さない。`api.test.ts` のプライバシーのテストが検査する
- 診断の履歴は `diagnostics.ts` の `copySiteDiagnostic` の許可リストを通す。モデル名は Pi に同梱された公開モデル(`copyAiModel`)だけを残す
- 新しい項目を足すときは、許可リスト・ログ・テストを一緒に直す
- 下調べのログ(`api.ts` の `logBrief`)も同じ。タスクのリンク・ページの本文・ノートは出さない(`brief.test.ts` が検査する)
- Pi の更新のログ(`server/pi-update/api.ts` の `PiUpdateLogEntry`)も同じ。pi の出力(パッケージ名・ローカルのパスを含みうる)は画面への応答にだけ載せ、ログには出さない

### AI に渡す道具とローカル API

- AI ができるのは、決まったページを開く・読む・スクロール・報告だけ。クリック・文字入力・任意の URL・ページ内のスクリプト実行は渡さない。ページの内容は信用できないデータとして扱う(`tools.ts` の `describeView`)
- 下調べ(`server/browser-agent/brief.ts`)では、AI に道具を渡さない。タスクのリンクを開いて読むのはコード(`Browser.openLink`)で、開けるのは `sites.ts` の `isAllowedUrl` を通るそのサイトの https の URL だけ。AI は読んだ本文から要点を書くだけ(`architecture.test.ts` が検査する)
- 下調べの依頼(タスクの `依頼:` 行)はクエリで送る(本文付きの要求は受け付けないため)。300 文字を超えたら切らずに断る。依頼もログに出さない。依頼は AI への指示文で、ページの囲い(`describeView`)の外・前に置く
- 利用者の方針(`playbooks/*.md`)は好みだけを変える。安全の決まり(「守ること」)はコードの指示文に残し、方針より後ろに置く(`playbook.test.ts` が検査する)。方針のファイルを読むのは `playbook-file.ts` だけで、読むファイル名は `playbook.ts` の表だけで決める
- 通知の AI の提案(`suggestion`・`priority`)は表示とタスク化の優先度の初期値にだけ使う。通知を隠す・並べ替える・自動でタスクにすることには使わない(提案が外れたときに取りこぼさない)
- AI が文書に書けるのは `AI:` 行の追記だけ。書くのは画面のエディタ(`editor.ts` の `appendAiNote`)で、サーバーは文書に触れない。人が書いた行を AI に書き換えさせない
- `/api/*` はすべて `server/http/local-guard.ts` の `guard` を通す(ループバック・localhost の Host・同一オリジン・`X-Task-Notify` ヘッダー)。本文付きの要求は受け付けない
- `ego-browser.ts` のスクリプトに埋める値は、コードが決めたものか `JSON.stringify` したものだけにする
- `pi` コマンドに渡す引数は `server/pi-update/pi-cli.ts` の表だけで決める。画面から届いた文字を引数に入れない(受け付けるのは `target=self|extensions` だけ)

### 画面

- 設定の切り替えはモードレスにする。選んだ時点で保存し、確認・保存ボタンを置かない(`src/ui/site-picker.ts`・`src/ui/model-picker.ts`)
- 保存した設定が使えなくなっても、黙って別の値に切り替えない。理由を出し、操作を止める
- localStorage は `src/storage.ts` の `createSafeStorage` で包む(読めない・書けない環境でも例外を投げない)

## 変更するときの注意

- ブラウザ操作の固定の待ち時間(`ego-browser.ts` の `waitForTimeout`)を縮めるときは、変更前後でサイトごとの本文の文字数・リンク数を実測して比べる。「文字数が一定時間変わらなければ描画完了」とみなす待ちは、カレンダーと Notion で本文が 1/3〜1/4 に減ったため採っていない
- 「Pi を更新」を実際に動かすと、利用者の PC に入っている pi(全体に入れたもの)が書き換わる。動作確認は `PI_BIN` に代わりのスクリプトを指定して行い、本物の pi で試すときは利用者の了承を得る
- 通知の取得を実際に動かすと、読んだページの内容(他人のメッセージを含む)が AI のプロバイダーに送られる。動作確認で取得するときは、利用者の了承を得てから行い、サイトを絞る
- vite.config.ts とそこから読み込むファイル(server/ 以下)を変えると、dev サーバーは設定を読み直して再起動する。同じプロジェクトの dev サーバーをもう1つ起動するには `vite --port <番号> --strictPort --bypass-lock` が必要
- コメント・テスト名・画面の文言は日本語で書く。コメントには「なぜそうするか」を書く

## コミットと PR

- コミットメッセージは Conventional Commits(`feat:`・`fix:`・`perf:`・`docs:` など)。semantic-release が main のコミットから版を決める(`feat` は minor、`fix`・`perf` は patch)
- squash マージでは PR タイトルがコミットメッセージになることがあるため、PR タイトルも Conventional Commits の形式にする
- 差分・コミットメッセージ・PR 本文に、利用者のワークスペース ID・通知の内容・個人名・メールアドレス・ローカルのパスを入れない。テストの ID は架空の値(例: `T0123ABCD`)を使う
- `.omc/` や `.env*.local` はコミットしない(`.gitignore` 済み)
