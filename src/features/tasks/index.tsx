import { useEffect, useState, useMemo, useCallback } from 'react'
import { RefreshCw, Calendar, ArrowLeft, ChevronRight, Layers, Users, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ConfigDrawer } from '@/components/config-drawer'
import { Header } from '@/components/layout/header'
import { Main } from '@/components/layout/main'
import { ProfileDropdown } from '@/components/profile-dropdown'
import { Search } from '@/components/search'
import { ThemeSwitch } from '@/components/theme-switch'
import { TasksTable } from './components/tasks-table'
import { useAuth } from '@/context/AuthContext'
import { getTrackerTasks } from '@/utils/db'
import { MonthCardsHeader, type MonthSummary } from './components/month-cards-header'
import { DateCardsHeader, type DateSummary } from './components/date-cards-header'
import Papa from 'papaparse'
import { toast } from 'sonner'

export interface TrackerRow {
  id?: string;
  Date: string;
  "Physio Name": string;
  "Customer Name": string;
  "Customer Number": string;
  "Physio session Done": string;
  Dates?: string;
  patient_id?: string | null;
  whatsapp_sent_at?: string | null;
  Comments?: string;
  comments?: string;
  "Customer Concern/Painpoint"?: string;
  pain_point?: string;
  "Product suggested"?: string;
  product_suggested?: string;
  "Exercise and changes in lifestyle"?: string;
  "Advice Given "?: string;
  "Primary Category"?: string;
}

const KNOWN_PHYSIOS = ['Aishwarya', 'Gursheen', 'Dipti', 'Rutuja', 'Pooja', 'Hritika', 'Kritika', 'Gaurav', 'Sneha', 'Komal', 'Saanvi', 'Shubhanka'];

const PHYSIO_GID_MAP: Record<string, string> = {
  aishwarya: '1990744835',
  gursheen: '619072851',
  dipti: '1172417453',
  deepti: '1172417453',
  rutuja: '190929216',
  pooja: '1316491541',
  kritika: '1855165590',
  hritika: '1012271925',
  saanvi: '365444088',
  shubhanka: '2001139303',
  komal: '1549395906',
  sneha: '2079054877',
};

// Dynamically compute the rolling 3-month window from current date (e.g. ['2026-11', '2026-10', '2026-09'])
export function getRollingMonthKeys(monthsCount = 3, refDate = new Date()): string[] {
  const keys: string[] = [];
  const d = new Date(refDate);
  for (let i = 0; i < monthsCount; i++) {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    keys.push(`${year}-${month}`);
    d.setMonth(d.getMonth() - 1);
  }
  return keys;
}

export const ALLOWED_MONTH_KEYS = getRollingMonthKeys(3);

const CACHE_KEY = 'medic_tasks_cache_v13';
const CACHE_TIME_KEY = 'medic_tasks_cache_time_v13';

export interface DateMeta {
  isoDate: string;       // "2026-10-15"
  displayDate: string;   // "15 Oct"
  monthKey: string;      // "2026-10"
  monthName: string;     // "October 2026"
  timestamp: number;     // for numeric sorting
}

