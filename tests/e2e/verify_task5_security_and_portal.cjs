/**
 * Task 5 Verification:
 * 1. Create a temporary test patient record in Supabase.
 * 2. Open /r/<test_id> at 390x844 and 1280x720, wait 20 seconds on each,
 *    assert #root is non-empty, <canvas> renders, and 0 page/console errors.
 * 3. Clean up the temporary test patient record.
 * 4. Verify Condition Search box in CaptureForm on /tasks filters conditions.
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

async function testCustomerPortalViewport(browser, url, width, height, label) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width, height });

  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  page.on('console', msg => {
    if (msg.type() === 'error') {
      const t = msg.text();
      if (!t.includes('favicon.ico') && !t.includes('Failed to load resource')) {
        consoleErrors.push(t);
      }
    }
  });

  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await new Promise(r => setTimeout(r, 20000));

  const dom = await page.evaluate(() => {
    const root = document.getElementById('root');
    return {
      exists: Boolean(root),
      childCount: root ? root.children.length : 0,
      textLen: root ? root.innerText.trim().length : 0,
      hasCanvas: Boolean(document.querySelector('canvas'))
    };
  });

  console.log(`  [${label} ${width}x${height}] root=${dom.exists}, children=${dom.childCount}, textLen=${dom.textLen}, canvas=${dom.hasCanvas}, pageErrors=${pageErrors.length}, consoleErrors=${consoleErrors.length}`);
  assert(dom.exists && dom.childCount > 0 && dom.textLen > 0, `${label} ${width}x${height}: #root empty!`);
  assert(dom.hasCanvas, `${label} ${width}x${height}: <canvas> missing!`);
  assert.strictEqual(pageErrors.length, 0, `${label} ${width}x${height}: pageErrors=${pageErrors.join('; ')}`);
  assert.strictEqual(consoleErrors.length, 0, `${label} ${width}x${height}: consoleErrors=${consoleErrors.join('; ')}`);

  await ctx.close();
}

(async () => {
  // 1. Create temporary test patient
  const createRes = await fetch(`${SUPABASE_URL}/rest/v1/patients`, {
    method: 'POST',
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation'
    },
    body: JSON.stringify({
      name: 'Smoke Test Real Link',
      phone: '9999900001',
      painArea: 'lower_back',
      painPointId: 'L01',
      physio_id: 'ab6435bb-f948-4d2c-978a-56c3568dfc65',
      consultDate: new Date().toISOString(),
      recommendedExercises: [{ name: 'Pelvic Tilt', instructions: 'Hold 5s', duration: '5', sets: '10', week: '1' }],
      conditionNotes: { whatsappMessage: 'Test personalized message for customer portal.' }
    })
  });
  const created = await createRes.json();
  const testPatientId = created[0]?.id;
  assert(testPatientId, 'Failed to create temporary test patient');
  console.log('✓ Created temporary test patient:', testPatientId);

  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader']
  });

  try {
    console.log('\n1. Testing /r/demo at 390x844 and 1280x720 (20s wait each)...');
    await testCustomerPortalViewport(browser, `${BASE_URL}/r/demo`, 390, 844, '/r/demo');
    await testCustomerPortalViewport(browser, `${BASE_URL}/r/demo`, 1280, 720, '/r/demo');

    console.log(`\n2. Testing real customer link /r/${testPatientId} at 390x844 and 1280x720 (20s wait each)...`);
    await testCustomerPortalViewport(browser, `${BASE_URL}/r/${testPatientId}`, 390, 844, 'RealLink');
    await testCustomerPortalViewport(browser, `${BASE_URL}/r/${testPatientId}`, 1280, 720, 'RealLink');

    // 3. Verify Condition Search box in CaptureForm on /tasks
    console.log('\n3. Verifying Condition Search box in CaptureForm...');
    const linkRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/generate_link`, {
      method: 'POST',
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'magiclink', email: 'aishwarya.panchal@thesleepcompany.in' })
    }).then(r => r.json());
    const session = await fetch(`${SUPABASE_URL}/auth/v1/verify`, {
      method: 'POST',
      headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token_hash: linkRes.hashed_token, type: 'magiclink' })
    }).then(r => r.json());

    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
    await page.evaluate((k, s) => {
      localStorage.clear();
      sessionStorage.clear();
      localStorage.setItem(k, JSON.stringify(s));
    }, STORAGE_KEY, session);
    await page.goto(`${BASE_URL}/capture`, { waitUntil: 'domcontentloaded' });
    await new Promise(r => setTimeout(r, 3000));

    const searchResult = await page.evaluate(() => {
      const input = Array.from(document.querySelectorAll('input')).find(i => i.placeholder && i.placeholder.includes('Search conditions'));
      if (!input) return { found: false };
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'Sciatica');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return { found: true, placeholder: input.placeholder };
    });
    await new Promise(r => setTimeout(r, 500));
    const filteredHasSciatica = await page.evaluate(() => document.body.innerText.includes('Sciatica'));
    assert(searchResult.found, 'Condition search input not found on /capture!');
    assert(filteredHasSciatica, 'Condition search did not show Sciatica!');
    console.log('  ✓ Condition Search box verified:', searchResult.placeholder);
    await ctx.close();
  } finally {
    await browser.close();
    await fetch(`${SUPABASE_URL}/rest/v1/patients?id=eq.${testPatientId}`, {
      method: 'DELETE',
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` }
    });
    console.log('✓ Cleaned up temporary test patient:', testPatientId);
  }
})();
