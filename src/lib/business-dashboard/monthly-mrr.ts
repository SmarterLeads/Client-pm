/**
 * Month-end MRR rebuilt from client change history.
 *
 * A client counts when their latest snapshot at the cutoff has status "active".
 * The amount and currency come from that snapshot. USD converts at the same
 * flat 1.35 rate used by the rest of the business dashboard.
 *
 * The month is unknown when a client already existed and has no snapshot yet.
 * Those months stay blank instead of copying a later MRR backward.
 */

export const USD_TO_CAD_RATE = 1.35;

export type ClientMrrHistoryEvent = {
  id: string;
  entityId: string;
  action: "insert" | "update" | "delete";
  changedAt: string;
  status: string | null;
  mrrCents: number | null;
  currency: string | null;
};

export type ClientExistence = {
  id: string;
  createdAt: string;
};

export type PointInTimeMrr = {
  activeClients: number;
  totalMrrCadCents: number;
};

export function mrrCentsToCad(
  cents: number,
  currency: string | null | undefined,
): number {
  if (currency === "USD") {
    return Math.round(cents * USD_TO_CAD_RATE);
  }
  return cents;
}

function timeMs(value: string): number | null {
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
}

function sameSnapshot(a: ClientMrrHistoryEvent, b: ClientMrrHistoryEvent): boolean {
  return (
    a.action === b.action &&
    a.status === b.status &&
    a.mrrCents === b.mrrCents &&
    a.currency === b.currency
  );
}

/**
 * Active-client MRR as of `asOf`.
 * Returns null when the history does not cover every client that already existed.
 */
export function pointInTimeActiveMrr(
  asOf: Date,
  clients: ClientExistence[],
  events: ClientMrrHistoryEvent[],
): PointInTimeMrr | null {
  const asOfMs = asOf.getTime();
  const latest = new Map<string, ClientMrrHistoryEvent[]>();

  for (const event of events) {
    const changedMs = timeMs(event.changedAt);
    if (changedMs == null || changedMs > asOfMs) continue;

    const group = latest.get(event.entityId);
    if (!group) {
      latest.set(event.entityId, [event]);
      continue;
    }

    const currentMs = timeMs(group[0]!.changedAt);
    if (currentMs == null || changedMs > currentMs) {
      latest.set(event.entityId, [event]);
      continue;
    }
    if (changedMs === currentMs) {
      group.push(event);
    }
  }

  for (const client of clients) {
    const createdMs = timeMs(client.createdAt);
    if (createdMs != null && createdMs <= asOfMs && !latest.has(client.id)) {
      return null;
    }
  }

  let activeClients = 0;
  let totalMrrCadCents = 0;

  for (const group of latest.values()) {
    const [first, ...rest] = group;
    if (!first) continue;
    if (rest.some((event) => !sameSnapshot(event, first))) {
      return null;
    }
    if (first.action === "delete" || first.status !== "active") continue;

    activeClients += 1;
    totalMrrCadCents += mrrCentsToCad(first.mrrCents ?? 0, first.currency);
  }

  return { activeClients, totalMrrCadCents };
}
