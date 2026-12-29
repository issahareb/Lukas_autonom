// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Check, Copy, Loader2, X } from "lucide-react";
import { Link, useLocation } from "wouter";
import { useLanguage } from "@/lib/i18n";
import { queueChat } from "@/lib/chat-draft";
import type { PluginInfo } from "@/lib/plugin-catalog";
import {
  accessOf, grantAccess, lukasApi, pluginApi, rememberAccess, rememberedAccess, RequestError,
  type Access, type Service, type Status,
} from "@/lib/plugin-status";
import { PluginControls, type ControlledPlugin } from "./plugin-controls";
import { PluginIcon } from "./plugin-icon";
import { PHONE_CONFIGURE_PROMPT } from "./phone-guide";
import { correctSite, needsSetup, ProviderSetup } from "./provider-setup";
import { Switch } from "./ui/switch";

export type PluginState = "connected" | "attention" | "open";
const google = ["gmail", "calendar", "drive"];

const setupPrompts: Record<string, string> = {
  phone: PHONE_CONFIGURE_PROMPT,
  mail: "Hilf mir, mein E-Mail-Postfach mit dir zu verbinden. Führe mich Schritt für Schritt und warte nach jedem Schritt auf mich. Erkläre mir, wie ich bei meinem Anbieter ein App-Passwort anlege und dass ich EMAIL_USER und EMAIL_APP_PASSWORD selbst auf dem Server eintrage, nicht hier im Chat. Prüfe am Ende, ob du das Postfach lesen kannst. Sende dabei nichts. Mein Anbieter ist: ",
  github: "Hilf mir, GitHub mit dir zu verbinden. Führe mich Schritt für Schritt und warte nach jedem Schritt auf mich. Erkläre mir, wie ich ein Token mit möglichst wenig Rechten anlege und dass ich es als GITHUB_TOKEN selbst auf dem Server eintrage, nicht hier im Chat. Prüfe am Ende, ob du lesen kannst. Diese Repositories sollst du sehen: ",
  browser: "Hilf mir, deinen Browser einzurichten, damit du Webseiten für mich bedienen kannst. Führe mich Schritt für Schritt und warte nach jedem Schritt auf mich. Erkläre mir, welcher zusätzliche Dienst dafür läuft und dass ich LUKAS_BROWSER_URL und LUKAS_BROWSER_TOKEN selbst auf dem Server eintrage, nicht hier im Chat. Mein Server läuft bei: ",
};

/** Words in [brackets] are there to be replaced, so they look like a gap. */
function Suggestion({ text }: { text: string }) {
  return <span>{text.split(/(\[[^\]]+\])/).map((part, i) => part.startsWith("[") ? <mark key={i}>{part.slice(1, -1)}</mark> : part)}</span>;
}

