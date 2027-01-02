// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { maintainWorkspace } from "./workspace/maintenance";
import { enabled } from "./modules";
import { setUsageTables } from "@workspace/lukas-core/hooks";
import { logger } from "@workspace/lukas-core/logger";
import { setFastServers } from "@workspace/lukas-core/model/fast-servers";
import { hostServers, refreshServers } from "../../../artifacts/api-server/src/lib/model-servers";
import { attachVideo } from "./video";
import { createApp } from "./app";
import { AppleStore } from "./apple-store";
import { Chats } from "./chat";
import { Computers } from "./computer";
import { personalSettings, personalReader, PersonalKnowledge } from "./personal-link";
import { readConfig } from "./config";
import { maintainVault } from "./vault-storage";
import { openDb, sweep } from "./db";
import { Identity } from "./identity";
import { Jobs } from "./jobs";
import { Keys } from "./keys";
import { railwayMachines } from "./machines";
import { codeMail, letterMail } from "./mail";
import { startIndexing } from "./memory-encoder";
import { News } from "./news";
import {ProjectWorker} from "./project-worker";
import { applePush, Push } from "./push";
import { nimbleResearch } from "../../../artifacts/api-server/src/lib/nimble-research";
import { outside } from "./tools";

// This service keeps its own accounts of what a call cost (plans.ts).
setUsageTables(false);
const config = readConfig(), pool = await openDb(config.databaseUrl);
const stopIndexing = startIndexing(pool);
const web = outside(config.braveKey, config.nimble ? nimbleResearch(pool) : undefined);
const machines = enabled("computer") && config.computers ? railwayMachines(config.computers) : undefined;
const jobs = new Jobs(pool), computers = machines && new Computers(pool, machines, config.grants);
// Only this service process gets a dedicated read-only connection. No Personal
// access token or connection setting belongs to the public account description.
const link = personalSettings(process.env);
const reader = link && personalReader(link);
const personal = link && reader ? new PersonalKnowledge(pool, reader, link) : undefined;
const keys = new Keys(pool, enabled("keys") ? config.secret : undefined), chats = new Chats(pool, config, web, jobs, computers, keys, personal);
const news = new News(pool, enabled("news") ? config.news : undefined, config.mail && letterMail(config.mail));
const push = new Push(pool, enabled("push") ? config : { app: config.app, apple: undefined }, applePush(config.push));
jobs.onKept = ({ account }) => void jobs.news(account).then((badge) => push.tellAccount(account, "job", { badge })).catch((error) => logger.warn({ err: String(error) }, "No notification about a job"));
const app = createApp({
  news, keys, push,
  pool, config, chats, jobs, web, computers, identity: new Identity(pool, config, config.mail && codeMail(config.mail)),
  store: new AppleStore(pool, config),
});

const servers = hostServers();
setFastServers(servers);
if (servers.length) await refreshServers(servers);
const every = (ms: number, work: () => Promise<unknown>) => setInterval(() => void work().catch((error) => logger.warn({ err: String(error) }, "Background work failed")), ms);
const projects=computers && config.ide ? new ProjectWorker({pool,web,config,machines:computers},chats,push) : undefined;
const timers = [every(60_000,async()=> (await import("./project-evidence")).reconcileProjects(pool)),every(4000,()=>chats.resumeChat()),...(projects?[every(3000,()=>projects.tick())]:[]),every(60_000, () => maintainVault(pool)), every(300_000, () => maintainWorkspace(pool, (a,p,e) => chats.aside(a,p,e))), every(3_600_000, () => sweep(pool)), every(2_000, () => chats.heed()), ...(enabled("push") && config.apple ? [every(4_000, () => push.tick()), every(600_000, () => push.probe())] : []), ...(config.jobs ? [every(30_000, () => jobs.tick((job) => chats.work(job)))] : []), ...(news.enabled ? [every(10_000, () => news.tick())] : []), ...(computers ? [every(30_000, () => computers.tick())] : []), ...(servers.length ? [every(60_000, () => refreshServers(servers))] : [])];

const listening = app.listen(config.port, () => logger.info({ port: config.port, apple: !!config.apple, google: !!config.google, x: !!config.x, ownKeys: keys.enabled, email: !!config.mail, computers: !!computers, jobs: config.jobs, ownServers: servers.length }, "Lukas cloud is running"));
if (config.apple) void push.probe().then((ready) => logger.info({ ready }, "Notifications"));
const stopVideo = attachVideo(listening, pool, config, chats);
// Never install packages in a user's first request. Configuration must opt in to
// computers, with a dedicated environment. Never retry a failed build in a loop.
if (machines && process.env.LUKAS_CLOUD_COMPUTER_PREPARE !== "off") {
  void machines.prepare(pool).then(
    () => logger.info("Computer base preparation finished"),
    () => logger.error("Computer base could not be prepared. Check the dedicated environment before retrying."),
  );
}
let ending = false;
const end = async () => {
  if (ending) return;
  ending = true;
  timers.forEach(clearInterval);
  stopIndexing();
  listening.close();
  await stopVideo();
  // Running answers get their moment, also when a new version takes over.
  await Promise.all([chats.close(20_000), jobs.close()]);
  listening.closeAllConnections();
  await reader?.end();
  await pool.end();
  process.exit(0);
};
process.on("SIGTERM", () => void end());
process.on("SIGINT", () => void end());
