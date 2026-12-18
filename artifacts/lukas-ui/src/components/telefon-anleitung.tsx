// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useT } from "@/lib/i18n";
import { motion } from "framer-motion";
import { MessageSquare, PhoneCall } from "lucide-react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { queueChat } from "@/lib/chat-draft";

/*
 * Telefonie ist in jeder Installation eingebaut — aber jeder bringt seinen
 * eigenen Anbieter, seine eigene Nummer und seine eigenen Schluessel mit.
 * Nichts davon steht im Code; alles kommt aus Servervariablen.
 *
 * Diese Karte erklaert kurz, was noetig ist, und oeffnet auf Wunsch einen
 * Chat, in dem Lukas Schritt fuer Schritt durch die Einrichtung fuehrt.
 */
export const TELEFON_EINRICHTEN_PROMPT = `Hilf mir, deine Telefonie einzurichten, damit du Anrufe annehmen und selbst anrufen kannst. Führe mich bitte Schritt für Schritt — immer nur einen Schritt, dann wartest du, bis ich sage, dass es geklappt hat:

1. Kurz erklären, was ich brauche (Telnyx oder Twilio, eine Rufnummer, OpenAI-Projekt für die Live-Stimme) und mir eine Empfehlung geben.
2. Konto beim Anbieter anlegen und eine Rufnummer besorgen (inkl. Hinweis auf Adress- bzw. Identitätsnachweis für deutsche Nummern).
3. Die Anwendung beim Anbieter anlegen und auf meine Lukas-Adresse zeigen lassen.
4. Mir sagen, welche Servervariablen ich auf meinem Server setze (Namen und wo ich die Werte finde). Die Werte trage ich selbst dort ein — nicht hier im Chat.
5. Den OpenAI-Webhook für eingehende Live-Anrufe einrichten.
6. Mit der Telefon-Diagnose prüfen, ob alles stimmt, und einen Testanruf machen.

Ich starte mit: `;

const SCHRITTE = [
  ["Anbieter & Nummer", "Telnyx (empfohlen) oder Twilio, dazu eine eigene Rufnummer."],
  ["Live-Stimme", "Ein OpenAI-Projekt mit Webhook für eingehende Anrufe."],
  ["Servervariablen", "Schlüssel kommen als Variablen auf deinen Server — nie in den Code, nie in den Chat."],
  ["Test", "Diagnose prüft alles, dann ein Probeanruf."],
] as const;

export function TelefonAnleitung({ kompakt = false }: { kompakt?: boolean }) {
  const t = useT();
  const [, navigate] = useLocation();
  const mitLukas = () => { queueChat(t(TELEFON_EINRICHTEN_PROMPT), "draft"); navigate("/chat"); };

  return (
    <motion.section
      className="card-soft rounded-3xl p-5"
      initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 260, damping: 26 }}
      aria-label={t("Telefonie einrichten")}
    >
      <div className="flex items-start gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--hd-lime-soft)] text-[color:var(--hd-olive)]"><PhoneCall className="size-5" aria-hidden="true" /></span>
        <div className="min-w-0">
          <h2 className="font-semibold">{t("Telefonie anbinden")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("Lukas kann Anrufe annehmen, Anfragen aufnehmen und selbst anrufen. Dafür nutzt du deinen eigenen Anbieter und deine eigene Nummer — eingerichtet in etwa 20 Minuten.")}</p>
        </div>
      </div>
      {!kompakt && (
        <ol className="mt-4 grid gap-2 sm:grid-cols-2">
          {SCHRITTE.map(([titel, text], i) => (
            <motion.li key={titel} className="flex gap-3 rounded-2xl bg-secondary/40 p-3"
              initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08 + i * 0.06 }}>
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[var(--hd-lime)] text-xs font-bold text-[color:var(--on-lime)]">{i + 1}</span>
              <span className="text-sm"><b className="block">{t(titel)}</b><span className="text-muted-foreground">{t(text)}</span></span>
            </motion.li>
          ))}
        </ol>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={mitLukas} className="gap-2"><MessageSquare className="size-4" /> {t("Mit Lukas einrichten")}</Button>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{t("Öffnet einen Chat mit vorbereiteter Nachricht. Du schickst sie ab, Lukas führt dich Schritt für Schritt.")}</p>
    </motion.section>
  );
}