export function PluginWindow({ info, name, state, service, status, ready, callback, close, reload }: {
  info: PluginInfo;
  name: string;
  state: PluginState;
  service?: Service;
  status: Status;
  ready: boolean;
  callback: string;
  close: () => void;
  reload: () => Promise<void>;
}) {
  const { t, sprache } = useLanguage();
  const [, navigate] = useLocation();
  const dialog = useRef<HTMLDialogElement>(null);
  const applied = useRef(false);
  const setup = useRef<HTMLElement>(null);
  const words = info[sprache];
  const [choice, setChoice] = useState<Access>(() => rememberedAccess(info.id) ?? "look");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [googleApp, askGoogleApp] = useState(false);
  const signedIn = service?.status === "connected";
  const access = signedIn && service ? accessOf(service) : "none";
  const controls = info.kind === "panel" || info.id === "higgsfield" ||
    ((info.id === "gmail" || info.id === "drive") && status.plugins.some(plugin => plugin.id === info.id && plugin.connected));

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  // The setup appears below the fold, so bring it into view.
  useEffect(() => { if (googleApp) setup.current?.scrollIntoView?.({ block: "start", behavior: "smooth" }); }, [googleApp]);

  const start = (prompt: string) => { queueChat(prompt, "draft"); navigate("/chat"); };

  async function attempt(run: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError("");
    try { await run(); }
    catch (err) {
      if (err instanceof RequestError && err.code === "google_app_missing") askGoogleApp(true);
      else setError(t("That did not work. Nothing was granted. Please try again."));
      await reload();
    } finally { setBusy(false); }
  }

  async function grant(target: Service, wanted: Access) {
    if (wanted === "look" && !target.readingTools.length) {
      setError(t("This provider does not mark any function as reading only. Choose the second option or pick single functions."));
      setChoice("act");
      return;
    }
    await grantAccess(target, wanted);
  }

  // Back from the sign-in: apply what was chosen in this tab before leaving.
  useEffect(() => {
    if (busy || !service || !signedIn || access !== "none" || applied.current) return;
    const wanted = rememberedAccess(info.id);
    if (!wanted) return;
    applied.current = true;
    rememberAccess(info.id, null);
    void attempt(async () => { await grant(service, wanted); await reload(); });
  });

  const connect = () => attempt(async () => {
    rememberAccess(info.id, choice);
    const saved = await lukasApi<Service>("/mcp", "POST", { app: info.id });
    const answer = await lukasApi<{ status: string; authorizationUrl?: string }>(`/mcp/${saved.id}/connect`, "POST", {});
    if (answer.authorizationUrl) {
      if (!answer.authorizationUrl.startsWith("https://")) throw Error("Address");
      location.assign(answer.authorizationUrl);
      return;
    }
    // Already signed in: the effect above applies the choice once the list is fresh.
    applied.current = false;
    await reload();
  });

  const change = (wanted: Access) => {
    setChoice(wanted);
    if (service && signedIn) void attempt(async () => { await grant(service, wanted); await reload(); });
  };
  const disconnect = () => {
    if (!service || !window.confirm(t("Disconnect {name}? Lukas then no longer has access.", { name }))) return;
    void attempt(async () => { await lukasApi(`/mcp/${service.id}`, "DELETE"); rememberAccess(info.id, null); await reload(); });
  };
  const saveGoogleApp = async (target: string, body: Record<string, unknown>) => {
    await pluginApi("/setup/" + target, body);
    askGoogleApp(false);
    await reload();
  };

  const selected = signedIn && access !== "none" ? access : choice;
  const accessChoice = (
    <fieldset className="plugin-access" disabled={busy}>
      <legend>{t("What may Lukas do?")}</legend>
      {([
        ["look", "Look things up only", "Finds and reads without asking each time. Changes are not allowed."],
        ["act", "Look up and get things done", "Reads on its own and asks you before every change."],
      ] as const).map(([value, title, text]) => (
        <label key={value}>
          <input type="radio" name="plugin-access" value={value} checked={selected === value} onChange={() => change(value)} />
          <span><strong>{t(title)}</strong><small>{t(text)}</small></span>
        </label>
      ))}
    </fieldset>
  );
  const googleSetup = googleApp && status.vault && status.setup && needsSetup("gmail", status.setup) === "google" ? status.setup : undefined;

  return (
    <dialog ref={dialog} className="plugin-window" aria-labelledby="plugin-window-title" onClose={close}
      onClick={event => { if (event.target === dialog.current) dialog.current?.close(); }}>
      <div className="plugin-window-inner">
        <header>
          <PluginIcon id={info.id} name={name} />
          <div>
            <h2 id="plugin-window-title">{name}</h2>
            <p>{words.text}</p>
          </div>
          <button type="button" className="plugin-close" aria-label={t("Close")} onClick={() => dialog.current?.close()}><X size={19} /></button>
        </header>

        {error && <p role="alert" className="plugin-alert">{error}</p>}
        {state !== "open" && (
          <p className="plugin-status" data-state={state} role="status">
            {state === "connected" && <Check size={16} aria-hidden="true" />}
            {t(state === "attention" ? "Needs your attention"
              : info.kind === "built-in" ? "Ready to use"
                : signedIn && !service?.enabled ? "Connected, currently paused" : "Connected")}
          </p>
        )}

        <section>
          <h3>{t("Try it")}</h3>
          <div className="plugin-prompts">
            {words.prompts.map(prompt => (
              <button key={prompt} type="button" onClick={() => start(prompt)}>
                <Suggestion text={prompt} /><ArrowUpRight size={17} aria-hidden="true" />
              </button>
            ))}
          </div>
          <small>{t(state === "connected" || info.kind === "panel"
            ? "Opens a new chat with this text. You send it yourself."
            : "Opens a new chat with this text. Lukas can only do it once the connection is ready.")}</small>
        </section>

        <section>
          <h3>{t("What Lukas can do with it")}</h3>
          <ul className="plugin-can">{words.can.map(item => <li key={item}><Check size={16} aria-hidden="true" />{item}</li>)}</ul>
          {words.note && <p className="plugin-note">{words.note}</p>}
          {info.id === "higgsfield" && <Link href="/studio" className="plugin-link">{t("Open Studio")}<ArrowUpRight size={16} aria-hidden="true" /></Link>}
          {info.id === "phone" && <Link href="/telefon" className="plugin-link">{t("Open phone")}<ArrowUpRight size={16} aria-hidden="true" /></Link>}
        </section>

        {info.kind === "connect" && !googleSetup && (
          <section>
            {accessChoice}
            {signedIn && access === "own" && <p className="plugin-note">{t("You set the permissions yourself. One of the choices above replaces them.")}</p>}
            {signedIn && service && (
              <>
                <label className="plugin-switch">
                  <span>{t("Use in chats")}</span>
                  <Switch checked={service.enabled} disabled={busy} aria-label={t("Use in chats")}
                    onCheckedChange={enabled => void attempt(async () => { await lukasApi(`/mcp/${service.id}`, "PATCH", { enabled }); await reload(); })} />
                </label>
                <div className="plugin-manage">
                  <Link href="/mcp">{t("Pick single functions")}</Link>
                  <button type="button" disabled={busy} onClick={disconnect}>{t("Disconnect")}</button>
                </div>
              </>
            )}
            {google.includes(info.id) && (
              <details className="plugin-more">
                <summary>{t("Google reports a wrong address?")}</summary>
                <p>{t("Add this address to the authorized redirect URIs of your Google app. Enable the APIs for Gmail, Calendar and Drive there too.")}</p>
                <code>{callback}</code>
                <button type="button" onClick={async () => {
                  try { await navigator.clipboard.writeText(callback); setCopied(true); } catch { setError(t("Select and copy the address above.")); }
                }}><Copy size={15} aria-hidden="true" />{t(copied ? "Copied" : "Copy redirect URI")}</button>
              </details>
            )}
          </section>
        )}

        {googleSetup && (
          <section ref={setup}>
            <p className="plugin-note">{t("Google requires an app of your own before Lukas may ask for access. You set it up once, then Gmail, Calendar and Drive work the same way.")}</p>
            <ProviderSetup id="gmail" setup={googleSetup} save={saveGoogleApp} second={callback} />
            {!correctSite(googleSetup) && <p role="alert" className="plugin-alert">{t("Open the dashboard at its configured HTTPS address. Check LUKAS_PUBLIC_URL if it differs.")}</p>}
          </section>
        )}
        {googleApp && !status.vault && <p role="alert" className="plugin-alert">{t("The operator must enable the encrypted vault first.")} <code>LUKAS_TRESOR_SCHLUESSEL</code></p>}
        {googleApp && status.vault && !googleSetup && <p role="alert" className="plugin-alert">{t("Lukas cannot open the stored Google app. Check the Google settings on the server.")}</p>}

        {info.kind === "built-in" && !ready && (
          <section>
            <p className="plugin-note">{t("This ability is part of Lukas. It needs a value that you store on your server once. Lukas walks you through it.")}</p>
          </section>
        )}

        {controls && (info.kind === "panel"
          ? <section><PluginControls id={info.id as ControlledPlugin} title={name} status={status} reload={reload} /></section>
          : <details className="plugin-more"><summary>{t(info.id === "higgsfield" ? "Studio access and API key" : "Earlier Google preview")}</summary>
            <PluginControls id={info.id as ControlledPlugin} title={name} status={status} reload={reload} /></details>)}
      </div>

      {info.kind === "connect" && !signedIn && !googleSetup && (
        <footer>
          <button type="button" className="primary" disabled={busy} onClick={connect}>
            {busy && <Loader2 size={17} className="animate-spin" aria-hidden="true" />}
            {t(busy ? "Connecting …" : service ? "Continue sign-in" : "Connect {name}", { name })}
          </button>
          <small>{t("You sign in at the provider. Lukas never sees your password.")}</small>
        </footer>
      )}
      {info.kind === "connect" && signedIn && access === "none" && (
        <footer>
          <button type="button" className="primary" disabled={busy} onClick={() => change(choice)}>{t("Allow access")}</button>
          <small>{t("The sign-in worked. Lukas may not do anything yet.")}</small>
        </footer>
      )}
      {info.kind === "built-in" && !ready && (
        <footer><button type="button" className="primary" onClick={() => start(t(setupPrompts[info.id]!))}>{t("Set up with Lukas")}</button></footer>
      )}
    </dialog>
  );
}
