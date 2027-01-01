// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useRef, useState } from "react";
import { ArrowRight, Boxes, Globe, Search } from "lucide-react";
import { Link } from "wouter";
import { useLanguage } from "@/lib/i18n";
import { pluginApi, type Listing, type Status } from "@/lib/plugin-status";

/** The public MCP directory. Nothing is sent before the operator searches. */
export function PluginDirectory({
  status,
  search,
  reload,
}: {
  status: Status;
  search: string;
  reload: () => Promise<void>;
}) {
  const { t } = useLanguage();
  const [results, setResults] = useState<{
    query: string;
    entries: Listing[];
    next: string | null;
  }>();
  const [busy, working] = useState(false);
  const [error, setError] = useState(false);
  const [review, select] = useState<Listing>();
  const [saved, save] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  if (!status.registry)
    return <p>{t("External catalog unavailable in this network mode.")}</p>;
  async function discover(next = false) {
    if (busy) return;
    const query = next && results ? results.query : search.trim();
    working(true);
    setError(false);
    select(undefined);
    save("");
    try {
      const data = await pluginApi("/registry", {
        search: query,
        cursor: next ? results?.next : undefined,
      });
      setResults({ query, entries: data.entries, next: data.next });
      requestAnimationFrame(() => heading.current?.focus());
    } catch {
      setError(true);
    } finally {
      working(false);
    }
  }
  async function add(entry: Listing) {
    if (busy) return;
    working(true);
    setError(false);
    try {
      const { name, url, version } = entry;
      await pluginApi("register", { registry: { name, url, version } });
      select(undefined);
      save(url);
      await reload();
    } catch {
      setError(true);
      select(undefined);
    } finally {
      working(false);
    }
  }
  return (
    <section className="registry">
      <h3>
        <Boxes size={22} /> {t("Explore the MCP Registry")}
      </h3>
      <p>
        {t(
          "Search terms go to the public registry only when you tap below. Leave the field empty to browse.",
        )}
      </p>
      <button
        className="registry-go"
        disabled={busy}
        onClick={() => discover()}
      >
        <Search size={16} />
        {t(
          search.trim()
            ? "Search the registry"
            : "Browse all compatible plugins",
        )}
      </button>
      <details>
        <summary>{t("What is verified?")}</summary>
        <p>
          {t(
            "The registry checks publisher namespaces. Lukas requires a matching HTTPS domain and an active latest release. This does not certify safety or brand affiliation.",
          )}
        </p>
        <p>
          {t(
            "Remote MCP only. No package installs, custom headers, URL templates or sign-in on another origin. Some services may not connect.",
          )}
        </p>
      </details>
      {busy && <p role="status">{t("Checking …")}</p>}
      {error && (
        <p role="alert">
          {t(
            "Could not verify the listing. Refresh the search or check your connections.",
          )}
        </p>
      )}
      {results && (
        <>
          <h4 tabIndex={-1} ref={heading}>
            {t("Matching domains on this page")} · {results.entries.length}{" "}
            {results.query && " · " + results.query}
          </h4>
          <div className="plugin-grid">
            {results.entries.map((entry) => {
              const linked = status.servers.find((s) => s.url === entry.url);
              return (
                <article className="registry-item" key={entry.name + entry.url}>
                  <strong dir="auto">
                    {entry.title === entry.name.split("/")[1]
                      ? entry.title.replace(/[-_]+/g, " ")
                      : entry.title || entry.domain}
                  </strong>
                  <b dir="ltr">
                    <Globe size={15} aria-hidden="true" /> {entry.domain}
                  </b>
                  <p>{entry.description}</p>
                  {linked || saved === entry.url ? (
                    <Link href="/mcp">{t("Manage connection")} <ArrowRight className="inline-block align-middle" size={14} aria-hidden="true" /></Link>
                  ) : review === entry ? (
                    <>
                      <small dir="ltr">
                        {entry.name} · {entry.version}
                      </small>
                      <code dir="ltr">
                        {entry.type} · {entry.url}
                      </code>
                      <p>
                        {t(
                          "Save this address with zero tools enabled. Connect and grant individual tools separately.",
                        )}
                      </p>
                      <button disabled={busy} onClick={() => add(entry)}>
                        {t("Add to my plugins")}
                      </button>
                      <button disabled={busy} onClick={() => select(undefined)}>
                        {t("Cancel")}
                      </button>
                    </>
                  ) : (
                    <button disabled={busy} onClick={() => select(entry)}>
                      {t("Review connection")}
                    </button>
                  )}
                </article>
              );
            })}
          </div>
          {results.next && (
            <button
              className="registry-go"
              disabled={busy}
              onClick={() => discover(true)}
            >
              {t("Next registry page")} <ArrowRight className="inline-block align-middle" size={14} aria-hidden="true" />
            </button>
          )}
          <button
            disabled={busy}
            onClick={() => {
              setResults(undefined);
              select(undefined);
            }}
          >
            {t("Close results")}
          </button>
        </>
      )}
    </section>
  );
}
