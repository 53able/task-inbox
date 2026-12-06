// 利用者の方針(playbooks/*.md)をファイルから読む。ファイルに触れるのはここだけ(決まりは playbook.ts)。

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PlaybookUnreadableError } from "./errors.ts";
import { cleanPlaybook, PLAYBOOKS, type PlaybookName } from "./playbook.ts";

/** リポジトリの playbooks/(起動したフォルダに関係なく、このファイルの位置から決める) */
export const PLAYBOOK_DIR = fileURLToPath(new URL("../../playbooks/", import.meta.url));

/**
 * 方針を読む。`<name>.local.md`(利用者の手元だけ。git に入れない)があればそれを、なければ `<name>.md` を読む。
 * どちらもなければ空(方針なしで動く)。あるのに読めなければ PlaybookUnreadableError(黙って別の方針に切り替えない)。
 * 呼ぶたびに読むので、編集はサーバーを再起動せずに次の実行から効く
 */
export async function loadPlaybook(name: PlaybookName, dir = PLAYBOOK_DIR): Promise<string> {
  for (const file of [`${PLAYBOOKS[name]}.local.md`, `${PLAYBOOKS[name]}.md`]) {
    try {
      return cleanPlaybook(await readFile(path.join(dir, file), "utf8"));
    } catch (err) {
      // ないときだけ次の候補へ。読めない(権限など)ときは、黙って別の方針に切り替えずに失敗させる
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw new PlaybookUnreadableError(file);
    }
  }
  return "";
}

