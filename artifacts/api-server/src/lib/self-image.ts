// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Self-image: what Lukas technically knows about himself. If someone asks "On which model are you
 * running?", he should know instead of guessing: which model writes this answer, which applies to
 * each task and where the choice comes from, which providers are connected, which version runs. No
 * keys, no variable values except model names.
 */
import { profilAngabe as profileField, stimmAngabe as voiceField, type ModelProfile, type ModelRoute, type ModellQuelle as ModelSource } from "./ai/model-router";
import { verbundeneAnbieter as connectedProvider } from "./model-catalog";

const TASKS: Array<[ModelProfile, string]> = [
  ["fast", "Schnelle Antworten"], ["general", "Allgemein"], ["reasoning", "Denken & Planen"],
  ["code", "Code"], ["vision", "Bilder & PDFs"], ["long_context", "Lange Texte"],
];

const SOURCE: Record<ModelSource, string> = {
  variable: "per Variable beim Hoster festgelegt",
  dashboard: "im Dashboard gewählt",
  dashboard_haupt: "Hauptmodell aus dem Dashboard",
  variable_core: "per LUKAS_CORE_MODEL",
  automatisch: "automatisch: neuestes passendes Modell des Anbieters",
  standard: "Standard im Code (Modellliste noch nicht geladen)",
};

const START = Date.now();

function runtime(): string {
  const min = Math.round((Date.now() - START) / 60000);
  return min < 60 ? `${min} min` : min < 2880 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} Tagen`;
}

/** Compact prompt building block; `current` is the route of the ongoing response. */
function selfImage(current?: Pick<ModelRoute, "provider" | "model" | "profile">): string {
  const lines: string[] = ["SELBSTBILD (live, technische Fakten über dich — nutze sie, wenn jemand danach fragt):"];
  if (current) {
    const name = TASKS.find(([p]) => p === current.profile)?.[1] ?? current.profile;
    lines.push(`- Diese Antwort schreibst du mit ${current.provider}:${current.model} (Aufgabe: ${name}). Der Router wählt je Nachricht neu; Werkzeugrunden können ein anderes Profil nutzen.`);
  }
  lines.push("- Modelle je Aufgabe: " + TASKS.map(([p, name]) => {
    const a = profileField(p);
    return `${name}: ${a.spec} (${SOURCE[a.quelle]})`;
  }).join("; ") + `; Stimme/Politur: ${voiceField().spec}.`);
  const providerValue = connectedProvider();
  lines.push(`- Verbundene Anbieter: ${providerValue.length ? providerValue.join(", ") : "keiner"}. Fällt ein Modell aus, springt ein Ersatzmodell ein.`);
  lines.push("- Ändern lässt sich die Wahl im Dashboard unter Einstellungen → Modelle; API-Schlüssel liegen beim Hoster.");
  const commit = (process.env.RAILWAY_GIT_COMMIT_SHA ?? process.env.SOURCE_COMMIT ?? process.env.GIT_COMMIT ?? "").slice(0, 7);
  const host = process.env.RAILWAY_SERVICE_NAME ? `Railway (Dienst ${process.env.RAILWAY_SERVICE_NAME})` : process.env.RAILWAY_ENVIRONMENT ? "Railway" : "eigener Server";
  lines.push(`- Version: ${commit ? `Commit ${commit}` : "unbekannt"}; Host: ${host}; läuft seit ${runtime()}; Node ${process.versions.node}.`);
  return lines.join("\n");
}

// Preserve the existing module API for consumers.
export { selfImage as selbstbild };
