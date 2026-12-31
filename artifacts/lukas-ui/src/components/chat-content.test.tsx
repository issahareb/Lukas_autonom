// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ChatContent } from "./chat-content";

describe("Chat content from model output", () => {
  it("renders readable lists, code and a scrollable table", () => {
    render(<ChatContent text={'## Nächste Schritte\n\n- **Planen**\n- Umsetzen\n\n```js\nconst x = 1;\n```\n\n| Aufgabe | Stand |\n| --- | --- |\n| Design | Fertig |'} />);
    expect(screen.getByRole("heading", { name: "Nächste Schritte" })).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText("const x = 1;").tagName).toBe("CODE");
    expect(screen.getByLabelText("Tabelle horizontal scrollen").contains(screen.getByRole("table"))).toBe(true);
  });
  it("draws a chart with its numbers and a calculator that keeps its sliders", () => {
    const chart = '```chart\n{"type":"bar","title":"Umsatz","unit":"€","labels":["Jan","Feb"],"series":[{"name":"Umsatz","values":[1200,1500]}]}\n```';
    const calculator = '```calculator\n{"title":"Gewinn","inputs":[{"id":"k","name":"Kunden","min":0,"max":100,"value":10}],"results":[{"name":"Gewinn im Monat","unit":"€","formula":"k*20"}]}\n```';
    const { rerender, container } = render(<ChatContent text={chart + "\n\n" + calculator} />);
    expect(screen.getByRole("img", { name: "Umsatz" })).toBeTruthy();
    expect(container.querySelectorAll(".figure-bar")).toHaveLength(2);
    expect(screen.getByText("1.500 €")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Kunden"), { target: { value: "50" } });
    expect(container.querySelector(".figure-result strong")?.textContent).toBe("1.000\u00A0€");
    rerender(<ChatContent text={chart + "\n\n" + calculator + "\n\nFertig."} />);
    expect(container.querySelector(".figure-result strong")?.textContent).toBe("1.000\u00A0€");
    fireEvent.click(screen.getByRole("button", { name: "Zurücksetzen" }));
    expect(container.querySelector(".figure-result strong")?.textContent).toBe("200\u00A0€");
  });
  it("waits for a picture that is still being written, and shows a broken one as text", () => {
    const { rerender } = render(<ChatContent text={'So:\n\n```chart\n{"type":"bar","la'} />);
    expect(screen.getByRole("status").textContent).toBe("Lukas zeichnet …");
    rerender(<ChatContent text={'So:\n\n```chart\n{"type":"bar"}\n```'} />);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText('{"type":"bar"}').tagName).toBe("CODE");
  });
  it("does not execute raw HTML, unsafe links, or load model-supplied remote images", () => {
    const { container } = render(<ChatContent text={'<script>alert(1)</script>\n\n[Link](javascript:alert)\n\n![Extern](https://example.com/tracker.png)'} />);
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(screen.getByRole("link", { name: "Extern" }).getAttribute("rel")).toBe("noreferrer");
  });
});
