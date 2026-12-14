import type {
  BillingInvoiceRecord,
  ClientRecord,
  CompanyAccessEvaluation,
  CompanyAccountRecord,
  GuardRecord,
  IncidentRecord,
  LocationRecord,
  MaintenanceConfig,
  MoolrePaymentChannel,
  ShiftReportRecord,
  SosAlertRecord,
  SystemServiceHealthRecord,
  UserRole,
} from '../types/guardops.ts';

export interface CompanyKpiSummary {
  guardsOnDuty: number;
  totalGuards: number;
  activeLocations: number;
  openIncidents: number;
  attendanceRate: number;
}

export interface SupervisorKpiSummary {
  assignedGuards: number;
  guardsOnDuty: number;
  incidentsNeedingAttention: number;
  reportsAwaitingReview: number;
  avgResponseMinutes: number;
}

export interface AdminKpiSummary {
  registeredCompanies: number;
  totalGuards: number;
  activeSubscriptions: number;
  trialSubscriptions: number;
  expiredSubscriptions: number;
  pendingOnboarding: number;
  monthlyRevenue: number;
  platformAvailability: number;
}

/**
 * Computes company command-centre KPI metrics directly from database records.
 * Baseline fleet counts reflect operational locations/roster capacity plus live active check-ins.
 */
export function computeCompanyMetrics(
  guards: GuardRecord[],
  locations: LocationRecord[],
  incidents: IncidentRecord[],
  fleetBaseOnDutyOffset = 0,
): CompanyKpiSummary {
  const trackedOnDuty = guards.filter((g) => g.status === 'On Duty').length;
  const guardsOnDuty = trackedOnDuty + fleetBaseOnDutyOffset;
  const activeLocations = locations.filter((l) => l.status !== 'Maintenance').length;
  const openIncidents = incidents.filter((i) => i.status !== 'Resolved').length;

  const avgAttendance =
    locations.length > 0
      ? Math.round(
          locations.reduce((sum, loc) => sum + loc.attendanceRate, 0) / locations.length,
        )
      : 0;

  return {
    guardsOnDuty,
    totalGuards: guards.length + fleetBaseOnDutyOffset,
    activeLocations,
    openIncidents,
    attendanceRate: avgAttendance,
  };
}

export function computeSupervisorMetrics(
  guards: GuardRecord[],
  incidents: IncidentRecord[],
  reports: ShiftReportRecord[],
  supervisorId: string,
  fleetOffset = 0,
): SupervisorKpiSummary {
  const myGuards = guards.filter((g) => g.supervisorId === supervisorId);
  const myOnDuty = myGuards.filter((g) => g.status === 'On Duty').length;
  const supervisorIncidents = incidents.filter((i) => i.supervisorId === supervisorId);
  const openSupervisorIncidents = supervisorIncidents.filter((i) => i.status !== 'Resolved').length;
  const awaitingReview = reports.filter(
    (r) => r.supervisorId === supervisorId && r.status === 'Awaiting Review',
  ).length;
  const avgResponseMinutes =
    supervisorIncidents.length > 0
      ? Number((supervisorIncidents.filter((i) => i.status === 'Resolved').length > 0 ? 2.5 : 0).toFixed(1))
      : 0;

  return {
    assignedGuards: myGuards.length + fleetOffset,
    guardsOnDuty: myOnDuty + fleetOffset,
    incidentsNeedingAttention: openSupervisorIncidents,
    reportsAwaitingReview: awaitingReview,
    avgResponseMinutes,
  };
}

export function computeAdminMetrics(
  companies: CompanyAccountRecord[],
  services: SystemServiceHealthRecord[],
): AdminKpiSummary {
  const registeredCompanies = companies.length;
  const totalGuards = companies.reduce((sum, c) => sum + c.guardsCount, 0);
  const activeSubscriptions = companies.filter((c) => c.subscriptionStatus === 'Active').length;
  const trialSubscriptions = companies.filter((c) => c.subscriptionStatus === 'Trial').length;
  const expiredSubscriptions = companies.filter((c) => c.subscriptionStatus === 'Expired').length;
  const pendingOnboarding = companies.filter(
    (c) => c.approvalStatus === 'Pending' || c.approvalStatus === 'In Review',
  ).length;
  const monthlyRevenue = companies
    .filter((c) => c.subscriptionStatus === 'Active')
    .reduce((sum, c) => sum + c.monthlyFee, 0);

  const platformAvailability =
    services.length > 0
      ? Number(
          (
            services.reduce((sum, s) => sum + s.uptimePercent, 0) / services.length
          ).toFixed(1),
        )
      : 0;

  return {
    registeredCompanies,
    totalGuards,
    activeSubscriptions,
    trialSubscriptions,
    expiredSubscriptions,
    pendingOnboarding,
    monthlyRevenue,
    platformAvailability,
  };
}

