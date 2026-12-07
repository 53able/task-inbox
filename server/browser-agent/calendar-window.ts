import type { NoticeExclusion } from "../../src/browser-fetch-contract.ts";

export const CALENDAR_WINDOW_MS = 24 * 60 * 60 * 1000;

const TIMESTAMP = /^(\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d)(?::([0-5]\d)(?:\.(\d{1,3}))?)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

function parseTimestamp(value: string | undefined): number {
  if (typeof value !== "string") return Number.NaN;
  const match = TIMESTAMP.exec(value);
  if (!match || match[0] !== value) return Number.NaN;
  const [, minutes, seconds = "00", fraction = "", offset] = match;
  // -00:00 は UTC オフセットが不明。Date.parse は不正な日付を繰り上げるため暦日も確認する。
  if (offset === "-00:00") return Number.NaN;
  const local = `${minutes}:${seconds}.${fraction.padEnd(3, "0")}`;
  const civil = new Date(`${local}Z`);
  if (!Number.isFinite(civil.getTime()) || civil.toISOString() !== `${local}Z`) return Number.NaN;
  return Date.parse(`${local}${offset}`);
}

/** 予定の半開区間と、取得開始から実時間で24時間の半開区間が重なるかを判定する。 */
export function calendarExclusion(startTime: string | undefined, endTime: string | undefined, referenceAt: number): NoticeExclusion | undefined {
  const start = parseTimestamp(startTime);
  const end = parseTimestamp(endTime);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return "calendar_time_unverified";
  if (end <= referenceAt || start >= referenceAt + CALENDAR_WINDOW_MS) return "calendar_outside_window";
  return undefined;
}