export function deduplicateTasks(tasks: TrackerRow[]): TrackerRow[] {
  const mapByName = new Map<string, TrackerRow>();
  const mapByPhone = new Map<string, TrackerRow>();
  const result: TrackerRow[] = [];

  for (const t of tasks) {
    const rawName = String(t["Customer Name"] || '').trim().toLowerCase();
    const rawPhone = String(t["Customer Number"] || '').replace(/\D/g, '');
    const cleanPhone = rawPhone.length >= 7 ? rawPhone.slice(-10) : '';
    const dateStr = String(t.Date || '').trim();
    const physioStr = String(t["Physio Name"] || '').trim().toLowerCase();

    // Deduplicate by Name + Date + Physio (if name is valid)
    const nameKey = (rawName && rawName !== 'unknown' && rawName !== 'n/a')
      ? `${physioStr}_${rawName}_${dateStr}`
      : '';

    // Deduplicate by 10-digit Phone + Date + Physio (if phone is valid)
    const phoneKey = cleanPhone
      ? `${physioStr}_${cleanPhone}_${dateStr}`
      : '';

    let existing: TrackerRow | undefined;
    if (nameKey && mapByName.has(nameKey)) {
      existing = mapByName.get(nameKey);
    } else if (phoneKey && mapByPhone.has(phoneKey)) {
      existing = mapByPhone.get(phoneKey);
    }

    if (existing) {
      // Merge records - keep whichever has valid phone number or sent status
      const existingPhone = String(existing["Customer Number"] || '').replace(/\D/g, '');
      const incomingPhone = String(t["Customer Number"] || '').replace(/\D/g, '');
      if (existingPhone.length < 7 && incomingPhone.length >= 7) {
        existing["Customer Number"] = t["Customer Number"];
      }

      const existingName = String(existing["Customer Name"] || '').trim().toLowerCase();
      const incomingName = String(t["Customer Name"] || '').trim().toLowerCase();
      if ((!existingName || existingName === 'unknown' || existingName === 'n/a') && incomingName && incomingName !== 'unknown' && incomingName !== 'n/a') {
        existing["Customer Name"] = t["Customer Name"];
      }

      if (!existing.id && t.id) existing.id = t.id;
      if (!existing.patient_id && t.patient_id) existing.patient_id = t.patient_id;
      if (!existing.whatsapp_sent_at && t.whatsapp_sent_at) existing.whatsapp_sent_at = t.whatsapp_sent_at;
      if (!existing.Comments && (t.Comments || t.comments)) {
        existing.Comments = t.Comments || t.comments;
        existing.comments = t.Comments || t.comments;
      }
      if (!existing.pain_point && (t.pain_point || t["Customer Concern/Painpoint"])) {
        existing.pain_point = t.pain_point || t["Customer Concern/Painpoint"];
        existing["Customer Concern/Painpoint"] = t.pain_point || t["Customer Concern/Painpoint"];
      }
      if (!existing.product_suggested && (t.product_suggested || t["Product suggested"])) {
        existing.product_suggested = t.product_suggested || t["Product suggested"];
        existing["Product suggested"] = t.product_suggested || t["Product suggested"];
      }

      // Update secondary lookup maps
      if (phoneKey && !mapByPhone.has(phoneKey)) mapByPhone.set(phoneKey, existing);
      if (nameKey && !mapByName.has(nameKey)) mapByName.set(nameKey, existing);
    } else {
      const cloned = { ...t };
      result.push(cloned);
      if (nameKey) mapByName.set(nameKey, cloned);
      if (phoneKey) mapByPhone.set(phoneKey, cloned);
    }
  }

  return result;
}

const IGNORED_NON_DATES = [
  'start', 'mid', 'end', 'cc', 'no cc', '..', '...', 'physio', 
  'dates', 'date', 'lbp', 'na', 'n/a', '', 'yes', 'no'
];

