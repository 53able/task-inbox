// 通知の取得の結果とエラー。ルーティング(api.ts)と実行(agent.ts)の両方が使う。

import type { AgentRunErrorCode } from "../../src/browser-fetch-contract.ts";

// 結果の形は画面と共有する契約に置く
export type { FetchResult, SiteStatus } from "../../src/browser-fetch-contract.ts";

/** エージェントが報告せずに終わった・道具を使いすぎた・時間切れ・モデルを呼べない */
export class AgentRunError extends Error {
  constructor(
    readonly code: AgentRunErrorCode,
    detail?: string,
  ) {
    super(detail ? `${code}: ${detail}` : code);
  }
}

/** 取得に使うモデルを決められない(Pi でログインしていない・指定のモデルがないなど) */
export class ModelUnavailableError extends Error {}

/** 利用者の方針(playbooks/*.md)があるのに読めない。黙って別の方針で動かさず、理由を出して止める */
export class PlaybookUnreadableError extends Error {}
