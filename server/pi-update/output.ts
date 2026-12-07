// pi が出した文字を画面に出せる形にする: 末尾だけを残し、色などの制御文字を除く。

/** 覚えておく生の出力の上限(文字数)。npm の出力は長くなりうるので、結果が書かれる末尾だけを残す */
export const RAW_LIMIT = 16_000;
/** 画面に返す出力の上限(文字数) */
export const OUTPUT_LIMIT = 8000;

/** 生の出力に続きを足し、上限を超えた分を先頭から捨てる。切ったときは、途中で切れた最初の行(制御文字の断片を含みうる)も捨てる */
export function appendTail(raw: string, chunk: string, limit = RAW_LIMIT): string {
  const next = raw + chunk;
  if (next.length <= limit) return next;
  const cut = next.slice(next.length - limit);
  const firstBreak = cut.indexOf("\n");
  return firstBreak === -1 ? cut : cut.slice(firstBreak + 1);
}

// CSI(色・カーソル移動。末尾で切れたものも)、OSC(タイトル・リンク。終わりの記号がないものも)、そのほかの2文字の ESC 列。
// pi は chalk で色を付け、npm は進捗を上書きする
const ANSI_RE = /\u001b\[[0-?]*[ -/]*(?:[@-~]|$)|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|\u001b[@-_]/g;
// 改行とタブ以外の制御文字(C0・DEL・C1)と、表示の向きを入れ替える文字(画面に出しても意味がなく、表示を崩す)
const CONTROL_RE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/**
 * 画面に返す文字にする。制御文字を除き、行頭への戻り(\r)で上書きされた進捗は最後の内容だけを残す。
 * 先頭が行の途中で切れていれば、その行を捨てる(途中から始まる行を見せない)
 */
export function toDisplayOutput(raw: string, limit = OUTPUT_LIMIT): string {
  const lines = raw
    .replaceAll(ANSI_RE, "")
    .replaceAll('\r\n', "\n")
    .split("\n")
    // 空白で上書きして消した進捗は消えたものとして扱う(最後に書かれた内容を残す)
    .map((line) => (line.split("\r").filter((part) => part !== "").at(-1) ?? "").replaceAll(CONTROL_RE, "").trimEnd());
  // 空行の連続は1つにまとめる
  const text = lines.filter((line, i) => line !== "" || lines[i - 1] !== "").join("\n").trim();
  if (text.length <= limit) return text;
  const tail = text.slice(text.length - limit);
  const firstBreak = tail.indexOf("\n");
  return firstBreak === -1 ? tail : tail.slice(firstBreak + 1);
}
