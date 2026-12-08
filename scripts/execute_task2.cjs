const fs = require('fs');
let env = {};
if (fs.existsSync('.env')) {
  fs.readFileSync('.env', 'utf8').split('\n').forEach(l => {
    const i = l.indexOf('=');
    if (i > 0) env[l.slice(0, i).trim()] = l.slice(i + 1).trim();
  });
}
const url = process.env.VITE_SUPABASE_URL || env.VITE_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error('Missing SUPABASE_SERVICE_ROLE_KEY in .env');

async function executeTask2() {
  console.log('=== EXECUTING TASK 2: RELINK ORPHANED FORMS & SOFT-DELETE DUPLICATES ===');

  // 1. Soft-delete the 4 older duplicate rows identified
  const duplicatesToDelete = [
    '0593459a-8a0a-44ee-a610-100e4ebd15c3', // Rishabh Singh older
    '5c51f686-66df-4dbc-8991-98f167a5663a', // Rishabh Singh oldest
    '0fd4f27d-f4c5-4ce7-9a77-8109d0abeeab', // Anuradha older
    'd1ed5542-d223-4186-898a-e50d48f724f2'  // Anuradha oldest
  ];

  console.log('Soft-deleting 4 duplicate patient rows...');
  for (const id of duplicatesToDelete) {
    const res = await fetch(`${url}/rest/v1/patients?id=eq.${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        apikey: key,
        Authorization: `Bearer ${key}`
      },
      body: JSON.stringify({ deleted_at: new Date().toISOString() })
    });
    console.log(`Deleted patient ${id}: HTTP ${res.status}`);
  }

  // 2. Fetch all active patients and tracker_tasks
  const patientsRes = await fetch(`${url}/rest/v1/patients?deleted_at=is.null&select=id,name,phone,consultDate,created_at,followup_sent_at`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` }
  });
  const patients = await patientsRes.json();
  console.log(`Fetched ${patients.length} active patients.`);

  const tasksRes = await fetch(`${url}/rest/v1/tracker_tasks?consult_date=gte.2026-11-10&select=id,consult_date,customer_name,customer_phone,patient_id,whatsapp_sent_at`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` }
  });
  const tasks = await tasksRes.json();
  console.log(`Fetched ${tasks.length} tracker_tasks since Nov 10.`);

  // 3. Match patients to tracker_tasks by phone (last 10 digits) + consult_date
  let linkedCount = 0;
  for (const p of patients) {
    const cleanPhone = String(p.phone || '').replace(/\D/g, '').slice(-10);
    const dateStr = (p.consultDate || p.created_at || '').slice(0, 10);
    if (!cleanPhone || !dateStr) continue;

    const matchedTask = tasks.find(t => {
      const taskPhone = String(t.customer_phone || '').replace(/\D/g, '').slice(-10);
      return taskPhone === cleanPhone && t.consult_date === dateStr;
    });

    if (matchedTask) {
      const updatePayload = {
        patient_id: p.id,
        updated_at: new Date().toISOString()
      };
      // If patient had followup_sent_at, preserve it on task if task doesn't have it
      if (p.followup_sent_at && !matchedTask.whatsapp_sent_at) {
        updatePayload.whatsapp_sent_at = p.followup_sent_at;
      }

      if (matchedTask.patient_id !== p.id) {
        const patchRes = await fetch(`${url}/rest/v1/tracker_tasks?id=eq.${matchedTask.id}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            apikey: key,
            Authorization: `Bearer ${key}`
          },
          body: JSON.stringify(updatePayload)
        });
        if (patchRes.ok) {
          console.log(`Linked patient ${p.name} (${p.id}) -> task ${matchedTask.id}`);
          linkedCount++;
        } else {
          console.error(`Failed to link task ${matchedTask.id}: ${patchRes.status}`, await patchRes.text());
        }
      }
    }
  }

  console.log(`\nSuccessfully linked ${linkedCount} orphaned forms to tracker_tasks!`);

  // 4. Verify Rohan on Nov 20 specifically
  const rohanTaskRes = await fetch(`${url}/rest/v1/tracker_tasks?id=eq.Hritika_9886735954_2026-11-20&select=*`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` }
  });
  const rohanTask = await rohanTaskRes.json();
  console.log('\n=== VERIFICATION: ROHAN (NOV 20) ===');
  console.log(rohanTask);
}

executeTask2().catch(console.error);
