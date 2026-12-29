// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./wallet.css";
import { useState, type ComponentProps } from "react";
import { CreditCard, Eye, EyeOff, KeyRound, Loader2, MapPin, Sparkles } from "lucide-react";
import { apiMessage } from "@/lib/api-message";
import { useT } from "@/lib/i18n";
import { expiryInput, groupDigits, type WalletItem, type WalletKind, type WalletValues } from "@/lib/wallet";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { WalletBankCard } from "./wallet-bank-card";

export const KINDS: [WalletKind, string, typeof KeyRound][] = [["anmeldung", "Anmeldung", KeyRound], ["karte", "Zahlungskarte", CreditCard], ["adresse", "Adresse", MapPin]];

function Field({ label, optional, ...props }: { label: string; optional?: boolean } & ComponentProps<typeof Input>) {
  const t = useT();
  return <label className="wallet-eingabe"><span>{label}{optional && <small> {t("optional")}</small>}</span><Input autoCapitalize="none" autoCorrect="off" spellCheck={false} data-1p-ignore data-lpignore="true" required={!optional} {...props} /></label>;
}

/** A secret that can be looked at while typing it. */
export function SecretInput(props: ComponentProps<typeof Input> & { label: string; optional?: boolean }) {
  const t = useT();
  const [visible, setVisible] = useState(false);
  return <div className="wallet-geheim"><Field {...props} type={visible ? "text" : "password"} autoComplete="new-password" />
    <button type="button" onClick={() => setVisible(!visible)} aria-label={visible ? t("Hide value") : t("Show value")}>{visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}</button></div>;
}

/** One form for a new entry and for changing one. Values are only known after the code was entered. */
export function WalletForm({ eintrag: item, werte: values = {}, onSpeichern: onSave, onAbbruch: onCancel }: {
  eintrag?: WalletItem; werte?: WalletValues; onSpeichern: (entry: object) => Promise<void>; onAbbruch: () => void;
}) {
  const t = useT();
  const [kind, setKind] = useState<WalletKind>(item?.art ?? "anmeldung");
  const [draft, setDraft] = useState<Record<string, string>>({
    titel: item?.titel ?? "", domain: item?.domain ?? "", benutzer: values.BENUTZER ?? "", passwort: values.PASSWORT ?? "",
    inhaber: values.INHABER ?? "", nummer: groupDigits(values.NUMMER ?? ""), ablauf: values.ABLAUF ?? "", pruefziffer: values.PRUEFZIFFER ?? "",
    vorname: values.VORNAME ?? "", nachname: values.NACHNAME ?? "", firma: values.FIRMA ?? "", strasse: values.STRASSE ?? "", plz: values.PLZ ?? "", ort: values.ORT ?? "", land: values.LAND ?? "", telefon: values.TELEFON ?? "", email: values.EMAIL ?? "",
  });
  const [generate, setGenerate] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const bind = (name: string, change = (value: string, _before: string) => value) => ({ value: draft[name], onChange: (e: { target: { value: string } }) => { const next = e.target.value; setDraft(all => ({ ...all, [name]: change(next, all[name]) })); } });
  const pick = (...names: string[]) => Object.fromEntries(names.map(name => [name, draft[name].trim()]).filter(([, value]) => value));
  const save = async () => {
    setBusy(true); setError("");
    const entry = kind === "anmeldung" ? { art: kind, ...pick("titel", "domain", "benutzer"), ...(generate ? { erzeugen: true } : draft.passwort ? { passwort: draft.passwort } : {}) }
      : kind === "karte" ? { art: kind, ...pick("titel", "inhaber", "nummer", "ablauf"), pruefziffer: draft.pruefziffer.trim() }
      : { art: kind, ...pick("titel", "vorname", "nachname", "firma", "strasse", "plz", "ort", "land", "telefon", "email") };
    try { await onSave(entry); } catch (e) { setError(apiMessage((e as Error).message, t)); setBusy(false); }
  };
  return (
    <form className="wallet-formular" onSubmit={e => { e.preventDefault(); void save(); }}>
      {!item && <div className="wallet-arten" role="radiogroup" aria-label={t("Kind of entry")}>{KINDS.map(([id, label, Icon]) =>
        <button key={id} type="button" role="radio" aria-checked={kind === id} onClick={() => { setKind(id); setError(""); }}><Icon aria-hidden="true" />{t(label)}</button>)}</div>}
      {kind === "anmeldung" && <>
        <Field label={t("Website")} inputMode="url" placeholder="reddit.com" {...bind("domain")} />
        <Field label={t("User name or email")} autoComplete="off" {...bind("benutzer")} />
        {generate ? <div className="wallet-erzeugt"><Sparkles aria-hidden="true" /><span>{t("A strong password is created when you save.")}</span><button type="button" className="wallet-link" onClick={() => setGenerate(false)}>{t("Type my own")}</button></div>
          : <><SecretInput label={t("Password")} {...bind("passwort")} /><button type="button" className="wallet-link" onClick={() => setGenerate(true)}><Sparkles aria-hidden="true" />{t("Create a strong password")}</button></>}
        <Field label={t("Label")} optional placeholder={draft.domain || "Reddit"} {...bind("titel")} />
      </>}
      {kind === "karte" && <>
        <WalletBankCard titel={draft.titel || t("Payment card")} nummer={draft.nummer || "•••• •••• •••• ••••"} ablauf={draft.ablauf || t("MM/YY")} name={draft.inhaber || t("Name on the card")} />
        <Field label={t("Card number")} inputMode="numeric" autoComplete="off" placeholder="0000 0000 0000 0000" {...bind("nummer", groupDigits)} />
        <Field label={t("Name on the card")} autoComplete="off" {...bind("inhaber")} />
        <div className="wallet-paar"><Field label={t("Valid until")} inputMode="numeric" autoComplete="off" placeholder={t("MM/YY")} {...bind("ablauf", expiryInput)} />
          <SecretInput label={t("Security code")} optional inputMode="numeric" maxLength={4} {...bind("pruefziffer", value => value.replace(/\D/g, ""))} /></div>
        <p className="wallet-hinweis">{t("Without the security code, Lukas hands over to you at that point when paying.")}</p>
        <Field label={t("Label")} optional placeholder={t("e.g. company card")} {...bind("titel")} />
      </>}
      {kind === "adresse" && <>
        <div className="wallet-paar"><Field label={t("First name")} {...bind("vorname")} /><Field label={t("Last name")} {...bind("nachname")} /></div>
        <Field label={t("Company")} optional {...bind("firma")} />
        <Field label={t("Street and number")} {...bind("strasse")} />
        <div className="wallet-paar" data-schmal=""><Field label={t("Postal code")} {...bind("plz")} /><Field label={t("City")} {...bind("ort")} /></div>
        <Field label={t("Country")} {...bind("land")} />
        <div className="wallet-paar"><Field label={t("Phone")} optional inputMode="tel" {...bind("telefon")} /><Field label={t("Email")} optional inputMode="email" {...bind("email")} /></div>
        <Field label={t("Label")} optional placeholder={t("e.g. home")} {...bind("titel")} />
      </>}
      {error && <p role="alert" className="wallet-fehler">{error}</p>}
      <div className="wallet-knoepfe"><Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />}{t("Save")}</Button><Button type="button" variant="secondary" onClick={onCancel}>{t("Cancel")}</Button></div>
    </form>
  );
}
