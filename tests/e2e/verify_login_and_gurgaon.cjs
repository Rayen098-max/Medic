const assert = require('assert');
const puppeteer = require('puppeteer-core');

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE_URL = 'https://medic-tau.vercel.app';

const LOGINS_TO_TEST = [
  { label: 'Hritika (Existing Mumbai Physio)', email: 'hritika.chavan@thesleepcompany.in', pw: 'Hritika2110$' },
  { label: 'Sneha (New Gurgaon Physio)', email: 'sneha.sharma@thesleepcompany.in', pw: 'Medic@2026!' },
  { label: 'Komal (New Gurgaon Physio)', email: 'komal.kumari@thesleepcompany.in', pw: 'Medic@2026!' },
  { label: 'Saanvi (New Gurgaon Physio)', email: 'saanvi.saini@thesleepcompany.in', pw: 'Medic@2026!' },
  { label: 'Shubhanka (New Gurgaon Physio)', email: 'shubhanka.dutta@thesleepcompany.in', pw: 'Medic@2026!' },
];

(async () => {
  // Poll Vercel until latest deployment serves sb_publishable_ in its JS bundle
  console.log('Waiting for Vercel deployment with sb_publishable_ key...');
  for (let i = 0; i < 20; i++) {
    const html = await fetch(`${BASE_URL}/login?t=${Date.now()}`).then(r => r.text());
    const m = html.match(/assets\/(index-[a-zA-Z0-9_-]+\.js)/);
    if (m) {
      const js = await fetch(`${BASE_URL}/assets/${m[1]}`).then(r => r.text());
      if (js.includes('sb_publishable_')) {
        console.log(`✓ Live bundle ${m[1]} contains sb_publishable_ key!`);
        break;
      }
      console.log(`Attempt ${i + 1}: ${m[1]} still has old key, waiting 5s...`);
    }
    await new Promise(r => setTimeout(r, 5000));
  }

  const browser = await puppeteer.launch({
    headless: true,
    executablePath: CHROME_PATH,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const results = [];
  try {
    for (const acc of LOGINS_TO_TEST) {
      const ctx = await browser.createBrowserContext();
      const page = await ctx.newPage();
      await page.setViewport({ width: 1280, height: 800 });

      const errors = [];
      page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
      page.on('pageerror', err => errors.push(err.message));

      await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('input[type="email"]', { timeout: 10000 });
      await page.type('input[type="email"]', acc.email);
      await page.type('input[type="password"]', acc.pw);
      await page.click('button[type="submit"]');

      await page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
      await new Promise(r => setTimeout(r, 3500));

      const url = page.url();
      const bodyText = await page.evaluate(() => document.body.innerText);
      const hasLegacyError = bodyText.includes('Legacy API keys are disabled');
      assert(!hasLegacyError, `${acc.email}: Still seeing "Legacy API keys are disabled"!`);
      assert(url.includes('/tasks') || url.includes('/setup-password'), `${acc.email}: Expected redirect to /tasks or /setup-password, got ${url}`);

      results.push({ label: acc.label, email: acc.email, url, consoleErrors: errors.length, status: 'PASS' });
      await ctx.close();
    }
  } finally {
    await browser.close();
  }

  console.table(results);
})();
