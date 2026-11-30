/** Marketing report dates are America/Toronto calendar days. */

export const REPORT_TIME_ZONE = "America/Toronto";

export type IsoDateWindow = {
  currentStart: string;
  currentEnd: string;
  priorStart: string;
  priorEnd: string;
};

export type ReportRangeSelection =
  | { kind: "last_7" | "last_30" | "mtd" | "last_month" }
  | { kind: "custom"; start: string; end: string };

export function zonedIsoDate(date: Date, timeZone = REPORT_TIME_ZONE): string {
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** Calendar date of a UTC timestamp that was built as a report boundary. */
export function utcCalendarIso(date: Date): string {
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

export function addIsoDays(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const utc = new Date(Date.UTC(year, (month ?? 1) - 1, day ?? 1));
  utc.setUTCDate(utc.getUTCDate() + days);
  return utc.toISOString().slice(0, 10);
}

export function diffIsoDaysInclusive(startIso: string, endIso: string): number {
  const start = new Date(`${startIso}T00:00:00.000Z`).getTime();
  const end = new Date(`${endIso}T00:00:00.000Z`).getTime();
  return Math.floor((end - start) / 86400000) + 1;
}

export function instantInIsoRange(
  iso: string | null | undefined,
  startIso: string,
  endIso: string,
): boolean {
  if (!iso) return false;
  const day = zonedIsoDate(new Date(iso));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  return day >= startIso && day <= endIso;
}

function priorWindow(currentStart: string, currentEnd: string): Pick<IsoDateWindow, "priorStart" | "priorEnd"> {
  const days = diffIsoDaysInclusive(currentStart, currentEnd);
  const priorEnd = addIsoDays(currentStart, -1);
  const priorStart = addIsoDays(priorEnd, -(days - 1));
  return { priorStart, priorEnd };
}

/**
 * Presets end yesterday in America/Toronto. Month math uses that calendar,
 * not the server's UTC date.
 */
export function reportWindows(selection: ReportRangeSelection, now = new Date()): IsoDateWindow {
  if (selection.kind === "custom") {
    return {
      currentStart: selection.start,
      currentEnd: selection.end,
      ...priorWindow(selection.start, selection.end),
    };
  }

  const today = zonedIsoDate(now);
  if (selection.kind === "last_month") {
    const [year, month] = today.split("-").map(Number);
    const firstThisMonth = `${year}-${String(month).padStart(2, "0")}-01`;
    const currentEnd = addIsoDays(firstThisMonth, -1);
    const currentStart = `${currentEnd.slice(0, 7)}-01`;
    const priorEnd = addIsoDays(currentStart, -1);
    const priorStart = `${priorEnd.slice(0, 7)}-01`;
    return { currentStart, currentEnd, priorStart, priorEnd };
  }

  const currentEnd = addIsoDays(today, -1);
  let currentStart = currentEnd;
  if (selection.kind === "last_7") currentStart = addIsoDays(currentEnd, -6);
  else if (selection.kind === "last_30") currentStart = addIsoDays(currentEnd, -29);
  else currentStart = `${currentEnd.slice(0, 7)}-01`;

  return { currentStart, currentEnd, ...priorWindow(currentStart, currentEnd) };
}
