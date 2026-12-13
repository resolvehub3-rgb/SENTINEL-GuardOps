import React, { useMemo, useState } from 'react';
import {
  Building2,
  CalendarClock,
  CheckCircle2,
  Copy,
  CreditCard,
  Download,
  FileCheck2,
  FileText,
  KeyRound,
  MapPin,
  Megaphone,
  MessageSquare,
  Pencil,
  Phone,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { StatusBadge } from '../../components/common/StatusBadge';
import { UserAvatar } from '../../components/common/UserAvatar';
import { Modal } from '../../components/common/Modal';
import { EmptyState } from '../../components/common/EmptyState';
import { useToast } from '../../context/ToastContext';
import {
  ClientRegistrationModal,
  StationTeamAssignModal,
} from './CompanyClientModals';
import type {
  AssignStationPayload,
  CreateClientPayload,
} from './CompanyClientModals';
import { isValidSmsPhoneNumber, summarizeClientStationCoverage } from '../../utils/operations';
import type {
  AnnouncementRecord,
  AttendanceRecord,
  BillingInvoiceRecord,
  ClientRecord,
  CompanyAccountRecord,
  DutyScheduleRecord,
  GuardRecord,
  IncidentRecord,
  LocationRecord,
  NotificationRecord,
  OccurrenceRecord,
  ShiftReportRecord,
  SmsTransactionRecord,
  SupervisorRecord,
} from '../../types/guardops';

interface CompanySubpagesProps {
  activeRoute: string;
  companyName: string;
  companyProfile: CompanyAccountRecord | null;
  guards: GuardRecord[];
  locations: LocationRecord[];
  supervisors: SupervisorRecord[];
  clients: ClientRecord[];
  schedules: DutyScheduleRecord[];
  attendance: AttendanceRecord[];
  occurrences: OccurrenceRecord[];
  incidents: IncidentRecord[];
  shiftReports: ShiftReportRecord[];
  announcements: AnnouncementRecord[];
  notifications: NotificationRecord[];
  invoices: BillingInvoiceRecord[];
  smsTransactions: SmsTransactionRecord[];
  smsGatewayConfigured: boolean;
  onCreateSupervisor: (payload: {
    name: string;
    email: string;
    phone: string;
  }) => Promise<void>;
  onUpdateSupervisor: (
    supervisorId: string,
    payload: {
      name: string;
      email: string;
      phone: string;
      status: SupervisorRecord['status'];
    },
  ) => Promise<void>;
  onDeleteSupervisor: (supervisor: SupervisorRecord) => Promise<void>;
  onCreateClient: (
    payload: CreateClientPayload,
  ) => Promise<{ client: ClientRecord; location: LocationRecord }>;
  onAssignStation: (payload: AssignStationPayload) => Promise<void>;
  onCreateGuard: (payload: {
    name: string;
    email?: string;
    phone: string;
    locationId: string;
    postName: string;
    shiftType: 'Day' | 'Evening' | 'Night';
  }) => Promise<void>;
  onUpdateGuard: (
    guardId: string,
    payload: {
      name: string;
      email?: string;
      phone: string;
      locationId: string;
      postName: string;
      shiftType: 'Day' | 'Evening' | 'Night';
      status: GuardRecord['status'];
    },
  ) => Promise<void>;
  onDeleteGuard: (guard: GuardRecord) => Promise<void>;
  onCreateLocation: (payload: {
    name: string;
    clientId: string;
    address: string;
    zone: string;
    supervisorId: string;
  }) => Promise<void>;
  onCreateSchedule: (payload: {
    locationId: string;
    shiftType: 'Day' | 'Evening' | 'Night';
    date: string;
    startTime: string;
    endTime: string;
    guardId: string;
  }) => Promise<void>;
  onUpdateIncidentStatus: (
    id: string,
    status: 'Open' | 'Investigating' | 'Resolved' | 'Escalated',
  ) => Promise<void>;
  onVerifyReport: (id: string) => Promise<void>;
  onCreateAnnouncement: (payload: {
    title: string;
    body: string;
    audience: 'All Personnel' | 'Supervisors Only' | 'Field Guards';
    priority: 'Standard' | 'Urgent';
  }) => Promise<void>;
  onMarkNotificationRead: (id: string) => void;
  onExportCsv: (filename: string, rows: Array<Record<string, unknown>>) => void;
}

export function CompanySubpages({
  activeRoute,
  companyName,
  companyProfile,
  guards,
  locations,
  supervisors,
  clients,
  schedules,
  attendance,
  occurrences,
  incidents,
  shiftReports,
  announcements,
  notifications,
  invoices,
  smsTransactions,
  smsGatewayConfigured,
  onCreateSupervisor,
  onUpdateSupervisor,
  onDeleteSupervisor,
  onCreateClient,
  onAssignStation,
  onCreateGuard,
  onUpdateGuard,
  onDeleteGuard,
  onCreateLocation,
  onCreateSchedule,
  onUpdateIncidentStatus,
  onVerifyReport,
  onCreateAnnouncement,
  onMarkNotificationRead,
  onExportCsv,
}: CompanySubpagesProps) {
  const { showToast } = useToast();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [clientModalOpen, setClientModalOpen] = useState(false);
  const [assignTarget, setAssignTarget] = useState<{
    clientName: string;
    stations: LocationRecord[];
    initialLocationId?: string;
  } | null>(null);
  const [supervisorModalOpen, setSupervisorModalOpen] = useState(false);
  const [guardModalOpen, setGuardModalOpen] = useState(false);
  const [locationModalOpen, setLocationModalOpen] = useState(false);
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [announceModalOpen, setAnnounceModalOpen] = useState(false);
  const [selectedGuard, setSelectedGuard] = useState<GuardRecord | null>(null);
  const [selectedIncident, setSelectedIncident] = useState<IncidentRecord | null>(null);

  // Guard Edit & Delete Modal State
  const [editingGuard, setEditingGuard] = useState<GuardRecord | null>(null);
  const [editGuardName, setEditGuardName] = useState('');
  const [editGuardEmail, setEditGuardEmail] = useState('');
  const [editGuardPhone, setEditGuardPhone] = useState('');
  const [editGuardLoc, setEditGuardLoc] = useState('');
  const [editGuardPost, setEditGuardPost] = useState('');
  const [editGuardShift, setEditGuardShift] = useState<'Day' | 'Evening' | 'Night'>('Day');
  const [editGuardStatus, setEditGuardStatus] = useState<GuardRecord['status']>('Off Duty');
  const [editGuardError, setEditGuardError] = useState<string | null>(null);
  const [editGuardSubmitting, setEditGuardSubmitting] = useState(false);

  const [deletingGuard, setDeletingGuard] = useState<GuardRecord | null>(null);
  const [deleteGuardSubmitting, setDeleteGuardSubmitting] = useState(false);
  const [settingsGuardSearch, setSettingsGuardSearch] = useState('');

  // Supervisor Edit & Delete Modal State
  const [editingSupervisor, setEditingSupervisor] = useState<SupervisorRecord | null>(null);
  const [editSupName, setEditSupName] = useState('');
  const [editSupEmail, setEditSupEmail] = useState('');
  const [editSupPhone, setEditSupPhone] = useState('');
  const [editSupStatus, setEditSupStatus] = useState<SupervisorRecord['status']>('Active');
  const [editSupError, setEditSupError] = useState<string | null>(null);
  const [editSupSubmitting, setEditSupSubmitting] = useState(false);

  const [deletingSupervisor, setDeletingSupervisor] = useState<SupervisorRecord | null>(null);
  const [deleteSupSubmitting, setDeleteSupSubmitting] = useState(false);
  const [settingsSupervisorSearch, setSettingsSupervisorSearch] = useState('');

  // Form States
  const [newSupName, setNewSupName] = useState('');
  const [newSupEmail, setNewSupEmail] = useState('');
  const [newSupPhone, setNewSupPhone] = useState('');
  const [supFormError, setSupFormError] = useState<string | null>(null);
  const [supSubmitting, setSupSubmitting] = useState(false);

  const [newGuardName, setNewGuardName] = useState('');
  const [newGuardEmail, setNewGuardEmail] = useState('');
  const [newGuardPhone, setNewGuardPhone] = useState('');
  const [newGuardLoc, setNewGuardLoc] = useState(locations[0]?.id ?? '');
  const [newGuardPost, setNewGuardPost] = useState('Main Access Gate');
  const [newGuardShift, setNewGuardShift] = useState<'Day' | 'Evening' | 'Night'>('Day');
  const [guardFormError, setGuardFormError] = useState<string | null>(null);
  const [guardSubmitting, setGuardSubmitting] = useState(false);

  const [newLocName, setNewLocName] = useState('');
  const [newLocAddress, setNewLocAddress] = useState('');
  const [newLocZone, setNewLocZone] = useState('Metro Zone');
  const [newLocClient, setNewLocClient] = useState(clients[0]?.id ?? '');
  const [newLocSup, setNewLocSup] = useState(supervisors[0]?.id ?? '');

  const [schLoc, setSchLoc] = useState(locations[0]?.id ?? '');
  const [schShift, setSchShift] = useState<'Day' | 'Evening' | 'Night'>('Day');
  const [schDate, setSchDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [schGuard, setSchGuard] = useState(guards[0]?.id ?? '');

  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annAudience, setAnnAudience] = useState<
    'All Personnel' | 'Supervisors Only' | 'Field Guards'
  >('All Personnel');
  const [annPriority, setAnnPriority] = useState<'Standard' | 'Urgent'>('Standard');

  const [companyEmailAlerts, setCompanyEmailAlerts] = useState(true);
  const [staleGpsMinutes, setStaleGpsMinutes] = useState('10');
  const [settingsSaved, setSettingsSaved] = useState(false);

  const openEditGuardModal = (guard: GuardRecord) => {
    setEditGuardError(null);
    setEditingGuard(guard);
    setEditGuardName(guard.name);
    setEditGuardEmail(guard.email ?? '');
    setEditGuardPhone(guard.phone ?? '');
    setEditGuardLoc(guard.locationId);
    setEditGuardPost(guard.postName);
    setEditGuardShift(guard.shiftType);
    setEditGuardStatus(guard.status);
  };

  const openEditSupervisorModal = (sup: SupervisorRecord) => {
    setEditSupError(null);
    setEditingSupervisor(sup);
    setEditSupName(sup.name);
    setEditSupEmail(sup.email ?? '');
    setEditSupPhone(sup.phone ?? '');
    setEditSupStatus(sup.status);
  };

  const copyActivationLink = async (name: string, activationPath?: string) => {
    if (!activationPath) return;
    const fullUrl = `${window.location.origin}${activationPath}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      showToast({
        title: `Invite link copied for ${name}`,
        description: 'Share this private invite link so they can create their own password.',
        tone: 'success',
      });
    } catch {
      showToast({
        title: `Invite link: ${activationPath}`,
        description: fullUrl,
        tone: 'info',
      });
    }
  };

  const cardCls =
    'rounded-xl border border-slate-200 dark:border-[#1E2E4A] bg-white dark:bg-[#121E36] p-5';
  const inputCls =
    'px-3.5 py-2 rounded-lg border border-slate-200 dark:border-[#24395D] bg-slate-50 dark:bg-[#0D182D] text-xs font-medium text-slate-900 dark:text-white focus:outline-none focus:border-[#10A878]';

  const filteredGuards = useMemo(() => {
    return guards.filter((g) => {
      if (statusFilter !== 'all' && g.status !== statusFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          g.name.toLowerCase().includes(q) ||
          g.employeeId.toLowerCase().includes(q) ||
          g.locationName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [guards, search, statusFilter]);

  const guardManageModals = (
    <>
      <Modal
        open={editingGuard !== null}
        onClose={() => {
          setEditGuardError(null);
          setEditingGuard(null);
        }}
        title={editingGuard ? `Edit Guard — ${editingGuard.name}` : 'Edit Guard'}
        subtitle={editingGuard?.employeeId}
      >
        {editingGuard && (
          <form
            className="space-y-3.5"
            onSubmit={async (e) => {
              e.preventDefault();
              setEditGuardError(null);
              if (!isValidSmsPhoneNumber(editGuardPhone)) {
                setEditGuardError(
                  'Please enter a valid phone number (e.g., 024 555 0190 or +233 24 555 0190).',
                );
                return;
              }
              setEditGuardSubmitting(true);
              try {
                await onUpdateGuard(editingGuard.id, {
                  name: editGuardName.trim(),
                  email: editGuardEmail.trim() || undefined,
                  phone: editGuardPhone,
                  locationId: editGuardLoc,
                  postName: editGuardPost.trim(),
                  shiftType: editGuardShift,
                  status: editGuardStatus,
                });
                setSelectedGuard(null);
                setEditingGuard(null);
              } catch (err) {
                setEditGuardError(err instanceof Error ? err.message : 'Unable to update guard.');
              } finally {
                setEditGuardSubmitting(false);
              }
            }}
          >
            {editGuardError && (
              <div
                role="alert"
                className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-600 dark:text-red-300"
              >
                {editGuardError}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold mb-1">Full Name *</label>
              <input
                required
                value={editGuardName}
                onChange={(e) => setEditGuardName(e.target.value)}
                className={`${inputCls} w-full`}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Contact Phone (SMS) *</label>
                <input
                  type="tel"
                  required
                  value={editGuardPhone}
                  onChange={(e) => setEditGuardPhone(e.target.value)}
                  className={`${inputCls} w-full`}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Work Email</label>
                <input
                  type="email"
                  value={editGuardEmail}
                  onChange={(e) => setEditGuardEmail(e.target.value)}
                  placeholder="guard@company.com"
                  className={`${inputCls} w-full`}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Assigned Location</label>
                <select
                  value={editGuardLoc}
                  onChange={(e) => setEditGuardLoc(e.target.value)}
                  className={`${inputCls} w-full`}
                >
                  {locations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Duty Status</label>
                <select
                  value={editGuardStatus}
                  onChange={(e) => setEditGuardStatus(e.target.value as GuardRecord['status'])}
                  className={`${inputCls} w-full`}
                >
                  <option value="Pending">Pending Setup</option>
                  <option value="Off Duty">Off Duty</option>
                  <option value="On Duty">On Duty</option>
                  <option value="On Break">On Break</option>
                  <option value="Late">Late</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Post Assignment *</label>
                <input
                  required
                  value={editGuardPost}
                  onChange={(e) => setEditGuardPost(e.target.value)}
                  className={`${inputCls} w-full`}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Shift</label>
                <select
                  value={editGuardShift}
                  onChange={(e) =>
                    setEditGuardShift(e.target.value as 'Day' | 'Evening' | 'Night')
                  }
                  className={`${inputCls} w-full`}
                >
                  <option value="Day">Day Shift</option>
                  <option value="Evening">Evening Shift</option>
                  <option value="Night">Night Shift</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setEditGuardError(null);
                  setEditingGuard(null);
                }}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-[#24395D] text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={editGuardSubmitting}
                className="px-4 py-2 rounded-lg bg-[#10A878] hover:bg-[#0D9468] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
              >
                {editGuardSubmitting ? 'Saving Changes...' : 'Save Guard Changes'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={deletingGuard !== null}
        onClose={() => setDeletingGuard(null)}
        title="Delete Security Guard"
        subtitle={deletingGuard ? `${deletingGuard.name} · ${deletingGuard.employeeId}` : undefined}
      >
        {deletingGuard && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3.5 text-red-700 dark:text-red-200 space-y-1">
              <p className="font-bold">Permanent Removal Confirmation</p>
              <p>
                Deleting <strong>{deletingGuard.name}</strong> ({deletingGuard.employeeId}) removes
                their guard profile, portal credentials, and schedule slots, and immediately signs
                them out in real time if currently active.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeletingGuard(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-[#24395D] font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteGuardSubmitting}
                onClick={async () => {
                  setDeleteGuardSubmitting(true);
                  try {
                    await onDeleteGuard(deletingGuard);
                    if (selectedGuard?.id === deletingGuard.id) {
                      setSelectedGuard(null);
                    }
                    setDeletingGuard(null);
                  } finally {
                    setDeleteGuardSubmitting(false);
                  }
                }}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-semibold cursor-pointer"
              >
                {deleteGuardSubmitting ? 'Deleting...' : 'Delete Guard'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );

  const supervisorManageModals = (
    <>
      <Modal
        open={editingSupervisor !== null}
        onClose={() => {
          setEditSupError(null);
          setEditingSupervisor(null);
        }}
        title={editingSupervisor ? `Edit Supervisor — ${editingSupervisor.name}` : 'Edit Supervisor'}
        subtitle={editingSupervisor?.employeeId}
      >
        {editingSupervisor && (
          <form
            className="space-y-3.5"
            onSubmit={async (e) => {
              e.preventDefault();
              setEditSupError(null);
              if (!isValidSmsPhoneNumber(editSupPhone)) {
                setEditSupError(
                  'Please enter a valid phone number (e.g., 024 555 0190 or +233 24 555 0190).',
                );
                return;
              }
              setEditSupSubmitting(true);
              try {
                await onUpdateSupervisor(editingSupervisor.id, {
                  name: editSupName.trim(),
                  email: editSupEmail.trim(),
                  phone: editSupPhone,
                  status: editSupStatus,
                });
                setEditingSupervisor(null);
              } catch (err) {
                setEditSupError(err instanceof Error ? err.message : 'Unable to update supervisor.');
              } finally {
                setEditSupSubmitting(false);
              }
            }}
          >
            {editSupError && (
              <div
                role="alert"
                className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-600 dark:text-red-300"
              >
                {editSupError}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold mb-1">Full Name *</label>
              <input
                required
                value={editSupName}
                onChange={(e) => setEditSupName(e.target.value)}
                className={`${inputCls} w-full`}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Work Email *</label>
                <input
                  type="email"
                  required
                  value={editSupEmail}
                  onChange={(e) => setEditSupEmail(e.target.value)}
                  placeholder="supervisor@company.com"
                  className={`${inputCls} w-full`}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Phone Number (SMS) *</label>
                <input
                  type="tel"
                  required
                  value={editSupPhone}
                  onChange={(e) => setEditSupPhone(e.target.value)}
                  className={`${inputCls} w-full`}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Status</label>
              <select
                value={editSupStatus}
                onChange={(e) => setEditSupStatus(e.target.value as SupervisorRecord['status'])}
                className={`${inputCls} w-full`}
              >
                <option value="Active">Active</option>
                <option value="On Leave">On Leave</option>
              </select>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setEditSupError(null);
                  setEditingSupervisor(null);
                }}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-[#24395D] text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={editSupSubmitting}
                className="px-4 py-2 rounded-lg bg-[#10A878] hover:bg-[#0D9468] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
              >
                {editSupSubmitting ? 'Saving Changes...' : 'Save Supervisor Changes'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={deletingSupervisor !== null}
        onClose={() => setDeletingSupervisor(null)}
        title="Delete Regional Supervisor"
        subtitle={
          deletingSupervisor
            ? `${deletingSupervisor.name} · ${deletingSupervisor.employeeId}`
            : undefined
        }
      >
        {deletingSupervisor && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3.5 text-red-700 dark:text-red-200 space-y-1">
              <p className="font-bold">Permanent Removal Confirmation</p>
              <p>
                Deleting <strong>{deletingSupervisor.name}</strong> ({deletingSupervisor.employeeId})
                removes their supervisor account and portal credentials, unassigns their supervised
                stations and guards, and immediately signs them out in real time if active.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeletingSupervisor(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-[#24395D] font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteSupSubmitting}
                onClick={async () => {
                  setDeleteSupSubmitting(true);
                  try {
                    await onDeleteSupervisor(deletingSupervisor);
                    setDeletingSupervisor(null);
                  } finally {
                    setDeleteSupSubmitting(false);
                  }
                }}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-semibold cursor-pointer"
              >
                {deleteSupSubmitting ? 'Deleting...' : 'Delete Supervisor'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );

  if (activeRoute === 'clients') {
    const filteredClients = clients.filter((c) => {
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        c.name.toLowerCase().includes(q) ||
        c.industry.toLowerCase().includes(q) ||
        c.contactName.toLowerCase().includes(q)
      );
    });
    const totalContractMonthly = clients.reduce((sum, c) => sum + c.contractValueMonthly, 0);

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Client Accounts
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Company-registered client contracts, station pricing, and assigned supervisors &amp; guards ·{' '}
              <span className="font-semibold text-[#10A878]">
                GH₵{totalContractMonthly.toLocaleString()}/mo total value
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search clients..."
                className={`${inputCls} pl-8 w-44 sm:w-52`}
              />
            </div>
            <button
              type="button"
              disabled={clients.length === 0}
              onClick={() =>
                onExportCsv('company-clients.csv', clients as unknown as Array<Record<string, unknown>>)
              }
              className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-[#24395D] bg-white dark:bg-[#121E36] text-xs font-semibold flex items-center gap-2 hover:border-[#10A878] cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              data-testid="add-client-button"
              onClick={() => setClientModalOpen(true)}
              className="px-3.5 py-2 rounded-lg bg-[#10A878] hover:bg-[#0D9468] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Client</span>
            </button>
          </div>
        </div>

        {filteredClients.length === 0 ? (
          <div className={cardCls}>
            <EmptyState
              title={clients.length === 0 ? 'No client accounts yet' : 'No clients match your search'}
              description={
                clients.length === 0
                  ? 'Register your first client account, station address, and contract pricing to assign supervisors and guards.'
                  : 'Try adjusting your search query.'
              }
              icon={Building2}
            />
          </div>
        ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredClients.map((client) => {
            const coverage = summarizeClientStationCoverage(client, locations, guards);
            const primarySite = coverage.sites[0];
            return (
              <div key={client.id} className={`${cardCls} flex flex-col justify-between gap-4`}>
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-[#10213D] text-[#10A878] flex items-center justify-center shrink-0">
                        <Building2 className="w-5 h-5" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                          {client.name}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {client.industry} · {Math.max(client.activeSites, coverage.sites.length)}{' '}
                          {Math.max(client.activeSites, coverage.sites.length) === 1 ? 'site' : 'sites'}
                        </p>
                      </div>
                    </div>
                    <StatusBadge label={client.status} compact />
                  </div>

                  <div className="mt-4 pt-3.5 border-t border-slate-100 dark:border-[#1D2D4A] grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <span className="text-slate-400 block">Primary Contact</span>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {client.contactName}
                      </span>
                      <span className="block text-[11px] text-slate-400 mt-0.5 truncate">
                        {client.contactPhone}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="text-slate-400 block">
                        {client.billingCycle ?? 'Monthly'} Contract Price
                      </span>
                      <span className="text-sm font-extrabold tabular-nums text-[#10A878]">
                        GH₵{client.contractValueMonthly.toLocaleString()}
                      </span>
                      <span className="block text-[11px] text-slate-400 mt-0.5">
                        {primarySite?.shiftCoverage ?? 'Standard Coverage'}
                      </span>
                    </div>
                  </div>

                  {/* Station & Assigned Supervisor / Guard Summary */}
                  <div className="mt-3.5 rounded-xl border border-slate-200 dark:border-[#1E2E4A] bg-slate-50/70 dark:bg-[#0D182D] p-3 text-xs space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                          Work Station
                        </span>
                        <span className="font-semibold text-slate-800 dark:text-slate-100 block truncate">
                          {primarySite
                            ? `${primarySite.name} — ${primarySite.address}`
                            : 'No station assigned yet'}
                        </span>
                      </div>
                      {coverage.unassignedSitesCount > 0 && (
                        <StatusBadge label="Needs Team" tone="amber" compact />
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-1.5 border-t border-slate-200/70 dark:border-[#1E2E4A]">
                      <div>
                        <span className="text-[10px] uppercase tracking-wider text-slate-400 block">
                          Supervisor
                        </span>
                        <span
                          className={`font-semibold ${
                            coverage.supervisorsAssigned.length > 0
                              ? 'text-slate-800 dark:text-slate-100'
                              : 'text-amber-500'
                          }`}
                        >
                          {coverage.supervisorsAssigned.length > 0
                            ? coverage.supervisorsAssigned.join(', ')
                            : 'Unassigned'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] uppercase tracking-wider text-slate-400 block">
                          Assigned Guard{coverage.assignedGuards.length === 1 ? '' : 's'}
                        </span>
                        <span
                          className={`font-semibold ${
                            coverage.assignedGuards.length > 0
                              ? 'text-slate-800 dark:text-slate-100'
                              : 'text-amber-500'
                          }`}
                        >
                          {coverage.assignedGuards.length > 0
                            ? coverage.assignedGuards
                                .slice(0, 2)
                                .map((g) => g.name)
                                .join(', ') +
                              (coverage.assignedGuards.length > 2
                                ? ` +${coverage.assignedGuards.length - 2}`
                                : '')
                            : 'Unassigned'}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-slate-400 truncate">
                    {client.contactEmail}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setAssignTarget({
                        clientName: client.name,
                        stations: coverage.sites,
                        initialLocationId: primarySite?.id,
                      })
                    }
                    className="px-3 py-1.5 rounded-lg bg-[#10213D] hover:bg-[#162C50] dark:bg-[#172B4D] dark:hover:bg-[#1D355E] text-white text-[11px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <UserCheck className="w-3.5 h-3.5 text-[#10A878]" />
                    <span>Assign Supervisor &amp; Guard</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        )}

        <ClientRegistrationModal
          open={clientModalOpen}
          onClose={() => setClientModalOpen(false)}
          supervisors={supervisors}
          guards={guards}
          onCreateClient={onCreateClient}
          onAssignStation={onAssignStation}
        />

        <StationTeamAssignModal
          open={assignTarget !== null}
          onClose={() => setAssignTarget(null)}
          clientName={assignTarget?.clientName ?? ''}
          stations={assignTarget?.stations ?? []}
          initialLocationId={assignTarget?.initialLocationId}
          supervisors={supervisors}
          guards={guards}
          onAssignStation={onAssignStation}
        />
      </div>
    );
  }

  if (activeRoute === 'locations') {
    const visibleLocs = locations.slice(0, 18).filter((l) =>
      search.trim()
        ? l.name.toLowerCase().includes(search.toLowerCase()) ||
          l.zone.toLowerCase().includes(search.toLowerCase())
        : true,
    );
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Security Locations & Posts
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {locations.length} total contracted security sites across all zones
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search locations..."
                className={`${inputCls} pl-8 w-52`}
              />
            </div>
            <button
              type="button"
              onClick={() => setLocationModalOpen(true)}
              className="px-3.5 py-2 rounded-lg bg-[#10A878] hover:bg-[#0D9468] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Location</span>
            </button>
          </div>
        </div>

        <div className={cardCls}>
          {visibleLocs.length === 0 ? (
            <EmptyState
              title={locations.length === 0 ? 'No security locations yet' : 'No locations match search'}
              description={
                locations.length === 0
                  ? 'Add a contracted client station or direct location to deploy supervisors and guards.'
                  : 'Clear the search filter to see all registered locations.'
              }
              icon={MapPin}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-[#1E2E4A] text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-3 pr-4">Location</th>
                    <th className="py-3 px-3">Client</th>
                    <th className="py-3 px-3">Supervisor</th>
                    <th className="py-3 px-3 text-right">Guards</th>
                    <th className="py-3 px-3 text-right">Attendance</th>
                    <th className="py-3 pl-3 text-right">Status</th>
                    <th className="py-3 pl-3 text-right">Team</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#1A2A46] text-xs">
                  {visibleLocs.map((loc) => (
                    <tr key={loc.id} className="hover:bg-slate-50/70 dark:hover:bg-white/3">
                      <td className="py-3 pr-4">
                        <p className="font-bold text-slate-900 dark:text-white">{loc.name}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {loc.postCode} · {loc.zone}
                        </p>
                      </td>
                      <td className="py-3 px-3 text-slate-600 dark:text-slate-300">
                        {loc.clientName}
                      </td>
                      <td className="py-3 px-3 text-slate-600 dark:text-slate-300">
                        {loc.supervisorName === 'Unassigned' ? (
                          <span className="text-amber-500 font-semibold">Unassigned</span>
                        ) : (
                          loc.supervisorName
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-semibold tabular-nums">
                        {loc.onDutyCount}/{loc.assignedGuardsCount}
                      </td>
                      <td className="py-3 px-3 text-right font-semibold tabular-nums text-[#10A878]">
                        {loc.attendanceRate}%
                      </td>
                      <td className="py-3 pl-3 text-right">
                        <StatusBadge label={loc.status} compact />
                      </td>
                      <td className="py-3 pl-3 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            setAssignTarget({
                              clientName: loc.clientName,
                              stations: [loc],
                              initialLocationId: loc.id,
                            })
                          }
                          className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#24395D] hover:border-[#10A878] text-[11px] font-semibold cursor-pointer"
                        >
                          Assign Team
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <StationTeamAssignModal
          open={assignTarget !== null}
          onClose={() => setAssignTarget(null)}
          clientName={assignTarget?.clientName ?? ''}
          stations={assignTarget?.stations ?? []}
          initialLocationId={assignTarget?.initialLocationId}
          supervisors={supervisors}
          guards={guards}
          onAssignStation={onAssignStation}
        />

        <Modal
          open={locationModalOpen}
          onClose={() => setLocationModalOpen(false)}
          title="Add Security Location"
          subtitle="Create a contracted post and assign a regional supervisor"
        >
          <form
            className="space-y-3.5"
            onSubmit={async (e) => {
              e.preventDefault();
              await onCreateLocation({
                name: newLocName,
                clientId: newLocClient || (clients[0]?.id ?? ''),
                address: newLocAddress,
                zone: newLocZone,
                supervisorId: newLocSup || (supervisors[0]?.id ?? ''),
              });
              setNewLocName('');
              setNewLocAddress('');
              setLocationModalOpen(false);
            }}
          >
            <div>
              <label className="block text-xs font-semibold mb-1">Location Name</label>
              <input
                required
                value={newLocName}
                onChange={(e) => setNewLocName(e.target.value)}
                placeholder="e.g., East Harbor Logistics Hub"
                className={`${inputCls} w-full`}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Street Address</label>
              <input
                required
                value={newLocAddress}
                onChange={(e) => setNewLocAddress(e.target.value)}
                placeholder="45 Maritime Drive"
                className={`${inputCls} w-full`}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Client</label>
                <select
                  value={newLocClient}
                  onChange={(e) => setNewLocClient(e.target.value)}
                  className={`${inputCls} w-full`}
                >
                  <option value="">Direct Site</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Supervisor</label>
                <select
                  value={newLocSup}
                  onChange={(e) => setNewLocSup(e.target.value)}
                  className={`${inputCls} w-full`}
                >
                  <option value="">Unassigned</option>
                  {supervisors.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setLocationModalOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-[#24395D] text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#10A878] text-white text-xs font-semibold"
              >
                Create Location
              </button>
            </div>
          </form>
        </Modal>
      </div>
    );
  }

  if (activeRoute === 'guards') {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Security Guards Roster
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Manage field officers, shift assignments, and live duty status
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search guard or ID..."
                className={`${inputCls} pl-8 w-48`}
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter guards by duty status"
              className={inputCls}
            >
              <option value="all">All Statuses</option>
              <option value="Pending">Pending Setup</option>
              <option value="On Duty">On Duty</option>
              <option value="Off Duty">Off Duty</option>
              <option value="On Break">On Break</option>
              <option value="Late">Late</option>
            </select>
            <button
              type="button"
              onClick={() => setGuardModalOpen(true)}
              className="px-3.5 py-2 rounded-lg bg-[#10A878] hover:bg-[#0D9468] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Deploy Guard</span>
            </button>
          </div>
        </div>

        <div className={cardCls}>
          {filteredGuards.length === 0 ? (
            <EmptyState
              title={guards.length === 0 ? 'No guards deployed yet' : 'No guards match your filter'}
              description={
                guards.length === 0
                  ? 'Register a client station or location first, then deploy your security guards.'
                  : 'Try clearing the search term or status filter.'
              }
              icon={Users}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-[#1E2E4A] text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-3 pr-4">Guard</th>
                    <th className="py-3 px-3">Employee ID</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-3">Assigned Post</th>
                    <th className="py-3 px-3">Shift</th>
                    <th className="py-3 pl-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#1A2A46] text-xs">
                  {filteredGuards.map((guard) => (
                    <tr key={guard.id} className="hover:bg-slate-50/70 dark:hover:bg-white/3">
                      <td className="py-3 pr-4">
                        <div className="flex items-center gap-2.5">
                          <UserAvatar
                            name={guard.name}
                            src={guard.avatar}
                            sizeClass="w-8 h-8"
                            borderClass="border border-slate-200 dark:border-[#24395D]"
                          />
                          <div>
                            <p className="font-bold text-slate-900 dark:text-white">
                              {guard.name}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              Sup: {guard.supervisorName}
                              {guard.email ? ` · ${guard.email}` : ''}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono-tabular text-slate-600 dark:text-slate-300">
                        <p>{guard.employeeId}</p>
                        {guard.phone && (
                          <p className="text-[11px] text-slate-400">{guard.phone}</p>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex flex-col items-start gap-1">
                          <StatusBadge label={guard.status} compact />
                          {guard.passwordSetupRequired && (
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-300">
                                Awaiting Password
                              </span>
                              {guard.activationPath && (
                                <button
                                  type="button"
                                  onClick={() => void copyActivationLink(guard.name, guard.activationPath)}
                                  className="inline-flex items-center gap-1 text-[10px] font-bold text-[#10A878] hover:underline cursor-pointer"
                                >
                                  <Copy className="w-3 h-3" />
                                  <span>Copy Invite Link</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <p className="font-semibold text-slate-800 dark:text-slate-200">
                          {guard.locationName}
                        </p>
                        <p className="text-[11px] text-slate-500">{guard.postName}</p>
                      </td>
                      <td className="py-3 px-3 text-slate-600 dark:text-slate-300">
                        {guard.shiftType} · {guard.shiftWindow}
                      </td>
                      <td className="py-3 pl-3 text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => openEditGuardModal(guard)}
                            aria-label={`Edit ${guard.name}`}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#24395D] text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-[#10A878] hover:text-[#10A878] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingGuard(guard)}
                            aria-label={`Delete ${guard.name}`}
                            className="px-2.5 py-1.5 rounded-lg border border-red-500/25 text-[11px] font-semibold text-red-600 dark:text-red-400 hover:bg-red-500/10 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Delete</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedGuard(guard)}
                            className="text-xs font-semibold text-[#10A878] hover:underline cursor-pointer"
                          >
                            Profile
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <Modal
          open={guardModalOpen}
          onClose={() => {
            setGuardFormError(null);
            setGuardModalOpen(false);
          }}
          title="Deploy New Security Guard"
          subtitle="Register officer, provision mobile login, and trigger SMS dispatch"
        >
          {locations.length === 0 ? (
            <div className="space-y-4 text-xs py-2">
              <p className="text-slate-600 dark:text-slate-300">
                Create a client station or security location before deploying a guard.
              </p>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setGuardModalOpen(false)}
                  className="px-4 py-2 rounded-lg bg-[#10A878] text-white font-semibold"
                >
                  Got it
                </button>
              </div>
            </div>
          ) : (
            <form
              className="space-y-3.5"
              onSubmit={async (e) => {
                e.preventDefault();
                setGuardFormError(null);
                if (!isValidSmsPhoneNumber(newGuardPhone)) {
                  setGuardFormError('Please enter a valid phone number (e.g., 024 555 0190 or +233 24 555 0190) for real-time SMS alerts.');
                  return;
                }
                setGuardSubmitting(true);
                try {
                  await onCreateGuard({
                    name: newGuardName,
                    email: newGuardEmail.trim() || undefined,
                    phone: newGuardPhone,
                    locationId: newGuardLoc || (locations[0]?.id ?? ''),
                    postName: newGuardPost,
                    shiftType: newGuardShift,
                  });
                  setNewGuardName('');
                  setNewGuardEmail('');
                  setNewGuardPhone('');
                  setGuardModalOpen(false);
                } catch (err) {
                  setGuardFormError(err instanceof Error ? err.message : 'Unable to register guard.');
                } finally {
                  setGuardSubmitting(false);
                }
              }}
            >
              {guardFormError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-600 dark:text-red-300"
                >
                  {guardFormError}
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold mb-1">Full Name *</label>
                <input
                  required
                  value={newGuardName}
                  onChange={(e) => setNewGuardName(e.target.value)}
                  placeholder="Enter guard full name"
                  className={`${inputCls} w-full`}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Contact Phone (SMS) *</label>
                  <input
                    type="tel"
                    required
                    value={newGuardPhone}
                    onChange={(e) => setNewGuardPhone(e.target.value)}
                    placeholder="+233 24 000 0000"
                    className={`${inputCls} w-full`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Work Email (Optional)</label>
                  <input
                    type="email"
                    value={newGuardEmail}
                    onChange={(e) => setNewGuardEmail(e.target.value)}
                    placeholder="Auto-generated if blank"
                    className={`${inputCls} w-full`}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Assigned Location</label>
                  <select
                    value={newGuardLoc || locations[0]?.id || ''}
                    onChange={(e) => setNewGuardLoc(e.target.value)}
                    className={`${inputCls} w-full`}
                  >
                    {locations.slice(0, 10).map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Shift</label>
                  <select
                    value={newGuardShift}
                    onChange={(e) =>
                      setNewGuardShift(e.target.value as 'Day' | 'Evening' | 'Night')
                    }
                    className={`${inputCls} w-full`}
                  >
                    <option value="Day">Day Shift</option>
                    <option value="Evening">Evening Shift</option>
                    <option value="Night">Night Shift</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Post Assignment</label>
                <input
                  required
                  value={newGuardPost}
                  onChange={(e) => setNewGuardPost(e.target.value)}
                  className={`${inputCls} w-full`}
                />
              </div>
              <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-3 py-2 flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                <MessageSquare className="w-3.5 h-3.5 text-[#10A878] shrink-0" />
                <span>
                  Real-time SMS with a private invite link will be sent so the guard creates their own password.
                </span>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setGuardFormError(null);
                    setGuardModalOpen(false);
                  }}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-[#24395D] text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={guardSubmitting}
                  className="px-4 py-2 rounded-lg bg-[#10A878] hover:bg-[#0D9468] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                >
                  {guardSubmitting ? 'Deploying & Sending SMS...' : 'Deploy Guard'}
                </button>
              </div>
            </form>
          )}
        </Modal>

        <Modal
          open={selectedGuard !== null}
          onClose={() => setSelectedGuard(null)}
          title={selectedGuard?.name ?? 'Guard Profile'}
          subtitle={selectedGuard?.employeeId}
        >
          {selectedGuard && (
            <div className="space-y-4 text-xs">
              <div className="flex items-center gap-3.5">
                <UserAvatar
                  name={selectedGuard.name}
                  src={selectedGuard.avatar}
                  sizeClass="w-14 h-14"
                  textClass="text-base"
                  borderClass="border-2 border-[#10A878]"
                />
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    {selectedGuard.name}
                  </p>
                  <p className="text-slate-500 dark:text-slate-400">
                    {selectedGuard.locationName} · {selectedGuard.postName}
                  </p>
                  <div className="mt-1.5">
                    <StatusBadge label={selectedGuard.status} compact />
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-[#0D182D] border border-slate-200 dark:border-[#1E2E4A]">
                <div>
                  <span className="text-slate-400 block">Supervisor</span>
                  <span className="font-semibold">{selectedGuard.supervisorName}</span>
                </div>
                <div>
                  <span className="text-slate-400 block">Shift Window</span>
                  <span className="font-semibold">{selectedGuard.shiftWindow}</span>
                </div>
                <div>
                  <span className="text-slate-400 block">Last GPS Ping</span>
                  <span className="font-semibold">{selectedGuard.lastGpsUpdate}</span>
                </div>
                <div>
                  <span className="text-slate-400 block">Attendance Score</span>
                  <span className="font-bold text-[#10A878] tabular-nums">
                    {selectedGuard.attendanceScore}%
                  </span>
                </div>
                {selectedGuard.email && (
                  <div>
                    <span className="text-slate-400 block">Work Email</span>
                    <span className="font-semibold break-all">{selectedGuard.email}</span>
                  </div>
                )}
                {selectedGuard.phone && (
                  <div>
                    <span className="text-slate-400 block">Phone Number</span>
                    <span className="font-semibold">{selectedGuard.phone}</span>
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                {selectedGuard.passwordSetupRequired && selectedGuard.activationPath ? (
                  <button
                    type="button"
                    onClick={() =>
                      void copyActivationLink(selectedGuard.name, selectedGuard.activationPath)
                    }
                    className="px-3 py-2 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 font-semibold inline-flex items-center gap-1.5"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Invite Link</span>
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openEditGuardModal(selectedGuard)}
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-[#24395D] font-semibold inline-flex items-center gap-1.5 hover:border-[#10A878] hover:text-[#10A878]"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Edit Guard</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeletingGuard(selectedGuard)}
                    className="px-3 py-2 rounded-lg border border-red-500/30 text-red-600 dark:text-red-400 font-semibold inline-flex items-center gap-1.5 hover:bg-red-500/10"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </Modal>
        {guardManageModals}
      </div>
    );
  }

  if (activeRoute === 'supervisors') {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Regional Supervisors
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Field leadership overseeing site compliance and shift report verification
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSupervisorModalOpen(true)}
            className="px-3.5 py-2 rounded-lg bg-[#10A878] hover:bg-[#0D9468] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Supervisor</span>
          </button>
        </div>

        {supervisors.length === 0 ? (
          <div className={cardCls}>
            <EmptyState
              title="No supervisors registered yet"
              description="Add a regional supervisor to oversee client stations, review shift reports, and manage field guards."
              icon={UserCheck}
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {supervisors.map((sup) => (
              <div key={sup.id} className={cardCls}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <UserAvatar
                      name={sup.name}
                      src={sup.avatar}
                      sizeClass="w-12 h-12"
                      textClass="text-sm"
                      borderClass="border border-[#10A878]/40"
                    />
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                        {sup.name}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                        {sup.employeeId} · {sup.email}
                      </p>
                      {sup.phone && (
                        <p className="text-[11px] text-slate-400 flex items-center gap-1 mt-0.5">
                          <Phone className="w-3 h-3 text-[#10A878]" />
                          <span>{sup.phone}</span>
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <StatusBadge label={sup.status} compact />
                    {sup.passwordSetupRequired && (
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-300 inline-flex items-center gap-1">
                          <KeyRound className="w-3 h-3" />
                          Pending Password Setup
                        </span>
                        {sup.activationPath && (
                          <button
                            type="button"
                            onClick={() => void copyActivationLink(sup.name, sup.activationPath)}
                            className="inline-flex items-center gap-1 text-[10px] font-bold text-[#10A878] hover:underline cursor-pointer"
                          >
                            <Copy className="w-3 h-3" />
                            <span>Copy Invite Link</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                <div className="mt-4 pt-3 border-t border-slate-100 dark:border-[#1D2D4A] grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <span className="text-slate-400 block">Assigned Guards</span>
                    <span className="font-bold tabular-nums">{sup.assignedGuardsCount}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Avg Response</span>
                    <span className="font-bold tabular-nums">{sup.avgResponseMinutes} min</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Locations</span>
                    <span className="font-bold tabular-nums">{sup.assignedLocations.length}</span>
                  </div>
                </div>
                <div className="mt-3 pt-3 border-t border-slate-100 dark:border-[#1D2D4A] flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => openEditSupervisorModal(sup)}
                    aria-label={`Edit ${sup.name}`}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#24395D] text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-[#10A878] hover:text-[#10A878] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeletingSupervisor(sup)}
                    aria-label={`Delete ${sup.name}`}
                    className="px-2.5 py-1.5 rounded-lg border border-red-500/25 text-[11px] font-semibold text-red-600 dark:text-red-400 hover:bg-red-500/10 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Delete</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <Modal
          open={supervisorModalOpen}
          onClose={() => {
            setSupFormError(null);
            setSupervisorModalOpen(false);
          }}
          title="Register Regional Supervisor"
          subtitle="Create supervisor account, assign credentials, and send real-time SMS"
        >
          <form
            className="space-y-3.5"
            onSubmit={async (e) => {
              e.preventDefault();
              setSupFormError(null);
              if (!isValidSmsPhoneNumber(newSupPhone)) {
                setSupFormError('Please enter a valid phone number (e.g., 024 555 0190 or +233 24 555 0190) for real-time SMS alerts.');
                return;
              }
              setSupSubmitting(true);
              try {
                await onCreateSupervisor({
                  name: newSupName,
                  email: newSupEmail,
                  phone: newSupPhone,
                });
                setNewSupName('');
                setNewSupEmail('');
                setNewSupPhone('');
                setSupervisorModalOpen(false);
              } catch (err) {
                setSupFormError(err instanceof Error ? err.message : 'Unable to register supervisor.');
              } finally {
                setSupSubmitting(false);
              }
            }}
          >
            {supFormError && (
              <div
                role="alert"
                className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-600 dark:text-red-300"
              >
                {supFormError}
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold mb-1">Full Name *</label>
              <input
                required
                value={newSupName}
                onChange={(e) => setNewSupName(e.target.value)}
                placeholder="e.g., Kwame Boateng"
                className={`${inputCls} w-full`}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Work Email *</label>
              <input
                type="email"
                required
                value={newSupEmail}
                onChange={(e) => setNewSupEmail(e.target.value)}
                placeholder="supervisor@company.com"
                className={`${inputCls} w-full`}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Phone Number (SMS) *</label>
              <input
                type="tel"
                required
                value={newSupPhone}
                onChange={(e) => setNewSupPhone(e.target.value)}
                placeholder="+233 24 000 0000"
                className={`${inputCls} w-full`}
              />
            </div>
            <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-3 py-2 flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
              <MessageSquare className="w-3.5 h-3.5 text-[#10A878] shrink-0" />
              <span>
                Real-time SMS with a private invite link will be dispatched so the supervisor creates their own password.
              </span>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setSupFormError(null);
                  setSupervisorModalOpen(false);
                }}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-[#24395D] text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={supSubmitting}
                className="px-4 py-2 rounded-lg bg-[#10A878] hover:bg-[#0D9468] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
              >
                {supSubmitting ? 'Registering & Sending SMS...' : 'Add Supervisor'}
              </button>
            </div>
          </form>
        </Modal>
        {supervisorManageModals}
      </div>
    );
  }

  if (activeRoute === 'assignments' || activeRoute === 'scheduling') {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              {activeRoute === 'assignments' ? 'Post Assignments' : 'Duty Scheduling'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Active Day, Evening, and Night shift coverage across contracted posts
            </p>
          </div>
          <button
            type="button"
            onClick={() => setScheduleModalOpen(true)}
            className="px-3.5 py-2 rounded-lg bg-[#10A878] hover:bg-[#0D9468] text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <CalendarClock className="w-3.5 h-3.5" />
            <span>Schedule Shift</span>
          </button>
        </div>

        <div className={cardCls}>
          {schedules.length === 0 ? (
            <EmptyState
              title="No duty schedules yet"
              description="Schedule a shift or assign a guard to a client station to populate shift coverage."
              icon={CalendarClock}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-[#1E2E4A] text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-3 pr-4">Location</th>
                    <th className="py-3 px-3">Shift</th>
                    <th className="py-3 px-3">Date & Window</th>
                    <th className="py-3 px-3">Assigned Officers</th>
                    <th className="py-3 pl-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#1A2A46] text-xs">
                  {schedules.map((sch) => (
                    <tr key={sch.id} className="hover:bg-slate-50/70 dark:hover:bg-white/3">
                      <td className="py-3 pr-4 font-bold text-slate-900 dark:text-white">
                        {sch.locationName}
                      </td>
                      <td className="py-3 px-3 font-semibold">{sch.shiftType} Shift</td>
                      <td className="py-3 px-3 font-mono-tabular text-slate-600 dark:text-slate-300">
                        {sch.date} · {sch.startTime}–{sch.endTime}
                      </td>
                      <td className="py-3 px-3 text-slate-600 dark:text-slate-300">
                        {sch.assignedGuardNames.join(', ')}
                      </td>
                      <td className="py-3 pl-3 text-right">
                        <StatusBadge label={sch.status} compact />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <Modal
          open={scheduleModalOpen}
          onClose={() => setScheduleModalOpen(false)}
          title="Create Duty Schedule"
          subtitle="Assign a guard to an upcoming shift window"
        >
          {locations.length === 0 ? (
            <div className="space-y-4 text-xs py-2">
              <p className="text-slate-600 dark:text-slate-300">
                Create a client station or location before scheduling shifts.
              </p>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setScheduleModalOpen(false)}
                  className="px-4 py-2 rounded-lg bg-[#10A878] text-white font-semibold"
                >
                  Got it
                </button>
              </div>
            </div>
          ) : (
            <form
              className="space-y-3.5"
              onSubmit={async (e) => {
                e.preventDefault();
                const times =
                  schShift === 'Night'
                    ? { startTime: '22:00', endTime: '06:00' }
                    : schShift === 'Evening'
                      ? { startTime: '14:00', endTime: '22:00' }
                      : { startTime: '06:00', endTime: '14:00' };
                await onCreateSchedule({
                  locationId: schLoc || (locations[0]?.id ?? ''),
                  shiftType: schShift,
                  date: schDate,
                  ...times,
                  guardId: schGuard || (guards[0]?.id ?? ''),
                });
                setScheduleModalOpen(false);
              }}
            >
              <div>
                <label className="block text-xs font-semibold mb-1">Location</label>
                <select
                  value={schLoc || locations[0]?.id || ''}
                  onChange={(e) => setSchLoc(e.target.value)}
                  className={`${inputCls} w-full`}
                >
                  {locations.slice(0, 10).map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Shift Type</label>
                  <select
                    value={schShift}
                    onChange={(e) =>
                      setSchShift(e.target.value as 'Day' | 'Evening' | 'Night')
                    }
                    className={`${inputCls} w-full`}
                  >
                    <option value="Day">Day (06:00–14:00)</option>
                    <option value="Evening">Evening (14:00–22:00)</option>
                    <option value="Night">Night (22:00–06:00)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Shift Date</label>
                  <input
                    type="date"
                    required
                    value={schDate}
                    onChange={(e) => setSchDate(e.target.value)}
                    className={`${inputCls} w-full`}
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Assign Guard</label>
                <select
                  value={schGuard}
                  onChange={(e) => setSchGuard(e.target.value)}
                  className={`${inputCls} w-full`}
                >
                  <option value="">Unassigned (Post placeholder)</option>
                  {guards.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({g.employeeId})
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setScheduleModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-[#24395D] text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#10A878] text-white text-xs font-semibold"
                >
                  Save Schedule
                </button>
              </div>
            </form>
          )}
        </Modal>
      </div>
    );
  }

  if (activeRoute === 'attendance') {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Attendance & Check-In Logs
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Verified shift check-in and check-out punctuality records
            </p>
          </div>
          <button
            type="button"
            disabled={attendance.length === 0}
            onClick={() =>
              onExportCsv('attendance-log.csv', attendance as unknown as Array<Record<string, unknown>>)
            }
            className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-[#24395D] bg-white dark:bg-[#121E36] text-xs font-semibold flex items-center gap-2 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
        <div className={cardCls}>
          {attendance.length === 0 ? (
            <EmptyState
              title="No attendance logs yet"
              description="Shift check-in and check-out logs appear as guards report on duty."
              icon={CalendarClock}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-[#1E2E4A] text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-3 pr-4">Guard</th>
                    <th className="py-3 px-3">Location</th>
                    <th className="py-3 px-3">Date</th>
                    <th className="py-3 px-3">Scheduled</th>
                    <th className="py-3 px-3">Check-In</th>
                    <th className="py-3 pl-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#1A2A46] text-xs">
                  {attendance.map((row) => (
                    <tr key={row.id}>
                      <td className="py-3 pr-4 font-bold text-slate-900 dark:text-white">
                        {row.guardName}{' '}
                        <span className="font-mono-tabular font-normal text-slate-400">
                          ({row.employeeId})
                        </span>
                      </td>
                      <td className="py-3 px-3">{row.locationName}</td>
                      <td className="py-3 px-3 font-mono-tabular">{row.shiftDate}</td>
                      <td className="py-3 px-3 font-mono-tabular">{row.scheduledStart}</td>
                      <td className="py-3 px-3 font-mono-tabular">
                        {row.actualCheckIn ?? '—'}
                      </td>
                      <td className="py-3 pl-3 text-right">
                        <StatusBadge label={row.status} compact />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (activeRoute === 'occurrences') {
    return (
      <div className="space-y-5">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            Digital Occurrence Book
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Real-time patrol observations, visitor checks, and site handovers
          </p>
        </div>
        {occurrences.length === 0 ? (
          <div className={cardCls}>
            <EmptyState
              title="No occurrences logged yet"
              description="Patrol observations recorded by field guards appear here in real time."
              icon={FileText}
            />
          </div>
        ) : (
          <div className="space-y-3">
            {occurrences.map((occ) => (
              <div key={occ.id} className={cardCls}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-[#10A878]">{occ.category}</p>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                      {occ.description}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {occ.guardName} · {occ.locationName} · {occ.createdAt}
                    </p>
                  </div>
                  <StatusBadge label={occ.status} compact />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (activeRoute === 'incidents') {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Incident Reports
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Monitor, escalate, and resolve site security incidents
            </p>
          </div>
        </div>

        {incidents.length === 0 ? (
          <div className={cardCls}>
            <EmptyState
              title="No incident reports yet"
              description="Security incidents escalated by field personnel will appear here."
              icon={ShieldAlert}
            />
          </div>
        ) : (
          <div className="space-y-3">
            {incidents.map((inc) => (
              <div
                key={inc.id}
                className={`${cardCls} flex flex-wrap items-center justify-between gap-4`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge label={inc.severity} compact />
                    <StatusBadge label={inc.status} compact />
                    <span className="text-xs text-slate-400">{inc.reportedAt}</span>
                  </div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white mt-2">
                    {inc.type} — {inc.locationName}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                    {inc.description}
                  </p>
                  <p className="text-[11px] text-slate-400 mt-1">
                    Reported by {inc.guardName}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setSelectedIncident(inc)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#24395D] text-xs font-semibold hover:border-[#10A878]"
                  >
                    Details
                  </button>
                  {inc.status !== 'Resolved' && (
                    <button
                      type="button"
                      onClick={() => void onUpdateIncidentStatus(inc.id, 'Resolved')}
                      className="px-3 py-1.5 rounded-lg bg-[#10A878] text-white text-xs font-semibold"
                    >
                      Mark Resolved
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        <Modal
          open={selectedIncident !== null}
          onClose={() => setSelectedIncident(null)}
          title={selectedIncident ? `${selectedIncident.type} · ${selectedIncident.locationName}` : ''}
          subtitle={selectedIncident?.reportedAt}
        >
          {selectedIncident && (
            <div className="space-y-4 text-xs">
              <div className="flex items-center gap-2">
                <StatusBadge label={selectedIncident.severity} />
                <StatusBadge label={selectedIncident.status} />
              </div>
              <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                {selectedIncident.description}
              </p>
              {selectedIncident.evidenceUrl && (
                <div>
                  <p className="font-semibold text-slate-500 mb-1.5">Attached Evidence</p>
                  <img
                    src={selectedIncident.evidenceUrl}
                    alt="Incident site evidence"
                    referrerPolicy="no-referrer"
                    className="w-full h-44 object-cover rounded-xl border border-slate-200 dark:border-[#1E2E4A]"
                  />
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                {selectedIncident.status !== 'Resolved' && (
                  <button
                    type="button"
                    onClick={async () => {
                      await onUpdateIncidentStatus(selectedIncident.id, 'Resolved');
                      setSelectedIncident(null);
                    }}
                    className="px-4 py-2 rounded-lg bg-[#10A878] text-white text-xs font-semibold"
                  >
                    Resolve Incident
                  </button>
                )}
              </div>
            </div>
          )}
        </Modal>
      </div>
    );
  }

  if (
    activeRoute === 'shift-reports' ||
    activeRoute === 'report-reviews' ||
    activeRoute === 'owner-verification'
  ) {
    const titleMap: Record<string, string> = {
      'shift-reports': 'Shift Reports Archive',
      'report-reviews': 'Supervisor Report Reviews',
      'owner-verification': 'Owner Final Verification',
    };
    return (
      <div className="space-y-5">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            {titleMap[activeRoute]}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Audit supervisor-reviewed shift reports and apply management sign-off
          </p>
        </div>

        {shiftReports.length === 0 ? (
          <div className={cardCls}>
            <EmptyState
              title="No shift reports yet"
              description="Completed guard shift reports submitted for supervisor review and owner verification will appear here."
              icon={FileCheck2}
            />
          </div>
        ) : (
          <div className="space-y-3">
            {shiftReports.map((rep) => (
              <div
                key={rep.id}
                className={`${cardCls} flex flex-wrap items-center justify-between gap-4`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-tabular text-xs font-bold text-slate-400">
                      {rep.id.toUpperCase()}
                    </span>
                    <StatusBadge label={rep.status} compact />
                  </div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white mt-1.5">
                    {rep.locationName} — {rep.shiftType} Shift ({rep.shiftDate})
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Guard: {rep.guardName} · Supervisor: {rep.supervisorName} ·{' '}
                    {rep.occurrencesCount} occurrences · {rep.incidentsCount} incidents
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-2">
                    {rep.finalSummary}
                  </p>
                </div>
                {rep.status !== 'Verified by Owner' && (
                  <button
                    type="button"
                    onClick={() => void onVerifyReport(rep.id)}
                    className="px-4 py-2 rounded-lg bg-[#10A878] hover:bg-[#0D9468] text-white text-xs font-semibold flex items-center gap-1.5 shrink-0"
                  >
                    <FileCheck2 className="w-3.5 h-3.5" />
                    <span>Verify as Owner</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (activeRoute === 'announcements') {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Company Announcements
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Broadcast operational directives to supervisors and field guards
            </p>
          </div>
          <button
            type="button"
            onClick={() => setAnnounceModalOpen(true)}
            className="px-3.5 py-2 rounded-lg bg-[#10A878] text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <Megaphone className="w-3.5 h-3.5" />
            <span>New Announcement</span>
          </button>
        </div>

        {announcements.length === 0 ? (
          <div className={cardCls}>
            <EmptyState
              title="No announcements yet"
              description="Broadcast a company announcement to notify supervisors and field guards."
              icon={Megaphone}
            />
          </div>
        ) : (
          <div className="space-y-3">
            {announcements.map((ann) => (
              <div key={ann.id} className={cardCls}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <StatusBadge
                        label={ann.priority}
                        tone={ann.priority === 'Urgent' ? 'red' : 'blue'}
                        compact
                      />
                      <span className="text-xs text-slate-400">
                        {ann.audience} · {ann.createdAt}
                      </span>
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white mt-2">
                      {ann.title}
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                      {ann.body}
                    </p>
                    <p className="text-[11px] text-slate-400 mt-2">Posted by {ann.author}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        <Modal
          open={announceModalOpen}
          onClose={() => setAnnounceModalOpen(false)}
          title="Broadcast Announcement"
        >
          <form
            className="space-y-3.5"
            onSubmit={async (e) => {
              e.preventDefault();
              await onCreateAnnouncement({
                title: annTitle,
                body: annBody,
                audience: annAudience,
                priority: annPriority,
              });
              setAnnTitle('');
              setAnnBody('');
              setAnnounceModalOpen(false);
            }}
          >
            <div>
              <label className="block text-xs font-semibold mb-1">Headline</label>
              <input
                required
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                className={`${inputCls} w-full`}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Audience</label>
                <select
                  value={annAudience}
                  onChange={(e) =>
                    setAnnAudience(
                      e.target.value as 'All Personnel' | 'Supervisors Only' | 'Field Guards',
                    )
                  }
                  className={`${inputCls} w-full`}
                >
                  <option value="All Personnel">All Personnel</option>
                  <option value="Supervisors Only">Supervisors Only</option>
                  <option value="Field Guards">Field Guards</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Priority</label>
                <select
                  value={annPriority}
                  onChange={(e) =>
                    setAnnPriority(e.target.value as 'Standard' | 'Urgent')
                  }
                  className={`${inputCls} w-full`}
                >
                  <option value="Standard">Standard</option>
                  <option value="Urgent">Urgent</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Directive Message</label>
              <textarea
                required
                rows={3}
                value={annBody}
                onChange={(e) => setAnnBody(e.target.value)}
                className={`${inputCls} w-full`}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAnnounceModalOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-[#24395D] text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#10A878] text-white text-xs font-semibold"
              >
                Publish
              </button>
            </div>
          </form>
        </Modal>
      </div>
    );
  }

  if (activeRoute === 'notifications') {
    return (
      <div className="space-y-4">
        <h2 className="text-lg font-bold text-slate-900 dark:text-white">
          Operational Notifications
        </h2>
        <div className="space-y-2.5">
          {notifications.length === 0 ? (
            <div className={cardCls}>
              <EmptyState
                title="No notifications yet"
                description="Operational alerts and system updates will appear here."
                icon={CheckCircle2}
              />
            </div>
          ) : (
            notifications.map((n) => (
              <div
                key={n.id}
                className={`${cardCls} flex items-center justify-between gap-4`}
              >
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    {n.title}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {n.message} · {n.timeAgo}
                  </p>
                </div>
                {!n.read ? (
                  <button
                    type="button"
                    onClick={() => onMarkNotificationRead(n.id)}
                    className="px-3 py-1.5 rounded-lg bg-[#10A878]/15 text-[#10A878] text-xs font-semibold"
                  >
                    Mark Read
                  </button>
                ) : (
                  <StatusBadge label="Read" tone="slate" compact />
                )}
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  if (activeRoute === 'analytics' || activeRoute === 'reports') {
    const locationChartData = locations.slice(0, 5).map((l) => ({
      name: l.name.split(' ')[0],
      attendance: l.attendanceRate,
      onDuty: l.onDutyCount,
    }));
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              {activeRoute === 'analytics' ? 'Operational Analytics' : 'Compliance Reports'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Site attendance, patrol volume, and exportable incident summaries
            </p>
          </div>
          <button
            type="button"
            disabled={incidents.length === 0}
            onClick={() =>
              onExportCsv('incidents-report.csv', incidents as unknown as Array<Record<string, unknown>>)
            }
            className="px-3.5 py-2 rounded-lg bg-[#10A878] disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download Incidents CSV</span>
          </button>
        </div>

        <div className={cardCls}>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
            Attendance Rate by Top Security Locations (%)
          </h3>
          {locationChartData.length === 0 ? (
            <EmptyState
              title="No location analytics available yet"
              description="Add security locations and deploy guards to view site performance charts."
              icon={MapPin}
            />
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={locationChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E2E4A" opacity={0.35} />
                  <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#94A3B8' }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 12, fill: '#94A3B8' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#10213D',
                      borderColor: '#1E2E4A',
                      borderRadius: 10,
                      color: '#fff',
                      fontSize: 12,
                    }}
                  />
                  <Bar dataKey="attendance" fill="#10A878" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (activeRoute === 'sms-logs') {
    const categoryLabel: Record<SmsTransactionRecord['category'], string> = {
      guard_registration: 'Guard Registration',
      supervisor_registration: 'Supervisor Registration',
      client_registration: 'Client Registration',
      station_assignment: 'Team Assignment',
      sos_alert: 'SOS Panic Alert',
      manual: 'Manual Dispatch',
    };
    const statusLabel: Record<SmsTransactionRecord['status'], string> = {
      sent: 'Sent',
      queued: 'Queued',
      failed: 'Failed',
      not_configured: 'Config Needed',
    };
    const statusTone: Record<SmsTransactionRecord['status'], 'emerald' | 'blue' | 'red' | 'amber'> = {
      sent: 'emerald',
      queued: 'blue',
      failed: 'red',
      not_configured: 'amber',
    };
    const sentCount = smsTransactions.filter((s) => s.status === 'sent' || s.status === 'queued').length;
    const failedCount = smsTransactions.filter((s) => s.status === 'failed').length;

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Real-Time SMS Dispatch Logs
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Live automated SMS alerts triggered when registering guards, supervisors, clients, and team assignments
            </p>
          </div>
          <StatusBadge
            label={smsGatewayConfigured ? 'SasuSync Gateway Connected' : 'Awaiting SasuSync API Keys'}
            tone={smsGatewayConfigured ? 'emerald' : 'amber'}
          />
        </div>

        {!smsGatewayConfigured && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-3">
            <MessageSquare className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
            <div>
              <p className="font-bold">Live Carrier Delivery Requires SasuSync Server Secrets</p>
              <p className="mt-0.5 opacity-90">
                Add <code className="font-mono-tabular font-semibold">SASUSYNC_API_KEY</code> and{' '}
                <code className="font-mono-tabular font-semibold">SASUSYNC_SENDER_ID</code> (plus optional{' '}
                <code className="font-mono-tabular font-semibold">SASUSYNC_MODE=live</code>) in your server environment
                secrets so queued onboarding and client SMS messages deliver over Ghana mobile networks.
              </p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className={cardCls}>
            <span className="text-xs text-slate-400">Total Dispatches Logged</span>
            <p className="text-2xl font-bold tabular-nums mt-1">{smsTransactions.length}</p>
          </div>
          <div className={cardCls}>
            <span className="text-xs text-slate-400">Accepted / Sent</span>
            <p className="text-2xl font-bold tabular-nums text-[#10A878] mt-1">{sentCount}</p>
          </div>
          <div className={cardCls}>
            <span className="text-xs text-slate-400">Failed Dispatches</span>
            <p className="text-2xl font-bold tabular-nums text-red-500 mt-1">{failedCount}</p>
          </div>
        </div>

        <div className={cardCls}>
          {smsTransactions.length === 0 ? (
            <EmptyState
              title="No SMS dispatches yet"
              description="Register a supervisor, deploy a guard, or add a client account to trigger real-time SMS notifications."
              icon={MessageSquare}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-[#1E2E4A] text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-3 pr-4">Recipient</th>
                    <th className="py-3 px-3">Phone</th>
                    <th className="py-3 px-3">Trigger Event</th>
                    <th className="py-3 px-3">Message Preview</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 pl-3 text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#1A2A46] text-xs">
                  {smsTransactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50/70 dark:hover:bg-white/3">
                      <td className="py-3 pr-4">
                        <p className="font-bold text-slate-900 dark:text-white">{tx.recipientName}</p>
                        <p className="text-[11px] uppercase tracking-wider text-slate-400">
                          {tx.recipientRole}
                        </p>
                      </td>
                      <td className="py-3 px-3 font-mono-tabular text-slate-600 dark:text-slate-300">
                        {tx.recipientPhone}
                      </td>
                      <td className="py-3 px-3 font-semibold text-slate-700 dark:text-slate-200">
                        {categoryLabel[tx.category]}
                      </td>
                      <td className="py-3 px-3 max-w-xs">
                        <p className="text-slate-600 dark:text-slate-300 line-clamp-2">
                          {tx.messagePreview}
                        </p>
                        {tx.errorReason && (
                          <p className="text-[11px] text-amber-600 dark:text-amber-300 mt-0.5">
                            {tx.errorReason}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <StatusBadge
                          label={statusLabel[tx.status]}
                          tone={statusTone[tx.status]}
                          compact
                        />
                      </td>
                      <td className="py-3 pl-3 text-right font-mono-tabular text-[11px] text-slate-400 whitespace-nowrap">
                        {new Date(tx.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (activeRoute === 'billing') {
    const planName = companyProfile?.planName ? `${companyProfile.planName} Plan` : 'No Active Plan';
    const monthlyFee = companyProfile?.monthlyFee ?? 0;
    const smsUsed = companyProfile?.smsCreditsUsed ?? 0;
    const smsLimit = companyProfile?.smsCreditsLimit ?? 0;
    const activeGuardsCount = companyProfile?.guardsCount ?? guards.length;

    return (
      <div className="space-y-5">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            Subscription & Billing
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {companyName} · {planName} (GH₵{monthlyFee.toLocaleString()} / month)
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className={cardCls}>
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <CreditCard className="w-4 h-4 text-[#10A878]" />
              <span>Current Plan</span>
            </div>
            <p className="text-xl font-bold mt-2">{planName}</p>
            <p className="text-xs text-[#10A878] mt-1 font-semibold">
              {companyProfile?.subscriptionStatus ?? 'Unprovisioned'}
            </p>
          </div>
          <div className={cardCls}>
            <span className="text-xs text-slate-400">Registered Guards</span>
            <p className="text-xl font-bold tabular-nums mt-2">{activeGuardsCount}</p>
            <p className="text-xs text-slate-500 mt-1">
              Across {companyProfile?.locationsCount ?? locations.length} locations
            </p>
          </div>
          <div className={cardCls}>
            <span className="text-xs text-slate-400">SMS Alert Credits</span>
            <p className="text-xl font-bold tabular-nums mt-2">
              {smsUsed.toLocaleString()} / {smsLimit.toLocaleString()}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {Math.max(0, smsLimit - smsUsed).toLocaleString()} credits remaining
            </p>
          </div>
        </div>

        <div className={cardCls}>
          <h3 className="text-sm font-bold mb-3">Billing History</h3>
          {invoices.length === 0 ? (
            <EmptyState
              title="No invoices issued yet"
              description="Platform billing invoices for this company workspace will appear here."
              icon={CreditCard}
            />
          ) : (
            <div className="space-y-2.5">
              {invoices.map((inv) => (
                <div
                  key={inv.id}
                  className="flex items-center justify-between py-2.5 border-b last:border-b-0 border-slate-100 dark:border-[#1D2D4A] text-xs"
                >
                  <div>
                    <p className="font-bold font-mono-tabular">{inv.id}</p>
                    <p className="text-slate-500">{inv.period} · {inv.planName}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-bold tabular-nums">GH₵{inv.amount.toLocaleString()}</span>
                    <StatusBadge label={inv.status} compact />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // Settings View
  const filteredSettingsGuards = guards.filter((g) => {
    if (!settingsGuardSearch.trim()) return true;
    const q = settingsGuardSearch.toLowerCase();
    return (
      g.name.toLowerCase().includes(q) ||
      g.employeeId.toLowerCase().includes(q) ||
      g.locationName.toLowerCase().includes(q) ||
      (g.email ?? '').toLowerCase().includes(q)
    );
  });

  const filteredSettingsSupervisors = supervisors.filter((s) => {
    if (!settingsSupervisorSearch.trim()) return true;
    const q = settingsSupervisorSearch.toLowerCase();
    return (
      s.name.toLowerCase().includes(q) ||
      s.employeeId.toLowerCase().includes(q) ||
      (s.email ?? '').toLowerCase().includes(q) ||
      (s.phone ?? '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h2 className="text-lg font-bold text-slate-900 dark:text-white">
          Company Settings
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Configure {companyName} operational policies, alert thresholds, and workforce management
        </p>
      </div>

      <div className={cardCls}>
        <form
          className="space-y-4 text-xs"
          onSubmit={(e) => {
            e.preventDefault();
            setSettingsSaved(true);
            window.setTimeout(() => setSettingsSaved(false), 3000);
          }}
        >
          <div>
            <label className="block font-semibold mb-1">Registered Company Name</label>
            <input
              defaultValue={companyName}
              className={`${inputCls} w-full max-w-md`}
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">
              GPS Stale Threshold (Minutes)
            </label>
            <input
              type="number"
              min={5}
              max={60}
              value={staleGpsMinutes}
              onChange={(e) => setStaleGpsMinutes(e.target.value)}
              className={`${inputCls} w-40`}
            />
          </div>
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={companyEmailAlerts}
              onChange={(e) => setCompanyEmailAlerts(e.target.checked)}
              className="rounded accent-[#10A878]"
            />
            <span className="font-medium">
              Notify management immediately on Critical incident submissions
            </span>
          </label>
          <div className="flex items-center gap-3 pt-2">
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-[#10A878] text-white font-semibold"
            >
              Save Settings
            </button>
            {settingsSaved && (
              <span className="text-[#10A878] font-semibold flex items-center gap-1">
                <CheckCircle2 className="w-4 h-4" /> Saved
              </span>
            )}
          </div>
        </form>
      </div>

      {/* Guard Roster Settings: Edit & Delete Guards */}
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Guard Management Settings ({guards.length})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Edit guard details, reassign stations, copy invite links, or delete guards in real time
            </p>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={settingsGuardSearch}
              onChange={(e) => setSettingsGuardSearch(e.target.value)}
              placeholder="Filter guards..."
              className={`${inputCls} pl-8 w-52`}
            />
          </div>
        </div>

        {filteredSettingsGuards.length === 0 ? (
          <EmptyState
            title={guards.length === 0 ? 'No guards registered yet' : 'No matching guards'}
            description={
              guards.length === 0
                ? 'Deploy a guard from the Security Guards page to edit or manage them here.'
                : 'Try adjusting your guard filter.'
            }
            icon={Users}
          />
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-[#1D2D4A]">
            {filteredSettingsGuards.map((guard) => (
              <div
                key={guard.id}
                className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <UserAvatar
                    name={guard.name}
                    src={guard.avatar}
                    sizeClass="w-9 h-9"
                    borderClass="border border-slate-200 dark:border-[#24395D]"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-slate-900 dark:text-white">
                        {guard.name}
                      </span>
                      <span className="font-mono-tabular text-[11px] text-slate-500">
                        {guard.employeeId}
                      </span>
                      <StatusBadge label={guard.status} compact />
                      {guard.passwordSetupRequired && (
                        <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-300">
                          Awaiting Self-Password
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {guard.locationName} · {guard.postName} ({guard.shiftType})
                      {guard.phone ? ` · ${guard.phone}` : ''}
                      {guard.email ? ` · ${guard.email}` : ''}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {guard.passwordSetupRequired && guard.activationPath && (
                    <button
                      type="button"
                      onClick={() => void copyActivationLink(guard.name, guard.activationPath)}
                      className="px-2.5 py-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copy Invite Link</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openEditGuardModal(guard)}
                    aria-label={`Settings Edit ${guard.name}`}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#24395D] font-semibold text-slate-700 dark:text-slate-200 hover:border-[#10A878] hover:text-[#10A878] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Edit Guard</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeletingGuard(guard)}
                    aria-label={`Settings Delete ${guard.name}`}
                    className="px-3 py-1.5 rounded-lg border border-red-500/30 text-red-600 dark:text-red-400 font-semibold hover:bg-red-500/10 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Guard</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Supervisor Roster Settings: Edit & Delete Supervisors */}
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Supervisor Management Settings ({supervisors.length})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Edit supervisor details, copy private invite links, or delete supervisors in real time
            </p>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={settingsSupervisorSearch}
              onChange={(e) => setSettingsSupervisorSearch(e.target.value)}
              placeholder="Filter supervisors..."
              className={`${inputCls} pl-8 w-52`}
            />
          </div>
        </div>

        {filteredSettingsSupervisors.length === 0 ? (
          <EmptyState
            title={
              supervisors.length === 0
                ? 'No supervisors registered yet'
                : 'No matching supervisors'
            }
            description={
              supervisors.length === 0
                ? 'Add a regional supervisor from the Supervisors page to edit or manage them here.'
                : 'Try adjusting your supervisor filter.'
            }
            icon={UserCheck}
          />
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-[#1D2D4A]">
            {filteredSettingsSupervisors.map((sup) => (
              <div
                key={sup.id}
                className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <UserAvatar
                    name={sup.name}
                    src={sup.avatar}
                    sizeClass="w-9 h-9"
                    borderClass="border border-[#10A878]/40"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-slate-900 dark:text-white">
                        {sup.name}
                      </span>
                      <span className="font-mono-tabular text-[11px] text-slate-500">
                        {sup.employeeId}
                      </span>
                      <StatusBadge label={sup.status} compact />
                      {sup.passwordSetupRequired && (
                        <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-300">
                          Awaiting Self-Password
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {sup.email}
                      {sup.phone ? ` · ${sup.phone}` : ''}
                      {` · ${sup.assignedLocations.length} site${sup.assignedLocations.length === 1 ? '' : 's'} · ${sup.assignedGuardsCount} guard${sup.assignedGuardsCount === 1 ? '' : 's'}`}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {sup.passwordSetupRequired && sup.activationPath && (
                    <button
                      type="button"
                      onClick={() => void copyActivationLink(sup.name, sup.activationPath)}
                      className="px-2.5 py-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copy Invite Link</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openEditSupervisorModal(sup)}
                    aria-label={`Settings Edit ${sup.name}`}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#24395D] font-semibold text-slate-700 dark:text-slate-200 hover:border-[#10A878] hover:text-[#10A878] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Edit Supervisor</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeletingSupervisor(sup)}
                    aria-label={`Settings Delete ${sup.name}`}
                    className="px-3 py-1.5 rounded-lg border border-red-500/30 text-red-600 dark:text-red-400 font-semibold hover:bg-red-500/10 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Supervisor</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {guardManageModals}
      {supervisorManageModals}
    </div>
  );
}
