// SPDX-License-Identifier: AGPL-3.0-only
// Only compiled-in adapters can be activated. No user-controlled module paths.
const groups = {
  github: ["github_list_repos","github_read_path","github_search_code","read_code_proposal","propose_code_change"],
  trading: ["get_trading_stats"],
} as const;
type Group = keyof typeof groups;
const names = Object.keys(groups) as Group[];

export function enabledAdapters(raw: string | undefined) {
  if (raw === undefined) return new Set<Group>(names);
  if (raw === "none") return new Set<Group>();
  const result = new Set<Group>();
  for (const token of raw.split(",")) {
    const group = names.find(name => name === token.trim());
    if (!group || result.has(group)) throw Error("Invalid LUKAS_OPTIONAL_TOOLS");
    result.add(group);
  }
  return result;
}
const enabled = enabledAdapters(process.env.LUKAS_OPTIONAL_TOOLS);
export function adapterEnabled(group: Group) { return enabled.has(group); }
export function toolEnabled(tool: string) {
  return names.every(group => enabled.has(group) || !groups[group].some(name => name === tool));
}
