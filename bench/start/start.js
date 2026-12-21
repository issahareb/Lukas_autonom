// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/* global catalog */
"use strict";

const byId = (id) => document.getElementById(id);
const input = byId("link");
const copy = byId("copy");
const cards = document.querySelectorAll("[data-id]");
const example =
  "https://github.com/openai/grade-school-math/blob/3101c7d5072418e28b9008a6636bde82a006892c/grade_school_math/data/test.jsonl";
const project = "https://github.com/openai/grade-school-math";
const ifeval =
  "https://huggingface.co/datasets/google/IFEval/blob/966cd89545d6b6acfd7638bc708b98261ca58e84/ifeval_input_data.jsonl";
let picking = false;
let windows = false;
let generation = 0;

// Fit complete pinned links on narrow screens without inline styles.
function sizeLink() {
  input.rows = 2;
  while (input.rows < 18 && input.scrollHeight > input.clientHeight + 1)
    input.rows++;
}
window.addEventListener("resize", sizeLink);

function update() {
  generation++;
  sizeLink();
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
  const dataset = link.startsWith("https://huggingface.co/datasets/");
  const hostName = dataset ? "Hugging Face" : "GitHub";
  const prefix = dataset
    ? "https://huggingface.co/datasets/"
    : "https://github.com/";
  const path =
    valid && link.startsWith(prefix) && !link.includes("..")
      ? link.slice(prefix.length)
      : "";
  const repository =
    /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}\/?$/.test(
      path,
    ) && !/\.git\/?$/i.test(path);
  const projectMode = repository && !match;
  byId("options").hidden = !projectMode;
  byId("project").setAttribute(
    "aria-pressed",
    String(link === project && picking),
  );
  byId("layout").setAttribute("aria-pressed", String(projectMode && !picking));
  byId("pick").setAttribute("aria-pressed", String(projectMode && picking));
  const fileMatch =
    /^([A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99})\/blob\/(main|master|[a-f0-9]{40})\/((?:[A-Za-z0-9][A-Za-z0-9._-]*\/){0,12}[A-Za-z0-9][A-Za-z0-9._-]*\.jsonl?)$/.exec(
      path,
    );
  const file =
    fileMatch &&
    !/\.git$/i.test(fileMatch[1]) &&
    (!dataset || fileMatch[2] !== "master") &&
    (prefix + fileMatch[1] + "/blob/" + "0".repeat(40) + "/" + fileMatch[3])
      .length <= 250;
  byId("ifeval").setAttribute("aria-pressed", String(link === ifeval));
  byId("example").setAttribute("aria-pressed", String(link === example));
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
  } else if (file) {
    byId("title").textContent = "Prepare a question file";
    byId("summary").textContent =
      "Extract IDs and question text from a public " +
      hostName +
      " file. The starter pins the revision and checks every row.";
    byId("later").textContent =
      "Unreviewed text. Check the prompts before using them. No tools or scoring are included.";
    args = "--questions " + link;
    byId("next").textContent =
      "Up to 8 MiB and 10,000 rows. " +
      (dataset ? "No gated datasets, LFS, Xet or Parquet. " : "") +
      "Save the receipt hash to recheck offline.";
  } else if (projectMode && picking) {
    byId("title").textContent = "Choose a file on your computer";
    byId("summary").textContent =
      "The starter pins the latest public commit. It lists likely JSON and JSONL files on your computer.";
    byId("later").textContent =
      "Check the split and license. Type one number to download that file, or press Enter to cancel.";
    args = "--pick-questions " + link;
    byId("next").textContent =
      "No code runs from this project. A file name cannot confirm its format or scoring rules.";
  } else if (projectMode) {
    byId("title").textContent = "Inspect the layout";
    byId("summary").textContent =
      "Read only public metadata from " +
      hostName +
      ". Choose Find question files to select a JSON or JSONL file.";
    byId("later").textContent =
      "Check permissions, scoring rules and isolation before connecting an agent.";
    args = "--inspect " + link;
    byId("next").textContent = "Inspection saves no source and runs no tasks.";
  } else {
    byId("title").textContent = link ? "Check this link" : "Choose a project";
    byId("summary").textContent =
      "Use a public GitHub project or Hugging Face dataset, or a JSON or JSONL file from one of them. No credentials or URL parameters.";
    byId("later").textContent = "";
    byId("next").textContent = "";
  }
  input.setAttribute("aria-invalid", String(Boolean(link && !args)));
  copy.disabled = !args;
  byId("feedback").textContent = "";
  const command = byId("command");
  command.textContent = args
    ? (windows ? "py -3" : "python3") + " -I -S -B prepare.py "
    : "A valid link is required.";
  if (args.startsWith("--")) {
    const [option, url] = args.split(" ");
    const flag = document.createElement("span");
    flag.className = "option";
    flag.textContent = option;
    command.append(flag, " ", url);
  } else if (args) command.append(args);
}

function choose(id, share = false) {
  picking = id === "project";
  input.value = picking
    ? project
    : id === "ifeval"
      ? ifeval
      : id === "questions"
        ? example
        : catalog.find((row) => row.id === id).links[0];
  if (share) history.replaceState(null, "", "#" + id);
  update();
}
// Only fixed example IDs can be shared. Pasted links never enter browser history.
function selectedExample() {
  const id = location.hash.slice(1);
  return id === "project" ||
    id === "questions" ||
    id === "ifeval" ||
    catalog.some((row) => row.id === id)
    ? id
    : null;
}
window.addEventListener("hashchange", () => {
  const id = selectedExample();
  if (id) choose(id);
});
cards.forEach((card) =>
  card.addEventListener("click", () => choose(card.dataset.id, true)),
);
function edited() {
  picking = false;
  if (selectedExample()) history.replaceState(null, "", location.pathname);
  update();
}
byId("ifeval").addEventListener("click", () => choose("ifeval", true));
byId("example").addEventListener("click", () => choose("questions", true));
byId("project").addEventListener("click", () => choose("project", true));
byId("layout").addEventListener("click", edited);
byId("pick").addEventListener("click", () => {
  picking = true;
  update();
});
input.addEventListener("input", edited);
byId("clear").addEventListener("click", () => {
  input.value = "";
  edited();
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
byId("app").hidden = false;
choose(selectedExample() ?? "tau2");
