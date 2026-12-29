// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

// Two independently initialized API bundles sharing the disposable database.
// Even reuse of the same encryption key here must not grant access to the other rows.
export async function walletIsolation(a, out) {
  const tenant = process.env.LUKAS_WALLET_TENANT;
  process.env.LUKAS_WALLET_TENANT = "second-organization";
  let b;
  try {
    b = await import(pathToFileURL(out).href + "?tenant=b");
    process.env.LUKAS_WALLET_TENANT = tenant;
    assert.deepEqual(await b.listWallet(), []);
    assert.equal(await b.walletCodeSet(), false);
    await b.setWalletCode({ neu: "second-fixture-code" });
    const first = (await a.listWallet()).find(row => row.art === "anmeldung");
    const second = await b.saveWallet({
      art: "anmeldung", domain: "second.example", sitzung: first.sitzung,
      benutzer: "second-fixture", erzeugen: true,
    });
    assert.notEqual(first.id, second.id);
    assert.ok(!(await a.listWallet()).some(item => item.id === second.id));
    assert.deepEqual((await b.listWallet()).map(item => item.id), [second.id]);
    await assert.rejects(b.revealWallet(first.id, "second-fixture-code"), { status: 404 });
    await assert.rejects(a.revealWallet(second.id, "new-code"), { status: 404 });
    await assert.rejects(b.deleteWallet(first.id), { status: 404 });
    await assert.rejects(b.changeWallet(first.id, { art: "anmeldung", domain: "b.example", benutzer: "x" }, "second-fixture-code"), { status: 404 });
    const request = { sitzung: first.sitzung, schritte: [{art:"tippe",wahl:"#pw",text:"{{PASSWORT}}"}] };
    const planA = await a.walletForPlan(request), planB = await b.walletForPlan(request);
    assert.ok(planA.PASSWORT.wert !== planB.PASSWORT.wert);
    assert.equal(planA.PASSWORT.domain, first.domain);
    assert.equal(planB.PASSWORT.domain, second.domain);
    const review = await a.checkPolicy("browser_do", request, 7);
    await a.pool.query("UPDATE lukas_approvals SET status='allowed' WHERE id=$1", [review.approvalId]);
    assert.equal(await b.approvedCall(review.approvalId, 7), null);
    assert.equal((await b.checkPolicy("browser_do", request, 7)).allow, false);
    const decision = await a.checkPolicy("browser_do", request, 7);
    assert.equal(decision.allow, true);
    assert.ok(decision.walletVersion);
    await a.changeWallet(first.id, { art: "anmeldung", domain: first.domain, benutzer: "new-name", erzeugen: true }, "new-code");
    await assert.rejects(a.walletForPlan(request, decision.walletVersion), { status: 409 });
    for (let i=0; i<5; i++) await assert.rejects(b.revealWallet(second.id, "wrong-code"), {status:403});
    await assert.rejects(b.revealWallet(second.id, "second-fixture-code"), {status:429});
    assert.ok((await a.revealWallet(first.id, "new-code")).PASSWORT);
    assert.equal(a.websiteOf("co.uk"), null);
    assert.equal(a.websiteOf("blogspot.com"), null);
    assert.equal(a.websiteOf("https://example.com:8443"), null);
    assert.equal(a.websiteOf("http://example.com"), null);
    assert.equal(a.websiteOf("https://user@site.example"), null);
    assert.equal(a.websiteOf("www.shop.example"), "www.shop.example");
    await assert.rejects(a.saveWallet({ art:"karte", inhaber:"Dummy", nummer:"4242424242424242", ablauf:"04/39", pruefziffer:"731" }), a.WalletError);
    console.log("PASS shared wallet: independent records, session names, codes, locks, approvals, post-approval edits and input restrictions");
  } finally {
    process.env.LUKAS_WALLET_TENANT = tenant;
    await b?.pool.end();
  }
}
