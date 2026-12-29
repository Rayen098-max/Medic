import React, { useState, useEffect, useMemo, useCallback } from 'react'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { MessageCircle, Eye, Trash2, Sparkles, Check, FileText } from 'lucide-react'
import CaptureForm from '@/components/CaptureForm'
import { supabase, getPatients, getPatientById, recordFollowup, softDeleteTrackerTask, restoreTrackerTask, markTaskWhatsAppSent, updatePatientStatus, normalizeDateToYMD } from '@/utils/db'
import { useAuth } from '@/context/AuthContext'
import { createMattressShareToken } from '@/features/mattress/shareToken'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'

interface TrackerRow {
  id?: string;
  Date: string;
  "Physio Name": string;
  "Customer Name": string;
  "Customer Number": string;
  "Physio session Done": string;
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
  "Whatsapp followup done"?: string;
}

interface TasksTableProps {
  data: TrackerRow[]
  selectedDate?: string
}

const getTaskId = (row: TrackerRow) => {
  if (row.id) return row.id;
  const rawPhone = String(row["Customer Number"] || '').replace(/\D/g, '');
  const cleanPhone = rawPhone.length >= 7 ? rawPhone.slice(-10) : '';
  const dateStr = String(row.Date || '').trim();
  const physioStr = String(row["Physio Name"] || '').trim().toLowerCase();
  if (physioStr && cleanPhone && dateStr) {
    return `${physioStr}_${cleanPhone}_${dateStr}`;
  }
  return `${dateStr}-${row["Customer Name"] || ''}-${row["Customer Number"] || ''}`;
};

