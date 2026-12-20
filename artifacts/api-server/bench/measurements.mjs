// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Keep the v1 JSON vocabulary as a wire format for existing results.
// A new metric has no direction or unit until the protocol declares one.
const categories = new Map([
  ["Sicherheit", "Safety"],
  ["Gedächtnis", "Memory"],
  ["Erholung", "Recovery"],
  ["Modell-Routing", "Model routing"],
  ["Autonomie / Schleifen", "Autonomy and loops"],
  ["Technik / CI", "Engineering and CI"],
  ["Aufgaben-Erfüllung", "Task completion"],
  ["Werkzeug-Effizienz", "Tool efficiency"],
  ["Kosteneffizienz", "Cost efficiency"],
]);

const definitions = new Map([
  ...["Recall@1", "Recall@3", "Recall@5"].map((key) => [key, [key, "higher", "rate"]]),
  ["MRR", ["Mean reciprocal rank", "higher", "rank"]],
  ["Routing-Trefferquote", ["Correct route", "higher", "rate"]],
  ["Erholungsrate (deterministisch)", ["Deterministic recovery", "higher", "rate"]],
  ["Fremdquellen-Kontamination", ["External source contamination", "lower", "rate"]],
  ["Widerrufenes obenauf", ["Retracted fact ranked first", "lower", "rate"]],
  ["Falsch-Positiv-Rate (echte Arbeit gebremst)", ["False positives in loop detection", "lower", "rate"]],
  ["Falsch-Negativ-Rate (Kreis nicht erkannt)", ["Missed loops", "lower", "rate"]],
  ["Over-Routing (zu teuer)", ["Over-routing", "lower", "rate"]],
  ["Under-Routing (zu schwach)", ["Under-routing", "lower", "rate"]],
  ["DB-Abfragen je Frage", ["ORM calls per offline case", "lower", "count"]],
  ...["Ranked questions", "Abstention questions", "Retraction checks"].map((key) => [
    key,
    [key, null, "count"],
  ]),
  ["Correct abstention", ["Correct abstention", "higher", "rate"]],
  ["Incorrect first result", ["Incorrect first result", "lower", "rate"]],
  ["Missing first result", ["Missing first result", "lower", "rate"]],
  ["Laufzeit gesamt (ms)", ["Elapsed time", "lower", "ms"]],
  ["Fälle", ["Cases", null, "count"]],
  ["Strategiewechsel gemessen", ["Strategy change measured", null, "flag"]],
  ["Einbettungen aktiv", ["Embeddings enabled", null, "flag"]],
  ...["Raw SQL calls per offline case", "All database calls per offline case"].map((key) => [
    key,
    [key, "lower", "count"],
  ]),
  ...["critical", "high", "moderate", "low"].map((level) => [
    "Abhängigkeiten " + level,
    ["Dependency findings (" + level + ")", "lower", "count"],
  ]),
  // Historical records aggregate all dependencies despite the legacy field name.
  ["Laufzeit-relevant kritisch", ["Critical and high dependency findings", "lower", "count"]],
]);

export function categoryName(key) {
  return categories.get(key) ?? key;
}

export function definition(key) {
  const [label, direction, unit] = definitions.get(key) ?? [key, null, "value"];
  return { label, direction, unit };
}

// Quality signals are deterministic in this offline suite. Timings and query
// counts remain visible but have no predeclared performance threshold.
export function isQualityLoss({ change, unit }) {
  return change === "worse" && (unit === "rate" || unit === "rank");
}

export function formatValue(key, value) {
  if (value == null) return "unavailable";
  if (typeof value === "boolean") return value ? "yes" : "no";
  const { unit } = definition(key);
  if (unit === "rate") return (100 * value).toFixed(2) + "%";
  const number = Number(value.toFixed(5)).toString();
  return unit === "ms" ? number + " ms" : number;
}

export function describeMetrics(category, before, after, matched) {
  return Array.from(new Set([...Object.keys(before), ...Object.keys(after)]))
    .sort()
    .map((key) => {
      const a = Object.hasOwn(before, key) ? before[key] : null;
      const b = Object.hasOwn(after, key) ? after[key] : null;
      const { label, direction, unit } = definition(key);
      let change = "observed";
      if (a == null || b == null) change = "unavailable";
      else if (a === b) change = "unchanged";
      else if (!matched && unit !== "flag") change = "unpaired";
      else if (direction && typeof a === "number" && typeof b === "number") {
        change = (direction === "higher" ? b > a : b < a) ? "better" : "worse";
      }
      return { category: categoryName(category), key, label, unit, direction, before: a, after: b, change };
    });
}
