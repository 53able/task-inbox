// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { BrowserFetchResult } from "../adapters/browser-notification-source";
import { LocalApiError } from "../adapters/local-api";
import type { FetchDiagnostic, SiteFetchDiagnostic } from "../browser-fetch-contract";
import type { Notice } from "../notifications/notice";
import { createFetchControl, describeTiming, summarize } from "./fetch-control";

const n = (source: Notice["source"]): Notice => ({ id: `${source}:${Math.random()}`, source, title: "t", detail: "d", url: "https://x", receivedAt: 1 });

function setup(
  fetchNow: (sites: Array<Notice["source"]>) => Promise<BrowserFetchResult>,
  initial: Array<Notice["source"]> = ["slack", "calendar"],
  diagnose = vi.fn(async (_id: string): Promise<FetchDiagnostic> => { throw new Error("diagnostics unavailable"); }),
) {
  document.body.innerHTML = '<span id="s"></span><button id="b"></button><details hidden><summary>取得の内訳</summary><div id="d"></div></details><p id="w"></p>';
  const button = document.querySelector("#b") as HTMLButtonElement;
  const status = document.querySelector("#s") as HTMLElement;
  const details = document.querySelector("details") as HTMLDetailsElement;
  const diagnosticBody = document.querySelector("#d") as HTMLElement;
  const warning = document.querySelector("#w") as HTMLElement;
  let sites = initial;
  const control = createFetchControl({ button, status, details, diagnosticBody, warning }, { fetchNow, diagnose, sites: () => sites });
  const select = (next: Array<Notice["source"]>) => ((sites = next), control.refresh());
  return { button, status, select, details, diagnosticBody, warning, diagnose };
}

const entry = (patch: Partial<SiteFetchDiagnostic> = {}): SiteFetchDiagnostic => ({
  coverage: "unknown", outcome: "completed", durationMs: 1250, reportedCount: 0, acceptedCount: 0,
  toolCalls: {}, excludedCounts: {}, ...patch,
});

const selected = ["slack", "linear", "notion", "calendar"] as const;
const diagnosis = (runId: string, sites: FetchDiagnostic["sites"]): FetchDiagnostic => ({
  runId, sites, requestedSites: [...selected], requestCount: 2, requestedSiteCount: 8, executedSiteCount: 4, durationMs: 4000,
});

