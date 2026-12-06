// @vitest-environment happy-dom
import { undo } from "@codemirror/commands";
import { describe, expect, it } from "vitest";
import { appendAiNote, createEditor } from "./editor";
import { parseTasks, taskKey } from "./tasks";

const SLACK = "https://app.slack.com/client/T0123ABCD/C0123ABCD";

describe("エディタへの AI ノートの書き足し", () => {
  it("1回の変更として入り、取り消しで元に戻る(確認は挟まない)", () => {
    const doc = `- [ ] 返事 @ai ${SLACK}\n- [ ] 次\n`;
    const view = createEditor(document.createElement("div"), doc, () => {});
    const key = taskKey(parseTasks(doc)[0], SLACK);
    expect(appendAiNote(view, key, ["要点", "判断が必要: 誰が返すか"])).toBe(true);
    expect(view.state.doc.toString()).toBe(`- [ ] 返事 @ai ${SLACK}\n  AI: 要点\n  AI: 判断が必要: 誰が返すか\n- [ ] 次\n`);
    undo(view);
    expect(view.state.doc.toString()).toBe(doc);
    view.destroy();
  });

  it("タスクが見つからなければ文書を変えない", () => {
    const doc = `- [ ] 返事 @ai ${SLACK}\n`;
    const view = createEditor(document.createElement("div"), doc, () => {});
    expect(appendAiNote(view, { title: "別件", project: "", url: SLACK }, ["要点"])).toBe(false);
    expect(view.state.doc.toString()).toBe(doc);
    view.destroy();
  });
});