export function parseDateMetadata(raw: string, physioName?: string): DateMeta {
  if (!raw) {
    return { isoDate: '', displayDate: 'No Date', monthKey: 'nodate', monthName: 'Other', timestamp: 0 };
  }
  const str = String(raw).trim().replace(/\\/g, '/');

  if (IGNORED_NON_DATES.includes(str.toLowerCase())) {
    return { isoDate: '', displayDate: str, monthKey: 'Other', monthName: 'Other', timestamp: 0 };
  }

  // 1. Check ISO YYYY-MM-DD
  const isoMatch = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    const year = parseInt(isoMatch[1], 10);
    const month = parseInt(isoMatch[2], 10);
    const day = parseInt(isoMatch[3], 10);

    if (year > new Date().getFullYear() + 1 || year < 2024 || month < 1 || month > 12 || day < 1 || day > 31) {
      return { isoDate: '', displayDate: '', monthKey: 'future', monthName: 'Future', timestamp: 0 };
    }

    const dt = new Date(year, month - 1, day);
    const isoDate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const monthKey = `${year}-${String(month).padStart(2, '0')}`;
    const monthName = dt.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    const displayDate = dt.toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
    return { isoDate, displayDate, monthKey, monthName, timestamp: dt.getTime() };
  }

  // 2. Check DD/MM or MM/DD or DD/MM/YYYY
  const slashParts = str.split(/[\/\-\.]/);
  if (slashParts.length >= 2) {
    const p1 = parseInt(slashParts[0], 10);
    const p2 = parseInt(slashParts[1], 10);
    const p3 = slashParts.length >= 3 ? parseInt(slashParts[2], 10) : 2026;
    const year = p3 < 100 ? 2000 + p3 : p3;

    // Dr. Kritika writes Month / Day / Year (MM/DD/YYYY)
    // All other physios write Day / Month (DD/MM)
    const isKritika = String(physioName).toLowerCase().includes('kritika');
    const month = isKritika ? p1 : p2;
    const day = isKritika ? p2 : p1;

    if (year >= 2024 && year <= 2027 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const dt = new Date(year, month - 1, day);
      const isoDate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const monthKey = `${year}-${String(month).padStart(2, '0')}`;
      const monthName = dt.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
      const displayDate = dt.toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
      return { isoDate, displayDate, monthKey, monthName, timestamp: dt.getTime() };
    }
  }

  // 3. Fallback for JS Date string
  const dt = new Date(str);
  if (!isNaN(dt.getTime())) {
    const year = dt.getFullYear();
    const month = dt.getMonth() + 1;
    const day = dt.getDate();

    if (year >= 2024 && year <= 2027 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const isoDate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const monthKey = `${year}-${String(month).padStart(2, '0')}`;
      const monthName = dt.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
      const displayDate = dt.toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
      return { isoDate, displayDate, monthKey, monthName, timestamp: dt.getTime() };
    }
  }

  return { isoDate: str, displayDate: str, monthKey: 'Other', monthName: 'Other', timestamp: 0 };
}

