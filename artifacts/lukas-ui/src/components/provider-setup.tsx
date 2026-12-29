// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useState, type FormEvent } from "react";
import { ArrowUpRight, Copy } from "lucide-react";
import { useLanguage } from "@/lib/i18n";

type Target = "google" | "google-ads" | "meta-ads";
export type Setup = Record<
  Target,
  {
    source: "missing" | "server" | "dashboard" | "partial" | "locked";
    revision: number;
  }
> & { callback: string | null };
type Props = {
  id: string;
  setup: Setup;
  save: (id: Target, body: Record<string, unknown>) => Promise<void>;
  /** The address Google returns to for Gmail, Calendar and Drive in chats. */
  second?: string;
};

function targets(id: string): Target[] {
  if (id === "meta-ads") return ["meta-ads"];
  if (id === "google-ads") return ["google", "google-ads"];
  return id === "gmail" || id === "drive" ? ["google"] : [];
}

export function needsSetup(id: string, setup: Setup) {
  return targets(id).find(
    (target) => !["dashboard", "server"].includes(setup[target].source),
  );
}

export function correctSite(setup: Setup) {
  return (
    setup.callback === location.origin + "/api/plugins/google/callback" &&
    location.protocol === "https:"
  );
}

// Read a Google Web client export in this tab. The only submitted fields are
// the two client values and the server's own callback, never a provider URL.
export function parseClient(text: string, callback: string, second?: string) {
  const web = JSON.parse(text)?.web;
  if (
    !web ||
    typeof web.client_id !== "string" ||
    typeof web.client_secret !== "string" ||
    !Array.isArray(web.redirect_uris) ||
    !web.redirect_uris.includes(callback) ||
    (second && !web.redirect_uris.includes(second)) ||
    !/^[0-9]+-[a-zA-Z0-9-]+\.apps\.googleusercontent\.com$/.test(
      web.client_id,
    ) ||
    !/^[!-~]{1,8192}$/.test(web.client_secret)
  )
    throw Error("Client");
  return { clientId: web.client_id, clientSecret: web.client_secret };
}

