// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { serverMock } from "@/test/mock-server";
import { OwnServers, type OwnServer } from "./own-servers";

const host: OwnServer = { id: "hoster-1", name: "gpu1", adresse: "http://10.0.0.5:11434/v1", quelle: "hoster", erreichbar: true, modelle: ["qwen3:8b"] };
const own: OwnServer = { id: "server-0a1b2c3d", name: "Keller", adresse: "https://ki.example.com/v1", quelle: "dashboard", erreichbar: false, modelle: [], hinweis: "Antwortet gerade nicht. Bis dahin übernehmen die anderen Modelle." };

it("lists servers, adds one with its key and removes it again", async () => {
  let list = [host];
  const calls = serverMock((r) => {
    if (r.methode === "PUT") { list = [host, own]; return { body: { server: list, modelle: 3 } }; }
    if (r.methode === "DELETE") { list = [host]; return { body: { server: list } }; }
    return { body: { server: list } };
  });
  render(<OwnServers />);
  expect(await screen.findByText("gpu1")).toBeInTheDocument();
  expect(screen.getByText("qwen3:8b")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "gpu1 entfernen" })).not.toBeInTheDocument();

  const add = screen.getByRole("button", { name: "Prüfen & hinzufügen" });
  expect(add).toBeDisabled();
  await userEvent.type(screen.getByLabelText("Adresse des Servers"), " https://ki.example.com ");
  await userEvent.type(screen.getByLabelText("Name des Servers"), "Keller");
  await userEvent.type(screen.getByLabelText("Schlüssel des Servers"), "geheim-1234");
  await userEvent.click(add);
  expect(await screen.findByText("Server hinzugefügt. 3 Modelle gefunden.")).toBeInTheDocument();
  expect(calls.find((c) => c.methode === "PUT")).toEqual({ methode: "PUT", pfad: "/lukas/ki/zugaenge/server", body: { basisUrl: "https://ki.example.com", bezeichnung: "Keller", schluessel: "geheim-1234" } });
  expect(screen.getByLabelText("Schlüssel des Servers")).toHaveValue("");
  expect(screen.getByText("nicht erreichbar")).toBeInTheDocument();
  expect(screen.getByText(/Bis dahin übernehmen die anderen Modelle/)).toBeInTheDocument();

  await userEvent.click(screen.getByRole("button", { name: "Keller entfernen" }));
  expect(calls.at(-1)).toMatchObject({ methode: "DELETE", pfad: "/lukas/ki/zugaenge/server-0a1b2c3d" });
  expect(screen.queryByText("Keller")).not.toBeInTheDocument();
});
it("keeps the input and explains when the check fails", async () => {
  serverMock((r) => r.methode === "PUT" ? { status: 400, body: { error: "Der Server antwortet nicht. Prüfe Adresse, Port und Netzwerk." } } : { body: { server: [] } });
  render(<OwnServers />);
  await userEvent.type(screen.getByLabelText("Adresse des Servers"), "http://10.0.0.9:11434");
  await userEvent.click(screen.getByRole("button", { name: "Prüfen & hinzufügen" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Der Server antwortet nicht.");
  expect(screen.getByLabelText("Adresse des Servers")).toHaveValue("http://10.0.0.9:11434");
});
