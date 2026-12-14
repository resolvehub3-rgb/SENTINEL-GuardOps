import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  CalendarCheck,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  FileCheck2,
  FileText,
  LayoutDashboard,
  Map as MapIcon,
  MapPin,
  Megaphone,
  MessageSquare,
  Phone,
  Radio,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  Siren,
  UserCheck,
  Users,
  Volume2,
  VolumeX,
  ArrowRight,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { DashboardShell } from '../../components/common/DashboardShell';
import type { SidebarNavGroup } from '../../components/common/DashboardShell';
import { KpiCard } from '../../components/common/KpiCard';
import { OperationsMap } from '../../components/common/OperationsMap';
import { StatusBadge } from '../../components/common/StatusBadge';
import { UserAvatar } from '../../components/common/UserAvatar';
import { EmptyState, LoadingSkeleton } from '../../components/common/EmptyState';
import { CompanyLockAndBillingGate } from '../../components/company/CompanyLockAndBillingGate';
import { CompanySubpages } from './CompanySubpages';
import { apiRequest } from '../../services/api';
import { useRealtime } from '../../context/RealtimeContext';
import { useToast } from '../../context/ToastContext';
import { useSosSiren } from '../../hooks/useSosSiren';
import {
  filterOnDutyGuardsForLiveMap,
  isSosAlertOpen,
  shouldSoundSosSiren,
  sortSosAlertsByUrgency,
} from '../../utils/operations';
import type {
  ActivityEvent,
  AnnouncementRecord,
  AttendanceRecord,
  BillingInvoiceRecord,
  ClientRecord,
  CompanyAccessEvaluation,
  CompanyAccountRecord,
  DutyScheduleRecord,
  GuardRecord,
  IncidentRecord,
  LocationRecord,
  MoolrePaymentRecord,
  NotificationRecord,
  OccurrenceRecord,
  ShiftReportRecord,
  SmsTransactionRecord,
  SosAlertRecord,
  SupervisorRecord,
} from '../../types/guardops';
import type { CompanyKpiSummary } from '../../utils/operations';

interface CompanyOverviewPayload {
  companyName: string;
  companyProfile: CompanyAccountRecord | null;
  accessLock: CompanyAccessEvaluation;
  moolreConfigured: boolean;
  moolrePayments: MoolrePaymentRecord[];
  kpis: CompanyKpiSummary;
  liveMapGuards: GuardRecord[];
  allGuards: GuardRecord[];
  locations: LocationRecord[];
  topLocations: LocationRecord[];
  recentActivity: ActivityEvent[];
  incidentSeries: Array<{ label: string; current: number; previous: number }>;
  incidents: IncidentRecord[];
  occurrences: OccurrenceRecord[];
  schedules: DutyScheduleRecord[];
  attendance: AttendanceRecord[];
  shiftReports: ShiftReportRecord[];
  clients: ClientRecord[];
  supervisors: SupervisorRecord[];
  announcements: AnnouncementRecord[];
  invoices: BillingInvoiceRecord[];
  smsTransactions: SmsTransactionRecord[];
  sosAlerts: SosAlertRecord[];
  smsGatewayConfigured: boolean;
}

function formatSosElapsed(triggeredIso: string, nowMs: number): string {
  const start = new Date(triggeredIso).getTime();
  if (Number.isNaN(start)) return 'Just now';
  const secs = Math.max(0, Math.floor((nowMs - start) / 1000));
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.floor(secs / 60);
  const remSecs = secs % 60;
  if (mins < 60) return `${mins}m ${remSecs}s ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m ago`;
}

function describeSmsOutcome(dispatches: SmsTransactionRecord[]): string {
  if (!dispatches.length) return '';
  const delivered = dispatches.filter((d) => d.status === 'sent' || d.status === 'queued');
  const needsConfig = dispatches.filter((d) => d.status === 'not_configured');
  const failed = dispatches.filter((d) => d.status === 'failed');

  if (delivered.length === dispatches.length) {
    return `Real-time SMS sent to ${delivered.map((d) => d.recipientName).join(', ')}.`;
  }
  if (needsConfig.length > 0 && delivered.length === 0 && failed.length === 0) {
    return `SMS logged for ${needsConfig.length} recipient(s) — configure SASUSYNC_API_KEY & SASUSYNC_SENDER_ID to send live carrier SMS.`;
  }
  if (failed.length > 0) {
    return `${delivered.length} SMS sent; ${failed.length} failed (${failed[0].errorReason ?? 'Gateway error'}).`;
  }
  return `${delivered.length} SMS sent, ${needsConfig.length} pending SMS credentials.`;
}

