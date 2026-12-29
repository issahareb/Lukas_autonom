// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libOwnServersMessages as localizedCopy } from "../locales/de";
/*
 * The operator's own model servers for quick answers (core: fast-servers.ts). They come from two
 * places: LUKAS_FAST_SERVERS at the host, and the settings page. Every minute Lukas asks each one
 * which models it offers, so a server that goes away or gets a new model needs no restart here.
 */
import { randomBytes } from "node:crypto";
import { db, aiCredentialsTable } from "@workspace/db";
import { eq, like } from "drizzle-orm";
import {
  fastServerRoutes, fastServers, MIN_CONTEXT, setFastServers, wakeFastServer, type FastModel,
} from "../../../../lib/lukas-core/src/model/fast-servers";
import { isChatModel } from "../../../../lib/lukas-core/src/model/auto-selection";
import { inferenceMode, loopbackEndpoint } from "@workspace/lukas-core/model/inference-mode";
import { modelRoutePolicyMessages } from "@workspace/lukas-core/locales/de";
import { quickTask } from "./ai/quick-task";
import { CredentialError, isPlaceholder } from "./ai-credentials";
import { hostServers, refreshServers, seen, serverAddress, serverModels, unencrypted, type ModelServer } from "./model-servers";
import { decrypt, encrypt, vaultReady } from "./vault";
import { logger } from "./logger";

const PREFIX = "server-";
const ID = /^server-[0-9a-f]{8}$/;
const MAX_SERVERS = 20;
type Row = typeof aiCredentialsTable.$inferSelect;
type Configured = ModelServer & { quelle: "hoster" | "dashboard" };

let configured: Configured[] = [];

const fromHost = (): Configured[] => hostServers().map((server) => ({ ...server, quelle: "hoster" }));

function fromRow(row: Row): Configured[] {
  if (!row.basisUrl) return [];
  let key: string | undefined;
  try { key = row.geheim ? decrypt(row.geheim) : undefined; }
  catch { logger.warn({ server: row.id }, "Key of an own server not decryptable"); return []; }
  return [{ id: row.id, name: row.bezeichnung || new URL(row.basisUrl).host, base: row.basisUrl, ...(key ? { key } : {}), quelle: "dashboard" }];
}

export async function loadOwnServers(): Promise<void> {
  try {
    const rows = await db.select().from(aiCredentialsTable).where(like(aiCredentialsTable.id, PREFIX + "%"));
    const host = fromHost();
    configured = [...host, ...rows.flatMap(fromRow).filter((row) => !host.some((h) => h.base === row.base))];
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : "?" }, "Own model servers not readable");
    if (!configured.length) configured = fromHost();
  }
  setFastServers(configured);
  if (configured.length) await refreshServers(configured);
}

export type OwnServer = {
  id: string; name: string; adresse: string; quelle: "hoster" | "dashboard"; erreichbar: boolean; modelle: string[];
  /** Why it currently gets no work, or what the operator should know. */
  hinweis?: string;
};
export function ownServersOverview(): OwnServer[] {
  const active = new Map(fastServers().map((server) => [server.base, server]));
  const blocked = !quickTask("chat") || !fastServerRoutes({ lookup: false, category: "chat", reason: "" }).length;
  return configured.map(({ id, name, base, quelle }) => {
    const state = seen.get(base), server = active.get(base);
    const models = (server?.models ?? []).filter((m) => isChatModel(m.id));
    const hint = !state?.reachable ? localizedCopy.notReachable
      : state.tooSmall ? localizedCopy.contextTooSmall(String(state.tooSmall))
      : !models.some((m) => !m.ohneWerkzeuge) ? localizedCopy.noToolModel
      : server?.resting ? localizedCopy.resting
      : blocked ? localizedCopy.blockedByRules
      : unencrypted(base) ? localizedCopy.unencrypted : undefined;
    return { id, name, adresse: base, quelle, erreichbar: !!state?.reachable, modelle: models.map((m) => m.id).slice(0, 20), ...(hint ? { hinweis: hint } : {}) };
  });
}

/** Check the server, then save it. Errors contain no key. */
export async function addOwnServer(input: { schluessel?: unknown; basisUrl?: unknown; bezeichnung?: unknown }): Promise<{ modelle: number }> {
  const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
  const key = text(input.schluessel), base = serverAddress(text(input.basisUrl));
  if (!base) throw new CredentialError(localizedCopy.addressNeeded);
  const mode = inferenceMode();
  if (mode === "invalid" || mode === "europe" || (mode === "local" && !loopbackEndpoint(base))) {
    throw new CredentialError(modelRoutePolicyMessages.deniedCheckRouteModelPolicyRefusesRoute);
  }
  if (key && isPlaceholder(key)) throw new CredentialError(localizedCopy.placeholder);
  if (key && !vaultReady()) throw new CredentialError(localizedCopy.vaultMissing);
  const existing = configured.find((server) => server.base === base);
  if (existing?.quelle === "hoster") throw new CredentialError(localizedCopy.alreadyThere);
  if (!existing && configured.length >= MAX_SERVERS) throw new CredentialError(localizedCopy.tooMany(String(MAX_SERVERS)));
  let models: FastModel[];
  try { models = await serverModels(base, key || undefined); }
  catch (err) {
    const status = /^HTTP (\d+)$/.exec(err instanceof Error ? err.message : "")?.[1];
    throw new CredentialError(status === "401" || status === "403" ? localizedCopy.keyRejected : localizedCopy.noAnswer);
  }
  const count = models.filter((m) => isChatModel(m.id)).length;
  if (!count) throw new CredentialError(localizedCopy.noModel);
  const values = {
    art: "server", geheim: key ? encrypt(key) : null, basisUrl: base,
    bezeichnung: text(input.bezeichnung).slice(0, 60) || null, updatedAt: new Date(),
  };
  await db.insert(aiCredentialsTable).values({ id: existing?.id ?? PREFIX + randomBytes(4).toString("hex"), ...values })
    .onConflictDoUpdate({ target: aiCredentialsTable.id, set: values });
  wakeFastServer(base);
  await loadOwnServers();
  logger.info({ server: new URL(base).host, modelle: count }, "Own model server added");
  return { modelle: count };
}

export async function removeOwnServer(id: string): Promise<boolean> {
  if (!ID.test(id)) return false;
  const gone = await db.delete(aiCredentialsTable).where(eq(aiCredentialsTable.id, id)).returning();
  await loadOwnServers();
  return gone.length > 0;
}

export const isOwnServerId = (id: string) => id === "server" || id.startsWith(PREFIX);
