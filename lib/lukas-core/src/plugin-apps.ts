// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
/*
 * The services people already know from other assistants. Addresses are the vendors' own MCP servers.
 * A service is only listed when its sign-in accepts a self-hosted installation: several vendors
 * (Slack, HubSpot, Asana, Box, Figma, Dropbox, Vercel) admit only apps they registered themselves,
 * so a tile for them would end in an error.
 *
 * `words` decide whether a service fits what the operator writes about. They run on this
 * installation only and never leave it.
 */
export type PluginApp = {
  id: string;
  name: string;
  /** The vendor's MCP server. Without an address the ability is built into Lukas. */
  url?: string;
  /** Google admits only the operator's own app. These are the grants asked for. */
  scopes?: readonly string[];
  /** The vendor registers public clients only (PKCE without a client secret). */
  publicClient?: true;
  /** Built-in tools that count as use of this service. */
  tools?: readonly string[];
  words: RegExp;
};

const google = "https://www.googleapis.com/auth/";

/** The order is the starting point for a new installation, before there is any use to learn from. */
export const pluginApps: readonly PluginApp[] = [
  { id: "gmail", name: "Gmail", url: "https://gmailmcp.googleapis.com/mcp/v1", scopes: [google + "gmail.readonly", google + "gmail.compose"],
    words: /\bgmail\b|google ?mail/i },
  { id: "calendar", name: "Google Calendar", url: "https://calendarmcp.googleapis.com/mcp/v1",
    scopes: [google + "calendar.calendarlist.readonly", google + "calendar.events.freebusy", google + "calendar.events"],
    words: /kalender|calendar|\btermine?n?\b|\bappointments?\b|\bmeetings?\b/i },
  { id: "drive", name: "Google Drive", url: "https://drivemcp.googleapis.com/mcp/v1", scopes: [google + "drive.readonly", google + "drive.file"],
    words: /google ?(?:drive|docs|sheets|slides|tabellen)|\bdrive\b/i },
  { id: "notion", name: "Notion", url: "https://mcp.notion.com/mcp", words: /\bnotion\b/i },
  { id: "github", name: "GitHub", tools: ["github_list_repos", "github_read_path", "github_search_code", "propose_code_change", "read_code_proposal"],
    words: /git ?hub|\brepos?(?:itor(?:y|ies))?\b|pull ?requests?|\bcommits?\b/i },
  { id: "mail", name: "E-Mail", tools: ["email_search", "email_read", "email_send"],
    words: /\be-?mails?\b|\bmails?\b|postfach|\binbox\b|newsletter/i },
  { id: "canva", name: "Canva", url: "https://mcp.canva.com/mcp", words: /\bcanva\b|\bflyer\b|\bplakate?\b|\bposters?\b|präsentation|presentation/i },
  { id: "phone", name: "Telefon", tools: ["ruf_an", "plane_rueckruf", "telefon_status", "telefon_hinweis", "telefon_kontakte"],
    words: /telefon|\banrufe?n?\b|\bruf\b|rückruf|phone|\bcall (?:him|her|them|back)\b/i },
  { id: "browser", name: "Browser", tools: ["browser_do", "browse_page", "browser_uebergabe"],
    words: /\bbrowser\b|\bwebse?ite?\b|formular|\bbuchen?\b|\bbook(?:ing)?\b/i },
  { id: "motion", name: "Motion-Videos", tools: ["motion_video"],
    words: /motion|\b(?:werbe|erklär|produkt|image)-?(?:video|film|clip)|\b(?:product|explainer|promo) video/i },
  { id: "higgsfield", name: "Higgsfield", url: "https://mcp.higgsfield.ai/mcp", tools: ["generate_image", "generate_video"],
    words: /higgsfield|\bvideos?\b|\bbilder?\b|\bimages?\b|\breels?\b/i },
  { id: "kling", name: "Kling", url: "https://kling.ai/mcp", publicClient: true, words: /\bkling\b/i },
  { id: "runway", name: "Runway", url: "https://mcp.runwayml.com/mcp", words: /\brunway(?:ml)?\b/i },
  { id: "recraft", name: "Recraft", url: "https://mcp.recraft.ai/mcp", publicClient: true, words: /recraft|\blogos?\b|\bicons?\b|vektor|\bvector\b/i },
  { id: "fal", name: "fal", url: "https://mcp.fal.ai/mcp", words: /\bfal\.ai\b/i },
  { id: "stripe", name: "Stripe", url: "https://mcp.stripe.com/", words: /\bstripe\b|\babos?\b|subscription|zahlungslink|payment link/i },
  { id: "paypal", name: "PayPal", url: "https://mcp.paypal.com/mcp", words: /pay ?pal|\brechnung(?:en)?\b|\binvoices?\b/i },
  { id: "todoist", name: "Todoist", url: "https://ai.todoist.net/mcp", words: /todoist|\bto-?dos?\b|aufgabenliste|task ?list|einkaufsliste|shopping list/i },
  { id: "calendly", name: "Calendly", url: "https://mcp.calendly.com/", words: /calendly|terminbuchung|buchungslink|booking link/i },
  { id: "atlassian", name: "Jira and Confluence", url: "https://mcp.atlassian.com/v1/mcp/authv2", words: /\bjira\b|confluence|atlassian|\btickets?\b/i },
  { id: "linear", name: "Linear", url: "https://mcp.linear.app/mcp", words: /\blinear\b/i },
  { id: "clickup", name: "ClickUp", url: "https://mcp.clickup.com/mcp", words: /click ?up/i },
  { id: "monday", name: "monday.com", url: "https://mcp.monday.com/mcp", words: /monday\.com/i },
  { id: "airtable", name: "Airtable", url: "https://mcp.airtable.com/mcp", publicClient: true, words: /airtable/i },
  { id: "miro", name: "Miro", url: "https://mcp.miro.com/", words: /\bmiro\b|whiteboard/i },
  { id: "wordpress", name: "WordPress", url: "https://public-api.wordpress.com/wpcom/v2/mcp/v1", words: /word ?press|blog(?:beitrag|artikel| ?post)/i },
  { id: "webflow", name: "Webflow", url: "https://mcp.webflow.com/mcp", words: /webflow/i },
  { id: "wix", name: "Wix", url: "https://mcp.wix.com/mcp", words: /\bwix\b/i },
  { id: "mailchimp", name: "Mailchimp", url: "https://mcp.mailchimp.com/mcp", publicClient: true, words: /mail ?chimp|newsletter/i },
  { id: "google-ads", name: "Google Ads", words: /google ?ads|google ?anzeigen|adwords/i },
  { id: "meta-ads", name: "Meta Ads", words: /meta ?ads|(?:facebook|instagram)[ -]?(?:ads|anzeigen|werbung|kampagnen?|campaigns?)/i },
  { id: "zapier", name: "Zapier", url: "https://mcp.zapier.com/api/v1/connect", words: /zapier/i },
  { id: "make", name: "Make", url: "https://mcp.make.com/", words: /\bmake\.com\b|integromat/i },
  { id: "fireflies", name: "Fireflies", url: "https://api.fireflies.ai/mcp", words: /fireflies|transkript|transcript|besprechungsnotiz|meeting notes/i },
  { id: "granola", name: "Granola", url: "https://mcp.granola.ai/mcp", words: /\bgranola\b/i },
  { id: "supabase", name: "Supabase", url: "https://mcp.supabase.com/mcp", words: /supabase/i },
  { id: "sentry", name: "Sentry", url: "https://mcp.sentry.dev/mcp", words: /\bsentry\b/i },
];

