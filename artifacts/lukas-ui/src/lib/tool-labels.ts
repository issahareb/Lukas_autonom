// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * What a tool is called for a person: done, running, and as a request ("Send email").
 * Both languages stand side by side so that no tool can be translated halfway.
 * tool-labels.test.ts compares this list with the tools the server registers.
 */
export type ToolIcon = "terminal" | "users" | "globe" | "search" | "brain" | "mail" | "image" | "heart" | "wrench"
  | "file" | "code" | "target" | "phone" | "message" | "calendar" | "chart" | "book" | "question" | "wallet" | "film";
type Forms = [done: string, running: string, request: string];

export const TOOLS: Record<string, { icon: ToolIcon; de: Forms; en: Forms }> = {
  execute_command: { icon: "terminal", de: ["Befehl ausgeführt", "Führt einen Befehl aus", "Befehl ausführen"], en: ["Ran command", "Running a command", "Run command"] },
  execute_on_host: { icon: "terminal", de: ["Befehl auf dem Server ausgeführt", "Führt einen Befehl auf dem Server aus", "Befehl auf dem Server ausführen"], en: ["Ran command on server", "Running a command on the server", "Run command on the server"] },
  reset_sandbox: { icon: "terminal", de: ["Arbeitsbereich zurückgesetzt", "Setzt den Arbeitsbereich zurück", "Arbeitsbereich zurücksetzen"], en: ["Reset the workspace", "Resetting the workspace", "Reset workspace"] },
  browser_do: { icon: "globe", de: ["Im Browser gearbeitet", "Arbeitet im Browser", "Im Browser arbeiten"], en: ["Worked in the browser", "Working in the browser", "Work in the browser"] },
  wallet: { icon: "wallet", de: ["In der Wallet nachgesehen", "Sieht in der Wallet nach", "Wallet benutzen"], en: ["Checked the wallet", "Checking the wallet", "Use the wallet"] },
  browser_uebergabe: { icon: "globe", de: ["Um Übernahme im Browser gebeten", "Bittet dich in den Browser", "Browser übergeben"], en: ["Asked you to take over the browser", "Asking you to take over the browser", "Hand over the browser"] },
  browse_page: { icon: "globe", de: ["Seite geöffnet", "Öffnet eine Seite", "Seite öffnen"], en: ["Opened page", "Opening a page", "Open page"] },
  motion_video: { icon: "film", de: ["Motion-Video gemacht", "Macht ein Motion-Video", "Motion-Video machen"], en: ["Made a motion video", "Making a motion video", "Make a motion video"] },
  fetch_url: { icon: "globe", de: ["Seite gelesen", "Liest eine Seite", "Seite abrufen"], en: ["Read page", "Reading a page", "Fetch page"] },
  web_search: { icon: "search", de: ["Im Netz gesucht", "Sucht im Netz", "Im Netz suchen"], en: ["Searched the web", "Searching the web", "Search the web"] },
  ask_subagent: { icon: "users", de: ["Team gefragt", "Fragt das Team", "Team fragen"], en: ["Asked the team", "Asking the team", "Ask the team"] },
  ask_helpers: { icon: "users", de: ["Material zusammengetragen", "Trägt Material zusammen", "Material zusammentragen"], en: ["Gathered material", "Gathering material", "Gather material"] },
  list_subagents: { icon: "users", de: ["Team angesehen", "Sieht nach, wer im Team ist", "Team ansehen"], en: ["Checked the team", "Checking who is on the team", "View team"] },
  create_subagent: { icon: "users", de: ["Teammitglied angelegt", "Legt ein Teammitglied an", "Teammitglied anlegen"], en: ["Added a team member", "Adding a team member", "Add team member"] },
  query_memory: { icon: "brain", de: ["Im Gedächtnis gesucht", "Sucht im Gedächtnis", "Im Gedächtnis suchen"], en: ["Searched memories", "Searching memories", "Search memories"] },
  save_memory: { icon: "brain", de: ["Gemerkt", "Merkt sich etwas", "Im Gedächtnis speichern"], en: ["Saved to memory", "Saving to memory", "Save to memory"] },
  remember: { icon: "brain", de: ["Gemerkt", "Merkt sich etwas", "Im Gedächtnis speichern"], en: ["Saved to memory", "Saving to memory", "Save to memory"] },
  write_diary: { icon: "book", de: ["Tagebuch geschrieben", "Schreibt ins Tagebuch", "Tagebuch schreiben"], en: ["Wrote in the diary", "Writing in the diary", "Write diary entry"] },
  firmenwissen_lesen: { icon: "book", de: ["Firmenwissen gelesen", "Liest das Firmenwissen", "Firmenwissen lesen"], en: ["Read company knowledge", "Reading company knowledge", "Read company knowledge"] },
  firmenwissen_speichern: { icon: "book", de: ["Firmenwissen gespeichert", "Speichert Firmenwissen", "Firmenwissen speichern"], en: ["Saved company knowledge", "Saving company knowledge", "Save company knowledge"] },
  computer_status: { icon: "terminal", de: ["Rechnerstatus abgefragt", "Fragt den Rechnerstatus ab", "Rechnerstatus abrufen"], en: ["Read computer status", "Reading computer status", "Read computer status"] },
  skill_install: { icon: "terminal", de: ["Einrichtung bearbeitet", "Bereitet die Einrichtung vor", "Pakete einmalig installieren"], en: ["Processed setup request", "Preparing setup", "Install packages once"] },
  skill_lesen: { icon: "book", de: ["Skill gelesen", "Liest einen Skill", "Skill lesen"], en: ["Read a skill", "Reading a skill", "Read skill"] },
  skill_entwerfen: { icon: "book", de: ["Skill entworfen", "Entwirft einen Skill", "Skill entwerfen"], en: ["Drafted a skill", "Drafting a skill", "Draft skill"] },
  skill_importieren: { icon: "book", de: ["Skill importiert", "Importiert einen Skill", "Skill importieren"], en: ["Imported a skill", "Importing a skill", "Import skill"] },
  lies_ergebnis: { icon: "file", de: ["Langes Ergebnis nachgelesen", "Liest ein langes Ergebnis nach", "Ergebnis nachlesen"], en: ["Reread a long result", "Rereading a long result", "Reread result"] },
  email_search: { icon: "mail", de: ["Postfach durchsucht", "Durchsucht das Postfach", "Postfach durchsuchen"], en: ["Searched inbox", "Searching the inbox", "Search inbox"] },
  email_read: { icon: "mail", de: ["Mail gelesen", "Liest eine Mail", "Mail lesen"], en: ["Read email", "Reading an email", "Read email"] },
  // A finished step is not a delivery receipt, so this does not say "sent".
  email_send: { icon: "mail", de: ["Mail vorbereitet", "Bereitet eine Mail vor", "E-Mail senden"], en: ["Drafted email", "Preparing an email", "Send email"] },
  send_sms: { icon: "message", de: ["SMS vorbereitet", "Bereitet eine SMS vor", "SMS senden"], en: ["Prepared a text message", "Preparing a text message", "Send text message"] },
  ruf_an: { icon: "phone", de: ["Anruf angefragt", "Bereitet einen Anruf vor", "Anrufen"], en: ["Requested a call", "Preparing a call", "Call"] },
  telefon_status: { icon: "phone", de: ["Telefon geprüft", "Prüft das Telefon", "Telefon prüfen"], en: ["Checked the phone", "Checking the phone", "Check phone"] },
  telefon_hinweis: { icon: "phone", de: ["Telefonhinweis gelesen", "Liest einen Telefonhinweis", "Telefonhinweis lesen"], en: ["Read a phone notice", "Reading a phone notice", "Read phone notice"] },
  telefon_einrichtung: { icon: "phone", de: ["Telefoneinrichtung geprüft", "Prüft die Telefoneinrichtung", "Telefon einrichten"], en: ["Checked the phone setup", "Checking the phone setup", "Set up phone"] },
  telefon_kontakte: { icon: "phone", de: ["Kontakte gelesen", "Liest die Kontakte", "Kontakte lesen"], en: ["Read contacts", "Reading contacts", "Read contacts"] },
  plane_rueckruf: { icon: "phone", de: ["Rückruf geplant", "Plant einen Rückruf", "Rückruf planen"], en: ["Scheduled a callback", "Scheduling a callback", "Schedule callback"] },
  kontaktkarte: { icon: "users", de: ["Kontakt vermerkt", "Vermerkt einen Kontakt", "Kontakt vermerken"], en: ["Noted a contact", "Noting a contact", "Note contact"] },
  check_schedule: { icon: "calendar", de: ["Kalender geprüft", "Prüft den Kalender", "Kalender prüfen"], en: ["Checked the calendar", "Checking the calendar", "Check calendar"] },
  plane_dauerauftrag: { icon: "calendar", de: ["Dauerauftrag geplant", "Plant einen Dauerauftrag", "Dauerauftrag planen"], en: ["Scheduled a recurring task", "Scheduling a recurring task", "Schedule recurring task"] },
  check_observation: { icon: "calendar", de: ["Beobachtung geprüft", "Prüft eine Beobachtung", "Beobachtung prüfen"], en: ["Checked an observation", "Checking an observation", "Check observation"] },
  create_goal: { icon: "target", de: ["Ziel angelegt", "Legt ein Ziel an", "Ziel anlegen"], en: ["Created goal", "Creating a goal", "Create goal"] },
  schedule_goal: { icon: "target", de: ["Ziel mit Rhythmus angelegt", "Legt ein Ziel mit Rhythmus an", "Ziel mit Rhythmus anlegen"], en: ["Set a goal with a rhythm", "Setting a goal with a rhythm", "Set a goal with a rhythm"] },
  update_goal: { icon: "target", de: ["Ziel aktualisiert", "Aktualisiert ein Ziel", "Ziel aktualisieren"], en: ["Updated goal", "Updating a goal", "Update goal"] },
  github_list_repos: { icon: "code", de: ["GitHub-Repositorys aufgelistet", "Listet GitHub-Repositorys auf", "GitHub-Repositorys auflisten"], en: ["Listed GitHub repositories", "Listing GitHub repositories", "List GitHub repositories"] },
  github_read_path: { icon: "file", de: ["Datei gelesen", "Liest Code auf GitHub", "Code auf GitHub lesen"], en: ["Read file", "Reading code on GitHub", "Read code on GitHub"] },
  github_search_code: { icon: "search", de: ["Code durchsucht", "Durchsucht Code auf GitHub", "Code auf GitHub durchsuchen"], en: ["Searched code", "Searching code on GitHub", "Search code on GitHub"] },
  read_code_proposal: { icon: "code", de: ["Code-Vorschlag gelesen", "Liest einen Code-Vorschlag", "Code-Vorschlag lesen"], en: ["Read a code proposal", "Reading a code proposal", "Read code proposal"] },
  propose_code_change: { icon: "code", de: ["Code-Änderung vorgeschlagen", "Schreibt einen Änderungsvorschlag", "Code-Änderung vorschlagen"], en: ["Proposed a code change", "Writing a change proposal", "Propose code change"] },
  fix_error: { icon: "wrench", de: ["Fehler bearbeitet", "Behebt einen Fehler", "Fehler beheben"], en: ["Worked on an error", "Fixing an error", "Fix error"] },
  read_diagnostics: { icon: "wrench", de: ["Diagnose gelesen", "Liest die Diagnose", "Diagnose lesen"], en: ["Read diagnostics", "Reading diagnostics", "Read diagnostics"] },
  read_usage: { icon: "chart", de: ["Verbrauch gelesen", "Liest den Verbrauch", "Verbrauch lesen"], en: ["Read usage", "Reading usage", "Read usage"] },
  lese_meldungen: { icon: "message", de: ["Meldungen gelesen", "Liest die Meldungen", "Meldungen lesen"], en: ["Read notifications", "Reading notifications", "Read notifications"] },
  website_diagnose: { icon: "chart", de: ["Website ausgewertet", "Wertet die Website aus", "Website auswerten"], en: ["Analyzed the website", "Analyzing the website", "Analyze the website"] },
  lese_website_kennzahlen: { icon: "chart", de: ["Website-Zahlen gelesen", "Liest die Website-Zahlen", "Website-Zahlen lesen"], en: ["Read website metrics", "Reading website metrics", "Read website metrics"] },
  get_trading_stats: { icon: "chart", de: ["Handelszahlen gelesen", "Liest die Handelszahlen", "Handelszahlen lesen"], en: ["Read trading figures", "Reading trading figures", "Read trading figures"] },
  get_moltbook_activity: { icon: "chart", de: ["Moltbook-Aktivität gelesen", "Liest die Moltbook-Aktivität", "Moltbook-Aktivität lesen"], en: ["Read Moltbook activity", "Reading Moltbook activity", "Read Moltbook activity"] },
  mcp_find_tool: { icon: "search", de: ["Werkzeug gesucht", "Sucht das passende Werkzeug", "Werkzeug suchen"], en: ["Searched for a tool", "Looking for the right tool", "Search for a tool"] },
  mcp_call: { icon: "wrench", de: ["Werkzeug benutzt", "Benutzt ein Werkzeug", "Werkzeug benutzen"], en: ["Used tool", "Using a tool", "Use tool"] },
  generate_image: { icon: "image", de: ["Bild erzeugt", "Erzeugt ein Bild", "Bild erzeugen"], en: ["Generated image", "Generating an image", "Generate image"] },
  generate_video: { icon: "image", de: ["Video erzeugt", "Erzeugt ein Video", "Video erzeugen"], en: ["Generated video", "Generating a video", "Generate video"] },
  jobs_wait: { icon: "image", de: ["Auf das Ergebnis gewartet", "Wartet auf das Ergebnis", "Auf das Ergebnis warten"], en: ["Waited for the result", "Waiting for the result", "Wait for the result"] },
  frage_betreiber: { icon: "question", de: ["Rückfrage gestellt", "Stellt dir eine Rückfrage", "Rückfrage stellen"], en: ["Asked you a question", "Asking you a question", "Ask you a question"] },
  melde_dich_beim_betreiber: { icon: "message", de: ["Dir eine Nachricht geschickt", "Schickt dir eine Nachricht", "Dir eine Nachricht schicken"], en: ["Sent you a message", "Sending you a message", "Send you a message"] },
  set_status: { icon: "heart", de: ["Status geändert", "Ändert seinen Status", "Status ändern"], en: ["Changed status", "Changing status", "Change status"] },
  set_expression: { icon: "heart", de: ["Gesichtsausdruck geändert", "Ändert den Gesichtsausdruck", "Gesichtsausdruck ändern"], en: ["Changed expression", "Changing expression", "Change expression"] },
  feel: { icon: "heart", de: ["Gefühl festgehalten", "Hält ein Gefühl fest", "Gefühl festhalten"], en: ["Noted a feeling", "Noting a feeling", "Note feeling"] },
};

/** German label -> English label, for the shared catalogue in i18n-en.ts. */
export const TOOL_LABELS_EN: Record<string, string> = Object.fromEntries(
  Object.values(TOOLS).flatMap(tool => tool.de.map((label, i) => [label, tool.en[i]])),
);

/** A connected service is written mcp__service__tool. Its known tools keep their own label. */
export function connectedTool(tool: string): { service: string; name: string } | null {
  const match = /^mcp__([^_].*?)__(.+)$/.exec(tool);
  if (!match) return null;
  const service = match[1].replace(/[_-]+/g, " ");
  return { service: service.charAt(0).toUpperCase() + service.slice(1), name: match[2] };
}

export function toolForms(tool: string): { icon: ToolIcon; done: string; running: string; request: string } | null {
  const name = connectedTool(tool)?.name ?? tool;
  if (!Object.hasOwn(TOOLS, name)) return null;
  const { icon, de } = TOOLS[name];
  return { icon, done: de[0], running: de[1], request: de[2] };
}
