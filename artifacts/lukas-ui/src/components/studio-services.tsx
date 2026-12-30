// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "@/pages/plugins.css";
import "./studio-services.css";
import { useEffect, useState } from "react";
import { Check, ChevronRight } from "lucide-react";
import { Link } from "wouter";
import { PluginIcon } from "@/components/plugin-icon";
import { useT } from "@/lib/i18n";
import { mediaPlugins } from "@/lib/plugin-catalog";
import { accessOf, lukasApi, pluginApi, type Service, type Status } from "@/lib/plugin-status";

/** The services that make the pictures. Without one the Studio can only prepare, so it asks for one first. */
export function StudioServices() {
  const t = useT();
  const [connected, setConnected] = useState<string[]>();
  useEffect(() => {
    let gone = false;
    void Promise.all([pluginApi() as Promise<Status>, lukasApi<{ servers: Service[] }>("/mcp")]).then(([status, { servers }]) => {
      const ready = (id: string) => servers.some(s => s.app === id && s.status === "connected" && accessOf(s) !== "none") ||
        (id === "higgsfield" && (status.studioEnv || status.studioTools?.length > 0 || status.plugins.some(p => p.id === id && p.connected)));
      if (!gone) setConnected(mediaPlugins.filter(info => ready(info.id)).map(info => info.id));
    }).catch(() => {});
    return () => { gone = true; };
  }, []);
  const names = mediaPlugins.filter(info => connected?.includes(info.id));
  // Until it is known what is connected, nothing is claimed. The way to the services is always there.
  if (!connected || names.length > 0) return <Link href="/plugins?group=media" className="studio-dienste-zeile">
    {names.map(info => <PluginIcon key={info.id} id={info.id} name={info.name} />)}
    <span>{names.length ? names.map(info => info.name).join(", ") : t("Photo and video services")}</span>
    {names.length > 0 && <Check size={16} aria-label={t("Connected")} />}
    <ChevronRight size={17} aria-hidden="true" />
  </Link>;
  return <section className="studio-dienste" aria-labelledby="studio-dienste">
    <div aria-hidden="true">{mediaPlugins.map(info => <PluginIcon key={info.id} id={info.id} name={info.name} />)}</div>
    <h2 id="studio-dienste">{t("Connect a service for pictures and videos")}</h2>
    <p>{t("Higgsfield, Kling and others create what you describe here. You sign in there with your own account.")}</p>
    <Link href="/plugins?group=media">{t("Show matching plugins")}<ChevronRight size={17} aria-hidden="true" /></Link>
  </section>;
}
