import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

// Fail gracefully if keys aren't set
export const supabase = supabaseUrl && supabaseUrl !== 'your_supabase_project_url_here' 
  ? createClient(supabaseUrl, supabaseKey) 
  : null;

export const getPatients = async (profile = null) => {
  if (!supabase) throw new Error("Supabase is not configured.");
  const selectFields = 'id, name, phone, consultDate, tracker_id, physio_id, painArea, painPointId, sleepPosition, conditionNotes, customConditions, followup_sent_at, created_at';
  
  let query = supabase
    .from('patients')
    .select(selectFields)
    .is('deleted_at', null);

  // If logged-in physio (not admin), scoped to own patients (Task 9)
  if (profile && profile.role !== 'admin' && profile.id) {
    query = query.eq('physio_id', profile.id);
  }

  // Filter to rolling 3-month window for performance (Task 4)
  const startDate = getRolling3MonthStartDate();
  query = query.gte('consultDate', startDate);

  const { data, error } = await query.order('consultDate', { ascending: false });
    
  if (error) {
    console.error("Error fetching patients:", error.message);
    throw error;
  }
  return data || [];
};

export const addPatient = async (patient) => {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase
    .from('patients')
    .insert([patient])
    .select()
    .single();

  if (error) throw error;
  return data.id;
};

export const upsertPatient = async (patient, existingId = null) => {
  if (!supabase) throw new Error("Supabase is not configured.");
  if (existingId) {
    const { data, error } = await supabase
      .from('patients')
      .update(patient)
      .eq('id', existingId)
      .select()
      .single();
    if (error) throw error;
    return data.id;
  }
  return await addPatient(patient);
};

