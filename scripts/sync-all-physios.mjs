import Papa from 'papaparse';

const SUPABASE_URL = "https://bkifvxbtisntaewelsng.supabase.co";
const SUPABASE_SERVICE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJraWZ2eGJ0aXNudGFld2Vsc25nIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc4NTgzNDQ3NywiZXhwIjoyMTAxNDEwNDc3fQ.lPV0SuP5IkuZ_9StjqZ-gJR4hekQtd_-V3p6mTDVejY";

export const TAB_PHYSIO_MAPPING = {
  "Daily Tracker - Gursheen": {
    physio_name: "Gursheen",
    physio_id: "3910311c-199a-404d-9019-e522dafbf933",
    full_name: "Dr. Gursheen Kaur",
    gid: "1015773157",
    date_format: "dd/mm"
  },
  "Daily Tracker - Dipti": {
    physio_name: "Dipti",
    physio_id: "f6b905a4-0c6f-40fb-8556-3c8ce718d59d",
    full_name: "Dr. Dipti Mestry",
    gid: "1694551009",
    date_format: "dd/mm"
  },
  "Daily Tracker - Aishwarya": {
    physio_name: "Aishwarya",
    physio_id: "272e746c-eff9-4900-a846-d0f668ef628f",
    full_name: "Dr. Aishwarya Panchal",
    gid: "592000750",
    date_format: "dd/mm"
  },
  "Daily Tracker - Rutuja": {
    physio_name: "Rutuja",
    physio_id: "73088240-d78a-4010-9dbb-b1ae57754fd4",
    full_name: "Dr. Rutuja Tulaskar",
    gid: "139271502",
    date_format: "dd/mm"
  },
  "Daily Tracker - Pooja": {
    physio_name: "Pooja",
    physio_id: "416c3316-2885-4268-b4b0-544b2b3dc69c",
    full_name: "Dr. Pooja Seema",
    gid: "785897241",
    date_format: "dd/mm"
  },
  "Daily Tracker - Kritika": {
    physio_name: "Kritika",
    physio_id: "c64339d0-eb42-4fd7-9f2b-c4752e4634f8",
    full_name: "Dr. Kritika Gawand",
    gid: "1945751605",
    date_format: "mm/dd"
  },
  "Daily Tracker - Hritika": {
    physio_name: "Hritika",
    physio_id: "df3cf918-2e16-4be4-af83-57d17501b646",
    full_name: "Dr. Hritika Chavan",
    gid: "1486502114",
    date_format: "dd/mm"
  }
};

const IGNORED_NON_DATES = [
  'start', 'mid', 'end', 'cc', 'no cc', '..', '...', 'physio', 
  'dates', 'date', 'lbp', 'na', 'n/a', '', 'yes', 'no'
];

/**
 * Standardize date with real future date guard in Asia/Kolkata timezone.
 * Skips only if isoDate is > 1 day after today.
 * If no year is present, infers current year (or previous year if > 1 day in future).
 */
