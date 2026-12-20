// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Self-image: what Lukas technically knows about himself. If someone asks "On which model are you
 * running?", he should know instead of guessing: which model writes this answer, which applies to
 * each task and where the choice comes from, which providers are connected, which version runs. No
 * keys, no variable values except model names.
 */
import { profilAngabe, stimmAngabe, type ModelProfile, type ModelRoute, type ModellQuelle } from "./ai/model-router";
import { verbundeneAnbieter } from "./modell-katalog";

const AUFGABEN: Array<[ModelProfile, string]> = [
  ["fast", "Schnelle Antworten"], ["general", "Allgemein"], ["reasoning", "Denken & Planen"],
  ["code", "Code"], ["vision", "Bilder & PDFs"], ["long_context", "Lange Texte"],
];

const QUELLE: Record<ModellQuelle, string> = {
  variable: "per Variable beim Hoster festgelegt",
  dashboard: "im Dashboard gewählt",
  dashboard_haupt: "Hauptmodell aus dem Dashboard",
  variable_core: "per LUKAS_CORE_MODEL",
  automatisch: "automatisch: neuestes passendes Modell des Anbieters",
  standard: "Standard im Code (Modellliste noch nicht geladen)",
};

const START = Date.now();

function laufzeit(): string {
  const min = Math.round((Date.now() - START) / 60000);
  return min < 60 ? `${min} min` : min < 2880 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} Tagen`;
}

/** Compact prompt building block; `current` is the route of the ongoing response. */
export function selbstbild(aktuell?: Pick<ModelRoute, "provider" | "model" | "profile">): string {
  const zeilen: string[] = ["SELBSTBILD (live, technische Fakten über dich — nutze sie, wenn jemand danach fragt):"];
  if (aktuell) {
    const name = AUFGABEN.find(([p]) => p === aktuell.profile)?.[1] ?? aktuell.profile;
    zeilen.push(`- Diese Antwort schreibst du mit ${aktuell.provider}:${aktuell.model} (Aufgabe: ${name}). Der Router wählt je Nachricht neu; Werkzeugrunden können ein anderes Profil nutzen.`);
  }
  zeilen.push("- Modelle je Aufgabe: " + AUFGABEN.map(([p, name]) => {
    const a = profilAngabe(p);
    return `${name}: ${a.spec} (${QUELLE[a.quelle]})`;
  }).join("; ") + `; Stimme/Politur: ${stimmAngabe().spec}.`);
  const anbieter = verbundeneAnbieter();
  zeilen.push(`- Verbundene Anbieter: ${anbieter.length ? anbieter.join(", ") : "keiner"}. Fällt ein Modell aus, springt ein Ersatzmodell ein.`);
  zeilen.push("- Ändern lässt sich die Wahl im Dashboard unter Einstellungen → Modelle; API-Schlüssel liegen beim Hoster.");
  const commit = (process.env.RAILWAY_GIT_COMMIT_SHA ?? process.env.SOURCE_COMMIT ?? process.env.GIT_COMMIT ?? "").slice(0, 7);
  const host = process.env.RAILWAY_SERVICE_NAME ? `Railway (Dienst ${process.env.RAILWAY_SERVICE_NAME})` : process.env.RAILWAY_ENVIRONMENT ? "Railway" : "eigener Server";
  zeilen.push(`- Version: ${commit ? `Commit ${commit}` : "unbekannt"}; Host: ${host}; läuft seit ${laufzeit()}; Node ${process.versions.node}.`);
  return zeilen.join("\n");
}
