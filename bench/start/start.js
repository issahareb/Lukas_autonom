// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/* global catalog */
"use strict";

const byId = (id) => document.getElementById(id);
const input = byId("link");
const copy = byId("copy");
const cards = document.querySelectorAll("[data-id]");
let windows = false;
let generation = 0;

function update() {
  generation++;
  const link = input.value;
  const normalized = link
    .replace(/#readme$/, "")
    .replace(/\/$/, "")
    .toLowerCase();
  const valid =
    link === link.trim() && /^https:\/\/[A-Za-z0-9._/#-]{1,250}$/.test(link);
  const match =
    valid &&
    catalog.find((row) =>
      row.links.some((u) => normalized === u.toLowerCase()),
    );
  const repository =
    valid &&
    /^https:\/\/github\.com\/[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}\/?$/.test(
      link,
    ) &&
    !link.includes("..");
  cards.forEach((card) =>
    card.setAttribute("aria-pressed", String(match?.id === card.dataset.id)),
  );
  byId("clear").disabled = !link;
  const version = byId("version");
  version.hidden = !match;
  version.removeAttribute("href");
  version.textContent = "";
  let args = "";
  if (match) {
    const title = document.querySelector(
      '[data-id="' + match.id + '"]',
    ).textContent;
    byId("title").textContent = title + " source";
    byId("summary").textContent = match.summary + ".";
    byId("later").textContent =
      "Still needed for scoring — " + match.later + ".";
    version.href = match.links[0] + "/tree/" + match.commit;
    version.textContent = "Pinned commit " + match.commit.slice(0, 12);
    args = match.links[0];
    byId("next").textContent =
      "Checks " +
      match.files +
      " files against a pinned digest. No model or test starts.";
  } else if (repository) {
    byId("title").textContent = "Inspect the layout";
    byId("summary").textContent =
      "This project has no reviewed profile. The command only reads the public GitHub file list.";
    byId("later").textContent =
      "Check permissions, scoring rules and isolation before connecting an agent.";
    args = "--inspect " + link;
    byId("next").textContent = "Inspection saves no source and runs no tasks.";
  } else {
    byId("title").textContent = link ? "Check this link" : "Choose a project";
    byId("summary").textContent =
      "Use a public repository homepage without credentials or URL parameters.";
    byId("later").textContent = "";
    byId("next").textContent = "";
  }
  input.setAttribute("aria-invalid", String(Boolean(link && !args)));
  copy.disabled = !args;
  byId("feedback").textContent = "";
  byId("command").textContent = args
    ? (windows ? "py -3" : "python3") + " -I -S -B prepare.py " + args
    : "A valid link is required.";
}

function choose(id) {
  input.value = catalog.find((row) => row.id === id).links[0];
  update();
}
cards.forEach((card) =>
  card.addEventListener("click", () => choose(card.dataset.id)),
);
input.addEventListener("input", update);
byId("clear").addEventListener("click", () => {
  input.value = "";
  update();
  input.focus();
});
for (const id of ["unix", "windows"]) {
  byId(id).addEventListener("click", () => {
    windows = id === "windows";
    byId("unix").setAttribute("aria-pressed", String(!windows));
    byId("windows").setAttribute("aria-pressed", String(windows));
    update();
  });
}
copy.addEventListener("click", async () => {
  const snapshot = generation;
  try {
    await navigator.clipboard.writeText(byId("command").textContent);
    if (generation === snapshot) byId("feedback").textContent = "Copied";
  } catch {
    if (generation === snapshot)
      byId("feedback").textContent = "Select the text to copy.";
  }
});
choose("tau2");
byId("app").hidden = false;
