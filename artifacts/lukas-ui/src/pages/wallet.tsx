// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "@/components/wallet.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Bot, Check, ChevronRight, Copy, Ellipsis, Eye, EyeOff, LockKeyhole, MapPin, PenLine, Plus, Search, Trash2, Wallet as WalletIcon } from "lucide-react";
import { OtherSecrets } from "@/components/other-secrets";
import { EmptyState, Loading, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { WalletBankCard } from "@/components/wallet-bank-card";
import { WalletCode } from "@/components/wallet-code";
import { KINDS, WalletForm } from "@/components/wallet-form";
import { apiMessage } from "@/lib/api-message";
import { useLanguage, useT } from "@/lib/i18n";
import { addToWallet, cardParts, changeInWallet, entryTone, groupDigits, keptCode, loadWallet, matches, removeFromWallet, showFromWallet, WALLET_FIELDS, type WalletItem, type WalletKind, type WalletState, type WalletValues } from "@/lib/wallet";

type Filter = WalletKind | "alle" | "weitere";
type Open = { art: "neu" } | { art: "code" } | { art: "eintrag"; id: number } | null;

const Letter = ({ item }: { item: WalletItem }) => <span className="wallet-buchstabe" data-ton={entryTone(item.domain ?? item.titel)} aria-hidden="true">{item.art === "adresse" ? <MapPin /> : [...item.titel][0]?.toUpperCase()}</span>;

/** Sign-ins, cards and addresses in one place. Lukas sees the names, the person sees the values after the code. */
export default function Wallet() {
  const t = useT();
  const [state, setState] = useState<WalletState | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>("alle");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<Open>(null);
  const load = useCallback(() => loadWallet().then(next => { setState(next); setFailed(false); }).catch(() => setFailed(true)), []);
  useEffect(() => { void load(); }, [load]);

  const items = state?.eintraege ?? [];
  const found = items.filter(item => matches(item, search));
  const group = (kind: WalletKind) => filter === "alle" || filter === kind ? found.filter(item => item.art === kind) : [];
  const tiles: [Filter, string, typeof WalletIcon, number | null][] = [...KINDS.map(([id, , Icon]) => [id, id === "anmeldung" ? "Anmeldungen" : id === "karte" ? "Karten" : "Adressen", Icon, items.filter(item => item.art === id).length] as [Filter, string, typeof WalletIcon, number]), ["weitere", "Weitere", Ellipsis, null]];
  const current = open?.art === "eintrag" ? items.find(item => item.id === open.id) : undefined;
  return (
    <Page icon={WalletIcon} titel={t("Wallet")} unterzeile={t("Lukas uses these sign-ins, cards and addresses without seeing their values.")}
      aktionen={state?.bereit ? <Button onClick={() => setOpen({ art: "neu" })}><Plus aria-hidden="true" />{t("Add")}</Button> : undefined}>
      {failed && <div role="alert" className="wallet-warnung"><AlertTriangle aria-hidden="true" /><div><b>{t("Could not load the wallet.")}</b><button type="button" className="wallet-link" onClick={() => void load()}>{t("Try again")}</button></div></div>}
      {!state && !failed && <Loading />}
      {state && <div className="wallet">
        {!state.bereit && <div className="wallet-warnung"><AlertTriangle aria-hidden="true" /><div><b>{t("The vault is not set up yet")}</b><p>{t("Set #2")} <code>LUKAS_TRESOR_SCHLUESSEL</code> {t("in the server environment to enable storage. Use a long, random passphrase. The database never stores credentials in plain text.")}</p></div></div>}
        {state.bereit && !state.browser && <div className="wallet-warnung" data-leise=""><AlertTriangle aria-hidden="true" /><div><b>{t("Lukas cannot fill in anything yet")}</b><p>{t("Only the browser service checks website and amount while typing. Set LUKAS_BROWSER_URL to connect it.")}</p></div></div>}
        <div className="wallet-kacheln" role="group" aria-label={t("Show")}>{tiles.map(([id, label, Icon, count]) =>
          <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(filter === id ? "alle" : id)}><span><Icon aria-hidden="true" /></span>{count !== null && <strong>{count}</strong>}<b>{t(label)}</b></button>)}</div>
        {filter === "weitere" ? <OtherSecrets /> : <>
          {items.length > 5 && <label className="wallet-suche"><Search aria-hidden="true" /><input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder={t("Search the wallet")} aria-label={t("Search the wallet")} /></label>}
          {!found.length && (search ? <p className="wallet-leer">{t("Nothing matches your search.")}</p>
            : <EmptyState icon={WalletIcon} titel={t("Your wallet is empty")} hinweis={t("Add a sign-in, a card or an address. When Lukas creates an account for you, it appears here as well.")} />)}
          {group("karte").length > 0 && <section><h2>{t("Cards")}</h2><div className="wallet-karten">{group("karte").map(item => { const { number, expiry, expired } = cardParts(item.anzeige);
            return <button key={item.id} type="button" onClick={() => setOpen({ art: "eintrag", id: item.id })} aria-label={`${item.titel} ${number}`}><WalletBankCard titel={item.titel} nummer={number} ablauf={expiry} hinweis={expired ? t("Expired") : undefined} /></button>; })}</div></section>}
          {(["anmeldung", "adresse"] as const).map(kind => group(kind).length > 0 && <section key={kind}><h2>{kind === "anmeldung" ? t("Sign-ins") : t("Addresses")}</h2>
            <ul className="wallet-liste">{group(kind).map(item => <li key={item.id}><button type="button" onClick={() => setOpen({ art: "eintrag", id: item.id })}>
              <Letter item={item} /><span className="wallet-zeile"><b>{item.titel}</b><small>{item.anzeige}</small></span>
              {item.quelle === "lukas" && <em><Bot aria-hidden="true" />{t("From Lukas")}</em>}<ChevronRight aria-hidden="true" /></button></li>)}</ul></section>)}
          {!found.some(item => filter === "alle" || item.art === filter) && found.length > 0 && <p className="wallet-leer">{t("Nothing here yet.")}</p>}
        </>}
        {state.bereit && <button type="button" className="wallet-codezeile" onClick={() => setOpen({ art: "code" })}><LockKeyhole aria-hidden="true" /><span><b>{state.code ? t("Change wallet code") : t("Choose a wallet code")}</b><small>{state.code ? t("Needed to show or change values") : t("Protects stored values from anyone who has your dashboard open")}</small></span><ChevronRight aria-hidden="true" /></button>}
      </div>}
      <Dialog open={Boolean(open && (open.art !== "eintrag" || current))} onOpenChange={next => { if (!next) setOpen(null); }}>
        <DialogContent className="wallet-fenster" onOpenAutoFocus={e => { if (open?.art === "eintrag") e.preventDefault(); }}>
          {open?.art === "neu" && <><DialogTitle>{t("Add to the wallet")}</DialogTitle><DialogDescription className="sr-only">{t("Stored encrypted.")}</DialogDescription>
            <WalletForm onAbbruch={() => setOpen(null)} onSpeichern={async entry => { await addToWallet(entry); await load(); setOpen(null); }} /></>}
          {open?.art === "code" && <><DialogTitle className="sr-only">{t("Wallet code")}</DialogTitle><DialogDescription className="sr-only">{t("Needed to show or change values")}</DialogDescription>
            <WalletCode gesetzt={state?.code ?? false} aendern onCode={async () => { await load(); setOpen(null); }} onAbbruch={() => setOpen(null)} /></>}
          {current && <Entry key={current.id} item={current} codeExists={state!.code} onChanged={load} onClose={() => setOpen(null)} />}
        </DialogContent>
      </Dialog>
    </Page>
  );
}