export function ProviderSetup({ id, setup, save, second }: Props) {
  const { t } = useLanguage();
  const target = needsSetup(id, setup);
  const [manual, setManual] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const uri = setup.callback;
  if (!target || !uri || !correctSite(setup)) return null;
  if (setup[target].source === "partial" || setup[target].source === "locked")
    return (
      <p role="alert">
        {t(
          setup[target].source === "partial"
            ? "The administrator has started configuring this service on the server. Complete or remove those settings there."
            : "The stored setup cannot be opened. Check the original vault key.",
        )}
      </p>
    );
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target || !uri) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const file = form.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement | null;
    const selected = file?.files?.[0];
    setError("");
    if (file && !selected) {
      setError(t("Select the downloaded Google web client JSON"));
      return;
    }
    try {
      let input: Record<string, unknown> = {};
      if (target === "google") {
        if (manual) {
          input = {
            clientId: String(values.get("clientId")).trim(),
            clientSecret: String(values.get("clientSecret")).trim(),
          };
        } else {
          if (!selected || selected.size > 32768) throw Error();
          input = parseClient(await selected.text(), uri, second);
        }
        input.redirectUri = uri;
      } else {
        input = Object.fromEntries(values);
        if (!input.manager) delete input.manager;
      }
      form.reset();
      await save(target, { ...input, revision: setup[target].revision });
    } catch {
      form.reset();
      setError(
        t(
          "Check the web client, its redirect URI and the settings. Reload if another session changed them.",
        ),
      );
    }
  }
  return (
    <form className="plugin-box plugin-setup" onSubmit={submit}>
      {target === "google" ? (
        <>
          <h3>{t("Set up Google once")}</h3>
          <p>
            {t(
              "One Google app covers Gmail, Calendar, Drive and Ads. Each connection needs separate consent.",
            )}
          </p>
          <ol>
            <li>
              {t(
                "In your Google project, enable the APIs you plan to use and configure the consent screen.",
              )}
            </li>
            <li>
              {t(
                second
                  ? "Create a Web application client and add both authorized redirect URIs exactly as shown."
                  : "Create a Web application client and add this exact authorized redirect URI.",
              )}
            </li>
          </ol>
          <code>{uri}</code>
          {second && <code>{second}</code>}
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(second ? uri + "\n" + second : uri);
                setCopied(true);
              } catch {
                setError(t("Select and copy the address above."));
              }
            }}
          >
            <Copy size={16} />
            {t(copied ? "Copied" : "Copy redirect URI")}
          </button>
          <a
            href="https://console.cloud.google.com/auth/clients"
            target="_blank"
            rel="noopener noreferrer"
          >
            {t("Open Google Auth Platform")}
            <ArrowUpRight size={17} />
          </a>
          {manual ? (
            <>
              <label>
                {t("Client ID")}
                <input
                  name="clientId"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  maxLength={8192}
                />
              </label>
              <label>
                {t("Client secret")}
                <input
                  type="password"
                  name="clientSecret"
                  required
                  autoComplete="new-password"
                  maxLength={8192}
                />
              </label>
            </>
          ) : (
            <label>
              {t("Select the downloaded Google web client JSON")}
              <input type="file" accept=".json,application/json" />
            </label>
          )}
          <button
            type="button"
            onClick={() => {
              setManual(!manual);
              setError("");
            }}
          >
            {t(manual ? "Use a JSON file" : "Enter client details manually")}
          </button>
          <small>
            {t(
              "Only use your own Google Cloud project. Lukas encrypts the client credentials on this installation. Never paste them in chat.",
            )}
          </small>
        </>
      ) : (
        <>
          <h3>
            {t(
              target === "google-ads" ? "Set up Google Ads" : "Set up Meta Ads",
            )}
          </h3>
          <p>
            {t(
              target === "google-ads"
                ? "Google Ads also requires a developer token from the API Center."
                : "Use the Marketing API version enabled for your Meta app.",
            )}
          </p>
          <label>
            {t("Supported API version")}
            <input
              name="version"
              placeholder={target === "google-ads" ? "vNN" : "vNN.0"}
              required
              maxLength={6}
              autoCapitalize="none"
            />
          </label>
          {target === "google-ads" && (
            <>
              <label>
                {t("Developer token")}
                <input
                  type="password"
                  name="developerToken"
                  required
                  autoComplete="new-password"
                  maxLength={8192}
                />
              </label>
              <label>
                {t("Manager account ID (optional)")}
                <input
                  name="manager"
                  inputMode="numeric"
                  pattern="[1-9][0-9]{0,23}"
                />
              </label>
            </>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button className="primary" type="submit">
        {t("Save setup securely")}
      </button>
    </form>
  );
}

export function ManageSetup({ id, setup, save }: Props) {
  const { t } = useLanguage();
  const [failed, setFailed] = useState(false);
  const items = targets(id).filter((key) => setup[key].source === "dashboard");
  if (!items.length || !correctSite(setup)) return null;
  return (
    <details className="plugin-setup">
      <summary>{t("Manage app registration")}</summary>
      <p>
        {t(
          "Disconnect all linked accounts and finish pending sign-ins before removing a registration.",
        )}
      </p>
      {items.map((key) => (
        <button
          type="button"
          key={key}
          onClick={async () => {
            if (
              !window.confirm(
                t("Remove this installation's saved app settings?"),
              )
            )
              return;
            setFailed(false);
            try {
              await save(key, { remove: true, revision: setup[key].revision });
            } catch {
              setFailed(true);
            }
          }}
        >
          {t(
            key === "google"
              ? "Remove Google app"
              : key === "google-ads"
                ? "Remove Google Ads settings"
                : "Remove Meta Ads settings",
          )}
        </button>
      ))}
      {failed && (
        <p role="alert">
          {t(
            "Could not remove the settings. Check the remaining connections and refresh.",
          )}
        </p>
      )}
    </details>
  );
}
