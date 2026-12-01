/**
 * Task 4 Verification:
 * 1. Inject temporary 2026-12-02 and 2027-01-02 rows for test physio (dummy.physio@medic.local),
 *    verify December 2026 and January 2027 appear dynamically (newest first) on the live site,
 *    then delete the temporary rows.
 * 2. Verify stale sessionStorage (non-existent month) recovers gracefully across 3 physios.
 * 3. Verify cross-physio sessionStorage is cleared when a different physio logs in.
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

const TEST_PHYSIO = {
  name: 'Dummy',
  email: 'dummy.physio@medic.local',
  physio_id: 'ab6435bb-f948-4d2c-978a-56c3568dfc65',
};

const REAL_PHYSIOS = [
  { name: 'Hritika', email: 'hritika.chavan@thesleepcompany.in', physio_id: 'df3cf918-2e16-4be4-af83-57d17501b646' },
  { name: 'Aishwarya', email: 'aishwarya.panchal@thesleepcompany.in', physio_id: '272e746c-eff9-4900-a846-d0f668ef628f' },
  { name: 'Dipti', email: 'dipti.mestry@thesleepcompany.in', physio_id: 'f6b905a4-0c6f-40fb-8556-3c8ce718d59d' },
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

(async () => {
  const tempIds = [
    `TEST_DEC_${Date.now()}`,
    `TEST_JAN27_${Date.now()}`
  ];

  // Insert 2026-12-02 and 2027-01-02 test rows for dummy physio
  const insertRes = await fetch(`${SUPABASE_URL}/rest/v1/tracker_tasks`, {
    method: 'POST',
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify([
      {
        id: tempIds[0],
        physio_id: TEST_PHYSIO.physio_id,
        physio_name: 'DummyTest',
        customer_name: 'Dec Test Patient',
        customer_phone: '9999912345',
        consult_date: '2026-12-02',
        session_done: 'Yes',
        is_deleted: false
      },
      {
        id: tempIds[1],
        physio_id: TEST_PHYSIO.physio_id,
        physio_name: 'DummyTest',
        customer_name: 'Jan 2027 Test Patient',
        customer_phone: '9999912346',
        consult_date: '2027-01-02',
        session_done: 'Yes',
        is_deleted: false
      }
    ])
  });
  assert(insertRes.ok, `Failed to insert test Dec/Jan rows: ${insertRes.status}`);
  console.log('✓ Inserted temporary 2026-12-02 and 2027-01-02 test rows for dummy physio');

  const browser = await puppeteer.launch({
    headless: true,
    executablePath: CHROME_PATH,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  try {
    // 1. Check December 2026 and January 2027 appear dynamically, newest first
    const dummySession = await mintSessionForEmail(TEST_PHYSIO.email);
    const ctx1 = await browser.createBrowserContext();
    const page1 = await ctx1.newPage();
    await page1.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
    await page1.evaluate((k, s) => {
      localStorage.clear();
      sessionStorage.clear();
      localStorage.setItem(k, JSON.stringify(s));
    }, STORAGE_KEY, dummySession);
    await page1.goto(`${BASE_URL}/tasks`, { waitUntil: 'domcontentloaded' });
    await new Promise(r => setTimeout(r, 4000));

    const monthCards = await page1.evaluate(() => {
      const txt = document.body.innerText;
      const janIdx = txt.indexOf('January 2027');
      const decIdx = txt.indexOf('December 2026');
      return { hasJan2027: janIdx !== -1, hasDec2026: decIdx !== -1, janBeforeDec: janIdx !== -1 && decIdx !== -1 && janIdx < decIdx };
    });
    console.log('Dynamic Month Cards Check (Dummy Physio):', monthCards);
    assert(monthCards.hasDec2026, 'December 2026 card did not appear dynamically!');
    assert(monthCards.hasJan2027, 'January 2027 card did not appear dynamically!');
    assert(monthCards.janBeforeDec, 'January 2027 should appear before December 2026 (newest first)!');
    await ctx1.close();
    console.log('✓ Dynamic December 2026 & January 2027 month cards verified (newest first)!');

    // 2. Check stale sessionStorage + cross-physio sessionStorage across 3 real physios
    for (const physio of REAL_PHYSIOS) {
      const session = await mintSessionForEmail(physio.email);
      const ctx = await browser.createBrowserContext();
      const page = await ctx.newPage();

      await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
      await page.evaluate((k, s) => {
        localStorage.clear();
        sessionStorage.clear();
        localStorage.setItem(k, JSON.stringify(s));
        // Inject stale non-existent month & wrong owner
        sessionStorage.setItem('medic_tasks_owner_id', 'other-physio-id');
        sessionStorage.setItem('medic_tasks_view_mode', 'dates');
        sessionStorage.setItem('medic_tasks_selected_month', '2099-01');
        sessionStorage.setItem('medic_tasks_selected_date', '2099-01-01');
      }, STORAGE_KEY, session);

      await page.goto(`${BASE_URL}/tasks`, { waitUntil: 'domcontentloaded' });
      await new Promise(r => setTimeout(r, 4000));

      const recovered = await page.evaluate((expectedOwner) => {
        return {
          showsSelectMonth: document.body.innerText.includes('Select Month'),
          ownerId: sessionStorage.getItem('medic_tasks_owner_id'),
          viewMode: sessionStorage.getItem('medic_tasks_view_mode'),
          selectedMonth: sessionStorage.getItem('medic_tasks_selected_month')
        };
      }, physio.physio_id);

      assert(recovered.showsSelectMonth, `${physio.name} did not recover to Select Month!`);
      assert.strictEqual(recovered.ownerId, physio.physio_id, `${physio.name} ownerId not updated!`);
      assert(!recovered.selectedMonth, `${physio.name} stale selectedMonth not cleared!`);
      console.log(`✓ ${physio.name}: stale/cross-physio sessionStorage recovered cleanly to Select Month`);
      await ctx.close();
    }
  } finally {
    await browser.close();
    // Clean up temporary test rows
    for (const id of tempIds) {
      await fetch(`${SUPABASE_URL}/rest/v1/tracker_tasks?id=eq.${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` }
      });
    }
    console.log('✓ Cleaned up temporary 2026-12-02 and 2027-01-02 test rows');
  }
})();
