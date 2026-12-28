const { test, expect } = require("@playwright/test");
const { makeDeck } = require("../backend/test/helpers");

// Fake Web Speech API: window.__say("...") delivers a final transcript to live recognisers.
async function fakeSpeech(page) {
  await page.addInitScript(() => {
    window.__live = new Set();
    window.webkitSpeechRecognition = class {
      start() { window.__live.add(this); this.onstart?.(); }
      stop() { if (window.__live.delete(this)) setTimeout(() => this.onend?.(), 0); }
    };
    delete window.SpeechRecognition;
    window.__say = text => {
      for (const r of window.__live) {
        r.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] });
      }
    };
  });
}

async function enterRoom(page, fillers) {
  const deck = await makeDeck([
    { file: "slide2.xml", title: "Welcome", notes: "Thank the sponsors" },
    { file: "slide1.xml", title: "Results" },
  ]);
  await page.goto("/");
  await page.setInputFiles('input[type="file"]', { name: "talk.pptx", mimeType: "application/octet-stream", buffer: deck });
  await expect(page.getByText("2 slides ready")).toBeVisible();
  await page.getByLabel("Your Name").fill("Ana");
  await page.getByLabel("Speech language").selectOption("en-GB");
  if (fillers) await page.getByLabel(/Filler words/).fill(fillers);
  await page.getByRole("button", { name: /Enter Meeting Room/ }).click();
  await page.getByRole("button", { name: /Start Meeting/ }).click();
}

test("rehearse, get a report, and chat with the coach", async ({ page, request }) => {
  await fakeSpeech(page);
  await page.clock.install();
  await enterRoom(page, "um, banana");

  await expect(page.getByText("Welcome").first()).toBeVisible();
  await page.evaluate(() => window.__say("um hello banana everyone"));
  await expect(page.locator(".fmark")).toHaveText(["um", "banana"]);

  await page.clock.runFor(11_000);
  await page.getByRole("button", { name: /Next/ }).click();
  await page.evaluate(() => window.__say("these are the results"));
  await page.clock.runFor(11_000);
  await page.getByRole("button", { name: /Analyse/ }).click();

  await expect(page).toHaveURL(/\/report$/);
  await expect(page.getByText("Clear structure, rushed ending.")).toBeVisible();
  expect(await page.evaluate(() => window.__live.size)).toBe(0); // microphone released

  const sent = (await (await request.get("http://127.0.0.1:4801/__requests")).json()).at(-1);
  expect(sent.key).toBe("e2e-key");
  expect(sent.prompt).toContain("Thank the sponsors");
  expect(sent.prompt.indexOf("Welcome")).toBeLessThan(sent.prompt.indexOf("Results"));
  expect(sent.prompt).toContain('"banana": 1');

  const chat = page.getByPlaceholder(/Ask your coach/);
  for (const q of ["How do I end?", "How do I start?"]) {
    await chat.fill(q);
    await chat.press("Enter");
    await expect(page.getByText("Coach says: practise the ending.").last()).toBeVisible();
  }
  await expect(page.getByPlaceholder("Chat limit reached")).toBeDisabled();
});

test("a failed analysis shows the error and can be retried without re-presenting", async ({ page, request }) => {
  await fakeSpeech(page);
  await page.clock.install();
  await enterRoom(page);
  await page.evaluate(() => window.__say("hello there"));
  await page.clock.runFor(11_000);
  await page.getByRole("button", { name: /Next/ }).click();
  await page.evaluate(() => window.__say("closing words"));
  await page.clock.runFor(11_000);

  await request.post("http://127.0.0.1:4801/__fail");
  await page.getByRole("button", { name: /Analyse/ }).click();
  await expect(page.getByRole("alert")).toContainText("overloaded");
  await request.post("http://127.0.0.1:4801/__recover");
  await page.getByRole("button", { name: "Retry analysis" }).click();
  await expect(page).toHaveURL(/\/report$/);
});

test("rejects .ppt files with a clear message", async ({ page }) => {
  await fakeSpeech(page);
  await page.goto("/");
  await page.setInputFiles('input[type="file"]', { name: "old.ppt", mimeType: "application/vnd.ms-powerpoint", buffer: Buffer.from("x") });
  await expect(page.getByRole("alert")).toContainText("Only .pptx");
});

test("report page without a session redirects home", async ({ page }) => {
  await page.goto("/report");
  await expect(page).toHaveURL(/\/$/);
});