const byHost = new Map(pluginApps.flatMap(app => app.url ? [[new URL(app.url).hostname, app] as const] : []));

/** A connection belongs to a known service by its host. The path can differ between vendor versions. */
export function pluginAppFor(url: string): PluginApp | undefined {
  try {
    const target = new URL(url);
    return target.protocol === "https:" && !target.port ? byHost.get(target.hostname) : undefined;
  } catch { return undefined; }
}
export const pluginApp = (id: unknown): PluginApp | undefined => pluginApps.find(app => app.id === id);

const CHANGES = new Set(("add archive assign book buy cancel charge close copy create delete deploy duplicate edit " +
  "execute import insert invite merge move patch pay post publish put refund remove rename replace reply reset " +
  "restore revoke run schedule send set share start stop submit transfer trash trigger update upload write").split(" "));
const wordsOf = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/**
 * Whether a tool only looks something up. The vendor's own marking decides. Names are used only for a
 * service that marks none of its tools, and only when the first word leaves no doubt. A name that
 * starts with a change never counts as reading, whatever the vendor claims.
 */
export function readingTools(tools: readonly { name: string; readOnly?: boolean }[]): string[] {
  const marked = tools.some(tool => tool.readOnly !== undefined);
  return tools.filter(tool => {
    const words = wordsOf(tool.name);
    if (marked) return tool.readOnly === true && !words.slice(0, 2).some(word => CHANGES.has(word));
    return /^(?:get|list|search|read|fetch|find)$/.test(words[0] ?? "") && !words.some(word => CHANGES.has(word));
  }).map(tool => tool.name);
}
