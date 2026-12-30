// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useT } from "@/lib/i18n";
import { motion } from "framer-motion";
import { MessageSquare, PhoneCall } from "lucide-react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { queueChat } from "@/lib/chat-draft";

/*
 * Telephony is built into every installation — but everyone brings their own provider, their own
 * number, and their own keys — none of that is in the code; it all comes from server variables. This
 * card briefly explains what is necessary and opens a chat on request, in which Lukas leads step by
 * step through the establishment.
 */
export const PHONE_CONFIGURE_PROMPT = `Hilf mir, deine Telefonie einzurichten, damit du Anrufe annehmen und selbst anrufen kannst. Führe mich bitte Schritt für Schritt — immer nur einen Schritt, dann wartest du, bis ich sage, dass es geklappt hat:

1. Kurz erklären, was ich brauche (Telnyx oder Twilio, eine Rufnummer, OpenAI-Projekt für die Live-Stimme) und mir eine Empfehlung geben.
2. Konto beim Anbieter anlegen und eine Rufnummer besorgen (inkl. Hinweis auf Adress- bzw. Identitätsnachweis für deutsche Nummern).
3. Die Anwendung beim Anbieter anlegen und auf meine Lukas-Adresse zeigen lassen.
4. Mir sagen, welche Servervariablen ich auf meinem Server setze (Namen und wo ich die Werte finde). Die Werte trage ich selbst dort ein — nicht hier im Chat.
5. Den OpenAI-Webhook für eingehende Live-Anrufe einrichten.
6. Mit der Telefon-Diagnose prüfen, ob alles stimmt, und einen Testanruf machen.

Ich starte mit: `;

const STEPS = [
  ["Anbieter & Nummer", "Telnyx (empfohlen) oder Twilio, dazu eine eigene Rufnummer."],
  ["Live-Stimme", "Ein OpenAI-Projekt mit Webhook für eingehende Anrufe."],
  ["Servervariablen", "Schlüssel kommen als Variablen auf deinen Server — nie in den Code, nie in den Chat."],
  ["Test", "Diagnose prüft alles, dann ein Probeanruf."],
] as const;

export function PhoneGuide({ kompakt: compact = false }: { kompakt?: boolean }) {
  const t = useT();
  const [, navigate] = useLocation();
  const withLukas = () => { queueChat(t(PHONE_CONFIGURE_PROMPT), "draft"); navigate("/chat"); };

  return (
    <motion.section
      className="card-soft rounded-3xl p-5"
      initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 260, damping: 26 }}
      aria-label={t("Set up phone calls")}
    >
      <div className="flex items-start gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--hd-glow-soft)] text-[color:var(--hd-glow-text)]"><PhoneCall className="size-5" aria-hidden="true" /></span>
        <div className="min-w-0">
          <h2 className="font-semibold">{t("Connect phone service")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("Lukas can take calls, record inquiries and place calls. Set up your own provider and number in about 20 minutes.")}</p>
        </div>
      </div>
      {!compact && (
        <ol className="mt-4 grid gap-2 sm:grid-cols-2">
          {STEPS.map(([title, text], i) => (
            <motion.li key={title} className="flex gap-3 rounded-2xl bg-secondary/40 p-3"
              initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08 + i * 0.06 }}>
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[var(--hd-glow)] text-xs font-bold text-[color:var(--on-glow)]">{i + 1}</span>
              <span className="text-sm"><b className="block">{t(title)}</b><span className="text-muted-foreground">{t(text)}</span></span>
            </motion.li>
          ))}
        </ol>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={withLukas} className="gap-2"><MessageSquare className="size-4" /> {t("Set up with Lukas")}</Button>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{t("Opens a chat with a draft message. Send it for step-by-step guidance from Lukas.")}</p>
    </motion.section>
  );
}

// Preserve the existing module API for consumers.
export { PHONE_CONFIGURE_PROMPT as TELEFON_EINRICHTEN_PROMPT };
export { PhoneGuide as TelefonAnleitung };
