// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useSprache as useLanguage } from "@/lib/i18n";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Seite as Page, Leer, Laedt as Loading } from "@/components/page";
import { KeyRound, Trash2, AlertTriangle, Plus, Eye } from "lucide-react";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type Access = {
  sitzung: string;
  feld: string;
  notiz: string;
  zuletztBenutzt: string | null;
  createdAt: string;
};

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem("lukas_token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/*
 * This side doesn't show any values. Not grayed out, not as dots, not behind a click — it just
 * doesn't know because the API doesn't give it out. That's the purpose of the whole thing: if you
 * have the API token, you can create and delete accesses, but you can't read them out, otherwise the
 * token would no longer be the key to Lukas, but to any account that he uses. Therefore, there is no
 * "edit" either, but only overwrite: changing a value that you cannot see is the same as resetting
 * it anyway - and a field that preloads the old value would not be given here.
 */
export default function Credentials() {
  const { t, locale } = useLanguage();
  const [rows, setRows] = useState<Access[]>([]);
  const [ready, setReady] = useState(true);
  const [loading, setLoading] = useState(true);
  const [errorValue, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [session, setSession] = useState("");
  const [field, setField] = useState("");
  const [fieldValue, setValue] = useState("");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);

  const load = useCallback(() => {
    fetch(`${BASE}/api/lukas/zugaenge`, { headers: authHeaders() })
      .then((r) => { if (!r.ok) throw new Error(t("Request failed")); return r.json(); })
      .then((d) => {
        if (!Array.isArray(d?.zugaenge) || typeof d?.bereit !== "boolean") throw new Error(t("Unexpected response"));
        setRows(Array.isArray(d?.zugaenge) ? d.zugaenge : []);
        setReady(d?.bereit !== false);
        setLoadError(null);
      })
      .catch(() => setLoadError(t("Could not load credentials.")))
      .finally(() => setLoading(false));
  }, []);

  useEffect(load, [load]);

  const save = async () => {
    setSending(true);
    setError(null);
    try {
      const res = await fetch(`${BASE}/api/lukas/zugaenge`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ sitzung: session, feld: field, wert: fieldValue, notiz: note }),
      });
      if (!res.ok) {
        setError(apiMessage((await res.json().catch(() => ({})))?.error ?? `HTTP ${res.status}`, t));
        return;
      }
      /*
       * The value field is emptied IMMEDIATELY — it should not remain in the form where a screenshot
       * or a look over the shoulder takes it.
       */
      setValue("");
      setNote("");
      load();
    } catch { setError(t("Could not save credentials. Check the connection.")); }
    finally {
      setSending(false);
    }
  };

  const remove = async (z: Access) => {
    setError(null);
    try {
    const response = await fetch(`${BASE}/api/lukas/zugaenge/${encodeURIComponent(z.sitzung)}/${encodeURIComponent(z.feld)}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    if (!response.ok) throw new Error(t("Deletion failed"));
    load();
    } catch { setError(t("Could not delete credentials.")); }
  };

  const afterSession = rows.reduce<Record<string, Access[]>>((acc, z) => {
    (acc[z.sitzung] ??= []).push(z);
    return acc;
  }, {});

  return (
    <Page
      icon={KeyRound}
      titel={t("Credentials")}
      unterzeile={t("Credentials that Lukas can use without seeing their values.")}
    >
      <div className="space-y-5">
        {!ready && (
          <div className="flex gap-3 rounded-3xl bg-destructive/10 p-4 text-sm ring-1 ring-destructive/25">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <div>
              <div className="font-medium">{t("No encryption key set")}</div>
              <div className="text-muted-foreground">
                {t("Set #2")} <code>LUKAS_TRESOR_SCHLUESSEL</code> {t("in the server environment to enable storage. Use a long, random passphrase. The database never stores credentials in plain text.")}
              </div>
            </div>
          </div>
        )}

        {/* ── Wie es funktioniert ─────────────────────────────────────── */}
        <div className="card-soft flex gap-3 rounded-3xl p-5 text-sm text-muted-foreground">
          <Eye className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            {t("The value is stored encrypted and passed to the browser only at sign-in. Lukas’s plan contains only")}{" "}
            <code>{"{{PASSWORT}}"}</code> {t(". The real value stays hidden from Lukas. You can choose field names such as")}{" "}
            <code>BENUTZER</code>, <code>PASSWORT</code>, <code>PIN</code>,{" "}
            <code>API_KEY</code> {t("— each one becomes")} <code>{"{{NAME}}"}</code>.
          </div>
        </div>

        {/* ── Neuer Zugang ────────────────────────────────────────────── */}
        <section className="card-soft space-y-4 rounded-3xl p-5">
          <h2 className="font-medium">{t("Add credentials")}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground" htmlFor="z-sitzung">
                {t("Session (service)")}
              </label>
              <Input
                id="z-sitzung"
                value={session}
                onChange={(e) => setSession(e.target.value)}
                placeholder="higgsfield"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground" htmlFor="z-feld">
                {t("Field")}
              </label>
              <Input
                id="z-feld"
                value={field}
                onChange={(e) => setField(e.target.value)}
                placeholder="PASSWORT"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground" htmlFor="z-wert">
                {t("Value")}
              </label>
              <Input
                id="z-wert"
                type="password"
                value={fieldValue}
                onChange={(e) => setValue(e.target.value)}
                autoComplete="new-password"
                placeholder={t("stored encrypted")}
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground" htmlFor="z-notiz">
                {t("Note (optional)")}
              </label>
              <Input
                id="z-notiz"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={t("Studio login")}
              />
            </div>
          </div>

          {errorValue && <div className="text-sm text-destructive">{errorValue}</div>}

          <div className="flex justify-end">
            <button
              type="button"
              onClick={save}
              disabled={!session.trim() || !field.trim() || !fieldValue || sending}
              className="flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-transform hover:scale-[1.03] disabled:opacity-40 disabled:hover:scale-100"
            >
              <Plus className="h-4 w-4" /> {t("Save")}
            </button>
          </div>
        </section>

        {/* ── Was hinterlegt ist ──────────────────────────────────────── */}
        {loading && <Loading />}
        {loadError && <div role="alert"><p>{loadError}</p><button type="button" onClick={load} className="text-sm text-primary">{t("Reload")}</button></div>}

        {!loading && !loadError && rows.length === 0 && (
          <Leer
            icon={KeyRound}
            titel={t("No credentials stored yet")}
            hinweis={t("If credentials are missing, Lukas will ask you for them and avoid guessing.")}
          />
        )}

        {Object.entries(afterSession).map(([name, fields]) => (
          <section key={name} className="space-y-2">
            {/* Mono: der Sitzungsname ist ein Bezeichner, kein Wort. */}
            <h2 className="px-1 font-mono text-sm font-medium">{name}</h2>
            <div className="overflow-hidden rounded-3xl bg-muted/60">
              {fields.map((z, i) => (
                <div
                  key={z.feld}
                  className={`flex items-center justify-between gap-3 px-4 py-3 text-sm ${
                    i > 0 ? "border-t border-border/60" : ""
                  }`}
                >
                  <div className="min-w-0">
                    <span className="font-mono">{`{{${z.feld}}}`}</span>
                    {z.notiz && (
                      <span className="ml-2 text-muted-foreground">{z.notiz}</span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    <span className="text-xs text-muted-foreground">
                      {z.zuletztBenutzt
                        ? t("used {date}", { date: new Date(z.zuletztBenutzt).toLocaleDateString(locale) })
                        : t("never used")}
                    </span>
                    <button
                      type="button"
                      aria-label={t("Delete {v1}", { v1: z.feld })}
                      onClick={() => remove(z)}
                      className="rounded-full p-1.5 text-muted-foreground transition-colors hover:text-destructive"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </Page>
  );
}
