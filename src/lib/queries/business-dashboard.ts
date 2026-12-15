import {
  activeMrrBreakdownKeys,
  channelMrrCents,
  getMrrBreakdownItemLabel,
  parseMrrBreakdown,
} from "@/lib/clients/mrr-breakdown";
import { normalizeClientCurrency } from "@/lib/clients/overview-fields";
import { createClient } from "@/lib/supabase/server";
import { pm, pmRpc, type AppSupabaseClient } from "@/lib/supabase/pm";
import { buildMonthlyFinancialRow } from "@/lib/business-dashboard/financials";
import {
  mrrCentsToCad,
  pointInTimeActiveMrr,
  type ClientMrrHistoryEvent,
} from "@/lib/business-dashboard/monthly-mrr";
import type {
  BusinessDashboardAgencyRow,
  BusinessDashboardKpis,
  BusinessDashboardMonthlyResultRow,
  BusinessDashboardMrrServiceRow,
  BusinessDashboardServiceRow,
  HourlyBillingRow,
  MonthlyFinancialRow,
} from "@/lib/business-dashboard/types";

export type {
  BusinessDashboardAgencyRow,
  BusinessDashboardKpis,
  BusinessDashboardMonthlyResultRow,
  BusinessDashboardMrrServiceRow,
  BusinessDashboardServiceRow,
  HourlyBillingRow,
  MonthlyFinancialRow,
} from "@/lib/business-dashboard/types";

const AGENCY_DISPLAY_ORDER: Record<string, number> = {
  "Smarter Leads": 1,
  "Zev Media": 2,
  "Blue Flamingo": 3,
  "Napkin Marketing": 4,
};

function agencyDisplayOrder(name: string): number {
  return AGENCY_DISPLAY_ORDER[name] ?? 5;
}

function throwQueryError(query: string, error: { message: string }): never {
  console.error(`[business-dashboard:${query}]`, error.message);
  throw new Error(error.message);
}

function thirtyDaysAgoIso() {
  const date = new Date();
  date.setDate(date.getDate() - 30);
  return date.toISOString();
}

function startOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function endOfMonth(monthStart: Date): Date {
  return new Date(
    monthStart.getFullYear(),
    monthStart.getMonth() + 1,
    0,
    23,
    59,
    59,
    999,
  );
}

function formatMonthLabel(monthStart: Date): string {
  return monthStart.toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });
}

function buildMonthlyRange(
  earliestCreatedAt: Date | null,
  maxMonths = 12,
  now = new Date(),
): Date[] {
  const currentMonthStart = startOfMonth(now);
  const rangeFloor = new Date(
    currentMonthStart.getFullYear(),
    currentMonthStart.getMonth() - (maxMonths - 1),
    1,
  );

  let rangeStart = rangeFloor;
  if (earliestCreatedAt) {
    const earliestMonth = startOfMonth(earliestCreatedAt);
    if (earliestMonth > rangeStart) {
      rangeStart = earliestMonth;
    }
  }

  const months: Date[] = [];
  let cursor = new Date(currentMonthStart);

  while (cursor >= rangeStart && months.length < maxMonths) {
    months.push(new Date(cursor));
    cursor = new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1);
  }

  return months;
}

const CLIENT_MRR_HISTORY_PAGE_SIZE = 1000;

type ClientMrrHistoryRow = {
  id: string;
  entity_id: string;
  action: ClientMrrHistoryEvent["action"];
  changed_at: string;
  status: string | null;
  mrr_cents: string | number | null;
  currency: string | null;
};