export function Tasks() {
  const [data, setData] = useState<TrackerRow[]>([])
  const [loading, setLoading] = useState(true)
  const [isFetching, setIsFetching] = useState(false)
  const [lastSynced, setLastSynced] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(CACHE_TIME_KEY);
      if (saved) {
        const num = Number(saved);
        return !isNaN(num) ? new Date(num).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : saved;
      }
    } catch (_) {}
    return '';
  })
  
  // 3-Level Navigation state (persisted in sessionStorage across tab switches & page refreshes)
  const [viewMode, setViewMode] = useState<'months' | 'dates' | 'list'>(() => {
    try {
      return (sessionStorage.getItem('medic_tasks_view_mode') as 'months' | 'dates' | 'list') || 'months';
    } catch {
      return 'months';
    }
  });
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    try {
      return sessionStorage.getItem('medic_tasks_selected_month') || '';
    } catch {
      return '';
    }
  });
  const [selectedDate, setSelectedDate] = useState<string>(() => {
    try {
      return sessionStorage.getItem('medic_tasks_selected_date') || '';
    } catch {
      return '';
    }
  });
  
  const { profile } = useAuth()

  const fetchTasks = useCallback(async (force = false) => {
    setIsFetching(true);
    const userCacheKey = `${CACHE_KEY}_${profile?.id || 'guest'}`;

    // 1. Check local cache first for instant initial render
    if (!force) {
      const cached = localStorage.getItem(userCacheKey);
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setData(parsed);
            setLoading(false);
          }
        } catch (e) {
          console.warn("Cache parsing error", e);
        }
      }
    }

    try {
      // 2. Fetch from Supabase (fast, indexed authoritative source of truth)
      const supabaseTasks = await getTrackerTasks(profile);
      const attendedSupabase = (supabaseTasks || []).filter(t => {
        const done = String(t.session_done || '').trim().toLowerCase();
        return done === 'yes';
      });

      const dbRows: TrackerRow[] = attendedSupabase.map(t => ({
        id: t.id,
        Date: t.consult_date || '',
        "Physio Name": t.physio_name || '',
        "Customer Name": t.customer_name || '',
        "Customer Number": t.customer_phone || '',
        "Physio session Done": t.session_done || '',
        patient_id: t.patient_id,
        whatsapp_sent_at: t.whatsapp_sent_at,
        Comments: t.comments || '',
        comments: t.comments || '',
        "Customer Concern/Painpoint": t.pain_point || '',
        pain_point: t.pain_point || '',
        "Product suggested": t.product_suggested || '',
        product_suggested: t.product_suggested || '',
        "Primary Category": t.primary_category || ''
      }));

      const deduplicated = deduplicateTasks(dbRows);
      setData(deduplicated);
      localStorage.setItem(userCacheKey, JSON.stringify(deduplicated));
      const syncTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      setLastSynced(syncTime);
      localStorage.setItem(CACHE_TIME_KEY, Date.now().toString());
      setLoading(false);
      setIsFetching(false);
      if (force) {
        toast.success("Tasks refreshed with fresh Supabase data!");
      }
    } catch (err) {
      console.error("Error fetching tasks:", err);
      setLoading(false);
      setIsFetching(false);
      toast.error("Failed to load tasks.");
    }
  }, [profile?.id, profile?.role, profile?.full_name])

  useEffect(() => {
    if (profile?.id) {
      fetchTasks();
    }
  }, [profile?.id, fetchTasks])

  // Attach pre-calculated date metadata to each attended task; months are built dynamically from data (no hard-coded month list)
  const enhancedTasks = useMemo(() => {
    return deduplicateTasks(data)
      .map(row => ({
        ...row,
        _meta: parseDateMetadata(row.Date, row['Physio Name'])
      }))
      .filter(t => /^\d{4}-\d{2}$/.test(t._meta.monthKey));
  }, [data]);

  // Level 1: Month Summaries (Sorted descending: October first, September second, etc.)
  const monthSummaries = useMemo<MonthSummary[]>(() => {
    if (enhancedTasks.length === 0) return [];

    const monthMap = new Map<string, {
      monthKey: string;
      monthName: string;
      totalAttended: number;
      filledCount: number;
      sentCount: number;
      timestamp: number;
      datesSet: Set<string>;
    }>();

    enhancedTasks.forEach(task => {
      const { monthKey, monthName, isoDate, timestamp } = task._meta;
      if (!monthKey || monthKey === 'nodate') return;

      if (!monthMap.has(monthKey)) {
        monthMap.set(monthKey, {
          monthKey,
          monthName,
          totalAttended: 0,
          filledCount: 0,
          sentCount: 0,
          timestamp,
          datesSet: new Set<string>()
        });
      }

      const entry = monthMap.get(monthKey)!;
      entry.totalAttended += 1;
      if (isoDate) entry.datesSet.add(isoDate);

      if (task.patient_id) {
        entry.filledCount += 1;
      }
      if (task.whatsapp_sent_at) {
        entry.sentCount += 1;
      }
    });

    const list: MonthSummary[] = Array.from(monthMap.values()).map(m => {
      const pendingCount = Math.max(0, m.totalAttended - m.filledCount);
      const percentage = m.totalAttended > 0
        ? Math.round((m.filledCount / m.totalAttended) * 100)
        : 0;

      return {
        monthKey: m.monthKey,
        monthName: m.monthName,
        totalAttended: m.totalAttended,
        filledCount: m.filledCount,
        sentCount: m.sentCount,
        pendingCount,
        percentage,
        timestamp: m.timestamp,
        dateCount: m.datesSet.size,
      };
    });

    // Sort descending by timestamp (Newest month first!)
    list.sort((a, b) => b.timestamp - a.timestamp);

    return list;
  }, [enhancedTasks]);

  // Level 2: Date Summaries for the selected month (Sorted descending: newest date first!)
  const dateSummaries = useMemo<DateSummary[]>(() => {
    if (!selectedMonth || enhancedTasks.length === 0) return [];

    const dateMap = new Map<string, {
      dateKey: string;
      displayDate: string;
      totalAttended: number;
      filledCount: number;
      sentCount: number;
      timestamp: number;
    }>();

    enhancedTasks
      .filter(t => t._meta.monthKey === selectedMonth)
      .forEach(task => {
        const { isoDate, displayDate, timestamp } = task._meta;
        const key = isoDate || 'nodate';

        if (!dateMap.has(key)) {
          dateMap.set(key, {
            dateKey: key,
            displayDate,
            totalAttended: 0,
            filledCount: 0,
            sentCount: 0,
            timestamp
          });
        }

        const entry = dateMap.get(key)!;
        entry.totalAttended += 1;

        if (task.patient_id) {
          entry.filledCount += 1;
        }
        if (task.whatsapp_sent_at) {
          entry.sentCount += 1;
        }
      });

    const list: DateSummary[] = Array.from(dateMap.values()).map(d => {
      const pendingCount = Math.max(0, d.totalAttended - d.filledCount);
      const percentage = d.totalAttended > 0
        ? Math.round((d.filledCount / d.totalAttended) * 100)
        : 0;

      return {
        dateKey: d.dateKey,
        displayDate: d.displayDate,
        totalAttended: d.totalAttended,
        filledCount: d.filledCount,
        sentCount: d.sentCount,
        pendingCount,
        percentage,
        timestamp: d.timestamp,
      };
    });

    // Sort descending by timestamp (Newest date first!)
    list.sort((a, b) => b.timestamp - a.timestamp);

    return list;
  }, [enhancedTasks, selectedMonth]);

  // Level 3: Tasks for the selected date
  const selectedDateTasks = useMemo(() => {
    if (!selectedDate) return [];
    const dateFiltered = enhancedTasks.filter(t => t._meta.isoDate === selectedDate || t.Date === selectedDate);
    return deduplicateTasks(dateFiltered);
  }, [enhancedTasks, selectedDate]);

  // Active Month Meta info
  const activeMonthMeta = useMemo(() => {
    return monthSummaries.find(m => m.monthKey === selectedMonth);
  }, [monthSummaries, selectedMonth]);

  // Active Date Meta info
  const activeDateMeta = useMemo(() => {
    return dateSummaries.find(d => d.dateKey === selectedDate);
  }, [dateSummaries, selectedDate]);

  // Clear stale sessionStorage if a different physio logs in on the same browser
  useEffect(() => {
    if (!profile?.id) return;
    try {
      const ownerId = sessionStorage.getItem('medic_tasks_owner_id');
      if (ownerId && ownerId !== profile.id) {
        sessionStorage.removeItem('medic_tasks_view_mode');
        sessionStorage.removeItem('medic_tasks_selected_month');
        sessionStorage.removeItem('medic_tasks_selected_date');
        sessionStorage.removeItem('medic_tasks_expanded_row');
        setViewMode('months');
        setSelectedMonth('');
        setSelectedDate('');
      }
      sessionStorage.setItem('medic_tasks_owner_id', profile.id);
    } catch {}
  }, [profile?.id]);

  // Guard against stale sessionStorage when a saved month or date no longer exists in loaded data
  useEffect(() => {
    if (loading) return;
    if (viewMode !== 'months' && selectedMonth && !monthSummaries.some(m => m.monthKey === selectedMonth)) {
      setViewMode('months');
      setSelectedMonth('');
      setSelectedDate('');
      try {
        sessionStorage.setItem('medic_tasks_view_mode', 'months');
        sessionStorage.removeItem('medic_tasks_selected_month');
        sessionStorage.removeItem('medic_tasks_selected_date');
        sessionStorage.removeItem('medic_tasks_expanded_row');
      } catch {}
      return;
    }
    if (viewMode === 'list' && selectedDate && !dateSummaries.some(d => d.dateKey === selectedDate)) {
      setViewMode('dates');
      setSelectedDate('');
      try {
        sessionStorage.setItem('medic_tasks_view_mode', 'dates');
        sessionStorage.removeItem('medic_tasks_selected_date');
        sessionStorage.removeItem('medic_tasks_expanded_row');
      } catch {}
    }
  }, [loading, viewMode, selectedMonth, selectedDate, monthSummaries, dateSummaries]);

  // Navigation Handlers (sync to sessionStorage so state is never lost on refresh/tab switch)
  const handleSelectMonth = (monthKey: string) => {
    setSelectedMonth(monthKey);
    setViewMode('dates');
    try {
      sessionStorage.setItem('medic_tasks_selected_month', monthKey);
      sessionStorage.setItem('medic_tasks_view_mode', 'dates');
    } catch {}
  };

  const handleSelectDate = (dateKey: string) => {
    setSelectedDate(dateKey);
    setViewMode('list');
    try {
      sessionStorage.setItem('medic_tasks_selected_date', dateKey);
      sessionStorage.setItem('medic_tasks_view_mode', 'list');
    } catch {}
  };

  const handleBackToMonths = () => {
    setViewMode('months');
    setSelectedMonth('');
    setSelectedDate('');
    try {
      sessionStorage.setItem('medic_tasks_view_mode', 'months');
      sessionStorage.removeItem('medic_tasks_selected_month');
      sessionStorage.removeItem('medic_tasks_selected_date');
      sessionStorage.removeItem('medic_tasks_expanded_row');
    } catch {}
  };

  const handleBackToDates = () => {
    setViewMode('dates');
    setSelectedDate('');
    try {
      sessionStorage.setItem('medic_tasks_view_mode', 'dates');
      sessionStorage.removeItem('medic_tasks_selected_date');
      sessionStorage.removeItem('medic_tasks_expanded_row');
    } catch {}
  };

  return (
    <>
      <Header fixed>
        <Search className='me-auto' />
        {lastSynced && (
          <span className="text-xs text-muted-foreground mr-1 hidden sm:inline-block">
            Last synced: <span className="font-medium text-foreground">{lastSynced}</span>
          </span>
        )}
        <Button 
          variant='outline' 
          size='sm' 
          className='gap-1.5 h-8 text-xs font-semibold cursor-pointer' 
          onClick={() => fetchTasks(true)} 
          disabled={isFetching}
          title="Fetch fresh tasks from Supabase"
        >
          <RefreshCw size={14} className={isFetching ? "animate-spin" : ""} />
          <span>{isFetching ? "Syncing..." : "Refresh Tasks"}</span>
        </Button>
        <ThemeSwitch />
        <ConfigDrawer />
        <ProfileDropdown />
      </Header>

      <Main className='flex flex-1 flex-col gap-4 sm:gap-6'>
        {/* Dynamic Breadcrumbs & Page Header */}
        <div className='flex flex-wrap items-center justify-between gap-3'>
          <div>
            {/* Breadcrumb path */}
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground mb-1.5 font-medium">
              <button 
                onClick={handleBackToMonths}
                className={`hover:text-primary transition-colors cursor-pointer ${viewMode === 'months' ? 'text-primary font-semibold' : ''}`}
              >
                All Months
              </button>

              {selectedMonth && activeMonthMeta && (
                <>
                  <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/60" />
                  <button 
                    onClick={handleBackToDates}
                    className={`hover:text-primary transition-colors cursor-pointer ${viewMode === 'dates' ? 'text-primary font-semibold' : ''}`}
                  >
                    {activeMonthMeta.monthName}
                  </button>
                </>
              )}

              {selectedDate && activeDateMeta && viewMode === 'list' && (
                <>
                  <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/60" />
                  <span className="text-foreground font-semibold">
                    {activeDateMeta.displayDate}
                  </span>
                </>
              )}
            </div>

            <h2 className='text-2xl font-bold tracking-tight'>
              {viewMode === 'months' && 'Physio Consultation Tasks'}
              {viewMode === 'dates' && `${activeMonthMeta?.monthName || 'Month'} Consultation Dates`}
              {viewMode === 'list' && `${activeDateMeta?.displayDate || 'Date'} Follow-up List`}
            </h2>
            <p className='text-muted-foreground text-sm'>
              {viewMode === 'months' && 'Attended customer consultations grouped by month. Select a month to view its consultation dates.'}
              {viewMode === 'dates' && 'Showing all attended consultation dates (newest first). Click a date card to open its follow-up list.'}
              {viewMode === 'list' && 'Follow up with customers attended on this date via WhatsApp or consult submission.'}
            </p>
          </div>
        </div>

        {/* Loading state */}
        {loading && data.length === 0 ? (
          <div className="flex h-48 items-center justify-center">
            <p className="text-muted-foreground animate-pulse">Loading attended consultations from Supabase...</p>
          </div>
        ) : (
          <>
            {/* LEVEL 1: MONTH CARDS */}
            {viewMode === 'months' && (
              <MonthCardsHeader
                monthSummaries={monthSummaries}
                onSelectMonth={handleSelectMonth}
              />
            )}

            {/* LEVEL 2: DATE CARDS */}
            {viewMode === 'dates' && (
              <DateCardsHeader
                monthName={activeMonthMeta?.monthName || 'Selected Month'}
                dateSummaries={dateSummaries}
                selectedDate={selectedDate}
                onSelectDate={handleSelectDate}
                onBackToMonths={handleBackToMonths}
              />
            )}

            {/* LEVEL 3: TASKS TABLE (NO SCROLL DOWN REQUIRED) */}
            {viewMode === 'list' && (
              <div className="space-y-4">
                {/* Back to Dates action bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 bg-card/50 p-3 rounded-xl border border-border/60">
                  <div className="flex items-center gap-3">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleBackToDates}
                      className="gap-1.5 h-8 px-3 text-xs font-semibold hover:bg-muted/80 cursor-pointer"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      Back to {activeMonthMeta?.monthName || 'Dates'}
                    </Button>
                    <div className="flex items-center gap-2">
                      <Calendar className="h-4 w-4 text-primary" />
                      <span className="font-bold text-sm text-foreground">
                        {activeDateMeta?.displayDate} Consultations
                      </span>
                    </div>
                  </div>

                  {activeDateMeta && (
                    <div className="flex items-center gap-3 text-xs">
                      <span className="text-muted-foreground flex items-center gap-1 font-medium">
                        <Users className="h-3.5 w-3.5" /> {activeDateMeta.totalAttended} Attended
                      </span>
                      <span className="text-emerald-500 flex items-center gap-1 font-semibold">
                        <span className="inline-block w-2 h-2 rounded-full bg-emerald-500 mr-0.5"></span>
                        {activeDateMeta.filledCount} Forms Filled
                      </span>
                      <span className="text-cyan-500 flex items-center gap-1 font-semibold">
                        <Send className="h-3.5 w-3.5" /> {activeDateMeta.sentCount} WhatsApp Sent
                      </span>
                      {activeDateMeta.pendingCount > 0 ? (
                        <span className="bg-amber-500/10 text-amber-500 border border-amber-500/20 px-2 py-0.5 rounded-full font-semibold text-[11px]">
                          {activeDateMeta.pendingCount} Pending Forms
                        </span>
                      ) : (
                        <span className="bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 px-2 py-0.5 rounded-full font-semibold text-[11px]">
                          All Forms Filled
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Immediately visible customer table without any scroll past cards */}
                <TasksTable data={selectedDateTasks} selectedDate={selectedDate} />
              </div>
            )}
          </>
        )}
      </Main>
    </>
  )
}
