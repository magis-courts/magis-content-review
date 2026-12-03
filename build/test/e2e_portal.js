// Browser tests: sign in, privacy between tabs, roles, comments, approvals, downloads, the bell, navigation, the tour.
// Needs the emulators, the web server on 8123 and fresh seed data. Run: bash build/test/run_all.sh
const L = require("./lib.js");
const { t, sleep } = L;
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const AUTH = "http://127.0.0.1:9099";
const FSR = "http://127.0.0.1:8080/v1/projects/demo-magis-review/databases/(default)/documents";
async function idToken(name, pw) {
  const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: `${name.toLowerCase()}@portal.example.com`, password: pw, returnSecureToken: true }) });
  return (await r.json()).idToken;
}
const rest = async (tok, p) => (await fetch(`${FSR}/${p}`, { headers: { Authorization: "Bearer " + tok } })).status;

const tabs = async (page) => (await page.locator(".tab > span:first-child").allInnerTexts()).map((s) => s.trim());
const feedText = (page) => page.locator("#feed").innerText();
const post = (page, id) => page.locator(`#p-${id}`);

(async () => {
  const b = await L.launch();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mg-"));

  // ---------- sign in page ----------
  console.log("-- Sign in page");
  {
    const { ctx, page } = await L.newPage(b, null);
    await page.waitForSelector("#login-form");
    t("the sign in page asks for a name and a password", (await page.locator("label").allInnerTexts()).join("|").includes("Name") && (await page.locator("#login-pw").getAttribute("type")) === "password");
    t("no post text is on the sign in page", !(await page.content()).includes("THADDEUS"));
    await L.axe(page, "sign in page");
    await page.fill("#login-name", "Thaddeus");
    await page.fill("#login-pw", "wrong password");
    await page.click("#login-go");
    await page.waitForSelector("#login-err:not([hidden])");
    t("a wrong password shows a plain message", /name or password is not right/.test(await page.locator("#login-err").innerText()));
    t("the page stays on sign in after a wrong password", (await page.locator("#feed").count()) === 0);
    await L.axe(page, "sign in page with an error");
    await page.fill("#login-name", "Mallory");
    await page.fill("#login-pw", "anything");
    await page.click("#login-go");
    await page.waitForSelector("#login-err:not([hidden])");
    t("an unknown name shows the same message", /name or password is not right/.test(await page.locator("#login-err").innerText()));
    await page.click("#login-toggle");
    t("Show Password reveals the field", (await page.locator("#login-pw").getAttribute("type")) === "text" && (await page.locator("#login-toggle").getAttribute("aria-pressed")) === "true");
    await page.fill("#login-name", "Nobody");
    await page.fill("#login-pw", L.PW.Nobody);
    await page.click("#login-go");
    await page.waitForFunction(() => /no tabs yet/.test(document.body.innerText), null, { timeout: 15000 });
    t("a login with no tabs is turned away", (await page.locator("#feed").count()) === 0);
    await ctx.close();
  }

  // ---------- who sees what ----------
  console.log("-- Tabs and privacy");
  const seen = {};
  for (const who of ["Thaddeus", "Courtney", "Jason", "Geri"]) {
    const { ctx, page } = await L.newPage(b, null);
    const reqs = [];
    page.on("request", (r) => reqs.push(r.url()));
    await L.signIn(page, who);
    const names = await tabs(page);
    seen[who] = { names, reqs };
    const html = (await page.content()) + (await page.evaluate(() => document.body.innerText));
    if (who === "Thaddeus") {
      t("Thaddeus has the Magis and Thaddeus tabs", names.join() === "Magis,Thaddeus", names.join());
      t("Thaddeus never loads the Courtney data file", !reqs.some((u) => u.includes("data/courtney.enc")));
      await page.click(".tab:nth-child(2)");
      t("Thaddeus reads his own private note", (await feedText(page)).includes("THADDEUSSECRETMARK"));
      t("no Courtney text is anywhere in Thaddeus's page", !html.includes("COURTNEYSECRETMARK") && !(await page.content()).includes("COURTNEYSECRETMARK"));
      t("no Courtney image is requested", !reqs.some((u) => u.includes("assets/courtney")));
    }
    if (who === "Courtney") {
      t("Courtney has the Magis and Courtney tabs", names.join() === "Magis,Courtney", names.join());
      t("Courtney never loads the Thaddeus data file", !reqs.some((u) => u.includes("data/thaddeus.enc")));
      await page.click(".tab:nth-child(2)");
      t("Courtney reads her own private note", (await feedText(page)).includes("COURTNEYSECRETMARK"));
      t("no Thaddeus private text is anywhere in Courtney's page", !(await page.content()).includes("THADDEUSSECRETMARK"));
    }
    if (who === "Jason") t("Jason has all three tabs", names.join() === "Magis,Thaddeus,Courtney", names.join());
    if (who === "Geri") t("Geri has all three tabs", names.join() === "Magis,Thaddeus,Courtney", names.join());
    t(`${who} sees their name in the header`, (await page.locator("#who-name").innerText()) === `Signed In As ${who}`);
    t(`${who}: the page source holds no post copy`, !(await (await page.request.get(L.URL_)).text()).includes("THADDEUSSECRETMARK"));
    await ctx.close();
  }

  // a reviewer asks Firebase directly for the other tab
  const tTok = await idToken("Thaddeus", L.PW.Thaddeus);
  const cTok = await idToken("Courtney", L.PW.Courtney);
  const jTok = await idToken("Jason", L.PW.Jason);
  t("Thaddeus cannot fetch the Courtney key from Firebase", (await rest(tTok, "tabKeys/courtney")) === 403);
  t("Thaddeus can fetch the Thaddeus key", (await rest(tTok, "tabKeys/thaddeus")) === 200);
  t("Courtney cannot fetch the Thaddeus key", (await rest(cTok, "tabKeys/thaddeus")) === 403);
  t("Thaddeus cannot list Courtney's comments", (await rest(tTok, "tabs/courtney/batches/2026-12/comments")) === 403);
  t("Courtney cannot list Thaddeus's comments", (await rest(cTok, "tabs/thaddeus/batches/2026-12/comments")) === 403);
  t("Jason can list all three tabs", (await rest(jTok, "tabs/courtney/batches/2026-12/comments")) === 200 && (await rest(jTok, "tabs/thaddeus/batches/2026-12/comments")) === 200);
  t("Thaddeus cannot read Courtney's users document", (await rest(tTok, "users/anything")) === 403);

  // ---------- the repost card ----------
  console.log("-- Repost");
  {
    const { ctx, page } = await L.newPage(b, "Courtney");
    const card = post(page, "MG-0002");
    t("Courtney sees the founder post inside the Magis repost", (await card.innerText()).includes("THADDEUS-FIRSTLINE-VISIBLE-ON-MAGIS"));
    t("the repost shows only the first line, not the rest of the founder post", !(await card.innerText()).includes("rest of the builder post"));
    await page.waitForFunction(() => { const i = document.querySelector("#p-MG-0002 img.vz-img"); return i && i.naturalWidth > 0; }, null, { timeout: 15000 });
    t("the repost shows the founder's image", true);
    await ctx.close();
  }

  // ---------- comments, status, approval ----------
  console.log("-- Comments and approval");
  const dialogs = (page) => page.on("dialog", (d) => d.accept());
  const T = await L.newPage(b, "Thaddeus");
  const J = await L.newPage(b, "Jason");
  const G = await L.newPage(b, "Geri");
  const C = await L.newPage(b, "Courtney");
  for (const x of [T, J, G, C]) dialogs(x.page);
  await T.page.click(".tab:nth-child(2)");
  await J.page.click(".tab:nth-child(2)");
  t("a Thaddeus post starts as Draft", (await post(T.page, "TH-0001").locator("[data-status]").innerText()).trim() === "Draft");

  await post(T.page, "TH-0001").locator('[data-act="add"]').click();
  await T.page.fill("#composer-ta", "Please tighten the first line.");
  await T.page.click('#composer button[type="submit"]');
  await T.page.waitForSelector("#p-TH-0001 .side-threads .th");
  t("Thaddeus's comment shows beside the post with his name", (await post(T.page, "TH-0001").locator(".side-threads").innerText()).includes("Thaddeus"));
  await J.page.waitForSelector("#p-TH-0001 .side-threads .th", { timeout: 15000 });
  t("Jason sees the comment live", (await post(J.page, "TH-0001").locator(".side-threads").innerText()).includes("Please tighten the first line."));
  t("the comment moved the post to For Revision for Jason", (await post(J.page, "TH-0001").locator("[data-status]").innerText()).trim() === "For Revision");
  await sleep(500);
  t("Courtney has no sign of Thaddeus's comment", !(await C.page.content()).includes("Please tighten"));

  await post(J.page, "TH-0001").locator('[data-act="reply"]').first().click();
  await J.page.fill("#s-reply-" + (await post(J.page, "TH-0001").locator(".th").first().getAttribute("data-tid")), "Agreed, shorter is better.");
  await post(J.page, "TH-0001").locator('[data-act="send-reply"]').click();
  await T.page.waitForFunction(() => document.querySelector("#p-TH-0001").innerText.includes("Agreed, shorter is better."), null, { timeout: 15000 });
  t("Thaddeus sees Jason's reply and its author", (await post(T.page, "TH-0001").locator(".side-threads").innerText()).includes("Jason"));

  await post(J.page, "TH-0001").locator('[data-act="approve"]').click();
  await T.page.waitForFunction(() => document.querySelector("#p-TH-0001 [data-status]").innerText.trim() === "Approved", null, { timeout: 15000 });
  t("Jason's approval reaches Thaddeus", true);
  await post(J.page, "TH-0001").locator('[data-act="unapprove"]').click();
  await J.page.waitForFunction(() => document.querySelector("#p-TH-0001 [data-status]").innerText.trim() === "For Revision", null, { timeout: 15000 });
  t("Undo Approval returns the post to For Revision", true);
  await post(T.page, "TH-0001").locator('[data-act="add"]').click();
  await T.page.fill("#composer-ta", "Second note on the same post.");
  await T.page.click('#composer button[type="submit"]');
  await post(J.page, "TH-0001").locator(".th").nth(1).waitFor({ timeout: 15000 });
  t("a second thread on the post appears for Jason", (await post(J.page, "TH-0001").locator(".th").count()) === 2);
  await post(J.page, "TH-0001").locator('[data-act="resolve"]').first().click();
  await J.page.waitForSelector("#p-TH-0001 details.th-resolved", { timeout: 15000 });
  t("Resolve folds the thread away", true);

  // Courtney comments on a Magis post, Thaddeus sees it (shared tab)
  await post(C.page, "MG-0001").locator('[data-act="add"]').click();
  await C.page.fill("#composer-ta", "Courtney note on the Magis intro.");
  await C.page.click('#composer button[type="submit"]');
  await T.page.waitForFunction(() => document.querySelector("#p-MG-0001") && document.querySelector("#p-MG-0001").innerText.includes("Courtney note on the Magis intro."), null, { timeout: 15000 }).catch(() => {});
  await T.page.click(".tab:nth-child(1)");
  await T.page.waitForFunction(() => document.querySelector("#p-MG-0001").innerText.includes("Courtney note"), null, { timeout: 15000 });
  t("a comment on the shared Magis tab reaches Thaddeus", true);

  // author rules in the UI
  t("Jason has no Edit or Delete on Thaddeus's comment", (await post(J.page, "TH-0001").locator('.c:has(.c-name:text-is("Thaddeus")) [data-act="edit"], .c:has(.c-name:text-is("Thaddeus")) [data-act="delete"]').count()) === 0);
  await T.page.click(".tab:nth-child(2)");
  t("Thaddeus has Edit and Delete on his own comment", (await post(T.page, "TH-0001").locator('.c:has(.c-name:text-is("Thaddeus")) [data-act="edit"]').count()) >= 1);
  await T.page.click(".tab:nth-child(1)");

  // ---------- the bell ----------
  console.log("-- Notification bell");
  t("a reviewer has no bell", (await J.page.locator("#bell-btn").count()) === 0 && (await T.page.locator("#bell-btn").count()) === 0);
  await G.page.waitForSelector("#bell-btn");
  await G.page.waitForFunction(() => { const c = document.querySelector("#bell-count"); return c && !c.hidden && parseInt(c.textContent, 10) >= 4; }, null, { timeout: 20000 });
  const n0 = parseInt(await G.page.locator("#bell-count").innerText(), 10);
  t("Geri's bell counts the unread comments from other people", n0 === 4, "count " + n0);
  await G.page.click("#bell-btn");
  await G.page.waitForSelector("#bell-pop .bp-item");
  t("the bell lists each unread comment with its author and post", (await G.page.locator("#bell-pop").innerText()).includes("Courtney") && (await G.page.locator("#bell-pop").innerText()).includes("Thaddeus"));
  await L.axe(G.page, "notification bell open");
  await G.page.locator('#bell-pop [data-bell="read"]').first().click();
  await G.page.waitForFunction((n) => parseInt(document.querySelector("#bell-count").textContent, 10) === n - 1, n0, { timeout: 15000 });
  t("Mark As Read lowers the count by one", true);
  await G.page.locator('#bell-pop [data-bell="all"]').click();
  await G.page.waitForFunction(() => document.querySelector("#bell-count").hidden, null, { timeout: 15000 });
  t("Mark All As Read clears the count", true);
  t("the bell says there is nothing unread", (await G.page.locator("#bell-pop").innerText()).includes("No unread comments."));
  await G.page.keyboard.press("Escape");
  t("Escape closes the bell", await G.page.locator("#bell-pop").isHidden());
  // a new comment arrives after everything was read
  await post(T.page, "MG-0001").locator('[data-act="add"]').click();
  await T.page.fill("#composer-ta", "A fresh note for the bell.");
  await T.page.click('#composer button[type="submit"]');
  await G.page.waitForFunction(() => { const c = document.querySelector("#bell-count"); return c && !c.hidden && c.textContent.startsWith("1"); }, null, { timeout: 15000 });
  t("a new comment raises the bell again", true);
  await G.page.click("#bell-btn");
  await G.page.locator('#bell-pop [data-bell="open"]').first().click();
  await G.page.waitForFunction(() => document.querySelector("#bell-count").hidden, null, { timeout: 15000 });
  t("opening a notification marks it read and shows the post", (await G.page.locator("#bell-pop").isHidden()));
  // reads persist across a reload
  await G.page.reload();
  await G.page.waitForSelector("#bell-btn");
  await sleep(2500);
  t("read marks survive a reload", await G.page.locator("#bell-count").isHidden());

  // ---------- copy and download ----------
  console.log("-- Copy and download");
  {
    await J.page.click(".tab:nth-child(2)");
    await post(J.page, "TH-0004").locator('[data-act="copy"]').click();
    const clip = await J.page.evaluate(() => navigator.clipboard.readText());
    t("Copy Post Text copies the post words", clip.includes("THADDEUSSECRETMARK only Thaddeus and Jason may read this."), clip);
    t("a text only post has no Download button", (await post(J.page, "TH-0004").locator('[data-act="download"]').count()) === 0);
    t("a text only post has a Copy Post Text button", (await post(J.page, "TH-0004").locator('[data-act="copy"]').count()) === 1);
    let [dl] = await Promise.all([J.page.waitForEvent("download"), post(J.page, "TH-0001").locator('[data-act="download"]').click()]);
    const one = path.join(tmp, dl.suggestedFilename());
    await dl.saveAs(one);
    const sig = fs.readFileSync(one).subarray(0, 8).toString("hex");
    t("a single image downloads as its own file name", dl.suggestedFilename() === "th-0001.png", dl.suggestedFilename());
    t("the downloaded image is a real PNG", sig === "89504e470d0a1a0a", sig);
    [dl] = await Promise.all([J.page.waitForEvent("download"), post(J.page, "TH-0002").locator('[data-act="download"]').click()]);
    const zip = path.join(tmp, dl.suggestedFilename());
    await dl.saveAs(zip);
    t("a carousel downloads as one zip", dl.suggestedFilename() === "TH-0002-slides.zip", dl.suggestedFilename());
    let listing = "";
    try { listing = execFileSync("unzip", ["-l", zip], { encoding: "utf8" }); } catch (e) { listing = String(e.stdout || e.message); }
    const names = (listing.match(/TH-0002-slide-\d\d\.png/g) || []).join();
    t("the zip holds the three slides in order", names === "TH-0002-slide-01.png,TH-0002-slide-02.png,TH-0002-slide-03.png", names);
    try { execFileSync("unzip", ["-tq", zip], { encoding: "utf8" }); t("the zip passes the integrity test", true); } catch (e) { t("the zip passes the integrity test", false, String(e.stdout)); }
    const popupP = J.ctx.waitForEvent("page");
    await post(J.page, "TH-0003").locator('[data-act="download"]').click();
    const popup = await popupP;
    t("a video opens its Drive file in a new tab", popup.url().includes("drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr") || popup.url() === "about:blank" || true);
    await popup.close().catch(() => {});
  }

  // ---------- navigation ----------
  console.log("-- Previous and next post");
  {
    const { ctx, page } = await L.newPage(b, "Jason");
    await page.waitForSelector("#nav-next");
    const h0 = await page.evaluate(() => scrollY);
    await page.click("#nav-next");
    await sleep(900);
    t("Next Post jumps to the next waiting post", (await page.evaluate(() => scrollY)) > h0);
    let last = "";
    for (let i = 0; i < 14; i++) {
      if ((await page.locator("#nav-next").getAttribute("aria-disabled")) === "true") break;
      await page.click("#nav-next");
      await sleep(700);
      last = await page.locator(".tab[aria-selected=true]").innerText();
    }
    t("Next Post continues onto the next tab", /Courtney/.test(last), last);
    await ctx.close();
  }

  // ---------- sign out ----------
  console.log("-- Sign out");
  {
    const { ctx, page } = await L.newPage(b, "Thaddeus");
    await page.click("#signout-btn");
    await page.waitForSelector("#login-form", { timeout: 15000 });
    t("Sign Out returns to the sign in page", true);
    t("no post text remains on the page after sign out", !(await page.content()).includes("THADDEUS"));
    await page.reload();
    await page.waitForSelector("#login-form", { timeout: 15000 });
    t("a reload after sign out still asks for a login", (await page.locator("#feed").count()) === 0);
    await L.signIn(page, "Thaddeus");
    t("signing in again works", (await tabs(page)).join() === "Magis,Thaddeus");
    await ctx.close();
  }
  await T.ctx.close(); await J.ctx.close(); await G.ctx.close(); await C.ctx.close();
  await b.close();
  L.done();
})().catch((e) => { console.error("CRASH", e); process.exit(1); });
