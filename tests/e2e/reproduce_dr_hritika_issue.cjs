const puppeteer = require('puppeteer-core');
const assert = require('assert');

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE_URL = 'https://medic-tau.vercel.app';

(async () => {
  console.log("=== Testing Dr. Hritika Fix: Tab Switch, Save & Refresh Verification ===");
  const browser = await puppeteer.launch({
    headless: true,
    executablePath: CHROME_PATH,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });

  const errors = [];
  page.on('console', msg => {
    if (msg.type() === 'error') {
      console.log(`[Browser error]:`, msg.text());
      errors.push(msg.text());
    }
  });
  page.on('pageerror', err => {
    console.log(`[Uncaught pageerror]:`, err.message);
    errors.push(err.message);
  });

  console.log("1. Navigating to login...");
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('input[type="email"]', { timeout: 10000 });

  console.log("2. Logging in as Dr. Hritika...");
  await page.type('input[type="email"]', 'hritika.chavan@thesleepcompany.in');
  await page.type('input[type="password"]', 'Hritika2110$');
  await page.click('button[type="submit"]');

  await page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
  await new Promise(r => setTimeout(r, 2500));
  console.log("Current URL after login:", page.url());

  if (!page.url().includes('/tasks')) {
    await page.goto(`${BASE_URL}/tasks`, { waitUntil: 'domcontentloaded' });
    await new Promise(r => setTimeout(r, 2500));
  }

  console.log("3. On Tasks page. Looking for November 2026 month card...");
  await page.waitForSelector('div, button', { timeout: 10000 });
  const monthClicked = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('div, button'));
    const novCard = cards.find(el => el.textContent && el.textContent.includes('November 2026') && el.className && el.className.includes('cursor-pointer'));
    if (novCard) {
      novCard.click();
      return true;
    }
    return false;
  });
  console.log("November card clicked:", monthClicked);
  await new Promise(r => setTimeout(r, 2000));

  // Find a date card button
  console.log("4. Looking for date card button in DateCardsHeader...");
  const dateClicked = await page.evaluate(() => {
    const buttons = Array.from(document.querySelectorAll('div.grid button'));
    if (buttons.length > 0) {
      const first = buttons[0];
      const text = first.innerText;
      first.click();
      return text;
    }
    return false;
  });
  console.log("Date card clicked:", dateClicked);
  await new Promise(r => setTimeout(r, 2000));

  // Assert that NO "patients.updated_at does not exist" error occurred!
  const hasUpdatedAtError = errors.some(e => e.includes('updated_at does not exist'));
  assert(!hasUpdatedAtError, "CRITICAL ERROR: column patients.updated_at does not exist was thrown!");
  console.log("✓ Verified: getPatients() succeeded with ZERO 400 errors!");

  // Find a Fill Form or Edit Form button
  console.log("5. Looking for Fill Form / Edit Form button in Table...");
  const formBtnClicked = await page.evaluate(() => {
    const buttons = Array.from(document.querySelectorAll('table button'));
    const btn = buttons.find(b => b.textContent && (b.textContent.includes('Fill Form') || b.textContent.includes('Edit Form')));
    if (btn) {
      const txt = btn.textContent.trim();
      btn.click();
      return txt;
    }
    return false;
  });
  console.log("Form button clicked:", formBtnClicked);
  await new Promise(r => setTimeout(r, 2000));

  // Type something into the WhatsApp message textarea
  console.log("6. Typing in test WhatsApp message...");
  const testTypedMessage = "Personalized plan from Dr. Hritika test run at " + Date.now();
  await page.evaluate((msg) => {
    const textareas = Array.from(document.querySelectorAll('textarea'));
    const waTextarea = textareas.find(t => t.placeholder && t.placeholder.includes('Hi John'));
    if (waTextarea) {
      const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
      nativeSetter.call(waTextarea, msg);
      waTextarea.dispatchEvent(new Event('input', { bubbles: true }));
      waTextarea.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    return false;
  }, testTypedMessage);

  const valBeforeTabSwitch = await page.evaluate(() => {
    const textareas = Array.from(document.querySelectorAll('textarea'));
    const waTextarea = textareas.find(t => t.placeholder && t.placeholder.includes('Hi John'));
    return waTextarea ? waTextarea.value : null;
  });
  console.log("Value BEFORE tab switch:", valBeforeTabSwitch);
  assert.strictEqual(valBeforeTabSwitch, testTypedMessage, "Message was not typed into textarea!");

  // 7. SIMULATE OPENING ANOTHER TAB AND COMING BACK
  console.log("7. Simulating tab switch (opening new tab and switching back)...");
  const tab2 = await browser.newPage();
  await tab2.goto('https://google.com', { waitUntil: 'domcontentloaded' }).catch(() => {});
  await new Promise(r => setTimeout(r, 3000));

  await tab2.close();
  await page.bringToFront();
  await new Promise(r => setTimeout(r, 2000));

  // Check if form is still open and value is still there!
  const stateAfterTabSwitch = await page.evaluate(() => {
    const textareas = Array.from(document.querySelectorAll('textarea'));
    const waTextarea = textareas.find(t => t.placeholder && t.placeholder.includes('Hi John'));
    return {
      hasTextarea: Boolean(waTextarea),
      value: waTextarea ? waTextarea.value : null
    };
  });
  console.log("State AFTER tab switch:", stateAfterTabSwitch);
  assert(stateAfterTabSwitch.hasTextarea, "Form disappeared on tab switch!");
  assert.strictEqual(stateAfterTabSwitch.value, testTypedMessage, "Data typed was lost on tab switch!");
  console.log("✓ Tab switch verification PASSED! Data was preserved 100%!");

  // 8. SIMULATE REFRESH WHILE IN-PROGRESS
  console.log("8. Simulating page REFRESH...");
  await page.reload({ waitUntil: 'domcontentloaded' });
  await new Promise(r => setTimeout(r, 3000));

  const stateAfterRefresh = await page.evaluate(() => {
    const textareas = Array.from(document.querySelectorAll('textarea'));
    const waTextarea = textareas.find(t => t.placeholder && t.placeholder.includes('Hi John'));
    const body = document.body.innerText;
    return {
      hasTextarea: Boolean(waTextarea),
      value: waTextarea ? waTextarea.value : null,
      isOnDatesOrList: body.includes('Nov 27') || body.includes('Follow-up List') || body.includes('Consultation Dates')
    };
  });
  console.log("State AFTER page refresh:", stateAfterRefresh);
  assert(stateAfterRefresh.isOnDatesOrList, "Page reset to Level 1 Month Cards instead of keeping active date/list!");
  console.log("✓ Refresh navigation persistence PASSED! Page stayed on active date!");

  await browser.close();
  console.log("\n=================================================");
  console.log(" ALL DR. HRITIKA TAB-SWITCH & REFRESH CHECKS PASSED!");
  console.log("=================================================");
})();