function parseHistoryMrrCents(value: string | number | null): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Status, MRR, and currency only. Full row snapshots can contain other client fields. */
async function fetchClientMrrHistory(
  supabase: AppSupabaseClient,
): Promise<ClientMrrHistoryEvent[]> {
  const events: ClientMrrHistoryEvent[] = [];
  let from = 0;

  for (;;) {
    const { data, error } = await pm(supabase)
      .from("change_history")
      .select(
        "id, entity_id, action, changed_at, status:new_values->>status, mrr_cents:new_values->>mrr_cents, currency:new_values->>currency",
      )
      .eq("entity_type", "public.clients")
      .order("changed_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + CLIENT_MRR_HISTORY_PAGE_SIZE - 1)
      .returns<ClientMrrHistoryRow[]>();

    if (error) throwQueryError("getMonthlyBusinessResults:history", error);

    const page = data ?? [];
    for (const row of page) {
      events.push({
        id: row.id,
        entityId: row.entity_id,
        action: row.action,
        changedAt: row.changed_at,
        status: row.status,
        mrrCents: parseHistoryMrrCents(row.mrr_cents),
        currency: row.currency,
      });
    }

    if (page.length < CLIENT_MRR_HISTORY_PAGE_SIZE) break;
    from += CLIENT_MRR_HISTORY_PAGE_SIZE;
  }

  return events;
}

export async function getMonthlyBusinessResults(): Promise<
  BusinessDashboardMonthlyResultRow[]
> {
  const supabase = await createClient();
  const now = new Date();

  const [clientsRes, events] = await Promise.all([
    supabase.from("clients").select("id, status, created_at, updated_at"),
    fetchClientMrrHistory(supabase),
  ]);

  if (clientsRes.error) throwQueryError("getMonthlyBusinessResults", clientsRes.error);

  const clients = clientsRes.data ?? [];
  const existence = clients.map((client) => ({
    id: client.id,
    createdAt: client.created_at,
  }));

  const earliestCreatedAt =
    clients.length > 0
      ? clients.reduce((earliest, client) => {
          const createdAt = new Date(client.created_at);
          return createdAt < earliest ? createdAt : earliest;
        }, new Date(clients[0]!.created_at))
      : null;

  return buildMonthlyRange(earliestCreatedAt, 12, now).map((monthStart) => {
    const monthEnd = endOfMonth(monthStart);
    const nextMonthStart = new Date(
      monthStart.getFullYear(),
      monthStart.getMonth() + 1,
      1,
    );
    const asOf = monthEnd.getTime() > now.getTime() ? now : monthEnd;
    const pointInTime = pointInTimeActiveMrr(asOf, existence, events);

    let newClients = 0;
    let churnedClients = 0;

    for (const client of clients) {
      const createdAt = new Date(client.created_at);
      const updatedAt = new Date(client.updated_at);

      if (createdAt >= monthStart && createdAt < nextMonthStart) {
        newClients += 1;
      }

      if (
        client.status === "churned" &&
        updatedAt >= monthStart &&
        updatedAt < nextMonthStart
      ) {
        churnedClients += 1;
      }
    }

    return {
      monthStart: monthStart.toISOString(),
      monthLabel: formatMonthLabel(monthStart),
      activeClients: pointInTime?.activeClients ?? null,
      totalMrrCadCents: pointInTime?.totalMrrCadCents ?? null,
      newClients,
      churnedClients,
      isCurrentMonth: monthStart.getTime() === startOfMonth(now).getTime(),
    };
  });
}

export async function getBusinessDashboardKpis(): Promise<BusinessDashboardKpis> {
  const supabase = await createClient();

  const [activeRes, newClientsRes, churnedRes] = await Promise.all([
    supabase
      .from("clients")
      .select("mrr_cents, currency")
      .eq("status", "active"),
    supabase
      .from("clients")
      .select("id", { count: "exact", head: true })
      .in("status", ["active", "prospect"])
      .gte("created_at", thirtyDaysAgoIso()),
    supabase
      .from("clients")
      .select("id", { count: "exact", head: true })
      .eq("status", "churned")
      .gte("updated_at", thirtyDaysAgoIso()),
  ]);

  if (activeRes.error) throwQueryError("getBusinessDashboardKpis:active", activeRes.error);
  if (newClientsRes.error) throwQueryError("getBusinessDashboardKpis:newClients", newClientsRes.error);
  if (churnedRes.error) throwQueryError("getBusinessDashboardKpis:churned", churnedRes.error);

  const activeClients = activeRes.data ?? [];
  const totalMrrCadCents = activeClients.reduce(
    (sum, client) =>
      sum +
      mrrCentsToCad(
        client.mrr_cents ?? 0,
        normalizeClientCurrency(client.currency),
      ),
    0,
  );

  const count = activeClients.length;

  return {
    activeClients: count,
    totalMrrCadCents,
    averageMrrCadCents: count > 0 ? Math.round(totalMrrCadCents / count) : null,
    newClientsLast30Days: newClientsRes.count ?? 0,
    churnedLast30Days: churnedRes.count ?? 0,
  };
}

export async function getActiveClientsByService(): Promise<
  BusinessDashboardServiceRow[]
> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("clients")
    .select("marketing_channels, tracking_setup")
    .eq("status", "active");

  if (error) throwQueryError("getActiveClientsByService", error);

  const counts = new Map<string, number>();

  for (const client of data ?? []) {
    for (const channel of activeMrrBreakdownKeys(
      client.marketing_channels,
      client.tracking_setup,
    )) {
      counts.set(channel, (counts.get(channel) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .map(([channel, clientCount]) => ({
      channel,
      label: getMrrBreakdownItemLabel(channel),
      clientCount,
    }))
    .sort((a, b) => b.clientCount - a.clientCount);
}

export async function getMrrByService(): Promise<BusinessDashboardMrrServiceRow[]> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("clients")
    .select("mrr_breakdown, currency, marketing_channels, tracking_setup")
    .eq("status", "active");

  if (error) throwQueryError("getMrrByService", error);

  const totals = new Map<
    string,
    { mrrCadCents: number; clientCount: number }
  >();

  for (const client of data ?? []) {
    const currency = normalizeClientCurrency(client.currency);
    const breakdown = parseMrrBreakdown(client.mrr_breakdown);

    for (const channel of activeMrrBreakdownKeys(
      client.marketing_channels,
      client.tracking_setup,
    )) {
      const cents = channelMrrCents(breakdown, channel);
      if (cents <= 0) continue;
      const cadCents = mrrCentsToCad(cents, currency);
      const row = totals.get(channel) ?? { mrrCadCents: 0, clientCount: 0 };
      row.mrrCadCents += cadCents;
      row.clientCount += 1;
      totals.set(channel, row);
    }
  }

  return [...totals.entries()]
    .filter(([, row]) => row.mrrCadCents > 0)
    .map(([channel, row]) => ({
      channel,
      label: getMrrBreakdownItemLabel(channel),
      mrrCadCents: row.mrrCadCents,
      clientCount: row.clientCount,
      averageMrrCadCents: Math.round(row.mrrCadCents / row.clientCount),
    }))
    .sort((a, b) => b.mrrCadCents - a.mrrCadCents);
}

export async function getMrrByAgency(): Promise<BusinessDashboardAgencyRow[]> {
  const supabase = await createClient();
  const churnedSince = thirtyDaysAgoIso();

  const [agenciesRes, clientsRes] = await Promise.all([
    supabase.from("agencies").select("id, name, primary_color"),
    supabase
      .from("clients")
      .select("agency_id, status, mrr_cents, currency, updated_at"),
  ]);

  if (agenciesRes.error) throwQueryError("getMrrByAgency:agencies", agenciesRes.error);
  if (clientsRes.error) throwQueryError("getMrrByAgency:clients", clientsRes.error);

  const stats = new Map<
    string,
    {
      activeClients: number;
      totalMrrCadCents: number;
      churnedLast30Days: number;
    }
  >();

  for (const client of clientsRes.data ?? []) {
    if (!client.agency_id) continue;

    const row = stats.get(client.agency_id) ?? {
      activeClients: 0,
      totalMrrCadCents: 0,
      churnedLast30Days: 0,
    };

    if (client.status === "active") {
      row.activeClients += 1;
      row.totalMrrCadCents += mrrCentsToCad(
        client.mrr_cents ?? 0,
        normalizeClientCurrency(client.currency),
      );
    } else if (
      client.status === "churned" &&
      client.updated_at >= churnedSince
    ) {
      row.churnedLast30Days += 1;
    }

    stats.set(client.agency_id, row);
  }

  return (agenciesRes.data ?? [])
    .map((agency) => {
      const row = stats.get(agency.id) ?? {
        activeClients: 0,
        totalMrrCadCents: 0,
        churnedLast30Days: 0,
      };

      return {
        id: agency.id,
        name: agency.name,
        primaryColor: agency.primary_color,
        activeClients: row.activeClients,
        totalMrrCadCents: row.totalMrrCadCents,
        averageMrrCadCents:
          row.activeClients > 0
            ? Math.round(row.totalMrrCadCents / row.activeClients)
            : null,
        churnedLast30Days: row.churnedLast30Days,
      };
    })
    .sort((a, b) => {
      const orderDiff = agencyDisplayOrder(a.name) - agencyDisplayOrder(b.name);
      if (orderDiff !== 0) return orderDiff;
      return a.name.localeCompare(b.name);
    });
}

export async function getMonthlyFinancials(
  year: number,
): Promise<MonthlyFinancialRow[]> {
  const supabase = await createClient();

  const { data, error } = await pm(supabase)
    .from("monthly_financials")
    .select("month, cdn_sales, cdn_expenses, usd_sales, usd_expenses")
    .eq("year", year)
    .order("month");

  if (error) {
    console.error("[getMonthlyFinancials] year:", year);
    console.log(
      "[getMonthlyFinancials] query error:",
      JSON.stringify(error, null, 2),
    );
    throwQueryError("getMonthlyFinancials", error);
  }

  const byMonth = new Map(
    (data ?? []).map((row) => [
      row.month,
      {
        cdnSales: Number(row.cdn_sales ?? 0),
        cdnExpenses: Number(row.cdn_expenses ?? 0),
        usdSales: Number(row.usd_sales ?? 0),
        usdExpenses: Number(row.usd_expenses ?? 0),
      },
    ]),
  );

  return Array.from({ length: 12 }, (_, index) => {
    const month = index + 1;
    return buildMonthlyFinancialRow(month, byMonth.get(month));
  });
}

type HourlyBillingRpcRow = {
  client_id: string;
  client_name: string;
  agency_name: string | null;
  hourly_rate: number | string;
  currency: string;
  hours: number | string;
  amount_due: number | string;
};

export async function getHourlyBillingThisMonth(): Promise<HourlyBillingRow[]> {
  const supabase = await createClient();

  const { data, error } = await pmRpc<HourlyBillingRpcRow[]>(
    supabase,
    "get_hourly_billing_this_month",
    {},
  );

  if (error) throwQueryError("getHourlyBillingThisMonth", error);

  return (data ?? []).map((row) => ({
    clientId: row.client_id,
    clientName: row.client_name,
    agencyName: row.agency_name,
    hourlyRate: Number(row.hourly_rate ?? 0),
    currency: row.currency ?? "CAD",
    hours: Number(row.hours ?? 0),
    amountDue: Number(row.amount_due ?? 0),
  }));
}
