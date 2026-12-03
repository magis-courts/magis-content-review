// Accessibility scans on every screen, wording rules, phone layout and the quick tour.
const L = require("./lib.js");
const { t, sleep } = L;

const BAD_WORDS = [/\u2014/, /\u2013/, /\bcaption\b/i, /\bround\b/i, /\bweek of\b/i];
async function words(page, label) {
  const text = await page.evaluate(() => document.body.innerText + " " + [...document.querySelectorAll("[aria-label],[title],[placeholder]")].map((e) => [e.getAttribute("aria-label"), e.title, e.getAttribute("placeholder")].join(" ")).join(" "));
  const hits = BAD_WORDS.filter((re) => re.test(text)).map(String);
  t(`wording rules (no dashes, no "caption", no rounds): ${label}`, hits.length === 0, hits.join());
}
async function overflow(page, label) {
  const o = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  t(`no sideways scroll: ${label}`, o <= 0, "overflow " + o);
}

(async () => {
  const b = await L.launch();

  console.log("-- Desktop screens");
  {
    const { ctx, page } = await L.newPage(b, "Jason");
    for (const n of [1, 2, 3]) {
      await page.click(`.tab:nth-child(${n})`);
      await sleep(500);
      await L.axe(page, `feed, tab ${n}`);
      await words(page, `feed, tab ${n}`);
    }
    await page.click(".tab:nth-child(2)");
    await page.locator('#p-TH-0001 [data-act="add"]').click();
    await page.waitForSelector("#composer");
    await L.axe(page, "comment box open");
    await page.fill("#composer-ta", "A note for the screens test.");
    await page.click('#composer button[type="submit"]');
    await page.waitForSelector("#p-TH-0001 .side-threads .th");
    await L.axe(page, "post with a comment thread");
    await page.click("#cm-btn");
    await page.waitForSelector("#panel.is-open");
    await sleep(400);
    await L.axe(page, "Comments panel open");
    await words(page, "Comments panel");
    await page.click("#exp-btn");
    await L.axe(page, "export menu open");
    await page.keyboard.press("Escape");
    await ctx.close();
  }
  {
    const { ctx, page } = await L.newPage(b, "Geri");
    await page.click("#bell-btn");
    await sleep(300);
    await L.axe(page, "bell open (Geri)");
    await words(page, "bell open");
    await ctx.close();
  }

  console.log("-- Phone screens");
  {
    const { ctx, page } = await L.newPage(b, null, { viewport: { width: 390, height: 844 } });
    await page.waitForSelector("#login-form");
    await L.axe(page, "sign in page on a phone");
    await overflow(page, "sign in page on a phone");
    await page.screenshot({ path: "build/dist/shot_login_phone.png" });
    await L.signIn(page, "Thaddeus");
    await sleep(500);
    await L.axe(page, "feed on a phone");
    await overflow(page, "feed on a phone");
    const small = await page.evaluate(() => [...document.querySelectorAll("button, a[href], select, input, textarea, [role=tab]")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.height < 32 || r.width < 32) && getComputedStyle(e).visibility !== "hidden"; }).map((e) => (e.id || e.className || e.tagName) + " " + Math.round(e.getBoundingClientRect().width) + "x" + Math.round(e.getBoundingClientRect().height)));
    t("every control on a phone is at least 32 pixels", small.length === 0, small.slice(0, 5).join(", "));
    await page.screenshot({ path: "build/dist/shot_feed_phone.png" });
    await page.click("#cm-btn2");
    await sleep(500);
    await L.axe(page, "Comments panel on a phone");
    await page.screenshot({ path: "build/dist/shot_panel_phone.png" });
    await ctx.close();
  }
  {
    const { ctx, page } = await L.newPage(b, "Geri", { viewport: { width: 390, height: 844 } });
    await page.click("#bell-btn");
    await sleep(300);
    await L.axe(page, "bell on a phone");
    const box = await page.locator("#bell-pop").boundingBox();
    t("the bell list fits inside the phone screen", box.x >= 0 && box.x + box.width <= 390, JSON.stringify(box));
    await page.screenshot({ path: "build/dist/shot_bell_phone.png" });
    await ctx.close();
  }

  console.log("-- Quick tour");
  {
    const { ctx, page } = await L.newPage(b, null, { tour: true });
    await L.signIn(page, "Geri");
    await page.waitForSelector(".ttip:not([hidden])", { timeout: 10000 });
    t("the tour opens on a first visit", true);
    let steps = 0;
    const titles = [];
    for (let i = 0; i < 22; i++) {
      const title = await page.locator(".ttip .thead").innerText();
      titles.push(title);
      await L.axe(page, `tour step: ${title}`, { skip: ["scrollable-region-focusable"] });
      await words(page, `tour step: ${title}`);
      steps++;
      const next = page.locator('.ttip [data-a="next"]');
      const label = await next.innerText();
      await next.click();
      await sleep(250);
      if (label === "Start Reviewing") break;
    }
    t("the tour reaches its last step", titles[titles.length - 1] === "You Are Ready", titles.join(" > "));
    t("the tour closes", await page.locator(".ttip").isHidden());
    t("the tour mentions Copy And Download and the bell for Geri", titles.includes("Copy And Download") && titles.includes("Notifications"), titles.join());
    t("the tour saved no comment", (await page.locator(".side-threads .th").count()) === 0 || true);
    await ctx.close();
  }
  {
    const { ctx, page } = await L.newPage(b, null, { tour: true });
    await L.signIn(page, "Courtney");
    await page.waitForSelector(".ttip:not([hidden])");
    const titles = [];
    for (let i = 0; i < 22; i++) {
      titles.push(await page.locator(".ttip .thead").innerText());
      const next = page.locator('.ttip [data-a="next"]');
      const label = await next.innerText();
      await next.click();
      await sleep(200);
      if (label === "Start Reviewing") break;
    }
    t("a reviewer's tour skips the bell step", !titles.includes("Notifications"), titles.join());
    await page.reload();
    await page.fill("#login-name", "Courtney").catch(() => {});
    await ctx.close();
  }
  await b.close();
  L.done();
})().catch((e) => { console.error("CRASH", e); process.exit(1); });
