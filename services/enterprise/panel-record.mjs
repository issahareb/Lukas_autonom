// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// The same closed record schema runs in the frame, the review window and the API.
// No HTML, customer details, links, notes, API endpoints or page instructions.
export const kinds = Object.freeze(["order", "quote", "ticket"]);
export const stages = Object.freeze(["open", "waiting", "ready", "closed"]);
export function fields(value, names) {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).every(key => names.includes(key));
}

export function checkedRecord(value) {
  if (!fields(value, ["ref", "kind", "stage", "items", "due"])) return null;
  const { ref, kind, stage, items, due } = value;
  if (!kinds.includes(kind) || !stages.includes(stage) || typeof ref !== "string" ||
      !/^[A-Z]{1,6}-[0-9]{1,9}$/.test(ref)) return null;
  const record = { ref, kind, stage };
  if (Object.hasOwn(value, "items")) {
    if (!Number.isInteger(items) || items < 1 || items > 10000) return null;
    record.items = items;
  }
  if (Object.hasOwn(value, "due")) {
    if (typeof due !== "string" || !/^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/.test(due) ||
        !Number.isFinite(Date.parse(due)) || new Date(due).toISOString().slice(0, 10) !== due) return null;
    record.due = due;
  }
  return record;
}
