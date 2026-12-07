// Pi の更新の API(/api/pi/*)。画面のボタンを受けて `pi update` を1回走らせ、状態を返す。HTTP サーバーの種類にも子プロセスにも依存しない。
// 更新は数十秒〜数分かかるので、要求はすぐに返し、画面は GET で状態を確かめる(待っている間も他の操作を止めない)。

import type { PiUpdateErrorCode, PiUpdateFailure, PiUpdateRun, PiUpdateStatusResponse, PiUpdateTarget } from "../../src/pi-update-contract.ts";
import { guard, json } from "../http/local-guard.ts";
import type { ApiRequest, ApiResponse } from "../http/local-guard.ts";
import { appendTail, toDisplayOutput } from "./output.ts";

export const PI_API_PREFIX = "/api/pi";

/** pi コマンドの終わり方。exited の code は終了コード(シグナルで止まったら null) */
export type PiCommandResult = { kind: "exited"; code: number | null } | { kind: "unavailable" } | { kind: "timeout" };

/** ログに出す項目。実行 ID・対象・時間・決まった成否とエラー名だけ(pi の出力は出さない) */
export interface PiUpdateLogEntry {
  event: "pi_update_completed";
  runId: string;
  target: PiUpdateTarget;
  outcome: "success" | "failure";
  failure?: PiUpdateFailure;
  durationMs: number;
}

export interface PiUpdateLogger {
  info(entry: PiUpdateLogEntry): void;
  error(entry: PiUpdateLogEntry): void;
}

/** 1回分の更新の状態(サーバーの中だけで使う。生の出力を持つ) */
export interface PiUpdateRunState {
  runId: string;
  target: PiUpdateTarget;
  state: PiUpdateRun["state"];
  failure?: PiUpdateFailure;
  startedAt: number;
  durationMs?: number;
  raw: string;
}

/**
 * 最後の1回を入れておく場所。API を作り直しても(dev サーバーが設定を読み直したときなど)同じ場所を渡せば、
 * 実行中の更新を見失わず、同時に2つ走らせない
 */
export interface PiUpdateStore {
  current: PiUpdateRunState | null;
}

export interface PiUpdateDeps {
  store?: PiUpdateStore;
  /** pi の更新を1回走らせる。出力は届くたびに onOutput に渡す。失敗も結果として返す(投げない) */
  runUpdate: (target: PiUpdateTarget, onOutput: (chunk: string) => void) => Promise<PiCommandResult>;
  logger?: PiUpdateLogger;
  /** 現在時刻(エポックミリ秒) */
  now?: () => number;
  newId?: () => string;
}

const TARGETS: ReadonlySet<string> = new Set<PiUpdateTarget>(["self", "extensions"]);
const isTarget = (value: string | undefined): value is PiUpdateTarget => value !== undefined && TARGETS.has(value);

type Run = PiUpdateRunState;

function failureOf(result: PiCommandResult): PiUpdateFailure | undefined {
  if (result.kind === "unavailable") return "pi_unavailable";
  if (result.kind === "timeout") return "timeout";
  return result.code === 0 ? undefined : "exit_nonzero";
}

export function createPiUpdateApi(deps: PiUpdateDeps) {
  const now = deps.now ?? Date.now;
  const newId = deps.newId ?? (() => crypto.randomUUID());
  /** 最後の1回(実行中か、終わったもの)。状態を持つのは store だけ。同時に走る更新は1つ(pi 本体と拡張の入れ替えを重ねない) */
  const store: PiUpdateStore = deps.store ?? { current: null };

  const snapshot = (run: Run): PiUpdateRun => ({
    runId: run.runId,
    target: run.target,
    state: run.state,
    ...(run.failure ? { failure: run.failure } : {}),
    startedAt: run.startedAt,
    ...(run.durationMs !== undefined ? { durationMs: run.durationMs } : {}),
    output: toDisplayOutput(run.raw),
  });
  const status = (): PiUpdateStatusResponse => ({ run: store.current ? snapshot(store.current) : null });

  function log(run: Run): void {
    const entry: PiUpdateLogEntry = {
      event: "pi_update_completed",
      runId: run.runId,
      target: run.target,
      outcome: run.failure ? "failure" : "success",
      ...(run.failure ? { failure: run.failure } : {}),
      durationMs: run.durationMs ?? 0,
    };
    try {
      if (run.failure) deps.logger?.error(entry);
      else deps.logger?.info(entry);
    } catch {
      // ログを出せなくても更新の結果は返す
    }
  }

  function start(target: PiUpdateTarget): void {
    const run: Run = { runId: newId(), target, state: "running", startedAt: now(), raw: "" };
    store.current = run;
    const finish = (failure: PiUpdateFailure | undefined) => {
      run.failure = failure;
      run.state = failure ? "failed" : "succeeded";
      run.durationMs = Math.max(0, Math.round(now() - run.startedAt));
      log(run);
    };
    // 終わるのを待たずに返す。結果は run に書き、GET で読む
    void Promise.resolve()
      .then(() => deps.runUpdate(target, (chunk) => {
        // 終わった後に届いた出力は足さない(終わった結果を書き換えない)
        if (run.state === "running") run.raw = appendTail(run.raw, chunk);
      }))
      .then((result) => finish(failureOf(result)), () => finish("internal_error"));
  }

  return async function handle(req: ApiRequest): Promise<ApiResponse> {
    const denied = guard(req);
    if (denied) return denied;
    switch (`${req.method} ${req.path}`) {
      case "GET /update":
        return json(200, status());
      case "POST /update": {
        const target = req.query.target;
        if (!isTarget(target)) return json(400, { error: "invalid_target" satisfies PiUpdateErrorCode });
        const current = store.current;
        if (current?.state === "running") {
          // 同じ対象をもう一度押されたら実行中のものを返す。違う対象は断る(押したものと違う更新を返さない)
          if (current.target !== target) return json(409, { error: "busy" satisfies PiUpdateErrorCode });
          return json(202, status());
        }
        start(target);
        return json(202, status());
      }
      default:
        return json(404, { error: "not_found" satisfies PiUpdateErrorCode });
    }
  };
}
