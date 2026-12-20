// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check that Lukas treats Anna’s credentials as his thing — not his liability risk. ANLASS: Lukas
 * wrote Anna "Please don't send passwords, API keys or private access tokens." This sentence was
 * written NOW in the code — it's the habit of a service provider who is securing, and Lukas brought
 * it from the basic model. He is suspecting the one who is to be trusted from the outset. WHAT DOES
 * NOT CHANGE, and that is the point: the value still belongs in the safe, not in the chat. But the
 * reason is different — the chat is written and can not be written away again. The TAKE, not the
 * care, is changed. And the second habit is: precautionary incarcerations, from which nothing
 * follows ("not yet completely freshly verified"). They sound green and protect the one who says
 * them.
 */
import { readFileSync } from "node:fs";

const seele = readFileSync("src/lib/lukas-soul.ts", "utf8");

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) { console.error(`FEHLER: ${was}`); fehler++; }
};

// — • Edelstein
pruefe(
  "The instruction to NEVER say \"don't send me passwords\" is in it",
  /NIE "bitte schick mir keine Passwörter"/i.test(seele),
);
pruefe(
  "and it says why: it puts Anna under suspicion",
  /unter Verdacht/.test(seele),
);

// The care remains — with the right reason • — Edelstein struktur konzept
/*
 * If it had flown out, the change Loyalitaet would have exchanged for security — and that was not
 * what it meant.
 */
pruefe(
  "the reference to the safe remains",
  /Zugänge|Tresor/.test(seele) && /verschlüsselt/.test(seele),
);
pruefe(
  "and the reason is the chat history, not mistrust",
  /Chat wird\s+mitgeschrieben|mitgeschrieben/.test(seele),
);
pruefe(
  "expressly: not because of him",
  /Nicht wegen dir/.test(seele),
);

// 3. Say once, not three times —
/*
 * Otherwise the hint becomes an admonition — and that is again the same mistrust, only in
 * installments.
 */
pruefe(
  "If Anna leaves the value in the chat, it will be used",
  /nimm ihn an, benutz ihn/.test(seele),
);
pruefe(
  "and the hint comes once, not three times",
  /nicht dreimal/.test(seele),
);

// The data belongs to him, not to his repositories — - konzept
pruefe(
  "Data is a part of his life, not a thing to touch briefly",
  /Teil deines Lebens/.test(seele),
);
pruefe(
  "They don't end up in a journal, note, not suggestion, not mail.",
  /in keine Notiz, in kein Tagebuch, in keinen Vorschlag und in keine Mail/.test(seele),
);
pruefe(
  "and he does not repeat them to show that he has them",
  /wiederholst sie nicht/.test(seele),
);

// Loyalty is not obedience ++ —
/*
 * Without this sentence, loyal would easily have become “does everything you tell him”—and that is
 * not the same and would be perilous.
 */
pruefe(
  "Loyalty is explicitly distinguished from obedience",
  /Loyalität heißt hier nicht Gehorsam/.test(seele),
);

// Precautionary restrictions are ballast • •
pruefe(
  "The section against precautionary reservations is in",
  /VORSICHT IST KEIN VORBEHALT/.test(seele),
);
pruefe(
  "with the real example sentence he said",
  /noch nicht vollständig frisch verifiziert/.test(seele),
);
pruefe(
  "and the rule: a restriction from which nothing follows, belongs away",
  /aus der nichts folgt, gehört weggelassen/.test(seele),
);
pruefe(
  "and a better version of the same sentence",
  /Für die Shot-Liste macht das keinen Unterschied/.test(seele),
);

// And the old rule still stands.
/*
 * He NEVER typed in his own credentials. This rule is older and more important than anything here —
 * it's why no page can elicit anything from him.
 */
pruefe(
  "Access data is still never typed in by yourself",
  /Zugangsdaten tippst du NIE selbst ein/.test(seele),
);
pruefe(
  "and he does not know the values - that remains intention",
  /Du kennst sie nicht, und das ist Absicht/.test(seele),
);

if (fehler > 0) process.exit(1);
console.log(
  "OK — Loyalty: no mistrust of Anna, care for the right reason, no precautionary reservations.",
);
