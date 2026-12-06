// 「Pi の更新」の API(/api/pi/update)の契約: 実行の状態とエラー名。画面(src)とローカルサーバー(server)の両方が使う。
// 型だけを置く(実行時のコードを持たない)。何も読み込まない。通知の取得(browser-fetch-contract)とは別の理由で変わるので分けている。

/** 更新する対象。self は pi 本体(`pi update`)、extensions は pi に入れた拡張(`pi update --extensions`) */
export type PiUpdateTarget = "self" | "extensions";

/**
 * 更新が失敗した理由。
 * - pi_unavailable: pi コマンドが見つからない・起動できない
 * - exit_nonzero: pi が失敗として終わった(理由は output にある)
 * - timeout: 時間内に終わらなかったので止めた
 */
export type PiUpdateFailure = "pi_unavailable" | "exit_nonzero" | "timeout" | "internal_error";

/** 1回分の更新。サーバーが動いている間だけ、最後の1回を覚えている */
export interface PiUpdateRun {
  runId: string;
  target: PiUpdateTarget;
  state: "running" | "succeeded" | "failed";
  /** state が failed のときだけ */
  failure?: PiUpdateFailure;
  /** 始めた時刻(エポックミリ秒) */
  startedAt: number;
  /** 終わったときだけ。かかった時間(ミリ秒) */
  durationMs?: number;
  /** pi が出した文字の末尾(色などの制御文字を除いたもの)。実行中は途中まで */
  output: string;
}

/** GET /api/pi/update・POST /api/pi/update の応答。まだ1回も更新していなければ run は null */
export interface PiUpdateStatusResponse {
  run: PiUpdateRun | null;
}

/**
 * 画面が受け取りうるエラー名。
 * - 要求の誤り(invalid_target・busy・not_found)
 * - 共通部品(server/http)の防御・変換が返すもの(forbidden_*・missing_client_header・body_not_accepted・internal_error)
 * - 画面側で作るもの(src/adapters/local-api.ts の unavailable・unknown)
 */
export type PiUpdateErrorCode =
  | "invalid_target"
  | "busy"
  | "not_found"
  | "forbidden_remote"
  | "forbidden_host"
  | "forbidden_origin"
  | "missing_client_header"
  | "body_not_accepted"
  | "internal_error"
  | "unavailable"
  | "unknown";
