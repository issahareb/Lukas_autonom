// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libSelfImageMessages as localizedCopy } from "../locales/de";
/*
 * Self-image: what Lukas technically knows about himself. If someone asks "On which model are you
 * running?", he should know instead of guessing: which model writes this answer, which applies to
 * each task and where the choice comes from, which providers are connected, which version runs. No
 * keys, no variable values except model names.
 */
import { profileField, voiceField, type ModelProfile, type ModelRoute, type ModelSource } from "./ai/model-router";
import { connectedProvider } from "./model-catalog";
import { fastServers } from "../../../../lib/lukas-core/src/model/fast-servers";

const TASKS: Array<[ModelProfile, string]> = [
  ["fast", localizedCopy.tasksQuickAnswers], ["general", "Allgemein"], ["reasoning", "Denken & Planen"],
  ["code", "Code"], ["vision", "Bilder & PDFs"], ["long_context", "Lange Texte"],
];

const SOURCE: Record<ModelSource, string> = {
  variable: localizedCopy.variableSourceSetVariableHoster,
  dashboard: localizedCopy.dashboardSourceSelectedDashboard,
  dashboard_haupt: localizedCopy.sourceMainModelDashboard,
  variable_core: "per LUKAS_CORE_MODEL",
  automatisch: localizedCopy.automatischSourceAutomaticLatestSuitableModelProvider,
  standard: localizedCopy.standardSourceStandardCodeModelListNot,
};

const START = Date.now();

function runtime(): string {
  const min = Math.round((Date.now() - START) / 60000);
  return min < 60 ? `${min} min` : min < 2880 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} Tagen`;
}

/** Compact prompt building block; `current` is the route of the ongoing response. */
export function selfImage(current?: Pick<ModelRoute, "provider" | "model" | "profile">): string {
  const lines: string[] = [localizedCopy.linesSelfImageSelfLiveTechnicalFactsAbout];
  if (current) {
    const name = TASKS.find(([p]) => p === current.profile)?.[1] ?? current.profile;
    lines.push(localizedCopy.selfImageWriteAnswerTaskRouterDials(`${current.provider}`, `${current.model}`, `${name}`));
  }
  lines.push(localizedCopy.selfImageModelsPerTask + TASKS.map(([p, name]) => {
    const a = profileField(p);
    return `${name}: ${a.spec} (${SOURCE[a.quelle]})`;
  }).join("; ") + `; Stimme/Politur: ${voiceField().spec}.`);
  const providerValue = connectedProvider();
  lines.push(localizedCopy.selfImageConnectedVendorsIfOneModel(`${providerValue.length ? providerValue.join(", ") : "keiner"}`));
  const own = fastServers().filter((server) => server.models.length);
  if (own.length) lines.push(localizedCopy.selfImageOwnServers(own.length, [...new Set(own.flatMap((server) => server.models.map((m) => m.id)))].slice(0, 6).join(", "), own.filter((server) => server.resting).length));
  lines.push(localizedCopy.selfImageChangeChoiceDashboardUnderSettings);
  const commit = (process.env.RAILWAY_GIT_COMMIT_SHA ?? process.env.SOURCE_COMMIT ?? process.env.GIT_COMMIT ?? "").slice(0, 7);
  const host = process.env.RAILWAY_SERVICE_NAME ? `Railway (Dienst ${process.env.RAILWAY_SERVICE_NAME})` : process.env.RAILWAY_ENVIRONMENT ? "Railway" : "eigener Server";
  lines.push(localizedCopy.selfImageVersionHostRunsSinceNode(`${commit ? `Commit ${commit}` : "unbekannt"}`, `${host}`, `${runtime()}`, `${process.versions.node}`));
  return lines.join("\n");
}

// Preserve the existing module API for consumers.
export { selfImage as selbstbild };
