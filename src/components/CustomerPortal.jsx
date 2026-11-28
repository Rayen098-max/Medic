import React, { useEffect, useState, useRef, useMemo, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Canvas } from '@react-three/fiber';
import { OrbitControls, Environment, ContactShadows, Html } from '@react-three/drei';
import BodyModel from './BodyModel';
import GridRoom from './GridRoom';
import ExerciseTimerModal from './ExerciseTimerModal';
import contentData from '../data/content.json';
import painPointsData from '../data/painPoints.json';
import productsCatalog from '../data/products.json';
import predefinedMessagesData from '../data/predefinedMessages.json';
import { getPatientById, trackSessionStart, updateSessionDuration, updatePatientProgress } from '../utils/db';
import { useAuth } from '../context/AuthContext';
import { 
  CheckCircle2, 
  XCircle, 
  X, 
  AlertTriangle, 
  MessageCircle, 
  ChevronRight,
  ShieldCheck,
  Calendar,
  Activity,
  Maximize2,
  Minimize2,
  ExternalLink,
  Bed,
  Check
} from 'lucide-react';
import { sounds } from '../utils/soundEffects';

const defaultDummyPatient = { 
  id: 'demo', 
  name: 'Valued Customer', 
  physioName: 'Kritika', 
  phone: '919876543210' 
};

const getDefaultZone = () => {
  const matched = painPointsData[0] || {};
  return {
    name: matched.name || 'Spinal Mobility',
    description: matched.description || '',
    dos: matched.dos || [],
    donts: matched.donts || [],
    products: [],
    activeZones: [matched.id || 'neck'],
    recommendedExercises: [
      { name: 'Neck Retraction', duration: '', sets: '', week: '1', instructions: 'Sit tall, gently glide your chin straight back like making a double chin. Hold 5 sec.', customPlan: 'Perform in the morning before starting work at your desk.' },
      { name: 'Thoracic Extension', duration: '10', sets: '3', week: '1', instructions: 'Gently arch backwards over a rolled towel placed at upper back.' }
    ],
    isBack: true
  };
};

