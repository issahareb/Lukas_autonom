// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Both hosts use the same local-only review surface. Never insert generated markup.
export function mountDevelopment(root, { locale, request }) {
  const de = locale.startsWith("de");
  const t = (en, german) => (de ? german : en);
  const money = (n) =>
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 6,
    }).format(n / 1e6);
  const when = (v) =>
    new Date(v).toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const stateNames = {
    queued: t("Queued", "In der Warteschlange"),
    design: t("Writing the prototype", "Entwurf entsteht"),
    repair: t("Fixing the prototype", "Entwurf wird korrigiert"),
    retry: t("Checking the error", "Fehler wird geprüft"),
    creating: t("Starting a private workspace", "Privater Arbeitsbereich startet"),
    preparing: t("Preparing the browser", "Browser wird vorbereitet"),
    checking: t("Testing both screen sizes", "Beide Bildschirmgrößen werden geprüft"),
    running: t("In progress", "In Arbeit"),
    cleaning: t("Verifying removal", "Löschung wird geprüft"),
    blocked: t("Cleanup pending", "Löschung ausstehend"),
    failed: t("Stopped", "Angehalten"),
    review: t("Ready for review", "Zur Prüfung bereit"),
    accepted: t("Accepted", "Angenommen"),
    cancelled: t("Cancelled", "Abgebrochen"),
    expired: t("Expired", "Abgelaufen"),
  };
  const labels = {
    "request-too-large": t(
      "The request is too large. Shorten your text.",
      "Die Anfrage ist zu groß. Kürze deinen Text.",
    ),
    "invalid-request": t("Check the fields and try again.", "Prüfe deine Eingaben."),
    "sensitive-input": t("Remove credentials from the brief.", "Entferne Zugangsdaten aus dem Auftrag."),
    "budget-unavailable": t(
      "There is no approved budget for this run.",
      "Für diesen Lauf ist kein Budget freigegeben.",
    ),
    "quote-changed": t(
      "The model or reservation changed. Refresh before starting.",
      "Das Modell oder die Reserve hat sich geändert. Bitte aktualisieren.",
    ),
    "request-conflict": t(
      "This request already exists. Refresh your projects.",
      "Dieser Auftrag existiert bereits. Aktualisiere die Projekte.",
    ),
    busy: t(
      "The workspace is occupied. No new run has started.",
      "Der Arbeitsbereich ist belegt. Es wurde kein neuer Lauf gestartet.",
    ),
    denied: t(
      "Your access or the stop policy prevents this action.",
      "Die Berechtigung oder die Stoppeinstellung verhindert diese Aktion.",
    ),
    disabled: t("This workspace is disabled.", "Dieser Arbeitsbereich ist deaktiviert."),
    "stale-revision": t(
      "The revision is no longer current. Reload the project.",
      "Diese Version ist veraltet. Lade das Projekt neu.",
    ),
    "not-found": t(
      "The project expired or is no longer available.",
      "Das Projekt ist abgelaufen oder nicht mehr verfügbar.",
    ),
    "cleanup-pending": t(
      "Removal could not be confirmed. Further starts are blocked until reconciliation.",
      "Die Löschung ist unbestätigt. Weitere Starts bleiben bis zur Klärung gesperrt.",
    ),
    "checks-failed": t("No version passed all checks.", "Keine Fassung hat alle Prüfungen bestanden."),
    "runner-unavailable": t(
      "The isolated test browser could not complete its run.",
      "Der isolierte Browser konnte die Prüfung nicht abschließen.",
    ),
    "model-unavailable": t(
      "The model request or its spending reservation failed.",
      "Modellaufruf oder Budgetreservierung fehlgeschlagen.",
    ),
    "railway-scope": t(
      "Check the dedicated Railway project and token.",
      "Prüfe das separate Railway-Projekt und den Schlüssel.",
    ),
    "environment-in-use": t(
      "The dedicated Railway environment is occupied.",
      "Die zugewiesene Railway-Umgebung ist belegt.",
    ),
    "unsafe-sandbox": t(
      "The environment did not meet the isolation requirements.",
      "Die Umgebung erfüllte die Isolationsvorgaben nicht.",
    ),
    "invalid-output": t("Invalid source package", "Ungültiges Quellpaket"),
    "page-error": t("Browser error", "Browserfehler"),
    "external-access": t("External request", "Externer Zugriff"),
    "missing-text": t("Required text missing", "Erwarteter Text fehlt"),
    "empty-page": t("Blank page", "Leere Seite"),
    overflow: t("Layout wider than screen", "Layout breiter als der Bildschirm"),
    interaction: t("Interaction failed", "Bedienung fehlgeschlagen"),
    persistence: t(
      "Saved result missing in a new browser session",
      "Gespeichertes Ergebnis fehlt in einer neuen Sitzung",
    ),
    "configuration-changed": t(
      "The operator changed the workspace or budget.",
      "Die Umgebung oder das Budget wurde geändert.",
    ),
    "human-check": t("Your button check failed", "Dein Button-Test ist fehlgeschlagen"),
    interrupted: t(
      "The worker stopped. No attempt was repeated.",
      "Die Ausführung wurde unterbrochen. Kein Versuch wurde wiederholt.",
    ),
    timeout: t("Time limit reached.", "Zeitlimit erreicht."),
  };
  const message = (code) =>
    labels[code] ||
    t(
      "Could not complete the request. Refresh to check the status.",
      "Anfrage fehlgeschlagen. Aktualisiere den Status.",
    );
  const node = (parent, tag, content, cls) => {
    const n = document.createElement(tag);
    if (content !== undefined) n.textContent = content;
    if (cls) n.className = "dv-" + cls;
    parent.append(n);
    return n;
  };
  const button = (parent, text, click, cls = "button") => {
    const b = node(parent, "button", text, cls);
    b.type = "button";
    b.onclick = click;
    return b;
  };
  const group = (parent, cls) => node(parent, "div", undefined, cls);
  const notice = (parent, text) => node(parent, "p", text, "note");
  const field = (parent, label, placeholder, key, max, rows) => {
    const container = node(parent, "label", label, "label");
    const control = node(container, rows ? "textarea" : "input");
    if (rows) control.rows = rows;
    control.autocomplete = "off";
    control.maxLength = max;
    control.placeholder = placeholder;
    control.value = draft[key];
    control.required = key === "brief" || key === "feedback";
    control.oninput = () => {
      draft[key] = control.value;
      requestId = undefined;
    };
    return control;
  };
  const active = (job) => ["queued", "running", "cleaning"].includes(job.state);
  const title = (job) => stateNames[job.state === "running" ? job.phase : job.state] || stateNames[job.state];
  const empty = { brief: "", check: "", feedback: "", button: "", outcome: "", records: false };
  const draft = { ...empty };
  let closed = false,
    timer,
    version = 0,
    working = false,
    selected,
    requestId,
    overview;
  root.classList.add("lab-view");
  root.replaceChildren();
  const bar = group(root, "bar");
  const alert = group(root, "alert");
  alert.setAttribute("role", "alert");
  const content = group(root, "content");
  content.setAttribute("aria-live", "polite");
  const failure = (error) => {
    if (["denied", "disabled", "not-found", "stale-revision", "accept-first"].includes(error?.message)) {
      selected = requestId = overview = undefined;
      Object.assign(draft, empty);
      bar.replaceChildren();
      content.replaceChildren();
    }
    if (!bar.childElementCount) button(bar, t("Try again", "Erneut versuchen"), () => void refresh(null), "link");
    alert.textContent = message(error?.message);
    alert.scrollIntoView({ block: "nearest" });
  };
  const endpoint = "/api/development";
  // A background status update must not detach the field under a phone keyboard.
  const poll = () => {
    if (closed) return;
    if (!selected && content.querySelector("form :focus")) timer = setTimeout(poll, 4000);
    else void refresh();
  };
  const refresh = async (id = selected) => {
    const turn = ++version;
    clearTimeout(timer);
    try {
      const status = await request(endpoint);
      if (closed || turn !== version) return;
      const job = id && status.enabled && (await request(endpoint + "/" + id));
      if (closed || turn !== version) return;
      overview = status;
      if (!id && selected) {
        draft.feedback = "";
        requestId = undefined;
      }
      selected = job?.id;
      alert.textContent = "";
      bar.replaceChildren();
      content.replaceChildren();
      if (job) button(bar, t("← All projects", "← Alle Projekte"), () => void refresh(null), "link");
      else node(bar, "span", "Railway Express", "kicker");
      button(bar, t("Refresh", "Aktualisieren"), () => void refresh(), "link");
      if (job) showJob(job);
      else if (status.enabled) home();
      else {
        Object.assign(draft, empty);
        requestId = undefined;
        setup();
      }
      if (job ? active(job) || job.state === "blocked" : status.quote?.busy) {
        timer = setTimeout(poll, 4000);
      }
    } catch (error) {
      if (closed || turn !== version) return;
      failure(error);
    }
  };
  const act = async (path, data, done) => {
    if (working || closed) return;
    working = true;
    clearTimeout(timer);
    version++;
    root.setAttribute("aria-busy", "true");
    const controls = Array.from(root.querySelectorAll(":is(button,input,textarea):enabled"));
    for (const b of controls) b.disabled = true;
    try {
      const reply = await request(endpoint + path, data);
      if (!closed) await done(reply);
    } catch (error) {
      if (!closed) failure(error);
    } finally {
      if (!closed) {
        for (const b of controls) b.disabled = false;
        root.removeAttribute("aria-busy");
      }
      working = false;
    }
  };
  function setup() {
    const panel = group(content, "intro");
    node(panel, "h3", t("Private development is off", "Private Entwicklung ist ausgeschaltet"));
    notice(
      panel,
      t(
        "An operator can connect a separate Railway workspace to build and test web prototypes. No resources are being started.",
        "Für die Entwicklung und Prüfung von Webprototypen kann der Betreiber eine separate Railway-Umgebung einrichten. Es werden keine Ressourcen gestartet.",
      ),
    );
    const steps = node(panel, "details");
    node(steps, "summary", t("Setup requirements", "Voraussetzungen"));
    const list = node(steps, "ol");
    for (const item of [
      t(
        "Use an empty, dedicated Railway project and a project token for its environment.",
        "Leeres Railway-Projekt und Projektschlüssel für seine Umgebung einrichten.",
      ),
      t(
        "Choose a model and set both the model budget and the daily reservation limit.",
        "Modell wählen und Modellbudget sowie tägliche Reservierungsgrenze festlegen.",
      ),
      t(
        "Enable the feature on the server. Keep all credentials out of the brief.",
        "Die Funktion auf dem Server einschalten. Keine Zugangsdaten in den Auftrag schreiben.",
      ),
    ])
      node(list, "li", item);
  }
  function reservation(parent) {
    const { quote, attempts, minutes, model, retention } = overview;
    if (!quote || !quote.budget || quote.busy) {
      notice(parent, message(quote?.busy ? "busy" : "budget-unavailable"));
      return false;
    }
    const box = group(parent, "cost");
    node(box, "strong", t("Budget reservation ", "Budgetreserve ") + money(quote.reservation));
    notice(
      box,
      t(
        "Up to " + attempts + " model calls · " + minutes + " min · " + model,
        "Bis zu " + attempts + " Modellaufrufe · " + minutes + " Min. · " + model,
      ),
    );
    notice(
      box,
      t(
        "Railway bills actual usage separately. The reservation is an estimate. Results expire after " +
          retention +
          " h.",
        "Railway rechnet den Verbrauch separat ab. Die Reserve ist eine Schätzung. Ergebnisse verfallen nach " +
          retention +
          " Std.",
      ),
    );
    return true;
  }

  function submit(form, project) {
    const canStart = reservation(form);
    const start = button(
      form,
      project ? t("Start revision", "Überarbeitung starten") : t("Build and test", "Entwickeln und testen"),
      null,
      "primary",
    );
    start.type = "submit";
    start.disabled = !canStart;
    form.onsubmit = (event) => {
      event.preventDefault();
      if (!canStart || working || !overview?.quote) return;
      const interaction =
        draft.button || draft.outcome ? { button: draft.button, outcome: draft.outcome } : undefined;
      if (!project && interaction && (!draft.button.trim() || !draft.outcome.trim())) {
        alert.textContent = t(
          "Fill in both the button and its expected outcome.",
          "Fülle für den Button-Test beide Felder aus.",
        );
        alert.scrollIntoView({ block: "nearest" });
        return;
      }
      requestId ??= crypto.randomUUID();
      const approval = { requestId, model: overview.model, maxMicros: overview.quote.reservation };
      const path = project ? "/" + project.id + "/revise" : "";
      void act(
        path,
        project
          ? { ...approval, revision: project.result.revision, feedback: draft.feedback }
          : {
              ...approval,
              brief: draft.brief,
              check: draft.check,
              interaction,
              storage: draft.records ? "sqlite" : undefined,
            },
        async ({ id }) => {
          requestId = undefined;
          Object.assign(draft, empty);
          await refresh(id);
          root.scrollIntoView({ block: "start" });
        },
      );
    };
  }
  function home() {
    const layout = group(content, "layout");
    const form = node(layout, "form", undefined, "card");
    node(form, "h3", t("New web prototype", "Neuer Webprototyp"));
    notice(
      form,
      t(
        "L.U.K.A.S. builds, tests and fixes the prototype in a private workspace. You decide what to keep.",
        "L.U.K.A.S. entwickelt, testet und korrigiert im privaten Arbeitsbereich. Du entscheidest, was du übernimmst.",
      ),
    );
    field(
      form,
      t("What should it do?", "Was soll es können?"),
      t("A coffee shop with a cart and simulated checkout", "Ein Kaffeeshop mit Warenkorb und simuliertem Kauf"),
      "brief",
      3000,
      4,
    );
    field(
      form,
      t("Required visible text (optional)", "Erwarteter Text auf der Startseite (optional)"),
      t("Add to cart", "In den Warenkorb"),
      "check",
      120,
    );
    const test = node(form, "details");
    node(test, "summary", t("Add your own button test", "Eigenen Button-Test festlegen"));
    test.open = !!(draft.button || draft.outcome);
    field(test, t("Button label", "Beschriftung des Buttons"), t("Add to cart", "In den Warenkorb"), "button", 80);
    field(
      test,
      t("Text that appears after the click", "Text, der nach dem Klick erscheint"),
      t("1 item", "1 Artikel"),
      "outcome",
      120,
    );
    const records = node(form, "label", undefined, "storage");
    const box = node(records, "input");
    box.type = "checkbox";
    box.checked = draft.records;
    box.onchange = () => {
      draft.records = box.checked;
      requestId = undefined;
    };
    node(
      records,
      "span",
      t("Test saving and reopening data with SQLite", "Speichern und erneutes Öffnen mit SQLite testen"),
    );
    notice(
      form,
      t(
        "Use fictional data only. The brief goes to the model. Payments, emails and external services are simulated.",
        "Nur Beispieldaten verwenden. Das Modell erhält deinen Auftrag. Zahlungen, E-Mails und externe Dienste werden simuliert.",
      ),
    );
    submit(form);
    const recent = group(layout, "recent");
    node(recent, "h3", t("Your projects", "Deine Projekte"));
    if (!overview.jobs.length)
      notice(
        recent,
        t(
          "Your first project will appear here. You can close the app while it runs.",
          "Hier erscheint dein erstes Projekt. Du kannst die App während der Bearbeitung schließen.",
        ),
      );
    for (const job of overview.jobs) {
      const row = button(
        recent,
        "",
        () => {
          requestId = undefined;
          draft.feedback = "";
          void refresh(job.id);
        },
        "row",
      );
      node(row, "strong", job.title || t("Web prototype", "Webprototyp"));
      node(row, "span", title(job) + " · " + when(job.createdAt), "small");
    }
  }

  function showJob(job) {
    const path = "/" + job.id;
    const panel = group(content, "card");
    const label = job.stopping && active(job) ? t("Stopping…", "Wird beendet …") : title(job);
    node(panel, "span", label, job.result ? "success" : "kicker");
    node(panel, "h3", job.result?.title || job.brief || t("Web prototype", "Webprototyp"));
    notice(
      panel,
      t("Attempt ", "Versuch ") +
        job.attempt +
        " / " +
        overview.attempts +
        " · " +
        t("Reserved ", "Reserviert ") +
        money(job.reservation) +
        " · " +
        job.model,
    );
    if (job.usage?.length) {
      const total = (field) => job.usage.reduce((sum, item) => sum + item[field], 0).toLocaleString(locale);
      notice(
        panel,
        t("Measured tokens", "Gemessene Tokens") +
          " (" +
          job.usage.length +
          "/" +
          job.attempt +
          ") · " +
          total("input") +
          t(" input · ", " Eingabe · ") +
          total("output") +
          t(" output", " Ausgabe"),
      );
    }
    if (job.failures.length)
      notice(
        panel,
        (job.result
          ? t("Fixed in this version · ", "In dieser Version behoben · ")
          : t("Earlier checks · ", "Bisherige Prüfungen · ")) +
          job.failures.map((reason) => labels[reason] || reason).join(" · "),
      );
    if (active(job)) {
      notice(
        panel,
        t(
          "You can close the app and return to this project later.",
          "Du kannst die App schließen und später zum Projekt zurückkehren.",
        ),
      );
      if (!job.stopping)
        button(panel, t("Stop project", "Auftrag stoppen"), () => void act(path + "/cancel", {}, () => refresh()));
      return;
    }
    if (job.error) notice(panel, message(job.error));
    if (!job.result) return;
    const { result } = job,
      decision = { revision: result.revision };
    notice(panel, t("Model summary · ", "Modellbeschreibung · ") + result.summary);
    const checks = group(panel, "checks");
    for (const item of [
      t("Mobile", "Mobil"),
      "Desktop",
      t("Interaction", "Bedienung"),
      t("Workspace removed", "Umgebung gelöscht"),
    ])
      node(checks, "span", "✓ " + item);
    if (job.storage) node(checks, "span", t("✓ Saved and reopened", "✓ Gespeichert und erneut geöffnet"));
    notice(panel, t("Available until ", "Verfügbar bis ") + when(job.expiresAt));
    const review = group(panel, "review");
    const visual = group(review, "visual");
    const tabs = group(visual, "tabs");
    const shot = node(visual, "img");
    let current = 0,
      after = false;
    const display = (index) => {
      current = index;
      shot.src = "data:image/jpeg;base64," + result.screenshots[index + (after ? 2 : 0)];
      shot.alt = t("Test screenshot", "Testaufnahme") + " · " + (index ? "1440 × 900" : "390 × 844");
      shot.className = index ? "dv-desktop" : "dv-phone";
      for (const [i, tab] of Array.from(tabs.children).entries())
        tab.setAttribute("aria-pressed", String(i === index));
    };
    button(tabs, t("Mobile", "Mobil") + " · 390", () => display(0));
    button(tabs, "Desktop · 1440", () => display(1));
    const toggle = button(
      visual,
      "",
      () => {
        after = !after;
        toggle.textContent = after
          ? t("Show initial screen", "Startansicht zeigen")
          : t("Show result after interaction", "Ergebnis nach Bedienung zeigen");
        display(current);
      },
      "link",
    );
    toggle.textContent = t("Show result after interaction", "Ergebnis nach Bedienung zeigen");
    display(visual.clientWidth < 500 ? 0 : 1);
    const side = group(review, "side");
    const detail = node(side, "details");
    node(detail, "summary", t("Brief and browser checks", "Auftrag und Browserprüfungen"));
    notice(detail, job.brief);
    if (job.feedback) notice(detail, job.feedback);
    if (job.check) notice(detail, t("Visible text · ", "Sichtbarer Text · ") + job.check);
    if (job.interaction)
      notice(detail, t("Your test · ", "Dein Test · ") + job.interaction.button + " → " + job.interaction.outcome);
    const actions = { click: t("Click", "Klick"), fill: t("Fill", "Eingabe"), expect: t("Expect", "Erwartet") };
    const list = node(detail, "ol");
    for (const { action, id, value } of result.steps)
      node(list, "li", actions[action] + " #" + id + (value ? " · " + value : ""));
    if (job.storage)
      notice(
        detail,
        t(
          "The test saved data in a temporary SQLite database and verified it from a new browser session. The source ZIP includes a local Node.js server and no database.",
          "Der Test speicherte Beispieldaten in SQLite und prüfte sie in einer neuen Browsersitzung. Das ZIP enthält einen lokalen Node.js-Server und keine Datenbank.",
        ),
      );
    notice(detail, t("Tested revision", "Geprüfte Version"));
    node(detail, "code", result.revision);
    notice(
      detail,
      t(
        "Browser checks cover the listed steps. They cannot certify security or completeness.",
        "Die Browsertests prüfen die aufgeführten Schritte. Sie belegen weder Sicherheit noch Vollständigkeit.",
      ),
    );
    if (job.state === "accepted") {
      notice(
        side,
        t(
          "Review the generated code before running it. Accepting does not publish it.",
          "Prüfe den erzeugten Code vor der Ausführung. Mit der Annahme wird nichts veröffentlicht.",
        ),
      );
      button(
        side,
        t("Download source ZIP", "Quellcode als ZIP laden"),
        () =>
          void act(path + "/download", decision, ({ zip }) => {
            const a = document.createElement("a");
            const bytes = Uint8Array.from(atob(zip), (ch) => ch.charCodeAt(0));
            const link = URL.createObjectURL(new Blob([bytes], { type: "application/zip" }));
            a.download = "lukas-" + result.revision.slice(0, 12) + ".zip";
            a.href = link;
            root.append(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(link), 60_000);
          }),
        "primary",
      );
      return;
    }
    notice(
      side,
      t(
        "Accept this version for download. Nothing will go live.",
        "Mit der Annahme kannst du diese Fassung herunterladen. Es wird nichts veröffentlicht.",
      ),
    );
    button(
      side,
      t("Accept this version", "Diese Fassung annehmen"),
      () => void act(path + "/accept", decision, () => refresh()),
      "primary",
    );
    const revise = node(side, "details");
    node(revise, "summary", t("Request changes", "Änderungen anfordern"));
    notice(
      revise,
      t(
        "A new run replaces this version and needs another reservation.",
        "Ein neuer Lauf ersetzt diese Fassung und benötigt eine weitere Reserve.",
      ),
    );
    const form = node(revise, "form");
    field(
      form,
      t("Changes", "Änderungen"),
      t("Describe your changes", "Was möchtest du ändern?"),
      "feedback",
      1000,
      3,
    );
    submit(form, job);
    const remove = node(side, "details");
    node(remove, "summary", t("Discard", "Verwerfen"));
    button(
      remove,
      t("Permanently remove this version", "Diese Fassung endgültig löschen"),
      () => void act(path + "/discard", decision, () => refresh(null)),
      "danger",
    );
  }
  notice(content, t("Loading projects…", "Projekte werden geladen …"));
  void refresh(null);
  return () => {
    closed = true;
    version++;
    clearTimeout(timer);
    root.replaceChildren();
    root.classList.remove("lab-view");
  };
}