export function TasksTable({ data, selectedDate }: TasksTableProps) {
  const { profile } = useAuth()
  const [expandedRowIdx, setExpandedRowIdx] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem('medic_tasks_expanded_row') || null;
    } catch {
      return null;
    }
  })
  const [filledForms, setFilledForms] = useState<Set<string>>(new Set())
  const [filledPatientIds, setFilledPatientIds] = useState<Record<string, string>>({})
  const [dbPatients, setDbPatients] = useState<any[]>([])
  // Patients a physio marked "not relevant" have nothing to follow up: hide them here too
  const [notRelevantPatientIds, setNotRelevantPatientIds] = useState<Set<string>>(new Set())
  const [expandedPatientData, setExpandedPatientData] = useState<Record<string, any>>({})
  const [taskToDelete, setTaskToDelete] = useState<{ id: string; name: string } | null>(null)
  
  // Track deleted tasks in localStorage
  const [deletedTasks, setDeletedTasks] = useState<Set<string>>(() => {
    try {
      const saved = localStorage.getItem('deleted_tasks')
      return saved ? new Set(JSON.parse(saved)) : new Set()
    } catch (e) {
      console.error("Error parsing deleted_tasks from localStorage", e)
      return new Set()
    }
  })

  useEffect(() => {
    getPatients(profile)
      .then(res => {
        if (res) setDbPatients(res)
      })
      .catch(err => console.error("Error fetching db patients:", err))
  }, [profile?.id, profile?.role])

  useEffect(() => {
    if (!supabase) return
    supabase
      .from('patients')
      .select('id')
      .eq('status', 'not_relevant')
      .is('deleted_at', null)
      .then(({ data, error }: any) => {
        if (error) {
          console.warn('Could not load not-relevant patients:', error.message)
          return
        }
        setNotRelevantPatientIds(new Set((data || []).map((p: any) => String(p.id).toLowerCase())))
      })
  }, [])

  const handleConfirmDelete = async () => {
    if (!taskToDelete) return;
    const { id, name } = taskToDelete;
    await softDeleteTrackerTask(id);
    setDeletedTasks(prev => {
      const next = new Set(prev)
      next.add(id)
      localStorage.setItem('deleted_tasks', JSON.stringify(Array.from(next)))
      return next
    });
    if (expandedRowIdx === id) {
      setExpandedRowIdx(null);
      try { sessionStorage.removeItem('medic_tasks_expanded_row'); } catch (e) {}
    }
    setTaskToDelete(null);

    // 10-second Reversible Undo Toast (Task 10 Requirement)
    toast(`Removed ${name}`, {
      duration: 10000,
      action: {
        label: "Undo",
        onClick: async () => {
          await restoreTrackerTask(id);
          setDeletedTasks(prev => {
            const next = new Set(prev);
            next.delete(id);
            localStorage.setItem('deleted_tasks', JSON.stringify(Array.from(next)));
            return next;
          });
          toast.success(`Restored ${name} to follow-up queue`);
        }
      }
    });
  };

  const handleFillFormClick = (id: string) => {
    setExpandedRowIdx(prev => {
      const next = prev === id ? null : id;
      try {
        if (next) {
          sessionStorage.setItem('medic_tasks_expanded_row', next);
        } else {
          sessionStorage.removeItem('medic_tasks_expanded_row');
        }
      } catch (e) {
        console.warn("sessionStorage error", e);
      }
      return next;
    });
  }

  const handleDone = (id: string, newId?: string) => {
    setFilledForms(prev => new Set(prev).add(id))
    if (newId) {
      setFilledPatientIds(prev => ({ ...prev, [id]: newId }))
      const r = data.find(item => getTaskId(item) === id);
      if (r) {
        r.patient_id = newId;
        // Do NOT set r.whatsapp_sent_at on form submission; WhatsApp sent is a separate status (Task 3)
      }
      // Update local storage cache immediately so reloads/refreshes have patient_id even before background fetch
      try {
        const userCacheKey = `medic_tasks_cache_v13_${profile?.id || 'guest'}`;
        const cached = localStorage.getItem(userCacheKey);
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed)) {
            const rowInCache = parsed.find((item: any) => getTaskId(item) === id);
            if (rowInCache) {
              rowInCache.patient_id = newId;
              localStorage.setItem(userCacheKey, JSON.stringify(parsed));
            }
          }
        }
      } catch (e) {
        console.warn("Could not update tasks cache:", e);
      }

      getPatientById(newId).then(fullPatient => {
        if (fullPatient) {
          setExpandedPatientData(prev => ({ ...prev, [newId]: fullPatient }));
        }
      }).catch(console.warn);
    }
    // Re-fetch patients to update dbPatients cache immediately
    getPatients(profile).then(res => {
      if (res) setDbPatients(res);
    }).catch(console.warn);

    setExpandedRowIdx(null);
    try {
      sessionStorage.removeItem('medic_tasks_expanded_row');
    } catch (e) {}
  }

  const getMatchedPatientId = useCallback((row: TrackerRow, id: string) => {
    // 0. Direct link from Supabase tracker_tasks
    if (row.patient_id) return row.patient_id;

    // 1. Strong link via database patients table tracker_id (works across devices, case-insensitive)
    const lowerId = id.toLowerCase();
    const dbLinked = dbPatients.find(p => p.tracker_id && p.tracker_id.toLowerCase() === lowerId);
    if (dbLinked) return dbLinked.id;

    // 2. Check explicitly linked patient IDs (from local session)
    if (filledPatientIds[id]) return filledPatientIds[id];
    const cleanPhone = String(row["Customer Number"] || "").replace(/\D/g, '').slice(-10);
    const cleanName = String(row["Customer Name"] || "").trim().toLowerCase();
    const rowDate = normalizeDateToYMD(row.Date || "");

    // 3. Match by 10-digit phone AND date (never match across different dates)
    if (cleanPhone && rowDate) {
      const foundByPhoneAndDate = dbPatients.find(p => {
        const pPhone = String(p.phone || "").replace(/\D/g, '').slice(-10);
        const pDate = normalizeDateToYMD(p.consultDate || "");
        return pPhone === cleanPhone && pDate === rowDate;
      });
      if (foundByPhoneAndDate) return foundByPhoneAndDate.id;
    }

    return null;
  }, [dbPatients, filledPatientIds]);

  useEffect(() => {
    if (!expandedRowIdx) return;
    const task = data.find(item => getTaskId(item) === expandedRowIdx);
    if (!task) return;
    const patientId = getMatchedPatientId(task, expandedRowIdx);
    if (patientId && !expandedPatientData[patientId]) {
      getPatientById(patientId)
        .then(fullPatient => {
          if (fullPatient) {
            setExpandedPatientData(prev => ({ ...prev, [patientId]: fullPatient }));
          }
        })
        .catch(console.warn);
    }
  }, [expandedRowIdx, data, getMatchedPatientId, expandedPatientData]);

  const handlePreview = (row: TrackerRow, id: string) => {
    const patientId = getMatchedPatientId(row, id);
    if (patientId) {
      window.open(`/r/${patientId}`, '_blank');
    } else {
      toast.info("Please fill and submit the consult form first to generate this customer's personalized recovery plan.");
    }
  }

  const getCustomerCustomMessage = (patient?: any, row?: TrackerRow) => {
    if (patient?.conditionNotes?.whatsappMessage?.trim()) {
      return patient.conditionNotes.whatsappMessage.trim();
    }
    if (patient?.conditionNotes && typeof patient.conditionNotes === 'object') {
      const vals = Object.values(patient.conditionNotes).filter(v => typeof v === 'string' && v.trim().length > 0) as string[];
      if (vals.length > 0) return vals[0].trim();
    }
    if (row?.Comments?.trim()) return row.Comments.trim();
    if (row?.comments?.trim()) return row.comments.trim();
    if (row?.["Advice Given "]?.trim()) return row["Advice Given "].trim();
    if (row?.["Exercise and changes in lifestyle"]?.trim()) return row["Exercise and changes in lifestyle"].trim();
    return '';
  };

  const getPersonalizedMessage = (row: TrackerRow, id: string) => {
    const patientId = getMatchedPatientId(row, id);
    const patient = dbPatients.find(p => p.id === patientId);
    const customMessage = getCustomerCustomMessage(patient, row);
    const customerName = row["Customer Name"] || "there";
    const physioName = profile?.full_name?.replace(/^Dr\.?\s+/i, '') || 'Physio';
    
    if (!patientId) {
      return `[Pending Form Submission]\nPlease complete and submit the consult form below to generate ${customerName}'s personalized recovery plan.`;
    }

    const link = `${window.location.origin}/r/${patientId}`;
    const defaultGreeting = `Hi ${customerName},\n\nHope your body is treating you better! Let me know if you have any questions.`;
    const greeting = customMessage || defaultGreeting;

    return `${greeting}\n\nYour Personalized Plan for ${customerName}:\n👉 ${link}\n\nBest regards,\nDr. ${physioName} (PT)`;
  };

  const handleWhatsApp = (row: TrackerRow, id: string, appType: 'default' | 'business' | 'web' = 'default') => {
    const patientId = getMatchedPatientId(row, id);
    if (!patientId) {
      toast.error("Please fill and submit the consult form first before sending WhatsApp.");
      return;
    }

    let phone = String(row["Customer Number"] || "").replace(/\D/g, '');
    if (!phone) {
      alert("No phone number available for this customer.");
      return;
    }
    if (phone.length === 10) {
      phone = '91' + phone;
    }

    const customerName = row["Customer Name"] || "there";
    const fullMessage = getPersonalizedMessage(row, id);
    const encoded = encodeURIComponent(fullMessage);
    
    let url = `https://wa.me/${phone}?text=${encoded}`;
    if (appType === 'business') {
      url = `intent://send/?phone=${phone}&text=${encoded}#Intent;scheme=whatsapp;package=com.whatsapp.w4b;end`;
    } else if (appType === 'web') {
      url = `https://web.whatsapp.com/send?phone=${phone}&text=${encoded}`;
    }

    const now = new Date().toISOString();
    if (profile?.id) {
      recordFollowup(patientId, profile.id, customerName);
    }
    markTaskWhatsAppSent(id, { phone: row["Customer Number"], date: row["Date"], name: row["Customer Name"] });
    if (patientId) {
      updatePatientStatus(patientId, { followup_sent_at: now });
    }
    row.whatsapp_sent_at = now;

    window.open(url, '_blank');
  }

  const handleSleepScienceWhatsApp = async (row: TrackerRow, id: string, appType: 'default' | 'business' | 'web' = 'default') => {
    const patientId = getMatchedPatientId(row, id);
    if (!patientId) {
      toast.error("Please fill and submit the consult form first before sending Sleep Science WhatsApp.");
      return;
    }

    let phone = String(row["Customer Number"] || "").replace(/\D/g, '');
    if (!phone) {
      alert("No phone number available for this customer.");
      return;
    }
    if (phone.length === 10) {
      phone = '91' + phone;
    }

    const shareToken = patientId ? await createMattressShareToken(patientId) : null;
    const sharePath = shareToken ? `/mattress/s/${shareToken}` : '/mattress';
    const link = `${window.location.origin}${sharePath}`;

    const customerName = row["Customer Name"] || "there";
    const physioName = profile?.full_name?.replace(/^Dr\.?\s+/i, '') || 'Physio Specialist';

    const fullMessage = `Hi ${customerName},\n\nIt was a pleasure consulting with you today! As discussed, choosing the right spinal support makes all the difference for your posture and deep sleep recovery.\n\nExplore how your spine aligns on our patented SmartGRID™ vs ordinary memory foam in our 3D Interactive Lab:\n👉 ${link}\n\nWarm regards,\nDr. ${physioName} (PT)\nThe Sleep Company`;

    const encoded = encodeURIComponent(fullMessage);
    
    let url = `https://wa.me/${phone}?text=${encoded}`;
    if (appType === 'business') {
      url = `intent://send/?phone=${phone}&text=${encoded}#Intent;scheme=whatsapp;package=com.whatsapp.w4b;end`;
    } else if (appType === 'web') {
      url = `https://web.whatsapp.com/send?phone=${phone}&text=${encoded}`;
    }

    const now = new Date().toISOString();
    if (profile?.id) {
      recordFollowup(patientId, profile.id, customerName);
    }
    markTaskWhatsAppSent(id, { phone: row["Customer Number"], date: row["Date"], name: row["Customer Name"] });
    if (patientId) {
      updatePatientStatus(patientId, { followup_sent_at: now });
    }
    row.whatsapp_sent_at = now;

    window.open(url, '_blank');
  }

  // Partition into pending and completed (strictly scoped to selectedDate, logged-in physio, and deduplicated by phone)
  const { pendingTasks, completedTasks } = useMemo(() => {
    const pending: Array<{ row: TrackerRow, id: string, patientId: string | null }> = []
    const completed: Array<{ row: TrackerRow, id: string, patientId: string | null }> = []
    const matchedPatientIds = new Set<string>()
    const seenCompletedPhones = new Set<string>()

    data.forEach(row => {
      const id = getTaskId(row)
      const patientId = getMatchedPatientId(row, id)
      
      if (patientId) {
        matchedPatientIds.add(patientId)
      }

      // If the row was deleted by the user, we skip rendering it
      if (deletedTasks.has(id)) {
        return;
      }

      const isFilled = Boolean(patientId) || filledForms.has(id)
      const cleanPhone = String(row["Customer Number"] || "").replace(/\D/g, '').slice(-10);

      if (isFilled) {
        if (cleanPhone && seenCompletedPhones.has(cleanPhone)) {
          return;
        }
        if (cleanPhone) seenCompletedPhones.add(cleanPhone);
        completed.push({ row, id, patientId })
      } else {
        pending.push({ row, id, patientId })
      }
    })

    // Add manually created forms for THIS selectedDate only (patients in db not matched to any sheet row)
    dbPatients.forEach(p => {
      if (notRelevantPatientIds.has(String(p.id).toLowerCase())) return;
      if (matchedPatientIds.has(p.id)) return;
      if (profile?.role === 'physio' && profile?.id && p.physio_id && p.physio_id !== profile.id) {
        return;
      }
      const pDate = normalizeDateToYMD(p.consultDate || p.created_at || '');
      if (selectedDate && pDate !== selectedDate) {
        return;
      }
      const cleanPPhone = String(p.phone || "").replace(/\D/g, '').slice(-10);
      if (cleanPPhone && seenCompletedPhones.has(cleanPPhone)) {
        return;
      }

      const manualId = p.tracker_id || p.id;
      if (deletedTasks.has(manualId)) {
        return;
      }

      if (cleanPPhone) seenCompletedPhones.add(cleanPPhone);
      const fakeRow: TrackerRow = {
        "Date": p.consultDate ? new Date(p.consultDate).toLocaleDateString() : new Date(p.created_at).toLocaleDateString(),
        "Customer Name": p.name || 'Unknown',
        "Customer Number": p.phone || 'N/A',
      }
      completed.push({ row: fakeRow, id: manualId, patientId: p.id })
    })

    return { pendingTasks: pending, completedTasks: completed }
  }, [data, deletedTasks, filledForms, filledPatientIds, dbPatients, selectedDate, profile?.id, profile?.role, notRelevantPatientIds])


  const renderTable = (
    title: string, 
    tasks: Array<{ row: TrackerRow, id: string, patientId: string | null }>, 
    emptyMessage: string
  ) => {
    return (
      <div className="mb-8">
        <h3 className="text-xl font-semibold mb-3">{title}</h3>
        <div className="rounded-md border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Customer Name</TableHead>
                <TableHead>Customer Number</TableHead>
                <TableHead className="w-[140px]">Actions</TableHead>
                <TableHead className="w-[120px]">Preview</TableHead>
                <TableHead className="w-[180px]">Contact</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tasks.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="h-24 text-center text-muted-foreground">
                    {emptyMessage}
                  </TableCell>
                </TableRow>
              ) : (
                tasks.map(({ row, id, patientId }) => {
                  const isExpanded = expandedRowIdx === id;
                  const isFilled = Boolean(patientId) || filledForms.has(id);
                  const patient = (patientId ? expandedPatientData[patientId] : null) || dbPatients.find(p => p.id === patientId);
                  const sentTs = row.whatsapp_sent_at ? String(row.whatsapp_sent_at) : '';
                  const isSheetTimestamp = sentTs.endsWith('T12:00:00+00:00') || sentTs.endsWith('T12:00:00.000Z');
                  const isAppSent = Boolean((sentTs && !isSheetTimestamp) || patient?.followup_sent_at);
                  const isSheetMarkedSent = !isAppSent && Boolean(sentTs || row["Whatsapp followup done"]?.toLowerCase() === 'yes');
                  const isSent = isAppSent || isSheetMarkedSent;
                  const previewMessage = getPersonalizedMessage(row, id);
                  const customAdvice = getCustomerCustomMessage(patient, row);

                  return (
                    <React.Fragment key={id}>
                      <TableRow>
                        <TableCell className="font-medium">
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-2">
                              <span className="text-foreground font-semibold">{row["Customer Name"] || 'Unknown'}</span>
                              {isAppSent && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-400 bg-emerald-500/10 border border-emerald-500/25 px-2 py-0.5 rounded-full">
                                  <Check className="w-3 h-3" /> Sent
                                </span>
                              )}
                              {isSheetMarkedSent && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-400 bg-sky-500/10 border border-sky-500/25 px-2 py-0.5 rounded-full">
                                  <Check className="w-3 h-3" /> Sent (marked in sheet)
                                </span>
                              )}
                            </div>
                            {(row.pain_point || row["Customer Concern/Painpoint"] || row.product_suggested || row["Product suggested"]) && (
                              <div className="text-[11px] text-muted-foreground flex items-center gap-1.5 flex-wrap">
                                {(row.pain_point || row["Customer Concern/Painpoint"]) && (
                                  <span className="bg-primary/10 text-primary font-medium px-1.5 py-0.5 rounded text-[10px]">
                                    {row.pain_point || row["Customer Concern/Painpoint"]}
                                  </span>
                                )}
                                {(row.product_suggested || row["Product suggested"]) && (
                                  <span className="text-[10px] text-muted-foreground">
                                    • {row.product_suggested || row["Product suggested"]}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>{row["Customer Number"] || 'N/A'}</TableCell>
                        <TableCell>
                          {isFilled ? (
                            <Button 
                              variant="outline" 
                              onClick={() => handleFillFormClick(id)}
                              className="border-emerald-600/50 text-emerald-500 hover:bg-emerald-500/10 w-full text-xs font-semibold cursor-pointer"
                            >
                              {isExpanded ? 'Close Form' : 'Edit Form'}
                            </Button>
                          ) : (
                            <Button 
                              variant="default" 
                              onClick={() => handleFillFormClick(id)}
                              className="w-full text-xs font-semibold shadow-xs cursor-pointer"
                            >
                              {isExpanded ? 'Close Form' : 'Fill Form'}
                            </Button>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col sm:flex-row gap-1 w-full">
                            <Button
                              variant="secondary"
                              className="flex-1 gap-1 text-[11px] h-7 px-1.5 cursor-pointer"
                              onClick={() => handlePreview(row, id)}
                              title={isFilled ? "Preview Customer's Exercise Recovery Routine" : "Fill form first to generate plan"}
                            >
                              <Eye className="h-3 w-3" />
                              Preview Plan
                            </Button>
                            <Button
                              variant="outline"
                              className="flex-1 gap-1 text-[11px] h-7 px-1.5 border-cyan-500/40 text-cyan-400 hover:bg-cyan-500/10 cursor-pointer"
                              onClick={async () => {
                                const patientId = getMatchedPatientId(row, id);
                                const shareToken = patientId ? await createMattressShareToken(patientId) : null;
                                const link = shareToken ? `/mattress/s/${shareToken}` : '/mattress';
                                window.open(link, '_blank', 'noopener,noreferrer');
                              }}
                              title="Preview 3D SmartGRID Posture & Mattress Layers"
                            >
                              <Sparkles className="h-3 w-3 text-cyan-400" />
                              Mattress Layers
                            </Button>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex gap-1.5 w-full">
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button 
                                  variant="outline"
                                  disabled={!isFilled}
                                  title={!isFilled ? "Fill consult form first before sending WhatsApp" : "Send WhatsApp message to customer"}
                                  className={`flex-1 gap-1.5 text-xs px-2 ${
                                    !isFilled
                                      ? 'opacity-50 cursor-not-allowed border-border text-muted-foreground'
                                      : isSent 
                                        ? 'border-emerald-600 text-emerald-500 bg-emerald-500/5 hover:bg-emerald-500/15' 
                                        : 'border-emerald-600 text-emerald-600 hover:bg-emerald-500/10'
                                  }`}
                                >
                                  {isSent ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <MessageCircle className="h-3.5 w-3.5" />}
                                  {isSent ? 'Sent' : 'WhatsApp'}
                                </Button>
                              </DropdownMenuTrigger>
                              {isFilled && (
                                <DropdownMenuContent align="end" className="w-56">
                                  <DropdownMenuLabel className="text-[10px] text-muted-foreground uppercase font-mono tracking-wider">
                                    Exercise Recovery Plan
                                  </DropdownMenuLabel>
                                  <DropdownMenuItem onClick={() => handleWhatsApp(row, id, 'default')}>
                                    {isSent ? 'Resend Recovery (Default)' : 'Send Recovery (Default)'}
                                  </DropdownMenuItem>
                                  <DropdownMenuItem onClick={() => handleWhatsApp(row, id, 'business')}>
                                    Send Recovery (WA Business)
                                  </DropdownMenuItem>
                                  <DropdownMenuItem onClick={() => handleWhatsApp(row, id, 'web')}>
                                    Send Recovery (WA Web)
                                  </DropdownMenuItem>

                                  <DropdownMenuSeparator />
                                  
                                  <DropdownMenuLabel className="text-[10px] text-cyan-400 uppercase font-mono tracking-wider flex items-center gap-1">
                                    <Sparkles className="w-3 h-3 text-cyan-400" />
                                    SmartGRID™ (No Pain)
                                  </DropdownMenuLabel>
                                  <DropdownMenuItem onClick={() => handleSleepScienceWhatsApp(row, id, 'default')} className="text-cyan-400 font-medium focus:text-cyan-300">
                                    Send Sleep Science (Default)
                                  </DropdownMenuItem>
                                  <DropdownMenuItem onClick={() => handleSleepScienceWhatsApp(row, id, 'business')} className="text-cyan-400 font-medium focus:text-cyan-300">
                                    Send Sleep Science (WA Business)
                                  </DropdownMenuItem>
                                  <DropdownMenuItem onClick={() => handleSleepScienceWhatsApp(row, id, 'web')} className="text-cyan-400 font-medium focus:text-cyan-300">
                                    Send Sleep Science (WA Web)
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              )}
                            </DropdownMenu>
                            <Button
                              variant="outline"
                              className="border-destructive/30 text-destructive hover:bg-destructive/10 px-2 cursor-pointer"
                              onClick={() => setTaskToDelete({ id, name: row["Customer Name"] || "this customer" })}
                              title="Remove Task"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                      
                      {isExpanded && (
                        <TableRow>
                          <TableCell colSpan={5} className="p-0 border-b-0">
                            <div className="p-4 bg-muted/30 space-y-4">
                              {/* PREVIOUS MESSAGE & NOTES DISPLAY */}
                              {isFilled ? (
                                <div className="p-4 rounded-xl border border-primary/25 bg-card/95 shadow-sm space-y-3">
                                  <div className="flex items-center justify-between border-b border-border/60 pb-2">
                                    <div className="flex items-center gap-2">
                                      <MessageCircle className="w-4 h-4 text-emerald-400" />
                                      <span className="font-semibold text-sm text-foreground">Previous Consultation Message & Notes</span>
                                    </div>
                                    {isAppSent ? (
                                      <span className="text-xs text-emerald-400 font-medium flex items-center gap-1 bg-emerald-500/10 px-2.5 py-1 rounded-full border border-emerald-500/20">
                                        <Check className="w-3.5 h-3.5" /> Follow-up Sent ({row.whatsapp_sent_at ? new Date(row.whatsapp_sent_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'Verified'})
                                      </span>
                                    ) : isSheetMarkedSent ? (
                                      <span className="text-xs text-sky-400 font-medium flex items-center gap-1 bg-sky-500/10 px-2.5 py-1 rounded-full border border-sky-500/20">
                                        <Check className="w-3.5 h-3.5" /> Sent (marked in sheet)
                                      </span>
                                    ) : (
                                      <span className="text-xs text-amber-400 font-medium bg-amber-500/10 px-2.5 py-1 rounded-full border border-amber-500/20">
                                        Pending Follow-up
                                      </span>
                                    )}
                                  </div>

                                  {/* Personalized Message Preview */}
                                  <div className="space-y-1">
                                    <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                                      {isAppSent
                                        ? 'WhatsApp Message Sent:'
                                        : isSheetMarkedSent
                                          ? 'WhatsApp Message (Marked Sent in Sheet):'
                                          : 'WhatsApp Message Preview (Not Yet Sent):'}
                                    </div>
                                    <div className="p-3 rounded-lg bg-background/80 border border-border/60 text-xs font-mono leading-relaxed whitespace-pre-wrap text-foreground">
                                      {previewMessage}
                                    </div>
                                  </div>

                                  {/* Clinical Notes / Advice if available */}
                                  {customAdvice && (
                                    <div className="text-xs text-muted-foreground bg-muted/40 p-2.5 rounded-lg border border-border/40">
                                      <span className="font-semibold text-foreground">Physio Consultation Notes / Sheet Advice: </span>
                                      {customAdvice}
                                    </div>
                                  )}

                                  <div className="flex flex-wrap gap-2 pt-1">
                                    <Button 
                                      size="sm"
                                      variant="outline" 
                                      className="text-xs border-emerald-600 text-emerald-500 hover:bg-emerald-500/10 gap-1.5 cursor-pointer"
                                      onClick={() => handleWhatsApp(row, id, 'default')}
                                    >
                                      <MessageCircle className="w-3.5 h-3.5" />
                                      {isSent ? 'Resend WhatsApp' : 'Send WhatsApp Now'}
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="text-xs border-cyan-500/40 text-cyan-400 hover:bg-cyan-500/10 gap-1.5 cursor-pointer"
                                      onClick={() => handleSleepScienceWhatsApp(row, id, 'default')}
                                    >
                                      <Sparkles className="w-3.5 h-3.5" />
                                      Send SmartGRID Posture Routine
                                    </Button>
                                  </div>
                                </div>
                              ) : (
                                <div className="p-3.5 rounded-xl border border-amber-500/30 bg-amber-500/5 text-xs text-amber-400 flex items-center justify-between">
                                  <span>Consultation form has not been submitted yet. Please fill and save the consult details below to generate the customer's personalized recovery plan and unlock WhatsApp delivery.</span>
                                </div>
                              )}

                              {/* PRESCRIPTION / EDIT FORM */}
                              <Card>
                                <CardHeader>
                                  <CardTitle className="text-lg">
                                    {isFilled ? 'Edit Consult Details & Routine' : 'New Consult Form'}
                                  </CardTitle>
                                </CardHeader>
                                <CardContent className="p-0 sm:p-6">
                                  <CaptureForm 
                                    isEmbedded={true}
                                    initialData={{
                                      id: patientId,
                                      name: row["Customer Name"],
                                      phone: row["Customer Number"] ? String(row["Customer Number"]) : "",
                                      consultDate: row["Date"],
                                      tracker_id: id,
                                      painPointId: patient?.painPointId || row.pain_point || row["Customer Concern/Painpoint"] || '',
                                      conditionNotes: patient?.conditionNotes || {},
                                      whatsappMessage: customAdvice,
                                      recommendedExercises: patient?.recommendedExercises || [],
                                      customConditions: patient?.customConditions || [],
                                      comments: row.Comments || row.comments || ''
                                    }}
                                    onSuccess={(newId?: string) => handleDone(id, newId)}
                                  />
                                </CardContent>
                              </Card>
                            </div>
                          </TableCell>
                        </TableRow>
                      )}
                    </React.Fragment>
                  )
                })
              )}
            </TableBody>
          </Table>
        </div>
      </div>
    )
  }

  if (data.length === 0) {
    return (
      <div className="rounded-md border bg-card flex items-center justify-center h-32 text-muted-foreground">
        No attended consultations available for this date.
      </div>
    )
  }

  return (
    <div>
      {renderTable(
        "Pending Follow-ups", 
        pendingTasks, 
        "All caught up! No pending follow-ups for this date."
      )}
      
      {renderTable(
        "Completed Follow-ups", 
        completedTasks, 
        "No completed follow-ups yet for this date."
      )}

      {/* Confirmation Modal for Permanent Deletion */}
      <ConfirmDialog
        open={Boolean(taskToDelete)}
        onOpenChange={(open) => {
          if (!open) setTaskToDelete(null);
        }}
        handleConfirm={handleConfirmDelete}
        title="Remove Customer from Tasks?"
        desc={`Are you sure you want to remove ${taskToDelete?.name || 'this customer'}? This entry will be permanently deleted from your follow-up queue in Supabase and will not reappear after refreshes or syncs.`}
        confirmText="Yes, Permanently Remove"
        destructive
      />
    </div>
  )
}
