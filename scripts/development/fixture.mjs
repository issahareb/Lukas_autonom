// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Deliberately static test data. Never run arbitrary projects on the application host.
export const sample = {
  title: "Daybreak · Roasters",
  summary: "Interactive sample shop with a local cart",
  body: `<main>
    <header><span>DAYBREAK</span> Independent roasters</header>
    <section>
      <figure aria-label="Morning blend roast">
        <div class="bag"><b>DAYBREAK</b><i></i><small>NO 01 &nbsp; / &nbsp; 250 G</small></div>
      </figure>
      <article>
        <small>NO 01 &nbsp; · &nbsp; SINGLE ORIGIN</small>
        <h1>Morning blend</h1>
        <p>Peach &nbsp;·&nbsp; Almond &nbsp;·&nbsp; Honey</p>
        <div class="buy"><button id="add">Add coffee</button><strong>$16</strong></div>
        <output id="cart" aria-live="polite"></output>
      </article>
    </section>
  </main>`,
  css: `*{box-sizing:border-box}
    body{margin:0;background:#f8f3e8;color:#233a30;font:16px system-ui}
    main{max-width:1180px;margin:auto;padding:0 6vw}
    header,.buy{display:flex;align-items:center;justify-content:space-between}
    header{padding:1.6rem 0;font:italic 14px Georgia}
    header span,b,small{font:700 12px system-ui;letter-spacing:.1em}
    header span{font-size:16px;letter-spacing:-.04em}
    section{display:grid;align-items:center;gap:30px}
    figure{margin:0;display:grid;place-items:center;overflow:hidden;height:clamp(265px,36vh,340px);
      border-radius:14px;background:linear-gradient(125deg,#d9ba94,#efdac2 32%,#e0ad7b 33%,#f2c99e 83%,#d89a6b)}
    .bag{width:140px;height:200px;display:grid;align-items:center;justify-items:center;
      padding:8px 0;background:linear-gradient(100deg,#123b2e,#29604a 9%,#1d4b37 82%,#113329);
      box-shadow:18px 22px 22px #49281250,5px 9px 5px #36150c40;transform:rotate(-9deg);
      color:#ffdfad;border:solid #163829;border-width:9px 0 7px;border-radius:4px}
    .bag small{font-size:9px}
    i{display:block;width:90px;height:82px;border-radius:50% 50% 5px 5px;
      background:repeating-linear-gradient(0deg,#d58b54 0 3px,#224c39 3px 6px,transparent 6px 6px) bottom/100% 30% no-repeat,
        radial-gradient(circle at 50% 68%,#ffbe61 0 36%,transparent 37%),#efe1bf}
    h1{font:clamp(48px,6.6vw,86px)/.98 Georgia;letter-spacing:-.06em;margin:12px 0}
    p{margin:16px 0 24px;color:#62584b}
    button{background:#215247;color:white;padding:16px 32px;border:0;border-radius:36px;font:600 16px system-ui}
    strong{font:26px Georgia}output{color:#215247;font-weight:bold;display:block;margin-top:16px;min-height:24px}
    @media(min-width:800px){section{grid-template-columns:1fr 1fr;gap:6vw;margin-top:6vh}figure{height:60vh}.bag{transform:rotate(-9deg) scale(1.6)}}`,
  js: "document.querySelector('#add').addEventListener('click',()=>{document.querySelector('#cart').textContent='1 bag in cart'})",
  steps: [
    { action: "click", id: "add", value: "" },
    { action: "expect", id: "cart", value: "1 bag in cart" },
  ],
};
export const policy = {
  projectId: "616f7b19-5ea3-42ac-8099-937fe61532e4",
  environmentId: "1ff3785a-2faf-4224-9fac-f30f12e13726",
  token: "fake-scope-only-for-injected-transport",
  dailyMicros: 240_000,
  account: "lab",
  route: { provider: "local", model: "fixture", profile: "code", reason: "Test" },
};
export const sampleImage = "sha256:" + "1".repeat(64);

export const cartWithRecords = {
  ...sample,
  js: `const cart = document.getElementById("cart");
    async function render() {
      const rows = await (await fetch("/api/records")).json();
      cart.textContent = rows.map(row => row.value).join(", ");
    }
    const ready = render();
    document.getElementById("add").onclick = async function() {
      await ready;
      await fetch("/api/records", {method:"POST", headers:{"Content-Type":"application/json"},
        body: JSON.stringify({title:"Coffee",value:"1 bag in cart"})});
      await render();
    };`,
};
