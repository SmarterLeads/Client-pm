import { instantInIsoRange } from "./report-timezone.ts";

export type LeadContact = {
  contact_id: string;
  tags?: string[] | null;
  date_added?: string | null;
  lead_date?: string | null;
  appointment_booked_date?: string | null;
};

export type AppointmentOpportunity = {
  opportunity_id: string;
  contact_id?: string | null;
  appointment_booked_date?: string | null;
};

/** Tag text that marks a contact as spam or junk, including "spam contact". */
export function isSpamOrJunkContact(tags: string[] | null | undefined): boolean {
  if (!tags?.length) return false;
  return tags.some((tag) => {
    const normalized = tag.trim().toLowerCase();
    return normalized.includes("spam") || normalized.includes("junk");
  });
}

/** Audit lead instant: lead_date when it is filled, otherwise date_added. */
export function contactLeadTimestamp(contact: {
  lead_date?: string | null;
  date_added?: string | null;
}): string | null {
  const leadDate = contact.lead_date?.trim();
  if (leadDate) return leadDate;
  const added = contact.date_added?.trim();
  return added || null;
}

export function countQualifiedLeads(
  contacts: LeadContact[],
  startIso: string,
  endIso: string,
): number {
  let count = 0;
  for (const contact of contacts) {
    if (isSpamOrJunkContact(contact.tags)) continue;
    if (!instantInIsoRange(contactLeadTimestamp(contact), startIso, endIso)) continue;
    count += 1;
  }
  return count;
}

/**
 * One appointment per contact. A date stored on both the contact and an
 * opportunity counts once. Opportunities with no contact id count on their own.
 */
export function countDistinctAppointments(
  opportunities: AppointmentOpportunity[],
  contacts: LeadContact[],
  startIso: string,
  endIso: string,
): number {
  const counted = new Set<string>();

  for (const contact of contacts) {
    if (!instantInIsoRange(contact.appointment_booked_date, startIso, endIso)) continue;
    if (contact.contact_id) counted.add(`contact:${contact.contact_id}`);
  }

  for (const opportunity of opportunities) {
    if (!instantInIsoRange(opportunity.appointment_booked_date, startIso, endIso)) continue;
    if (opportunity.contact_id) {
      counted.add(`contact:${opportunity.contact_id}`);
      continue;
    }
    if (opportunity.opportunity_id) counted.add(`opportunity:${opportunity.opportunity_id}`);
  }

  return counted.size;
}
