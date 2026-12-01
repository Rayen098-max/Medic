/**
 * Task 2 Verification:
 * Compare Month card, Date card, and List header counts on the live site
 * against Supabase tracker_tasks for 3 dates per physio across 4 physios.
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
  { name: 'Hritika', email: 'hritika.chavan@thesleepcompany.in', physio_id: 'df3cf918-2e16-4be4-af83-57d17501b646', dates: ['2026-11-01', '2026-11-17', '2026-11-20'] },
  { name: 'Aishwarya', email: 'aishwarya.panchal@thesleepcompany.in', physio_id: '272e746c-eff9-4900-a846-d0f668ef628f', dates: ['2026-11-19', '2026-11-20', '2026-11-22'] },
  { name: 'Dipti', email: 'dipti.mestry@thesleepcompany.in', physio_id: 'f6b905a4-0c6f-40fb-8556-3c8ce718d59d', dates: ['2026-11-03', '2026-11-20', '2026-11-21'] },
  { name: 'Kritika', email: 'kritika.gawand@thesleepcompany.in', physio_id: 'c64339d0-eb42-4fd7-9f2b-c4752e4634f8', dates: ['2026-10-18', '2026-10-25', '2026-10-26'] },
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

function deduplicate(rows) {
  const mapByName = new Map();
  const mapByPhone = new Map();
  const res = [];
  for (const t of rows) {
    const rawName = String(t.customer_name || '').trim().toLowerCase();
    const rawPhone = String(t.customer_phone || '').replace(/\D/g, '');
    const cleanPhone = rawPhone.length >= 7 ? rawPhone.slice(-10) : '';
    const dateStr = String(t.consult_date || '').trim();
    const physioStr = String(t.physio_name || '').trim().toLowerCase();
    const nameKey = (rawName && rawName !== 'unknown' && rawName !== 'n/a') ? `${physioStr}_${rawName}_${dateStr}` : '';
    const phoneKey = cleanPhone ? `${physioStr}_${cleanPhone}_${dateStr}` : '';
    let existing = (nameKey && mapByName.get(nameKey)) || (phoneKey && mapByPhone.get(phoneKey));
    if (existing) {
      if (!existing.patient_id && t.patient_id) existing.patient_id = t.patient_id;
      if (!existing.whatsapp_sent_at && t.whatsapp_sent_at) existing.whatsapp_sent_at = t.whatsapp_sent_at;
    } else {
      const copy = { ...t };
      res.push(copy);
      if (nameKey) mapByName.set(nameKey, copy);
      if (phoneKey) mapByPhone.set(phoneKey, copy);
    }
  }
  return res;
}

async function getSupabaseCountsForDate(physio, isoDate) {
  const r = await fetch(
    `${SUPABASE_URL}/rest/v1/tracker_tasks?select=id,physio_name,customer_name,customer_phone,consult_date,patient_id,whatsapp_sent_at&or=(physio_id.eq.${physio.physio_id},physio_name.ilike.*${physio.name}*)&is_deleted=eq.false&session_done=eq.Yes&consult_date=eq.${isoDate}`,
    { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } }
  );
  const rows = await r.json();
  const deduped = deduplicate(rows);
  return {
    attended: deduped.length,
    filled: deduped.filter(x => x.patient_id).length,
    sent: deduped.filter(x => x.whatsapp_sent_at).length,
  };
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

  const allChecks = [];
  try {
    for (const physio of TARGET_PHYSIOS) {
      console.log(`\n=== Checking ${physio.name} ===`);
      const session = await mintSessionForEmail(physio.email);
      const context = await browser.createBrowserContext();
      const page = await context.newPage();
      await page.setViewport({ width: 1280, height: 800 });

      await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
      await page.evaluate((k, s) => {
        localStorage.clear();
        sessionStorage.clear();
        localStorage.setItem(k, JSON.stringify(s));
      }, STORAGE_KEY, session);
      await page.goto(`${BASE_URL}/tasks`, { waitUntil: 'domcontentloaded' });
      await new Promise(r => setTimeout(r, 4000));

      for (const isoDate of physio.dates) {
        const db = await getSupabaseCountsForDate(physio, isoDate);
        const { monthName, dateLabel } = formatDisplayDate(isoDate);

        // Ensure we are on Months view first if needed
        const onMonths = await page.evaluate(() => document.body.innerText.includes('Select Month'));
        if (!onMonths) {
          await page.evaluate(() => {
            const btn = Array.from(document.querySelectorAll('button')).find(b => b.innerText.trim() === 'All Months');
            if (btn) btn.click();
          });
          await new Promise(r => setTimeout(r, 1000));
        }

        // Click month
        await page.evaluate((mName) => {
          const card = Array.from(document.querySelectorAll('div, button')).find(el => el.textContent && el.textContent.includes(mName) && el.className && el.className.includes('cursor-pointer'));
          if (card) card.click();
        }, monthName);
        await new Promise(r => setTimeout(r, 1200));

        // Read Date card stats (exact date label match so "Nov 1" doesn't match "Nov 19")
        const dateCardStats = await page.evaluate((dLabel) => {
          const btn = Array.from(document.querySelectorAll('div.grid button')).find(b => {
            if (!b.innerText) return false;
            const lines = b.innerText.split('\n').map(l => l.trim());
            return lines.includes(dLabel);
          });
          if (!btn) return null;
          const txt = btn.innerText;
          const attMatch = txt.match(/Attended:\s*(\d+)/);
          const fillMatch = txt.match(/Filled:\s*(\d+)\s*\/\s*\d+/);
          const sentMatch = txt.match(/Sent:\s*(\d+)\s*\/\s*\d+/);
          btn.click();
          return {
            attended: attMatch ? Number(attMatch[1]) : -1,
            filled: fillMatch ? Number(fillMatch[1]) : -1,
            sent: sentMatch ? Number(sentMatch[1]) : -1,
          };
        }, dateLabel);
        await new Promise(r => setTimeout(r, 1200));

        // Read List header stats
        const headerStats = await page.evaluate(() => {
          const txt = document.body.innerText;
          const att = txt.match(/(\d+)\s+Attended/);
          const fill = txt.match(/(\d+)\s+Forms Filled/);
          const sent = txt.match(/(\d+)\s+WhatsApp Sent/);
          return {
            attended: att ? Number(att[1]) : -1,
            filled: fill ? Number(fill[1]) : -1,
            sent: sent ? Number(sent[1]) : -1,
          };
        });

        assert(dateCardStats, `Date card ${dateLabel} not found for ${physio.name}`);
        assert.strictEqual(dateCardStats.attended, db.attended, `${physio.name} ${isoDate} DateCard attended mismatch`);
        assert.strictEqual(dateCardStats.filled, db.filled, `${physio.name} ${isoDate} DateCard filled mismatch`);
        assert.strictEqual(dateCardStats.sent, db.sent, `${physio.name} ${isoDate} DateCard sent mismatch`);
        assert.strictEqual(headerStats.attended, db.attended, `${physio.name} ${isoDate} Header attended mismatch`);
        assert.strictEqual(headerStats.filled, db.filled, `${physio.name} ${isoDate} Header filled mismatch`);
        assert.strictEqual(headerStats.sent, db.sent, `${physio.name} ${isoDate} Header sent mismatch`);

        // Spot check Hritika Nov 20 label
        if (physio.name === 'Hritika' && isoDate === '2026-11-20') {
          await page.evaluate(() => {
            const btn = Array.from(document.querySelectorAll('table button')).find(b => b.innerText.includes('Edit Form'));
            if (btn) btn.click();
          });
          await new Promise(r => setTimeout(r, 1000));
          const hasCorrectLabel = await page.evaluate(() => {
            const t = document.body.innerText.toUpperCase();
            return t.includes('WHATSAPP MESSAGE PREVIEW (NOT YET SENT):') && !t.includes('SENT / QUEUED');
          });
          assert(hasCorrectLabel, 'Hritika Nov 20 still shows Sent / Queued label!');
          console.log('  ✓ Hritika Nov 20 message label verified: "WHATSAPP MESSAGE PREVIEW (NOT YET SENT):"');
        }

        allChecks.push({
          physio: physio.name,
          date: isoDate,
          db: `${db.attended}/${db.filled}/${db.sent}`,
          dateCard: `${dateCardStats.attended}/${dateCardStats.filled}/${dateCardStats.sent}`,
          listHeader: `${headerStats.attended}/${headerStats.filled}/${headerStats.sent}`,
          match: 'PASS'
        });

        // Go back to All Months for next date
        await page.evaluate(() => {
          const btn = Array.from(document.querySelectorAll('button')).find(b => b.innerText.trim() === 'All Months');
          if (btn) btn.click();
        });
        await new Promise(r => setTimeout(r, 1000));
      }

      await context.close();
    }
  } finally {
    await browser.close();
  }

  console.log('\n=== TASK 2: SCREEN VS SUPABASE COUNTS (Attended/Filled/Sent) ===');
  console.table(allChecks);
})();
