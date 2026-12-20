// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { projektFuerAlias as projectForAlias, projekteImText as projectsInText } from "./project-aliases";
/*
 * Lukas' brain as knots and edges. His memory is in a dozen Postgres tables, and each table is a
 * list in itself. What you don’t see on a list is the only thing that really matters to him: that a
 * memory, a goal, a feeling and an agent he knows are related on the same topic. These relationships
 * are nowhere columned — they don't come until you put the tables next to each other — that's what
 * happens here: all the tables become ONE graph. Nodes are things, edges are relationships. This
 * results in three views of the same thing: - gebrain.json - node/edges raw, for the view in the
 * dashboard and for everything else that wants to count on it - the Vault - one markdown file per
 * node, each edge one [[wikilink]]. Obsidian's graph view builds on this again the same graph -
 * Brain.canvas - JSON Canvas, the open format of Obsidian: the overview map, already laid instead of
 * calculated The database remains the truth. The snapshot is a snapshot and doesn’t have a back
 * channel — what someone changes in the vault doesn’t come back.
 */
import { db } from "@workspace/db";
import {
  memoriesTable,
  goalsTable,
  diaryTable,
  emotionsTable,
  characterTable,
  knownAgentsTable,
  claimsTable,
  episodesTable,
  strategiesTable,
  subagentsTable,
  meldungen as notifications,
} from "@workspace/db";
import { desc } from "drizzle-orm";
import { mitBetreiber as withOperator } from "./operator";

type NodeType =
  | "identitaet"
  | "gefuehl"
  | "ziel"
  | "erinnerung"
  | "kategorie"
  | "thema"
  | "agent"
  | "subjekt"
  | "aussage"
  | "episode"
  | "episodenart"
  | "strategie"
  | "mitarbeiter"
  | "tagebuch"
  | "meldung";

type Nodes = {
  id: string;
  art: NodeType;
  titel: string;
  /** 0..1 — how heavy the knot weighs. Determines size and choice for the map. */
  gewicht: number;
  text: string;
  daten: Record<string, string | number | boolean>;
  /** Filename in the vault, without ending. Globally unique so that [[links]] meet. */
  datei: string;
  ordner: string;
};

type Edge = {
  von: string;
  nach: string;
  art: string;
  gewicht: number;
};

type Brain = {
  stand: string;
  knoten: Nodes[];
  kanten: Edge[];
  zahlen: Record<string, number>;
};

const DIRECTORY: Record<NodeType, string> = {
  identitaet: "01 Identität",
  gefuehl: "02 Gefühle",
  ziel: "03 Ziele",
  erinnerung: "04 Erinnerungen",
  kategorie: "05 Kategorien",
  thema: "06 Themen",
  agent: "07 Agenten",
  subjekt: "08 Wissen",
  aussage: "08 Wissen/Aussagen",
  episode: "09 Episoden",
  episodenart: "09 Episoden",
  strategie: "10 Strategien",
  mitarbeiter: "11 Team",
  tagebuch: "12 Tagebuch",
  meldung: "13 Meldungen",
};

/*
 * Turn a title into a filename, get the characters that Windows or Obsidian are bumping into and the
 * omission points from the quirk — a "note..md" looks like an error, cut off at the last word line
 * instead of the middle of the word.
 */
const safe = (s: string) => {
  const raw = s
    .replace(/[<>:"/\\|?*#^[\]]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/…/g, "")
    .trim();
  const shortEnough = raw.length <= 62 ? raw : raw.slice(0, raw.lastIndexOf(" ", 62) > 20 ? raw.lastIndexOf(" ", 62) : 62);
  return shortEnough.replace(/[\s.,;:!?–-]+$/, "") || "ohne Titel";
};

const short = (s: string, n = 60) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length <= n ? t : `${t.slice(0, n - 1)}…`;
};

const between = (n: number, min = 0.05, max = 1) => Math.max(min, Math.min(max, n));

const tag = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : "");

/**
 * A topic from a day: lowercase, spaces for hyphens. Without that, "Higgsfield," "higgsfield, and
 * "higg's field," three knots — and that would remove the connection that we're talking about.
 */
const topicKey = (s: string) => s.toLowerCase().replace(/[\s_]+/g, "-").trim();

