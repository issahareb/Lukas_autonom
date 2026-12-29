// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useState } from "react";
import { EyeOff, QrCode, Smartphone } from "lucide-react";
import { encode } from "uqr";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n";

/** The link the iPhone app reads: lukas://connect?server=…&code=… (apps/ios/LukasKit, Pairing). */
export function pairingLink(server: string, code: string) {
  return `lukas://connect?server=${encodeURIComponent(server)}&code=${encodeURIComponent(code)}`;
}

/** Address of this Lukas, without the page. The app only takes an address without https in the home network. */
const serverAddress = () => location.origin + import.meta.env.BASE_URL.replace(/\/$/, "");

/** Whoever sees the picture can sign in. So it appears after a click and goes away by itself. */
const VISIBLE_MS = 60_000;

export function IPhoneApp() {
  const t = useT();
  const [visible, setVisible] = useState(false);
  const code = localStorage.getItem("lukas_token");
  useEffect(() => {
    if (!visible) return;
    const hide = () => { if (document.hidden) setVisible(false); };
    const timer = setTimeout(() => setVisible(false), VISIBLE_MS);
    document.addEventListener("visibilitychange", hide);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", hide); };
  }, [visible]);

  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0 flex-[1_1_260px]">
        <p className="flex items-center gap-2 font-semibold"><Smartphone size={16} aria-hidden="true" /> {t("iPhone app")}</p>
        <p className="text-sm text-muted-foreground">{t("Chat, approvals and the emergency stop on your phone. In the app choose “Connect my Lukas” and scan the code.")}</p>
        {visible && <p className="mt-2 text-sm text-muted-foreground">{t("The code contains your access code. Show it to nobody. It disappears after a minute.")}</p>}
        {code
          ? <Button variant="outline" className="mt-4" aria-expanded={visible} onClick={() => setVisible((v) => !v)}>
              {visible ? <><EyeOff size={16} /> {t("Hide code")}</> : <><QrCode size={16} /> {t("Show the code")}</>}
            </Button>
          : <p className="mt-2 text-sm text-muted-foreground">{t("This dashboard runs without an access code. Set LUKAS_API_TOKEN to connect the app.")}</p>}
      </div>
      {visible && code && <Code text={pairingLink(serverAddress(), code)} label={t("Code for the iPhone app")} />}
    </div>
  );
}

function Code({ text, label }: { text: string; label: string }) {
  const { size, path } = useMemo(() => {
    const { data, size } = encode(text, { ecc: "M", border: 4 });
    return { size, path: data.flatMap((row, y) => row.map((dark, x) => dark ? `M${x} ${y}h1v1h-1z` : "")).join("") };
  }, [text]);
  // Always dark on white, also in the dark theme: cameras need it.
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" className="w-[220px] max-w-full rounded-2xl border bg-white">
      <path d={path} fill="#111" />
    </svg>
  );
}
