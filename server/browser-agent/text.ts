// ページ由来の文字列から見えない文字を除く。通知の件名・要点(to-notice.ts)とサーバーのログ(api.ts)で使う。

/** 制御文字・書字方向の制御・幅のない文字・タグ文字 */
const INVISIBLE_RE = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]|[\u{e0000}-\u{e007f}]/gu;

/** 見えない文字を空白に置き換える */
export const replaceInvisible = (s: string) => s.replaceAll(INVISIBLE_RE, " ");
