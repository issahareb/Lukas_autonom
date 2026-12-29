// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./wallet.css";
import { useState } from "react";
import { ArrowRight, KeyRound, Loader2, Sparkles } from "lucide-react";
import { apiMessage } from "@/lib/api-message";
import { useT } from "@/lib/i18n";
import { addToWallet, entryTone, type NewAccount } from "@/lib/wallet";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { SecretInput } from "./wallet-form";

/** Before Lukas creates an account, the person chooses its password. It goes to the wallet, not into the chat. */
export function NewAccountCard({ konto: account, busy, onFertig: onDone }: { konto: NewAccount; busy: boolean; onFertig: () => Promise<boolean> | boolean }) {
  const t = useT();
  const [user, setUser] = useState(account.benutzer), [password, setPassword] = useState("");
  const [saving, setSaving] = useState<"eigenes" | "lukas" | null>(null), [error, setError] = useState(""), [stored, setStored] = useState(false);
  const proceed = async () => { if (!await onDone()) setError(t("Could not confirm your reply. The password is stored.")); };
  const save = async (own: boolean) => {
    if (!user.trim()) { setError(t("A user name or email is missing.")); return; }
    setSaving(own ? "eigenes" : "lukas"); setError("");
    try {
      await addToWallet({ art: "anmeldung", titel: account.titel, domain: account.domain, benutzer: user.trim(), sitzung: account.sitzung, vonLukas: true, ...(own ? { passwort: password } : { erzeugen: true }) });
      setPassword(""); setStored(true); await proceed();
    } catch (e) {
      const message = apiMessage((e as Error).message, t);
      // Stored before, but the reply got lost: carry on with what is in the wallet.
      if (message === t("There is already an entry for this sign-in.")) setStored(true);
      setError(message);
    } finally { setSaving(null); }
  };
  const blocked = busy || saving !== null;
  return (
    <section className="konto-karte" aria-label={t("Password for the new account")}>
      <div className="konto-kopf"><span className="wallet-buchstabe" data-ton={entryTone(account.domain)} aria-hidden="true">{[...account.titel][0]?.toUpperCase()}</span>
        <div><p>{t("New account")}</p><h3>{account.titel}<span> · {account.domain}</span></h3></div></div>
      {stored ? <>{error && <p role="status" className="wallet-hinweis">{error}</p>}<Button disabled={busy} onClick={() => void proceed()}>{t("Continue")}<ArrowRight aria-hidden="true" /></Button></> : <>
        {account.vorhanden?.length ? <p className="wallet-hinweis">{t("Already in your wallet: {names}", { names: account.vorhanden.join(", ") })}</p> : null}
        <label className="wallet-eingabe"><span>{t("User name or email")}</span><Input value={user} onChange={e => setUser(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off" /></label>
        <form onSubmit={e => { e.preventDefault(); if (password) void save(true); }}>
          <SecretInput label={t("Your password")} value={password} onChange={e => setPassword(e.target.value)} />
          <Button type="submit" disabled={blocked || !password}>{saving === "eigenes" ? <Loader2 className="animate-spin" /> : <KeyRound aria-hidden="true" />}{t("Use my password")}</Button>
        </form>
        <div className="konto-oder"><span>{t("or")}</span></div>
        <button type="button" className="konto-lukas" disabled={blocked} onClick={() => void save(false)}><span>{saving === "lukas" ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Sparkles aria-hidden="true" />}</span><b>{t("Let Lukas choose a strong one")}<small>{t("20 characters. You find it in your wallet.")}</small></b></button>
        {error && <p role="alert" className="wallet-fehler">{error}</p>}
        <p className="wallet-hinweis">{t("Goes encrypted into your wallet. Lukas uses it without seeing it.")}</p>
      </>}
    </section>
  );
}
