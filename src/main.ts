// 結線(composition root): 具体的な通知元・保存先・エディタ・描画をここで選んで組み立てる。
// 通知ユースケースの規則は notifications/ に、タスク記法の規則は tasks.ts にある。

import "./style.css";
import type { EditorView } from "@codemirror/view";
import { appMode, prepareInitialDoc } from "./app-mode";
import { combineNotificationSources } from "./adapters/combined-notification-source";
import { type DemoNotificationSource, createDemoNotificationSource } from "./adapters/demo-notification-source";
import { type BrowserNotificationSource, createBrowserNoticesApi, createBrowserNotificationSource } from "./adapters/browser-notification-source";
import { createPiUpdateApi } from "./adapters/pi-update-api";
import { appendAiNote, createEditor, createTaskDocument } from "./editor";
import { convertNoticeToTask } from "./notifications/convert";
import { NotificationInbox } from "./notifications/inbox";
import type { Notice } from "./notifications/notice";
import type { NotificationSource, TaskDocument } from "./notifications/ports";
import { sampleDoc } from "./sample";
import { createSafeStorage } from "./storage";
import { INBOX_PROJECT, type Task, expandRelativeDates, isOverdue, parseTasks, toISODate } from "./tasks";
import { type Calendar, createCalendar } from "./ui/calendar";
import { $ } from "./ui/dom";
import { createNoticesPane, type NoticesPane } from "./ui/notices-pane";
import { createBriefControl } from "./ui/brief-control";
import { createFetchControl } from "./ui/fetch-control";
import { createModelPicker } from "./ui/model-picker";
import { createPiUpdateControl } from "./ui/pi-update-control";
import { createSitePicker } from "./ui/site-picker";

// `pnpm dev:demo` のときだけサンプルデータを使う。保存先もデモと通常で分ける
const MODE = appMode(import.meta.env.MODE);
const DOC_KEY = MODE.docKey;
const CONVERTED_KEY = MODE.convertedKey;

