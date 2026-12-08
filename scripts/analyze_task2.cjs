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

async function findOrphanedAndDuplicates() {
  const patients = JSON.parse(fs.readFileSync('scripts/backups/patients_backup_complete.json'));

  // Fetch tracker_tasks for Nov 10 onwards
  const res = await fetch(url + '/rest/v1/tracker_tasks?consult_date=gte.2026-11-10&select=id,consult_date,customer_name,customer_phone,patient_id,physio_id,physio_name,whatsapp_sent_at', {
    headers: { apikey: key, Authorization: 'Bearer ' + key }
  });
  const tasks = await res.json();
  console.log('Fetched ' + tasks.length + ' tracker_tasks since Nov 10');

  const recentPatients = patients.filter(p => {
    const d = (p.consultDate || p.created_at || '').slice(0, 10);
    return d >= '2026-11-10' && !p.deleted_at;
  });
  console.log('Recent active patients since Nov 10: ' + recentPatients.length);

  // Group patients by clean phone + consult_date
  const patientGroups = new Map();
  for (const p of recentPatients) {
    const cleanPhone = String(p.phone || '').replace(/\D/g, '').slice(-10);
    const dateStr = (p.consultDate || p.created_at || '').slice(0, 10);
    const groupKey = (p.physio_id || 'unknown') + '_' + cleanPhone + '_' + dateStr;
    if (!patientGroups.has(groupKey)) patientGroups.set(groupKey, []);
    patientGroups.get(groupKey).push(p);
  }

  const duplicatesToDelete = [];
  const linksToApply = [];

  for (const [key, group] of patientGroups.entries()) {
    // Sort descending by created_at (newest first)
    group.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    const newest = group[0];
    const older = group.slice(1);
    for (const old of older) {
      duplicatesToDelete.push({
        id: old.id,
        name: old.name,
        phone: old.phone,
        consultDate: (old.consultDate || '').slice(0, 10),
        created_at: old.created_at,
        kept_id: newest.id
      });
    }

    // Match with tracker_tasks
    const cleanPhone = String(newest.phone || '').replace(/\D/g, '').slice(-10);
    const dateStr = (newest.consultDate || newest.created_at || '').slice(0, 10);

    const matchedTask = tasks.find(t => {
      const taskPhone = String(t.customer_phone || '').replace(/\D/g, '').slice(-10);
      return taskPhone === cleanPhone && t.consult_date === dateStr;
    });

    if (matchedTask) {
      linksToApply.push({
        taskId: matchedTask.id,
        patientId: newest.id,
        customerName: matchedTask.customer_name,
        patientName: newest.name,
        phone: cleanPhone,
        consultDate: dateStr,
        physio: matchedTask.physio_name,
        currentPatientIdOnTask: matchedTask.patient_id,
        needsUpdate: matchedTask.patient_id !== newest.id
      });
    } else {
      console.log('No matching tracker_task for patient: ' + newest.name + ' (' + cleanPhone + ' on ' + dateStr + ')');
    }
  }

  console.log('\n=== DUPLICATE PATIENTS IDENTIFIED TO MARK DELETED_AT (OLDER ROWS) ===');
  console.table(duplicatesToDelete);

  console.log('\n=== ORPHANED PATIENTS TO LINK TO TRACKER_TASKS ===');
  console.table(linksToApply.map(l => ({
    physio: l.physio,
    customer: l.customerName,
    date: l.consultDate,
    phone: l.phone,
    patientId: l.patientId,
    taskId: l.taskId,
    needsUpdate: l.needsUpdate
  })));
}

findOrphanedAndDuplicates().catch(console.error);
