// For explicitly registered low-impact text forms only. The profile runs
// without site JS, service workers, downloads or access to other origins.
export async function restrictedPage(page, { url, form }) {
  const start = new URL(url);
  if (start.username || start.password || start.hash)
    throw Error("Invalid destination");
  const endpoint = form ? new URL(form.endpoint) : null;
  if (
    endpoint &&
    (endpoint.origin !== start.origin ||
      endpoint.username ||
      endpoint.password ||
      endpoint.hash ||
      !form.success ||
      Object.keys(form.values).length < 1)
  )
    throw Error("Invalid form");
  let submitted = false,
    approved = false,
    loaded = false;
  await page.route("**/*", async (route) => {
    const req = route.request();
    if (
      !req.isNavigationRequest() ||
      req.frame() !== page.mainFrame() ||
      req.redirectedFrom()
    )
      return route.abort();
    if (req.method() === "GET" && req.url() === start.href && !loaded) {
      loaded = true;
    } else if (
      req.method() === "POST" &&
      approved &&
      !submitted &&
      req.url() === endpoint.href &&
      req
        .headers()
        ["content-type"]?.startsWith("application/x-www-form-urlencoded")
    ) {
      const posted = new URLSearchParams(req.postData() ?? "");
      if (
        posted.size !== Object.keys(form.values).length ||
        !Object.entries(form.values).every(
          ([name, v]) => posted.get(name) === v,
        )
      )
        return route.abort();
      submitted = true;
    } else return route.abort();
    // Do not let Chromium auto-follow a POST or GET redirect.
    try {
      const response = await route.fetch({
        maxRedirects: 0,
        maxRetries: 0,
        timeout: 15000,
      });
      if (
        !response.ok() ||
        !/^text\/(html|plain)\b/i.test(response.headers()["content-type"] ?? "")
      )
        return route.abort();
      await route.fulfill({
        response,
        headers: {
          ...response.headers(),
          "content-security-policy":
            "default-src 'none'; form-action 'self'; base-uri 'none'; style-src 'unsafe-inline'",
          refresh: "",
          "referrer-policy": "no-referrer",
        },
      });
    } catch {
      await route.abort().catch(() => {});
    }
  });
  await page.goto(start.href, { waitUntil: "domcontentloaded" });
  if (page.url() !== start.href) throw Error("Unexpected destination");
  if (!form) return;
  const target = page.locator("form");
  if (
    (await target.count()) !== 1 ||
    (await target.evaluate(
      (el) =>
        el.method !== "post" ||
        el.target !== "" ||
        el.enctype !== "application/x-www-form-urlencoded",
    )) ||
    (await target.evaluate((el) => el.action)) !== endpoint.href
  )
    throw Error("Form mismatch");
  for (const [name, value] of Object.entries(form.values)) {
    if (
      !/^[a-zA-Z][a-zA-Z0-9_-]{0,62}$/.test(name) ||
      typeof value !== "string" ||
      value.length > 500 ||
      /[\r\n]/.test(value)
    )
      throw Error("Invalid field");
    const field = target.locator('[name="' + name + '"]');
    if (
      (await field.count()) !== 1 ||
      !(await field.evaluate(
        (el) =>
          el.tagName === "INPUT" &&
          ["text", "email", "search"].includes(el.type),
      ))
    )
      throw Error("Unsupported field");
    await field.fill(value);
  }
  const submit = target.locator(
    'button[type="submit"]:not([name]):not([formaction]):not([formtarget])',
  );
  if ((await submit.count()) !== 1) throw Error("No unique submit");
  approved = true;
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url() === endpoint.href,
      { timeout: 10000 },
    ),
    submit.click(),
  ]);
  await page.waitForLoadState("domcontentloaded");
  if (
    !submitted ||
    page.url() !== endpoint.href ||
    !response.ok() ||
    !(await page.getByText(form.success, { exact: true }).isVisible())
  )
    throw Error("Result unconfirmed");
  return { status: response.status(), confirmed: true };
}
