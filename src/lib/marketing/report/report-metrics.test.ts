import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  isMetaAdsPlatform,
  metaConfiguredCountByDate,
  sumDailyConversions,
  withAlignedConversions,
} from "./align-daily-conversions.ts";
import {
  countDistinctAppointments,
  countQualifiedLeads,
  isSpamOrJunkContact,
} from "./qualified-ghl-leads.ts";
import { instantInIsoRange, reportWindows, zonedIsoDate } from "./report-timezone.ts";

describe("America/Toronto report windows", () => {
  it("keeps 30 Nov 2026 evening Toronto on November, not December UTC", () => {
    const eveningToronto = new Date("2026-12-01T03:30:00.000Z");
    assert.equal(zonedIsoDate(eveningToronto), "2026-11-30");
    const windows = reportWindows({ kind: "mtd" }, eveningToronto);
    assert.equal(windows.currentStart, "2026-11-01");
    assert.equal(windows.currentEnd, "2026-11-29");
  });

  it("treats a UTC-midnight timestamp as the previous Toronto evening", () => {
    assert.equal(
      instantInIsoRange("2026-11-01T03:00:00.000Z", "2026-11-01", "2026-11-30"),
      false,
    );
    assert.equal(
      instantInIsoRange("2026-11-01T05:00:00.000Z", "2026-11-01", "2026-11-30"),
      true,
    );
  });
});

describe("qualified GHL leads and appointments", () => {
  const contacts = [
    {
      contact_id: "a",
      tags: [],
      date_added: "2026-11-10T15:00:00.000Z",
      lead_date: null,
    },
    {
      contact_id: "b",
      tags: ["spam contact"],
      date_added: "2026-11-11T15:00:00.000Z",
      lead_date: null,
    },
    {
      contact_id: "c",
      tags: ["Junk"],
      date_added: "2026-11-12T15:00:00.000Z",
      lead_date: null,
    },
    {
      contact_id: "d",
      tags: [],
      date_added: "2026-10-01T15:00:00.000Z",
      lead_date: "2026-11-20T15:00:00.000Z",
    },
  ];

  it("counts contacts by lead date in Toronto and drops spam or junk tags", () => {
    assert.equal(isSpamOrJunkContact(["spam contact"]), true);
    assert.equal(countQualifiedLeads(contacts, "2026-11-01", "2026-11-30"), 2);
  });

  it("counts an appointment stored on both the contact and the opportunity once", () => {
    const opportunities = [
      { opportunity_id: "o1", contact_id: "a", appointment_booked_date: "2026-11-15T15:00:00.000Z" },
      { opportunity_id: "o2", contact_id: "b", appointment_booked_date: "2026-11-16T15:00:00.000Z" },
    ];
    const withDates = contacts.map((contact) =>
      contact.contact_id === "a" || contact.contact_id === "b"
        ? { ...contact, appointment_booked_date: "2026-11-15T18:00:00.000Z" }
        : contact,
    );
    assert.equal(
      countDistinctAppointments(opportunities, withDates, "2026-11-01", "2026-11-30"),
      2,
    );
  });
});

describe("aligned conversions", () => {
  it("keeps the Google account total and replaces Meta with configured actions", () => {
    const pairSet = new Set(["meta::offsite_conversion.custom.832067156509947"]);
    const byDate = metaConfiguredCountByDate(
      [
        {
          occurred_on: "2026-11-02",
          event_count: 7,
          event_name: "offsite_conversion.custom.832067156509947",
          platform: "facebook",
        },
        {
          occurred_on: "2026-11-02",
          event_count: 22,
          event_name: "offsite_conversion.custom.1085934591498527",
          platform: "meta",
        },
      ],
      pairSet,
    );
    const rows = withAlignedConversions(
      [
        { report_date: "2026-11-02", platform: "google", conversions: 48.91 },
        { report_date: "2026-11-02", platform: "meta", conversions: 64 },
        { report_date: "2026-11-02", platform: "meta", conversions: 64 },
      ],
      byDate,
      (reportDate, conversions) => ({ report_date: reportDate, platform: "meta", conversions }),
      { start: "2026-11-01", end: "2026-11-30" },
    );
    assert.equal(sumDailyConversions(rows.filter((row) => row.platform === "google")), 48.91);
    assert.equal(sumDailyConversions(rows.filter((row) => isMetaAdsPlatform(row.platform))), 7);
    assert.equal(sumDailyConversions(rows), 55.91);
  });
});
