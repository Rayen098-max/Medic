import React, { useState, useMemo } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Camera, ArrowLeft, Loader2, Plus, X, Search, ChevronDown, ChevronRight, Check, Sparkles } from 'lucide-react';
import { z } from 'zod';
import { addPatient, upsertPatient, linkTaskToPatient, getExercises, getPatientById } from '../utils/db';
import { useAuth } from '../context/AuthContext';
import painPointsData from '../data/painPoints.json';

const formSchema = z.object({
  name: z.string().min(1, "Name is required"),
  phone: z.string().min(5, "Phone is required"),
  consultDate: z.string().min(1, "Consult date is required"),
});

function compressImageFile(file, maxWidth = 800, quality = 0.7) {
  return new Promise((resolve) => {
    if (!file || !file.type.startsWith('image/')) {
      resolve(null);
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        let width = img.width;
        let height = img.height;
        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => resolve(e.target.result);
      img.src = e.target.result;
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

function formatConsultDateToISO(rawDate) {
  if (!rawDate) return new Date().toISOString();
  
  if (rawDate === 'Few Days ago') {
    return new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
  }
  if (rawDate === 'a week ago') {
    return new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  }

  // Try parsing directly
  const d = new Date(rawDate);
  if (!isNaN(d.getTime())) {
    return d.toISOString();
  }

  // Parse DD/MM or DD/MM/YYYY
  const parts = String(rawDate).split(/[\/\\]/);
  if (parts.length >= 2) {
    const day = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10) - 1;
    const year = parts.length >= 3 ? parseInt(parts[2], 10) : new Date().getFullYear();
    const parsed = new Date(year, month, day, 12, 0, 0);
    if (!isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }

  return new Date().toISOString();
}

export default function CaptureForm({ initialData = null, onSuccess = null, isEmbedded = false }) {
  const navigate = useNavigate();
  const { profile } = useAuth();

  const getInitialPainPoints = () => {
    if (!initialData) return [];
    if (initialData.painPointId) {
      const raw = String(initialData.painPointId);
      const parts = raw.split(',').map(s => s.trim()).filter(Boolean);
      const valid = parts.filter(id => painPointsData.some(p => p.id === id));
      if (valid.length > 0) return valid;
      const lower = raw.toLowerCase();
      const matched = painPointsData.find(p => 
        p.id.toLowerCase() === lower || 
        p.name.toLowerCase().includes(lower) || 
        lower.includes(p.name.toLowerCase())
      );
      if (matched) return [matched.id];
    }
    if (Array.isArray(initialData.painPointIds)) return initialData.painPointIds;
    return [];
  };

  const getInitialMessage = () => {
    if (!initialData) return '';
    if (initialData.whatsappMessage) return initialData.whatsappMessage;
    if (initialData.conditionNotes?.whatsappMessage) return initialData.conditionNotes.whatsappMessage;
    if (initialData.conditionNotes && typeof initialData.conditionNotes === 'object') {
      const vals = Object.values(initialData.conditionNotes).filter(v => typeof v === 'string' && v.trim().length > 0);
      if (vals.length > 0) return vals[0];
    }
    return initialData.comments || initialData.Comments || '';
  };

  // Scoped key for persisting active draft in localStorage
  // Prioritize customer phone + date so draft key never drifts if row.id changes between sheet & Supabase
  const cleanPhone = initialData?.phone ? String(initialData.phone).replace(/\D/g, '').slice(-10) : '';
  const rawCleanDate = initialData?.consultDate ? String(initialData.consultDate).trim().replace(/[\\\/]/g, '-') : '';
  const normalizedDate = (() => {
    if (!initialData?.consultDate) return '';
    const str = String(initialData.consultDate).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
    const parts = str.split(/[\/\-\.]/);
    if (parts.length >= 3) {
      if (parts[0].length === 4) return `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`;
      const day = parts[0].padStart(2, '0');
      const month = parts[1].padStart(2, '0');
      const year = parts[2].length === 2 ? '20' + parts[2] : parts[2];
      return `${year}-${month}-${day}`;
    }
    return rawCleanDate;
  })();

  const cleanDate = normalizedDate || rawCleanDate;

  const targetKey = (cleanPhone && cleanDate)
    ? `cust_${cleanPhone}_${cleanDate}`
    : cleanPhone
      ? `phone_${cleanPhone}`
      : initialData?.tracker_id
        ? `tracker_${initialData.tracker_id}`
        : initialData?.id
          ? `patient_${initialData.id}`
          : (initialData?.name ? `name_${String(initialData.name).trim().toLowerCase()}` : 'standalone_new');

  const draftStorageKey = `medic_draft_${targetKey}`;
  const legacyStorageKeys = [
    (cleanPhone && rawCleanDate && rawCleanDate !== cleanDate) ? `medic_draft_cust_${cleanPhone}_${rawCleanDate}` : null,
    initialData?.tracker_id ? `medic_draft_tracker_${initialData.tracker_id}` : null,
    initialData?.id ? `medic_draft_patient_${initialData.id}` : null,
    cleanPhone ? `medic_draft_phone_${cleanPhone}` : null,
  ].filter(Boolean);

  const loadSavedDraft = (primaryKey, legacyKeys = []) => {
    try {
      const keysToTry = [primaryKey, ...legacyKeys];
      for (const key of keysToTry) {
        const raw = localStorage.getItem(key);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') return parsed;
        }
      }
    } catch (e) {
      console.warn("Error reading draft:", e);
    }
    return null;
  };

  const initialDraft = loadSavedDraft(draftStorageKey, legacyStorageKeys);

  const [formData, _setFormData] = useState(() => {
    if (initialDraft?.formData) return initialDraft.formData;
    return {
      name: initialData?.name || '',
      phone: initialData?.phone ? String(initialData.phone) : '',
      consultDate: initialData?.consultDate || 'Few Days ago',
      painPointIds: getInitialPainPoints(),
      consent: !!initialData
    };
  });
  const [exercises, _setExercises] = useState(() => {
    if (initialDraft?.exercises) return initialDraft.exercises;
    return initialData?.recommendedExercises || [];
  });
  const [customConditions, _setCustomConditions] = useState(() => {
    if (initialDraft?.customConditions) return initialDraft.customConditions;
    return initialData?.customConditions || [];
  });
  const [conditionNotes, _setConditionNotes] = useState(() => {
    if (initialDraft?.conditionNotes) return initialDraft.conditionNotes;
    return initialData?.conditionNotes || {};
  });
  const [whatsappMessage, _setWhatsappMessage] = useState(() => {
    if (initialDraft?.whatsappMessage !== undefined && initialDraft?.whatsappMessage !== null) {
      return initialDraft.whatsappMessage;
    }
    return getInitialMessage();
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [availableExercises, setAvailableExercises] = useState([]);
  const [isDraftActive, setIsDraftActive] = useState(Boolean(initialDraft));
  const [lastSavedTime, setLastSavedTime] = useState(initialDraft?.savedAt || null);
  const [searchTerm, setSearchTerm] = useState('');
  const [expandedZones, setExpandedZones] = useState({});

  const prevTargetKeyRef = React.useRef(targetKey);
  const prevInitialDataIdRef = React.useRef(initialData?.id);
  const hasUserEditedRef = React.useRef(Boolean(initialDraft));

  const markUserEdited = () => {
    hasUserEditedRef.current = true;
  };

  const setFormData = (val) => { markUserEdited(); _setFormData(val); };
  const setExercises = (val) => { markUserEdited(); _setExercises(val); };
  const setCustomConditions = (val) => { markUserEdited(); _setCustomConditions(val); };
  const setConditionNotes = (val) => { markUserEdited(); _setConditionNotes(val); };
  const setWhatsappMessage = (val) => { markUserEdited(); _setWhatsappMessage(val); };

  // Handle customer switching OR arrival of loaded database record
  React.useEffect(() => {
    const isDifferentTarget = prevTargetKeyRef.current !== targetKey;
    const isNewPatientIdLoaded = !prevInitialDataIdRef.current && Boolean(initialData?.id);
    const hasIncomingSavedData = Boolean(
      initialData && (
        initialData.id || 
        (Array.isArray(initialData.recommendedExercises) && initialData.recommendedExercises.length > 0) ||
        (initialData.conditionNotes && Object.keys(initialData.conditionNotes).length > 0)
      )
    );

    if (isDifferentTarget) {
      // Switched to a different customer row
      prevTargetKeyRef.current = targetKey;
      prevInitialDataIdRef.current = initialData?.id;
      const draft = loadSavedDraft(draftStorageKey, legacyStorageKeys);
      if (draft) {
        if (draft.formData) _setFormData(draft.formData);
        if (draft.exercises) _setExercises(draft.exercises);
        if (draft.customConditions) _setCustomConditions(draft.customConditions);
        if (draft.conditionNotes) _setConditionNotes(draft.conditionNotes);
        if (draft.whatsappMessage !== undefined) _setWhatsappMessage(draft.whatsappMessage);
        setIsDraftActive(true);
        setLastSavedTime(draft.savedAt || null);
        hasUserEditedRef.current = true;
      } else if (initialData) {
        _setFormData({
          name: initialData.name || '',
          phone: initialData.phone ? String(initialData.phone) : '',
          consultDate: initialData.consultDate || 'Few Days ago',
          painPointIds: getInitialPainPoints(),
          consent: true
        });
        _setExercises(initialData.recommendedExercises || []);
        _setCustomConditions(initialData.customConditions || []);
        _setConditionNotes(initialData.conditionNotes || {});
        const msg = getInitialMessage();
        _setWhatsappMessage(msg || '');
        setIsDraftActive(false);
        setLastSavedTime(null);
        hasUserEditedRef.current = false;
      } else {
        _setFormData({
          name: '',
          phone: '',
          consultDate: 'Few Days ago',
          painPointIds: [],
          consent: false
        });
        _setExercises([]);
        _setCustomConditions([]);
        _setConditionNotes({});
        _setWhatsappMessage('');
        setIsDraftActive(false);
        setLastSavedTime(null);
        hasUserEditedRef.current = false;
      }
    } else if (isNewPatientIdLoaded || (!hasUserEditedRef.current && hasIncomingSavedData)) {
      // Same customer, but database record has arrived (e.g. getPatients resolved)
      // and the user has not made any unsaved edits yet.
      prevInitialDataIdRef.current = initialData?.id;
      const draft = loadSavedDraft(draftStorageKey, legacyStorageKeys);
      if (!draft && initialData) {
        _setFormData(prev => ({
          ...prev,
          name: initialData.name || prev.name,
          phone: initialData.phone ? String(initialData.phone) : prev.phone,
          consultDate: initialData.consultDate || prev.consultDate,
          painPointIds: getInitialPainPoints(),
          consent: true
        }));
        _setExercises(initialData.recommendedExercises || []);
        _setCustomConditions(initialData.customConditions || []);
        _setConditionNotes(initialData.conditionNotes || {});
        const msg = getInitialMessage();
        _setWhatsappMessage(msg || '');
        setIsDraftActive(false);
        setLastSavedTime(null);
      }
    }
  }, [
    targetKey, 
    draftStorageKey, 
    initialData?.id, 
    initialData?.recommendedExercises, 
    initialData?.conditionNotes,
    initialData?.customConditions,
    initialData?.whatsappMessage
  ]);

  // Auto-save draft whenever user modifies any input (debounced by 300ms)
  React.useEffect(() => {
    // Only auto-save to localStorage if user has made an active edit or draft was already active
    if (!hasUserEditedRef.current && !isDraftActive) return;

    const timer = setTimeout(() => {
      const hasContent = 
        Boolean(formData.name || formData.phone || formData.painPointIds?.length > 0) ||
        exercises.length > 0 ||
        customConditions.length > 0 ||
        Object.keys(conditionNotes).length > 0 ||
        Boolean(whatsappMessage);

      if (hasContent) {
        const payload = {
          formData,
          exercises,
          customConditions,
          conditionNotes,
          whatsappMessage,
          savedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        };
        try {
          localStorage.setItem(draftStorageKey, JSON.stringify(payload));
          setIsDraftActive(true);
          setLastSavedTime(payload.savedAt);
        } catch (e) {
          console.warn("Could not save draft:", e);
        }
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [formData, exercises, customConditions, conditionNotes, whatsappMessage, draftStorageKey, isDraftActive]);

  // Ensure full record (exercises & notes) is loaded if opened with existing patientId
  React.useEffect(() => {
    if (initialData?.id && (!exercises || exercises.length === 0)) {
      getPatientById(initialData.id)
        .then(p => {
          if (p) {
            if (p.recommendedExercises && Array.isArray(p.recommendedExercises) && p.recommendedExercises.length > 0) {
              _setExercises(p.recommendedExercises);
            }
            if (p.conditionNotes && typeof p.conditionNotes === 'object') {
              _setConditionNotes(prev => ({ ...p.conditionNotes, ...prev }));
            }
            if (p.customConditions && Array.isArray(p.customConditions) && p.customConditions.length > 0) {
              _setCustomConditions(p.customConditions);
            }
            if (p.conditionNotes?.whatsappMessage && !whatsappMessage) {
              _setWhatsappMessage(p.conditionNotes.whatsappMessage);
            }
          }
        })
        .catch(console.warn);
    }
  }, [initialData?.id]);

  // Synchronous flush on visibility change (switching tabs) or beforeunload
  React.useEffect(() => {
    const handleSyncSave = () => {
      if (!hasUserEditedRef.current && !isDraftActive) return;
      const hasContent = 
        Boolean(formData.name || formData.phone || formData.painPointIds?.length > 0) ||
        exercises.length > 0 ||
        customConditions.length > 0 ||
        Object.keys(conditionNotes).length > 0 ||
        Boolean(whatsappMessage);

      if (hasContent) {
        const payload = {
          formData,
          exercises,
          customConditions,
          conditionNotes,
          whatsappMessage,
          savedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        };
        try {
          localStorage.setItem(draftStorageKey, JSON.stringify(payload));
          setIsDraftActive(true);
        } catch (e) {
          console.warn("Could not save draft on tab switch:", e);
        }
      }
    };

    document.addEventListener('visibilitychange', handleSyncSave);
    window.addEventListener('beforeunload', handleSyncSave);
    return () => {
      document.removeEventListener('visibilitychange', handleSyncSave);
      window.removeEventListener('beforeunload', handleSyncSave);
    };
  }, [formData, exercises, customConditions, conditionNotes, whatsappMessage, draftStorageKey, isDraftActive]);

  // Calculate suggested exercises based on selected condition zones
  const suggestedExercises = useMemo(() => {
    if (!availableExercises || availableExercises.length === 0) return [];
    const selectedZones = new Set();
    formData.painPointIds.forEach(id => {
      const pt = painPointsData.find(p => p.id === id);
      if (pt?.zone) selectedZones.add(pt.zone.toLowerCase().trim());
    });
    customConditions.forEach(c => {
      if (c.zone) selectedZones.add(c.zone.toLowerCase().trim());
    });
    if (selectedZones.size === 0) return [];

    return availableExercises.filter(ex => {
      const exZone = (ex.zone || ex.category || '').toLowerCase();
      const exName = (ex.name || '').toLowerCase();
      return Array.from(selectedZones).some(z => 
        exZone.includes(z) || z.includes(exZone) || exName.includes(z)
      );
    }).slice(0, 8);
  }, [formData.painPointIds, customConditions, availableExercises]);

  const handleDiscardDraft = () => {
    if (window.confirm("Discard draft and restore original data from sheet?")) {
      try {
        localStorage.removeItem(draftStorageKey);
        legacyStorageKeys.forEach(k => {
          try { localStorage.removeItem(k); } catch (e) {}
        });
      } catch (e) {}
      setIsDraftActive(false);
      setLastSavedTime(null);
      hasUserEditedRef.current = false;
      if (initialData) {
        setFormData({
          name: initialData.name || '',
          phone: initialData.phone ? String(initialData.phone) : '',
          consultDate: initialData.consultDate || 'Few Days ago',
          painPointIds: getInitialPainPoints(),
          consent: true
        });
        setExercises(initialData.recommendedExercises || []);
        setCustomConditions(initialData.customConditions || []);
        setConditionNotes(initialData.conditionNotes || {});
        setWhatsappMessage(getInitialMessage());
      } else {
        setFormData({
          name: '',
          phone: '',
          consultDate: 'Few Days ago',
          painPointIds: [],
          consent: false
        });
        setExercises([]);
        setCustomConditions([]);
        setConditionNotes({});
        setWhatsappMessage('');
      }
    }
  };

  React.useEffect(() => {
    const fetchExercises = async () => {
      try {
        const data = await getExercises();
        setAvailableExercises(data || []);
      } catch (err) {
        console.error('Error fetching exercises:', err);
      }
    };
    fetchExercises();
  }, []);

  const handleImageUpload = async (index, e) => {
    const file = e.target.files?.[0];
    if (file) {
      const compressed = await compressImageFile(file, 800, 0.7);
      if (compressed) {
        const newExercises = [...exercises];
        newExercises[index].image = compressed;
        setExercises(newExercises);
      }
    }
  };

  const addExercise = () => setExercises([...exercises, { name: '', image: '', instructions: '', duration: '', sets: '', week: '1', customPlan: '' }]);
  const removeExercise = (index) => setExercises(exercises.filter((_, i) => i !== index));

  const handleSubmit = async (e) => {
    e.preventDefault();
    
    try {
      formSchema.parse({
        name: formData.name,
        phone: formData.phone,
        consultDate: formData.consultDate
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        alert("Validation error: " + error.errors.map(e => e.message).join(', '));
        return;
      }
    }

    if (!formData.consent) {
      alert("Please confirm customer consent to proceed.");
      return;
    }

    setIsSubmitting(true);

    // Setup Base Fallback
    let matchedPointIds = formData.painPointIds;
    let finalTranscription = "Manual condition selection.";

    await new Promise(r => setTimeout(r, 600));

    const primaryPoint = painPointsData.find(p => p.id === matchedPointIds[0]) || (customConditions.length > 0 ? customConditions[0] : null);

    const customConditionsPayload = customConditions.map((c, i) => ({
        id: `CUSTOM_${Date.now()}_${i}`,
        name: c.name,
        zone: c.zone,
        description: c.message,
        dos: [],
        donts: []
    }));

    const combinedNotes = { ...conditionNotes };
    customConditionsPayload.forEach((c, i) => {
        combinedNotes[c.id] = customConditions[i].notes;
    });

    const newPatient = {
      name: formData.name,
      phone: formData.phone,
      painArea: primaryPoint ? primaryPoint.zone : 'lower_back',
      painPointId: matchedPointIds.join(','),
      customConditions: customConditionsPayload,
      transcription: finalTranscription,
      sleepPosition: 'Unknown',
      physio_id: profile?.id,
      consultDate: formatConsultDateToISO(formData.consultDate),
      recommendedExercises: exercises,
      conditionNotes: { ...combinedNotes, whatsappMessage },
      tracker_id: initialData?.tracker_id || null
    };

    try {
      const patientIdToUpdate = initialData?.id || null;
      const id = await upsertPatient(newPatient, patientIdToUpdate);
      
      // If linked to a task in tracker_tasks, update the task in Supabase
      if (initialData?.tracker_id || formData.phone) {
        await linkTaskToPatient(initialData?.tracker_id, id, {
          phone: formData.phone || initialData?.phone,
          date: initialData?.consultDate || formData.consultDate,
          name: formData.name || initialData?.name
        });
      }

      // Clear the local draft upon successful save
      try {
        localStorage.removeItem(draftStorageKey);
        legacyStorageKeys.forEach(k => {
          try { localStorage.removeItem(k); } catch (e) {}
        });
      } catch (e) {}
      setIsDraftActive(false);
      hasUserEditedRef.current = false;

      setIsSubmitting(false);
      alert(`Card processed successfully! Portal generated at /r/${id}`);
      
      if (onSuccess) {
        onSuccess(id);
      } else {
        navigate('/admin');
      }
    } catch (error) {
      setIsSubmitting(false);
      alert("Error saving patient to database: " + error.message);
    }
  };

  const formContent = (
    <form onSubmit={handleSubmit} className={isEmbedded ? "space-y-6" : "glass-panel p-6 sm:p-8 space-y-6"}>
      {isDraftActive && (
        <div className="flex items-center justify-between px-3.5 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-mono">
          <div className="flex items-center gap-2">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
            </span>
            <span>Draft auto-saved {lastSavedTime ? `at ${lastSavedTime}` : ''} (saved in your browser)</span>
          </div>
          <button 
            type="button" 
            onClick={handleDiscardDraft} 
            className="text-xs text-muted-foreground hover:text-destructive underline cursor-pointer ml-3 font-sans"
            title="Discard draft and reset"
          >
            Discard Draft
          </button>
        </div>
      )}
      
      <div>
        <label className="block text-sm font-medium text-muted-foreground mb-2">Customer Name</label>
        <input 
          required
          type="text" 
          value={formData.name}
          onChange={e => setFormData({...formData, name: e.target.value})}
          placeholder="e.g. John Doe"
          className="w-full px-3.5 py-2.5 rounded-lg border border-input bg-card text-foreground text-sm shadow-xs focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all placeholder:text-muted-foreground" 
        />
      </div>

      <div>
        <label className="block text-sm font-medium text-muted-foreground mb-2">Phone Number (WhatsApp)</label>
        <input 
          required
          type="tel" 
          value={formData.phone}
          onChange={e => setFormData({...formData, phone: e.target.value})}
          placeholder="e.g. 9876543210"
          className="w-full px-3.5 py-2.5 rounded-lg border border-input bg-card text-foreground text-sm shadow-xs focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all placeholder:text-muted-foreground" 
        />
      </div>

      <div>
        <label className="block text-sm font-medium text-muted-foreground mb-2">Consult Date</label>
        <select
          required
          value={formData.consultDate}
          onChange={e => setFormData({...formData, consultDate: e.target.value})}
          className="w-full px-3.5 py-2.5 rounded-lg border border-input bg-card text-foreground text-sm shadow-xs focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all cursor-pointer"
        >
          {formData.consultDate && !['Few Days ago', 'a week ago'].includes(formData.consultDate) && (
            <option value={formData.consultDate} style={{ backgroundColor: '#1e293b', color: '#f8fafc' }}>{formData.consultDate}</option>
          )}
          <option value="Few Days ago" style={{ backgroundColor: '#1e293b', color: '#f8fafc' }}>Few Days ago</option>
          <option value="a week ago" style={{ backgroundColor: '#1e293b', color: '#f8fafc' }}>a week ago</option>
        </select>
      </div>

      <div>
        <div className="flex justify-between items-center mb-3">
          <label className="block text-sm font-semibold text-foreground">Manual Condition Selection (Select up to 5)</label>
          <button 
            type="button" 
            onClick={() => setCustomConditions([...customConditions, { zone: '', name: '', message: '', notes: '' }])} 
            className="clinical-btn text-xs py-1.5 px-3"
          >
            + Add Custom Condition
          </button>
        </div>

        {customConditions.length > 0 && (
          <div className="space-y-3 mb-4">
            {customConditions.map((cond, i) => (
              <div key={i} className="p-4 rounded-xl bg-card/60 dark:bg-card/40 border border-border/80 shadow-xs relative">
                <button 
                  type="button" 
                  onClick={() => setCustomConditions(customConditions.filter((_, idx) => idx !== i))} 
                  className="absolute top-3 right-3 text-destructive hover:text-destructive/80 transition-colors p-1"
                  title="Remove condition"
                >
                  <X size={16} />
                </button>
                
                <div className="mb-3">
                  <label className="block text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">Body Part (For glowing effect)</label>
                  <select 
                    value={cond.zone || ''}
                    onChange={(e) => {
                      const newConds = [...customConditions];
                      newConds[i].zone = e.target.value;
                      setCustomConditions(newConds);
                    }}
                    required
                    className="w-full px-3 py-2 rounded-lg border border-input bg-card text-foreground text-sm shadow-xs focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none cursor-pointer"
                  >
                    <option value="" style={{ backgroundColor: '#1e293b', color: '#f8fafc' }}>Select body part...</option>
                    {Object.keys(painPointsData.reduce((acc, point) => { if(point.zone) acc[point.zone] = true; return acc; }, {})).map(z => (
                      <option key={z} value={z} style={{ backgroundColor: '#1e293b', color: '#f8fafc' }}>{z}</option>
                    ))}
                  </select>
                </div>

                <div className="mb-3">
                  <label className="block text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">Condition Name</label>
                  <input 
                    type="text"
                    value={cond.name || ''}
                    onChange={(e) => {
                      const newConds = [...customConditions];
                      newConds[i].name = e.target.value;
                      setCustomConditions(newConds);
                    }}
                    required
                    placeholder="e.g., Unspecified Neck Pain"
                    className="w-full px-3 py-2 rounded-lg border border-input bg-card text-foreground text-sm shadow-xs focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none placeholder:text-muted-foreground"
                  />
                </div>

                <div className="mb-3">
                  <span className="block text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">Personalized Message (Required)</span>
                  <textarea 
                    value={cond.notes || ''} 
                    onChange={(e) => {
                      const newConds = [...customConditions];
                      newConds[i].notes = e.target.value;
                      setCustomConditions(newConds);
                    }}
                    rows={2}
                    required
                    placeholder="e.g., Hi John, it was great seeing you today! Let's get that back pain sorted."
                    className="w-full px-3 py-2 rounded-lg border border-input bg-card text-foreground text-sm shadow-xs focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none resize-y placeholder:text-muted-foreground"
                  />
                </div>
                
                <div>
                  <span className="block text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">Condition Info (Optional)</span>
                  <textarea 
                    value={cond.message || ''} 
                    onChange={(e) => {
                      const newConds = [...customConditions];
                      newConds[i].message = e.target.value;
                      setCustomConditions(newConds);
                    }}
                    rows={2}
                    placeholder="e.g., Information about this specific condition..."
                    className="w-full px-3 py-2 rounded-lg border border-input bg-card text-foreground text-sm shadow-xs focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none resize-y placeholder:text-muted-foreground"
                  />
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Real-time Condition Search (Task 10 Requirement) */}
        <div className="relative mb-3">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground pointer-events-none" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search conditions (e.g. Cervical, Sciatica, Disc, Knee)..."
            className="w-full pl-9 pr-8 py-2 rounded-lg border border-input bg-card text-foreground text-sm shadow-xs focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none placeholder:text-muted-foreground"
          />
          {searchTerm && (
            <button
              type="button"
              onClick={() => setSearchTerm('')}
              className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X size={15} />
            </button>
          )}
        </div>

        {/* Collapsible Accordion by Body Part (Task 10 Requirement) */}
        <div className="max-h-[300px] overflow-y-auto rounded-xl border border-border/70 bg-card/40 p-2 space-y-2">
          {Object.entries(painPointsData.reduce((acc, point) => {
            if (!acc[point.zone]) acc[point.zone] = [];
            acc[point.zone].push(point);
            return acc;
          }, {})).map(([zoneName, points]) => {
            const filteredPoints = points.filter(p => {
              if (!searchTerm) return true;
              const term = searchTerm.toLowerCase();
              return p.name.toLowerCase().includes(term) || p.id.toLowerCase().includes(term);
            });

            if (filteredPoints.length === 0) return null;

            const selectedCount = points.filter(p => formData.painPointIds.includes(p.id)).length;
            const isAutoExpanded = Boolean(searchTerm) || selectedCount > 0;
            const isExpanded = expandedZones[zoneName] !== undefined ? expandedZones[zoneName] : isAutoExpanded;

            return (
              <div key={zoneName} className="rounded-lg border border-border/50 bg-card/60 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setExpandedZones(prev => ({ ...prev, [zoneName]: !isExpanded }))}
                  className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-muted/30 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    {isExpanded ? <ChevronDown size={14} className="text-primary" /> : <ChevronRight size={14} className="text-muted-foreground" />}
                    <span className="text-xs font-bold text-foreground uppercase tracking-wider">{zoneName}</span>
                    <span className="text-[10px] text-muted-foreground">({filteredPoints.length})</span>
                  </div>
                  {selectedCount > 0 && (
                    <span className="text-[10px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-2 py-0.5 rounded-full">
                      {selectedCount} selected
                    </span>
                  )}
                </button>

                {isExpanded && (
                  <div className="p-3 pt-1 border-t border-border/40 space-y-1.5 bg-background/30">
                    {filteredPoints.map(p => (
                      <label key={p.id} className="flex items-center gap-3 cursor-pointer text-sm text-foreground hover:text-primary transition-colors py-1">
                        <input 
                          type="checkbox" 
                          checked={formData.painPointIds.includes(p.id)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              const existingInZone = formData.painPointIds.find(id => points.find(pt => pt.id === id));
                              let newIds = [...formData.painPointIds];
                              if (existingInZone) {
                                newIds = newIds.filter(id => id !== existingInZone);
                              }
                              setFormData({...formData, painPointIds: [...newIds, p.id]});
                            } else {
                              setFormData({...formData, painPointIds: formData.painPointIds.filter(id => id !== p.id)});
                            }
                          }}
                          className="size-4 rounded border-input text-primary accent-primary cursor-pointer"
                        />
                        <span className="font-medium text-xs sm:text-sm">{p.id} - {p.name}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {formData.painPointIds.length > 0 && (
        <div className="space-y-3">
          <label className="block text-sm font-semibold text-foreground">Condition Notes</label>
          {formData.painPointIds.map(id => {
            const point = painPointsData.find(p => p.id === id);
            if (!point) return null;
            return (
              <div key={id} className="p-4 rounded-xl bg-card/60 dark:bg-card/40 border border-border/80 shadow-xs space-y-3">
                <label className="block text-xs font-bold text-primary uppercase tracking-wider">Notes for: {point.name}</label>
                
                <div>
                  <span className="block text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">Paragraph 1: Personalized Message & Greetings (Editable)</span>
                  <textarea 
                    value={conditionNotes[id] || ''} 
                    onChange={(e) => setConditionNotes({...conditionNotes, [id]: e.target.value})}
                    rows={3}
                    placeholder="e.g., Hi John, it was great seeing you today! Let's get that back pain sorted."
                    className="w-full px-3 py-2 rounded-lg border border-input bg-card text-foreground text-sm shadow-xs focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none resize-y placeholder:text-muted-foreground"
                  />
                </div>
                
                <div>
                  <span className="block text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">Paragraph 2: Predefined Condition Info (Auto-appended)</span>
                  <div className="w-full p-3 rounded-lg bg-muted/40 border border-dashed border-border text-muted-foreground text-xs italic leading-relaxed">
                    The system will automatically append predefined information for this condition here, including up to 5 common issues and a reference to check the exercises section.
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div>
        <label className="block text-sm font-semibold text-foreground mb-3">Recommended Exercises (Optional)</label>
        
        {/* Suggested Exercises based on Condition Zone (Task 10 Requirement) */}
        {suggestedExercises.length > 0 && (
          <div className="mb-3 p-3 rounded-xl border border-primary/20 bg-primary/5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-primary mb-2">
              <Sparkles size={14} />
              <span>Suggested Exercises for Selected Conditions (Click to add):</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {suggestedExercises.map(s => {
                const isAlreadyAdded = exercises.some(ex => ex.name?.toLowerCase() === s.name?.toLowerCase());
                return (
                  <button
                    key={s.id}
                    type="button"
                    disabled={isAlreadyAdded}
                    onClick={() => {
                      if (!isAlreadyAdded) {
                        setExercises([...exercises, {
                          name: s.name,
                          image: s.image_url || '',
                          instructions: s.instructions || '',
                          duration: '5',
                          sets: '10',
                          week: '1',
                          customPlan: ''
                        }]);
                      }
                    }}
                    className={`text-xs px-2.5 py-1 rounded-full border transition-all flex items-center gap-1 cursor-pointer ${
                      isAlreadyAdded 
                        ? 'bg-muted/40 text-muted-foreground border-border/50 cursor-default opacity-60' 
                        : 'bg-card text-foreground border-primary/30 hover:border-primary hover:bg-primary/10'
                    }`}
                  >
                    {isAlreadyAdded ? <Check size={11} className="text-emerald-500" /> : <Plus size={11} className="text-primary" />}
                    <span>{s.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {exercises.map((ex, i) => (
          <div key={i} className="p-4 rounded-xl bg-card/60 dark:bg-card/40 border border-border/80 shadow-xs mb-3 relative space-y-3">
            <button 
              type="button" 
              onClick={() => removeExercise(i)} 
              className="absolute top-3 right-3 text-destructive hover:text-destructive/80 transition-colors p-1"
              title="Remove exercise"
            >
              <X size={16} />
            </button>
            
            <div>
              <label className="block text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">Exercise Name</label>
              <input 
                type="text"
                value={ex.name || ''}
                onChange={(e) => {
                  const newEx = [...exercises];
                  newEx[i].name = e.target.value;
                  setExercises(newEx);
                }}
                placeholder="e.g., Neck Side Bends"
                className="w-full px-3 py-2 rounded-lg border border-input bg-card text-foreground text-sm shadow-xs focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none placeholder:text-muted-foreground"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">Exercise Image</label>
              <input 
                type="file" 
                accept="image/*" 
                onChange={(e) => handleImageUpload(i, e)} 
                className="text-foreground text-sm w-full file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-semibold file:bg-primary/10 file:text-primary hover:file:bg-primary/20 cursor-pointer" 
              />
              {ex.image && <img src={ex.image} alt="Preview" className="mt-2 w-24 h-24 object-cover rounded-lg border border-border" />}
            </div>
            
            <div>
              <label className="block text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">Instructions</label>
              <textarea 
                value={ex.instructions} 
                onChange={(e) => {
                  const newEx = [...exercises];
                  newEx[i].instructions = e.target.value;
                  setExercises(newEx);
                }}
                rows={3}
                placeholder="e.g., Hold for 30 seconds, repeat 3 times."
                className="w-full px-3 py-2 rounded-lg border border-input bg-card text-foreground text-sm shadow-xs focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none resize-y placeholder:text-muted-foreground"
              />
            </div>

            <div className="pt-3 border-t border-border/60">
              <label className="block text-xs font-bold text-primary uppercase tracking-wider mb-2">Plan for the exercise</label>
              <div className="flex gap-3 flex-wrap mb-3">
                <div className="flex-1 min-w-[100px]">
                  <label className="block text-xs font-medium text-muted-foreground mb-1">Duration (min)</label>
                  <select 
                    value={ex.duration || ''}
                    onChange={(e) => {
                      const newEx = [...exercises];
                      newEx[i].duration = e.target.value;
                      setExercises(newEx);
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-input bg-card text-foreground text-sm shadow-xs focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none cursor-pointer"
                  >
                    <option value="" style={{ backgroundColor: '#1e293b', color: '#f8fafc' }}>Select</option>
                    {Array.from({length: 60}, (_, idx) => idx + 1).map(num => (
                      <option key={num} value={num} style={{ backgroundColor: '#1e293b', color: '#f8fafc' }}>{num} min</option>
                    ))}
                  </select>
                </div>
                <div className="flex-1 min-w-[100px]">
                  <label className="block text-xs font-medium text-muted-foreground mb-1">Sets</label>
                  <select 
                    value={ex.sets || ''}
                    onChange={(e) => {
                      const newEx = [...exercises];
                      newEx[i].sets = e.target.value;
                      setExercises(newEx);
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-input bg-card text-foreground text-sm shadow-xs focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none cursor-pointer"
                  >
                    <option value="" style={{ backgroundColor: '#1e293b', color: '#f8fafc' }}>Select</option>
                    {Array.from({length: 60}, (_, idx) => idx + 1).map(num => (
                      <option key={num} value={num} style={{ backgroundColor: '#1e293b', color: '#f8fafc' }}>{num}</option>
                    ))}
                  </select>
                </div>
                <div className="flex-1 min-w-[120px]">
                  <label className="block text-xs font-medium text-muted-foreground mb-1">Week</label>
                  <select 
                    value={ex.week || '1'}
                    onChange={(e) => {
                      const newEx = [...exercises];
                      newEx[i].week = e.target.value;
                      setExercises(newEx);
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-input bg-card text-foreground text-sm shadow-xs focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none cursor-pointer"
                  >
                    <option value="1" style={{ backgroundColor: '#1e293b', color: '#f8fafc' }}>Week 1</option>
                    <option value="2" style={{ backgroundColor: '#1e293b', color: '#f8fafc' }}>Week 2</option>
                    <option value="3" style={{ backgroundColor: '#1e293b', color: '#f8fafc' }}>Week 3</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">Custom Plan (Optional)</label>
                <textarea 
                  value={ex.customPlan || ''} 
                  onChange={(e) => {
                    const newEx = [...exercises];
                    newEx[i].customPlan = e.target.value;
                    setExercises(newEx);
                  }}
                  rows={2}
                  placeholder="e.g., Do these primarily in the morning before breakfast."
                  className="w-full px-3 py-2 rounded-lg border border-input bg-card text-foreground text-sm shadow-xs focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none resize-y placeholder:text-muted-foreground"
                />
              </div>
            </div>
          </div>
        ))}

        <div className="flex gap-3 items-center flex-wrap pt-2">
          <select
            onChange={(e) => {
              if (!e.target.value) return;
              const selectedEx = availableExercises.find(a => a.id === e.target.value);
              if (selectedEx) {
                setExercises([...exercises, { 
                  name: selectedEx.name, 
                  image: selectedEx.image_url || '', 
                  instructions: selectedEx.instructions || '',
                  duration: '',
                  sets: '',
                  week: '1',
                  customPlan: ''
                }]);
                e.target.value = ''; // reset after selection
              }
            }}
            className="flex-1 min-w-[240px] px-3.5 py-2.5 rounded-lg border border-input bg-card text-foreground text-sm font-medium shadow-xs focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none cursor-pointer"
          >
            <option value="" style={{ backgroundColor: '#1e293b', color: '#f8fafc' }}>Select from predefined exercises...</option>
            {availableExercises.map(a => (
              <option key={a.id} value={a.id} style={{ backgroundColor: '#1e293b', color: '#f8fafc' }}>{a.name}</option>
            ))}
          </select>
          <span className="text-xs font-semibold text-muted-foreground px-1">OR</span>
          <button 
            type="button" 
            onClick={addExercise} 
            className="clinical-btn text-xs py-2 px-3 whitespace-nowrap"
          >
            + Add Custom Exercise
          </button>
        </div>
      </div>

      <div>
        <label className="block text-sm font-medium text-muted-foreground mb-2">Personalized WhatsApp Message</label>
        <textarea 
          value={whatsappMessage} 
          onChange={(e) => setWhatsappMessage(e.target.value)}
          rows={4}
          placeholder="e.g., Hi John, it was great seeing you today! Hope your body is treating you better. Let me know if you have any questions."
          className="w-full p-3.5 rounded-lg border border-input bg-card text-foreground text-sm shadow-xs focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none resize-y leading-relaxed placeholder:text-muted-foreground"
        />
      </div>

      <div className="flex items-center gap-3 p-4 rounded-xl bg-primary/10 border border-primary/20">
        <input 
          type="checkbox" 
          id="consent" 
          checked={formData.consent}
          onChange={e => setFormData({...formData, consent: e.target.checked})}
          className="size-5 rounded border-input text-primary accent-primary cursor-pointer"
        />
        <label htmlFor="consent" className="text-sm font-medium text-foreground cursor-pointer select-none">
          Customer agrees to receive their personalized report via link
        </label>
      </div>

      <button 
        type="submit" 
        disabled={!formData.consent || isSubmitting}
        className="w-full mt-4 py-3.5 px-4 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 font-semibold text-base shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {isSubmitting ? <Loader2 className="animate-spin" size={20} /> : 'Process & Generate Portal'}
      </button>
    </form>
  );

  if (isEmbedded) {
    return formContent;
  }

  return (
    <div className="p-6 md:p-10 min-h-screen bg-background text-foreground">
      <div className="max-w-2xl mx-auto">
        <div className="flex items-center gap-4 mb-8">
          <Link to="/" className="text-muted-foreground hover:text-foreground transition-colors p-1">
            <ArrowLeft size={22} />
          </Link>
          <h1 className="text-2xl font-bold tracking-tight text-primary">New Consult Capture</h1>
        </div>
        {formContent}
      </div>
    </div>
  );
}
