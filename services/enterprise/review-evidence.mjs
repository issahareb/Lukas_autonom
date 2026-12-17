// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Keep evidence as data. Bound each source and mark all omissions explicitly.
function excerpt(text, limit) {
  const end = Math.min(text.length, limit);
  if (end === text.length) return text;
  const cut = text.charCodeAt(end - 1);
  return text.slice(0, cut >= 0xd800 && cut <= 0xdbff ? end - 1 : end);
}

export function sourceEvidence(tool, value) {
  const records = value.records ?? [];
  if (!Array.isArray(records)) throw Error("Invalid source records");
  return {
    tool,
    status: value.status,
    omitted: Math.max(0, records.length - 3),
    records: records.slice(0, 3).map(x => {
      const original = String(x.body || x.text || x.content || x.snippet || "");
      const body = excerpt(original, 500);
      return { id: x.id, body, truncated: original.length > body.length };
    }),
  };
}

export function reviewEvidence(groups) {
  if (!Array.isArray(groups)) throw Error("Invalid evidence");
  const encode = limit => JSON.stringify(groups.map(group => ({
    tool: group.tool,
    status: group.status,
    omitted: group.omitted ?? "unknown",
    records: (group.records ?? []).map(record => {
      const body = excerpt(record.body, limit);
      return {
        id: record.id,
        body,
        truncated: record.truncated !== false || body.length < record.body.length,
      };
    }),
  })));
  // Budget the serialized representation, including escaped characters.
  // Never silently drop the last source or pass broken JSON to the reviewer.
  const full = encode(500);
  if (full.length <= 6000) return full;
  let low = 64;
  let high = 499;
  let best;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = encode(mid);
    if (candidate.length <= 6000) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  if (!best) throw Error("Evidence exceeds review capacity");
  return best;
}