describe("「通知を取得」ボタン", () => {
  it("取得中は押せず、終わったら件数と読めなかった理由を出す", async () => {
    let release!: (r: BrowserFetchResult) => void;
    const s = setup(() => new Promise((r) => (release = r)));
    s.button.click();
    expect(s.button.disabled).toBe(true);
    expect(s.status.textContent).toMatch(/取得中/);
    release({ notices: [n("slack"), n("slack")], sites: { slack: "ok", calendar: "login_required" } });
    await vi.waitFor(() => expect(s.button.disabled).toBe(false));
    expect(s.status.textContent).toBe("Slack 2件 ・ カレンダー: ego lite でログインが必要");
  });

  it("押した時点で選んでいるサイトを取得する。取得中に選択を変えても、その取得は止めず次回に反映する", async () => {
    let release!: (r: BrowserFetchResult) => void;
    const fetchNow = vi.fn((_sites: Array<Notice["source"]>) => new Promise<BrowserFetchResult>((r) => (release = r)));
    const s = setup(fetchNow, ["linear", "notion"]);
    s.button.click();
    expect(fetchNow).toHaveBeenLastCalledWith(["linear", "notion"]);
    s.select(["slack"]);
    expect(s.button.disabled).toBe(true);
    release({ notices: [], sites: { linear: "ok", notion: "ok" } });
    await vi.waitFor(() => expect(s.button.disabled).toBe(false));
    s.button.click();
    expect(fetchNow).toHaveBeenLastCalledWith(["slack"]);
  });

  it("1つも選んでいなければ押せず、理由を横に残す。選び直せば押せて、理由は消える", () => {
    const fetchNow = vi.fn(async () => ({ notices: [], sites: {} }));
    const s = setup(fetchNow, []);
    expect(s.button.disabled).toBe(true);
    expect(s.status.textContent).toBe("取得するサイトを選んでください");
    s.button.click();
    expect(fetchNow).not.toHaveBeenCalled();
    s.select(["slack"]);
    expect(s.button.disabled).toBe(false);
    expect(s.status.textContent).toBe("");
  });

  it("選択を変えても、前回の結果や失敗の表示は消さない", async () => {
    const s = setup(async () => Promise.reject(new LocalApiError("browser_unavailable")));
    s.button.click();
    await vi.waitFor(() => expect(s.status.classList.contains("is-error")).toBe(true));
    s.select(["linear"]);
    expect(s.status.textContent).toMatch(/ego lite/);
    expect(s.status.classList.contains("is-error")).toBe(true);
  });

  it("全部外しても前回の失敗は消さずに理由を添え、選び直せば失敗の表示に戻る", async () => {
    const s = setup(async () => Promise.reject(new LocalApiError("browser_unavailable")));
    s.button.click();
    await vi.waitFor(() => expect(s.status.classList.contains("is-error")).toBe(true));
    s.select([]);
    expect(s.status.textContent).toMatch(/ego lite.*取得するサイトを選んでください/);
    expect(s.status.classList.contains("is-error")).toBe(true);
    s.select(["slack"]);
    expect(s.status.textContent).toMatch(/ego lite/);
    expect(s.status.textContent).not.toMatch(/選んでください/);
  });

  it("取得中に全部外しても、届いた結果は表示する", async () => {
    let release!: (r: BrowserFetchResult) => void;
    const s = setup(() => new Promise((r) => (release = r)));
    s.button.click();
    s.select([]);
    release({ notices: [n("slack")], sites: { slack: "ok" } });
    await vi.waitFor(() => expect(s.status.textContent).toMatch(/^Slack 1件/));
    expect(s.status.textContent).toMatch(/選んでください/);
    expect(s.button.disabled).toBe(true);
  });

  it("失敗はエラー名に応じた案内を出し、知らないエラー名はそのまま出さない", async () => {
    const s = setup(async () => Promise.reject(new LocalApiError("model_unavailable")));
    s.button.click();
    await vi.waitFor(() => expect(s.status.classList.contains("is-error")).toBe(true));
    expect(s.status.textContent).toMatch(/pi を起動し、\/login/);
    const t = setup(async () => Promise.reject(new LocalApiError("<img src=x>")));
    t.button.click();
    await vi.waitFor(() => expect(t.status.textContent).toBe("通知の取得に失敗しました。"));
  });

  it.each([
    ["browser_aborted", /途中で止まりました/],
    ["forbidden_remote", /この PC 以外からは/],
    ["forbidden_host", /この PC 以外からは/],
    ["busy", /別の取得が実行中/],
    ["internal_error", /^通知の取得に失敗しました。$/],
  ])("エラー名 %s には決まった案内を出す", async (code, text) => {
    const s = setup(async () => Promise.reject(new LocalApiError(code)));
    s.button.click();
    await vi.waitFor(() => expect(s.status.classList.contains("is-error")).toBe(true));
    expect(s.status.textContent).toMatch(text);
  });

  it("要約: 読めたサイトは件数、読めなかったサイトはその旨", () => {
    expect(summarize({ notices: [n("calendar")], sites: { slack: "not_read", calendar: "ok" } })).toBe("Slack: 読めませんでした ・ カレンダー 1件");
    // 取得したサイトだけを、通知元の並び順で出す
    expect(summarize({ notices: [n("linear"), n("linear")], sites: { notion: "login_required", linear: "ok" } })).toBe("Linear 2件 ・ Notion: ego lite でログインが必要");
    expect(summarize({ notices: [], sites: { slack: "ok", calendar: "ok" }, discarded: true })).toContain("破棄");
    expect(summarize({ notices: [], sites: {} })).toBe("0件取得しました");
  });

  it("4サイトの部分失敗で、時間切れ、空表示、不明な範囲、時刻未確認の除外を区別する", async () => {
    const diagnose = vi.fn(async (id: string) => diagnosis(id, {
      slack: entry({ outcome: "failed", failure: "timeout", coverage: "not_read", reportedCount: null }),
      linear: entry(),
      notion: entry({ coverage: "empty", toolCalls: { open_site: 1 } }),
      calendar: entry({ reportedCount: 3, acceptedCount: 1, excludedCounts: { calendar_time_unverified: 2 } }),
    }));
    const s = setup(async () => ({
      runId: "selected-run",
      notices: [n("calendar")],
      sites: { slack: "not_read", linear: "ok", notion: "ok", calendar: "ok" },
      addedCounts: {},
    }), [...selected], diagnose);
    expect(s.details.hidden).toBe(true);
    s.button.click();
    await vi.waitFor(() => expect(s.warning.textContent).toContain("時刻を確認できなかった予定 2件"));
    expect(s.details.hidden).toBe(false);
    expect(s.details.open).toBe(false);
    expect(diagnose).toHaveBeenCalledWith("selected-run");
    expect(s.diagnosticBody.textContent).toContain("延べ 8サイトを要求");
    expect(s.diagnosticBody.textContent).toContain("この実行で 4サイトを処理");
    expect(s.diagnosticBody.textContent).toContain("時間内に読み取りが終わりませんでした");
    expect(s.diagnosticBody.textContent).toContain("AIの報告なし");
    expect(s.diagnosticBody.textContent).toContain("対象領域で空表示を確認しました");
    expect(s.diagnosticBody.textContent).toContain("読み取り範囲を確認できませんでした");
    expect(s.diagnosticBody.textContent).toContain("サーバー採用 1件 ・ このタブの一覧に追加 0件");
    s.select(["notion"]);
    expect(s.diagnosticBody.textContent).toContain("selected-run");
  });

  it("全失敗でも失敗した実行だけの内訳を表示する", async () => {
    const diagnose = vi.fn(async (id: string) => diagnosis(id, { slack: entry({ failure: "model_unavailable", outcome: "not_started" }) }));
    const s = setup(async () => { throw new LocalApiError("model_unavailable", "failed-run"); }, [...selected], diagnose);
    s.button.click();
    await vi.waitFor(() => expect(s.diagnosticBody.textContent).toContain("取得処理未実行"));
    expect(diagnose).toHaveBeenCalledWith("failed-run");
    expect(s.status.textContent).toContain("AI を使えません");
  });

  it("AI の設定・選択・応答・認証を分け、未実行と旧形式も区別する", async () => {
    const model = { provider: "openai-codex", id: "gpt-6-luna" };
    const revision = "gpt-6-luna-2026-12-06";
    const at = Date.parse("2026-12-06T00:00:00Z");
    const diagnose = vi.fn(async (id: string) => diagnosis(id, {
      slack: entry({ model, ai: {
        useCase: "notification_fetch", configuration: { mode: "explicit", model },
        callCount: 2, confirmedRevisionCount: 1,
        calls: [
          {
            requestedModel: model, targetModel: model, reportedModel: revision, confirmedRevision: revision,
            responseCount: 1, lastResponse: { status: 200, at, authentication: "request_accepted" }, outcome: "completed", durationMs: 1230,
          },
          {
            requestedModel: model, targetModel: model, reportedModel: null, confirmedRevision: null,
            responseCount: 1, lastResponse: { status: 401, at, authentication: "rejected" }, outcome: "failed", durationMs: 700,
          },
        ],
      } }),
      linear: entry({ outcome: "not_started", ai: {
        useCase: "notification_fetch", configuration: { mode: "explicit", model: null },
        callCount: 0, confirmedRevisionCount: 0, calls: [],
      } }),
      notion: entry({ promptVersion: 42, ai: {
        useCase: "notification_fetch", configuration: { mode: "auto" }, callCount: 1, confirmedRevisionCount: 0,
        calls: [{
          requestedModel: null, targetModel: null, reportedModel: null, confirmedRevision: null,
          responseCount: 1, lastResponse: { status: 200, at, authentication: "unknown" }, outcome: "completed", durationMs: 1200,
        }],
      } }),
      calendar: entry({ model, failure: "login_required" }),
    }));
    const s = setup(async () => ({ notices: [], sites: {}, runId: "ai-run" }), [...selected], diagnose);
    s.button.click();
    await vi.waitFor(() => expect(s.diagnosticBody.textContent).toContain("実行モデルのリビジョンを確認 1/2件"));
    const diagnosisText = s.diagnosticBody.textContent;
    expect(diagnosisText).toContain("用途 通知取得 ・ 設定 openai-codex/gpt-6-luna ・ 選択モデル openai-codex/gpt-6-luna");
    expect(diagnosisText).toContain("認証結果 認証拒否 ・ HTTP 401 ・ 確認時刻");
    expect(diagnosisText).toContain("認証結果 不明 ・ HTTP 200 ・ 確認時刻");
    expect(diagnosisText).toContain("応答モデル 不明 ・ 実行リビジョン 不明");
    expect(diagnosisText).toContain(`実行リビジョン ${revision}`);
    expect(diagnosisText).toContain("AI 呼び出し未実行");
    expect(diagnosisText).toContain("設定 明示指定（モデル不明）");
    expect(diagnosisText).toContain("プロンプト版 42");
    expect(diagnosisText).toContain("実行モデル情報なし");
    expect(diagnosisText).toContain("ego lite でログインが必要");
  });

  it("AIが対象を読まずに報告した場合は、理由と再取得の案内を表示する", async () => {
    const diagnose = vi.fn(async (id: string) => diagnosis(id, {
      slack: entry({ failure: "target_not_read", outcome: "failed", coverage: "not_read" }),
    }));
    const s = setup(async () => ({ runId: "unread-run", notices: [], sites: { slack: "not_read" } }), ["slack"], diagnose);
    s.button.click();
    await vi.waitFor(() => expect(s.diagnosticBody.textContent).toContain("AIが対象ページを読み取る前に結果を報告しました。もう一度取得してください。"));
    expect(s.diagnosticBody.textContent).not.toContain("対象領域で空表示を確認しました");
  });

  it("取得結果の破棄を診断に残し、診断が取れなくても取得結果の表示を残す", async () => {
    const diagnose = vi.fn(async (id: string) => diagnosis(id, { slack: entry({ reportedCount: 1, acceptedCount: 1 }) }));
    const s = setup(async () => ({ runId: "reset-run", notices: [], sites: { slack: "ok" }, discarded: true }), ["slack"], diagnose);
    s.button.click();
    await vi.waitFor(() => expect(s.diagnosticBody.textContent).toContain("サーバー採用 1件 ・ 一覧には追加せず結果を破棄"));
    expect(s.status.textContent).toContain("取得した結果は破棄しました");
    const unavailable = setup(async () => ({ runId: "missing-diagnostics", notices: [n("slack")], sites: { slack: "ok" } }));
    unavailable.button.click();
    await vi.waitFor(() => expect(unavailable.diagnosticBody.textContent).toContain("取得の内訳を表示できませんでした"));
    expect(unavailable.status.textContent).toBe("Slack 1件");
  });

  it("遅れて届いた別の実行の診断で直近の取得結果を上書きしない", async () => {
    let resolveFirst!: (d: FetchDiagnostic) => void;
    const diagnose = vi.fn((id: string): Promise<FetchDiagnostic> => id === "first"
      ? new Promise((resolve) => { resolveFirst = resolve; })
      : Promise.resolve(diagnosis(id, { slack: entry({ coverage: "read" }) })));
    let first = true;
    const s = setup(async () => {
      const runId = first ? "first" : "second";
      first = false;
      return { runId, notices: [], sites: { slack: "ok" } };
    }, ["slack"], diagnose);
    s.button.click();
    await vi.waitFor(() => expect(diagnose).toHaveBeenCalledWith("first"));
    expect(s.button.disabled).toBe(false);
    s.button.click();
    await vi.waitFor(() => expect(s.diagnosticBody.textContent).toContain("読み取った範囲でAIの報告は0件"));
    resolveFirst(diagnosis("first", { slack: entry({ coverage: "empty" }) }));
    await Promise.resolve();
    expect(s.diagnosticBody.textContent).toContain("second");
    expect(s.diagnosticBody.textContent).not.toContain("空表示");
  });

  it("サイト以外の理由(使えないモデル)でも押せなくし、理由を出す。解消すれば押せる", async () => {
    document.body.innerHTML = '<span id="s"></span><button id="b"></button><details hidden><summary>x</summary><div id="d"></div></details><p id="w"></p>';
    const button = document.querySelector("#b") as HTMLButtonElement;
    const status = document.querySelector("#s") as HTMLElement;
    let reason: string | undefined = "選んだモデル x/y は今は使えません";
    const fetchNow = vi.fn(async () => ({ notices: [], sites: { slack: "ok" as const } }));
    const onSettled = vi.fn();
    const control = createFetchControl(
      { button, status, details: document.querySelector("details")!, diagnosticBody: document.querySelector("#d")!, warning: document.querySelector("#w")! },
      { fetchNow, diagnose: async () => { throw new Error("x"); }, sites: () => ["slack"], blocked: () => reason, onSettled },
    );
    expect(button.disabled).toBe(true);
    expect(status.textContent).toBe("選んだモデル x/y は今は使えません");
    button.click();
    expect(fetchNow).not.toHaveBeenCalled();
    reason = undefined;
    control.refresh();
    expect(button.disabled).toBe(false);
    button.click();
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
    expect(fetchNow).toHaveBeenCalledTimes(1);
  });
});