function Entry({ item, codeExists, onChanged, onClose }: { item: WalletItem; codeExists: boolean; onChanged: () => Promise<void>; onClose: () => void }) {
  const { t, locale } = useLanguage();
  const [values, setValues] = useState<WalletValues | null>(null);
  const [step, setStep] = useState<"sehen" | "code" | "aendern" | "loeschen">("sehen");
  const [next, setNext] = useState<"sehen" | "aendern">("sehen");
  const [copied, setCopied] = useState(""), [error, setError] = useState("");
  const [code, setCode] = useState("");
  // Values do not stay on the screen of someone who has left.
  useEffect(() => { if (!values || step === "aendern") return; const timer = setTimeout(() => setValues(null), 60_000); return () => clearTimeout(timer); }, [values, step]);
  const unlock = async (given: string, then: "sehen" | "aendern") => { const shown = await showFromWallet(item.id, given); setCode(given); setValues(shown); setStep(then); if (!codeExists) await onChanged(); };
  const show = (then: "sehen" | "aendern") => {
    if (values && code) { setStep(then); return; }
    const known = keptCode();
    setNext(then);
    if (known) void unlock(known, then).catch(() => setStep("code")); else setStep("code");
  };
  const copy = async (name: string, value: string) => { try { await navigator.clipboard.writeText(value); setCopied(name); setTimeout(() => setCopied(""), 1600); } catch { setError(t("Copying is not allowed here.")); } };
  const card = item.art === "karte" ? cardParts(item.anzeige) : null;
  const rows = useMemo(() => WALLET_FIELDS[item.art].flatMap(([name, label, secret]) => {
    const value = values?.[name] ?? (name === "BENUTZER" ? item.anzeige : undefined);
    if (values && !value) return [];
    return [{ name, label, secret, value: name === "NUMMER" && value ? groupDigits(value) : value }];
  }), [item, values]);
  if (step === "code") return <><DialogTitle className="sr-only">{item.titel}</DialogTitle><DialogDescription className="sr-only">{t("Needed to show or change values")}</DialogDescription><WalletCode gesetzt={codeExists} onCode={given => unlock(given, next)} onAbbruch={() => setStep("sehen")} /></>;
  if (step === "aendern" && values) return <><DialogTitle>{t("Change {name}", { name: item.titel })}</DialogTitle><DialogDescription className="sr-only">{t("Stored encrypted.")}</DialogDescription>
    <WalletForm eintrag={item} werte={values} onAbbruch={() => setStep("sehen")} onSpeichern={async entry => { await changeInWallet(item.id, entry, code); await onChanged(); onClose(); }} /></>;
  return <>
    <div className="wallet-kopf">{!card && <Letter item={item} />}<div><DialogTitle>{item.titel}</DialogTitle><DialogDescription>{item.domain ?? (card ? card.number : item.anzeige)}</DialogDescription></div></div>
    {card && <WalletBankCard titel={item.titel} nummer={values ? groupDigits(values.NUMMER ?? "") : card.number} ablauf={card.expiry} name={values?.INHABER} hinweis={card.expired ? t("Expired") : undefined} />}
    <dl className="wallet-werte">{rows.map(row => <div key={row.name}><dt>{t(row.label)}</dt>
      <dd data-offen={row.value ? "" : undefined} data-geheim={row.secret ? "" : undefined}>{row.value ?? "••••••••"}</dd>
      {row.value && <button type="button" onClick={() => void copy(row.name, values?.[row.name] ?? row.value!)} aria-label={t("Copy {name}", { name: t(row.label) })}>{copied === row.name ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}</button>}</div>)}</dl>
    <p className="wallet-hinweis">{item.quelle === "lukas" ? `${t("Created by Lukas.")} ` : ""}{item.zuletztBenutzt ? t("Last used by Lukas on {date}.", { date: new Date(item.zuletztBenutzt).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" }) }) : t("Not used by Lukas yet.")}</p>
    {error && <p role="alert" className="wallet-fehler">{error}</p>}
    {step === "loeschen" ? <div className="wallet-loeschen"><p>{item.art === "anmeldung" ? t("Delete this entry? The account on the website stays, but its password is gone.") : t("Delete this entry?")}</p><div className="wallet-knoepfe">
      <Button variant="destructive" onClick={() => void removeFromWallet(item.id).then(onChanged).then(onClose).catch(e => setError(apiMessage((e as Error).message, t)))}><Trash2 aria-hidden="true" />{t("Delete")}</Button><Button variant="secondary" onClick={() => setStep("sehen")}>{t("Keep")}</Button></div></div>
      : <div className="wallet-knoepfe"><Button onClick={() => values ? setValues(null) : show("sehen")}>{values ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}{values ? t("Hide") : t("Show values")}</Button>
        <Button variant="secondary" onClick={() => show("aendern")}><PenLine aria-hidden="true" />{t("Edit")}</Button>
        <Button variant="ghost" className="wallet-weg" onClick={() => setStep("loeschen")} aria-label={t("Delete")}><Trash2 aria-hidden="true" /></Button></div>}
  </>;
}
