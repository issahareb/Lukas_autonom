// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./wallet.css";
import { useState } from "react";
import { Loader2, LockKeyhole } from "lucide-react";
import { apiMessage } from "@/lib/api-message";
import { useT } from "@/lib/i18n";
import { dropCode, keepCode, saveWalletCode } from "@/lib/wallet";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

type Mode = "neu" | "frage" | "aendern" | "vergessen";
/** Asks for the code before a value appears. Sets it first when there is none. */
export function WalletCode({ gesetzt: exists, aendern: changing, onCode, onAbbruch: onCancel }: {
  gesetzt: boolean; aendern?: boolean; onCode: (code: string) => Promise<void> | void; onAbbruch?: () => void;
}) {
  const t = useT();
  const [forgot, setForgot] = useState(false);
  const [old, setOld] = useState(""), [code, setCode] = useState(""), [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const mode: Mode = !exists ? "neu" : forgot ? "vergessen" : changing ? "aendern" : "frage";
  const sets = mode !== "frage";
  const submit = async () => {
    if (sets && code !== repeat) { setError(t("The two codes are different.")); return; }
    setBusy(true); setError("");
    try {
      if (sets) await saveWalletCode({ neu: code, ...(mode === "aendern" ? { alt: old } : mode === "vergessen" ? { schluessel: old } : {}) });
      await onCode(code);
      keepCode(code);
    } catch (e) { dropCode(); if (!sets) setCode(""); setError(apiMessage((e as Error).message, t)); }
    finally { setBusy(false); }
  };
  return (
    <form className="wallet-code" onSubmit={e => { e.preventDefault(); void submit(); }}>
      <span className="wallet-schloss"><LockKeyhole aria-hidden="true" /></span>
      <h3>{mode === "neu" ? t("Choose a wallet code") : mode === "frage" ? t("Enter your wallet code") : t("New wallet code")}</h3>
      <p>{mode === "neu" ? t("Only this code shows stored passwords and card numbers. Lukas does not know it and never asks for it.")
        : mode === "vergessen" ? t("Enter the vault key from your server settings (LUKAS_TRESOR_SCHLUESSEL), then a new code.")
        : t("The wallet then stays open for two minutes.")}</p>
      {(mode === "aendern" || mode === "vergessen") && <Input type="password" autoFocus value={old} onChange={e => setOld(e.target.value)} autoComplete="off" aria-label={mode === "aendern" ? t("Current code") : t("Vault key")} placeholder={mode === "aendern" ? t("Current code") : t("Vault key")} />}
      <Input type="password" autoFocus={mode === "neu" || mode === "frage"} value={code} onChange={e => setCode(e.target.value)} autoComplete="off" data-1p-ignore data-lpignore="true" aria-label={t("Wallet code")} placeholder={sets ? t("At least 6 characters") : t("Wallet code")} />
      {sets && <Input type="password" value={repeat} onChange={e => setRepeat(e.target.value)} autoComplete="off" data-1p-ignore data-lpignore="true" aria-label={t("Repeat code")} placeholder={t("Repeat code")} />}
      {error && <p role="alert" className="wallet-fehler">{error}</p>}
      <div className="wallet-knoepfe">
        <Button type="submit" disabled={busy || !code || (sets && (code.length < 6 || !repeat)) || ((mode === "aendern" || mode === "vergessen") && !old)}>{busy && <Loader2 className="animate-spin" />}{sets ? t("Save code") : t("Unlock")}</Button>
        {onCancel && <Button type="button" variant="secondary" onClick={onCancel}>{t("Cancel")}</Button>}
      </div>
      {exists && !forgot && <button type="button" className="wallet-link" onClick={() => { setForgot(true); setError(""); setCode(""); setOld(""); }}>{t("Forgot the code?")}</button>}
    </form>
  );
}