describe("時間の内訳", () => {
  const call = (durationMs: number) => ({
    requestedModel: null, targetModel: null, reportedModel: null, confirmedRevision: null,
    responseCount: 0, lastResponse: null, outcome: "completed" as const, durationMs,
  });
  it("ブラウザ操作を道具ごとに、AI を呼び出しの合計で出す", () => {
    expect(describeTiming(entry({
      toolDurationMs: { open_site: 7900, scroll: 1500 },
      ai: { useCase: "notification_fetch", configuration: { mode: "auto" }, callCount: 2, confirmedRevisionCount: 0, calls: [call(800), call(6800)] },
    }))).toBe("時間の内訳 ブラウザ操作 9.4秒(ページを開く 7.9秒・スクロール 1.5秒) ・ AI 7.6秒(2回)");
  });
  it("記録がなければ出さず、直近の呼び出しだけなら「直近」と添える", () => {
    expect(describeTiming(entry())).toBeUndefined();
    expect(describeTiming(entry({
      ai: { useCase: "notification_fetch", configuration: { mode: "auto" }, callCount: 14, confirmedRevisionCount: 0, calls: [call(1000)] },
    }))).toBe("時間の内訳 AI 1.0秒(直近1回)");
    expect(describeTiming(entry({
      ai: { useCase: "notification_fetch", configuration: { mode: "auto" }, callCount: 14, confirmedRevisionCount: 0, totalDurationMs: 20_500, calls: [call(1000)] },
    }))).toBe("時間の内訳 AI 20.5秒(14回)");
  });
});
