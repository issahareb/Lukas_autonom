// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from "react";
import { CodeXml } from "lucide-react";
import { Seite } from "@/components/seite";
import { useSprache } from "@/lib/i18n";
import { authHeaders, BASE } from "@/lib/lukas-api";
import { mountDevelopment } from "../../../../lib/development-view/view.mjs";
import "../../../../lib/development-view/view.css";

async function request(path: string, data?: Record<string, unknown>) {
  const response = await fetch(BASE + path, {
    method: data ? "POST" : "GET",
    cache: "no-store",
    headers: {
      ...authHeaders(),
      ...(data ? { "Content-Type": "application/json" } : {}),
    },
    body: data ? JSON.stringify(data) : undefined,
  });
  if (response.status === 401 || response.status === 403) throw Error("denied");
  const result = await response.json();
  if (!response.ok) throw Error(result.error);
  return result;
}

export default function Development() {
  const { t, locale } = useSprache();
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    return el.current ? mountDevelopment(el.current, { locale, request }) : undefined;
  }, [locale]);
  return (
    <Seite icon={CodeXml} titel={t("Entwicklung")} breit>
      <div ref={el} />
    </Seite>
  );
}
