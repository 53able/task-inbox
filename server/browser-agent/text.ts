// ページ由来の文字列を整える。通知の件名・要点(to-notice.ts)、下調べのノート(brief.ts)、サーバーのログ(api.ts)で使う。

/** 制御文字・書字方向の制御・幅のない文字・タグ文字 */
const INVISIBLE_RE = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]|[\u{e0000}-\u{e007f}]/gu;

/** 見えない文字を空白に置き換える */
export const replaceInvisible = (s: string) => s.replace(INVISIBLE_RE, " ");

/**
 * URL らしい部分。ページ由来の文字列に URL を残さない(ページの文章に誘導されて、偽のリンクを文書に書かせない)。
 * 単語の境界は求めない(「xhttps://…」も、タスク側のリンク抽出 src/tasks.ts の URL_RE は拾うため)。
 * g 付きなので replace だけに使う(test・exec では lastIndex が残る)
 */
export const URL_LIKE_RE = /(?:https?|ftp|javascript|data|file|vbscript):\/*\S*|www\.\S+/gi;
