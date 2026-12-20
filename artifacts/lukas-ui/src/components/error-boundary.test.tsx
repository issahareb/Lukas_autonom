// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The error limit. It's a promise: A broken page doesn't cost the whole application. A promise that
 * has never been tested is a statement — and this one is particularly easily wrong because it never
 * goes out in normal operation. You only notice on the black screen that it does not work, so the
 * test is exactly what has to happen in an emergency: 1. If a child throws a message, it will still
 * show the DRUMHERUM application (this is the point). Without that, the application would be
 * unusable after an error until reloading — almost as bad as what it helps against.
 */
import { render, screen } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Fehlergrenze as ErrorBoundary } from "./error-boundary";

function Fails({ wirft: throws }: { wirft: boolean }) {
  if (throws) throw new Error("unerwartete Antwort vom Server");
  return <p>Inhalt der Seite</p>;
}

/*
 * React writes to the console on its own, and componentDidCatch does, both of which are desired
 * here, and would only be the test output for the same reason — therefore shut down, but only here.
 */
beforeAll(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterAll(() => vi.restoreAllMocks());

describe("Fehlergrenze", () => {
  it("Stay out as long as nothing goes wrong", () => {
    render(
      <ErrorBoundary>
        <Fails wirft={false} />
      </ErrorBoundary>,
    );
    expect(screen.getByText("Inhalt der Seite")).toBeInTheDocument();
    expect(screen.queryByText(/gestolpert/)).toBeNull();
  });

  it("Take the error and leave what is around it.", () => {
    render(
      <div>
        <nav>Menü</nav>
        <ErrorBoundary>
          <Fails wirft={true} />
        </ErrorBoundary>
      </div>,
    );
    expect(screen.getByText(/gestolpert/)).toBeInTheDocument();
    // That is the whole purpose: without borders, the menu would also be gone.
    expect(screen.getByText("Menü")).toBeInTheDocument();
    // And the message is there instead of being swallowed silently.
    expect(screen.getByText("unerwartete Antwort vom Server")).toBeInTheDocument();
  });

  it("Releases again when changing sides", () => {
    const { rerender } = render(
      <ErrorBoundary schluessel="/telefon">
        <Fails wirft={true} />
      </ErrorBoundary>,
    );
    expect(screen.getByText(/gestolpert/)).toBeInTheDocument();

    rerender(
      <ErrorBoundary schluessel="/diary">
        <Fails wirft={false} />
      </ErrorBoundary>,
    );
    expect(screen.getByText("Inhalt der Seite")).toBeInTheDocument();
    expect(screen.queryByText(/gestolpert/)).toBeNull();
  });
});
