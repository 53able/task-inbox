// ローカルサーバーの「Pi の更新」の API(/api/pi/update)を呼ぶ。

import type { PiUpdateStatusResponse, PiUpdateTarget } from "../pi-update-contract";
import { createLocalApiCaller } from "./local-api";
import type { Fetch } from "./local-api";

export interface PiUpdateApi {
  /** 最後の更新の状態(実行中か、終わったもの) */
  status(): Promise<PiUpdateStatusResponse>;
  /** 更新を始める。終わるのを待たずに、始めた更新の状態を返す */
  start(target: PiUpdateTarget): Promise<PiUpdateStatusResponse>;
}

export function createPiUpdateApi(fetchImpl?: Fetch): PiUpdateApi {
  const call = createLocalApiCaller("/api/pi", fetchImpl);
  // 本文は使わない(サーバーは本文付きの要求を断る)ので、対象はクエリで渡す
  return {
    status: () => call<PiUpdateStatusResponse>("GET", "/update"),
    start: (target) => call<PiUpdateStatusResponse>("POST", `/update?target=${encodeURIComponent(target)}`),
  };
}
