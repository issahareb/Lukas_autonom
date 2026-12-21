// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";
if (!process.argv[2]) {
  await withPostgres(async (_db, url) => {
    const report = runInFixture(url, ["--import", "tsx", fileURLToPath(import.meta.url), "worker"]);
    const summary = report.split("\n").filter((line) => line.startsWith("PASS"));
    assert.ok(summary.length);
    console.log(summary.join("\n"));
  });
} else {
  const url = privateUrl(process.env.DATABASE_URL);
  isolate();
  Object.assign(process.env, {
    DATABASE_URL: url.href,
    NODE_ENV: "production",
    LUKAS_BACKGROUND_PAUSED: "true",
  });
  const { pool } = await import("@workspace/db");
  const q = (query, args) => pool.query(query, args);
  const failures = [];
  const check = async (label, run) => {
    try {
      await run();
      console.log("PASS", label);
    } catch (err) {
      failures.push(label + ": " + String(err.message).slice(0, 128));
    }
  };
  try {
    const {
      legeWissenAn: create,
      aendereWissen: update,
      ladeWissen: load,
    } = await import("../../src/lib/profile.ts");
    const { oeffentlichesWissen: forCustomer } = await import("../../src/lib/profile-status.ts");
    const { executeLukasTool: invoke } = await import("../../src/lib/lukas-tools.ts");
    const { riskFor } = await import("../../src/lib/policy.ts");
    const entry = (id) => ({
      titel: "Record " + id,
      inhalt: "Restricted " + id,
      bereich: "angebot",
    });
    const channels = ["telefon", "web", "whatsapp"];
    const isPrivate = (id) => {
      for (const channel of channels)
        assert.ok(!forCustomer(channel).includes(entry(id).inhalt), channel + " disclosed a private entry");
    };
    await check("new API entries, import defaults and malformed visibility are private", async () => {
      for (const [i, visible] of [undefined, null, "false", 1, {}].entries()) {
        const saved = await create({ ...entry(i), oeffentlich: visible });
        assert.equal(saved.oeffentlich, false);
        isPrivate(i);
      }
    });
    await check("a legacy insert with no explicit permission stays internal", async () => {
      const saved = await q(
        "INSERT INTO lukas_firmenwissen(titel,inhalt) VALUES ('Record 7', 'Restricted 7') RETURNING oeffentlich",
      );
      assert.equal(saved.rows[0].oeffentlich, false);
      await load();
      isPrivate(7);
    });
    await check("the chat tool cannot accidentally expose a new record or an internal edit", async () => {
      await invoke("firmenwissen_speichern", entry(8));
      const saved = (await q("SELECT id,oeffentlich FROM lukas_firmenwissen WHERE titel='Record 8'")).rows[0];
      assert.equal(saved.oeffentlich, false);
      await invoke("firmenwissen_speichern", {
        ...entry(9),
        ersetzt: saved.id,
      });
      await load();
      isPrivate(9);
      assert.equal(
        (await q("SELECT inhalt FROM lukas_firmenwissen WHERE id=$1", [saved.id])).rows[0].inhalt,
        entry(9).inhalt,
      );
    });
    await check("model-suggested publication requires a contextual approval", async () => {
      assert.equal(riskFor("firmenwissen_speichern", entry(12)), "R1");
      assert.equal(
        riskFor("firmenwissen_speichern", {
          ...entry(12),
          oeffentlich: true,
        }),
        "R2",
      );
      await invoke("firmenwissen_speichern", {
        ...entry(12),
        oeffentlich: true,
      });
      isPrivate(12);
    });
    await check("the operator can still share business hours and retract them", async () => {
      const saved = await create({ ...entry(20), oeffentlich: true });
      await update(saved.id, { inhalt: entry(21).inhalt });
      for (const channel of channels) assert.ok(forCustomer(channel).includes(entry(21).inhalt));
      await update(saved.id, { oeffentlich: false });
      isPrivate(21);
      const phone = await create({
        ...entry(30),
        bereich: "telefon",
        oeffentlich: true,
      });
      assert.ok(forCustomer("telefon").includes(entry(30).inhalt));
      assert.ok(!forCustomer("web").includes(entry(30).inhalt));
      await update(phone.id, { oeffentlich: false });
      isPrivate(30);
    });
    const { buildPublicSystemPrompt } = await import("../../src/lib/public-prompt.ts");
    const { telefonGeschaeftPrompt: phone } = await import("../../src/lib/business-phone.ts");
    const sales = await import("../../src/lib/sales.ts");
    for (const [channel, prepare] of [
      ["web", () => buildPublicSystemPrompt("web")],
      ["English website", () => buildPublicSystemPrompt("web", "en")],
      ["English sales", async () => (await sales.currentSalesPrompt("en")).prompt],
      ["whatsapp", () => buildPublicSystemPrompt("whatsapp")],
      ["phone", () => phone()],
      [
        "sales",
        async () =>
          sales.currentSalesPrompt ? (await sales.currentSalesPrompt()).prompt : sales.websiteChatPrompt(),
      ],
    ])
      await check("a remote revocation is respected on the next " + channel + " prompt", async () => {
        const record = await create({
          titel: "Hours",
          inhalt: "FRESH-" + channel,
          oeffentlich: true,
          bereich: "angebot",
        });
        assert.ok((await prepare()).includes(record.inhalt), "approved entry missing");
        // Deliberately leave this process's profile cache stale.
        await q("UPDATE lukas_firmenwissen SET oeffentlich=false WHERE id=$1", [record.id]);
        assert.ok(!(await prepare()).includes(record.inhalt), "retired content leaked via " + channel);
      });
    await check("public memory reads ignore deleted, superseded or expired facts", async () => {
      await q(
        "INSERT INTO lukas_memories(content,category,gueltig_bis,ersetzt_durch) VALUES ('Current fact','public',NULL,NULL), ('Withdrawn price','public',now(),NULL),('Old terms','public',NULL,101)",
      );
      const prompt = await buildPublicSystemPrompt();
      assert.ok(prompt.includes("Current fact"));
      assert.doesNotMatch(prompt, /Withdrawn price|Old terms/);
    });
    for (const language of ["de", "en"]) {
      await check("public facts and instructions are distinct in " + language, async () => {
        const { currentWebsitePrompt } = await import("../../src/lib/public-prompt.ts");
        const { setzeProfilStand: setProfile } = await import("../../src/lib/operator.ts");
        setProfile({
          name: "Anna Example",
          firma: "Fjord Studio",
          website: "https://studio.example.org",
          telefonOeffentlich: "+1 202 555 0129",
          kontaktEmail: "restricted@example.org",
          ueber: "PRIVATE_PERSONAL_NOTE",
        });
        await q(
          "INSERT INTO lukas_memories(content,category) VALUES ('Public item 631','public'),('PRIVATE_PERSONAL_NOTE','private')",
        );
        const note = await create({
          titel: "Public plan",
          inhalt: "Web plan 885 EUR",
          oeffentlich: true,
          bereich: "angebot",
        });
        await create({
          titel: "Phone notes",
          inhalt: "TELEPHONE_ONLY",
          bereich: "telefon",
          oeffentlich: true,
        });
        const { prompt, sources } = await currentWebsitePrompt(language);
        assert.equal(prompt, await buildPublicSystemPrompt("web", language));
        const salesPage = await sales.currentSalesPrompt(language);
        for (const document of [prompt, salesPage.prompt]) {
          for (const token of ["Issa Hareb", "issahareb.me", "studio.example.org", "885 EUR"])
            assert.ok(document.includes(token), token);
          assert.doesNotMatch(
            document,
            /PRIVATE_PERSONAL_NOTE|restricted@example|TELEPHONE_ONLY|save_memory|execute_on_host|plane_rueckruf|{{BETREIBER/,
          );
        }
        assert.match(prompt, /Public item 631/);
        assert.match(
          prompt,
          language === "en" ? /Anna's personal AI assistant/ : /Annas persönlicher KI-Agent/,
        );
        assert.match(prompt, language === "en" ? /no operational tools/i : /keine Werkzeuge/);
        assert.match(salesPage.prompt, language === "en" ? /HANDLING OBJECTIONS/ : /EINWANDBEHANDLUNG/);
        if (language === "en") {
          for (const document of [prompt, salesPage.prompt]) {
            assert.doesNotMatch(
              document,
              /Du bist|FIRMENWISSEN|ANGEBOT UND PREISE|HERKUNFT|VISTORS|smelts|intrana|FREIGEGEBENE|BETREIBER/,
            );
            assert.match(document, /OFFERS AND PRICES/);
          }
        }
        const { faktenFilter: filter } = await import("../../src/lib/fact-check.ts");
        for (const data of [sources, salesPage.sources]) {
          assert.ok(!data.join(" ").includes("issahareb.me"));
          const misses = [];
          const guard = filter(data, (record) => misses.push(...record.fehlend), language);
          const safe = guard.push("Plan 885 EUR. ") + guard.push("1 EUR. 2 EUR. 3 EUR. ") + guard.ende();
          assert.deepEqual(misses, ["1", "2", "3"]);
          assert.match(safe, /Plan 885 EUR/);
          assert.doesNotMatch(safe, /[123] EUR/);
          assert.match(safe, language === "en" ? /confirm/i : /nicht verbindlich/);
        }
        await q("UPDATE lukas_firmenwissen SET oeffentlich=false WHERE id=$1", [note.id]);
        for (const next of [await currentWebsitePrompt(language), await sales.currentSalesPrompt(language)]) {
          assert.ok(!next.prompt.includes("Web plan 885") && !next.sources.join("").includes("Web plan 885"));
        }
      });
    }
    await check("a read failure must never reuse the last public snapshot", async () => {
      await create({
        titel: "Hours",
        inhalt: "CLOCKED-OUT",
        oeffentlich: true,
      });
      await q("ALTER TABLE lukas_firmenwissen RENAME TO fixture_disconnected");
      try {
        assert.ok(!(await phone()).includes("CLOCKED-OUT"));
      } finally {
        await q("ALTER TABLE fixture_disconnected RENAME TO lukas_firmenwissen");
      }
    });
  } finally {
    await pool.end();
  }
  assert.deepEqual(failures, [], "Operator knowledge visibility");
}
