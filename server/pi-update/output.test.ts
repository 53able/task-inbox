import { describe, expect, it } from "vitest";
import { appendTail, toDisplayOutput } from "./output.ts";

describe("pi の出力を画面に出せる形にする", () => {
  it("上限を超えたら先頭から捨て、末尾を残す", () => {
    expect(appendTail("abc", "def", 4)).toBe("cdef");
    expect(appendTail("abc", "d", 10)).toBe("abcd");
  });

  it("上限で切ったときは、途中で切れた最初の行(色の断片を含む)を捨てる", () => {
    expect(appendTail("\u001b[32mold\u001b[39m\nline2\n", "line3\n", 14)).toBe("line2\nline3\n");
    expect(toDisplayOutput(appendTail("xx\u001b[32mok\u001b[39m\nline2", "", 12))).toBe("line2");
  });

  it("引数の記号が ? 以外の CSI、末尾で切れた CSI、終わりのない OSC も除く", () => {
    expect(toDisplayOutput("a\u001b[>0cb")).toBe("ab");
    expect(toDisplayOutput("done\u001b[3")).toBe("done");
    expect(toDisplayOutput("a\u001b]8;;https://example.com")).toBe("a");
    expect(toDisplayOutput("a\u001b]8;;https://example.com\u001b[32mb")).toBe("ab");
  });

  it("C1 の制御文字と、表示の向きを入れ替える文字を除く", () => {
    expect(toDisplayOutput("a\u009bb\u202ec\u2066d")).toBe("abcd");
  });

  it("空白で上書きして消した進捗は残さない", () => {
    expect(toDisplayOutput("50%\r   \rdone\n")).toBe("done");
    expect(toDisplayOutput("50%\r   \r\nnext")).toBe("next");
  });

  it("色などの制御文字を除く", () => {
    expect(toDisplayOutput("\u001b[32mpi is already up to date (v1.8.0)\u001b[39m\n")).toBe("pi is already up to date (v1.8.0)");
    expect(toDisplayOutput("\u001b]8;;https://example.com\u0007link\u001b]8;;\u0007 \u0007done")).toBe("link done");
  });

  it("行頭に戻って上書きされた進捗は、最後の内容だけを残す", () => {
    expect(toDisplayOutput("fetching 10%\rfetching 80%\rfetched\r\nUpdated\n")).toBe("fetched\nUpdated");
  });

  it("空行の連続は1つにまとめ、前後の空白を除く", () => {
    expect(toDisplayOutput("\n\na\n\n\n\nb  \n\n")).toBe("a\n\nb");
  });

  it("長すぎるときは末尾を残し、途中から始まる行は捨てる", () => {
    const out = toDisplayOutput("first line is long\nsecond\nthird", 14);
    expect(out).toBe("second\nthird");
  });

  it("改行のない長い出力は、末尾をそのまま残す", () => {
    expect(toDisplayOutput("abcdefghij", 4)).toBe("ghij");
  });
});
