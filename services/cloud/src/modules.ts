// SPDX-License-Identifier: AGPL-3.0-only
const groups = ["computer", "web", "news", "push", "media", "keys"] as const;
type Group = typeof groups[number];
export function cloudModules(raw?: string): Set<Group> {
  if (raw === undefined || raw === "all") return new Set(groups);
  const selected = new Set<Group>();
  if (raw !== "core") for (const token of raw.split(",")) {
    const group = groups.find(name => token.trim() === name);
    if (!group || selected.has(group)) throw Error("Invalid LUKAS_CLOUD_MODULES");
    selected.add(group);
  }
  return selected;
}
const active = cloudModules(process.env.LUKAS_CLOUD_MODULES);
export const enabled = (name: Group) => active.has(name);
export function available(name: string) {
  if (name.startsWith("computer_")) return enabled("computer") && (name !== "computer_download" || enabled("web"));
  if (name === "fetch_url" || name === "web_search") return enabled("web");
  return ["save_memory","forget_memory","search_memory","plan_job","list_jobs","delete_job"].includes(name);
}
export const paths: Record<Group,string[]> = {
  web: ["/api/cloud/meet/website"], news: ["/api/cloud/news","/api/cloud/news-mails"],
  computer: ["/api/cloud/computer"], keys: ["/api/cloud/keys"],
  push: ["/api/cloud/push","/api/lukas/push"], media: ["/api/media","/api/attachments"],
};