export const getRolling3MonthStartDate = (refDate = new Date()) => {
  const d = new Date(refDate);
  // Go back 2 months to get a 3-month window including current month
  d.setMonth(d.getMonth() - 2);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}-01`;
};

export const getTrackerTasks = async (physioProfile) => {
  if (!supabase) throw new Error("Supabase is not configured.");
  
  const startDate = getRolling3MonthStartDate();
  const allRows = [];
  const pageSize = 1000;
  let from = 0;
  let hasMore = true;

  const selectFields = 'id, consult_date, physio_name, physio_id, customer_name, customer_phone, session_done, patient_id, whatsapp_sent_at, comments, pain_point, product_suggested, primary_category';

  while (hasMore) {
    let query = supabase
      .from('tracker_tasks')
      .select(selectFields)
      .eq('is_deleted', false)
      .eq('session_done', 'Yes')
      .gte('consult_date', startDate);

    // If physio, filter for their tasks
    if (physioProfile && physioProfile.role === 'physio') {
      const nameMatch = physioProfile.full_name?.replace(/^Dr\.?\s+/i, '').trim().split(' ')[0] || '';
      if (physioProfile.id && nameMatch) {
        query = query.or(`physio_id.eq.${physioProfile.id},physio_name.ilike.%${nameMatch}%`);
      } else if (physioProfile.id) {
        query = query.eq('physio_id', physioProfile.id);
      } else if (nameMatch) {
        query = query.ilike('physio_name', `%${nameMatch}%`);
      }
    }

    query = query
      .order('consult_date', { ascending: false })
      .range(from, from + pageSize - 1);

    const { data, error } = await query;
    if (error) {
      console.warn("Could not query tracker_tasks from Supabase:", error.message);
      break;
    }

    if (Array.isArray(data) && data.length > 0) {
      allRows.push(...data);
      if (data.length < pageSize) {
        hasMore = false;
      } else {
        from += pageSize;
      }
    } else {
      hasMore = false;
    }

    // Safety ceiling
    if (allRows.length >= 10000) {
      break;
    }
  }

  // A patient a physio marked "not relevant" on the Clinical Advisor dashboard has
  // nothing to follow up, so it is hidden from Tasks and from the counts above it.
  try {
    const { data: notRelevant } = await supabase
      .from('patients')
      .select('tracker_id')
      .eq('status', 'not_relevant')
      .not('tracker_id', 'is', null);
    if (Array.isArray(notRelevant) && notRelevant.length) {
      const skip = new Set(
        notRelevant.map((p) => String(p.tracker_id || '').toLowerCase()).filter(Boolean)
      );
      if (skip.size) {
        return allRows.filter((row) => !skip.has(String(row.id || '').toLowerCase()));
      }
    }
  } catch (e) {
    console.warn('Could not load not-relevant patients:', (e && e.message) || e);
  }

  return allRows;
};

const escapeIlikePattern = (val) => {
  if (!val) return '';
  return String(val).replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
};

export const normalizeDateToYMD = (dateVal) => {
  if (!dateVal) return '';
  const str = String(dateVal).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  if (/^\d{4}-\d{2}-\d{2}T/.test(str)) return str.slice(0, 10);
  const parts = str.split(/[\/\-\.]/);
  if (parts.length >= 3) {
    if (parts[0].length === 4) {
      return `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`;
    }
    const day = parts[0].padStart(2, '0');
    const month = parts[1].padStart(2, '0');
    const year = parts[2].length === 2 ? '20' + parts[2] : parts[2];
    return `${year}-${month}-${day}`;
  }
  const d = new Date(str);
  if (!isNaN(d.getTime())) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  return str;
};

export const linkTaskToPatient = async (taskId, patientId, metadata = {}) => {
  if (!supabase || !patientId) return false;
  const now = new Date().toISOString();
  try {
    let updated = false;

    // 1. Direct update if valid taskId provided (exact match first)
    if (taskId) {
      const { data, error } = await supabase
        .from('tracker_tasks')
        .update({ patient_id: patientId, updated_at: now })
        .eq('id', taskId)
        .select('id');
      if (!error && Array.isArray(data) && data.length > 0) {
        updated = true;
      }
    }

    // 1b. Case-insensitive taskId match if exact match missed (escaping _ and % wildcards)
    if (!updated && taskId) {
      const { data, error } = await supabase
        .from('tracker_tasks')
        .update({ patient_id: patientId, updated_at: now })
        .ilike('id', escapeIlikePattern(taskId))
        .select('id');
      if (!error && Array.isArray(data) && data.length > 0) {
        updated = true;
      }
    }

    // 2. Fallback matching by consult_date and phone
    if (!updated) {
      const cleanPhone = metadata.phone ? String(metadata.phone).replace(/\D/g, '').slice(-10) : '';
      const dateStr = normalizeDateToYMD(metadata.date);
      if (cleanPhone && dateStr) {
        const { data, error } = await supabase
          .from('tracker_tasks')
          .update({ patient_id: patientId, updated_at: now })
          .eq('consult_date', dateStr)
          .ilike('customer_phone', `%${cleanPhone}%`)
          .select('id');
        if (!error && Array.isArray(data) && data.length > 0) {
          updated = true;
        }
      }
    }

    // 3. Task 3 Requirement: If none matched, UPSERT a tracker_tasks row so changes are guaranteed to persist
    if (!updated) {
      const cleanPhone = metadata.phone ? String(metadata.phone).replace(/\D/g, '').slice(-10) : '';
      const dateStr = normalizeDateToYMD(metadata.date) || new Date().toISOString().slice(0, 10);
      const name = metadata.name || 'Unknown';
      const physioId = metadata.physio_id || null;
      const physioName = metadata.physio_name || 'Physio';
      const fallbackId = taskId || `${physioName}_${cleanPhone || name.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${dateStr}`;

      const { data, error } = await supabase
        .from('tracker_tasks')
        .upsert({
          id: fallbackId,
          physio_id: physioId,
          physio_name: physioName,
          customer_name: name,
          customer_phone: cleanPhone || metadata.phone || '',
          consult_date: dateStr,
          session_done: 'Yes',
          patient_id: patientId,
          updated_at: now
        }, { onConflict: 'id' })
        .select('id');

      if (error) {
        console.error("Failed to upsert tracker_task on link:", error);
        throw new Error("Could not link consult to task list: " + error.message);
      }
      updated = true;
    }

    return true;
  } catch (err) {
    console.error("Error linking task to patient in Supabase:", err);
    throw err;
  }
};

export const softDeleteTrackerTask = async (taskId) => {
  if (!supabase || !taskId) return;
  try {
    await supabase
      .from('tracker_tasks')
      .update({ is_deleted: true, updated_at: new Date().toISOString() })
      .eq('id', taskId);
  } catch (err) {
    console.warn("Error deleting task in Supabase:", err);
  }
};

export const restoreTrackerTask = async (taskId) => {
  if (!supabase || !taskId) return;
  try {
    await supabase
      .from('tracker_tasks')
      .update({ is_deleted: false, updated_at: new Date().toISOString() })
      .eq('id', taskId);
  } catch (err) {
    console.warn("Error restoring task in Supabase:", err);
  }
};

export const markTaskWhatsAppSent = async (taskId, metadata = {}) => {
  if (!supabase) return false;
  const now = new Date().toISOString();
  try {
    let updated = false;

    // 1. Update by primary taskId if provided (exact match first)
    if (taskId) {
      const { data, error } = await supabase
        .from('tracker_tasks')
        .update({ whatsapp_sent_at: now, updated_at: now })
        .eq('id', taskId)
        .select('id');
      if (!error && Array.isArray(data) && data.length > 0) {
        updated = true;
      }
    }

    // 1b. Case-insensitive taskId match if exact match missed (escaping _ and % wildcards)
    if (!updated && taskId) {
      const { data, error } = await supabase
        .from('tracker_tasks')
        .update({ whatsapp_sent_at: now, updated_at: now })
        .ilike('id', escapeIlikePattern(taskId))
        .select('id');
      if (!error && Array.isArray(data) && data.length > 0) {
        updated = true;
      }
    }

    // 2. Fallback matching by consult_date and phone
    if (!updated) {
      const cleanPhone = metadata.phone ? String(metadata.phone).replace(/\D/g, '').slice(-10) : '';
      const dateStr = normalizeDateToYMD(metadata.date);
      if (cleanPhone && dateStr) {
        const { data, error } = await supabase
          .from('tracker_tasks')
          .update({ whatsapp_sent_at: now, updated_at: now })
          .eq('consult_date', dateStr)
          .ilike('customer_phone', `%${cleanPhone}%`)
          .select('id');
        if (!error && Array.isArray(data) && data.length > 0) {
          updated = true;
        }
      }
    }

    // 3. Task 3 Requirement: If none matched, UPSERT a tracker_tasks row
    if (!updated) {
      const cleanPhone = metadata.phone ? String(metadata.phone).replace(/\D/g, '').slice(-10) : '';
      const dateStr = normalizeDateToYMD(metadata.date) || new Date().toISOString().slice(0, 10);
      const name = metadata.name || 'Unknown';
      const physioId = metadata.physio_id || null;
      const physioName = metadata.physio_name || 'Physio';
      const fallbackId = taskId || `${physioName}_${cleanPhone || name.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${dateStr}`;

      const { data, error } = await supabase
        .from('tracker_tasks')
        .upsert({
          id: fallbackId,
          physio_id: physioId,
          physio_name: physioName,
          customer_name: name,
          customer_phone: cleanPhone || metadata.phone || '',
          consult_date: dateStr,
          session_done: 'Yes',
          whatsapp_sent_at: now,
          updated_at: now
        }, { onConflict: 'id' })
        .select('id');

      if (error) {
        console.error("Failed to mark WhatsApp sent in tracker_tasks:", error);
        throw new Error("Could not record WhatsApp sent status: " + error.message);
      }
      updated = true;
    }

    return true;
  } catch (err) {
    console.error("Error updating task whatsapp status:", err);
    throw err;
  }
};

export const getPatientById = async (id) => {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase
    .from('patients')
    .select('*')
    .eq('id', id)
    .is('deleted_at', null)
    .single();

  if (!error && data) return data;

  // Fallback for unauthenticated customer portal (/r/:id) once anon SELECT on patients is restricted by RLS
  const { data: rpcData, error: rpcError } = await supabase
    .rpc('get_public_patient_by_id', { p_id: id })
    .single();
  if (!rpcError && rpcData) return rpcData;

  if (error) throw error;
  return null;
};

export const updatePatientStatus = async (id, statusData) => {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase
    .from('patients')
    .update(statusData)
    .eq('id', id);

  if (error) throw error;
};

export const updatePatientProgress = async (id, completedExercises, legacyCompleted) => {
  if (!supabase || !id || id === 'demo') return;
  try {
    const exercises = (completedExercises && typeof completedExercises === 'object')
      ? completedExercises
      : legacyCompleted;

    const payload = {};
    if (exercises !== undefined) {
      payload.completed_exercises = exercises;
    }

    if (Object.keys(payload).length > 0) {
      await supabase
        .from('patients')
        .update(payload)
        .eq('id', id);
    }
  } catch (err) {
    console.warn("Could not sync progress to Supabase:", err);
  }
};

export const deletePatient = async (id) => {
  if (!supabase) throw new Error("Supabase is not configured.");
  // Soft delete
  const { data, error } = await supabase
    .from('patients')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', id)
    .select();

  if (error) throw error;
  
  if (!data || data.length === 0) {
    throw new Error("Action blocked by database. Please go to your Supabase dashboard and add a DELETE policy for the 'patients' table allowing the anon role to delete rows.");
  }
};

// Analytics / Session Tracking Functions

export const trackSessionStart = async (patientId) => {
  if (!supabase || !patientId || patientId === 'demo') return null;
  try {
    const { data, error } = await supabase
      .from('patient_sessions')
      .insert([{ patient_id: patientId, duration_seconds: 0 }])
      .select('id')
      .single();
    if (error) throw error;
    return data.id;
  } catch (error) {
    console.error("Tracking error:", error);
    return null;
  }
};

export const updateSessionDuration = async (sessionId, durationSeconds) => {
  if (!supabase || !sessionId) return;
  try {
    await supabase
      .from('patient_sessions')
      .update({ duration_seconds: durationSeconds })
      .eq('id', sessionId);
  } catch (error) {
    console.error("Tracking update error:", error);
  }
};

export const getUsageReport = async () => {
  if (!supabase) throw new Error("Supabase is not configured.");
  // We fetch patients with their linked physio profile and their sessions
  const { data, error } = await supabase
    .from('patients')
    .select(`
      id,
      name,
      phone,
      physio_id,
      profiles!physio_id (full_name),
      patient_sessions (id, duration_seconds, created_at)
    `)
    .is('deleted_at', null);

  if (error) throw error;

  // Process data to aggregate sessions
  const report = data.filter(p => p.patient_sessions && p.patient_sessions.length > 0).map(patient => {
    const sessions = patient.patient_sessions;
    const totalOpens = sessions.length;
    const totalTime = sessions.reduce((acc, curr) => acc + (curr.duration_seconds || 0), 0);
    const lastOpened = sessions.reduce((latest, curr) => {
      const currTime = new Date(curr.created_at).getTime();
      return currTime > latest ? currTime : latest;
    }, 0);

    return {
      id: patient.id,
      name: patient.name,
      phone: patient.phone,
      physioName: patient.profiles?.full_name || 'Unknown',
      totalOpens,
      totalTime,
      lastOpened: new Date(lastOpened).toISOString()
    };
  });

  return report.sort((a, b) => new Date(b.lastOpened).getTime() - new Date(a.lastOpened).getTime());
};

export const getExercises = async () => {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase
    .from('exercises')
    .select('*')
    .order('created_at', { ascending: false });
    
  if (error) throw error;
  return data;
};

export const addExercise = async (exercise) => {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase
    .from('exercises')
    .insert([exercise])
    .select()
    .single();

  if (error) throw error;
  return data.id;
};

export const updateExercise = async (id, updates) => {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase
    .from('exercises')
    .update(updates)
    .eq('id', id);

  if (error) throw error;
};

export const recordFollowup = async (patientId, physioId, fallbackName = null) => {
  if (!supabase) throw new Error("Supabase is not configured.");
  try {
    const payload = { physio_id: physioId };
    if (patientId) {
      payload.patient_id = patientId;
    }
    if (fallbackName) {
      payload.patient_name_fallback = fallbackName;
    }
    const { error } = await supabase
      .from('followups')
      .insert([payload]);
    if (error) throw error;
  } catch (err) {
    console.error("Error recording followup:", err);
  }
};

export const getFollowupsReport = async () => {
  if (!supabase) throw new Error("Supabase is not configured.");
  
  // 1. Fetch from explicit followups table
  const { data: followupsData } = await supabase
    .from('followups')
    .select(`
      id,
      created_at,
      patient_name_fallback,
      profiles!physio_id (full_name),
      patients!patient_id (name, phone)
    `)
    .order('created_at', { ascending: false });

  // 2. Fetch tracker tasks with whatsapp_sent_at
  const { data: taskData } = await supabase
    .from('tracker_tasks')
    .select(`
      id,
      whatsapp_sent_at,
      physio_name,
      customer_name,
      customer_phone,
      consult_date,
      pain_point
    `)
    .not('whatsapp_sent_at', 'is', null)
    .order('whatsapp_sent_at', { ascending: false })
    .limit(1000);

  const combined = [];
  const seenKeys = new Set();

  (followupsData || []).forEach(f => {
    const pName = f.patients?.name || f.patient_name_fallback || 'Unknown';
    const key = `${f.profiles?.full_name || ''}_${pName.trim().toLowerCase()}_${f.created_at?.slice(0, 10)}`;
    seenKeys.add(key);
    combined.push({
      id: f.id,
      dateSent: f.created_at,
      physioName: f.profiles?.full_name || 'Physio Specialist',
      patientName: pName,
      phone: f.patients?.phone || '',
      source: 'Direct WhatsApp'
    });
  });

  (taskData || []).forEach(t => {
    const pName = t.customer_name || 'Unknown';
    const cleanPhysio = t.physio_name?.startsWith('Dr.') ? t.physio_name : `Dr. ${t.physio_name || 'Physio'}`;
    const key = `${cleanPhysio}_${pName.trim().toLowerCase()}_${t.whatsapp_sent_at?.slice(0, 10)}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      combined.push({
        id: t.id,
        dateSent: t.whatsapp_sent_at,
        physioName: cleanPhysio,
        patientName: pName,
        phone: t.customer_phone || '',
        consultDate: t.consult_date || '',
        source: 'Consultation Tracker'
      });
    }
  });

  combined.sort((a, b) => new Date(b.dateSent).getTime() - new Date(a.dateSent).getTime());
  return combined;
};

