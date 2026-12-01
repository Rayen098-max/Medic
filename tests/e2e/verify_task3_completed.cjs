/**
 * Task 3 Verification:
 * Verify that "Completed Follow-ups" row count equals "Forms Filled" in the header
 * on 3 dates each for 3 physios (Hritika, Aishwarya, Dipti) on the live site,
 * with zero duplicate phones and zero console errors.
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const puppeteer = require('puppeteer-core');

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE_URL = process.env.MEDIC_URL || 'https://medic-tau.vercel.app';
const STORAGE_KEY = 'sb-bkifvxbtisntaewelsng-auth-token';

let env = {};
for (const f of ['.env', '.env.local']) {
  const p = path.join(__dirname, '../..', f);
  if (fs.existsSync(p)) {
    fs.readFileSync(p, 'utf8').split('\n').forEach(line => {
      const idx = line.indexOf('=');
      if (idx > 0) env[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    });
  }
}

const SUPABASE_URL = env.VITE_SUPABASE_URL;
const ANON_KEY = env.VITE_SUPABASE_ANON_KEY;
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;

const TARGET_PHYSIOS = [
  { name: 'Hritika', email: 'hritika.chavan@thesleepcompany.in', dates: ['2026-11-01', '2026-11-17', '2026-11-20'] },
  { name: 'Aishwarya', email: 'aishwarya.panchal@thesleepcompany.in', dates: ['2026-11-19', '2026-11-20', '2026-11-22'] },
  { name: 'Dipti', email: 'dipti.mestry@thesleepcompany.in', dates: ['2026-11-03', '2026-11-20', '2026-11-21'] },
];

async function mintSessionForEmail(email) {
  const linkRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/generate_link`, {
    method: 'POST',
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'magiclink', email })
  });
  const linkData = await linkRes.json();
  const verifyRes = await fetch(`${SUPABASE_URL}/auth/v1/verify`, {
    method: 'POST',
    headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ token_hash: linkData.hashed_token, type: 'magiclink' })
  });
  return await verifyRes.json();
}

function formatDisplayDate(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const shortMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return {
    monthName: `${monthNames[dt.getMonth()]} ${y}`,
    dateLabel: `${shortMonths[dt.getMonth()]} ${d}`
  };
}

(async () => {
  const browser = await puppeteer.launch({
    headless: true,
    executablePath: CHROME_PATH,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const results = [];
  try {
    for (const physio of TARGET_PHYSIOS) {
      console.log(`\n=== Checking ${physio.name} ===`);
      const session = await mintSessionForEmail(physio.email);
      const context = await browser.createBrowserContext();
      const page = await context.newPage();
      await page.setViewport({ width: 1280, height: 800 });

      const consoleErrors = [];
      page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
      page.on('pageerror', err => consoleErrors.push(err.message));

      await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
      await page.evaluate((k, s) => {
        localStorage.clear();
        sessionStorage.clear();
        localStorage.setItem(k, JSON.stringify(s));
      }, STORAGE_KEY, session);
      await page.goto(`${BASE_URL}/tasks`, { waitUntil: 'domcontentloaded' });
      await new Promise(r => setTimeout(r, 4000));

      for (const isoDate of physio.dates) {
        const { monthName, dateLabel } = formatDisplayDate(isoDate);

        // Ensure on Months view
        const onMonths = await page.evaluate(() => document.body.innerText.includes('Select Month'));
        if (!onMonths) {
          await page.evaluate(() => {
            const btn = Array.from(document.querySelectorAll('button')).find(b => b.innerText.trim() === 'All Months');
            if (btn) btn.click();
          });
          await new Promise(r => setTimeout(r, 1000));
        }

        await page.evaluate((mName) => {
          const card = Array.from(document.querySelectorAll('div, button')).find(el => el.textContent && el.textContent.includes(mName) && el.className && el.className.includes('cursor-pointer'));
          if (card) card.click();
        }, monthName);
        await new Promise(r => setTimeout(r, 1200));

        await page.evaluate((dLabel) => {
          const btn = Array.from(document.querySelectorAll('div.grid button')).find(b => {
            if (!b.innerText) return false;
            return b.innerText.split('\n').map(l => l.trim()).includes(dLabel);
          });
          if (btn) btn.click();
        }, dateLabel);
        await new Promise(r => setTimeout(r, 1500));

        const check = await page.evaluate(() => {
          const bodyTxt = document.body.innerText;
          const fillMatch = bodyTxt.match(/(\d+)\s+Forms Filled/);
          const headerFilled = fillMatch ? Number(fillMatch[1]) : -1;

          const headings = Array.from(document.querySelectorAll('h3'));
          const compH3 = headings.find(h => h.innerText.trim() === 'Completed Follow-ups');
          let completedRows = 0;
          const phones = [];
          if (compH3 && compH3.parentElement) {
            const trs = Array.from(compH3.parentElement.querySelectorAll('tbody tr'));
            for (const tr of trs) {
              if (tr.innerText.includes('No completed follow-ups yet')) continue;
              completedRows++;
              const tds = tr.querySelectorAll('td');
              if (tds[1]) {
                const ph = tds[1].innerText.replace(/\D/g, '').slice(-10);
                if (ph) phones.push(ph);
              }
            }
          }
          const uniquePhones = new Set(phones);
          return {
            headerFilled,
            completedRows,
            duplicatePhones: phones.length - uniquePhones.size
          };
        });

        assert.strictEqual(check.completedRows, check.headerFilled, `${physio.name} ${isoDate}: completedRows (${check.completedRows}) !== headerFilled (${check.headerFilled})`);
        assert.strictEqual(check.duplicatePhones, 0, `${physio.name} ${isoDate}: found duplicate phones in Completed Follow-ups`);

        results.push({
          physio: physio.name,
          date: isoDate,
          headerFilled: check.headerFilled,
          completedRows: check.completedRows,
          duplicates: check.duplicatePhones,
          status: 'PASS'
        });

        await page.evaluate(() => {
          const btn = Array.from(document.querySelectorAll('button')).find(b => b.innerText.trim() === 'All Months');
          if (btn) btn.click();
        });
        await new Promise(r => setTimeout(r, 1000));
      }

      assert.strictEqual(consoleErrors.length, 0, `Console errors for ${physio.name}: ${consoleErrors.join(', ')}`);
      await context.close();
    }
  } finally {
    await browser.close();
  }

  console.log('\n=== TASK 3: COMPLETED FOLLOW-UPS VS FORMS FILLED ===');
  console.table(results);
})();
