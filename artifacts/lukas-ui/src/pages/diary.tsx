// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useSprache } from "@/lib/i18n";
import { useState } from "react";
import { useGetDiaryEntries } from "@workspace/api-client-react";
import { BookOpen, Search } from "lucide-react";
import { format } from "date-fns";
import { de, enUS } from "date-fns/locale";
import { Seite, Karte, Chip, Leer, Laedt, Fehler, staffel } from "@/components/seite";
import { stimmung, energie } from "@/lib/worte";

/*
 * Das Tagebuch als Verlauf, nicht als Liste von Kaesten: eine Linie laeuft
 * durch die Eintraege, die Punkte darauf sind die Tage. Es IST eine zeitliche
 * Abfolge — dann soll man das auch sehen.
 */

/** Die Stimmung faerbt den Punkt. Sonst sind alle Eintraege gleich grau. */
const TON: Record<string, "gut" | "warnung" | "schlecht" | "info" | "akzent" | "neutral"> = {
  curious: "info",
  focused: "akzent",
  energized: "gut",
  inspired: "gut",
  frustrated: "schlecht",
  suspicious: "warnung",
  scattered: "warnung",
  cold: "info",
  neutral: "neutral",
};

const ENERGIE_TON: Record<string, string> = {
  high: "text-[color:var(--ok)]",
  normal: "text-[color:var(--warn)]",
  low: "text-muted-foreground",
};

export default function Diary() {
  const { t, locale } = useSprache();
  const [search, setSearch] = useState("");
  const { data: entries = [], isLoading, isError, refetch } = useGetDiaryEntries({ limit: 50 });

  const visible = entries.filter(e => e.content.toLocaleLowerCase("de").includes(search.trim().toLocaleLowerCase("de")));
  return (
    <Seite
      icon={BookOpen}
      titel={t("Tagebuch")}
      unterzeile={t("Gedanken, Beobachtungen und neue Erkenntnisse — in Lukas’ eigenen Worten.")}
      unterKopf={<label className="workspace-search"><Search size={17} /><input type="search" aria-label={t("Tagebuch durchsuchen")} placeholder={t("In den letzten 50 Einträgen suchen")} value={search} onChange={e => setSearch(e.target.value)} /></label>}
    >
      {isLoading && <Laedt was={t("Einträge werden geladen…")} />}
      {isError && <><Fehler text={t("Das Tagebuch konnte nicht geladen werden.")} /><button type="button" onClick={() => void refetch()} className="text-sm text-primary">{t("Erneut laden")}</button></>}

      <div className="space-y-5">
        {visible.map((entry, idx) => (
          <article key={entry.id} className="diary-entry relative">
            {/* Die Linie zum naechsten Eintrag. Am letzten faellt sie weg,
                sonst haengt sie ins Nichts. */}
            {idx < visible.length - 1 && (
              <div className="absolute bottom-[-20px] left-[15px] top-10 w-px bg-border/60" />
            )}
            <div className="flex items-start gap-4">
              <span className="z-10 mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10">
                <BookOpen className="h-3.5 w-3.5 text-foreground" />
              </span>
              <Karte verzoegerung={staffel(idx)} className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Chip ton={TON[entry.mood] ?? "neutral"}>{stimmung(entry.mood, t)}</Chip>
                  <span
                    className={`text-[11px] ${ENERGIE_TON[entry.energy] ?? "text-muted-foreground"}`}
                  >
                    {t("Energie")} {energie(entry.energy, t)}
                  </span>
                  {/*
                    Kurzes Datum und `ml-auto` erst ab sm: auf 390px passte
                    "13. September, 16:20" nicht neben Stimmung und Energie,
                    rutschte in eine eigene Zeile und stand dort rechts allein
                    im Nichts. Im Bild sah das aus wie ein Umbruchfehler.
                  */}
                  <span className="text-[11px] text-muted-foreground sm:ml-auto">
                    {format(new Date(entry.createdAt), "Pp", { locale: locale === "de-DE" ? de : enUS })}
                  </span>
                </div>
                {/* break-words: ein Eintrag kann eine URL oder einen Hash
                    enthalten; ohne das schiebt der die Karte seitlich raus. */}
                <p className="mt-3 text-[15px] leading-relaxed break-words whitespace-pre-wrap text-foreground/90">
                  {entry.content}
                </p>
              </Karte>
            </div>
          </article>
        ))}
      </div>

      {!isLoading && !isError && visible.length === 0 && (
        <Leer
          icon={BookOpen}
          titel={search ? t("Keine passenden Einträge") : t("Noch nichts geschrieben")}
          hinweis={t("Lukas schreibt nach jedem Gespräch einen Eintrag. Sobald ihr geredet habt, steht hier etwas.")}
        />
      )}
    </Seite>
  );
}