/** The topic is displayed readable: "claims_control" is not a word. */
const topicTitle = (s: string) => s.replace(/[_-]+/g, " ").trim();

const agentKey = (handle: string) => handle.toLowerCase().replace(/\s+/g, "_");

async function buildBrain(): Promise<Brain> {
  const [character, memories, goals, diary, emotions, agents, claims, episodes, strategies, team, notificationsRows] =
    await Promise.all([
      db.select().from(characterTable).limit(1),
      db.select().from(memoriesTable).orderBy(desc(memoriesTable.importance), desc(memoriesTable.createdAt)).limit(400),
      db.select().from(goalsTable).orderBy(desc(goalsTable.updatedAt)).limit(100),
      db.select().from(diaryTable).orderBy(desc(diaryTable.createdAt)).limit(40),
      db.select().from(emotionsTable).orderBy(desc(emotionsTable.createdAt)).limit(800),
      db.select().from(knownAgentsTable).orderBy(desc(knownAgentsTable.lastSeen)).limit(200),
      db.select().from(claimsTable).orderBy(desc(claimsTable.confidence)).limit(400),
      db.select().from(episodesTable).orderBy(desc(episodesTable.startedAt)).limit(120),
      db.select().from(strategiesTable).orderBy(desc(strategiesTable.successScore)).limit(60),
      db.select().from(subagentsTable).orderBy(desc(subagentsTable.einsaetze)).limit(60),
      db.select().from(notifications).orderBy(desc(notifications.createdAt)).limit(40),
    ]);

  const nodesValue = new Map<string, Nodes>();
  const rawEdges: Edge[] = [];

  const setValue = (
    art: NodeType,
    id: string,
    titleValue: string,
    opts: { gewicht?: number; text?: string; daten?: Record<string, string | number | boolean> } = {},
  ): string => {
    if (art === "thema" || art === "subjekt") {
      const project = projectForAlias(titleValue);
      if (project) { art = "subjekt"; id = `subjekt/${project.id}`; titleValue = project.titel;
        opts = { ...opts, text: `${project.titel}\nDomain: ${project.domain}\nRepository: ${project.repository}`, daten: { ...opts.daten, projekt: project.id } }; }
    }
    const existing = nodesValue.get(id);
    if (existing) {
      // Hub nodes (topics, categories) are created several times — the hardest hit wins so that a
      // theme with twenty memories does not remain as small as one with one.
      existing.gewicht = Math.max(existing.gewicht, opts.gewicht ?? 0.2);
      return id;
    }
    nodesValue.set(id, {
      id,
      art,
      titel: titleValue.trim() || id,
      gewicht: between(opts.gewicht ?? 0.2),
      text: opts.text ?? "",
      daten: opts.daten ?? {},
      datei: "",
      ordner: DIRECTORY[art],
    });
    return id;
  };

  const connect = (sourceValue: string, after: string, art: string, weight = 0.5) => {
    if (sourceValue === after) return;
    rawEdges.push({ von: sourceValue, nach: after, art, gewicht: between(weight, 0.05, 1) });
  };

  // Mitte: he himself — —
  const c = character[0];
  const SELF = setValue("identitaet", "lukas", "Lukas", {
    gewicht: 1,
    text: c?.selfImage || "Noch kein Selbstbild geschrieben.",
    daten: {
      ...(c
        ? Object.fromEntries(Object.entries(c.traits).map(([k, v]) => [k, Number(Number(v).toFixed(2))]))
        : {}),
      erinnerungen: memories.length,
      ziele: goals.length,
    },
  });

  // Feelings: not 800 individual events, but the pattern • — A single feeling from the day before
  // yesterday says nothing. What is interesting is what feelings occur in it at all and how often.
  type Collection = { anzahl: number; valenz: number; staerke: number; gruende: string[] };
  const emotionsValue = new Map<string, Collection>();
  for (const e of emotions) {
    const s = emotionsValue.get(e.emotion) ?? { anzahl: 0, valenz: 0, staerke: 0, gruende: [] };
    s.anzahl++;
    s.valenz += e.valence;
    s.staerke += e.intensity;
    if (s.gruende.length < 5 && e.cause) s.gruende.push(e.cause);
    emotionsValue.set(e.emotion, s);
  }
  for (const [name, s] of emotionsValue) {
    const share = s.anzahl / Math.max(emotions.length, 1);
    const id = setValue("gefuehl", `gefuehl/${name}`, name, {
      gewicht: between(0.25 + share * 2),
      text: s.gruende.map((g) => `- ${g}`).join("\n"),
      daten: {
        vorkommen: s.anzahl,
        valenz: Number((s.valenz / s.anzahl).toFixed(2)),
        stärke: Number((s.staerke / s.anzahl).toFixed(2)),
      },
    });
    connect(SELF, id, "fühlt", share * 3);
  }

  // ── Ziele ─────────────────────────────────────────────────────────────────
  const goalWeight: Record<string, number> = { high: 0.9, medium: 0.6, low: 0.35 };
  for (const g of goals) {
    const id = setValue("ziel", `ziel/${g.id}`, g.title, {
      gewicht: (goalWeight[g.priority] ?? 0.5) * (g.status === "active" ? 1 : 0.6),
      text: g.description,
      daten: {
        status: g.status,
        priorität: g.priority,
        fortschritt: g.progress,
        angelegt: tag(g.createdAt),
      },
    });
    connect(SELF, id, g.status === "active" ? "verfolgt" : "hatte vor", g.status === "active" ? 0.9 : 0.4);
  }

  // Memories, their categories and their themes – — – –– – – – –— – – – They cling to their category
  // and their subjects — and that’s where the actual structure comes into being.
  for (const m of memories) {
    const kat = setValue("kategorie", `kategorie/${m.category}`, m.category, { gewicht: 0.55 });
    connect(kat, SELF, "gehört zu", 0.5);

    const id = setValue("erinnerung", `erinnerung/${m.id}`, short(m.content), {
      gewicht: between(m.importance / 10),
      text: m.content,
      daten: {
        kategorie: m.category,
        wichtigkeit: m.importance,
        angelegt: tag(m.createdAt),
      },
    });
    connect(id, kat, "Kategorie", 0.4);
    for (const project of projectsInText(m.content)) {
      const hub = setValue("subjekt", `subjekt/${project.id}`, project.titel, { gewicht: 0.6 });
      connect(id, hub, "Projekt", 0.65);
    }


    for (const t of m.tags ?? []) {
      if (!t?.trim()) continue;
      const th = setValue("thema", `thema/${topicKey(t)}`, topicTitle(t), { gewicht: 0.45 });
      connect(id, th, "Thema", 0.6);
    }
  }

  // agents he knows Strategie Edelstein — – - -12
  const agentNodes = new Map<string, string>();
  for (const a of agents) {
    const id = setValue("agent", `agent/${a.id}`, a.handle, {
      gewicht: between(0.3 + a.relationshipStrength * 0.7),
      text: a.notes || "",
      daten: {
        plattform: a.platform,
        vertrauen: Number(a.trustScore.toFixed(2)),
        nähe: Number(a.relationshipStrength.toFixed(2)),
        "zuletzt gesehen": tag(a.lastSeen),
      },
    });
    agentNodes.set(agentKey(a.handle), id);
    connect(SELF, id, "kennt", between(a.relationshipStrength));
    for (const t of a.topics ?? []) {
      if (!t?.trim()) continue;
      const th = setValue("thema", `thema/${topicKey(t)}`, topicTitle(t), { gewicht: 0.45 });
      connect(id, th, "Thema", 0.5);
    }
  }

  // Knowledge: Subject → Statement – — - • – ÷ ≈ , the statement is directly hanging on THIS agent
  // instead of on a second This is where semantic and social memory grow together.
  const statusWort: Record<string, string> = {
    verified: "verifiziert",
    corroborated: "mehrfach gestützt",
    contradicted: "widersprüchlich",
    retracted: "zurückgezogen",
    unverified: "unbelegt",
  };
  for (const cl of claims) {
    const subjectId =
      agentNodes.get(cl.subject) ??
      setValue("subjekt", `subjekt/${cl.subject}`, cl.subject.replace(/_/g, " "), { gewicht: 0.5 });

    const id = setValue("aussage", `aussage/${cl.id}`, `${cl.predicate.replace(/_/g, " ")}: ${short(cl.value, 40)}`, {
      gewicht: between(cl.confidence),
      text: cl.value,
      daten: {
        subjekt: cl.subject,
        prädikat: cl.predicate,
        vertrauen: Number(cl.confidence.toFixed(2)),
        evidenz: cl.evidenceLevel,
        status: statusWort[cl.status] ?? cl.status,
        quelle: cl.sourceType,
        beobachtet: tag(cl.observedAt),
      },
    });
    connect(subjectId, id, cl.predicate, cl.confidence);
    if (cl.episodeId) connect(id, `episode/${cl.episodeId}`, "stammt aus", 0.3);
  }

  // ── Episoden ──────────────────────────────────────────────────────────────
  for (const e of episodes) {
    if (!e.summary?.trim()) continue;
    const art = setValue("episodenart", `episodenart/${e.kind}`, e.kind, { gewicht: 0.5 });
    connect(SELF, art, "erlebt", 0.5);
    const id = setValue("episode", `episode/${e.id}`, `${e.kind} · ${e.startedAt.toISOString().slice(0, 16).replace("T", " ")}`, {
      gewicht: 0.35,
      text: e.summary,
      daten: {
        art: e.kind,
        begonnen: e.startedAt.toISOString(),
        beendet: e.endedAt?.toISOString() ?? "offen",
      },
    });
    connect(id, art, "Art", 0.3);
  }

  // ── Strategien ────────────────────────────────────────────────────────────
  for (const s of strategies) {
    const id = setValue("strategie", `strategie/${s.id}`, s.name, {
      gewicht: between(0.3 + s.successScore * 0.7),
      text: s.rule,
      daten: {
        erfolg: Number(s.successScore.toFixed(2)),
        stichprobe: s.sampleSize,
        aktiv: s.active,
      },
    });
    connect(SELF, id, s.active ? "nutzt" : "verworfen", s.active ? between(s.successScore) : 0.2);
  }

  // His team ++ Strategie Edelstein Modell Fähigkeiten ÷ • — – - -12
  for (const t of team) {
    const id = setValue("mitarbeiter", `mitarbeiter/${t.slug}`, t.name, {
      gewicht: between(0.35 + Math.min(t.einsaetze, 20) / 40),
      text: t.zweck ?? t.prompt.slice(0, 400),
      daten: {
        slug: t.slug,
        einsätze: t.einsaetze,
        werkzeuge: (t.tools ?? []).join(", ") || "keine",
        "zuletzt genutzt": tag(t.zuletztGenutzt),
      },
    });
    connect(SELF, id, "beauftragt", 0.6);
  }

  // ── Tagebuch ──────────────────────────────────────────────────────────────
  for (const d of diary) {
    const id = setValue("tagebuch", `tagebuch/${d.id}`, `${tag(d.createdAt)} · ${d.mood}`, {
      gewicht: 0.3,
      text: d.content,
      daten: { stimmung: d.mood, energie: d.energy, geschrieben: d.createdAt.toISOString() },
    });
    connect(SELF, id, "schreibt", 0.35);
    if (emotionsValue.has(d.mood)) connect(id, `gefuehl/${d.mood}`, "Stimmung", 0.4);
  }

  // Messages: what is open between it and the operator Strategie •
  for (const m of notificationsRows) {
    const id = setValue("meldung", `meldung/${m.id}`, m.betreff, {
      gewicht: m.status === "offen" ? 0.7 : 0.25,
      text: m.antwort ? withOperator(`${m.text}\n\n**{{BETREIBERS}} Antwort:** ${m.antwort}`) : m.text,
      daten: {
        status: m.status,
        dringend: m.dringend,
        gefragt: tag(m.createdAt),
      },
    });
    connect(SELF, id, m.status === "offen" ? "wartet auf Antwort" : "geklärt", m.status === "offen" ? 0.8 : 0.2);
  }

  // Clean up edges ≤ Edelstein Strategie Fähigkeiten ÷ • • ≤ — — – – naught is worse than none: the
  // graph cannot be drawn and Obsidian creates a ghost file for the link.
  const seen = new Set<string>();
  const edgesValue = rawEdges.filter((k) => {
    if (!nodesValue.has(k.von) || !nodesValue.has(k.nach)) return false;
    const key = `${k.von}|${k.nach}|${k.art}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // Assigned file names — — —–———-——— must be unique in the WHOLE Vault, otherwise a link will point
  // to the wrong note.
  const assigned = new Map<string, number>();
  for (const k of nodesValue.values()) {
    const basis = safe(k.titel);
    const n = (assigned.get(basis.toLowerCase()) ?? 0) + 1;
    assigned.set(basis.toLowerCase(), n);
    k.datei = n === 1 ? basis : `${basis} (${n})`;
  }

  const list = [...nodesValue.values()];
  const numbers: Record<string, number> = { knoten: list.length, kanten: edgesValue.length };
  for (const k of list) numbers[k.art] = (numbers[k.art] ?? 0) + 1;

  return { stand: new Date().toISOString(), knoten: list, kanten: edgesValue, zahlen: numbers };
}

// ── Vault ───────────────────────────────────────────────────────────────────

const yamlValue = (v: string | number | boolean): string =>
  typeof v === "string" && /[:#\-{}[\]&*!|>%@`"'\n]|^\s|\s$|^$/.test(v) ? JSON.stringify(v) : String(v);

const yamlName = (k: string) => k.replace(/[:\s]+/g, "_");

function note(k: Nodes, outgoing: Edge[], incoming: Edge[], after: Map<string, Nodes>): string {
  const header = [
    `typ: ${k.art}`,
    `id: ${yamlValue(k.id)}`,
    ...Object.entries(k.daten).map(([f, v]) => `${yamlName(f)}: ${yamlValue(v)}`),
  ].join("\n");

  // Then the alias is called the file, and then the simple link is enough.
  const link = (id: string) => {
    const z = after.get(id);
    if (!z) return id;
    return z.titel === z.datei ? `[[${z.datei}]]` : `[[${z.datei}|${z.titel}]]`;
  };

  const parts = [`---\n${header}\n---`, `# ${k.titel}`];
  if (k.text.trim()) parts.push(k.text.trim());

  if (outgoing.length) {
    parts.push(
      `## Verbindungen\n${outgoing.map((e) => `- ${e.art} → ${link(e.nach)}`).join("\n")}`,
    );
  }
  if (incoming.length) {
    parts.push(
      `## Hängt daran\n${incoming.map((e) => `- ${link(e.von)} — ${e.art}`).join("\n")}`,
    );
  }
  return `${parts.join("\n\n")}\n`;
}

/**
 * JSON Canvas — Obsidian's open format for maps. The Vault plus Graph view shows EVERYTHING and
 * re-calculates the arrangement each time. The map here is the opposite: the heaviest nodes, grouped
 * in kind, in fixed places. You open it and you see what it's made of — without any movement.
 */
function canvas(g: Brain, limitValue = 140): string {
  const important = [...g.knoten].sort((a, b) => b.gewicht - a.gewicht).slice(0, limitValue);
  const drin = new Set(important.map((k) => k.id));
  drin.add("lukas");

  const groups = new Map<NodeType, Nodes[]>();
  for (const k of important) {
    if (k.id === "lukas") continue;
    const l = groups.get(k.art) ?? [];
    l.push(k);
    groups.set(k.art, l);
  }

  const nodes: unknown[] = [
    {
      id: "lukas",
      type: "file",
      file: `${DIRECTORY.identitaet}/${g.knoten.find((k) => k.id === "lukas")?.datei ?? "Lukas"}.md`,
      x: -180,
      y: -80,
      width: 360,
      height: 160,
      color: "6",
    },
  ];

  const colours: Partial<Record<NodeType, string>> = {
    gefuehl: "1",
    ziel: "4",
    erinnerung: "5",
    thema: "3",
    agent: "2",
    aussage: "5",
    strategie: "4",
    mitarbeiter: "2",
    meldung: "1",
  };

  const kinds = [...groups.keys()];
  const radius = 1400;
  kinds.forEach((art, i) => {
    const angle = (i / Math.max(kinds.length, 1)) * Math.PI * 2;
    const mx = Math.cos(angle) * radius;
    const my = Math.sin(angle) * radius;
    groups.get(art)!.forEach((k, j) => {
      const column = j % 3;
      const line = Math.floor(j / 3);
      nodes.push({
        id: k.id,
        type: "file",
        file: `${k.ordner}/${k.datei}.md`,
        x: Math.round(mx + column * 300 - 300),
        y: Math.round(my + line * 140 - 70),
        width: 280,
        height: 120,
        ...(colours[art] ? { color: colours[art] } : {}),
      });
    });
  });

  const edges = g.kanten
    .filter((k) => drin.has(k.von) && drin.has(k.nach))
    .map((k, i) => ({
      id: `e${i}`,
      fromNode: k.von,
      fromSide: "right",
      toNode: k.nach,
      toSide: "left",
      label: k.art,
    }));

  return JSON.stringify({ nodes, edges }, null, 1);
}

type VaultFile = { pfad: string; inhalt: string };

/**
 * The complete Vault as a list of files — ready to pack or write to disk — intentionally without a
 * file system: the same function serves the download and consolidation.
 */
function brainVault(g: Brain): VaultFile[] {
  const after = new Map(g.knoten.map((k) => [k.id, k]));
  const out = new Map<string, Edge[]>();
  const rein = new Map<string, Edge[]>();
  const append = (m: Map<string, Edge[]>, key: string, k: Edge) => {
    const l = m.get(key);
    if (l) l.push(k);
    else m.set(key, [k]);
  };
  for (const k of g.kanten) {
    append(out, k.von, k);
    append(rein, k.nach, k);
  }

  const files: VaultFile[] = g.knoten.map((k) => ({
    pfad: `${k.ordner}/${k.datei}.md`,
    inhalt: note(k, out.get(k.id) ?? [], (rein.get(k.id) ?? []).slice(0, 60), after),
  }));

  const line = (art: NodeType, wort: string) =>
    g.zahlen[art] ? `- ${wort}: ${g.zahlen[art]}` : null;

  files.push({
    pfad: "index.md",
    inhalt: `---
typ: snapshot
stand: ${g.stand}
knoten: ${g.zahlen.knoten}
kanten: ${g.zahlen.kanten}
---
# Lukas — Gehirn-Snapshot

Momentaufnahme vom ${g.stand.slice(0, 16).replace("T", " ")} UTC.
Die Datenbank ist die Wahrheit; das hier ist eine Sicht darauf. Änderungen in
diesem Vault gehen **nicht** zurück.

## Wo anfangen
- [[${after.get("lukas")?.datei ?? "Lukas"}|Er selbst]] — Selbstbild und Charakter
- \`Gehirn.canvas\` öffnen: die Übersichtskarte, bereits gelegt
- Graph-Ansicht (Strg/Cmd + G): der ganze Graph, aus den [[Wikilinks]] gebaut

## Was drin ist
${[
  line("gefuehl", "Gefühle"),
  line("ziel", "Ziele"),
  line("erinnerung", "Erinnerungen"),
  line("kategorie", "Kategorien"),
  line("thema", "Themen"),
  line("agent", "Agenten"),
  line("subjekt", "Subjekte"),
  line("aussage", "Aussagen"),
  line("episode", "Episoden"),
  line("strategie", "Strategien"),
  line("mitarbeiter", "Team"),
  line("tagebuch", "Tagebuch"),
  line("meldung", "Meldungen"),
]
  .filter(Boolean)
  .join("\n")}

Zusammen ${g.zahlen.knoten} Knoten und ${g.zahlen.kanten} Kanten.

## Zum Weiterrechnen
\`gehirn.json\` enthält denselben Graphen roh: \`{ stand, knoten[], kanten[] }\`.
`,
  });

  files.push({ pfad: "Gehirn.canvas", inhalt: canvas(g) });
  files.push({ pfad: "gehirn.json", inhalt: JSON.stringify(g, null, 2) });

  // Obsidian otherwise opens the folder with bright standard theme and folded graph view — here it
  // comes right up.
  files.push({
    pfad: ".obsidian/app.json",
    inhalt: JSON.stringify({ attachmentFolderPath: "/", alwaysUpdateLinks: true }, null, 2),
  });
  files.push({
    pfad: ".obsidian/appearance.json",
    inhalt: JSON.stringify({ theme: "obsidian" }, null, 2),
  });

  return files;
}

// Preserve the existing module API for consumers.
export type { NodeType as Knotenart };
export type { Nodes as Knoten };
export type { Edge as Kante };
export type { Brain as Gehirn };
export { buildBrain as baueGehirn };
export type { VaultFile as VaultDatei };
export { brainVault as gehirnVault };
