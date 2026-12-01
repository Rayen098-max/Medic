/**
 * Parameterized E2E verification for ALL physios (Rule 0):
 * Usage:
 *   node tests/e2e/verify_all_physios_persistence.cjs --email=aishwarya.panchal@thesleepcompany.in
 *   node tests/e2e/verify_all_physios_persistence.cjs --all
 *
 * Uses SUPABASE_SERVICE_ROLE_KEY from .env/.env.local to mint a genuine Supabase
 * auth session (via admin.generateLink + verify) for any physio login without
 * hardcoding or resetting any physio's password.
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const puppeteer = require('puppeteer-core');

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE_URL = process.env.MEDIC_URL || 'https://medic-tau.vercel.app';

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
const STORAGE_KEY = 'sb-bkifvxbtisntaewelsng-auth-token';

const ALL_PHYSIO_TABS = [
  { name: 'Gursheen', email: 'gursheen.kaur@thesleepcompany.in', physio_id: '3910311c-199a-404d-9019-e522dafbf933' },
  { name: 'Dipti', email: 'dipti.mestry@thesleepcompany.in', physio_id: 'f6b905a4-0c6f-40fb-8556-3c8ce718d59d' },
  { name: 'Aishwarya', email: 'aishwarya.panchal@thesleepcompany.in', physio_id: '272e746c-eff9-4900-a846-d0f668ef628f' },
  { name: 'Rutuja', email: 'rutuja.tulaskar@thesleepcompany.in', physio_id: '73088240-d78a-4010-9dbb-b1ae57754fd4' },
  { name: 'Pooja', email: 'pooja.seema@thesleepcompany.in', physio_id: '416c3316-2885-4268-b4b0-544b2b3dc69c' },
  { name: 'Kritika', email: 'kritika.gawand@thesleepcompany.in', physio_id: 'c64339d0-eb42-4fd7-9f2b-c4752e4634f8' },
  { name: 'Hritika', email: 'hritika.chavan@thesleepcompany.in', physio_id: 'df3cf918-2e16-4be4-af83-57d17501b646' },
];

async function mintSessionForEmail(email) {
  const linkRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/generate_link`, {
    method: 'POST',
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'magiclink', email })
  });
  const linkData = await linkRes.json();
  if (!linkData.hashed_token) {
    throw new Error(`Failed to generate magiclink for ${email}: ${JSON.stringify(linkData)}`);
  }
  const verifyRes = await fetch(`${SUPABASE_URL}/auth/v1/verify`, {
    method: 'POST',
    headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ token_hash: linkData.hashed_token, type: 'magiclink' })
  });
  const session = await verifyRes.json();
  if (!session.access_token) {
    throw new Error(`Failed to verify session for ${email}: ${JSON.stringify(session)}`);
  }
  return session;
}

async function findLatestSavedFormForPhysio(physioId) {
  // Find a patient in the rolling 3-month window that is linked to an attended tracker_task with a valid ISO date
  const d = new Date();
  d.setMonth(d.getMonth() - 2);
  const startDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/tracker_tasks?select=id,consult_date,customer_name,customer_phone,patient_id&physio_id=eq.${physioId}&session_done=eq.Yes&is_deleted=eq.false&patient_id=not.is.null&consult_date=gte.${startDate}&order=consult_date.desc&limit=20`,
    { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } }
  );
  const rows = await res.json();
  if (Array.isArray(rows)) {
    const valid = rows.find(r => /^\d{4}-\d{2}-\d{2}$/.test(String(r.consult_date || '')));
    if (valid) return valid;
  }
  return null;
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

async function verifyPhysio(browser, physio) {
  console.log(`\n--------------------------------------------------`);
  console.log(`Testing physio: ${physio.name} (${physio.email})`);
  const savedTask = await findLatestSavedFormForPhysio(physio.physio_id);
  if (!savedTask) {
    console.log(`  [INFO] No linked tracker_task with patient_id found in Supabase for ${physio.name}. Skipping UI saved-form test.`);
    return { physio: physio.name, status: 'NO_SAVED_LINKED_TASK' };
  }

  const { monthName, dateLabel } = formatDisplayDate(savedTask.consult_date);
  console.log(`  Target saved form: ${savedTask.customer_name} on ${savedTask.consult_date} (${monthName} -> ${dateLabel}), patient_id=${savedTask.patient_id}`);

  const session = await mintSessionForEmail(physio.email);

  // Fresh incognito-like context (second device / fresh cache)
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: 1280, height: 800 });

  const consoleErrors = [];
  const http400s = [];
  page.on('console', msg => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', err => consoleErrors.push(err.message));
  page.on('response', res => {
    if (res.status() >= 400 && res.url().includes('supabase.co')) {
      http400s.push(`${res.status()} ${res.url()}`);
    }
  });

  // Inject session into localStorage on origin before navigating to /tasks
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
  await page.evaluate((k, s) => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem(k, JSON.stringify(s));
  }, STORAGE_KEY, session);

  await page.goto(`${BASE_URL}/tasks`, { waitUntil: 'domcontentloaded' });
  await new Promise(r => setTimeout(r, 4000));

  // Click target month
  const monthClicked = await page.evaluate((mName) => {
    const cards = Array.from(document.querySelectorAll('div, button'));
    const card = cards.find(el => el.textContent && el.textContent.includes(mName) && el.className && el.className.includes('cursor-pointer'));
    if (card) { card.click(); return true; }
    return false;
  }, monthName);
  assert(monthClicked, `Month card "${monthName}" not found for ${physio.name}`);
  await new Promise(r => setTimeout(r, 1500));

  // Click target date
  const dateClicked = await page.evaluate((dLabel) => {
    const buttons = Array.from(document.querySelectorAll('div.grid button'));
    const btn = buttons.find(b => b.innerText && b.innerText.includes(dLabel));
    if (btn) { btn.click(); return true; }
    return false;
  }, dateLabel);
  assert(dateClicked, `Date card "${dateLabel}" not found for ${physio.name}`);
  await new Promise(r => setTimeout(r, 2500));

  // Verify Edit Form (not Fill Form) for the saved customer
  const editResult = await page.evaluate((custName) => {
    const rows = Array.from(document.querySelectorAll('table tbody tr'));
    const row = rows.find(r => r.innerText && r.innerText.includes(custName));
    if (!row) return { found: false };
    const btn = Array.from(row.querySelectorAll('button')).find(b => b.innerText.includes('Edit Form') || b.innerText.includes('Fill Form'));
    if (!btn) return { found: true, btnText: null };
    const text = btn.innerText.trim();
    btn.click();
    return { found: true, btnText: text };
  }, savedTask.customer_name);

  assert(editResult.found, `Customer "${savedTask.customer_name}" not found in table on ${dateLabel}`);
  assert.strictEqual(editResult.btnText, 'Edit Form', `Expected "Edit Form" but got "${editResult.btnText}" for ${savedTask.customer_name}`);
  await new Promise(r => setTimeout(r, 2000));

  // Type draft edit in WhatsApp message textarea
  const testDraft = `Draft check for ${physio.name} ${Date.now()}`;
  const typed = await page.evaluate((msg) => {
    const ta = Array.from(document.querySelectorAll('textarea')).find(t => t.placeholder && t.placeholder.includes('Hi John'));
    if (!ta) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, msg);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }, testDraft);
  assert(typed, `Could not find WhatsApp textarea in Edit Form for ${physio.name}`);

  // Simulate tab switch
  const tab2 = await context.newPage();
  await tab2.goto('about:blank');
  await new Promise(r => setTimeout(r, 1500));
  await tab2.close();
  await page.bringToFront();
  await new Promise(r => setTimeout(r, 1500));

  const afterTab = await page.evaluate(() => {
    const ta = Array.from(document.querySelectorAll('textarea')).find(t => t.placeholder && t.placeholder.includes('Hi John'));
    return ta ? ta.value : null;
  });
  assert.strictEqual(afterTab, testDraft, `Draft lost after tab switch for ${physio.name}`);

  // Simulate full page refresh
  await page.reload({ waitUntil: 'domcontentloaded' });
  await new Promise(r => setTimeout(r, 4000));

  const afterRefresh = await page.evaluate(() => {
    const ta = Array.from(document.querySelectorAll('textarea')).find(t => t.placeholder && t.placeholder.includes('Hi John'));
    return {
      taValue: ta ? ta.value : null,
      hasEditOrClose: document.body.innerText.includes('Close Form') || document.body.innerText.includes('Edit Form')
    };
  });
  assert.strictEqual(afterRefresh.taValue, testDraft, `Draft lost after page refresh for ${physio.name}`);
  assert(afterRefresh.hasEditOrClose, `Edit/Close Form not preserved after refresh for ${physio.name}`);

  assert.strictEqual(http400s.length, 0, `HTTP 400+ errors from Supabase for ${physio.name}: ${http400s.join(', ')}`);
  assert.strictEqual(consoleErrors.length, 0, `Console errors for ${physio.name}: ${consoleErrors.join(', ')}`);

  await context.close();
  console.log(`  [PASS] ${physio.name}: 0 HTTP 400s, 0 console errors, Edit Form shown on fresh cache, draft kept across tab switch & refresh.`);
  return { physio: physio.name, status: 'PASS', date: savedTask.consult_date, customer: savedTask.customer_name };
}

(async () => {
  const args = process.argv.slice(2);
  const emailArg = args.find(a => a.startsWith('--email='))?.split('=')[1];
  const runAll = args.includes('--all') || !emailArg;

  const targets = runAll
    ? ALL_PHYSIO_TABS
    : ALL_PHYSIO_TABS.filter(p => p.email.toLowerCase() === emailArg.toLowerCase());

  if (targets.length === 0) {
    console.error(`No matching physio found for email=${emailArg}`);
    process.exit(1);
  }

  const browser = await puppeteer.launch({
    headless: true,
    executablePath: CHROME_PATH,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const results = [];
  let failedCount = 0;
  try {
    for (const physio of targets) {
      try {
        const res = await verifyPhysio(browser, physio);
        results.push(res);
      } catch (err) {
        failedCount++;
        console.error(`  [FAIL] ${physio.name}: ${err.message}`);
        results.push({ physio: physio.name, status: 'FAIL', error: err.message });
      }
    }
  } finally {
    await browser.close();
  }

  console.log('\n=== SUMMARY PER PHYSIO ===');
  console.table(results);
  if (failedCount > 0) process.exit(1);
})();