export function parseStandardDate(raw, physioName = '', dateFormat = 'dd/mm', now = new Date()) {
  if (!raw) return { isoDate: '', displayDate: 'No Date', monthKey: '', monthName: '', timestamp: 0 };
  const cleanStr = String(raw).trim().replace(/\\/g, '/');
  if (IGNORED_NON_DATES.includes(cleanStr.toLowerCase())) {
    return { isoDate: '', displayDate: cleanStr, monthKey: 'Other', monthName: 'Other', timestamp: 0 };
  }

  // Current date & tomorrow in Asia/Kolkata
  const kolkataDateStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(now);

  const [tYear, tMonth, tDay] = kolkataDateStr.split('-').map(Number);
  const todayUtc = new Date(Date.UTC(tYear, tMonth - 1, tDay));
  const tomorrowUtc = new Date(todayUtc.getTime() + 24 * 60 * 60 * 1000);
  const maxAllowedIso = tomorrowUtc.toISOString().slice(0, 10);

  // 1. Check ISO YYYY-MM-DD
  const isoMatch = cleanStr.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    const y = parseInt(isoMatch[1], 10);
    const m = parseInt(isoMatch[2], 10);
    const d = parseInt(isoMatch[3], 10);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      const isoDate = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (isoDate > maxAllowedIso) {
        return { isoDate: '', displayDate: '', monthKey: 'future', monthName: 'Future', timestamp: 0 };
      }
      const dt = new Date(y, m - 1, d);
      return {
        isoDate,
        displayDate: dt.toLocaleDateString('en-US', { day: 'numeric', month: 'short' }),
        monthKey: `${y}-${String(m).padStart(2, '0')}`,
        monthName: dt.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
        timestamp: dt.getTime()
      };
    }
  }

  // 2. Check DD/MM or MM/DD or DD/MM/YYYY
  const slashParts = cleanStr.split(/[\/\-\.]/);
  if (slashParts.length >= 2) {
    const p1 = parseInt(slashParts[0], 10);
    const p2 = parseInt(slashParts[1], 10);
    if (!isNaN(p1) && !isNaN(p2)) {
      const isMmDd = dateFormat === 'mm/dd' || String(physioName).toLowerCase().includes('kritika');
      const m = isMmDd ? p1 : p2;
      const d = isMmDd ? p2 : p1;

      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        let year;
        if (slashParts.length >= 3) {
          const p3 = parseInt(slashParts[2], 10);
          year = p3 < 100 ? 2000 + p3 : p3;
        } else {
          // Infer year: try current year, fallback to previous year if > 1 day in future
          year = tYear;
          const candidateIso = `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
          if (candidateIso > maxAllowedIso) {
            year = tYear - 1;
          }
        }

        const isoDate = `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        if (isoDate > maxAllowedIso) {
          return { isoDate: '', displayDate: '', monthKey: 'future', monthName: 'Future', timestamp: 0 };
        }

        const dt = new Date(year, m - 1, d);
        return {
          isoDate,
          displayDate: dt.toLocaleDateString('en-US', { day: 'numeric', month: 'short' }),
          monthKey: `${year}-${String(m).padStart(2, '0')}`,
          monthName: dt.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
          timestamp: dt.getTime()
        };
      }
    }
  }

  return { isoDate: '', displayDate: cleanStr, monthKey: 'Other', monthName: 'Other', timestamp: 0 };
}

/**
 * Cleans customer phone number according to Task 6:
 * Splits on /, , or whitespace, keeps first valid 10-digit number, strips +91 or leading 0.
 */
export function cleanCustomerPhone(raw) {
  if (!raw) return { primaryPhone: '', altPhone: '' };
  const str = String(raw).trim();
  // Split on delimiters
  const tokens = str.split(/[\/,\s|;]+/).map(t => t.replace(/\D/g, '')).filter(Boolean);
  const validPhones = [];

  for (let token of tokens) {
    if (token.startsWith('91') && token.length === 12) {
      token = token.slice(2);
    } else if (token.startsWith('0') && token.length === 11) {
      token = token.slice(1);
    }
    if (token.length === 10) {
      validPhones.push(token);
    } else if (token.length > 10) {
      validPhones.push(token.slice(-10));
    }
  }

  return {
    primaryPhone: validPhones[0] || (tokens[0] ? tokens[0].slice(-10) : ''),
    altPhone: validPhones.slice(1).join(', ')
  };
}

async function fetchTabCsv(tabName, gid) {
  const url = gid
    ? `https://docs.google.com/spreadsheets/d/1tKa5y8t7PxuqBTMJSwJRDLI9SJX5X00aeSZ8fcQwmsU/export?format=csv&gid=${gid}&_cb=${Date.now()}`
    : `https://docs.google.com/spreadsheets/d/1tKa5y8t7PxuqBTMJSwJRDLI9SJX5X00aeSZ8fcQwmsU/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(tabName)}&_cb=${Date.now()}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${tabName}`);
  return await res.text();
}

