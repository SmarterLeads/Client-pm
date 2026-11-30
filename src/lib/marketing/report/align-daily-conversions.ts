/**
 * One conversions figure per channel.
 *
 * Google and Microsoft keep `daily_performance.conversions` (the account total,
 * including actions marked inactive in client_conversions).
 * Meta uses only configured result actions: active client_conversions pairs,
 * including an inactive raw name that still shares an active display name.
 */

export type AlignableDailyRow = {
  report_date: string;
  platform: string;
  conversions: number;
};

export type MetaConversionEvent = {
  occurred_on: string;
  event_count: number;
  event_name: string;
  platform: string;
};

export function isMetaAdsPlatform(platform: string | null | undefined): boolean {
  const compact = (platform ?? "")
    .replace(/\u00a0/g, " ")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]/g, "");
  return compact === "meta" || compact === "facebook" || compact === "fb" || compact === "metaads";
}

export function metaConfiguredCountByDate(
  events: MetaConversionEvent[],
  pairSet: Set<string>,
): Map<string, number> {
  const byDate = new Map<string, number>();
  for (const event of events) {
    if (!isMetaAdsPlatform(event.platform)) continue;
    const key = `meta::${event.event_name ?? ""}`;
    if (!pairSet.has(key)) continue;
    const day = event.occurred_on;
    byDate.set(day, (byDate.get(day) ?? 0) + Number(event.event_count ?? 0));
  }
  return byDate;
}

/**
 * Replace Meta account totals with configured-action counts.
 * Days that have configured Meta conversions but no performance row are appended
 * so the chart, year table, and card still include them.
 */
export function withAlignedConversions<T extends AlignableDailyRow>(
  rows: T[],
  metaByDate: Map<string, number>,
  blankMetaRow: (reportDate: string, conversions: number) => T,
  range?: { start: string; end: string },
): T[] {
  const seenMetaDates = new Set<string>();
  const aligned = rows.map((row) => {
    if (!isMetaAdsPlatform(row.platform)) return row;
    if (seenMetaDates.has(row.report_date)) {
      return { ...row, conversions: 0 };
    }
    seenMetaDates.add(row.report_date);
    return { ...row, conversions: metaByDate.get(row.report_date) ?? 0 };
  });

  for (const [day, count] of metaByDate) {
    if (range && (day < range.start || day > range.end)) continue;
    if (seenMetaDates.has(day) || !(count > 0)) continue;
    aligned.push(blankMetaRow(day, count));
  }

  return aligned;
}

export function sumDailyConversions(rows: AlignableDailyRow[]): number {
  return rows.reduce((sum, row) => sum + Number(row.conversions ?? 0), 0);
}
