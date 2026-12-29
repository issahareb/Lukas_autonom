// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./wallet.css";

/** A card that looks like one, in the glass of Lukas' visor. */
export function WalletBankCard({ titel: title, nummer: number, ablauf: expiry, name, hinweis: note }: { titel: string; nummer: string; ablauf: string; name?: string; hinweis?: string }) {
  return (
    <span className="wallet-karte" data-hinweis={note ? "" : undefined}>
      <span className="wallet-karte-kopf"><b>{title}</b>{note ? <em>{note}</em> : <i aria-hidden="true" />}</span>
      <span className="wallet-karte-nummer">{number}</span>
      <span className="wallet-karte-fuss"><span>{name}</span><span>{expiry}</span></span>
    </span>
  );
}
