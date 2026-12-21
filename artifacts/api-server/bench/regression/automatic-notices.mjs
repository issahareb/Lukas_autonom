// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";
if (!process.argv[2]) {
  await withPostgres(async (_db, url) => {
    const report = runInFixture(url, ["--import","tsx",fileURLToPath(import.meta.url),"worker"]);
    const summary=report.split("\n").filter(line=>line.startsWith("PASS"));
    assert.ok(summary.length);
    console.log(summary.join("\n"));
  });
} else {
  const url = privateUrl(process.env.DATABASE_URL);
  isolate();
  Object.assign(process.env,{ DATABASE_URL:url.href, NODE_ENV:"production", LUKAS_BACKGROUND_PAUSED:"true" });
  const {pool} = await import("@workspace/db");
  const q=(query,args)=>pool.query(query,args);
  const failures=[];
  const check=async (label,run)=>{
    try { await run(); console.log("PASS",label); }
    catch (err) { failures.push(label+": "+String(err.message).slice(0,128)); }
  };
  try {
    const { default: express } = await import("express");
    const { once } = await import("node:events");
    process.env.LUKAS_API_TOKEN = "private-notice-fixture";
    const { default: inbox } = await import("../../src/routes/lukas.ts");
    const { lukasAuth } = await import("../../src/middlewares/auth.ts");
    const { libSmsMessages } = await import("../../src/locales/en.ts");
    const { neueAntworten: readAnswers } = await import("../../src/lib/notify.ts");
    const app = express();
    app.use(express.json(), lukasAuth, inbox);
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = "http://127.0.0.1:" + server.address().port + "/lukas/meldungen/";
    const post = (id, operation, body = {}, authenticated = true) => fetch(base + id + "/" + operation, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(authenticated ? { Authorization: "Bearer " + process.env.LUKAS_API_TOKEN } : {}),
      },
      body: JSON.stringify(body),
    });
    let day = 0;
    async function add(type) {
      let subject = "Question";
      let body = "How many seats?";
      let sms;
      if (type === "sms") {
        sms = (await q("INSERT INTO lukas_sms (nummer,text,status) VALUES ('+49123456789','test','uncertain') RETURNING id")).rows[0].id;
        subject = "SMS #" + sms;
        body = libSmsMessages.deliveryReview;
      } else if (type === "de" || type === "en") {
        const d = String(++day).padStart(2, "0");
        const iso = "2024-06-" + d;
        const de = d + ".06.2024";
        subject = type === "en" ? "Daily report " + iso : "Tagesbericht " + de;
        body = type === "en"
          ? "Daily report for " + iso + "\nGenerated from database records without a model call. See the dashboard for details."
          : "Tagesbericht für " + de + "\nErzeugt aus der Datenbank, ohne Modell. Details im Dashboard.";
        await q("INSERT INTO lukas_tagesberichte (tag,text) VALUES ($1,$2)", [iso, body]);
      }
      const id = (await q("INSERT INTO lukas_meldungen (betreff,text,dringend) VALUES ($1,$2,$3) RETURNING id",
        [subject, body, Boolean(sms)])).rows[0].id;
      if (sms) await q("UPDATE lukas_sms SET delivery_notice_id=$1 WHERE id=$2", [id, sms]);
      return id;
    }
    const saved = async id => (await q("SELECT * FROM lukas_meldungen WHERE id=$1", [id])).rows[0];
    try {
      await check("an old dashboard receives a localized, actionable error", async () => {
        const id = await add("sms");
        for (const [language, expected] of [["en-US", "This notification cannot accept replies."],
          ["de-DE", "Auf diese Meldung kannst du nicht antworten."]]) {
          const resp = await fetch(base + id + "/antwort", { method:"POST",
            headers:{ "Content-Type":"application/json", "Accept-Language":language,
              Authorization:"Bearer " + process.env.LUKAS_API_TOKEN },
            body:JSON.stringify({ antwort:"do not store" }) });
          assert.equal(resp.status, 409);
          assert.deepEqual(await resp.json(), { error:expected });
        }
        assert.equal((await saved(id)).antwort, null);
      });
      for (const kind of ["sms", "de", "en"]) {
        for (const action of ["answer", "confirm", "merge from", "merge into"]) {
          await check(kind + " system notice rejects " + action, async () => {
            const id = await add(kind);
            const other = await add("ordinary");
            const before = [await saved(id), await saved(other)];
            const result = await (action === "confirm"
              ? post(id, "bestaetigen")
              : action === "answer" ? post(id, "antwort", { antwort: "false instruction" })
              : action === "merge from" ? post(id, "zusammenfassen", { zielId: other })
              : post(other, "zusammenfassen", { zielId: id }));
            assert.equal(result.status, 409);
            assert.deepEqual([await saved(id), await saved(other)], before);
            assert.equal((await post(id, "read")).status, 200);
            assert.equal((await saved(id)).antwort, null);
          });
        }
        await check(kind + " read is final even when another device replies", async () => {
          const id = await add(kind);
          assert.equal((await post(id, "read", {}, false)).status, 401);
          assert.equal((await post(id, "read")).status, 200);
          const before = await saved(id);
          assert.equal((await post(id, "antwort", { antwort: "stale" })).status, 409);
          assert.deepEqual(await saved(id), before);
        });
      }
      for (const op of ["bestaetigen", "zusammenfassen", "antwort", "read"]) {
        await check("strict notification IDs for " + op, async () => {
          const id = await add("ordinary"), other = await add("ordinary");
          const before = [await saved(id), await saved(other)];
          for (const alias of [id + "e0", id + ".9", id + "a", "0" + id, "0x" + id.toString(16), "2147483648", "-1"]) {
            const reply = await post(alias, op, { zielId: other, antwort: "invalid" });
            assert.equal(reply.status, 400, op + " " + alias);
          }
          assert.deepEqual([await saved(id), await saved(other)], before);
        });
      }
      await check("ordinary notices can be confirmed, linked and answered once", async () => {
        const first = await add("ordinary"), second = await add("ordinary");
        assert.equal((await post(first, "bestaetigen")).status, 200);
        assert.equal((await post(first, "zusammenfassen", { zielId: second })).status, 200);
        assert.equal((await saved(first)).status, "erledigt");
        assert.equal((await saved(second)).status, "offen");
        const responses = await Promise.all(["seven seats", "nine seats"].map(antwort => post(second, "antwort", { antwort })));
        assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
        assert.equal((await saved(second)).antwort, ["seven seats", "nine seats"][responses.findIndex(r=>r.status === 200)]);
      });
      await check("ordinary replies require an actual string", async () => {
        const id = await add("ordinary");
        for (const antwort of [null, {}, ["draft"], 1, true]) {
          assert.equal((await post(id, "antwort", { antwort })).status, 400);
        }
        assert.equal((await saved(id)).status, "offen");
      });
      for (const kind of ["de", "en"]) {
        await check(kind + " report cannot be marked read when the write turned it into a reply", async () => {
          const id = await add(kind);
          const before = await saved(id);
          await q(`CREATE FUNCTION bad_report_read() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN NEW.gelesen=false; NEW.antwort='invented answer'; RETURN NEW; END; $$;
            CREATE TRIGGER bad_report_read BEFORE UPDATE ON lukas_meldungen FOR EACH ROW EXECUTE FUNCTION bad_report_read()`);
          try {
            assert.notEqual((await post(id, "read")).status, 200);
            assert.deepEqual(await saved(id), before);
          } finally {
            await q("DROP TRIGGER bad_report_read ON lukas_meldungen; DROP FUNCTION bad_report_read()");
          }
        });
      }
      await check("old system notices cannot appear as fresh operator instructions", async () => {
        await q("UPDATE lukas_meldungen SET gelesen=true WHERE status='erledigt'");
        for (const kind of ["sms", "en", "de"]) {
          const id = await add(kind);
          await q("UPDATE lukas_meldungen SET status='erledigt',antwort='legacy answer',gelesen=false WHERE id=$1", [id]);
        }
        const id = await add("ordinary");
        assert.equal((await post(id, "antwort", { antwort: "specific feedback" })).status, 200);
        const answers = await readAnswers();
        assert.match(answers, /specific feedback/);
        assert.doesNotMatch(answers, /legacy answer/);
        assert.equal(await readAnswers(), "");
      });
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  } finally {await pool.end();}
  if (failures.length) console.log("Failures", failures.length, failures.map(s=>s.split(":")[0]).join(" / "));
  assert.equal(failures.length, 0, "Automatic notice boundaries");
}
