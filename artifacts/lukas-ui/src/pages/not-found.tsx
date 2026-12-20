// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useT } from "@/lib/i18n";
import { Link } from "wouter";
import { Compass } from "lucide-react";

/*
 * What was written here was the template of the kit, unchanged: a WHITE box (`bg-gray-50`,
 * `text-gray-900`) in the middle of a dark app, with the English text "404 Page Not Found — Did you
 * forget to add the page to the router?". So a question for the developer, asked the user, in the
 * wrong language and in the wrong colors. Now, dark as the rest, German, and with a way back instead
 * of a dead end.
 */
export default function NotFound() {
  const t = useT();
  return (
    <div className="relative flex h-full items-center justify-center overflow-hidden px-6">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 bottom-0 h-[40vh] opacity-40"
        style={{
          background:
            "radial-gradient(120% 100% at 50% 130%, color-mix(in oklch, var(--primary) 45%, transparent) 0%, transparent 70%)",
        }}
      />
      <div className="relative flex flex-col items-center text-center">
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-muted/60">
          <Compass className="h-7 w-7 text-muted-foreground/50" />
        </span>
        <h1 className="mt-5 text-2xl font-semibold tracking-tight">{t("Nothing here")}</h1>
        <p className="mt-2 max-w-sm text-sm text-pretty text-muted-foreground">
          {t("This page does not exist at this address.")}
        </p>
        <Link
          href="/"
          className="mt-6 rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground transition-transform hover:scale-105"
        >
          {t("Back to overview")}
        </Link>
      </div>
    </div>
  );
}
