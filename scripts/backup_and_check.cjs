const fs = require('fs');
const path = require('path');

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

async function fetchAll(table) {
  let all = [];
  let from = 0;
  const pageSize = 1000;
  while (true) {
    const res = await fetch(`${url}/rest/v1/${table}?select=*&limit=${pageSize}&offset=${from}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` }
    });
    const batch = await res.json();
    if (!Array.isArray(batch) || batch.length === 0) break;
    all.push(...batch);
    if (batch.length < pageSize) break;
    from += pageSize;
  }
  return all;
}

async function run() {
  const backupDir = path.join(__dirname, 'backups');
  if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });

  console.log('Backing up tracker_tasks...');
  const tasks = await fetchAll('tracker_tasks');
  const taskBackupPath = path.join(backupDir, `tracker_tasks_backup_${Date.now()}.json`);
  fs.writeFileSync(taskBackupPath, JSON.stringify(tasks, null, 2));
  console.log(`Saved ${tasks.length} tracker_tasks to ${taskBackupPath}`);

  console.log('Backing up patients...');
  const patients = await fetchAll('patients');
  const patientBackupPath = path.join(backupDir, `patients_backup_${Date.now()}.json`);
  fs.writeFileSync(patientBackupPath, JSON.stringify(patients, null, 2));
  console.log(`Saved ${patients.length} patients to ${patientBackupPath}`);

  const nov16Tasks = tasks.filter(t => t.consult_date >= '2026-11-16' && t.is_deleted !== true);
  console.log('Existing tracker_tasks with consult_date >= 2026-11-16:', nov16Tasks.length);

  const maxDate = tasks.reduce((max, t) => (t.consult_date && t.consult_date > max ? t.consult_date : max), '');
  console.log('Max consult_date in tracker_tasks:', maxDate);

  // Group by consult_date in November
  const novDates = {};
  tasks.filter(t => t.consult_date && t.consult_date.startsWith('2026-11')).forEach(t => {
    novDates[t.consult_date] = (novDates[t.consult_date] || 0) + 1;
  });
  console.log('November dates in tracker_tasks:', novDates);
}

run().catch(console.error);
