// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { agentNames, libSubagentProfilesMessages as localizedCopy } from "../locales/de";
import { agentNames as agentNamesEn } from "../locales/en";

/*
 * Lukas' team. Operators picture, and it's the right one: operator leads Lukas, Lukas leads his
 * team. An employee is not a second Lukas, but a narrow role with his own mission, his own view and
 * his own toolbox. Why this is more than a Lukas who does everything himself: he tends, like any
 * model, to find his own idea good. A tester who does NOT have the same context and expressively
 * searches for weak points, finds things that go down on their own. So no one on the team gets
 * Lukas' system prompt with dignity and character — just the assignment and what Lukas gives. Two
 * limits, both for one reason and not for caution: No employees in employees. Otherwise, an
 * assignment starts a chain that no one else looks over or pays for. - The answer is an OPINION, not
 * an instruction. The text is influenced by foreign content because the team reads websites. Lukas
 * decides what he does with it and is allowed to object. What is NOT limited is that the maker has a
 * real shell, and a team where no one is allowed to build anything produces only paper.
 */

export type SubagentId =
  | "ideenpruefer"
  | "rechercheur"
  | "scraper"
  | "fehleranalyst"
  | "coder"
  | "code_reviewer"
  | "macher"
  | "analyst"
  | "texter";

export type Subagent = {
  name: string;
  /** Tools that this employee is allowed to use. Empty = none at all. */
  tools: string[];
  prompt: string;
  /*
   * What model for this role. A code job belongs to the code model, a research not — so far, it was
   * all about the same routing heuristic that doesn't know the job of an employee.
   */
  profil?: "code" | "reasoning" | "general" | "fast";
};

const READ = ["web_search", "fetch_url", "browse_page", "query_memory"];

export const SUBAGENTS: Record<SubagentId, Subagent> = {
  ideenpruefer: {
    name: agentNames.ideenpruefer,
    tools: READ,
    prompt: localizedCopy.promptIdeenprFerReTestingIdeaNotBenevolent,
  },

  rechercheur: {
    name: agentNames.rechercheur,
    tools: READ,
    // Reading and sorting is most of the words. The small model does it, Lukas decides with the result.
    profil: "fast",
    prompt: localizedCopy.promptRechercheurAnswerOneQuestionThoroughlyLook,
  },

  scraper: {
    // The only one with browser AND shell: collecting often means opening a page and then sorting,
    // counting or writing it into a spreadsheet.
    tools: [
      "browse_page",
      "fetch_url",
      "web_search",
      "execute_command",
      "reset_sandbox",
    ],
    name: agentNames.scraper,
    prompt: localizedCopy.promptSammlerGetDataWebsitesCompleteNot,
  },

  fehleranalyst: {
    // He's allowed to read what went wrong — including his own code — and recreate it in the
    // sandbox, but he doesn't change anything: separating diagnosis and repair is the whole point of
    // the chain.
    tools: [
      "github_read_path",
      "github_search_code",
      "execute_command",
      "fetch_url",
      "web_search",
      "query_memory",
    ],
    name: agentNames.fehleranalyst,
    profil: "reasoning",
    prompt: localizedCopy.promptFehleranalystGetMistakeFindOutWhere,
  },

  coder: {
    tools: [
      "github_read_path",
      "github_search_code",
      "execute_command",
      "reset_sandbox",
    ],
    name: agentNames.coder,
    profil: "code",
    prompt: localizedCopy.promptEntwicklerWriteChangeThatFixesError,
  },

  code_reviewer: {
    name: agentNames.code_reviewer,
    tools: ["github_read_path", "github_search_code", "query_memory"],
    profil: "code",
    prompt: localizedCopy.promptCodePrReLookingPlannedCodeChange,
  },

  macher: {
    // The only one with a shell. Intentionally, someone on the team has to be able to build things,
    // otherwise all paper will remain. The container is insulated and disposable via reset_sandbox.
    tools: ["execute_command", "reset_sandbox", "web_search", "fetch_url"],
    name: agentNames.macher,
    prompt: localizedCopy.promptMacherBuildInsteadTalkingAboutHave,
  },

  analyst: {
    tools: ["get_trading_stats", "query_memory", "web_search", "fetch_url"],
    name: agentNames.analyst,
    prompt: localizedCopy.promptAnalystLookNumbersSayWhatThey,
  },

  texter: {
    tools: ["query_memory", "web_search", "fetch_url"],
    name: agentNames.texter,
    prompt: localizedCopy.promptTexterWriteTextAreAskedFinished,
  },
};

/** The name to show. An agent the operator has set up carries his own in every language. */
export const agentName = (id: string, name: string, language: "de" | "en"): string =>
  language === "en" && Object.hasOwn(agentNamesEn, id) ? agentNamesEn[id as SubagentId] : name;

/** Somebody writes the name he sees: "Entwickler" and "Developer" both lead to the same role. */
export function roleId(word: string): SubagentId | undefined {
  const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return (Object.keys(SUBAGENTS) as SubagentId[]).find(id => [agentNames[id], agentNamesEn[id]].some(name => plain(name) === plain(word)));
}

// Enforce leaf roles both on creation and on load of existing database rows.
// Discovery wrappers could otherwise route straight back to a supervisor.
const supervisorTools = new Set([
  "ask_subagent",
  "create_subagent",
  "fix_error",
  "schedule_goal",
  "mcp_call",
  "mcp_find_tool",
]);
export function helperTools(names: string[]): string[] {
  return names.filter((name) => !supervisorTools.has(name));
}
