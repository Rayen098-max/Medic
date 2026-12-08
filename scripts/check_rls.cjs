const fs = require('fs');
const path = require('path');

let env = {};
const parseEnv = (filePath) => {
  if (!fs.existsSync(filePath)) return;
  fs.readFileSync(filePath, 'utf8').split('\n').forEach(line => {
    const idx = line.indexOf('=');
    if (idx > 0) env[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  });
};
parseEnv(path.join(__dirname, '../.env'));
parseEnv(path.join(__dirname, '../.env.local'));

const SUPABASE_URL = env.VITE_SUPABASE_URL;
const SUPABASE_KEY = env.VITE_SUPABASE_ANON_KEY;

async function check() {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/patients?select=id,name,physio_id&limit=5`, {
    headers: {
      'apikey': SUPABASE_KEY,
      'Authorization': `Bearer ${SUPABASE_KEY}`
    }
  });
  console.log('Anon status:', res.status);
  const data = await res.json();
  console.log('Anon data count:', Array.isArray(data) ? data.length : data);
}

check();