export default function CustomerPortal() {
  const { id } = useParams();
  const [patient, setPatient] = useState(defaultDummyPatient);
  const [zone, setZone] = useState(getDefaultZone);
  const [activePointId, setActivePointId] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);

  const authContext = useAuth();
  const profile = authContext?.profile;

  // Popups & Panels state
  const [showPlanModal, setShowPlanModal] = useState(false);
  const [showDisclaimerModal, setShowDisclaimerModal] = useState(false);
  const [activeExercise, setActiveExercise] = useState(null);

  // Upgrades state
  const [completedExercises, setCompletedExercises] = useState({});
  const ambienceAudioRef = useRef(null);
  const audioCtxRef = useRef(null);
  const introStageRef = useRef('assembling');
  const isPlayingRef = useRef(false);
  const isAutoplayBlockedRef = useRef(false);
  const [isAudioPromptVisible, setIsAudioPromptVisible] = useState(false);

  // Cinematic Intro Animation state
  // stages: 'assembling' (0-1.6s) -> 'targeting' (1.6-3.0s) -> 'locked' (3.0-3.6s) -> 'ready' (3.6s+)
  const [introStage, setIntroStage] = useState('assembling');

  useEffect(() => {
    introStageRef.current = introStage;
    if (introStage === 'ready') {
      setIsAudioPromptVisible(false);
    }
  }, [introStage]);

  // Unlock and play sci-fi ambience at full volume (1.0) on user interaction
  const startPlaybackAtFullVolume = useCallback(() => {
    if (introStageRef.current === 'ready') return;

    // Unlock Web Audio context for sound effects across mobile Safari & Chrome
    if (typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        try {
          if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
            audioCtxRef.current = new AudioCtx();
          }
          if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
            audioCtxRef.current.resume().catch(() => {});
          }
        } catch (_) {}
      }
    }

    const domAudio = typeof document !== 'undefined' ? document.getElementById('medic-ambience-audio') : null;
    let audio = ambienceAudioRef.current || domAudio;
    if (!audio) {
      audio = new Audio('/audio/mixkit-futuristic-sci-fi-computer-ambience-2507.mp3');
    }
    ambienceAudioRef.current = audio;

    try {
      audio.muted = false;
      audio.volume = 1.0;
      if (audio.paused) {
        const p = audio.play();
        if (p && p.then) {
          p.then(() => {
            isPlayingRef.current = true;
            isAutoplayBlockedRef.current = false;
            setIsAudioPromptVisible(false);
          }).catch((err) => {
            console.warn('Playback gesture retry error:', err);
          });
        } else {
          isPlayingRef.current = true;
          isAutoplayBlockedRef.current = false;
          setIsAudioPromptVisible(false);
        }
      } else {
        isPlayingRef.current = true;
        isAutoplayBlockedRef.current = false;
        setIsAudioPromptVisible(false);
      }
    } catch (err) {
      console.warn('Audio play error:', err);
    }
  }, []);

  const fadeOutAmbienceAudio = useCallback(() => {
    setIsAudioPromptVisible(false);
    if (ambienceAudioRef.current) {
      const audio = ambienceAudioRef.current;
      let vol = audio.volume || 1.0;
      const fadeTimer = setInterval(() => {
        vol = Math.max(0, vol - 0.05);
        try {
          audio.volume = Number(vol.toFixed(2));
        } catch (_) {}
        if (vol <= 0) {
          clearInterval(fadeTimer);
          try { audio.pause(); } catch (_) {}
        }
      }, 100);
      // Failsafe pause after 2.2s (vital for iOS Safari where audio.volume is immutable)
      setTimeout(() => {
        try { audio.pause(); } catch (_) {}
      }, 2200);
    }
  }, []);

  const [introProgress, setIntroProgress] = useState(0);

  const playAmbienceAudio = useCallback(() => {
    try {
      isPlayingRef.current = false;
      const domAudio = typeof document !== 'undefined' ? document.getElementById('medic-ambience-audio') : null;
      let audio = ambienceAudioRef.current || domAudio;
      if (!audio) {
        audio = new Audio('/audio/mixkit-futuristic-sci-fi-computer-ambience-2507.mp3');
      }
      ambienceAudioRef.current = audio;
      audio.loop = false;
      audio.setAttribute('playsinline', 'true');
      audio.setAttribute('webkit-playsinline', 'true');
      audio.volume = 1.0;
      audio.muted = false;
      if (audio.readyState > 0) {
        try { audio.currentTime = 0; } catch (_) {}
      }

      // Initiate network buffering if not already active
      if (audio.networkState === (typeof HTMLMediaElement !== 'undefined' ? HTMLMediaElement.NETWORK_EMPTY : 0)) {
        try { audio.load(); } catch (_) {}
      }

      // 1. Attempt unmuted playback (succeeds on laptop/desktop and MEI-approved mobile)
      const promise = audio.play();
      if (promise !== undefined && promise.then) {
        promise.then(() => {
          isPlayingRef.current = true;
          isAutoplayBlockedRef.current = false;
          setIsAudioPromptVisible(false);
        }).catch((err) => {
          console.warn('Autoplay restricted by mobile browser, awaiting user touch gesture:', err);
          isAutoplayBlockedRef.current = true;
          setIsAudioPromptVisible(true);

          const handleMobileUnlock = () => {
            startPlaybackAtFullVolume();

            // Once playback verified active or intro is finished, detach listeners
            if (isPlayingRef.current || (audio && !audio.paused && !audio.muted) || introStageRef.current === 'ready') {
              ['touchstart', 'touchend', 'click', 'pointerup'].forEach((evt) => {
                window.removeEventListener(evt, handleMobileUnlock, true);
                document.removeEventListener(evt, handleMobileUnlock, true);
              });
            }
          };

          ['touchstart', 'touchend', 'click', 'pointerup'].forEach((evt) => {
            window.addEventListener(evt, handleMobileUnlock, { capture: true, passive: true });
            document.addEventListener(evt, handleMobileUnlock, { capture: true, passive: true });
          });
        });
      } else {
        isPlayingRef.current = true;
        isAutoplayBlockedRef.current = false;
        setIsAudioPromptVisible(false);
      }
    } catch (e) {
      console.warn('Audio play error:', e);
    }
  }, [startPlaybackAtFullVolume]);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Fullscreen view and rotation gesture guidance state
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hasInteractedRotation, setHasInteractedRotation] = useState(false);
  const userManuallyExitedFullscreen = useRef(false);

  // Sync fullscreen state with document events
  useEffect(() => {
    const handleFsChange = () => {
      const active = !!(document.fullscreenElement || document.webkitFullscreenElement);
      setIsFullscreen(active);
      if (!active) {
        userManuallyExitedFullscreen.current = true;
      }
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('webkitfullscreenchange', handleFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('webkitfullscreenchange', handleFsChange);
    };
  }, []);

  // Request fullscreen on first user touch/click gesture
  useEffect(() => {
    const requestFsOnFirstGesture = () => {
      startPlaybackAtFullVolume();
      if (userManuallyExitedFullscreen.current) return;
      try {
        if (!document.fullscreenElement && !document.webkitFullscreenElement) {
          const docEl = document.documentElement;
          const req = docEl.requestFullscreen || docEl.webkitRequestFullscreen;
          if (req) {
            const p = req.call(docEl);
            if (p && p.catch) p.catch(() => {});
          }
        }
      } catch (_) {}
      // Minimise address bar on mobile viewports
      try {
        if (window.scrollY === 0) {
          window.scrollTo(0, 1);
        }
      } catch (_) {}
    };

    window.addEventListener('click', requestFsOnFirstGesture, { once: true });
    window.addEventListener('touchend', requestFsOnFirstGesture, { once: true });
    return () => {
      window.removeEventListener('click', requestFsOnFirstGesture);
      window.removeEventListener('touchend', requestFsOnFirstGesture);
    };
  }, [startPlaybackAtFullVolume]);

  const toggleFullscreen = useCallback((e) => {
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      if (!document.fullscreenElement && !document.webkitFullscreenElement) {
        userManuallyExitedFullscreen.current = false;
        const docEl = document.documentElement;
        const req = docEl.requestFullscreen || docEl.webkitRequestFullscreen;
        if (req) {
          const p = req.call(docEl);
          if (p && p.catch) p.catch(() => {});
        }
      } else {
        userManuallyExitedFullscreen.current = true;
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        if (exit) {
          const p = exit.call(document);
          if (p && p.catch) p.catch(() => {});
        }
      }
    } catch (e) {
      console.warn('Fullscreen toggle error:', e);
    }
  }, []);

  // Prevent accidental multi-touch pinch zooming on mobile browser viewport
  useEffect(() => {
    const preventPinchZoom = (e) => {
      if (e.touches && e.touches.length > 1) {
        e.preventDefault();
      }
    };
    document.addEventListener('touchstart', preventPinchZoom, { passive: false });
    return () => document.removeEventListener('touchstart', preventPinchZoom);
  }, []);

  // Auto-fade rotate hint after 5 seconds in ready stage
  useEffect(() => {
    if (introStage === 'ready') {
      const timer = setTimeout(() => setHasInteractedRotation(true), 5000);
      return () => clearTimeout(timer);
    }
  }, [introStage]);

  // Universal close for any open popup when clicking backdrop / outside
  const closeAllPopups = () => {
    setShowDisclaimerModal(false);
    setShowPlanModal(false);
    setActivePointId(null);
  };

  const isAnyPopupOpen = showDisclaimerModal || showPlanModal || activePointId;

  // Usage Tracking Effect (Skips logged-in physio previews per Task 11)
  useEffect(() => {
    if (!patient?.id || patient.id === 'demo' || loading || Boolean(profile?.id)) return;
    let sessionId = null;
    let intervalId = null;
    let startTime = null;

    const startTracking = async () => {
      sessionId = await trackSessionStart(patient.id);
      if (sessionId) {
        startTime = Date.now();
        intervalId = setInterval(() => {
          if (startTime) {
            const actualSecondsSpent = Math.floor((Date.now() - startTime) / 1000);
            updateSessionDuration(sessionId, actualSecondsSpent);
          }
        }, 5000);
      }
    };

    startTracking();

    return () => {
      if (intervalId) clearInterval(intervalId);
      if (sessionId && startTime) {
        const finalSeconds = Math.floor((Date.now() - startTime) / 1000);
        updateSessionDuration(sessionId, finalSeconds);
      }
    };
  }, [patient?.id, loading]);

  // Load patient data
  useEffect(() => {
    async function loadData() {
      if (!id || id === 'demo') {
        loadDummyData();
        return;
      }
      try {
        const data = await getPatientById(id);
        if (data) {
          processData(data);
        } else {
          loadDummyData();
        }
      } catch (err) {
        console.warn("DB Error, falling back to dummy data", err);
        loadDummyData();
      }
    }
    
    function loadDummyData() {
      setPatient({ id: 'demo', name: 'Valued Customer', physioName: 'Kritika', phone: '919876543210' });
      const matchedPoints = [painPointsData[0]];
      const combinedName = matchedPoints[0].name;
      const combinedDesc = matchedPoints[0].description || '';
      
      setZone({
        name: combinedName,
        description: combinedDesc,
        dos: matchedPoints[0].dos || [],
        donts: matchedPoints[0].donts || [],
        products: [],
        activeZones: [matchedPoints[0].id],
        recommendedExercises: [
          { name: 'Neck Retraction', duration: '', sets: '', week: '1', instructions: 'Sit tall, gently glide your chin straight back like making a double chin. Hold 5 sec.', customPlan: 'Perform in the morning before starting work at your desk.' },
          { name: 'Thoracic Extension', duration: '10', sets: '3', week: '1', instructions: 'Gently arch backwards over a rolled towel placed at upper back.' }
        ],
        isBack: true
      });
    }

    function processData(data) {
      setPatient(data);
      if (data.completed_exercises && typeof data.completed_exercises === 'object') {
        setCompletedExercises(data.completed_exercises);
      }
      
      const pointIds = data.painPointId ? data.painPointId.split(',') : [];
      const matchedPoints = pointIds.map(pid => painPointsData.find(p => p.id === pid)).filter(Boolean);
      if (data.customConditions && Array.isArray(data.customConditions)) {
        matchedPoints.push(...data.customConditions);
      }
      
      if (matchedPoints.length > 0) {
        const primaryName = matchedPoints[0].name;
        const combinedName = matchedPoints.length > 1 ? `${primaryName} + ${matchedPoints.length - 1} other${matchedPoints.length > 2 ? 's' : ''}` : primaryName;
        const combinedDesc = matchedPoints.map(p => p.description || '').filter(Boolean).join('\n\n');
        const combinedDos = [...new Set(matchedPoints.flatMap(p => p.dos || []))];
        const combinedDonts = [...new Set(matchedPoints.flatMap(p => p.donts || []))];
        
        const activeZoneIds = matchedPoints.map(p => p.id);
        const isBackPain = matchedPoints.some(p => {
          const z = (p.zone || p.name || '').toLowerCase();
          return z.includes('back') || z.includes('neck') || z.includes('shoulder') || z.includes('cervical') || z.includes('lumbar') || z.includes('thoracic') || z.includes('scapul') || z.includes('glute') || z.includes('hamstring') || z.includes('calf') || z.includes('achilles') || p.isBack;
        });

        setZone({
          name: combinedName,
          description: combinedDesc,
          dos: combinedDos,
          donts: combinedDonts,
          activeZones: activeZoneIds,
          recommendedExercises: (data.recommendedExercises && data.recommendedExercises.length > 0) ? data.recommendedExercises : (getDefaultZone().recommendedExercises || []),
          conditionNotes: data.conditionNotes || {},
          isBack: isBackPain
        });
      } else {
        const matchedZone = contentData.zones.find(z => z.id === data.painArea);
        if (matchedZone) {
          setZone({
            ...matchedZone,
            activeZones: [matchedZone.id],
            recommendedExercises: (data.recommendedExercises && data.recommendedExercises.length > 0) ? data.recommendedExercises : (getDefaultZone().recommendedExercises || []),
            conditionNotes: data.conditionNotes || {},
            isBack: ['neck', 'shoulders', 'upper_back', 'lower_back', 'back'].includes(matchedZone.id)
          });
        } else {
          loadDummyData();
        }
      }
    }

    loadData();
  }, [id]);

  // Load and sync Exercise completion from localStorage
  useEffect(() => {
    if (!patient?.id) return;
    const today = new Date().toISOString().slice(0, 10);
    const savedDone = localStorage.getItem(`medic_done_${patient.id}_${today}`);
    if (savedDone) {
      try { setCompletedExercises(JSON.parse(savedDone)); } catch(e) {}
    }
  }, [patient?.id]);

  const toggleExerciseDone = (exerciseName) => {
    if (!patient?.id || !exerciseName) return;
    const today = new Date().toISOString().slice(0, 10);
    const updated = {
      ...completedExercises,
      [exerciseName]: !completedExercises[exerciseName]
    };
    setCompletedExercises(updated);
    try { navigator.vibrate?.(10); } catch (_) {}
    localStorage.setItem(`medic_done_${patient.id}_${today}`, JSON.stringify(updated));

    // Persist to Supabase if table columns exist
    updatePatientProgress(patient.id, updated);
  };

  // Cinematic Intro Animation Orchestration (compact 2.5s sequence per Task 11)
  useEffect(() => {
    // Play intro animation and sci-fi audio whenever the link is opened
    setIntroStage('assembling');
    playAmbienceAudio();

    const t1 = setTimeout(() => {
      setIntroStage('targeting');
    }, 900);

    const t2 = setTimeout(() => {
      setIntroStage('locked');
    }, 1800);

    const t3 = setTimeout(() => {
      setIntroStage('ready');
      fadeOutAmbienceAudio();
    }, 2500);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      if (ambienceAudioRef.current) {
        ambienceAudioRef.current.pause();
      }
    };
  }, [id, playAmbienceAudio, fadeOutAmbienceAudio]);

  const replayIntro = () => {
    setIntroStage('assembling');
    playAmbienceAudio();
    setTimeout(() => {
      setIntroStage('targeting');
    }, 900);
    setTimeout(() => {
      setIntroStage('locked');
    }, 1800);
    setTimeout(() => {
      setIntroStage('ready');
      fadeOutAmbienceAudio();
    }, 2500);
  };

  // Close modals on Escape key
  useEffect(() => {
    const onKey = (e) => { 
      if (e.key === 'Escape') {
        closeAllPopups();
        setActiveExercise(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Personalized browser tab title
  useEffect(() => {
    if (!patient) return;
    const person = patient.name ? `${patient.name}'s` : 'Your';
    document.title = `${person} Personalized Recovery Plan | The Sleep Company`;
  }, [patient]);

  if (!patient || !zone) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', background: '#030814', color: '#e2e8f0' }}>
        Record not found or link has expired.
      </div>
    );
  }

  const activePointData = activePointId ? [...painPointsData, ...(patient?.customConditions || [])].find(p => p.id === activePointId) : null;
  const exercises = zone.recommendedExercises || [];

  const renderScene = () => (
    <>
      <ambientLight intensity={1.2} />
      <directionalLight position={[10, 10, 10]} intensity={2} />
      <directionalLight position={[-10, 10, -10]} intensity={2} />
      <directionalLight position={[0, -10, 0]} intensity={1} />
      <React.Suspense fallback={null}>
        <GridRoom introStage={introStage} />
        <BodyModel 
          zones={[...painPointsData, ...(patient?.customConditions || [])]}
          activeZones={zone.activeZones}
          onZoneClick={(clickedId) => {
            closeAllPopups();
            setActivePointId(clickedId);
          }} 
          introStage={introStage}
          activePointId={activePointId}
          isBack={zone.isBack}
          onUserRotate={() => setHasInteractedRotation(true)}
        />
        <ContactShadows resolution={256} frames={1} position={[0, -3.5, 0]} opacity={0.5} scale={20} blur={2} far={4.5} />
        <Environment preset="city" />
      </React.Suspense>
      <OrbitControls 
        target={[0, 0, 0]}
        enablePan={false}
        enableRotate={false}
        enableZoom={false}
        minDistance={3}
        maxDistance={10}
        minPolarAngle={Math.PI / 2}
        maxPolarAngle={Math.PI / 2}
        autoRotate={false}
      />
    </>
  );

  // Render Hotspot / Pain Point Detail Overlay
  const renderHotspotOverlay = () => {
    if (!activePointData) return null;
    const customNote = zone?.conditionNotes?.[activePointData.id];

    return (
      <div 
        style={{ 
          position: 'fixed', 
          bottom: 'max(18px, env(safe-area-inset-bottom))', 
          left: '50%', 
          transform: 'translateX(-50%)', 
          width: 'min(calc(100vw - 28px), 480px)', 
          maxWidth: '520px',
          background: 'rgba(9, 14, 28, 0.95)', 
          border: '1px solid #00d2ff', 
          borderRadius: '16px', 
          padding: '20px 24px', 
          zIndex: 45, 
          maxHeight: 'min(70vh, 480px)', 
          overflowY: 'auto', 
          backdropFilter: 'blur(16px)',
          WebkitBackdropFilter: 'blur(16px)',
          boxShadow: '0 0 35px rgba(0, 210, 255, 0.25)',
          animation: 'slideUpFade 0.3s ease-out'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {isMobile && (
          <div style={{ width: '36px', height: '4px', borderRadius: '2px', background: 'rgba(255, 255, 255, 0.25)', margin: '-6px auto 14px' }} />
        )}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', borderBottom: '1px solid rgba(0, 210, 255, 0.2)', paddingBottom: '10px' }}>
          <div>
            <span style={{ fontSize: '0.72rem', color: '#00d2ff', letterSpacing: '1.5px', textTransform: 'uppercase', fontWeight: 800 }}>
              Physio Diagnosed Pain Point
            </span>
            <h4 style={{ margin: '2px 0 0', color: '#f8fafc', fontSize: '1.25rem', fontWeight: 800 }}>
              {activePointData.name}
            </h4>
          </div>
          <button 
            onClick={() => setActivePointId(null)} 
            style={{ 
              background: 'rgba(255,255,255,0.06)', 
              border: '1px solid rgba(255,255,255,0.1)', 
              color: '#94a3b8', 
              width: '32px', 
              height: '32px', 
              borderRadius: '50%', 
              display: 'flex', 
              alignItems: 'center', 
              justifyContent: 'center', 
              cursor: 'pointer',
              transition: 'all 0.2s'
            }}
          >
            <X size={18} />
          </button>
        </div>
        
        {customNote || (predefinedMessagesData && predefinedMessagesData[activePointData.id]) ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {customNote && (
              <div style={{ background: 'rgba(34, 197, 94, 0.08)', border: '1px solid rgba(34, 197, 94, 0.3)', borderRadius: '10px', padding: '12px' }}>
                <div style={{ fontSize: '0.85rem', color: '#22c55e', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <CheckCircle2 size={16}/> 
                  {patient?.physioName ? `${patient.physioName.toLowerCase().startsWith('dr') ? '' : 'DR. '}${patient.physioName.toUpperCase()}'S CLINICAL NOTES` : 'PHYSIO NOTES'}
                </div>
                <p style={{ margin: '6px 0 0 0', fontSize: '0.9rem', color: '#f1f5f9', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>
                  {customNote}
                </p>
              </div>
            )}
            {predefinedMessagesData && predefinedMessagesData[activePointData.id] && (
              <div style={{ borderTop: customNote ? '1px solid rgba(0, 210, 255, 0.15)' : 'none', paddingTop: customNote ? '12px' : '0' }}>
                <div style={{ fontSize: '0.85rem', color: '#00d2ff', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px' }}>
                  CONDITION OVERVIEW
                </div>
                <div style={{ fontSize: '0.88rem', color: '#cbd5e1', lineHeight: 1.5, whiteSpace: 'pre-wrap' }} dangerouslySetInnerHTML={{ __html: predefinedMessagesData[activePointData.id].message.replace(/\n/g, '<br/>') }} />
              </div>
            )}
          </div>
        ) : (
          <div>
            <div style={{ fontSize: '0.9rem', color: '#ef4444', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <XCircle size={16}/> THINGS TO AVOID
            </div>
            <ul style={{ margin: '8px 0 0 0', paddingLeft: '20px', fontSize: '0.88rem', color: '#cbd5e1', lineHeight: 1.5 }}>
              {(activePointData.donts || []).map((item, i) => <li key={i} style={{ marginBottom: '4px' }}>{item}</li>)}
              {(!activePointData.donts || activePointData.donts.length === 0) && (
                <li style={{ fontStyle: 'italic', color: '#94a3b8' }}>No specific avoidances recorded.</li>
              )}
            </ul>
          </div>
        )}
      </div>
    );
  };

  const physioName = patient?.physioName || 'Your Clinical Advisor';
  const customerName = patient?.name && patient.name !== 'Valued Customer' ? patient.name : 'Valued Customer';
  
  const physioPersonalMessage = useMemo(() => {
    if (!patient) return '';
    if (patient.conditionNotes?.whatsappMessage?.trim()) {
      return patient.conditionNotes.whatsappMessage.trim();
    }
    if (patient.conditionNotes && typeof patient.conditionNotes === 'object') {
      const vals = Object.values(patient.conditionNotes).filter(v => typeof v === 'string' && v.trim().length > 0);
      if (vals.length > 0) return vals[0].trim();
    }
    return '';
  }, [patient]);

  const getWhatsAppUrl = useCallback(() => {
    const raw = patient?.physioPhone || '919886735954';
    const clean = String(raw).replace(/\D/g, '');
    const phone = clean.length === 10 ? `91${clean}` : clean;
    const text = encodeURIComponent(`Hi Dr. ${physioName}, I have a question regarding my SmartGRID Recovery Plan (${customerName}).`);
    return `https://wa.me/${phone}?text=${text}`;
  }, [patient?.physioPhone, physioName, customerName]);

  const completedCount = useMemo(() => {
    return exercises.filter(ex => completedExercises[ex.name]).length;
  }, [exercises, completedExercises]);

  return (
    <div style={{ 
      position: 'fixed',
      inset: 0,
      width: '100vw',
      height: '100dvh',
      backgroundColor: '#030814',
      background: 'radial-gradient(ellipse at 50% 50%, #06152d 0%, #030814 85%)',
      overflow: 'hidden',
      display: 'flex',
      flexDirection: 'column',
      userSelect: 'none'
    }}>

      {/* Universal Backdrop / Click Outside to Close Any Modal */}
      {isAnyPopupOpen && (
        <div 
          onClick={closeAllPopups} 
          style={{ 
            position: 'fixed', 
            inset: 0, 
            zIndex: 40, 
            background: 'rgba(0, 0, 0, 0.55)', 
            backdropFilter: 'blur(4px)',
            WebkitBackdropFilter: 'blur(4px)',
            transition: 'opacity 0.25s ease'
          }} 
        />
      )}

      {/* 3D Canvas Area */}
      <div 
        style={{ flex: 1, position: 'relative' }}
        onClick={() => {
          if (introStage !== 'ready') {
            startPlaybackAtFullVolume();
          }
        }}
        onTouchStart={() => {
          if (introStage !== 'ready') {
            startPlaybackAtFullVolume();
          }
        }}
        onPointerDown={() => {
          if (introStage !== 'ready') {
            startPlaybackAtFullVolume();
          }
        }}
      >
        
        {/* The Sleep Company Brand Header Logo */}
        <div 
          className="futuristic-logo-container overlay-logo" 
          style={{ 
            position: 'absolute', 
            top: 'max(14px, env(safe-area-inset-top))', 
            left: 'max(14px, env(safe-area-inset-left))', 
            zIndex: 25,
            maxWidth: 'calc(100vw - 80px)',
            opacity: introStage === 'ready' ? 1 : 0,
            pointerEvents: introStage === 'ready' ? 'auto' : 'none',
            transition: 'opacity 0.8s ease'
          }}
        >
          <svg className="logo-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 150" role="img" aria-label="The Sleep Company">
            <defs>
              <style>{`
                .tsc-mark-outer {
                  stroke: #00d2ff;
                  fill: none;
                  stroke-width: 2.5;
                  filter: drop-shadow(0 2px 6px rgba(0, 210, 255, 0.35));
                }
                .tsc-mark-inner {
                  stroke: #5cf2ff;
                  fill: none;
                  stroke-width: 1.5;
                }
                .tsc-intersection {
                  fill: rgba(0, 210, 255, 0.12);
                }
                .tsc-text {
                  font-family: 'Montserrat', system-ui, -apple-system, sans-serif;
                  font-weight: 800;
                  letter-spacing: 3px;
                  fill: #ffffff;
                  filter: drop-shadow(0 2px 8px rgba(0, 210, 255, 0.4));
                }
              `}</style>
            </defs>

            <g transform="translate(20, 20)">
              <g>
                <rect className="tsc-mark-outer" x="10" y="10" width="75" height="75" rx="3" />
                <rect className="tsc-mark-inner" x="18" y="18" width="59" height="59" strokeWidth="1.5" />
              </g>
              <g>
                <rect className="tsc-mark-outer" x="40" y="40" width="75" height="75" rx="3" />
                <rect className="tsc-mark-inner" x="48" y="48" width="59" height="59" strokeWidth="1.5" />
              </g>
              <rect className="tsc-intersection" x="40" y="40" width="45" height="45" rx="2" />
              <text 
                x="140" 
                y="52" 
                className="tsc-text" 
                fontSize="34"
                style={{ fill: '#ffffff', fontWeight: 800, letterSpacing: '3px' }}
              >
                THE SLEEP
              </text>
              <text 
                x="140" 
                y="98" 
                className="tsc-text" 
                fontSize="34"
                style={{ fill: '#ffffff', fontWeight: 800, letterSpacing: '3px' }}
              >
                COMPANY
              </text>
            </g>
          </svg>
        </div>

        {/* Task 11: Single-Line Medical Disclaimer Banner */}
        {introStage === 'ready' && (
          <div 
            style={{ 
              position: 'absolute', 
              top: 'max(68px, calc(env(safe-area-inset-top) + 54px))', 
              left: 'max(14px, env(safe-area-inset-left))', 
              right: isMobile ? 'max(14px, env(safe-area-inset-right))' : 'auto',
              width: isMobile ? 'auto' : 'min(90vw, 480px)',
              zIndex: 26, 
              display: 'flex', 
              alignItems: 'center', 
              justifyContent: 'space-between', 
              gap: '8px',
              background: 'rgba(15, 23, 42, 0.85)', 
              border: '1px solid rgba(0, 210, 255, 0.3)', 
              borderRadius: '10px', 
              padding: '6px 12px', 
              backdropFilter: 'blur(8px)',
              WebkitBackdropFilter: 'blur(8px)',
              boxShadow: '0 4px 15px rgba(0, 0, 0, 0.4)',
              animation: 'slideUpFade 0.3s ease-out'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', overflow: 'hidden' }}>
              <AlertTriangle size={13} color="#00d2ff" style={{ flexShrink: 0 }} />
              <span style={{ fontSize: '0.72rem', color: '#cbd5e1', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                Preliminary ergonomic guidance • Not a clinical diagnosis
              </span>
            </div>
            <button
              onClick={() => {
                closeAllPopups();
                setShowDisclaimerModal(true);
              }}
              style={{
                background: 'transparent',
                border: 'none',
                color: '#00d2ff',
                fontSize: '0.72rem',
                fontWeight: 700,
                cursor: 'pointer',
                padding: '0 0 0 6px',
                whiteSpace: 'nowrap',
                textDecoration: 'underline'
              }}
            >
              Read full
            </button>
          </div>
        )}

        {/* Task 11: Landing Screen Customer Greeting & Physio Message Card */}
        {introStage === 'ready' && !activePointId && !showPlanModal && !showDisclaimerModal && (
          <div 
            style={{ 
              position: 'absolute', 
              top: 'max(110px, calc(env(safe-area-inset-top) + 94px))', 
              left: 'max(14px, env(safe-area-inset-left))', 
              right: isMobile ? 'max(14px, env(safe-area-inset-right))' : 'auto',
              width: isMobile ? 'auto' : 'min(90vw, 420px)',
              zIndex: 25, 
              background: 'rgba(15, 23, 42, 0.85)', 
              border: '1px solid rgba(0, 210, 255, 0.35)', 
              borderRadius: '14px', 
              padding: '12px 14px', 
              backdropFilter: 'blur(10px)',
              WebkitBackdropFilter: 'blur(10px)',
              boxShadow: '0 8px 30px rgba(0, 0, 0, 0.6), 0 0 20px rgba(0, 210, 255, 0.15)',
              animation: 'slideUpFade 0.35s ease-out'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
              <span style={{ fontSize: '0.72rem', fontWeight: 800, color: '#00d2ff', letterSpacing: '1px', textTransform: 'uppercase' }}>
                PREPARED FOR {customerName}
              </span>
              <span style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: 600 }}>
                Dr. {physioName}
              </span>
            </div>
            {physioPersonalMessage ? (
              <p style={{ margin: '4px 0 0', fontSize: '0.8rem', color: '#cbd5e1', lineHeight: '1.4', fontStyle: 'italic' }}>
                "{physioPersonalMessage}"
              </p>
            ) : (
              <p style={{ margin: '4px 0 0', fontSize: '0.8rem', color: '#94a3b8', lineHeight: '1.4' }}>
                Your customized SmartGRID 3D recovery plan and posture recommendations are ready below.
              </p>
            )}
          </div>
        )}

        {/* Top Center: Routine Progress Tracker HUD */}

        {/* Intro Scan HUD Overlay Status & Skip Intro Button (Task 11) */}
        {introStage !== 'ready' && (
          <>
            <button
              onClick={() => {
                setIntroStage('ready');
                fadeOutAmbienceAudio();
              }}
              style={{
                position: 'absolute',
                top: 'max(16px, env(safe-area-inset-top))',
                right: 'max(16px, env(safe-area-inset-right))',
                zIndex: 40,
                background: 'rgba(15, 23, 42, 0.8)',
                border: '1px solid rgba(0, 210, 255, 0.4)',
                color: '#00d2ff',
                padding: '6px 14px',
                borderRadius: '20px',
                fontSize: '0.72rem',
                fontWeight: 700,
                letterSpacing: '1px',
                cursor: 'pointer',
                backdropFilter: 'blur(8px)',
                boxShadow: '0 0 15px rgba(0, 210, 255, 0.2)'
              }}
            >
              SKIP INTRO →
            </button>
            <div style={{ 
              position: 'absolute', 
              bottom: 'max(36px, env(safe-area-inset-bottom))', 
              left: '50%', 
              transform: 'translateX(-50%)', 
              zIndex: 25, 
              width: 'min(92vw, 460px)',
              textAlign: 'center',
              pointerEvents: 'none',
              padding: '0 10px'
            }}>
              <div style={{ 
                color: '#00d2ff', 
                fontSize: 'clamp(0.72rem, 2.5vw, 0.85rem)', 
                letterSpacing: 'clamp(1px, 0.4vw, 2.5px)', 
                textTransform: 'uppercase', 
                fontWeight: 800,
                textShadow: '0 0 15px rgba(0, 210, 255, 0.8)',
                wordBreak: 'break-word',
                lineHeight: 1.4
              }}>
                {introStage === 'assembling' && 'SYNTHESIZING 3D ANATOMICAL MODEL...'}
                {introStage === 'targeting' && 'SCANNING & ACQUIRING DIAGNOSED PAIN POINTS...'}
                {introStage === 'locked' && 'PAIN BEACONS SYNCHRONIZED • RECOVERY PLAN LOADED'}
              </div>
            </div>
          </>
        )}

        {/* 3D Canvas */}
        <Canvas 
          style={{ position: 'absolute', inset: 0, touchAction: 'none' }} 
          dpr={[1, 1.5]} 
          camera={{ position: [0, 0, isMobile ? 14 : 9], fov: 45 }}
        >
          {renderScene()}
        </Canvas>

        {/* Pain Point Hotspot Details Panel */}
        {renderHotspotOverlay()}

        {/* Mobile / Desktop Drag to Rotate Body Gesture Guidance */}
        {introStage === 'ready' && !activePointId && !showPhasesModal && !showExercisesModal && !showDisclaimerModal && !hasInteractedRotation && (
          <div 
            className="rotate-hint-pill"
            style={{ 
              position: 'absolute', 
              bottom: isMobile ? 'max(88px, calc(env(safe-area-inset-bottom) + 72px))' : '36px', 
              left: '50%', 
              transform: 'translateX(-50%)', 
              zIndex: 25, 
              pointerEvents: 'none',
              background: 'rgba(15, 23, 42, 0.8)', 
              border: '1px solid rgba(0, 210, 255, 0.3)', 
              borderRadius: '20px', 
              padding: '6px 14px', 
              display: 'flex', 
              alignItems: 'center', 
              gap: '6px', 
              color: '#cbd5e1', 
              fontSize: 'clamp(0.7rem, 2vw, 0.78rem)', 
              fontWeight: 700, 
              letterSpacing: '1px', 
              textTransform: 'uppercase',
              backdropFilter: 'blur(10px)',
              WebkitBackdropFilter: 'blur(10px)',
              boxShadow: '0 0 20px rgba(0, 210, 255, 0.2)',
              animation: 'slideUpFade 0.3s ease-out'
            }}
          >
            <span className="animate-pulse" style={{ color: '#00d2ff', fontSize: '1.05rem', lineHeight: 1 }}>‹</span>
            <span>Drag to rotate body</span>
            <span className="animate-pulse" style={{ color: '#00d2ff', fontSize: '1.05rem', lineHeight: 1 }}>›</span>
          </div>
        )}

        {/* Task 11: Unified Bottom HUD Action Dock with Clear Text Labels */}
        {introStage === 'ready' && !activePointId && (
          <div 
            style={{ 
              position: 'absolute', 
              bottom: 'max(14px, env(safe-area-inset-bottom))', 
              left: '50%', 
              transform: 'translateX(-50%)', 
              zIndex: 35, 
              display: 'flex', 
              alignItems: 'center', 
              justifyContent: 'center', 
              gap: isMobile ? '6px' : '10px',
              width: isMobile ? 'calc(100vw - 20px)' : 'auto',
              maxWidth: '580px'
            }}
          >
            {/* 1. Recovery Plan Button */}
            <button
              onClick={() => {
                closeAllPopups();
                setShowPlanModal(true);
              }}
              style={{
                flex: isMobile ? '1.4' : 'initial',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                padding: '10px 14px',
                borderRadius: '24px',
                background: 'linear-gradient(135deg, rgba(0, 210, 255, 0.95) 0%, rgba(14, 165, 233, 0.95) 100%)',
                color: '#04111d',
                fontWeight: 800,
                fontSize: '0.8rem',
                letterSpacing: '0.5px',
                border: '1px solid #5cf2ff',
                boxShadow: '0 0 20px rgba(0, 210, 255, 0.4)',
                cursor: 'pointer',
                whiteSpace: 'nowrap'
              }}
            >
              <Activity size={15} />
              <span>Recovery Plan {exercises.length > 0 ? `(${completedCount}/${exercises.length})` : ''}</span>
            </button>

            {/* 2. WhatsApp Physio Contact Button */}
            <a
              href={getWhatsAppUrl()}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                flex: isMobile ? '1.1' : 'initial',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                padding: '10px 12px',
                borderRadius: '24px',
                background: '#25D366',
                color: '#ffffff',
                fontWeight: 800,
                fontSize: '0.8rem',
                letterSpacing: '0.5px',
                border: 'none',
                boxShadow: '0 0 15px rgba(37, 211, 102, 0.35)',
                cursor: 'pointer',
                textDecoration: 'none',
                whiteSpace: 'nowrap'
              }}
            >
              <MessageCircle size={15} />
              <span>{isMobile ? 'Physio' : 'Contact Physio'}</span>
            </a>

            {/* 3. Mattress Lab Link Button */}
            <button
              onClick={() => {
                window.open(`/mattress/${patient?.id || ''}`, '_blank');
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                padding: '10px 12px',
                borderRadius: '24px',
                background: 'rgba(15, 23, 42, 0.85)',
                color: '#00d2ff',
                fontWeight: 700,
                fontSize: '0.8rem',
                letterSpacing: '0.5px',
                border: '1px solid rgba(0, 210, 255, 0.35)',
                backdropFilter: 'blur(8px)',
                WebkitBackdropFilter: 'blur(8px)',
                boxShadow: '0 0 15px rgba(0, 210, 255, 0.15)',
                cursor: 'pointer',
                whiteSpace: 'nowrap'
              }}
              title="Open SmartGRID Posture Lab"
            >
              <Bed size={15} />
              {!isMobile && <span>Mattress Lab</span>}
            </button>

            {/* 4. Disclaimer Button */}
            <button
              onClick={() => {
                closeAllPopups();
                setShowDisclaimerModal(true);
              }}
              style={{
                width: '38px',
                height: '38px',
                borderRadius: '50%',
                background: 'rgba(15, 23, 42, 0.85)',
                border: '1px solid rgba(0, 210, 255, 0.35)',
                color: '#00d2ff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                backdropFilter: 'blur(8px)',
                WebkitBackdropFilter: 'blur(8px)',
                boxShadow: '0 0 15px rgba(0, 210, 255, 0.15)',
                flexShrink: 0
              }}
              title="View Medical Disclaimer"
              aria-label="Medical Disclaimer"
            >
              <AlertTriangle size={15} />
            </button>

            {/* 5. Discrete Fullscreen Toggle */}
            <button
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
              title={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
              style={{ 
                width: '38px', 
                height: '38px', 
                borderRadius: '50%',
                background: 'rgba(15, 23, 42, 0.85)',
                border: '1px solid rgba(0, 210, 255, 0.35)',
                color: '#00d2ff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                backdropFilter: 'blur(8px)',
                WebkitBackdropFilter: 'blur(8px)',
                boxShadow: '0 0 15px rgba(0, 210, 255, 0.15)',
                flexShrink: 0
              }}
            >
              {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
          </div>
        )}

        {/* Task 11: Single Merged Recovery Plan Bottom Sheet on Mobile / Docked on Desktop */}
        {showPlanModal && (
          <>
            {/* Non-blocking translucent backdrop (keeps 3D body context visible) */}
            <div 
              onClick={() => setShowPlanModal(false)}
              style={{ 
                position: 'fixed', 
                inset: 0, 
                zIndex: 44, 
                background: 'rgba(0, 0, 0, 0.45)', 
                backdropFilter: 'blur(3px)',
                WebkitBackdropFilter: 'blur(3px)'
              }} 
            />

            <div 
              className="recovery-plan-sheet"
              onClick={(e) => e.stopPropagation()}
              style={
                isMobile ? {
                  position: 'fixed',
                  bottom: 0,
                  left: 0,
                  right: 0,
                  maxHeight: 'min(76vh, 600px)',
                  background: 'linear-gradient(180deg, rgba(15, 23, 42, 0.98) 0%, rgba(10, 16, 30, 0.98) 100%)',
                  borderTop: '1px solid rgba(0, 210, 255, 0.4)',
                  borderTopLeftRadius: '24px',
                  borderTopRightRadius: '24px',
                  zIndex: 45,
                  display: 'flex',
                  flexDirection: 'column',
                  boxShadow: '0 -10px 40px rgba(0, 0, 0, 0.8), 0 0 25px rgba(0, 210, 255, 0.2)',
                  animation: 'slideUpFade 0.28s cubic-bezier(0.16, 1, 0.3, 1) forwards'
                } : {
                  position: 'fixed',
                  bottom: '24px',
                  right: '24px',
                  width: 'min(92vw, 420px)',
                  maxHeight: 'min(76vh, 600px)',
                  background: 'linear-gradient(180deg, rgba(15, 23, 42, 0.98) 0%, rgba(10, 16, 30, 0.98) 100%)',
                  border: '1px solid rgba(0, 210, 255, 0.4)',
                  borderRadius: '20px',
                  zIndex: 45,
                  display: 'flex',
                  flexDirection: 'column',
                  boxShadow: '0 20px 40px rgba(0, 0, 0, 0.8), 0 0 25px rgba(0, 210, 255, 0.2)',
                  animation: 'slideUpFade 0.28s cubic-bezier(0.16, 1, 0.3, 1) forwards'
                }
              }
            >
              {/* Mobile Drag Handle */}
              {isMobile && (
                <div style={{ width: '40px', height: '4px', background: 'rgba(255, 255, 255, 0.25)', borderRadius: '2px', margin: '10px auto 4px' }} />
              )}

              {/* Sheet Header */}
              <div style={{ 
                padding: '14px 18px 10px', 
                borderBottom: '1px solid rgba(0, 210, 255, 0.2)', 
                display: 'flex', 
                justifyContent: 'space-between', 
                alignItems: 'center',
                background: 'rgba(15, 23, 42, 0.95)'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Activity size={18} color="#00d2ff" />
                  <span style={{ color: '#00d2ff', fontWeight: 800, fontSize: '0.98rem', letterSpacing: '1px', textTransform: 'uppercase' }}>
                    Clinical Recovery Plan
                  </span>
                </div>
                <button 
                  onClick={() => setShowPlanModal(false)}
                  style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '4px' }}
                >
                  <X size={18} />
                </button>
              </div>

              {/* Progress Tracker Bar */}
              <div style={{ padding: '10px 18px', borderBottom: '1px solid rgba(0, 210, 255, 0.15)', background: 'rgba(10, 16, 30, 0.85)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.76rem', color: '#94a3b8', marginBottom: '6px' }}>
                  <span>{completedCount} of {exercises.length} Exercises Completed Today</span>
                  <span style={{ color: '#22c55e', fontWeight: 700 }}>
                    {exercises.length > 0 ? Math.round((completedCount / exercises.length) * 100) : 0}%
                  </span>
                </div>
                <div style={{ width: '100%', height: '6px', background: 'rgba(255, 255, 255, 0.08)', borderRadius: '3px', overflow: 'hidden' }}>
                  <div 
                    style={{ 
                      width: `${exercises.length > 0 ? (completedCount / exercises.length) * 100 : 0}%`, 
                      height: '100%', 
                      background: 'linear-gradient(90deg, #00d2ff 0%, #22c55e 100%)', 
                      transition: 'width 0.3s ease' 
                    }} 
                  />
                </div>
              </div>

              {/* Single Merged Scrollable Exercise List */}
              <div style={{ padding: '14px 18px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {exercises.length === 0 ? (
                  <div style={{ color: '#94a3b8', fontStyle: 'italic', padding: '24px 0', textAlign: 'center' }}>
                    No specific exercises recorded for this consultation.
                  </div>
                ) : (
                  exercises.map((ex, i) => {
                    const hasDuration = ex.duration && parseInt(ex.duration, 10) > 0;
                    const hasSets = ex.sets && parseInt(ex.sets, 10) > 0;
                    const isDone = !!completedExercises[ex.name];

                    return (
                      <div 
                        key={i}
                        style={{ 
                          background: isDone ? 'rgba(34, 197, 94, 0.06)' : 'rgba(255, 255, 255, 0.04)', 
                          border: isDone ? '1px solid rgba(34, 197, 94, 0.4)' : '1px solid rgba(0, 210, 255, 0.2)', 
                          borderRadius: '12px', 
                          padding: '12px 14px' 
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px' }}>
                          <div>
                            <div style={{ color: '#fff', fontWeight: 800, fontSize: '0.92rem' }}>
                              {ex.name}
                            </div>
                            {(hasDuration || hasSets) && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: '4px 0 2px', fontSize: '0.78rem', color: '#00d2ff' }}>
                                {hasDuration && <span>⏱️ {ex.duration} min</span>}
                                {hasDuration && hasSets && <span>•</span>}
                                {hasSets && <span>🔁 {ex.sets} sets daily</span>}
                              </div>
                            )}
                          </div>

                          {/* Task 11: Clear "Done Today" Checkbox Toggle */}
                          <button
                            onClick={() => toggleExerciseDone(ex.name)}
                            style={{ 
                              background: isDone ? 'rgba(34, 197, 94, 0.25)' : 'rgba(255, 255, 255, 0.08)', 
                              border: isDone ? '1px solid #22c55e' : '1px solid rgba(255,255,255,0.2)',
                              color: isDone ? '#22c55e' : '#cbd5e1',
                              borderRadius: '20px',
                              padding: '5px 10px',
                              fontSize: '0.74rem',
                              fontWeight: 700,
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '5px',
                              flexShrink: 0
                            }}
                          >
                            <CheckCircle2 size={14} color={isDone ? '#22c55e' : '#94a3b8'} />
                            <span>{isDone ? 'Done today' : 'Mark done'}</span>
                          </button>
                        </div>

                        {/* Physio Special Instructions Note */}
                        {ex.customPlan && (
                          <div style={{ fontSize: '0.8rem', color: '#e2e8f0', marginTop: '6px', background: 'rgba(0, 210, 255, 0.06)', padding: '6px 10px', borderRadius: '6px', borderLeft: '2px solid #00d2ff' }}>
                            <strong style={{ color: '#00d2ff', fontSize: '0.72rem', textTransform: 'uppercase', display: 'block' }}>Physio Plan:</strong>
                            {ex.customPlan}
                          </div>
                        )}

                        {/* Standard Instructions */}
                        {ex.instructions && !ex.customPlan && !hasDuration && !hasSets && (
                          <div style={{ fontSize: '0.8rem', color: '#cbd5e1', marginTop: '6px', lineHeight: 1.4 }}>
                            {ex.instructions}
                          </div>
                        )}

                        {/* Exercise Guide CTA */}
                        <button
                          onClick={() => {
                            setActiveExercise(ex);
                          }}
                          style={{
                            marginTop: '8px',
                            background: 'transparent',
                            border: 'none',
                            color: '#00d2ff',
                            fontSize: '0.78rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '4px',
                            padding: 0
                          }}
                        >
                          <ChevronRight size={14} color="#00d2ff" /> View Technique Guide →
                        </button>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Sheet Sticky Footer */}
              <div style={{ 
                padding: '12px 18px', 
                borderTop: '1px solid rgba(0, 212, 255, 0.2)', 
                background: 'rgba(10, 16, 30, 0.95)',
                display: 'flex',
                gap: '10px'
              }}>
                <a
                  href={getWhatsAppUrl()}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ 
                    flex: 1, 
                    display: 'flex', 
                    justifyContent: 'center', 
                    alignItems: 'center', 
                    gap: '6px',
                    background: '#25D366',
                    color: '#fff',
                    border: 'none',
                    padding: '9px 14px',
                    borderRadius: '24px',
                    fontWeight: 800,
                    fontSize: '0.82rem',
                    textDecoration: 'none',
                    boxShadow: '0 0 15px rgba(37, 211, 102, 0.35)'
                  }}
                >
                  <MessageCircle size={16} /> Ask Dr. {physioName}
                </a>

                <button
                  onClick={() => {
                    setShowPlanModal(false);
                    window.open(`/mattress/${patient?.id || ''}`, '_blank');
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                    padding: '9px 14px',
                    borderRadius: '24px',
                    background: 'rgba(15, 23, 42, 0.85)',
                    color: '#00d2ff',
                    fontWeight: 700,
                    fontSize: '0.82rem',
                    border: '1px solid rgba(0, 210, 255, 0.35)',
                    cursor: 'pointer'
                  }}
                >
                  <Bed size={16} /> Mattress Lab
                </button>
              </div>
            </div>
          </>
        )}

        {/* Task 11: Medical Disclaimer Modal */}
        {showDisclaimerModal && (
          <div 
            className="cart-modal-overlay"
            onClick={() => setShowDisclaimerModal(false)}
          >
            <div 
              className="keep-menu-card" 
              onClick={(e) => e.stopPropagation()}
              style={{ 
                width: isMobile ? 'calc(100vw - 28px)' : 'min(90vw, 440px)', 
                maxHeight: 'min(74vh, 520px)', 
                display: 'flex', 
                flexDirection: 'column', 
                padding: '0', 
                borderRadius: '16px',
                boxShadow: '0 20px 40px rgba(0, 0, 0, 0.8), 0 0 30px rgba(0, 210, 255, 0.25)',
                border: '1px solid #00d2ff',
                overflow: 'hidden'
              }}
            >
              {/* Sticky Header */}
              <div style={{ 
                padding: '16px 20px', 
                borderBottom: '1px solid rgba(0, 210, 255, 0.2)', 
                display: 'flex', 
                justifyContent: 'space-between', 
                alignItems: 'center',
                background: 'rgba(15, 23, 42, 0.98)'
              }}>
                <h4 style={{ color: '#00d2ff', margin: 0, fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 800 }}>
                  <AlertTriangle size={18} color="#00d2ff" /> Medical Disclaimer
                </h4>
                <button 
                  onClick={() => setShowDisclaimerModal(false)}
                  style={{ 
                    background: 'transparent', 
                    border: 'none', 
                    color: '#94a3b8', 
                    cursor: 'pointer', 
                    padding: '4px',
                    display: 'flex',
                    alignItems: 'center'
                  }}
                >
                  <X size={18} />
                </button>
              </div>
              
              {/* Scrollable Content Body */}
              <div style={{ 
                padding: '18px 20px', 
                overflowY: 'auto', 
                flex: 1, 
                display: 'flex', 
                flexDirection: 'column', 
                gap: '14px', 
                fontSize: '0.88rem', 
                color: '#cbd5e1', 
                lineHeight: '1.5' 
              }}>
                <div style={{ background: 'rgba(0, 210, 255, 0.05)', borderRadius: '8px', padding: '10px 12px', borderLeft: '3px solid #00d2ff' }}>
                  <strong style={{ color: '#fff', display: 'block', marginBottom: '4px' }}>Preliminary Visual Assessment</strong>
                  During your in-store visit, our physiotherapist observed your posture and discussed your concerns. This was an ergonomic consultation, not a complete clinical diagnosis.
                </div>

                <div style={{ background: 'rgba(0, 210, 255, 0.05)', borderRadius: '8px', padding: '10px 12px', borderLeft: '3px solid #00d2ff' }}>
                  <strong style={{ color: '#fff', display: 'block', marginBottom: '4px' }}>General Guidance</strong>
                  These exercises are intended to help with everyday musculoskeletal comfort based on visual observations — not tailored to treat acute pathology.
                </div>

                <div style={{ background: 'rgba(239, 68, 68, 0.08)', borderRadius: '8px', padding: '10px 12px', borderLeft: '3px solid #ef4444' }}>
                  <strong style={{ color: '#ef4444', display: 'block', marginBottom: '4px' }}>Stop if Symptoms Worsen</strong>
                  If your discomfort increases or you notice sharp pain or numbness while following this routine, stop immediately and consult your medical doctor.
                </div>
              </div>
              
              {/* Sticky Footer CTA */}
              <div style={{ 
                padding: '14px 20px', 
                borderTop: '1px solid rgba(0, 212, 255, 0.2)', 
                background: 'rgba(10, 16, 30, 0.98)',
                textAlign: 'center'
              }}>
                <a 
                  href={getWhatsAppUrl()}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ 
                    width: '100%', 
                    display: 'flex', 
                    justifyContent: 'center', 
                    alignItems: 'center', 
                    gap: '8px',
                    background: '#25D366',
                    color: '#fff',
                    border: 'none',
                    padding: '10px 16px',
                    borderRadius: '24px',
                    fontWeight: 800,
                    fontSize: '0.9rem',
                    textDecoration: 'none',
                    boxShadow: '0 0 15px rgba(37, 211, 102, 0.35)'
                  }}
                >
                  <MessageCircle size={18} /> Contact Dr. {physioName} on WhatsApp
                </a>
              </div>
            </div>
          </div>
        )}

        {/* Detailed Guided Exercise & Instructions Modal */}
        {activeExercise && (
          <ExerciseTimerModal 
            exercise={activeExercise}
            onClose={() => setActiveExercise(null)}
            onMarkDone={(name) => toggleExerciseDone(name)}
            isDone={!!completedExercises[activeExercise.name]}
          />
        )}
      </div>

      <style>{`
        /* ---- Phase & Exercise FABs ---- */
        .phase-fab, .exercise-fab {
          width: clamp(52px, 13vw, 64px);
          height: clamp(52px, 13vw, 64px);
          border-radius: 50%;
          border: 1px solid rgba(150, 240, 255, 0.35);
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          background: rgba(150, 240, 255, 0.95);
          backdrop-filter: blur(8px);
          box-shadow: 0 0 25px rgba(150, 240, 255, 0.4);
          z-index: 15;
          animation: cartHeartbeat 1.6s ease-in-out infinite;
          transition: transform 0.2s ease;
          overflow: hidden;
        }
        .exercise-fab { animation-delay: 0.8s; }
        .phase-fab:hover, .exercise-fab:hover { transform: scale(1.08); }
        .phase-fab:active, .exercise-fab:active { transform: scale(0.95); }
        .phase-fab::after, .exercise-fab::after {
          content: "";
          position: absolute;
          inset: -6px;
          border-radius: 50%;
          border: 2px solid rgba(150, 240, 255, 0.6);
          animation: cartRipple 1.6s ease-out infinite;
          pointer-events: none;
        }
        .exercise-fab::after { animation-delay: 0.8s; }
        
        @keyframes cartHeartbeat {
          0%, 100% { transform: scale(1); box-shadow: 0 0 20px rgba(150, 240, 255, 0.5), 0 6px 18px rgba(0,0,0,.45); }
          12% { transform: scale(1.12); box-shadow: 0 0 35px rgba(150, 240, 255, 0.75), 0 6px 18px rgba(0,0,0,.45); }
          22% { transform: scale(1); }
          32% { transform: scale(1.08); box-shadow: 0 0 25px rgba(150, 240, 255, 0.65), 0 6px 18px rgba(0,0,0,.45); }
          44% { transform: scale(1); }
        }
        @keyframes cartRipple {
          0% { transform: scale(1); opacity: 0.8; }
          100% { transform: scale(1.55); opacity: 0; }
        }
        
        .keep-menu-container {
          display: flex;
          flex-direction: column;
          gap: 12px;
          align-items: flex-end;
          animation: slideUpFade 0.28s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
        @keyframes slideUpFade {
          0% { opacity: 0; transform: translateY(16px) scale(0.96); }
          100% { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes slideDownFade {
          0% { opacity: 0; transform: translate(-50%, -16px); }
          100% { opacity: 1; transform: translate(-50%, 0); }
        }

        .keep-menu-card {
          background: rgba(15, 23, 42, 0.95);
          backdrop-filter: blur(12px);
          border: 1px solid rgba(0, 212, 255, 0.35);
          border-radius: 14px;
          color: white;
          box-shadow: 0 10px 30px rgba(0,0,0,0.7);
        }

        /* Modal Overlay & Card */
        .cart-modal-overlay {
          position: fixed;
          inset: 0;
          background: rgba(3, 8, 20, 0.65);
          backdrop-filter: blur(8px);
          -webkit-backdrop-filter: blur(8px);
          z-index: 50;
          display: flex;
          align-items: center;
          justify-content: center;
          animation: cartFadeIn 0.25s ease-out;
        }
        .cart-modal {
          background: linear-gradient(180deg, rgba(13, 18, 30, 0.98), rgba(9, 13, 24, 0.98));
          border: 1px solid rgba(0, 212, 255, 0.35);
          border-radius: 20px;
          box-shadow: 0 0 40px rgba(0, 212, 255, 0.25), 0 24px 60px rgba(0, 0, 0, 0.7);
          animation: cartModalIn 0.35s cubic-bezier(0.22, 1, 0.36, 1);
        }
        .cart-modal-header {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 12px;
          padding: 18px 20px;
          border-bottom: 1px solid rgba(0, 212, 255, 0.2);
        }
        .cart-modal-close {
          background: rgba(255,255,255,0.06);
          border: 1px solid rgba(255,255,255,0.15);
          color: #fff;
          width: 36px;
          height: 36px;
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: all 0.2s;
          flex-shrink: 0;
        }
        .cart-modal-close:hover { 
          background: rgba(239, 68, 68, 0.2); 
          border-color: #ef4444; 
          color: #ef4444; 
        }

        @keyframes cartFadeIn { from { opacity: 0; } to { opacity: 1; } }
        @keyframes cartModalIn {
          from { opacity: 0; transform: translateY(24px) scale(0.96); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }

        @media (max-width: 640px) {
          .keep-menu-card {
            width: 100% !important;
            max-width: 100% !important;
          }
        }
      `}</style>
    </div>
  );
}
