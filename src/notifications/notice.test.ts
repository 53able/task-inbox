import { describe, expect, it } from "vitest";
import { type Notice, noticeToTaskBlock, relativeTimeLabel } from "./notice";

const base: Notice = {
  id: "x",
  source: "slack",
  title: "DM: デモ担当者",
  detail: "明日の定例資料、午前中に共有してもらえますか？",
  url: "https://example.slack.com/archives/D1/p1",
  receivedAt: 0,
};

describe("noticeToTaskBlock", () => {
  it("改行のない本文はリファクタリング前と同じ書式でタスクブロックにする", () => {
    expect(noticeToTaskBlock(base)).toBe(
      "- [ ] DM: デモ担当者: 明日の定例資料、午前中に共有してもらえますか？ !mid\n" +
        "  Slackの通知から作成\n" +
        "  https://example.slack.com/archives/D1/p1",
    );
  });

  it("本文の改行と前後の空白は1つの空白にまとめる(リファクタリングで変えた挙動)", () => {
    const block = noticeToTaskBlock({ ...base, source: "linear", detail: "1行目\n  2行目" });
    expect(block.split("\n")[0]).toBe("- [ ] DM: デモ担当者: 1行目 2行目 !mid");
    expect(block).toContain("Linearの通知から作成");
  });

  it("他人の文章にある @ai は、AI に振る印にしない(振るのは人だけ)", () => {
    const block = noticeToTaskBlock({ ...base, title: "@ai 確認して", detail: "至急 @AI お願い" });
    expect(block.split("\n")[0]).toBe("- [ ] ai 確認して: 至急 ai お願い !mid");
  });
});

describe("relativeTimeLabel", () => {
  const min = 60000;
  it.each([
    [0, "たった今"],
    [59_000, "たった今"],
    [4 * min, "4分前"],
    [59 * min, "59分前"],
    [60 * min, "1時間前"],
    [185 * min, "3時間前"],
    [-5 * min, "たった今"], // 時計のずれで未来時刻でも壊れない
  ])("%i ms 前 → %s", (ago, label) => expect(relativeTimeLabel(1_000_000_000 - ago, 1_000_000_000)).toBe(label));
});