/**
 * Live Map strictly shows ONLY guards who are currently On Duty.
 * Off-duty, on-break, or pending guards must never appear as active tracking markers.
 */
export function filterOnDutyGuardsForLiveMap(
  guards: GuardRecord[],
  search: string,
  locationFilter: string,
  postFilter: string,
): GuardRecord[] {
  const query = search.trim().toLowerCase();
  return guards.filter((g) => {
    if (g.status !== 'On Duty') return false;
    if (locationFilter !== 'all' && g.locationId !== locationFilter) return false;
    if (postFilter !== 'all' && g.postName !== postFilter) return false;
    if (query) {
      const hay = `${g.name} ${g.employeeId} ${g.locationName} ${g.postName}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
}

export function validateReportReviewAction(
  action: 'finalize' | 'return',
  reason?: string,
): { valid: boolean; error?: string } {
  if (action === 'return') {
    const trimmed = (reason ?? '').trim();
    if (trimmed.length < 5) {
      return {
        valid: false,
        error: 'Please enter a clear correction reason (at least 5 characters) before returning the report.',
      };
    }
  }
  return { valid: true };
}

export function validateOccurrenceInput(input: {
  category?: string;
  description?: string;
}): { valid: boolean; error?: string } {
  if (!input.category || !input.category.trim()) {
    return { valid: false, error: 'Occurrence category is required.' };
  }
  if (!input.description || input.description.trim().length < 5) {
    return { valid: false, error: 'Please describe the observation (at least 5 characters).' };
  }
  return { valid: true };
}

export function validateIncidentInput(input: {
  type?: string;
  severity?: string;
  description?: string;
  locationName?: string;
}): { valid: boolean; error?: string } {
  if (!input.type || !input.type.trim()) {
    return { valid: false, error: 'Incident type is required.' };
  }
  if (!input.severity || !['Low', 'Medium', 'High', 'Critical'].includes(input.severity)) {
    return { valid: false, error: 'Valid severity level is required.' };
  }
  if (!input.locationName || !input.locationName.trim()) {
    return { valid: false, error: 'Incident location is required.' };
  }
  if (!input.description || input.description.trim().length < 8) {
    return { valid: false, error: 'Incident description must be at least 8 characters.' };
  }
  return { valid: true };
}

export function validateShiftCloseInput(input: {
  handoverNotes?: string;
  finalSummary?: string;
  reviewedConfirmed?: boolean;
}): { valid: boolean; error?: string } {
  if (!input.reviewedConfirmed) {
    return { valid: false, error: 'Please confirm you have reviewed your final shift summary.' };
  }
  if (!input.handoverNotes || input.handoverNotes.trim().length < 4) {
    return { valid: false, error: 'Please enter handover notes for the incoming shift.' };
  }
  if (!input.finalSummary || input.finalSummary.trim().length < 8) {
    return { valid: false, error: 'Please provide a concise final shift summary.' };
  }
  return { valid: true };
}

export function formatShiftDuration(startIso: string | null, nowMs: number = Date.now()): string {
  if (!startIso) return '00:00:00';
  const start = new Date(startIso).getTime();
  if (Number.isNaN(start)) return '00:00:00';
  const diffSec = Math.max(0, Math.floor((nowMs - start) / 1000));
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
}

export function validateCompanyRegistrationInput(input: {
  companyName?: string;
  contactName?: string;
  email?: string;
  phone?: string;
  password?: string;
}): { valid: boolean; error?: string } {
  if (!input.companyName || input.companyName.trim().length < 2) {
    return { valid: false, error: 'Please enter your security company name.' };
  }
  if (!input.contactName || input.contactName.trim().length < 2) {
    return { valid: false, error: 'Please enter a primary contact full name.' };
  }
  if (!isValidSmsPhoneNumber(input.phone)) {
    return {
      valid: false,
      error: 'Please enter a valid phone number for verification & renewal SMS alerts.',
    };
  }
  const email = (input.email ?? '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { valid: false, error: 'Please enter a valid work email address.' };
  }
  if (!input.password || input.password.length < 8) {
    return { valid: false, error: 'Password must be at least 8 characters.' };
  }
  return { valid: true };
}

export function validateContactFormInput(input: {
  fullName?: string;
  companyName?: string;
  email?: string;
  subject?: string;
  message?: string;
}): { valid: boolean; error?: string } {
  if (!input.fullName || input.fullName.trim().length < 2) {
    return { valid: false, error: 'Please enter your full name.' };
  }
  if (!input.companyName || input.companyName.trim().length < 2) {
    return { valid: false, error: 'Please enter your company name.' };
  }
  const email = (input.email ?? '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { valid: false, error: 'Please enter a valid email address.' };
  }
  if (!input.subject || input.subject.trim().length < 3) {
    return { valid: false, error: 'Please enter a subject.' };
  }
  if (!input.message || input.message.trim().length < 10) {
    return { valid: false, error: 'Please enter a message of at least 10 characters.' };
  }
  return { valid: true };
}

export function shouldDisplayMaintenanceModal(
  maintenance: MaintenanceConfig | null | undefined,
  role: UserRole | undefined,
): boolean {
  if (!maintenance || !maintenance.enabled || !role) return false;
  if (role === 'admin') return false;
  if (role === 'company') return maintenance.affectedScopes.companyDashboard;
  if (role === 'supervisor') return maintenance.affectedScopes.supervisorDashboard;
  if (role === 'guard') return maintenance.affectedScopes.guardDashboard;
  return false;
}

export function validateMaintenanceConfigInput(input: {
  title?: string;
  message?: string;
  estimatedDuration?: string;
}): { valid: boolean; error?: string } {
  if (!input.title || input.title.trim().length < 3) {
    return { valid: false, error: 'Maintenance title must be at least 3 characters.' };
  }
  if (!input.message || input.message.trim().length < 10) {
    return { valid: false, error: 'Maintenance message must be at least 10 characters.' };
  }
  if (!input.estimatedDuration || !input.estimatedDuration.trim()) {
    return { valid: false, error: 'Please specify an estimated maintenance duration.' };
  }
  return { valid: true };
}

export interface BillingSummaryTotals {
  totalBilled: number;
  collectedAmount: number;
  pendingAmount: number;
  overdueAmount: number;
  paidCount: number;
  pendingCount: number;
  overdueCount: number;
}

export function computeBillingTotals(invoices: BillingInvoiceRecord[]): BillingSummaryTotals {
  return invoices.reduce<BillingSummaryTotals>(
    (acc, inv) => {
      acc.totalBilled += inv.amount;
      if (inv.status === 'Paid') {
        acc.collectedAmount += inv.amount;
        acc.paidCount += 1;
      } else if (inv.status === 'Pending') {
        acc.pendingAmount += inv.amount;
        acc.pendingCount += 1;
      } else if (inv.status === 'Overdue') {
        acc.overdueAmount += inv.amount;
        acc.overdueCount += 1;
      }
      return acc;
    },
    {
      totalBilled: 0,
      collectedAmount: 0,
      pendingAmount: 0,
      overdueAmount: 0,
      paidCount: 0,
      pendingCount: 0,
      overdueCount: 0,
    },
  );
}

export function validateClientOnboardingInput(input: {
  clientName?: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  stationName?: string;
  stationAddress?: string;
  monthlyPrice?: number | string;
}): { valid: boolean; error?: string } {
  if (!input.clientName || input.clientName.trim().length < 2) {
    return { valid: false, error: 'Please enter the client organization or compound name.' };
  }
  if (!input.contactName || input.contactName.trim().length < 2) {
    return { valid: false, error: 'Please enter the primary client contact person.' };
  }
  const email = (input.contactEmail ?? '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { valid: false, error: 'Please enter a valid client contact email address.' };
  }
  if (!input.contactPhone || input.contactPhone.trim().length < 5) {
    return { valid: false, error: 'Please enter a valid client contact phone number.' };
  }
  if (!input.stationName || input.stationName.trim().length < 2) {
    return { valid: false, error: 'Please specify the work station or post name.' };
  }
  if (!input.stationAddress || input.stationAddress.trim().length < 4) {
    return { valid: false, error: 'Please provide the street address where guards will work.' };
  }
  const price = Number(input.monthlyPrice);
  if (!Number.isFinite(price) || price <= 0) {
    return { valid: false, error: 'Please enter a valid positive contract price.' };
  }
  return { valid: true };
}

export function validateStationAssignmentInput(input: {
  locationId?: string;
  supervisorMode?: 'existing' | 'new';
  supervisorId?: string;
  newSupervisorName?: string;
  newSupervisorPhone?: string;
  guardMode?: 'existing' | 'new';
  guardId?: string;
  newGuardName?: string;
  newGuardPhone?: string;
  shiftType?: string;
}): { valid: boolean; error?: string } {
  if (!input.locationId || !input.locationId.trim()) {
    return { valid: false, error: 'Please select a client station to assign.' };
  }
  const supMode = input.supervisorMode ?? 'existing';
  if (supMode === 'existing') {
    if (!input.supervisorId || !input.supervisorId.trim()) {
      return { valid: false, error: 'Please assign a supervisor to oversee this station.' };
    }
  } else {
    if (!input.newSupervisorName || input.newSupervisorName.trim().length < 2) {
      return { valid: false, error: 'Please enter the new supervisor full name.' };
    }
    if (!isValidSmsPhoneNumber(input.newSupervisorPhone)) {
      return { valid: false, error: 'Please enter a valid supervisor phone number for SMS alerts.' };
    }
  }
  const mode = input.guardMode ?? 'existing';
  if (mode === 'existing') {
    if (!input.guardId || !input.guardId.trim()) {
      return { valid: false, error: 'Please select a security guard for this station.' };
    }
  } else {
    if (!input.newGuardName || input.newGuardName.trim().length < 2) {
      return { valid: false, error: 'Please enter the new guard full name.' };
    }
    if (!isValidSmsPhoneNumber(input.newGuardPhone)) {
      return { valid: false, error: 'Please enter a valid guard phone number for SMS alerts.' };
    }
  }
  if (!input.shiftType || !['Day', 'Evening', 'Night'].includes(input.shiftType)) {
    return { valid: false, error: 'Please select a valid shift assignment (Day, Evening, or Night).' };
  }
  return { valid: true };
}

export interface ClientStationCoverage {
  sites: LocationRecord[];
  assignedGuards: GuardRecord[];
  unassignedSitesCount: number;
  supervisorsAssigned: string[];
}

export function summarizeClientStationCoverage(
  client: ClientRecord,
  locations: LocationRecord[],
  guards: GuardRecord[],
): ClientStationCoverage {
  const sites = locations.filter((loc) => loc.clientId === client.id);
  const siteIds = new Set(sites.map((s) => s.id));
  const assignedGuards = guards.filter((g) => siteIds.has(g.locationId));
  const supervisorsAssigned = Array.from(
    new Set(
      sites
        .map((s) => s.supervisorName)
        .filter((name) => Boolean(name) && name !== 'Unassigned'),
    ),
  );
  const unassignedSitesCount = sites.filter(
    (s) => !s.supervisorId || s.supervisorName === 'Unassigned',
  ).length;

  return {
    sites,
    assignedGuards,
    unassignedSitesCount,
    supervisorsAssigned,
  };
}

/**
 * Normalizes a Ghana or international phone number into E.164-compatible format for SMS dispatch.
 * Local 10-digit Ghana numbers starting with 0 (e.g. 0245550190) are normalized to +233245550190.
 */
export function normalizePhoneForSms(rawPhone: string): string {
  const cleaned = rawPhone.replace(/[\s\-().]/g, '').trim();
  if (!cleaned) return '';
  if (cleaned.startsWith('00')) {
    return `+${cleaned.slice(2)}`;
  }
  if (cleaned.startsWith('+')) {
    return cleaned;
  }
  if (/^0\d{9}$/.test(cleaned)) {
    return `+233${cleaned.slice(1)}`;
  }
  if (/^233\d{9}$/.test(cleaned)) {
    return `+${cleaned}`;
  }
  return cleaned;
}

export function isValidSmsPhoneNumber(rawPhone: string | undefined): boolean {
  if (!rawPhone) return false;
  const normalized = normalizePhoneForSms(rawPhone);
  return /^\+?\d{9,15}$/.test(normalized);
}

export function isSosAlertOpen(alert: SosAlertRecord): boolean {
  return alert.status === 'Active' || alert.status === 'Acknowledged';
}

export function shouldSoundSosSiren(alerts: SosAlertRecord[]): boolean {
  return alerts.some((alert) => alert.status === 'Active');
}

export function sortSosAlertsByUrgency(alerts: SosAlertRecord[]): SosAlertRecord[] {
  const rank: Record<SosAlertRecord['status'], number> = {
    Active: 0,
    Acknowledged: 1,
    Resolved: 2,
  };
  return [...alerts].sort((a, b) => {
    const rankDiff = rank[a.status] - rank[b.status];
    if (rankDiff !== 0) return rankDiff;
    return b.triggeredAt.localeCompare(a.triggeredAt);
  });
}

export function sanitizeSosNote(rawNote: unknown): string | undefined {
  if (typeof rawNote !== 'string') return undefined;
  const cleaned = rawNote.replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
  if (!cleaned) return undefined;
  return cleaned.slice(0, 280);
}

export function resolveShiftWindow(shiftType: 'Day' | 'Evening' | 'Night'): string {
  if (shiftType === 'Night') return '10:00 PM - 06:00 AM';
  if (shiftType === 'Evening') return '02:00 PM - 10:00 PM';
  return '06:00 AM - 02:00 PM';
}

export function validateGuardUpdateInput(input: {
  name?: string;
  email?: string;
  phone?: string;
  postName?: string;
  shiftType?: string;
  status?: string;
}): { valid: boolean; error?: string } {
  if (!input.name || input.name.trim().length < 2) {
    return { valid: false, error: 'Guard full name must be at least 2 characters.' };
  }
  if (input.email && input.email.trim()) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
      return { valid: false, error: 'Please enter a valid work email address.' };
    }
  }
  if (!isValidSmsPhoneNumber(input.phone)) {
    return { valid: false, error: 'Please enter a valid guard phone number for SMS alerts.' };
  }
  if (!input.postName || input.postName.trim().length < 2) {
    return { valid: false, error: 'Please enter the assigned post name.' };
  }
  if (!input.shiftType || !['Day', 'Evening', 'Night'].includes(input.shiftType)) {
    return { valid: false, error: 'Please select a valid shift (Day, Evening, or Night).' };
  }
  if (
    input.status &&
    !['On Duty', 'Off Duty', 'On Break', 'Late', 'Pending'].includes(input.status)
  ) {
    return { valid: false, error: 'Please select a valid guard duty status.' };
  }
  return { valid: true };
}

export function validateSupervisorUpdateInput(input: {
  name?: string;
  email?: string;
  phone?: string;
  status?: string;
}): { valid: boolean; error?: string } {
  if (!input.name || input.name.trim().length < 2) {
    return { valid: false, error: 'Supervisor full name must be at least 2 characters.' };
  }
  if (!input.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
    return { valid: false, error: 'Please enter a valid work email address.' };
  }
  if (!isValidSmsPhoneNumber(input.phone)) {
    return { valid: false, error: 'Please enter a valid supervisor phone number for SMS alerts.' };
  }
  if (input.status && !['Active', 'On Leave'].includes(input.status)) {
    return { valid: false, error: 'Please select a valid supervisor status (Active or On Leave).' };
  }
  return { valid: true };
}

export function validateSelfPasswordSetupInput(input: {
  token?: string;
  password?: string;
  confirmPassword?: string;
}): { valid: boolean; error?: string } {
  if (!input.token || input.token.trim().length < 8) {
    return {
      valid: false,
      error: 'A valid invite link is required to create your portal password.',
    };
  }
  if (!input.password || input.password.length < 8) {
    return {
      valid: false,
      error: 'Password must be at least 8 characters long.',
    };
  }
  if (input.password !== input.confirmPassword) {
    return {
      valid: false,
      error: 'Passwords do not match. Please confirm your password.',
    };
  }
  return { valid: true };
}

export function validatePasswordChangeInput(input: {
  currentPassword?: string;
  newPassword?: string;
  confirmPassword?: string;
}): { valid: boolean; error?: string } {
  if (!input.currentPassword) {
    return { valid: false, error: 'Please enter your current password.' };
  }
  if (!input.newPassword || input.newPassword.length < 8) {
    return { valid: false, error: 'New password must be at least 8 characters long.' };
  }
  if (input.newPassword !== input.confirmPassword) {
    return { valid: false, error: 'New passwords do not match.' };
  }
  if (input.newPassword === input.currentPassword) {
    return { valid: false, error: 'New password must be different from your current password.' };
  }
  return { valid: true };
}

// Ghana national bounding box (approx. 4.73°N–11.17°N, 3.25°W–1.18°E with slight coastal/border margin)
export const GHANA_BOUNDS = {
  north: 11.25,
  south: 4.65,
  west: -3.35,
  east: 1.3,
} as const;

// Street-level operational center in Accra, Ghana (zoomed in by default)
export const GHANA_DEFAULT_CENTER = { lat: 5.6037, lng: -0.187 } as const;
export const DEFAULT_OPERATIONS_ZOOM = 15;
export const MIN_OPERATIONAL_ZOOM = 12;
export const MAX_OPERATIONAL_ZOOM = 19;
export const MAX_FIT_ZOOM = 16;

export function isWithinGhanaBounds(
  coords: { lat: number; lng: number } | null | undefined,
): coords is { lat: number; lng: number } {
  if (!coords) return false;
  if (!Number.isFinite(coords.lat) || !Number.isFinite(coords.lng)) return false;
  return (
    coords.lat >= GHANA_BOUNDS.south &&
    coords.lat <= GHANA_BOUNDS.north &&
    coords.lng >= GHANA_BOUNDS.west &&
    coords.lng <= GHANA_BOUNDS.east
  );
}

export function clampOperationalZoom(
  zoom: number | null | undefined,
  maxZoom: number = MAX_OPERATIONAL_ZOOM,
): number {
  if (typeof zoom !== 'number' || !Number.isFinite(zoom)) {
    return DEFAULT_OPERATIONS_ZOOM;
  }
  return Math.min(maxZoom, Math.max(MIN_OPERATIONAL_ZOOM, zoom));
}

export function resolveInitialMapViewport(
  points: ReadonlyArray<{ lat: number; lng: number }>,
): { center: { lat: number; lng: number }; zoom: number } {
  const firstGhanaPoint = points.find((pt) => isWithinGhanaBounds(pt));
  return {
    center: firstGhanaPoint
      ? { lat: firstGhanaPoint.lat, lng: firstGhanaPoint.lng }
      : { lat: GHANA_DEFAULT_CENTER.lat, lng: GHANA_DEFAULT_CENTER.lng },
    zoom: DEFAULT_OPERATIONS_ZOOM,
  };
}

export type AttendanceSlaTier = 'nominal' | 'watch' | 'critical';

export interface LocationAttendanceChartDatum {
  id: string;
  name: string;
  shortName: string;
  clientName: string;
  zone: string;
  attendanceRate: number;
  onDutyCount: number;
  assignedGuardsCount: number;
  coverageRate: number;
  status: LocationRecord['status'];
  tier: AttendanceSlaTier;
}

export interface LocationAttendanceAnalyticsSummary {
  averageAttendance: number;
  totalOnDuty: number;
  totalAssigned: number;
  locationsMeetingSla: number;
  totalLocations: number;
  topLocationName: string | null;
  topLocationRate: number;
  items: LocationAttendanceChartDatum[];
}

export const ATTENDANCE_SLA_TARGET = 90;

export function classifyAttendanceSlaTier(rate: number): AttendanceSlaTier {
  if (rate >= ATTENDANCE_SLA_TARGET) return 'nominal';
  if (rate >= 75) return 'watch';
  return 'critical';
}

export function formatShortLocationLabel(name: string, maxLength = 20): string {
  const clean = name.trim();
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, maxLength - 1).trimEnd()}…`;
}

export function buildLocationAttendanceAnalytics(
  locations: ReadonlyArray<LocationRecord>,
  options: { sortBy?: 'highest' | 'lowest' | 'coverage'; limit?: number } = {},
): LocationAttendanceAnalyticsSummary {
  const sortBy = options.sortBy ?? 'highest';
  const limit = options.limit ?? 8;

  if (locations.length === 0) {
    return {
      averageAttendance: 0,
      totalOnDuty: 0,
      totalAssigned: 0,
      locationsMeetingSla: 0,
      totalLocations: 0,
      topLocationName: null,
      topLocationRate: 0,
      items: [],
    };
  }

  const mapped: LocationAttendanceChartDatum[] = locations.map((loc) => {
    const rate = Math.max(0, Math.min(100, Math.round(loc.attendanceRate)));
    const assigned = Math.max(0, loc.assignedGuardsCount);
    const onDuty = Math.max(0, loc.onDutyCount);
    const coverageRate =
      assigned > 0 ? Math.min(100, Math.round((onDuty / assigned) * 100)) : 0;
    return {
      id: loc.id,
      name: loc.name,
      shortName: formatShortLocationLabel(loc.name),
      clientName: loc.clientName,
      zone: loc.zone,
      attendanceRate: rate,
      onDutyCount: onDuty,
      assignedGuardsCount: assigned,
      coverageRate,
      status: loc.status,
      tier: classifyAttendanceSlaTier(rate),
    };
  });

  const sortedByHighest = [...mapped].sort(
    (a, b) =>
      b.attendanceRate - a.attendanceRate || b.onDutyCount - a.onDutyCount,
  );
  const top = sortedByHighest[0];

  const ordered =
    sortBy === 'lowest'
      ? [...mapped].sort(
          (a, b) =>
            a.attendanceRate - b.attendanceRate ||
            a.coverageRate - b.coverageRate,
        )
      : sortBy === 'coverage'
        ? [...mapped].sort(
            (a, b) =>
              b.onDutyCount - a.onDutyCount ||
              b.attendanceRate - a.attendanceRate,
          )
        : sortedByHighest;

  const totalOnDuty = mapped.reduce((sum, item) => sum + item.onDutyCount, 0);
  const totalAssigned = mapped.reduce(
    (sum, item) => sum + item.assignedGuardsCount,
    0,
  );
  const averageAttendance = Math.round(
    mapped.reduce((sum, item) => sum + item.attendanceRate, 0) / mapped.length,
  );
  const locationsMeetingSla = mapped.filter(
    (item) => item.attendanceRate >= ATTENDANCE_SLA_TARGET,
  ).length;

  return {
    averageAttendance,
    totalOnDuty,
    totalAssigned,
    locationsMeetingSla,
    totalLocations: mapped.length,
    topLocationName: top?.name ?? null,
    topLocationRate: top?.attendanceRate ?? 0,
    items: ordered.slice(0, Math.max(1, limit)),
  };
}

export const MONTHLY_SUBSCRIPTION_FEE_GHS = 150;
export const SUBSCRIPTION_CYCLE_DAYS = 30;
export const RENEWAL_REMINDER_WINDOW_DAYS = 10;
const MS_PER_DAY = 86_400_000;

export function computeNextMonthlyExpiryIso(
  currentExpiryIso?: string | null,
  nowMs: number = Date.now(),
  cycleDays: number = SUBSCRIPTION_CYCLE_DAYS,
): string {
  const currentMs = currentExpiryIso ? new Date(currentExpiryIso).getTime() : NaN;
  const anchorMs = Number.isFinite(currentMs) && currentMs > nowMs ? currentMs : nowMs;
  return new Date(anchorMs + cycleDays * MS_PER_DAY).toISOString();
}

export function evaluateCompanyAccessLock(
  company: CompanyAccountRecord | null | undefined,
  nowMs: number = Date.now(),
): CompanyAccessEvaluation {
  if (!company) {
    return {
      locked: true,
      reason: 'payment_required',
      title: 'Workspace Subscription Required',
      message:
        'Complete your GH₵150 monthly Moolre subscription payment so Super-Admin can verify and activate your dashboard.',
      daysRemaining: null,
      expiresAtIso: null,
      needsRenewalSoon: false,
    };
  }

  if (company.approvalStatus === 'Suspended') {
    return {
      locked: true,
      reason: 'suspended',
      title: 'Company Workspace Suspended',
      message:
        'Access to this workspace has been suspended by platform administration. Contact support to restore access.',
      daysRemaining: 0,
      expiresAtIso: company.subscriptionExpiresAt ?? null,
      needsRenewalSoon: false,
    };
  }

  if (company.approvalStatus !== 'Approved') {
    if (company.paymentStatus === 'Paid') {
      return {
        locked: true,
        reason: 'pending_approval',
        title: 'Awaiting Super-Admin Verification & Approval',
        message:
          'Your Moolre subscription payment has been received. Super-Admin has been notified via SMS and will approve your workspace shortly, triggering your dashboard link via SMS.',
        daysRemaining: null,
        expiresAtIso: company.subscriptionExpiresAt ?? null,
        needsRenewalSoon: false,
      };
    }

    return {
      locked: true,
      reason: 'payment_required',
      title: 'Complete Monthly Subscription Payment',
      message:
        'Your company account is registered. Complete your GH₵150 monthly payment via Moolre below to notify Super-Admin for verification and approval.',
      daysRemaining: null,
      expiresAtIso: null,
      needsRenewalSoon: false,
    };
  }

  const expiresAtIso = company.subscriptionExpiresAt ?? null;
  if (expiresAtIso) {
    const expiryMs = new Date(expiresAtIso).getTime();
    if (!Number.isFinite(expiryMs) || nowMs >= expiryMs) {
      return {
        locked: true,
        reason: 'subscription_expired',
        title: 'Monthly Subscription Expired — Dashboard Locked',
        message:
          'Your 30-day Sentinel GuardOps subscription has expired. Renew your GH₵150 monthly plan via Moolre to immediately unlock your dashboard.',
        daysRemaining: 0,
        expiresAtIso,
        needsRenewalSoon: false,
      };
    }

    const daysRemaining = Math.max(1, Math.ceil((expiryMs - nowMs) / MS_PER_DAY));
    return {
      locked: false,
      reason: null,
      title: 'Subscription Active',
      message: `Active monthly plan · ${daysRemaining} day(s) remaining.`,
      daysRemaining,
      expiresAtIso,
      needsRenewalSoon: daysRemaining <= RENEWAL_REMINDER_WINDOW_DAYS,
    };
  }

  if (company.subscriptionStatus !== 'Active') {
    return {
      locked: true,
      reason: 'subscription_expired',
      title: 'Monthly Subscription Required',
      message:
        'Your monthly subscription is inactive. Complete a GH₵150 payment via Moolre to restore full dashboard access.',
      daysRemaining: 0,
      expiresAtIso: null,
      needsRenewalSoon: false,
    };
  }

  return {
    locked: false,
    reason: null,
    title: 'Subscription Active',
    message: 'Active monthly subscription.',
    daysRemaining: null,
    expiresAtIso: null,
    needsRenewalSoon: false,
  };
}

export function isCompanyEligibleForRenewalReminder(
  company: CompanyAccountRecord,
  nowMs: number = Date.now(),
): boolean {
  if (company.approvalStatus !== 'Approved') return false;
  if (company.subscriptionStatus !== 'Active') return false;
  if (!company.subscriptionExpiresAt) return false;
  if (!isValidSmsPhoneNumber(company.contactPhone)) return false;

  const access = evaluateCompanyAccessLock(company, nowMs);
  if (access.locked || access.daysRemaining === null) return false;
  if (access.daysRemaining <= 0 || access.daysRemaining > RENEWAL_REMINDER_WINDOW_DAYS) {
    return false;
  }

  return company.renewalReminderSentForExpiryIso !== company.subscriptionExpiresAt;
}

export function normalizePhoneForMoolreGhana(rawPhone: string): string {
  const smsNormalized = normalizePhoneForSms(rawPhone);
  if (smsNormalized.startsWith('+233') && smsNormalized.length === 13) {
    return `0${smsNormalized.slice(4)}`;
  }
  return smsNormalized.replace(/^\+/, '');
}

export function validateMoolreCheckoutInput(input: {
  channel?: string;
  payerPhone?: string;
}): { valid: boolean; channel?: MoolrePaymentChannel; payerPhone?: string; error?: string } {
  const allowed: MoolrePaymentChannel[] = ['LINK', 'MTN', 'Telecel', 'AT'];
  if (!input.channel || !allowed.includes(input.channel as MoolrePaymentChannel)) {
    return {
      valid: false,
      error: 'Please select a valid Moolre payment method (Web Checkout, MTN, Telecel, or AT).',
    };
  }
  const channel = input.channel as MoolrePaymentChannel;
  if (channel !== 'LINK') {
    if (!isValidSmsPhoneNumber(input.payerPhone)) {
      return {
        valid: false,
        error: 'Please enter a valid Ghana Mobile Money number to receive the payment prompt.',
      };
    }
    return {
      valid: true,
      channel,
      payerPhone: normalizePhoneForMoolreGhana(input.payerPhone ?? ''),
    };
  }
  return { valid: true, channel };
}



