// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState, type FormEvent } from "react";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import { Link } from "wouter";
import { ProviderSetup, ManageSetup, correctSite, needsSetup } from "@/components/provider-setup";
import { useLanguage } from "@/lib/i18n";
import { operations, pluginApi, type Campaign, type Data, type Operation, type Review, type Status } from "@/lib/plugin-status";

export type ControlledPlugin = "gmail" | "drive" | "google-ads" | "meta-ads" | "higgsfield";
const permissions: Record<ControlledPlugin, string> = {
  higgsfield: "Studio sends the prompt, selected model and optional references when you start a render. Generation may cost credits.",
  gmail: "Read message metadata. Shows sender and subject for up to six messages. No bodies, attachments or sending.",
  drive: "Read file metadata. Lists up to twelve names and modification dates. No file contents or write access.",
  "google-ads": "Google grants the broad Ads scope. Lukas limits changes to the enabled controls and the selected customer account.",
  "meta-ads": "Use a token with ads_read for reporting. Only grant ads_management if you intend to change campaigns.",
};

/** Services with their own access on this installation: advertising, the Studio key and older previews. */
export function PluginControls({
  id,
  title,
  status,
  reload,
}: {
  id: ControlledPlugin;
  title: string;
  status: Status;
  reload: () => Promise<void>;
}) {
  const { t, locale } = useLanguage();
  const [busy, working] = useState(false);
  const [data, setData] = useState<Data>();
  const [error, setError] = useState(false);
  const [message, setMessage] = useState("");
  const [review, setReview] = useState<Review>();
  const [selected, select] = useState<Campaign>();
  const [amount, price] = useState("");
  const connection = status.plugins.find((p) => p.id === id)!;
  const ads = id === "google-ads" || id === "meta-ads";
  const studio = id === "higgsfield";
  const google = id !== "meta-ads" && !studio;
  const https =
    location.protocol === "https:" ||
    ["localhost", "127.0.0.1"].includes(location.hostname);
  const setup = status.setup;
  const siteMismatch =
    !!setup && !studio && (google || !connection.ready) && !correctSite(setup);
  async function saveSetup(target: string, body: Record<string, unknown>) {
    if (busy) throw Error("Busy");
    working(true);
    setError(false);
    setMessage("");
    try {
      await pluginApi("/setup/" + target, body);
      await reload();
      setMessage(
        t(
          body.remove
            ? "App settings removed."
            : "Saved. Choose a service to authorize access.",
        ),
      );
    } finally {
      working(false);
    }
  }
  const money = (cents: number | null, currency: string) =>
    cents === null
      ? "—"
      : (cents / 100).toLocaleString(locale, { style: "currency", currency });
  const state = (value: Campaign["status"]) =>
    t(
      value === "active"
        ? "Running"
        : value === "paused"
          ? "Paused"
          : "Other status",
    );
  const slot = status.cap;
  const currentRule = connection.rule;
  async function run(action: string, body: unknown = {}) {
    if (busy) return;
    working(true);
    setError(false);
    setMessage("");
    try {
      const result = await pluginApi("/" + id + "/" + action, body);
      if (action === "connect" && google) {
        const url = new URL(result.url);
        if (
          url.origin !== "https://accounts.google.com" ||
          url.pathname !== "/o/oauth2/v2/auth"
        )
          throw Error();
        location.assign(url.href);
        return;
      }
      if (action === "review") {
        setReview(result);
        return;
      }
      setReview(undefined);
      select(undefined);
      price("");
      setData(action === "read" ? result : undefined);
      if (action === "connect")
        setMessage(t("Access saved. No provider request has been made."));
      if (action === "confirm")
        setMessage(
          t(
            result.outcome === "verified"
              ? "Change verified with the provider."
              : result.outcome === "armed"
                ? "Automatic pause enabled."
                : "Outcome unknown. Check the provider before doing anything else.",
          ),
        );
      await reload();
    } catch {
      setError(true);
      setReview(undefined);
      setData(undefined);
      select(undefined);
      await reload();
    } finally {
      working(false);
    }
  }
  const [refresh, autoRefresh] = useState(false);
  useEffect(() => {
    if (!ads || !refresh || !data || busy || selected || review) return;
    const timer = setInterval(() => {
      if (!document.hidden) void run("read");
    }, 60000);
    return () => clearInterval(timer);
  }, [ads, refresh, data, busy, selected, review]);
  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    form.reset();
    void run("connect", values);
  }
  function prepare(operation: Operation) {
    if (!selected || !data) return;
    const cents =
      operation === "budget" || operation === "watch"
        ? Math.round(Number(amount.replace(",", ".")) * 100)
        : null;
    void run("review", {
      revision: data.revision,
      plan: { id: selected.id, operation, cents },
    });
  }
  const value = Number(amount.replace(",", "."));
  const valid =
    /^\d{1,7}([.,]\d{1,2})?$/.test(amount) &&
    value > 0 &&
    slot &&
    Math.round(value * 100) <= slot.cents;
  return (
    <div className="plugin-controls">
      <p>{t(permissions[id])}</p>
      {error && (
        <p role="alert">
          {t(
            "Could not verify this request. Check the connection, permissions and current provider status before trying again.",
          )}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {busy && <p role="status">{t("Checking …")}</p>}
      <fieldset disabled={busy}>
        {studio && (
          <div className="plugin-box">
            <h3>{t("Studio connections")}</h3>
            <p>
              {t("API key")} ·{" "}
              {t(
                connection.connected
                  ? "Stored in vault"
                  : status.studioEnv
                    ? "Configured on server"
                    : "Not configured",
              )}
            </p>
            <p>
              MCP ·{" "}
              {status.studioTools.length
                ? status.studioTools.join(", ")
                : t("No approved generation tools")}
            </p>
            <p>
              {t(
                "Studio prefers approved Higgsfield MCP tools. The API key is used when no matching tool is available.",
              )}
            </p>
            <Link href="/studio">
              {t("Open Studio")} <ArrowUpRight size={16} />
            </Link>
          </div>
        )}
        {!connection.connected &&
          (studio && status.studioEnv ? (
            <p>{t("Manage this key in your server settings.")}</p>
          ) : !status.vault || !https || siteMismatch ? (
            <div className="plugin-box">
              {!https && <p>{t("Open this dashboard over HTTPS.")}</p>}
              {!status.vault && (
                <p>
                  {t("The operator must enable the encrypted vault first.")}{" "}
                  <code>LUKAS_TRESOR_SCHLUESSEL</code>
                </p>
              )}
              {siteMismatch && (
                <p>
                  {t(
                    "Open the dashboard at its configured HTTPS address. Check LUKAS_PUBLIC_URL if it differs.",
                  )}{" "}
                  <code>{setup?.callback}</code>
                </p>
              )}
            </div>
          ) : !connection.ready && setup ? (
            <ProviderSetup
              key={needsSetup(id, setup)}
              id={id}
              setup={setup}
              save={saveSetup}
            />
          ) : !connection.ready ? (
            <p>
              {t("Update the dashboard and server together to finish setup.")}
            </p>
          ) : (
            <form onSubmit={connect}>
              {ads && (
                <label>
                  {t("Ad account ID · digits only")}
                  <input
                    name="account"
                    required
                    inputMode="numeric"
                    pattern="[1-9][0-9]{0,23}"
                  />
                </label>
              )}
              {!google && (
                <label>
                  {t(studio ? "Higgsfield API key" : "Meta access token")}
                  <input
                    name="key"
                    type="password"
                    autoComplete="new-password"
                    required
                    maxLength={8192}
                  />
                </label>
              )}
              <button type="submit" className="primary">
                {t(google ? "Connect with Google" : "Save encrypted access")}
              </button>
            </form>
          ))}
        {connection.connected && (
          <>
            {!studio && (
              <button className="primary" onClick={() => run("read")}>
                <RefreshCw size={17} />
                {t(ads ? "Load campaigns" : "Show recent items")}
              </button>
            )}
            {connection.lastRead && (
              <small>
                {t("Last successful read")} ·{" "}
                {new Date(connection.lastRead).toLocaleString(locale)}
              </small>
            )}
            {data?.items?.map((item) => (
              <a
                key={item.href}
                href={item.href}
                target="_blank"
                rel="noopener noreferrer"
              >
                <div>
                  <b>{item.title}</b>
                  <small>{item.subtitle}</small>
                </div>
                <ArrowUpRight size={16} />
              </a>
            ))}
            {data?.items?.length === 0 && <p>{t("No recent items")}</p>}
            {ads && (
              <>
                <div className="plugin-box">
                  <h3>
                    {t(
                      status.writes
                        ? "Changes require confirmation"
                        : "Read-only reporting",
                    )}
                  </h3>
                  {slot && status.writes && (
                    <p>
                      {t("Maximum daily budget setting")} ·{" "}
                      {money(slot.cents, slot.currency)}
                    </p>
                  )}
                  {currentRule && (
                    <>
                      <strong>
                        {currentRule.name} ·{" "}
                        {money(currentRule.cents, currentRule.currency)}
                      </strong>
                      <p>
                        {t(
                          "One-time automatic pause. Reporting lag can cause overspend. This is not a spending guarantee.",
                        )}
                      </p>
                      <small>
                        {currentRule.checked
                          ? new Date(currentRule.checked).toLocaleString(locale)
                          : t("No check recorded yet")}
                      </small>
                      {(!status.watching ||
                        currentRule.failed ||
                        (currentRule.checked &&
                          Date.now() - Date.parse(currentRule.checked) >
                            600000)) && (
                        <p role="alert">
                          {t("Monitoring unavailable. Check your ad account.")}
                        </p>
                      )}
                      <button
                        onClick={() =>
                          run("unwatch", { revision: connection.revision })
                        }
                      >
                        {t("Remove automatic pause")}
                      </button>
                    </>
                  )}
                  {connection.pending && (
                    <>
                      <p role="alert">
                        {t(
                          "Outcome unknown. Check the provider before doing anything else.",
                        )}
                      </p>
                      <button
                        onClick={() =>
                          window.confirm(
                            t(
                              "Have you checked the actual outcome directly with the provider?",
                            ),
                          ) &&
                          run("acknowledge", {
                            event: connection.pending,
                            checked: true,
                          })
                        }
                      >
                        {t("Acknowledge after checking · wait two minutes")}
                      </button>
                    </>
                  )}
                </div>
                {data?.campaigns && (
                  <>
                    <label className="plugin-refresh">
                      <input
                        type="checkbox"
                        checked={refresh}
                        onChange={(e) => autoRefresh(e.target.checked)}
                      />
                      {t("Refresh every minute while viewing this list")}
                    </label>
                    <h3>
                      {t("Today · up to 25 campaigns")} · {data.account}
                    </h3>
                    {data.campaigns.length === 0 && (
                      <p>{t("No campaign data returned")}</p>
                    )}
                    {data.campaigns.map((c) => (
                      <section className="plugin-box" key={c.id}>
                        <b>{c.name}</b>
                        <small>
                          {state(c.status)} · {c.id}
                        </small>
                        <p>
                          {money(c.spend, c.currency)} ·{" "}
                          {t("{count} clicks", { count: c.clicks })}
                        </p>
                        <p>
                          {t("Daily budget")} · {money(c.budget, c.currency)}
                        </p>
                        {c.status === "active" &&
                          c.spend !== null &&
                          c.spend > 0 &&
                          c.clicks === 0 && (
                            <p>
                              {t(
                                "Spend with no reported clicks. Check tracking and the campaign objective.",
                              )}
                            </p>
                          )}
                        {status.writes &&
                          c.status !== "other" &&
                          !connection.pending &&
                          !currentRule &&
                          !review && (
                            <button
                              onClick={() => {
                                select(c);
                                price("");
                              }}
                            >
                              {t("Review options")}
                            </button>
                          )}
                        {selected?.id === c.id && !review && (
                          <>
                            <button onClick={() => select(undefined)}>
                              {t("Cancel")}
                            </button>
                            {c.status === "active" && (
                              <button onClick={() => prepare("pause")}>
                                {t("Pause campaign")}
                              </button>
                            )}
                            {slot && c.currency === slot.currency && (
                              <>
                                {c.status === "paused" &&
                                  c.budget &&
                                  c.budget <= slot.cents && (
                                    <button onClick={() => prepare("resume")}>
                                      {t("Resume campaign")}
                                    </button>
                                  )}
                                <label>
                                  {t("Amount")} · {c.currency}
                                  <input
                                    inputMode="decimal"
                                    value={amount}
                                    onChange={(e) => price(e.target.value)}
                                  />
                                </label>
                                {c.budget !== null && (
                                  <button
                                    disabled={!valid}
                                    onClick={() => prepare("budget")}
                                  >
                                    {t("Set daily budget")}
                                  </button>
                                )}
                                {status.watching && c.status === "active" && (
                                  <button
                                    disabled={!valid}
                                    onClick={() => prepare("watch")}
                                  >
                                    {t("Set automatic pause")}
                                  </button>
                                )}
                              </>
                            )}
                          </>
                        )}
                        {review?.id === c.id && (
                          <div className="plugin-confirm">
                            <h3>{t(operations[review.operation])}</h3>
                            <p>
                              {title} · {review.account} · {review.name} (
                              {review.id})
                            </p>
                            <p>
                              {state(review.previous)} · {t("Daily budget")}{" "}
                              {money(review.budget, review.currency)}
                            </p>
                            {review.cents !== null && (
                              <strong>
                                {t(
                                  review.operation === "watch"
                                    ? "Pause when today’s spend reaches"
                                    : "New daily budget",
                                )}{" "}
                                {money(review.cents, review.currency)}
                              </strong>
                            )}
                            <p>
                              {t(
                                review.operation === "watch"
                                  ? "One-time automatic pause. Reporting lag can cause overspend. This is not a spending guarantee."
                                  : "This changes a live ad account and may incur costs.",
                              )}
                            </p>
                            <button
                              className="primary"
                              onClick={() =>
                                run("confirm", { nonce: review.nonce })
                              }
                            >
                              {t("Confirm this change")}
                            </button>
                            <button onClick={() => setReview(undefined)}>
                              {t("Cancel")}
                            </button>
                          </div>
                        )}
                      </section>
                    ))}
                  </>
                )}
              </>
            )}
            <p>
              {t(
                "Disconnecting deletes this saved login locally. Revoke provider access separately.",
              )}
            </p>
            <button
              disabled={!!connection.pending}
              onClick={() =>
                window.confirm(
                  t("Disconnect this plugin and remove any automatic pause?"),
                ) && run("disconnect", { revision: connection.revision })
              }
            >
              {t("Disconnect plugin")}
            </button>
          </>
        )}
        {ads &&
          status.actions
            .filter((a) => a.provider === id)
            .map((a) => (
              <small key={a.id}>
                {new Date(a.created_at).toLocaleString(locale)} · {a.account} ·{" "}
                {a.detail.name} · {t(operations[a.operation])} ·{" "}
                {t(
                  a.outcome === "verified"
                    ? "Verified change"
                    : a.outcome === "acknowledged"
                      ? "Acknowledged manually"
                      : "Unknown outcome",
                )}
              </small>
            ))}
        {setup && !studio && status.vault && (
          <ManageSetup id={id} setup={setup} save={saveSetup} />
        )}
      </fieldset>
    </div>
  );
}