async function sendBatchToSupabase(records, retries = 5) {
  const endpoint = `${SUPABASE_URL}/rest/v1/tracker_tasks?on_conflict=id`;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "apikey": SUPABASE_SERVICE_KEY,
          "Authorization": "Bearer " + SUPABASE_SERVICE_KEY,
          "Prefer": "resolution=merge-duplicates"
        },
        body: JSON.stringify(records)
      });
      if (!res.ok) {
        const txt = await res.text();
        throw new Error(`Failed to save batch (${res.status}): ${txt}`);
      }
      return;
    } catch (err) {
      if (attempt === retries) throw err;
      await new Promise(r => setTimeout(r, 1000 * attempt));
    }
  }
}

export async function syncAllPhysios() {
  console.log("=== STARTING FULL SYNC FOR ALL PHYSIOS (TASK 1) ===");

  // 1. Fetch and preserve existing follow-up status (patient_id and whatsapp_sent_at)
  console.log("Preserving existing patient links and WhatsApp sent statuses from Supabase...");
  const preservedFollowups = new Map();
  try {
    let from = 0;
    while (true) {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/tracker_tasks?or=(whatsapp_sent_at.not.is.null,patient_id.not.is.null)&select=id,customer_phone,customer_name,consult_date,patient_id,whatsapp_sent_at&limit=1000&offset=${from}`, {
        headers: {
          "apikey": SUPABASE_SERVICE_KEY,
          "Authorization": "Bearer " + SUPABASE_SERVICE_KEY
        }
      });
      if (!res.ok) break;
      const rows = await res.json();
      if (!Array.isArray(rows) || rows.length === 0) break;
      for (const r of rows) {
        if (r.id) preservedFollowups.set(r.id, r);
        const cleanP = String(r.customer_phone || '').replace(/\D/g, '').slice(-10);
        if (cleanP && r.consult_date) {
          preservedFollowups.set(`${cleanP}_${r.consult_date}`, r);
        }
      }
      if (rows.length < 1000) break;
      from += 1000;
    }
    console.log(`Preserved ${preservedFollowups.size} existing follow-up mappings.`);
  } catch (err) {
    console.warn("Could not query existing follow-ups to preserve:", err.message);
  }

  const taskMap = new Map();
  const phoneDateCounts = new Map();

  for (const [tabName, config] of Object.entries(TAB_PHYSIO_MAPPING)) {
    console.log(`\nFetching ${tabName} for ${config.full_name}...`);
    try {
      const csv = await fetchTabCsv(tabName, config.gid);
      const result = Papa.parse(csv, {
        header: true,
        skipEmptyLines: true,
        transformHeader: (h) => h.trim()
      });

      const firstRow = result.data[0] || {};
      const allKeys = Object.keys(firstRow);
      const dynamicDateKey = allKeys.find(k => /^dates?/i.test(k)) || 'Date';
      const dynamicNameKey = allKeys.find(k => /customer\s*name|^name$/i.test(k)) || 'Customer Name';
      const dynamicPhoneKey = allKeys.find(k => /customer\s*number|phone|number/i.test(k)) || 'Customer Number';
      const dynamicDoneKey = allKeys.find(k => /session\s*done/i.test(k)) || 'Physio session Done';
      const dynamicWhatsappKey = allKeys.find(k => /whatsapp/i.test(k));

      let lastDate = "";
      const headerDateMatch = dynamicDateKey.match(/(\d+[\/\-]\d+)/);
      if (headerDateMatch) lastDate = headerDateMatch[1];

      let count = 0;
      for (let r = 0; r < result.data.length; r++) {
        const row = result.data[r];
        const rawDate = row[dynamicDateKey] || row['Date'] || row['Dates'];
        if (rawDate) {
          const cleanDate = String(rawDate).trim().replace(/\\/g, '/');
          if (cleanDate && !IGNORED_NON_DATES.includes(cleanDate.toLowerCase())) {
            if (/\d+[\/\-\.]\d+/.test(cleanDate) || !isNaN(new Date(cleanDate).getTime())) {
              lastDate = cleanDate;
            }
          }
        }

        const custName = String(row[dynamicNameKey] || row['Customer Name'] || row['Name'] || '').trim();
        const rawPhone = String(row[dynamicPhoneKey] || row['Customer Number'] || row['Number'] || row['Phone'] || '').trim();

        if (!custName && !rawPhone) continue;

        const sessionDone = String(row[dynamicDoneKey] || row['Physio session Done'] || row['Session Done'] || '').trim();
        const parsed = parseStandardDate(lastDate, config.physio_name, config.date_format);

        if (!parsed.isoDate) continue;

        const { primaryPhone } = cleanCustomerPhone(rawPhone);
        const identifier = primaryPhone || custName.toLowerCase().replace(/[^a-z0-9]/g, '_');

        // Task 5 stable ID: <physio>_<last 10 digits of phone>_<isoDate>
        // If same phone appears twice on same date, add counter (_2)
        const phoneDateKey = `${config.physio_name}_${identifier}_${parsed.isoDate}`;
        const prevCount = phoneDateCounts.get(phoneDateKey) || 0;
        phoneDateCounts.set(phoneDateKey, prevCount + 1);

        const taskId = prevCount === 0 ? phoneDateKey : `${phoneDateKey}_${prevCount + 1}`;

        // Check if there was preserved followup state
        const altLookup = primaryPhone ? `${primaryPhone}_${parsed.isoDate}` : null;
        const preserved = preservedFollowups.get(taskId) || (altLookup ? preservedFollowups.get(altLookup) : null);

        const rawWhatsapp = dynamicWhatsappKey ? String(row[dynamicWhatsappKey] || '').trim() : '';
        const isWhatsappSent = /yes/i.test(rawWhatsapp);
        const whatsappSentAt = preserved?.whatsapp_sent_at || (isWhatsappSent ? `${parsed.isoDate}T12:00:00.000Z` : null);

        taskMap.set(taskId, {
          id: taskId,
          physio_name: config.physio_name,
          physio_id: config.physio_id,
          customer_name: custName || 'Unknown',
          customer_phone: primaryPhone || rawPhone,
          consult_date: parsed.isoDate,
          pain_point: String(row['Concern / Painpoint'] || row['Customer Concern/Painpoint'] || row['Concern'] || row['Painpoint'] || '').trim(),
          primary_category: String(row['Category'] || row['Primary Category'] || '').trim(),
          physio_pitched: String(row['Physio Pitched'] || '').trim(),
          session_done: sessionDone,
          session_timing: String(row['When was the session done?'] || row['When was the Session Done'] || '').trim(),
          reason_not_done: String(row['Reason why session was not done'] || row['Reason (If Not done)'] || '').trim(),
          duration: String(row['Duration'] || row['Duration of session'] || '').trim(),
          product_suggested: String(row['Product Suggested'] || row['Product suggested'] || '').trim(),
          comments: String(row['Comment'] || row['Comments'] || '').trim(),
          patient_id: preserved?.patient_id || null,
          whatsapp_sent_at: whatsappSentAt,
          updated_at: new Date().toISOString()
        });
        count++;
      }
      console.log(`Processed ${count} rows from ${tabName}.`);
    } catch (err) {
      console.error(`Error processing ${tabName}:`, err.message);
    }
  }

  const allTasks = Array.from(taskMap.values());
  console.log(`\nTotal tasks ready to upsert into tracker_tasks: ${allTasks.length}`);

  // Upsert in batches of 200
  const CHUNK_SIZE = 200;
  for (let i = 0; i < allTasks.length; i += CHUNK_SIZE) {
    const chunk = allTasks.slice(i, i + CHUNK_SIZE);
    await sendBatchToSupabase(chunk);
    process.stdout.write(`Upserted ${Math.min(i + CHUNK_SIZE, allTasks.length)} / ${allTasks.length}...\r`);
  }

  console.log("\nSync complete!");
}

if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('scripts/sync-all-physios.mjs')) {
  syncAllPhysios().catch(console.error);
}
