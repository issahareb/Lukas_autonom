// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { currentLocale, t as translate, useT } from "@/lib/i18n";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { PhoneIncoming, Phone, Search, RefreshCw, ArrowLeft, ArrowRight } from "lucide-react";
import { Link } from "wouter";
import { Seite, Karte, Chip } from "@/components/seite";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const statuses = { neu: "Neu", in_bearbeitung: "In Bearbeitung", erledigt: "Erledigt", archiviert: "Archiviert" } as const;
type Status = keyof typeof statuses;
type Enquiry = {
  id: number; nummer: string; status: Status; kategorie: string; zusammenfassung: string;
  details: Record<string, string>; weitergabe: string; auswertung: string; notiz: string;
  email_status: string; beendet_am: string | null; created_at: string; updated_at: string;
};
const labels: Record<string, string> = { name: "Name", unternehmen: "Unternehmen", leistungen: "Leistungen", wuensche: "Wünsche & Funktionen", website: "Bestehende Website", zeitrahmen: "Zeitrahmen", budget: "Budget", rueckruf: "Rückrufwunsch", email: "E-Mail", ergebnis: "Ergebnis", naechsteSchritte: "Nächste Schritte", offeneFragen: "Noch zu klären" };
async function request(path: string, options?: RequestInit) {
  const token = localStorage.getItem("lukas_token");
  const response = await fetch(`${BASE}/api/telefon/anfragen${path}`, {
    ...options, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options?.headers },
  });
  if (!response.ok) throw new Error(response.status === 401 ? translate("Bitte erneut anmelden.") : translate("Telefonanfragen konnten nicht aktualisiert werden."));
  return response.json();
}
const date = (value: string) => new Date(value).toLocaleString(currentLocale(), { timeZone: "Europe/Berlin", dateStyle: "medium", timeStyle: "short" });
function EnquiryCard({ row }: { row: Enquiry }) {
  const t = useT();
  const client = useQueryClient();
  const [note, setNote] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: (data: { status?: Status; notiz?: string }) => request(`/${row.id}`, { method: "PATCH", body: JSON.stringify(data) }),
    onSuccess: (_data, variables) => { if (variables.notiz !== undefined) setNote(null); void client.invalidateQueries({ queryKey: ["telefonanfragen"] }); },
  });
  const number = /^[1-9]\d{5,14}$/.test(row.nummer) ? "+" + row.nummer : "";
  const stale = row.auswertung === "laeuft" && Date.now() - new Date(row.updated_at).getTime() > 180000;
  const missingNote = row.weitergabe === "abgelehnt"
    ? t("Keine Gesprächsdetails gespeichert: Der Gesprächspartner hat die Weitergabe abgelehnt.")
    : row.auswertung === "fehler"
      ? t("Die Gesprächsnotiz konnte nicht erstellt werden. Das Anliegen ist nicht zuverlässig erfasst.")
      : row.auswertung === "laeuft" && !stale
        ? t("Die Gesprächsnotiz wird erstellt und erscheint hier automatisch.")
        : t("Für diesen Anruf ist keine Gesprächsnotiz gespeichert. Was besprochen wurde, ist hier nicht verfügbar.");
  const fields = Object.entries(labels).filter(([key]) => row.weitergabe !== "abgelehnt" && row.details[key]);
  return <Karte>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{t("Anruf #")}{row.id} · {date(row.created_at)}</p>
        <h2 className="mt-1 text-lg font-semibold break-words">{row.details.unternehmen || row.details.name || number || t("Unbekannter Anrufer")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{number || t("Rufnummer nicht übermittelt")}</p>
      </div>
      <Chip ton={row.status === "neu" ? "info" : row.status === "erledigt" ? "gut" : "neutral"}>{t(statuses[row.status])}</Chip>
    </div>
    <div className="mt-4 flex flex-wrap gap-2">
      <Chip>{row.kategorie === "anfrage" ? t("Geschäftsanfrage") : row.kategorie === "sonstiges" ? t("Sonstiger Anruf") : t("Anliegen noch offen")}</Chip>
      {row.auswertung === "laeuft" && <Chip ton="info">{Date.now() - new Date(row.updated_at).getTime() > 180000 ? t("Abschluss ausstehend") : t("Wird erfasst")}</Chip>}
      {row.auswertung === "fehler" && <Chip ton="warnung">{t("Auswertung unvollständig")}</Chip>}
      {row.email_status === "akzeptiert" && <Chip ton="gut">{t("E-Mail vom Mailserver angenommen")}</Chip>}
      {row.email_status === "fehler" && <Chip ton="warnung">{t("E-Mail nicht bestätigt")}</Chip>}
      {row.email_status === "sendet" && <Chip ton="warnung">{t("E-Mail-Bestätigung ausstehend")}</Chip>}
    </div>
    <section aria-label={t("Gesprächsnotiz Anruf {v1}", { v1: row.id })} className="mt-4 rounded-xl border border-border bg-background p-4">
      <h3 className="text-xs font-semibold text-muted-foreground">{t("Gesprächsnotiz")}</h3>
      <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed">{row.weitergabe !== "abgelehnt" && row.zusammenfassung ? row.zusammenfassung : missingNote}</p>
    </section>
    {row.weitergabe === "offen" && <p className="mt-3 text-xs text-muted-foreground">{t("E-Mail-Weiterleitung nicht freigegeben. Eine vorhandene interne Gesprächsnotiz bleibt hier sichtbar.")}</p>}
    {fields.length > 0 && <dl className="mt-4 grid gap-3 sm:grid-cols-2">{fields.map(([key, label]) => <div key={key} className="min-w-0"><dt className="text-xs text-muted-foreground">{t(label)}</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm">{row.details[key]}</dd></div>)}</dl>}
    {row.auswertung === "fehler" && <p className="mt-3 text-sm text-[color:var(--warn)]">{t("Die automatische Notiz konnte nicht vollständig erstellt werden. Vorhandene Angaben können unvollständig sein.")}</p>}
    <div className="mt-5 flex flex-wrap items-center gap-3">
      {number && <Button asChild size="sm" variant="outline"><a href={`tel:${number}`} aria-label={t("Rückruf {v1}", { v1: number })}><Phone size={14} className="mr-2" />{t("Rückruf")}</a></Button>}
      <label className="flex items-center gap-2 text-sm">Status
        <select aria-label={t("Status Anfrage {v1}", { v1: row.id })} className="rounded-lg border border-border bg-background p-2 text-sm" value={row.status} disabled={mutation.isPending} onChange={e => mutation.mutate({ status: e.target.value as Status })}>
          {Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
        </select>
      </label>
    </div>
    <details className="mt-4 text-sm"><summary className="cursor-pointer text-muted-foreground">{row.notiz ? t("Interne Notiz vorhanden") : t("Interne Notiz hinzufügen")}</summary>
      <label className="mt-3 block" htmlFor={`note-${row.id}`}>{t("Deine Notiz")}</label>
      <Textarea id={`note-${row.id}`} className="mt-2" maxLength={5000} value={note ?? row.notiz} onChange={e => setNote(e.target.value)} />
      <Button size="sm" className="mt-2" disabled={note === null || mutation.isPending} onClick={() => mutation.mutate({ notiz: note ?? row.notiz })}>{t("Notiz speichern")}</Button>
    </details>
    {mutation.isError && <p role="alert" className="mt-3 text-sm text-destructive">{t("Änderung nicht gespeichert. Bitte erneut versuchen.")}</p>}
  </Karte>;
}
export default function Telefonanfragen() {
  const t = useT();
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const query = useQuery<{ rows: Enquiry[]; total: number }>({
    queryKey: ["telefonanfragen", status, search, offset],
    queryFn: () => request(`?${new URLSearchParams({ ...(status ? { status } : {}), q: search, offset: String(offset) })}`),
    refetchInterval: 15000,
  });
  return <Seite icon={PhoneIncoming} titel={t("Telefonanfragen")} unterzeile={t("Wer hat angerufen, was wird gebraucht und was ist noch offen?")} aktionen={<Button size="sm" variant="outline" onClick={() => void query.refetch()}><RefreshCw size={15} className="mr-2" />{t("Aktualisieren")}</Button>}>
    <div className="flex flex-col gap-3 sm:flex-row">
      <label className="workspace-search flex-1"><Search size={18} /><input type="search" aria-label={t("Telefonanfragen suchen")} placeholder={t("Name, Rufnummer oder Anliegen suchen")} maxLength={200} value={search} onChange={e => { setSearch(e.target.value); setOffset(0); }} /></label>
      <select aria-label={t("Anfragen nach Status filtern")} className="rounded-xl border border-border bg-background p-3 text-sm" value={status} onChange={e => { setStatus(e.target.value); setOffset(0); }}><option value="">{t("Alle Status")}</option>{Object.entries(statuses).map(([key, label]) => <option value={key} key={key}>{t(label)}</option>)}</select>
    </div>
    <p className="text-xs text-muted-foreground">{query.data ? t("{v1} Anrufe", { v1: query.data.total }) : t("Anfragen werden geladen")} {t("· Zeiten in Deutschland ·")} <Link className="underline" href="/telefon">{t("Zum Anrufprotokoll")}</Link></p>
    {query.isPending && <p role="status">{t("Telefonanfragen werden geladen …")}</p>}
    {query.isError && <p role="alert" className="text-destructive">{apiMessage(query.error.message, t)}</p>}
    {query.data?.total === 0 && <Karte><h2 className="font-semibold">{t("Noch keine passenden Telefonanfragen")}</h2><p className="mt-2 text-sm text-muted-foreground">{t("Neue eingehende Anrufe erscheinen hier automatisch. Bestätigte Kundenwünsche und Rückrufdaten werden zu einer Anfrage zusammengefasst. Frühere Anrufe bleiben im Anrufprotokoll.")}</p></Karte>}
    {query.data?.rows.map(row => <EnquiryCard key={row.id} row={row} />)}
    {(query.data?.total ?? 0) > 50 && <div className="flex items-center justify-between"><Button variant="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}><ArrowLeft size={15} className="mr-2" />{t("Zurück")}</Button><span className="text-sm">{t("Seite")} {Math.floor(offset / 50) + 1}</span><Button variant="outline" disabled={offset + 50 >= (query.data?.total ?? 0)} onClick={() => setOffset(offset + 50)}>{t("Weiter")}<ArrowRight size={15} className="ml-2" /></Button></div>}
    <p className="text-xs text-muted-foreground">{t("Automatisch erstellte Gesprächsnotizen bitte vor einem verbindlichen Angebot prüfen. Interne Gesprächsnotizen und E-Mail-Weiterleitung werden getrennt behandelt. Hier werden keine Audioaufnahmen gespeichert.")}</p>
  </Seite>;
}