export const getDashboardTrackerData = async () => {
  if (!supabase) return [];
  const allRows = [];
  const pageSize = 1000;
  let from = 0;
  let hasMore = true;

  while (hasMore) {
    const { data, error } = await supabase
      .from('tracker_tasks')
      .select('consult_date, physio_name, customer_name, customer_phone, session_done, whatsapp_sent_at, primary_category, product_suggested, pain_point')
      .gte('consult_date', '2026-09-01')
      .lte('consult_date', '2026-11-30')
      .eq('is_deleted', false)
      .order('consult_date', { ascending: false })
      .range(from, from + pageSize - 1);

    if (error) {
      console.warn("Could not query dashboard tracker data from Supabase:", error);
      break;
    }

    if (Array.isArray(data) && data.length > 0) {
      allRows.push(...data);
      if (data.length < pageSize) {
        hasMore = false;
      } else {
        from += pageSize;
      }
    } else {
      hasMore = false;
    }

    // Safety ceiling
    if (allRows.length >= 10000) break;
  }

  return allRows.map(r => ({
    Date: r.consult_date || '',
    "Physio Name": r.physio_name?.startsWith('Dr.') ? r.physio_name : `Dr. ${r.physio_name || 'Physio'}`,
    "Customer Name": r.customer_name || '',
    "Customer Number": r.customer_phone || '',
    "Physio session Done": r.session_done || 'No',
    "Whatsapp followup done": r.whatsapp_sent_at ? 'Yes' : 'No',
    "Primary Category": r.primary_category || 'Mattress',
    "Product suggested": r.product_suggested || '',
    "Customer Concern/Painpoint": r.pain_point || ''
  }));
};

