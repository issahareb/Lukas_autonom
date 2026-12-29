// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./wallet.css";
import { useEffect, useState } from "react";
import { CreditCard, KeyRound, MapPin, X } from "lucide-react";
import { useT } from "@/lib/i18n";
import { belongsTo, keptCode, loadWallet, WALLET_FIELDS, type WalletItem, type WalletState } from "@/lib/wallet";
import { WalletCode } from "./wallet-code";

const ICON = { anmeldung: KeyRound, karte: CreditCard, adresse: MapPin };
/** Fills the tapped field from the wallet. Passwords are offered on their own website only; the server checks it again. */
export function WalletKeys({ seite: site, geheim: secret, onEinsetzen: onInsert, onZu: onClose }: { seite: string; geheim?: boolean; onEinsetzen: (id: number, field: string, code: string) => void; onZu: () => void }) {
  const t = useT();
  const [state, setState] = useState<WalletState | null>(null), [failed, setFailed] = useState(false);
  const [wanted, setWanted] = useState<{ id: number; field: string } | null>(null);
  useEffect(() => { loadWallet().then(setState).catch(() => setFailed(true)); }, []);
  const items = (state?.eintraege ?? []).filter(item => item.art === "anmeldung" ? belongsTo(item, site) : !secret || item.art === "karte");
  const choose = (id: number, field: string) => { const code = keptCode(); if (code) onInsert(id, field, code); else setWanted({ id, field }); };
  const fields = (item: WalletItem) => WALLET_FIELDS[item.art].filter(([name]) => item.art !== "anmeldung" || (secret ? name === "PASSWORT" : name === "BENUTZER"));
  return (
    <div className="wallet-tasten" role="group" aria-label={t("From the wallet")}>
      <header><b>{t("From the wallet")}</b><button type="button" onClick={onClose} aria-label={t("Close")}><X aria-hidden="true" /></button></header>
      {wanted ? <WalletCode gesetzt={state!.code} onCode={code => onInsert(wanted.id, wanted.field, code)} onAbbruch={() => setWanted(null)} />
        : failed ? <p>{t("Could not load the wallet.")}</p> : state && !items.length ? <p>{t("Nothing in the wallet fits this field on {site}.", { site: site || t("this page") })}</p>
        : <ul>{items.map(item => { const Icon = ICON[item.art]; return <li key={item.id}><span><Icon aria-hidden="true" /><b>{item.titel}</b><small>{item.anzeige}</small></span>
          <div>{fields(item).map(([name, label]) => <button key={name} type="button" onClick={() => choose(item.id, name)}>{t(label)}</button>)}</div></li>; })}</ul>}
    </div>
  );
}
