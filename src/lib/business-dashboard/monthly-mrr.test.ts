import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  mrrCentsToCad,
  pointInTimeActiveMrr,
  type ClientMrrHistoryEvent,
} from "./monthly-mrr.ts";

function event(
  overrides: Partial<ClientMrrHistoryEvent> &
    Pick<ClientMrrHistoryEvent, "id" | "entityId" | "changedAt">,
): ClientMrrHistoryEvent {
  return {
    action: "update",
    status: "active",
    mrrCents: 10000,
    currency: "CAD",
    ...overrides,
  };
}

const aprilEnd = new Date("2026-04-30T23:59:59.999Z");
const juneEnd = new Date("2026-06-30T23:59:59.999Z");
const julyEnd = new Date("2026-07-31T23:59:59.999Z");

describe("pointInTimeActiveMrr", () => {
  it("converts USD at the flat 1.35 rate and leaves CAD unchanged", () => {
    assert.equal(mrrCentsToCad(10000, "CAD"), 10000);
    assert.equal(mrrCentsToCad(10000, "USD"), 13500);
    assert.equal(mrrCentsToCad(10000, null), 10000);
  });

  it("uses the MRR recorded at month end, not a later amount", () => {
    const clients = [{ id: "a", createdAt: "2026-04-23T00:00:00.000Z" }];
    const events = [
      event({
        id: "1",
        entityId: "a",
        changedAt: "2026-06-14T12:00:00.000Z",
        mrrCents: 50000,
      }),
      event({
        id: "2",
        entityId: "a",
        changedAt: "2026-07-31T12:00:00.000Z",
        mrrCents: 80000,
      }),
    ];

    assert.equal(pointInTimeActiveMrr(aprilEnd, clients, events), null);
    assert.deepEqual(pointInTimeActiveMrr(juneEnd, clients, events), {
      activeClients: 1,
      totalMrrCadCents: 50000,
    });
    assert.deepEqual(pointInTimeActiveMrr(julyEnd, clients, events), {
      activeClients: 1,
      totalMrrCadCents: 80000,
    });
  });

  it("drops a client who was no longer active at month end", () => {
    const clients = [{ id: "a", createdAt: "2026-06-01T00:00:00.000Z" }];
    const events = [
      event({
        id: "1",
        entityId: "a",
        action: "insert",
        changedAt: "2026-06-01T00:00:00.000Z",
        mrrCents: 40000,
      }),
      event({
        id: "2",
        entityId: "a",
        changedAt: "2026-06-08T00:00:00.000Z",
        status: "churned",
        mrrCents: 40000,
      }),
    ];

    assert.deepEqual(pointInTimeActiveMrr(juneEnd, clients, events), {
      activeClients: 0,
      totalMrrCadCents: 0,
    });
  });

  it("keeps a client who was active at month end and churned later", () => {
    const clients = [{ id: "a", createdAt: "2026-06-01T00:00:00.000Z" }];
    const events = [
      event({
        id: "1",
        entityId: "a",
        changedAt: "2026-06-14T00:00:00.000Z",
        mrrCents: 25000,
        currency: "USD",
      }),
      event({
        id: "2",
        entityId: "a",
        changedAt: "2026-07-06T00:00:00.000Z",
        status: "churned",
        mrrCents: 25000,
        currency: "USD",
      }),
    ];

    assert.deepEqual(pointInTimeActiveMrr(juneEnd, clients, events), {
      activeClients: 1,
      totalMrrCadCents: 33750,
    });
    assert.deepEqual(pointInTimeActiveMrr(julyEnd, clients, events), {
      activeClients: 0,
      totalMrrCadCents: 0,
    });
  });

  it("ignores on-hold, setup, and prospect clients", () => {
    const clients = [
      { id: "hold", createdAt: "2026-06-01T00:00:00.000Z" },
      { id: "setup", createdAt: "2026-06-01T00:00:00.000Z" },
    ];
    const events = [
      event({
        id: "1",
        entityId: "hold",
        changedAt: "2026-06-14T00:00:00.000Z",
        status: "on_hold",
        mrrCents: 90000,
      }),
      event({
        id: "2",
        entityId: "setup",
        changedAt: "2026-06-14T00:00:00.000Z",
        status: "setup",
        mrrCents: 10000,
      }),
    ];

    assert.deepEqual(pointInTimeActiveMrr(juneEnd, clients, events), {
      activeClients: 0,
      totalMrrCadCents: 0,
    });
  });

  it("excludes a client deleted before the cutoff and includes one deleted after", () => {
    const clients = [{ id: "stays", createdAt: "2026-06-10T00:00:00.000Z" }];
    const events = [
      event({
        id: "1",
        entityId: "gone",
        action: "insert",
        changedAt: "2026-06-07T00:00:00.000Z",
        mrrCents: 10000,
      }),
      event({
        id: "2",
        entityId: "gone",
        action: "delete",
        changedAt: "2026-06-07T01:00:00.000Z",
        status: null,
        mrrCents: null,
        currency: null,
      }),
      event({
        id: "3",
        entityId: "stays",
        action: "insert",
        changedAt: "2026-06-10T00:00:00.000Z",
        mrrCents: 20000,
      }),
      event({
        id: "4",
        entityId: "stays",
        action: "delete",
        changedAt: "2026-07-02T00:00:00.000Z",
        status: null,
        mrrCents: null,
        currency: null,
      }),
    ];

    assert.deepEqual(pointInTimeActiveMrr(juneEnd, clients, events), {
      activeClients: 1,
      totalMrrCadCents: 20000,
    });
  });

  it("returns null when same-timestamp snapshots disagree", () => {
    const clients = [{ id: "a", createdAt: "2026-06-01T00:00:00.000Z" }];
    const events = [
      event({
        id: "1",
        entityId: "a",
        changedAt: "2026-06-14T00:00:00.000Z",
        mrrCents: 10000,
      }),
      event({
        id: "2",
        entityId: "a",
        changedAt: "2026-06-14T00:00:00.000Z",
        mrrCents: 20000,
      }),
    ];

    assert.equal(pointInTimeActiveMrr(juneEnd, clients, events), null);
  });

  it("returns zero when nobody had been created yet", () => {
    const clients = [{ id: "a", createdAt: "2026-07-17T00:00:00.000Z" }];
    assert.deepEqual(pointInTimeActiveMrr(juneEnd, clients, []), {
      activeClients: 0,
      totalMrrCadCents: 0,
    });
  });
});