export const getLeaderboardReport = async (targetDateStr = null) => {
  if (!supabase) throw new Error("Supabase is not configured.");

  // If targetDateStr is not provided, calculate Yesterday in local date
  let targetDate;
  if (targetDateStr) {
    const [year, month, day] = targetDateStr.split('-').map(Number);
    targetDate = new Date(year, month - 1, day);
  } else {
    targetDate = new Date();
    targetDate.setDate(targetDate.getDate() - 1);
  }

  const startOfDay = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate(), 0, 0, 0, 0);
  const endOfDay = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate(), 23, 59, 59, 999);

  const startISO = startOfDay.toISOString();
  const endISO = endOfDay.toISOString();

  // 1. Fetch all registered physios from profiles
  const { data: physios, error: physiosError } = await supabase
    .from('profiles')
    .select('id, full_name, role')
    .eq('role', 'physio');

  if (physiosError) throw physiosError;

  // 2. Fetch sessions created within this date range
  const { data: sessions, error: sessionsError } = await supabase
    .from('patient_sessions')
    .select(`
      id,
      duration_seconds,
      created_at,
      patient_id,
      patients!patient_id (
        id,
        name,
        physio_id,
        profiles!physio_id (id, full_name)
      )
    `)
    .gte('created_at', startISO)
    .lte('created_at', endISO);

  if (sessionsError) throw sessionsError;

  // 3. Map & Aggregate stats per physio
  const physioMap = new Map();
  (physios || []).forEach(p => {
    physioMap.set(p.id, {
      id: p.id,
      name: p.full_name || 'Unnamed Physio',
      designation: 'Physiotherapist',
      qualifiedClicks: 0,
      totalSessions: 0,
      totalTime: 0,
      patientsCount: new Set(),
      rawQualifiedClicks: 0,
    });
  });

  // Aggregate sessions
  (sessions || []).forEach(s => {
    const patient = s.patients;
    if (!patient) return;
    const physioId = patient.physio_id || 'unknown';
    const physioName = patient.profiles?.full_name || 'Dr. Unknown';

    if (!physioMap.has(physioId)) {
      physioMap.set(physioId, {
        id: physioId,
        name: physioName,
        designation: 'Physiotherapist',
        qualifiedClicks: 0,
        totalSessions: 0,
        totalTime: 0,
        patientsCount: new Set(),
        rawQualifiedClicks: 0,
      });
    }

    const entry = physioMap.get(physioId);
    const duration = s.duration_seconds || 0;
    // Formula: min(t_i / 30, 1)
    const sessionQualified = Math.min(duration / 30, 1);

    entry.rawQualifiedClicks += sessionQualified;
    entry.totalSessions += 1;
    entry.totalTime += duration;
    if (patient.id) {
      entry.patientsCount.add(patient.id);
    }
  });

  const leaderboard = Array.from(physioMap.values()).map(p => {
    const roundedClicks = Math.round(p.rawQualifiedClicks * 10) / 10;
    return {
      id: p.id,
      name: p.name,
      designation: p.designation,
      rawScore: p.rawQualifiedClicks,
      qualifiedClicks: roundedClicks,
      totalSessions: p.totalSessions,
      totalTime: p.totalTime,
      uniquePatients: p.patientsCount.size,
    };
  });

  // Sort descending: by rawScore, then totalTime, then alphabetical by name
  leaderboard.sort((a, b) => {
    if (b.rawScore !== a.rawScore) return b.rawScore - a.rawScore;
    if (b.totalTime !== a.totalTime) return b.totalTime - a.totalTime;
    return a.name.localeCompare(b.name);
  });

  const rankedLeaderboard = leaderboard.map((item, index) => ({
    ...item,
    rank: index + 1
  }));

  const pad = (n) => String(n).padStart(2, '0');
  const formattedDate = `${targetDate.getFullYear()}-${pad(targetDate.getMonth() + 1)}-${pad(targetDate.getDate())}`;

  return {
    targetDate: formattedDate,
    displayDate: startOfDay.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    }),
    isYesterday: (function() {
      const y = new Date();
      y.setDate(y.getDate() - 1);
      return y.toDateString() === startOfDay.toDateString();
    })(),
    leaderboard: rankedLeaderboard,
    totalTeamSessions: sessions?.length || 0,
    totalTeamQualifiedClicks: Math.round(
      rankedLeaderboard.reduce((acc, curr) => acc + curr.rawScore, 0) * 10
    ) / 10,
  };
};