// ---- storage (失敗しても動くように) ----
const storage = createSafeStorage(() => window.localStorage);
const save = (key: string, value: string) => storage.setItem(key, value);
function loadConverted(): string[] {
  try {
    const v = JSON.parse(storage.getItem(CONVERTED_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

// ---- state ----
let tasks: Task[] = [];
let saveTimer: number | undefined;

let view: EditorView;
let taskDoc: TaskDocument;
let inbox: NotificationInbox;
let noticesPane: NoticesPane;
let calendar: Calendar;
/** デモ起動のときだけ作る */
let demo: DemoNotificationSource | undefined;
let source: NotificationSource;
let browser: BrowserNotificationSource;
/** 取り込みの世代。遅れて返った古い取り込み結果で一覧を上書きしないために使う */
let loadSeq = 0;

/** 保存待ちの文書をすぐ書き出す */
function flushDocSave(): void {
  window.clearTimeout(saveTimer);
  save(DOC_KEY, view.state.doc.toString());
}

function onDocChange(doc: string): void {
  tasks = parseTasks(doc);
  renderCount();
  calendar.render(tasks);
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => save(DOC_KEY, doc), 300);
}

// ---- header ----
function renderCount(): void {
  const t = toISODate(new Date());
  const open = tasks.filter((x) => !x.done).length;
  const overdue = tasks.filter((x) => isOverdue(x, t)).length;
  $("#count").textContent = `未解決 ${open}件` + (overdue ? ` / 期限切れ ${overdue}件` : "");
}

// ---- notifications ----
function onInboxChange(): void {
  noticesPane.render(inbox.items(), inbox.unreadCount());
}

/** 文書とタスク化済みの状態を同時に書き出し、直後のリロードで食い違わないようにする */
function persistNow(): void {
  flushDocSave();
  save(CONVERTED_KEY, JSON.stringify(inbox.convertedIds()));
}

function onConvert(notice: Notice): void {
  if (convertNoticeToTask(notice, inbox, taskDoc) !== null) persistNow();
}

/** 既にある通知を通知元から取り込む。失敗しても届く通知とタスクは使える */
function loadNotices(): void {
  const seq = ++loadSeq;
  source
    .load()
    .then((notices) => {
      if (seq === loadSeq) inbox.load(notices);
    })
    .catch((err: unknown) => {
      if (seq === loadSeq) console.warn("通知の取得に失敗しました", err);
    });
}

// ---- quick add ----
function quickAdd(input: HTMLInputElement): void {
  const text = expandRelativeDates(input.value.replace(/\s+/g, " ").trim());
  if (!text) return;
  const line = taskDoc.insertUnderProject(INBOX_PROJECT, `- [ ] ${text}`);
  input.value = "";
  taskDoc.reveal(line);
  input.focus();
}

// ---- boot ----
function boot(): void {
  const params = new URLSearchParams(location.search);
  // ?reset・v1 の引き継ぎ・保存がないときの初期文書は app-mode.ts で決める
  const { doc: initial, resetConsumed } = prepareInitialDoc(storage, MODE, params, sampleDoc);
  // 使った ?reset は URL から外す(リロードで再び初期化しない)
  if (resetConsumed) {
    params.delete("reset");
    const qs = params.toString();
    history.replaceState(null, "", location.pathname + (qs ? `?${qs}` : "") + location.hash);
  }
  calendar = createCalendar(
    { grid: $("#cal-grid"), title: $("#cal-title"), dayTitle: $("#day-title"), dayList: $("#day-list"), prev: $("#cal-prev"), next: $("#cal-next") },
    { onPick: (line) => taskDoc.reveal(line) },
  );
  view = createEditor($("#editor"), initial, onDocChange);
  taskDoc = createTaskDocument(view);
  onDocChange(initial);

  // 通知元: ego lite のブラウザを AI が読んで取る Slack・カレンダー・Linear・Notion(「通知を取得」のときだけ、選んだサイトだけ)。
  // デモ起動のときだけ、サンプルの通知と F9 で届く通知を足す
  const now = () => Date.now();
  demo = MODE.demo ? createDemoNotificationSource({ now, keyTrigger: true }) : undefined;
  const browserApi = createBrowserNoticesApi();
  inbox = new NotificationInbox(loadConverted());
  browser = createBrowserNotificationSource(browserApi, (id) => inbox.has(id));
  // 選択を変えたら、ボタンの押せる・押せないを更新する。control は作成時に選択を読むので picker を先に作る
  let fetchControl: ReturnType<typeof createFetchControl> | undefined;
  const sitePicker = createSitePicker($("#site-picker"), { storage, onChange: () => fetchControl?.refresh() });
  // 使うモデル。選んだら次の取得から効く。使えないモデルのままなら取得を止める
  const modelPicker = createModelPicker(
    { select: $("#model-picker") as HTMLSelectElement, notice: $("#model-notice") },
    { storage, load: browserApi.models, onChange: () => fetchControl?.refresh() },
  );
  fetchControl = createFetchControl(
    {
      button: $("#fetch-notices") as HTMLButtonElement,
      status: $("#fetch-status"),
      details: $("#fetch-diagnostics") as HTMLDetailsElement,
      diagnosticBody: $("#fetch-diagnostic-body"),
      warning: $("#fetch-warning"),
    },
    {
      fetchNow: (sites) => browser.fetchNow(sites, modelPicker.selected()),
      diagnose: browserApi.diagnose,
      sites: () => sitePicker.selected(),
      blocked: () => modelPicker.problem(),
      // 取得の後は一覧を読み直す(ログインの状態が変わっていることがある)
      onSettled: () => void modelPicker.reload(),
    },
  );
  // 人と AI の作業台: @ai を付けたタスクのリンクを AI が読み、AI: 行を書き足す。モデルは通知の取得と同じものを使う
  createBriefControl(
    { button: $("#brief-tasks") as HTMLButtonElement, status: $("#brief-status") },
    {
      tasks: () => tasks,
      brief: browserApi.brief,
      model: () => modelPicker.selected(),
      blocked: () => modelPicker.problem(),
      write: (key, lines) => {
        const ok = appendAiNote(view, key, lines);
        // 書き足したノートはすぐ保存する(直後に閉じても失わない)
        if (ok) flushDocSave();
        return ok;
      },
    },
  );
  // Pi の更新(pi 本体・拡張)。通知の取得とは独立に動く(取得は同梱の Pi を使い、PATH の pi を使わない)
  createPiUpdateControl(
    {
      group: $("#pi-update"),
      buttons: { self: $("#pi-update-self") as HTMLButtonElement, extensions: $("#pi-update-extensions") as HTMLButtonElement },
      status: $("#pi-update-status"),
      details: $("#pi-update-details") as HTMLDetailsElement,
      output: $("#pi-update-output"),
    },
    { api: createPiUpdateApi() },
  );
  source = combineNotificationSources(demo ? [demo, browser] : [browser]);
  noticesPane = createNoticesPane($("#notices"), $("#notice-badge"), { now, onConvert });
  inbox.subscribe(onInboxChange);
  source.subscribe((n) => inbox.receive(n));
  noticesPane.render(inbox.items(), inbox.unreadCount());
  loadNotices();

  const qa = $("#quick-add") as HTMLInputElement;
  qa.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      quickAdd(qa);
    }
  });
  // 保存待ちの編集を閉じる前に書き出す
  window.addEventListener("pagehide", flushDocSave);

  // 「初期データに戻す」はデモ起動だけ。通常起動ではボタンを出さない(自分のデータをサンプルで上書きしない)
  const reset = $("#reset");
  const demoSource = demo;
  if (demoSource) {
    reset.addEventListener("click", () => {
      if (!window.confirm("タスクと通知の状態を初期データに戻します。よろしいですか？")) return;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: sampleDoc() } });
      inbox.reset();
      demoSource.rewind();
      browser.discardPending();
      persistNow();
      loadNotices();
    });
  } else {
    reset.remove();
  }
}

boot();
