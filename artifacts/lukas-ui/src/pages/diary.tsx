// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useSprache as useLanguage } from "@/lib/i18n";
import { useState } from "react";
import { useGetDiaryEntries } from "@workspace/api-client-react";
import { BookOpen, Search } from "lucide-react";
import { format } from "date-fns";
import { de, enUS } from "date-fns/locale";
import { Seite as Page, Karte as Card, Chip, Leer, Laedt as Loading, Fehler as Error, staffel as stagger } from "@/components/page";
import { stimmung as moodValue, energie as energyValue } from "@/lib/words";

/*
 * The diary as a progression, not a list of boxes: a line runs through the entries, the points on it
 * are the days. It IS a chronological sequence — then you should see that too.
 */

/** The mood is grinding the point. Otherwise, all the entries are the same gray. */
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

const ENERGY_TON: Record<string, string> = {
  high: "text-[color:var(--ok)]",
  normal: "text-[color:var(--warn)]",
  low: "text-muted-foreground",
};

export default function Diary() {
  const { t, locale } = useLanguage();
  const [search, setSearch] = useState("");
  const { data: entries = [], isLoading, isError, refetch } = useGetDiaryEntries({ limit: 50 });

  const visible = entries.filter(e => e.content.toLocaleLowerCase("de").includes(search.trim().toLocaleLowerCase("de")));
  return (
    <Page
      icon={BookOpen}
      titel={t("Journal")}
      unterzeile={t("Thoughts, observations and new insights in Lukas’s own words.")}
      unterKopf={<label className="workspace-search"><Search size={17} /><input type="search" aria-label={t("Search journal")} placeholder={t("Search the last 50 entries")} value={search} onChange={e => setSearch(e.target.value)} /></label>}
    >
      {isLoading && <Loading was={t("Loading entries…")} />}
      {isError && <><Error text={t("Could not load the journal.")} /><button type="button" onClick={() => void refetch()} className="text-sm text-primary">{t("Reload")}</button></>}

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
              <Card verzoegerung={stagger(idx)} className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Chip ton={TON[entry.mood] ?? "neutral"}>{moodValue(entry.mood, t)}</Chip>
                  <span
                    className={`text-[11px] ${ENERGY_TON[entry.energy] ?? "text-muted-foreground"}`}
                  >
                    {t("Energy #2")} {energyValue(entry.energy, t)}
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
              </Card>
            </div>
          </article>
        ))}
      </div>

      {!isLoading && !isError && visible.length === 0 && (
        <Leer
          icon={BookOpen}
          titel={search ? t("No matching entries") : t("No entries yet #2")}
          hinweis={t("Lukas writes an entry after each conversation. Talk to Lukas to see your first entry.")}
        />
      )}
    </Page>
  );
}