export const getBodyModelConfig = async () => {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase
      .from('body_model_config')
      .select('*');
    if (error) throw error;
    if (Array.isArray(data) && data.length > 0) {
      const configMap = {};
      data.forEach(item => {
        configMap[item.zone.toLowerCase()] = {
          position: item.position,
          rotation: item.rotation,
          scale: parseFloat(item.scale) || 1.0,
          updated_by_name: item.updated_by_name,
          updated_at: item.updated_at
        };
      });
      localStorage.setItem('medic_zone_coords_v3', JSON.stringify(configMap));
      return configMap;
    }
  } catch (err) {
    console.warn("Could not fetch body_model_config from Supabase:", err.message);
  }
  return null;
};

export const saveBodyZoneCoordinate = async (zone, coordData, physioProfile, previousCoord = null) => {
  if (!supabase || !zone) return;
  try {
    const cleanZone = zone.trim().toLowerCase();
    const position = Array.isArray(coordData) ? coordData : coordData.position;
    const rotation = coordData.rotation || [0, 0, 0];
    const scale = coordData.scale || 1.0;
    const physioName = physioProfile?.full_name || 'Physio';
    const physioId = physioProfile?.id || null;

    // 1. Upsert into body_model_config
    const { error: upsertErr } = await supabase
      .from('body_model_config')
      .upsert({
        zone: cleanZone,
        position,
        rotation,
        scale,
        updated_by: physioId,
        updated_by_name: physioName,
        updated_at: new Date().toISOString()
      }, { onConflict: 'zone' });

    if (upsertErr) throw upsertErr;

    // 2. Insert into body_edit_audit_logs
    await supabase
      .from('body_edit_audit_logs')
      .insert({
        zone: cleanZone,
        previous_coordinates: previousCoord || null,
        new_coordinates: { position, rotation, scale },
        physio_id: physioId,
        physio_name: physioName,
        created_at: new Date().toISOString()
      });

    // Update local storage cache
    const existing = localStorage.getItem('medic_zone_coords_v3');
    const parsed = existing ? JSON.parse(existing) : {};
    parsed[cleanZone] = { position, rotation, scale };
    localStorage.setItem('medic_zone_coords_v3', JSON.stringify(parsed));

    return true;
  } catch (err) {
    console.error("Error saving body zone coordinate:", err);
    throw err;
  }
};

export const getBodyEditAuditLogs = async () => {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase
      .from('body_edit_audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);

    if (error) throw error;
    return data || [];
  } catch (err) {
    console.warn("Could not query body_edit_audit_logs:", err.message);
    return [];
  }
};


