// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { t as translate } from "@/lib/i18n";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";

/*
 * The limit where a mistake stops. WHY THAT IS — and why not earlier. React grinds down the WHOLE
 * tree when it makes a mistake in rendering. A single line like `daten.messen.length` on an
 * unexpected answer does not break a tile, but the entire application: black screen, no navigation,
 * no clue. That's what happened on the front page before, and when you looked through all the pages,
 * you found the same pattern five times — in permits, propositions, MCP, phone, and diagnosis. Each
 * of these posts has been repaired individually, and that was right: checking the answer is the real
 * work, but six equal mistakes mean that the seventh comes, and that limit is the promise that it
 * will only cost its side. What it isn't: an excuse to leave answers unchecked. It makes the
 * mistake, it doesn't fix it — so the message is there, and it doesn' t go silent. WHY A CLASS.
 * componentDidCatch is only available in classes; it is the one place where React does not offer a
 * functional component.
 */

type Stand = { fehler: Error | null };

export class ErrorBoundary extends Component<
  { children: ReactNode; /** If this value changes, then the attempt is made again. */ schluessel?: string },
  Stand
> {
  state: Stand = { fehler: null };

  static getDerivedStateFromError(errorValue: Error): Stand {
    return { fehler: errorValue };
  }

  componentDidCatch(errorValue: Error, info: ErrorInfo) {
    // Into the console so that it can be found when it is checked, and a message that is only on the
    // screen is worthless when it is searched.
    console.error("Fehler in der Seite:", errorValue, info.componentStack);
  }

  componentDidUpdate(before: { schluessel?: string }) {
    /*
     * If you switch sides, the error message would stop, even if you're somewhere else — and the
     * application would be unusable until reloaded, which would be almost as bad as the black
     * screen.
     */
    if (this.state.fehler && before.schluessel !== this.props.schluessel) {
      this.setState({ fehler: null });
    }
  }

  render() {
    if (!this.state.fehler) return this.props.children;

    return (
      <div className="flex h-full items-center justify-center px-6">
        <div className="flex max-w-md flex-col items-center text-center">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-destructive/10">
            <AlertTriangle className="h-7 w-7 text-destructive" />
          </span>
          <h1 className="mt-5 text-xl font-semibold tracking-tight">{translate("This page ran into a problem")}</h1>
          <p className="mt-2 text-sm text-pretty text-muted-foreground">
            {translate("The rest of Lukas is still available from the menu. Check Diagnostics and the browser console for details.")}
          </p>
          {/*
            Die Meldung selbst, nicht versteckt. Sie ist technisch, aber sie
            ist das Einzige, womit man den Fehler melden oder suchen kann.
          */}
          <p className="mt-4 rounded-2xl bg-muted/60 px-4 py-2.5 font-mono text-xs break-words text-muted-foreground">
            {this.state.fehler.message}
          </p>
          <button
            type="button"
            onClick={() => this.setState({ fehler: null })}
            className="mt-5 rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground transition-transform hover:scale-105"
          >
            {translate("Try again")}
          </button>
        </div>
      </div>
    );
  }
}

// Preserve the existing module API for consumers.
export { ErrorBoundary as Fehlergrenze };