export function CompanyPortal() {
  const { showToast } = useToast();
  const location = useLocation();
  const initialVerifyRef = useMemo(
    () => new URLSearchParams(location.search).get('ref'),
    [location.search],
  );
  const [activeRoute, setActiveRoute] = useState(() =>
    location.pathname.includes('/subscription') || location.pathname.includes('/billing')
      ? 'billing'
      : 'dashboard',
  );
  const [period, setPeriod] = useState<'today' | '7d' | '30d'>('7d');
  const [data, setData] = useState<CompanyOverviewPayload | null>(null);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [opsTab, setOpsTab] = useState<'schedules' | 'verification' | 'alerts' | 'reports'>('schedules');
  const [sirenMuted, setSirenMuted] = useState(false);
  const [sosBusyId, setSosBusyId] = useState<string | null>(null);
  const [sosNowMs, setSosNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (location.pathname.includes('/subscription') || location.pathname.includes('/billing')) {
      setActiveRoute('billing');
    }
  }, [location.pathname]);

  // Full Live Map Filters
  const [mapSearch, setMapSearch] = useState('');
  const [mapLocationFilter, setMapLocationFilter] = useState('all');
  const [mapPostFilter, setMapPostFilter] = useState('all');
  const [selectedMapGuard, setSelectedMapGuard] = useState<GuardRecord | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [overview, notifRes] = await Promise.all([
        apiRequest<CompanyOverviewPayload>(`/api/company/overview?period=${period}`),
        apiRequest<{ notifications: NotificationRecord[] }>('/api/notifications'),
      ]);
      setData(overview);
      setNotifications(notifRes.notifications);
      setSelectedMapGuard((prev) => {
        if (prev) {
          return overview.liveMapGuards.find((g) => g.id === prev.id) ?? overview.liveMapGuards[0] ?? null;
        }
        return overview.liveMapGuards[0] ?? null;
      });
    } catch (err) {
      showToast({
        title: 'Unable to load company operations',
        description: err instanceof Error ? err.message : 'Network error',
        tone: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [period, showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const { connected: realtimeConnected } = useRealtime((event, payload) => {
    if (event === 'guard:location' && payload && typeof payload === 'object') {
      const updatedGuard = payload as GuardRecord;
      setData((prev) => {
        if (!prev) return prev;
        const exists = prev.allGuards.some((g) => g.id === updatedGuard.id);
        if (!exists) return prev;
        const nextAll = prev.allGuards.map((g) => (g.id === updatedGuard.id ? updatedGuard : g));
        const nextLive = filterOnDutyGuardsForLiveMap(nextAll, '', 'all', 'all');
        return {
          ...prev,
          allGuards: nextAll,
          liveMapGuards: nextLive,
        };
      });
      setSelectedMapGuard((prev) => (prev?.id === updatedGuard.id ? updatedGuard : prev));
      return;
    }

    if (event === 'location:updated' && payload && typeof payload === 'object') {
      const updatedLoc = payload as LocationRecord;
      setData((prev) => {
        if (!prev) return prev;
        if (!prev.locations.some((l) => l.id === updatedLoc.id)) return prev;
        const nextLocations = prev.locations.map((l) => (l.id === updatedLoc.id ? updatedLoc : l));
        return {
          ...prev,
          locations: nextLocations,
          topLocations: nextLocations.slice(0, 5),
        };
      });
      return;
    }

    if (event === 'sms:dispatched' && payload && typeof payload === 'object') {
      const tx = payload as SmsTransactionRecord;
      setData((prev) => {
        if (!prev) return prev;
        if (prev.companyProfile && tx.companyId !== prev.companyProfile.id) return prev;
        const alreadyExists = prev.smsTransactions.some((item) => item.id === tx.id);
        const nextSms = alreadyExists
          ? prev.smsTransactions.map((item) => (item.id === tx.id ? tx : item))
          : [tx, ...prev.smsTransactions].slice(0, 50);
        return {
          ...prev,
          smsTransactions: nextSms,
        };
      });
      return;
    }

    if (event === 'sos:triggered' && payload && typeof payload === 'object') {
      const alert = payload as SosAlertRecord;
      setData((prev) => {
        if (!prev) return prev;
        if (prev.companyProfile && alert.companyId !== prev.companyProfile.id) return prev;
        const exists = prev.sosAlerts.some((item) => item.id === alert.id);
        const nextAlerts = sortSosAlertsByUrgency(
          exists
            ? prev.sosAlerts.map((item) => (item.id === alert.id ? alert : item))
            : [alert, ...prev.sosAlerts],
        );
        const matchingGuard = prev.allGuards.find((g) => g.id === alert.guardId);
        if (matchingGuard) {
          setSelectedMapGuard(matchingGuard);
        }
        return {
          ...prev,
          sosAlerts: nextAlerts,
        };
      });
      setSirenMuted(false);
      showToast({
        title: `SOS PANIC ALERT — ${alert.guardName}`,
        description: `${alert.locationName} (${alert.postName})${
          alert.latitude !== undefined && alert.longitude !== undefined
            ? ` · ${alert.latitude.toFixed(5)}, ${alert.longitude.toFixed(5)}`
            : ''
        }`,
        tone: 'error',
      });
      return;
    }

    if (event === 'sos:updated' && payload && typeof payload === 'object') {
      const updatedAlert = payload as SosAlertRecord;
      setData((prev) => {
        if (!prev) return prev;
        if (prev.companyProfile && updatedAlert.companyId !== prev.companyProfile.id) return prev;
        const exists = prev.sosAlerts.some((item) => item.id === updatedAlert.id);
        const nextAlerts = sortSosAlertsByUrgency(
          exists
            ? prev.sosAlerts.map((item) => (item.id === updatedAlert.id ? updatedAlert : item))
            : [updatedAlert, ...prev.sosAlerts],
        );
        return {
          ...prev,
          sosAlerts: nextAlerts,
        };
      });
      return;
    }

    if (event === 'guard:deleted' && payload && typeof payload === 'object') {
      const deleted = payload as { id?: string; companyId?: string };
      if (deleted.id) {
        setSelectedMapGuard((prev) => (prev?.id === deleted.id ? null : prev));
        setData((prev) => {
          if (!prev) return prev;
          if (prev.companyProfile && deleted.companyId && deleted.companyId !== prev.companyProfile.id) {
            return prev;
          }
          const nextAll = prev.allGuards.filter((g) => g.id !== deleted.id);
          const nextLive = prev.liveMapGuards.filter((g) => g.id !== deleted.id);
          return {
            ...prev,
            allGuards: nextAll,
            liveMapGuards: nextLive,
          };
        });
      }
      void loadData();
      return;
    }

    if (event === 'supervisor:deleted' && payload && typeof payload === 'object') {
      const deleted = payload as { id?: string; companyId?: string };
      if (deleted.id) {
        setData((prev) => {
          if (!prev) return prev;
          if (prev.companyProfile && deleted.companyId && deleted.companyId !== prev.companyProfile.id) {
            return prev;
          }
          return {
            ...prev,
            supervisors: prev.supervisors.filter((s) => s.id !== deleted.id),
            locations: prev.locations.map((l) =>
              l.supervisorId === deleted.id
                ? { ...l, supervisorId: '', supervisorName: 'Unassigned' }
                : l,
            ),
            allGuards: prev.allGuards.map((g) =>
              g.supervisorId === deleted.id
                ? { ...g, supervisorId: '', supervisorName: 'Unassigned' }
                : g,
            ),
          };
        });
      }
      void loadData();
      return;
    }

    if (
      event === 'company:updated' ||
      event === 'billing:updated' ||
      event.startsWith('duty:') ||
      event.startsWith('guard:') ||
      event.startsWith('supervisor:') ||
      event.startsWith('location:') ||
      event.startsWith('client:') ||
      event.startsWith('incident:') ||
      event.startsWith('occurrence:') ||
      event.startsWith('report:') ||
      event.startsWith('schedule:') ||
      event.startsWith('announcement:')
    ) {
      void loadData();
    }
  });

  const openSosAlerts = useMemo(
    () => sortSosAlertsByUrgency((data?.sosAlerts ?? []).filter(isSosAlertOpen)),
    [data?.sosAlerts],
  );

  const sosGuardIds = useMemo(
    () => Array.from(new Set(openSosAlerts.map((a) => a.guardId))),
    [openSosAlerts],
  );

  const sirenShouldPlay = useMemo(
    () => shouldSoundSosSiren(data?.sosAlerts ?? []),
    [data?.sosAlerts],
  );

  const {
    sounding: sirenSounding,
    audioBlocked: sirenAudioBlocked,
    unlockAudio: unlockSirenAudio,
  } = useSosSiren({
    active: sirenShouldPlay,
    muted: sirenMuted,
  });

  useEffect(() => {
    if (openSosAlerts.length === 0) return;
    const timer = window.setInterval(() => setSosNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [openSosAlerts.length]);

  const handleAcknowledgeSos = async (alertId: string) => {
    setSosBusyId(alertId);
    try {
      const res = await apiRequest<{ alert: SosAlertRecord }>(`/api/company/sos/${alertId}/acknowledge`, {
        method: 'POST',
      });
      setData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          sosAlerts: sortSosAlertsByUrgency(
            prev.sosAlerts.map((a) => (a.id === res.alert.id ? res.alert : a)),
          ),
        };
      });
      showToast({
        title: `SOS acknowledged for ${res.alert.guardName}`,
        description: 'Siren silenced for this alert. Dispatch response remains open until resolved.',
        tone: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Unable to acknowledge SOS alert',
        description: err instanceof Error ? err.message : 'Request failed',
        tone: 'error',
      });
    } finally {
      setSosBusyId(null);
    }
  };

  const handleResolveSos = async (alertId: string) => {
    setSosBusyId(alertId);
    try {
      const res = await apiRequest<{ alert: SosAlertRecord }>(`/api/company/sos/${alertId}/resolve`, {
        method: 'POST',
      });
      setData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          sosAlerts: sortSosAlertsByUrgency(
            prev.sosAlerts.map((a) => (a.id === res.alert.id ? res.alert : a)),
          ),
        };
      });
      showToast({
        title: `SOS resolved for ${res.alert.guardName}`,
        tone: 'success',
      });
      void loadData();
    } catch (err) {
      showToast({
        title: 'Unable to resolve SOS alert',
        description: err instanceof Error ? err.message : 'Request failed',
        tone: 'error',
      });
    } finally {
      setSosBusyId(null);
    }
  };

  const handleLocateSosGuard = (alert: SosAlertRecord) => {
    const guardMatch =
      data?.allGuards.find((g) => g.id === alert.guardId) ?? null;
    if (guardMatch) {
      setSelectedMapGuard(guardMatch);
    }
    setActiveRoute('live-map');
  };

  const handleUpdateLocationCoords = useCallback(
    async (locationId: string, coords: { latitude: number; longitude: number }) => {
      try {
        const res = await apiRequest<{ location: LocationRecord; updatedGuards: GuardRecord[] }>(
          `/api/company/locations/${locationId}/coordinates`,
          {
            method: 'POST',
            body: JSON.stringify(coords),
          },
        );
        setData((prev) => {
          if (!prev) return prev;
          const nextLocations = prev.locations.map((l) =>
            l.id === res.location.id ? res.location : l,
          );
          const guardUpdates = new Map(res.updatedGuards.map((g) => [g.id, g]));
          const nextAll = prev.allGuards.map((g) => guardUpdates.get(g.id) ?? g);
          return {
            ...prev,
            locations: nextLocations,
            topLocations: nextLocations.slice(0, 5),
            allGuards: nextAll,
            liveMapGuards: filterOnDutyGuardsForLiveMap(nextAll, '', 'all', 'all'),
          };
        });
        showToast({
          title: 'Station pinned on Google Maps',
          description: `${res.location.name} (${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)})`,
          tone: 'success',
        });
      } catch (err) {
        showToast({
          title: 'Unable to save station coordinates',
          description: err instanceof Error ? err.message : 'Request failed',
          tone: 'error',
        });
      }
    },
    [showToast],
  );

  const handleMarkNotificationRead = async (id: string) => {
    await apiRequest(`/api/notifications/${id}/read`, { method: 'POST' });
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
  };

  const handleExportCsv = (filename: string, rows: Array<Record<string, unknown>>) => {
    if (!rows.length) return;
    const keys = Object.keys(rows[0]);
    const csv = [
      keys.join(','),
      ...rows.map((r) =>
        keys.map((k) => `"${String(r[k] ?? '').replace(/"/g, '""')}"`).join(','),
      ),
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
    showToast({ title: `Exported ${filename}`, tone: 'success' });
  };

  const groups: SidebarNavGroup[] = [
    {
      groupLabel: 'Command',
      items: [
        { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
        {
          id: 'live-map',
          label: 'Live Map',
          icon: MapIcon,
          badgeCount: openSosAlerts.length > 0 ? openSosAlerts.length : undefined,
        },
        { id: 'analytics', label: 'Analytics', icon: BarChart3 },
      ],
    },
    {
      groupLabel: 'Workforce & Sites',
      items: [
        { id: 'clients', label: 'Clients', icon: Building2 },
        { id: 'locations', label: 'Locations / Posts', icon: MapPin },
        { id: 'guards', label: 'Guards', icon: Shield },
        { id: 'supervisors', label: 'Supervisors', icon: UserCheck },
        { id: 'assignments', label: 'Assignments', icon: Users },
        { id: 'scheduling', label: 'Duty Scheduling', icon: CalendarClock },
        { id: 'attendance', label: 'Attendance', icon: CalendarCheck },
      ],
    },
    {
      groupLabel: 'Reports & Oversight',
      items: [
        { id: 'occurrences', label: 'Occurrence Book', icon: BookOpen },
        {
          id: 'incidents',
          label: 'Incident Reports',
          icon: ShieldAlert,
          badgeCount: data?.kpis.openIncidents,
        },
        { id: 'shift-reports', label: 'Shift Reports', icon: FileText },
        { id: 'report-reviews', label: 'Report Reviews', icon: ClipboardCheck },
        { id: 'owner-verification', label: 'Owner Verification', icon: FileCheck2 },
      ],
    },
    {
      groupLabel: 'Organization',
      items: [
        { id: 'announcements', label: 'Announcements', icon: Megaphone },
        {
          id: 'notifications',
          label: 'Notifications',
          icon: Bell,
          badgeCount: notifications.filter((n) => !n.read).length,
        },
        {
          id: 'sms-logs',
          label: 'SMS Dispatch Logs',
          icon: MessageSquare,
        },
        { id: 'reports', label: 'Reports', icon: Activity },
        { id: 'billing', label: 'Subscription & Billing', icon: CreditCard },
        { id: 'settings', label: 'Settings', icon: Settings },
      ],
    },
  ];

  const filteredLiveGuards = useMemo(() => {
    if (!data) return [];
    const onDutyFiltered = filterOnDutyGuardsForLiveMap(
      data.allGuards,
      mapSearch,
      mapLocationFilter,
      mapPostFilter,
    );
    const sosSet = new Set(sosGuardIds);
    const existingIds = new Set(onDutyFiltered.map((g) => g.id));
    const extraSosGuards = data.allGuards.filter(
      (g) => sosSet.has(g.id) && !existingIds.has(g.id),
    );
    return [...extraSosGuards, ...onDutyFiltered];
  }, [data, mapSearch, mapLocationFilter, mapPostFilter, sosGuardIds]);

  const dashboardMapGuards = useMemo(() => {
    if (!data) return [];
    const sosSet = new Set(sosGuardIds);
    const existingIds = new Set(data.liveMapGuards.map((g) => g.id));
    const extraSosGuards = data.allGuards.filter(
      (g) => sosSet.has(g.id) && !existingIds.has(g.id),
    );
    return [...extraSosGuards, ...data.liveMapGuards];
  }, [data, sosGuardIds]);

  const distinctPosts = useMemo(() => {
    if (!data) return [];
    return Array.from(
      new Set(data.allGuards.filter((g) => g.status === 'On Duty').map((g) => g.postName)),
    );
  }, [data]);

  const cardCls =
    'rounded-xl border border-slate-200 dark:border-[#1E2E4A] bg-white dark:bg-[#121E36] p-5';

  if (!loading && data?.accessLock?.locked) {
    return (
      <CompanyLockAndBillingGate
        mode="locked-gate"
        companyName={data.companyName}
        companyProfile={data.companyProfile}
        accessLock={data.accessLock}
        moolreConfigured={data.moolreConfigured}
        invoices={data.invoices}
        moolrePayments={data.moolrePayments}
        activeGuardsCount={data.companyProfile?.guardsCount ?? 0}
        locationsCount={data.companyProfile?.locationsCount ?? 0}
        initialVerifyRef={initialVerifyRef}
        onRefreshData={loadData}
      />
    );
  }

  return (
    <DashboardShell
      headerTitle="Security Company Dashboard"
      headerSubtitle="Complete Security Operations Control"
      orgLabel={data?.companyName ?? 'Company Workspace'}
      groups={groups}
      activeRoute={activeRoute}
      onNavigate={setActiveRoute}
      notifications={notifications}
      onMarkNotificationRead={(id) => void handleMarkNotificationRead(id)}
    >
      {/* 10-Day Subscription Renewal Reminder Banner */}
      {data && !data.accessLock?.locked && data.accessLock?.needsRenewalSoon && activeRoute !== 'billing' && (
        <div className="mb-5 rounded-xl border border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
            <div className="text-xs">
              <p className="font-bold text-slate-900 dark:text-white">
                Monthly Subscription Expires in {data.accessLock.daysRemaining} Day
                {data.accessLock.daysRemaining === 1 ? '' : 's'}
              </p>
              <p className="text-slate-600 dark:text-slate-300">
                Renew via Moolre (GH₵150/month) before expiry to prevent automatic workspace lock across Company, Supervisor, and Guard portals.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveRoute('billing')}
            className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold shrink-0 cursor-pointer"
          >
            Renew Monthly Plan
          </button>
        </div>
      )}

      {/* Active SOS Emergency Siren Banner */}
      {openSosAlerts.length > 0 && (
        <section
          role="alert"
          aria-live="assertive"
          className={`mb-5 rounded-2xl border-2 p-4 sm:p-5 shadow-lg transition-colors ${
            sirenShouldPlay
              ? 'border-red-500 bg-red-950/95 text-white shadow-red-600/30'
              : 'border-amber-500/80 bg-amber-950/90 text-white shadow-amber-500/20'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/15">
            <div className="flex items-center gap-3">
              <div
                className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                  sirenShouldPlay ? 'bg-red-600 animate-pulse' : 'bg-amber-600'
                }`}
              >
                <Siren className="w-6 h-6 text-white" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm sm:text-base font-extrabold uppercase tracking-wide">
                    {sirenShouldPlay ? 'SOS PANIC SIREN ACTIVE' : 'SOS ALERT ACKNOWLEDGED'}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-white/15 text-[11px] font-bold">
                    {openSosAlerts.length} Active {openSosAlerts.length === 1 ? 'Emergency' : 'Emergencies'}
                  </span>
                  {sirenShouldPlay && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-600 text-[10px] font-bold uppercase">
                      <Radio className="w-3 h-3 animate-ping" />
                      {sirenSounding ? 'Siren Sounding' : sirenMuted ? 'Siren Muted' : 'Audio Ready'}
                    </span>
                  )}
                </div>
                <p className="text-xs text-red-100/90 mt-0.5">
                  Instant geo-broadcast received from field guard panic button. Dispatch supervisor or backup immediately.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {sirenShouldPlay && sirenAudioBlocked && !sirenMuted && (
                <button
                  type="button"
                  onClick={() => void unlockSirenAudio()}
                  className="px-3 py-2 rounded-lg bg-white text-red-700 hover:bg-red-50 text-xs font-extrabold flex items-center gap-1.5 shadow-sm"
                >
                  <Volume2 className="w-4 h-4" />
                  Enable Siren Audio
                </button>
              )}
              {sirenShouldPlay && (
                <button
                  type="button"
                  onClick={() => {
                    if (sirenMuted) {
                      setSirenMuted(false);
                      void unlockSirenAudio();
                    } else {
                      setSirenMuted(true);
                    }
                  }}
                  className="px-3 py-2 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold flex items-center gap-1.5"
                >
                  {sirenMuted ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                  {sirenMuted ? 'Unmute Siren' : 'Mute Siren'}
                </button>
              )}
            </div>
          </div>

          <div className="mt-3 space-y-2.5">
            {openSosAlerts.map((alert) => (
              <div
                key={alert.id}
                className="rounded-xl bg-black/30 border border-white/15 p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-extrabold text-white">{alert.guardName}</span>
                    <span className="font-mono-tabular text-[11px] px-1.5 py-0.5 rounded bg-white/10 text-red-100">
                      {alert.employeeId}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        alert.status === 'Active'
                          ? 'bg-red-600 text-white animate-pulse'
                          : 'bg-amber-500 text-slate-950'
                      }`}
                    >
                      {alert.status}
                    </span>
                    <span className="text-[11px] text-red-200 font-mono-tabular">
                      {formatSosElapsed(alert.triggeredAt, sosNowMs)}
                    </span>
                  </div>
                  <p className="text-xs text-red-100">
                    Station: <span className="font-semibold text-white">{alert.locationName} · {alert.postName}</span> · Supervisor: <span className="font-semibold text-white">{alert.supervisorName}</span>
                  </p>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-red-100/90">
                    <span className="inline-flex items-center gap-1 font-mono-tabular">
                      <MapPin className="w-3.5 h-3.5 text-red-300" />
                      {alert.latitude !== undefined && alert.longitude !== undefined
                        ? `${alert.latitude.toFixed(5)}, ${alert.longitude.toFixed(5)} (${alert.coordSource === 'device' ? 'Live GPS' : 'Station Pin'}${alert.accuracyMeters ? ` ±${alert.accuracyMeters}m` : ''})`
                        : 'GPS coordinates unavailable'}
                    </span>
                    {alert.guardPhone && (
                      <span className="inline-flex items-center gap-1 font-mono-tabular">
                        <Phone className="w-3 h-3 text-red-300" />
                        {alert.guardPhone}
                      </span>
                    )}
                  </div>
                  {alert.note && (
                    <p className="text-xs bg-red-900/60 border border-red-400/30 rounded-lg px-2.5 py-1.5 text-white mt-1">
                      &ldquo;{alert.note}&rdquo;
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleLocateSosGuard(alert)}
                    className="px-3 py-2 rounded-lg bg-white text-slate-900 hover:bg-slate-100 text-xs font-extrabold flex items-center gap-1.5"
                  >
                    <MapPin className="w-3.5 h-3.5 text-red-600" />
                    Locate on Live Map
                  </button>
                  {alert.status === 'Active' && (
                    <button
                      type="button"
                      disabled={sosBusyId === alert.id}
                      onClick={() => void handleAcknowledgeSos(alert.id)}
                      className="px-3 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold disabled:opacity-60"
                    >
                      {sosBusyId === alert.id ? 'Updating...' : 'Acknowledge & Silence'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={sosBusyId === alert.id}
                    onClick={() => void handleResolveSos(alert.id)}
                    className="px-3 py-2 rounded-lg bg-[#10A878] hover:bg-[#0E9369] text-white text-xs font-extrabold disabled:opacity-60"
                  >
                    Resolve SOS
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {loading || !data ? (
        <LoadingSkeleton rows={6} />
      ) : activeRoute === 'dashboard' ? (
        <div className="space-y-5">
          {/* Dashboard Header */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                Welcome back, Management
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Here&apos;s an overview of your security operations today ·{' '}
                {new Date().toLocaleDateString([], {
                  weekday: 'long',
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                })}
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-xl border border-slate-200 dark:border-[#1E2E4A] bg-white dark:bg-[#121E36]">
              {(['today', '7d', '30d'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPeriod(p)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    period === p
                      ? 'bg-[#10A878] text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5'
                  }`}
                >
                  {p === 'today' ? 'Today' : p === '7d' ? '7 Days' : '30 Days'}
                </button>
              ))}
            </div>
          </div>

          {/* 4 KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <KpiCard
              label="Guards on Duty"
              value={data.kpis.guardsOnDuty}
              trend={`${data.kpis.totalGuards} total roster`}
              trendDirection={data.kpis.guardsOnDuty > 0 ? 'up' : 'flat'}
              tone="navy"
              icon={Shield}
              onClick={() => setActiveRoute('guards')}
            />
            <KpiCard
              label="Active Locations"
              value={data.kpis.activeLocations}
              trend={`${data.clients.length} client accounts`}
              trendDirection={data.kpis.activeLocations > 0 ? 'up' : 'flat'}
              tone="emerald"
              icon={MapPin}
              onClick={() => setActiveRoute('locations')}
            />
            <KpiCard
              label="Open Incidents"
              value={data.kpis.openIncidents}
              trend={`${data.incidents.length} total logged`}
              trendDirection={data.kpis.openIncidents > 0 ? 'down' : 'flat'}
              tone="amber"
              icon={AlertTriangle}
              onClick={() => setActiveRoute('incidents')}
            />
            <KpiCard
              label="Attendance Rate"
              value={`${data.kpis.attendanceRate}%`}
              trend={`${data.locations.length} sites tracked`}
              trendDirection={data.kpis.attendanceRate > 0 ? 'up' : 'flat'}
              tone="indigo"
              icon={CalendarCheck}
              onClick={() => setActiveRoute('attendance')}
            />
          </div>

          {/* Primary Grid: Live Guard Locations Map + Recent Activity */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
            <section className={`${cardCls} xl:col-span-8 flex flex-col`}>
              <div className="flex items-center justify-between gap-3 mb-3.5">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Live Guard Locations
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Active on-duty post telemetry across contracted zones
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveRoute('live-map')}
                  className="px-3.5 py-2 rounded-lg bg-[#10A878] hover:bg-[#0D9468] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <span>View Live Map</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <OperationsMap
                guards={dashboardMapGuards}
                locations={data.locations}
                selectedGuardId={selectedMapGuard?.id}
                sosGuardIds={sosGuardIds}
                onSelectGuard={(g) => {
                  setSelectedMapGuard(g);
                  setActiveRoute('live-map');
                }}
                onUpdateLocationCoords={handleUpdateLocationCoords}
                realtimeConnected={realtimeConnected}
                heightClass="h-72 sm:h-80"
              />
            </section>

            <section className={`${cardCls} xl:col-span-4 flex flex-col`}>
              <div className="flex items-center justify-between gap-2 mb-3.5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Recent Activity
                </h3>
                <button
                  type="button"
                  onClick={() => setActiveRoute('occurrences')}
                  className="text-xs font-semibold text-[#10A878] hover:underline flex items-center gap-1"
                >
                  <span>View All</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-[#1D2D4A] flex-1">
                {data.recentActivity.length === 0 ? (
                  <EmptyState
                    title="No recent activity"
                    description="Activity appears as clients, supervisors, guards, and incidents are logged."
                    icon={Activity}
                  />
                ) : (
                  data.recentActivity.slice(0, 5).map((item) => (
                    <div key={item.id} className="py-3 first:pt-0 last:pb-0 flex items-start gap-3">
                      <div
                        className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                          item.tone === 'red'
                            ? 'bg-red-500/15 text-red-500'
                            : item.tone === 'amber'
                              ? 'bg-amber-500/15 text-amber-500'
                              : item.tone === 'blue'
                                ? 'bg-blue-500/15 text-blue-500'
                                : 'bg-[#10A878]/15 text-[#10A878]'
                        }`}
                      >
                        <Activity className="w-3.5 h-3.5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 leading-snug">
                          {item.message}
                        </p>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          {item.timeAgo} · {item.statusLabel}
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>

          {/* Secondary Grid: Incidents Overview Chart + Top Locations */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            <section className={`${cardCls} xl:col-span-7`}>
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Incidents Overview
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Reported incident volume vs previous period
                  </p>
                </div>
                <div className="flex items-center gap-4 text-xs font-medium text-slate-500 dark:text-slate-300">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#10A878]" />
                    This Period
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-slate-400" />
                    Previous
                  </span>
                </div>
              </div>
              <div className="h-56 w-full">
                {data.incidentSeries.length === 0 ? (
                  <EmptyState
                    title="No incident data available yet"
                    description="Severity trends populate automatically when field guards submit incident reports."
                    icon={ShieldAlert}
                  />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data.incidentSeries}>
                      <defs>
                        <linearGradient id="incidentCurrGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#10A878" stopOpacity={0.35} />
                          <stop offset="95%" stopColor="#10A878" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1E2E4A" opacity={0.35} />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#94A3B8' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#94A3B8' }} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#10213D',
                          borderColor: '#1E2E4A',
                          borderRadius: 10,
                          color: '#fff',
                          fontSize: 12,
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="previous"
                        stroke="#64748B"
                        strokeWidth={2}
                        fill="transparent"
                      />
                      <Area
                        type="monotone"
                        dataKey="current"
                        stroke="#10A878"
                        strokeWidth={2.5}
                        fill="url(#incidentCurrGrad)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>
            </section>

            <section className={`${cardCls} xl:col-span-5`}>
              <div className="flex items-center justify-between gap-2 mb-4">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Top Locations
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Attendance & deployment share
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveRoute('locations')}
                  className="text-xs font-semibold text-[#10A878] hover:underline"
                >
                  All Sites
                </button>
              </div>
              <div className="space-y-3.5">
                {data.topLocations.length === 0 ? (
                  <EmptyState
                    title="No locations yet"
                    description="Register a client station or location to track coverage."
                    icon={MapPin}
                  />
                ) : (
                  data.topLocations.map((loc, idx) => {
                    const barColors = [
                      'bg-[#10A878]',
                      'bg-blue-500',
                      'bg-cyan-500',
                      'bg-indigo-500',
                      'bg-slate-400',
                    ];
                    return (
                      <div key={loc.id} className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                            {loc.name}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                            {loc.assignedGuardsCount} guards · {loc.attendanceRate}%
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 dark:bg-[#0D182D] overflow-hidden">
                          <div
                            className={`h-full rounded-full ${barColors[idx % barColors.length]}`}
                            style={{ width: `${Math.min(100, loc.sharePercent * 3.2)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          </div>

          {/* Operational Queues Tabbed Card (Upcoming Schedules / Verification / Alerts / Shift Reports) */}
          <section className={cardCls}>
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-[#1D2D4A]">
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#0D182D]">
                {(
                  [
                    { id: 'schedules', label: 'Upcoming Schedules' },
                    { id: 'verification', label: 'Pending Verification' },
                    { id: 'alerts', label: 'Incident Alerts' },
                    { id: 'reports', label: 'Recent Shift Reports' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setOpsTab(tab.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                      opsTab === tab.id
                        ? 'bg-white dark:bg-[#162747] text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() =>
                  setActiveRoute(
                    opsTab === 'schedules'
                      ? 'scheduling'
                      : opsTab === 'verification'
                        ? 'owner-verification'
                        : opsTab === 'alerts'
                          ? 'incidents'
                          : 'shift-reports',
                  )
                }
                className="text-xs font-semibold text-[#10A878] hover:underline"
              >
                Open Full View →
              </button>
            </div>

            <div className="pt-4">
              {opsTab === 'schedules' &&
                (data.schedules.length === 0 ? (
                  <EmptyState
                    title="No upcoming schedules"
                    description="Create a duty schedule or assign a guard to a client station to see shifts here."
                    icon={CalendarClock}
                  />
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {data.schedules.slice(0, 3).map((sch) => (
                      <div
                        key={sch.id}
                        className="p-3.5 rounded-xl border border-slate-200 dark:border-[#1E2E4A] bg-slate-50/70 dark:bg-[#0D182D]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#10A878]">
                            {sch.shiftType} Shift
                          </span>
                          <StatusBadge label={sch.status} compact />
                        </div>
                        <p className="text-sm font-bold mt-1.5">{sch.locationName}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono-tabular">
                          {sch.startTime} – {sch.endTime} · {sch.requiredGuards} posts
                        </p>
                      </div>
                    ))}
                  </div>
                ))}

              {opsTab === 'verification' &&
                (() => {
                  const pending = data.shiftReports
                    .filter((r) => r.status === 'Finalized' || r.status === 'Awaiting Review')
                    .slice(0, 3);
                  if (pending.length === 0) {
                    return (
                      <EmptyState
                        title="No reports pending verification"
                        description="Submitted guard shift reports awaiting owner sign-off will appear here."
                        icon={FileCheck2}
                      />
                    );
                  }
                  return (
                    <div className="space-y-2.5">
                      {pending.map((rep) => (
                        <div
                          key={rep.id}
                          className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-[#1E2E4A] bg-slate-50/70 dark:bg-[#0D182D]"
                        >
                          <div>
                            <p className="text-xs font-bold">
                              {rep.guardName} · {rep.locationName}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {rep.shiftType} Shift · {rep.shiftDate}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <StatusBadge label={rep.status} compact />
                            <button
                              type="button"
                              onClick={async () => {
                                await apiRequest(`/api/company/reports/${rep.id}/verify`, {
                                  method: 'POST',
                                });
                                showToast({ title: 'Report verified by management', tone: 'success' });
                                void loadData();
                              }}
                              className="px-3 py-1.5 rounded-lg bg-[#10A878] text-white text-xs font-semibold"
                            >
                              Verify
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                })()}

              {opsTab === 'alerts' &&
                (data.incidents.length === 0 ? (
                  <EmptyState
                    title="No incident alerts"
                    description="Field incident reports appear here for rapid triage."
                    icon={AlertTriangle}
                  />
                ) : (
                  <div className="space-y-2.5">
                    {data.incidents.slice(0, 3).map((inc) => (
                      <div
                        key={inc.id}
                        className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-[#1E2E4A] bg-slate-50/70 dark:bg-[#0D182D]"
                      >
                        <div>
                          <p className="text-xs font-bold">
                            {inc.type} — {inc.locationName}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {inc.description}
                          </p>
                        </div>
                        <StatusBadge label={inc.severity} compact />
                      </div>
                    ))}
                  </div>
                ))}

              {opsTab === 'reports' &&
                (data.shiftReports.length === 0 ? (
                  <EmptyState
                    title="No shift reports yet"
                    description="Closed shift reports submitted by field guards will appear here."
                    icon={FileText}
                  />
                ) : (
                  <div className="space-y-2.5">
                    {data.shiftReports.slice(0, 3).map((rep) => (
                      <div
                        key={rep.id}
                        className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-[#1E2E4A] bg-slate-50/70 dark:bg-[#0D182D]"
                      >
                        <div>
                          <p className="text-xs font-bold">
                            {rep.locationName} · {rep.shiftType} Shift
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {rep.guardName} · Submitted {rep.submittedAt}
                          </p>
                        </div>
                        <StatusBadge label={rep.status} compact />
                      </div>
                    ))}
                  </div>
                ))}
            </div>
          </section>
        </div>
      ) : activeRoute === 'live-map' ? (
        <div className="space-y-4">
          {/* Full Live Map Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Company Live Guard Map
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Displaying only guards currently on active duty ({filteredLiveGuards.length} visible)
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={mapSearch}
                  onChange={(e) => setMapSearch(e.target.value)}
                  placeholder="Search on-duty guard..."
                  className="pl-8 pr-3 py-2 rounded-lg border border-slate-200 dark:border-[#24395D] bg-white dark:bg-[#121E36] text-xs font-medium focus:outline-none focus:border-[#10A878]"
                />
              </div>
              <select
                value={mapLocationFilter}
                onChange={(e) => setMapLocationFilter(e.target.value)}
                aria-label="Filter map by location"
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-[#24395D] bg-white dark:bg-[#121E36] text-xs font-medium"
              >
                <option value="all">All Locations</option>
                {data.locations.slice(0, 6).map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                  </option>
                ))}
              </select>
              <select
                value={mapPostFilter}
                onChange={(e) => setMapPostFilter(e.target.value)}
                aria-label="Filter map by post"
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-[#24395D] bg-white dark:bg-[#121E36] text-xs font-medium"
              >
                <option value="all">All Posts</option>
                {distinctPosts.map((post) => (
                  <option key={post} value={post}>
                    {post}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
            <div className={`${cardCls} xl:col-span-8`}>
              <OperationsMap
                guards={filteredLiveGuards}
                locations={data.locations}
                selectedGuardId={selectedMapGuard?.id}
                sosGuardIds={sosGuardIds}
                onSelectGuard={setSelectedMapGuard}
                onUpdateLocationCoords={handleUpdateLocationCoords}
                realtimeConnected={realtimeConnected}
                heightClass="h-[460px] lg:h-[540px]"
                gestureHandling="greedy"
              />
            </div>

            <aside className={`${cardCls} xl:col-span-4 flex flex-col justify-between`}>
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
                  Guard Telemetry Details
                </h3>
                {selectedMapGuard && filteredLiveGuards.some((g) => g.id === selectedMapGuard.id) ? (
                  <div className="space-y-4 text-xs">
                    {sosGuardIds.includes(selectedMapGuard.id) && (
                      <div className="px-3 py-2 rounded-xl bg-red-600 text-white font-bold flex items-center justify-between gap-2 animate-pulse">
                        <span className="flex items-center gap-1.5">
                          <Siren className="w-4 h-4" />
                          SOS PANIC ACTIVE
                        </span>
                        <span className="text-[10px] uppercase tracking-wider">Priority 1</span>
                      </div>
                    )}
                    <div className="flex items-center gap-3.5">
                      <UserAvatar
                        name={selectedMapGuard.name}
                        src={selectedMapGuard.avatar}
                        sizeClass="w-14 h-14"
                        textClass="text-base"
                        borderClass={`border-2 ${
                          sosGuardIds.includes(selectedMapGuard.id)
                            ? 'border-red-500'
                            : 'border-[#10A878]'
                        }`}
                      />
                      <div>
                        <p className="text-base font-bold text-slate-900 dark:text-white">
                          {selectedMapGuard.name}
                        </p>
                        <p className="font-mono-tabular text-slate-500 dark:text-slate-400">
                          {selectedMapGuard.employeeId}
                        </p>
                        <div className="mt-1">
                          <StatusBadge label={selectedMapGuard.status} compact />
                        </div>
                      </div>
                    </div>

                    <div className="divide-y divide-slate-100 dark:divide-[#1D2D4A] rounded-xl border border-slate-200 dark:border-[#1E2E4A] bg-slate-50/70 dark:bg-[#0D182D] px-4">
                      <div className="py-2.5 flex justify-between gap-2">
                        <span className="text-slate-400">Assigned Location</span>
                        <span className="font-semibold text-right">{selectedMapGuard.locationName}</span>
                      </div>
                      <div className="py-2.5 flex justify-between gap-2">
                        <span className="text-slate-400">Assigned Post</span>
                        <span className="font-semibold text-right">{selectedMapGuard.postName}</span>
                      </div>
                      <div className="py-2.5 flex justify-between gap-2">
                        <span className="text-slate-400">Supervisor</span>
                        <span className="font-semibold text-right">{selectedMapGuard.supervisorName}</span>
                      </div>
                      <div className="py-2.5 flex justify-between gap-2">
                        <span className="text-slate-400">Shift Start</span>
                        <span className="font-mono-tabular font-semibold">
                          {selectedMapGuard.shiftStartTime ?? 'Active'}
                        </span>
                      </div>
                      <div className="py-2.5 flex justify-between gap-2">
                        <span className="text-slate-400">Telemetry Source</span>
                        <span className="font-semibold text-[#10A878]">
                          {selectedMapGuard.gpsSource === 'device'
                            ? 'Live Device GPS'
                            : selectedMapGuard.gpsSource === 'station'
                              ? 'Station Post Pin'
                              : 'Awaiting GPS'}
                        </span>
                      </div>
                      <div className="py-2.5 flex justify-between gap-2">
                        <span className="text-slate-400">Coordinates</span>
                        <span className="font-mono-tabular font-semibold">
                          {selectedMapGuard.latitude !== undefined && selectedMapGuard.longitude !== undefined
                            ? `${selectedMapGuard.latitude.toFixed(5)}, ${selectedMapGuard.longitude.toFixed(5)}`
                            : 'Not pinned yet'}
                        </span>
                      </div>
                      <div className="py-2.5 flex justify-between gap-2">
                        <span className="text-slate-400">Last GPS Update</span>
                        <span className="font-semibold">{selectedMapGuard.lastGpsUpdate}</span>
                      </div>
                      <div className="py-2.5 flex justify-between gap-2">
                        <span className="text-slate-400">GPS Accuracy</span>
                        <span className="font-mono-tabular font-semibold">
                          {selectedMapGuard.gpsAccuracyMeters
                            ? `±${selectedMapGuard.gpsAccuracyMeters}m`
                            : 'Awaiting fix'}
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    Select an active guard marker on the map to inspect live shift telemetry.
                  </p>
                )}
              </div>

              <div className="mt-5 pt-4 border-t border-slate-100 dark:border-[#1D2D4A]">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                  On-Duty Roster ({filteredLiveGuards.length})
                </p>
                {filteredLiveGuards.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                    No on-duty guards currently transmitting.
                  </p>
                ) : (
                  <div className="max-h-40 overflow-y-auto space-y-1.5">
                    {filteredLiveGuards.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => setSelectedMapGuard(g)}
                        className={`w-full text-left px-3 py-2 rounded-lg text-xs flex items-center justify-between transition-colors ${
                          selectedMapGuard?.id === g.id
                            ? 'bg-[#10A878]/15 text-[#10A878] font-bold'
                            : 'hover:bg-slate-100 dark:hover:bg-white/5'
                        }`}
                      >
                        <span>{g.name}</span>
                        <span className="text-[11px] text-slate-400">{g.locationName}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </aside>
          </div>
        </div>
      ) : (
        <CompanySubpages
          activeRoute={activeRoute}
          companyName={data.companyName}
          companyProfile={data.companyProfile}
          accessLock={data.accessLock}
          moolreConfigured={data.moolreConfigured}
          moolrePayments={data.moolrePayments}
          initialVerifyRef={initialVerifyRef}
          onRefreshBilling={loadData}
          guards={data.allGuards}
          locations={data.locations}
          supervisors={data.supervisors}
          clients={data.clients}
          schedules={data.schedules}
          attendance={data.attendance}
          occurrences={data.occurrences}
          incidents={data.incidents}
          shiftReports={data.shiftReports}
          announcements={data.announcements}
          notifications={notifications}
          invoices={data.invoices}
          smsTransactions={data.smsTransactions}
          smsGatewayConfigured={data.smsGatewayConfigured}
          onCreateSupervisor={async (payload) => {
            const res = await apiRequest<{
              supervisor: SupervisorRecord;
              smsDispatch?: SmsTransactionRecord;
              activationPath?: string;
            }>('/api/company/supervisors', {
              method: 'POST',
              body: JSON.stringify(payload),
            });
            showToast({
              title: `Supervisor registered — ${res.supervisor.employeeId}`,
              description: [
                'Private invite link issued.',
                res.smsDispatch ? describeSmsOutcome([res.smsDispatch]) : '',
              ]
                .filter(Boolean)
                .join(' '),
              tone: 'success',
            });
            await loadData();
          }}
          onUpdateSupervisor={async (supervisorId, payload) => {
            const res = await apiRequest<{ supervisor: SupervisorRecord }>(
              `/api/company/supervisors/${supervisorId}`,
              {
                method: 'PATCH',
                body: JSON.stringify(payload),
              },
            );
            showToast({
              title: `Supervisor updated — ${res.supervisor.name}`,
              description: `${res.supervisor.employeeId} · ${res.supervisor.email} (${res.supervisor.status})`,
              tone: 'success',
            });
            await loadData();
          }}
          onDeleteSupervisor={async (sup) => {
            await apiRequest<{ ok: boolean }>(`/api/company/supervisors/${sup.id}`, {
              method: 'DELETE',
            });
            showToast({
              title: `Supervisor deleted — ${sup.name}`,
              description: `${sup.employeeId} has been removed and active sessions signed out.`,
              tone: 'info',
            });
            await loadData();
          }}
          onCreateClient={async (payload) => {
            const res = await apiRequest<{
              client: ClientRecord;
              location: LocationRecord;
              smsDispatch?: SmsTransactionRecord;
            }>('/api/company/clients', {
              method: 'POST',
              body: JSON.stringify(payload),
            });
            showToast({
              title: 'Client account registered',
              description: [
                `${res.client.name} · ${res.location.name} added`,
                res.smsDispatch ? describeSmsOutcome([res.smsDispatch]) : '',
              ]
                .filter(Boolean)
                .join(' — '),
              tone: 'success',
            });
            await loadData();
            return res;
          }}
          onAssignStation={async (payload) => {
            const res = await apiRequest<{
              location: LocationRecord;
              supervisor: SupervisorRecord;
              guard: GuardRecord;
              smsDispatches?: SmsTransactionRecord[];
            }>(`/api/company/stations/${payload.locationId}/assign`, {
              method: 'POST',
              body: JSON.stringify(payload),
            });
            showToast({
              title: 'Supervisor & guard assigned',
              description: [
                `${res.supervisor.name} & ${res.guard.name} assigned to ${res.location.name}`,
                res.smsDispatches ? describeSmsOutcome(res.smsDispatches) : '',
              ]
                .filter(Boolean)
                .join(' — '),
              tone: 'success',
            });
            await loadData();
          }}
          onCreateGuard={async (payload) => {
            const res = await apiRequest<{
              guard: GuardRecord;
              smsDispatch?: SmsTransactionRecord;
              activationPath?: string;
            }>('/api/company/guards', {
              method: 'POST',
              body: JSON.stringify(payload),
            });
            showToast({
              title: `Guard registered — ${res.guard.employeeId}`,
              description: [
                'Private invite link issued.',
                res.smsDispatch ? describeSmsOutcome([res.smsDispatch]) : '',
              ]
                .filter(Boolean)
                .join(' '),
              tone: 'success',
            });
            await loadData();
          }}
          onUpdateGuard={async (guardId, payload) => {
            const res = await apiRequest<{ guard: GuardRecord }>(`/api/company/guards/${guardId}`, {
              method: 'PATCH',
              body: JSON.stringify(payload),
            });
            showToast({
              title: `Guard updated — ${res.guard.name}`,
              description: `${res.guard.locationName} · ${res.guard.postName} (${res.guard.status})`,
              tone: 'success',
            });
            await loadData();
          }}
          onDeleteGuard={async (guard) => {
            await apiRequest<{ ok: boolean }>(`/api/company/guards/${guard.id}`, {
              method: 'DELETE',
            });
            showToast({
              title: `Guard deleted — ${guard.name}`,
              description: `${guard.employeeId} has been removed and active sessions signed out.`,
              tone: 'info',
            });
            await loadData();
          }}
          onCreateLocation={async (payload) => {
            await apiRequest('/api/company/locations', {
              method: 'POST',
              body: JSON.stringify(payload),
            });
            showToast({ title: 'Location added', tone: 'success' });
            await loadData();
          }}
          onCreateSchedule={async (payload) => {
            await apiRequest('/api/company/schedules', {
              method: 'POST',
              body: JSON.stringify(payload),
            });
            showToast({ title: 'Duty schedule created', tone: 'success' });
            await loadData();
          }}
          onUpdateIncidentStatus={async (id, status) => {
            await apiRequest(`/api/company/incidents/${id}/status`, {
              method: 'POST',
              body: JSON.stringify({ status }),
            });
            showToast({ title: `Incident marked ${status}`, tone: 'success' });
            await loadData();
          }}
          onVerifyReport={async (id) => {
            await apiRequest(`/api/company/reports/${id}/verify`, { method: 'POST' });
            showToast({ title: 'Report verified by owner', tone: 'success' });
            await loadData();
          }}
          onCreateAnnouncement={async (payload) => {
            await apiRequest('/api/announcements', {
              method: 'POST',
              body: JSON.stringify(payload),
            });
            showToast({ title: 'Announcement published', tone: 'success' });
            await loadData();
          }}
          onMarkNotificationRead={(id) => void handleMarkNotificationRead(id)}
          onExportCsv={handleExportCsv}
        />
      )}
    </DashboardShell>
  );
}
