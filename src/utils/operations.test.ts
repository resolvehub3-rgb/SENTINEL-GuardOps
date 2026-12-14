import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_OPERATIONS_ZOOM,
  GHANA_DEFAULT_CENTER,
  MAX_FIT_ZOOM,
  MIN_OPERATIONAL_ZOOM,
  buildLocationAttendanceAnalytics,
  clampOperationalZoom,
  classifyAttendanceSlaTier,
  computeAdminMetrics,
  computeBillingTotals,
  computeCompanyMetrics,
  computeNextMonthlyExpiryIso,
  computeSupervisorMetrics,
  evaluateCompanyAccessLock,
  filterOnDutyGuardsForLiveMap,
  formatShortLocationLabel,
  formatShiftDuration,
  isCompanyEligibleForRenewalReminder,
  isSosAlertOpen,
  isValidSmsPhoneNumber,
  isWithinGhanaBounds,
  normalizePhoneForMoolreGhana,
  normalizePhoneForSms,
  resolveInitialMapViewport,
  resolveShiftWindow,
  sanitizeSosNote,
  shouldDisplayMaintenanceModal,
  shouldSoundSosSiren,
  sortSosAlertsByUrgency,
  summarizeClientStationCoverage,
  validateClientOnboardingInput,
  validateCompanyRegistrationInput,
  validateContactFormInput,
  validateGuardUpdateInput,
  validateIncidentInput,
  validateMaintenanceConfigInput,
  validateMoolreCheckoutInput,
  validateOccurrenceInput,
  validatePasswordChangeInput,
  validateReportReviewAction,
  validateSelfPasswordSetupInput,
  validateShiftCloseInput,
  validateStationAssignmentInput,
  validateSupervisorUpdateInput,
} from './operations.ts';
import type {
  BillingInvoiceRecord,
  ClientRecord,
  CompanyAccountRecord,
  GuardRecord,
  IncidentRecord,
  LocationRecord,
  MaintenanceConfig,
  ShiftReportRecord,
  SosAlertRecord,
  SystemServiceHealthRecord,
} from '../types/guardops.ts';

const sampleGuards: GuardRecord[] = [
  {
    id: 'g1',
    companyId: 'c1',
    name: 'David Kumar',
    employeeId: 'GRD-1042',
    avatar: '',
    phone: '555-0101',
    status: 'On Duty',
    trackingState: 'On Duty',
    locationId: 'loc1',
    locationName: 'Riverside Mall',
    postName: 'Main Atrium Gate',
    supervisorId: 'sup1',
    supervisorName: 'Marcus Cole',
    shiftType: 'Day',
    shiftWindow: '06:00 AM - 02:00 PM',
    shiftStartTime: '06:00 AM',
    lastActivity: 'Patrol scan',
    lastGpsUpdate: '1 min ago',
    gpsAccuracyMeters: 6,
    mapX: 30,
    mapY: 40,
    attendanceScore: 98,
  },
  {
    id: 'g2',
    companyId: 'c1',
    name: 'Rahul Mehta',
    employeeId: 'GRD-1048',
    avatar: '',
    phone: '555-0102',
    status: 'Off Duty',
    trackingState: 'Location Unavailable',
    locationId: 'loc2',
    locationName: 'Metro Tower',
    postName: 'Lobby Desk',
    supervisorId: 'sup1',
    supervisorName: 'Marcus Cole',
    shiftType: 'Night',
    shiftWindow: '10:00 PM - 06:00 AM',
    shiftStartTime: null,
    lastActivity: 'Shift ended',
    lastGpsUpdate: '4 hrs ago',
    gpsAccuracyMeters: null,
    mapX: 60,
    mapY: 50,
    attendanceScore: 95,
  },
];

const sampleLocations: LocationRecord[] = [
  {
    id: 'loc1',
    companyId: 'c1',
    clientId: 'cl1',
    clientName: 'Riverside Properties',
    name: 'Riverside Mall',
    postCode: 'POST-RM1',
    address: '120 River Ave',
    zone: 'North District',
    supervisorId: 'sup1',
    supervisorName: 'Marcus Cole',
    assignedGuardsCount: 12,
    onDutyCount: 11,
    attendanceRate: 98,
    sharePercent: 28,
    status: 'Active',
    mapX: 30,
    mapY: 40,
  },
  {
    id: 'loc2',
    companyId: 'c1',
    clientId: 'cl2',
    clientName: 'Metro Group',
    name: 'Metro Tower',
    postCode: 'POST-MT2',
    address: '450 Center St',
    zone: 'Downtown',
    supervisorId: 'sup1',
    supervisorName: 'Marcus Cole',
    assignedGuardsCount: 10,
    onDutyCount: 9,
    attendanceRate: 94,
    sharePercent: 24,
    status: 'Active',
    mapX: 60,
    mapY: 50,
  },
];

const sampleIncidents: IncidentRecord[] = [
  {
    id: 'inc1',
    companyId: 'c1',
    guardId: 'g1',
    guardName: 'David Kumar',
    locationId: 'loc1',
    locationName: 'Riverside Mall',
    supervisorId: 'sup1',
    type: 'Unauthorized Entry',
    severity: 'High',
    description: 'Attempted tailgating at loading bay.',
    reportedAt: '10:15 AM',
    status: 'Open',
  },
  {
    id: 'inc2',
    companyId: 'c1',
    guardId: 'g1',
    guardName: 'David Kumar',
    locationId: 'loc2',
    locationName: 'Metro Tower',
    supervisorId: 'sup1',
    type: 'Equipment',
    severity: 'Low',
    description: 'Gate barrier sensor recalibrated.',
    reportedAt: '08:20 AM',
    status: 'Resolved',
  },
];

test('filterOnDutyGuardsForLiveMap strictly excludes off-duty guards', () => {
  const result = filterOnDutyGuardsForLiveMap(sampleGuards, '', 'all', 'all');
  assert.equal(result.length, 1);
  assert.equal(result[0].id, 'g1');
  assert.equal(result[0].status, 'On Duty');

  const searched = filterOnDutyGuardsForLiveMap(sampleGuards, 'rahul', 'all', 'all');
  assert.equal(searched.length, 0);
});

test('computeCompanyMetrics computes live counts and attendance rate', () => {
  const metrics = computeCompanyMetrics(sampleGuards, sampleLocations, sampleIncidents, 247);
  assert.equal(metrics.guardsOnDuty, 248);
  assert.equal(metrics.activeLocations, 2);
  assert.equal(metrics.openIncidents, 1);
  assert.equal(metrics.attendanceRate, 96);
});

test('computeSupervisorMetrics scopes strictly to supervisorId', () => {
  const reports: ShiftReportRecord[] = [
    {
      id: 'sr1',
      companyId: 'c1',
      guardId: 'g1',
      guardName: 'David Kumar',
      guardAvatar: '',
      employeeId: 'GRD-1042',
      locationId: 'loc1',
      locationName: 'Riverside Mall',
      supervisorId: 'sup1',
      supervisorName: 'Marcus Cole',
      shiftType: 'Day',
      shiftDate: '2026-11-19',
      shiftStart: '06:00 AM',
      shiftEnd: '02:00 PM',
      submittedAt: '02:05 PM',
      attendanceStatus: 'On Time',
      occurrencesCount: 4,
      incidentsCount: 1,
      handoverNotes: 'Keys handed to evening lead.',
      finalSummary: 'Normal perimeter operations.',
      evidenceUrls: [],
      status: 'Awaiting Review',
    },
  ];

  const metrics = computeSupervisorMetrics(sampleGuards, sampleIncidents, reports, 'sup1', 0);
  assert.equal(metrics.assignedGuards, 2);
  assert.equal(metrics.guardsOnDuty, 1);
  assert.equal(metrics.incidentsNeedingAttention, 1);
  assert.equal(metrics.reportsAwaitingReview, 1);
});

test('computeAdminMetrics aggregates companies, subscriptions, and uptime', () => {
  const companies: CompanyAccountRecord[] = [
    {
      id: 'c1',
      name: 'Acme Security Ltd',
      contactPerson: 'Elena Vance',
      contactEmail: 'ops@acmesec.com',
      registeredAt: '2025-01-12',
      guardsCount: 260,
      locationsCount: 42,
      approvalStatus: 'Approved',
      subscriptionStatus: 'Active',
      planName: 'Enterprise',
      monthlyFee: 1450,
      smsCreditsUsed: 1200,
      smsCreditsLimit: 5000,
    },
    {
      id: 'c2',
      name: 'Metro Security Ltd',
      contactPerson: 'Samir Patel',
      contactEmail: 'admin@metrosec.com',
      registeredAt: '2026-11-18',
      guardsCount: 42,
      locationsCount: 6,
      approvalStatus: 'Pending',
      subscriptionStatus: 'Trial',
      planName: 'Growth',
      monthlyFee: 450,
      smsCreditsUsed: 180,
      smsCreditsLimit: 1000,
    },
  ];
  const services: SystemServiceHealthRecord[] = [
    { id: 's1', name: 'Authentication', status: 'Operational', uptimePercent: 100, latencyMs: 28, note: 'Healthy' },
    { id: 's2', name: 'Database', status: 'Operational', uptimePercent: 99.8, latencyMs: 14, note: 'Healthy' },
  ];

  const metrics = computeAdminMetrics(companies, services);
  assert.equal(metrics.registeredCompanies, 2);
  assert.equal(metrics.totalGuards, 302);
  assert.equal(metrics.activeSubscriptions, 1);
  assert.equal(metrics.trialSubscriptions, 1);
  assert.equal(metrics.pendingOnboarding, 1);
  assert.equal(metrics.monthlyRevenue, 1450);
  assert.equal(metrics.platformAvailability, 99.9);
});

test('validateReportReviewAction enforces mandatory reason on return', () => {
  assert.equal(validateReportReviewAction('return', '').valid, false);
  assert.equal(validateReportReviewAction('return', 'ok').valid, false);
  assert.equal(validateReportReviewAction('return', 'Missing gate patrol timestamp').valid, true);
  assert.equal(validateReportReviewAction('finalize').valid, true);
});

test('form validators reject incomplete occurrence, incident, and shift close submissions', () => {
  assert.equal(validateOccurrenceInput({ category: 'Routine Patrol', description: 'hi' }).valid, false);
  assert.equal(validateOccurrenceInput({ category: 'Routine Patrol', description: 'North gate checked and locked' }).valid, true);

  assert.equal(validateIncidentInput({ type: 'Fire', severity: 'Critical', locationName: 'Gate A', description: 'short' }).valid, false);
  assert.equal(validateIncidentInput({ type: 'Fire', severity: 'Critical', locationName: 'Gate A', description: 'Smoke alarm triggered in east stairwell' }).valid, true);

  assert.equal(validateShiftCloseInput({ handoverNotes: 'Keys left', finalSummary: 'All clear for shift', reviewedConfirmed: false }).valid, false);
  assert.equal(validateShiftCloseInput({ handoverNotes: 'Keys handed to relief', finalSummary: 'All perimeter checkpoints verified.', reviewedConfirmed: true }).valid, true);
});

test('formatShiftDuration formats elapsed HH:MM:SS cleanly', () => {
  const start = '2026-11-19T06:00:00.000Z';
  const now = new Date('2026-11-19T08:15:09.000Z').getTime();
  assert.equal(formatShiftDuration(start, now), '02:15:09');
  assert.equal(formatShiftDuration(null, now), '00:00:00');
});

test('validateCompanyRegistrationInput validates required company onboarding fields and phone', () => {
  assert.equal(
    validateCompanyRegistrationInput({
      companyName: 'A',
      contactName: 'Kwame Mensah',
      phone: '+233245550190',
      email: 'ops@shieldgh.com',
      password: 'Password123',
    }).valid,
    false,
  );
  assert.equal(
    validateCompanyRegistrationInput({
      companyName: 'Accra Shield Security Ltd',
      contactName: 'Kwame Mensah',
      phone: '123',
      email: 'ops@shieldgh.com',
      password: 'Password123',
    }).valid,
    false,
  );
  assert.equal(
    validateCompanyRegistrationInput({
      companyName: 'Accra Shield Security Ltd',
      contactName: 'Kwame Mensah',
      phone: '0245550190',
      email: 'bad-email',
      password: 'Password123',
    }).valid,
    false,
  );
  assert.equal(
    validateCompanyRegistrationInput({
      companyName: 'Accra Shield Security Ltd',
      contactName: 'Kwame Mensah',
      phone: '0245550190',
      email: 'ops@shieldgh.com',
      password: 'short',
    }).valid,
    false,
  );
  assert.equal(
    validateCompanyRegistrationInput({
      companyName: 'Accra Shield Security Ltd',
      contactName: 'Kwame Mensah',
      phone: '0245550190',
      email: 'ops@shieldgh.com',
      password: 'StrongPassword2026',
    }).valid,
    true,
  );
});

test('validateContactFormInput validates inquiry fields cleanly', () => {
  assert.equal(
    validateContactFormInput({
      fullName: 'Ama Boateng',
      companyName: 'Gold Coast Security',
      email: 'ama@gcsecurity.com',
      subject: 'Hi',
      message: 'Short',
    }).valid,
    false,
  );
  assert.equal(
    validateContactFormInput({
      fullName: 'Ama Boateng',
      companyName: 'Gold Coast Security',
      email: 'ama@gcsecurity.com',
      subject: 'Platform onboarding question',
      message: 'We manage 85 guards across Accra and Kumasi and want a walkthrough.',
    }).valid,
    true,
  );
});

test('shouldDisplayMaintenanceModal targets affected dashboards and excludes admin', () => {
  const cfg: MaintenanceConfig = {
    enabled: true,
    title: 'System Upgrade',
    message: 'Database maintenance in progress.',
    severity: 'Planned',
    estimatedDuration: '30 minutes',
    scheduledWindow: 'Immediate',
    affectedScopes: {
      companyDashboard: true,
      supervisorDashboard: true,
      guardDashboard: true,
    },
    allowReadOnlyAccess: false,
    notifyUsersBanner: true,
    contactNote: 'Contact dispatch.',
    updatedAt: 'Now',
    updatedBy: 'Samuel Mensah',
  };

  assert.equal(shouldDisplayMaintenanceModal(cfg, 'company'), true);
  assert.equal(shouldDisplayMaintenanceModal(cfg, 'supervisor'), true);
  assert.equal(shouldDisplayMaintenanceModal(cfg, 'guard'), true);
  assert.equal(shouldDisplayMaintenanceModal(cfg, 'admin'), false);

  const disabled = { ...cfg, enabled: false };
  assert.equal(shouldDisplayMaintenanceModal(disabled, 'company'), false);

  const guardExcluded = {
    ...cfg,
    affectedScopes: { ...cfg.affectedScopes, guardDashboard: false },
  };
  assert.equal(shouldDisplayMaintenanceModal(guardExcluded, 'guard'), false);
  assert.equal(shouldDisplayMaintenanceModal(guardExcluded, 'company'), true);
});

test('validateMaintenanceConfigInput and computeBillingTotals work accurately', () => {
  assert.equal(
    validateMaintenanceConfigInput({ title: 'OK', message: 'Maintenance underway.', estimatedDuration: '15m' }).valid,
    false,
  );
  assert.equal(
    validateMaintenanceConfigInput({
      title: 'Planned Platform Maintenance',
      message: 'Core services are undergoing a scheduled database upgrade.',
      estimatedDuration: '30 minutes',
    }).valid,
    true,
  );

  const invoices: BillingInvoiceRecord[] = [
    { id: '1', companyId: 'c1', companyName: 'Acme', planName: 'Enterprise', amount: 1450, period: 'Nov 2026', status: 'Paid', issuedAt: '2026-11-01' },
    { id: '2', companyId: 'c2', companyName: 'Safe', planName: 'Growth', amount: 650, period: 'Nov 2026', status: 'Pending', issuedAt: '2026-11-02' },
    { id: '3', companyId: 'c3', companyName: 'Vanguard', planName: 'Growth', amount: 650, period: 'Nov 2026', status: 'Overdue', issuedAt: '2026-11-01' },
  ];
  const totals = computeBillingTotals(invoices);
  assert.equal(totals.totalBilled, 2750);
  assert.equal(totals.collectedAmount, 1450);
  assert.equal(totals.pendingAmount, 650);
  assert.equal(totals.overdueAmount, 650);
  assert.equal(totals.paidCount, 1);
  assert.equal(totals.pendingCount, 1);
  assert.equal(totals.overdueCount, 1);
});

test('validateClientOnboardingInput and validateStationAssignmentInput validate school compound workflow', () => {
  assert.equal(
    validateClientOnboardingInput({
      clientName: 'Greenfield Academy',
      contactName: 'Principal Mensah',
      contactEmail: 'invalid',
      contactPhone: '+233 24 555 0190',
      stationName: 'Greenfield School Compound',
      stationAddress: 'Plot 14 Liberation Road',
      monthlyPrice: 2400,
    }).valid,
    false,
  );

  assert.equal(
    validateClientOnboardingInput({
      clientName: 'Greenfield Academy',
      contactName: 'Principal Mensah',
      contactEmail: 'principal@greenfield.edu',
      contactPhone: '+233 24 555 0190',
      stationName: 'Greenfield School Compound',
      stationAddress: 'Plot 14 Liberation Road',
      monthlyPrice: 0,
    }).valid,
    false,
  );

  assert.equal(
    validateClientOnboardingInput({
      clientName: 'Greenfield Academy',
      contactName: 'Principal Mensah',
      contactEmail: 'principal@greenfield.edu',
      contactPhone: '+233 24 555 0190',
      stationName: 'Greenfield School Compound',
      stationAddress: 'Plot 14 Liberation Road',
      monthlyPrice: 2400,
    }).valid,
    true,
  );

  assert.equal(
    validateStationAssignmentInput({
      locationId: 'loc-school',
      supervisorId: '',
      guardMode: 'existing',
      guardId: 'g1',
      shiftType: 'Day',
    }).valid,
    false,
  );

  assert.equal(
    validateStationAssignmentInput({
      locationId: 'loc-school',
      supervisorId: 'usr-sup-1',
      guardMode: 'new',
      newGuardName: 'A',
      shiftType: 'Day',
    }).valid,
    false,
  );

  assert.equal(
    validateStationAssignmentInput({
      locationId: 'loc-school',
      supervisorId: 'usr-sup-1',
      guardMode: 'existing',
      guardId: 'g1',
      shiftType: 'Day',
    }).valid,
    true,
  );

  const client: ClientRecord = {
    id: 'cl1',
    companyId: 'c1',
    name: 'Riverside Properties',
    industry: 'Retail',
    contactName: 'Hannah',
    contactEmail: 'h@river.com',
    contactPhone: '555-0192',
    activeSites: 1,
    contractValueMonthly: 18500,
    status: 'Active',
  };
  const coverage = summarizeClientStationCoverage(client, sampleLocations, sampleGuards);
  assert.equal(coverage.sites.length, 1);
  assert.equal(coverage.assignedGuards.length, 1);
  assert.equal(coverage.supervisorsAssigned[0], 'Marcus Cole');
  assert.equal(coverage.unassignedSitesCount, 0);
});

test('empty operational datasets compute exact zero metrics across all roles', () => {
  const companyEmpty = computeCompanyMetrics([], [], [], 0);
  assert.deepEqual(companyEmpty, {
    guardsOnDuty: 0,
    totalGuards: 0,
    activeLocations: 0,
    openIncidents: 0,
    attendanceRate: 0,
  });

  const supEmpty = computeSupervisorMetrics([], [], [], 'usr-sup-1', 0);
  assert.deepEqual(supEmpty, {
    assignedGuards: 0,
    guardsOnDuty: 0,
    incidentsNeedingAttention: 0,
    reportsAwaitingReview: 0,
    avgResponseMinutes: 0,
  });

  const adminEmpty = computeAdminMetrics([], []);
  assert.deepEqual(adminEmpty, {
    registeredCompanies: 0,
    totalGuards: 0,
    activeSubscriptions: 0,
    trialSubscriptions: 0,
    expiredSubscriptions: 0,
    pendingOnboarding: 0,
    monthlyRevenue: 0,
    platformAvailability: 0,
  });

  assert.equal(
    validateStationAssignmentInput({
      locationId: 'loc-1',
      supervisorMode: 'new',
      newSupervisorName: 'Kwame Boateng',
      newSupervisorPhone: '0245550101',
      guardMode: 'new',
      newGuardName: 'Yaw Mensah',
      newGuardPhone: '+233 24 555 0102',
      shiftType: 'Day',
    }).valid,
    true,
  );

  assert.equal(
    validateStationAssignmentInput({
      locationId: 'loc-1',
      supervisorMode: 'new',
      newSupervisorName: 'Kwame Boateng',
      newSupervisorPhone: '',
      guardMode: 'new',
      newGuardName: 'Yaw Mensah',
      newGuardPhone: '+233 24 555 0102',
      shiftType: 'Day',
    }).valid,
    false,
  );
});

test('normalizePhoneForSms and isValidSmsPhoneNumber handle Ghana and international numbers', () => {
  assert.equal(normalizePhoneForSms('024 555 0190'), '+233245550190');
  assert.equal(normalizePhoneForSms('+233 20-123-4567'), '+233201234567');
  assert.equal(normalizePhoneForSms('233541234567'), '+233541234567');
  assert.equal(isValidSmsPhoneNumber('0245550190'), true);
  assert.equal(isValidSmsPhoneNumber('+233 24 555 0190'), true);
  assert.equal(isValidSmsPhoneNumber('1234'), false);
  assert.equal(isValidSmsPhoneNumber(''), false);
});

test('SOS alert helpers prioritize active panic alerts, control siren trigger, and sanitize notes', () => {
  const baseAlert: SosAlertRecord = {
    id: 'sos-1',
    companyId: 'c1',
    guardId: 'g1',
    guardName: 'Kwame Mensah',
    employeeId: 'GRD-001',
    guardPhone: '+233245550190',
    locationId: 'loc-1',
    locationName: 'Accra Mall Gate',
    postName: 'North Gate',
    supervisorId: 'sup-1',
    supervisorName: 'Marcus Cole',
    latitude: 5.622,
    longitude: -0.173,
    coordSource: 'device',
    status: 'Resolved',
    triggeredAt: '2026-12-12T10:00:00.000Z',
  };

  const ackAlert: SosAlertRecord = {
    ...baseAlert,
    id: 'sos-2',
    status: 'Acknowledged',
    triggeredAt: '2026-12-12T10:05:00.000Z',
  };
  const activeAlert: SosAlertRecord = {
    ...baseAlert,
    id: 'sos-3',
    status: 'Active',
    triggeredAt: '2026-12-12T10:02:00.000Z',
  };

  assert.equal(isSosAlertOpen(baseAlert), false);
  assert.equal(isSosAlertOpen(ackAlert), true);
  assert.equal(isSosAlertOpen(activeAlert), true);

  assert.equal(shouldSoundSosSiren([baseAlert, ackAlert]), false);
  assert.equal(shouldSoundSosSiren([baseAlert, ackAlert, activeAlert]), true);

  const sorted = sortSosAlertsByUrgency([baseAlert, ackAlert, activeAlert]);
  assert.deepEqual(
    sorted.map((item) => item.id),
    ['sos-3', 'sos-2', 'sos-1'],
  );

  assert.equal(sanitizeSosNote('   \n\t  '), undefined);
  assert.equal(sanitizeSosNote('Intruder at north perimeter gate!')?.length, 33);
  assert.equal(sanitizeSosNote('x'.repeat(400))?.length, 280);
});

test('validateGuardUpdateInput, password setup validators, and shift window resolver enforce business rules', () => {
  assert.equal(resolveShiftWindow('Day'), '06:00 AM - 02:00 PM');
  assert.equal(resolveShiftWindow('Evening'), '02:00 PM - 10:00 PM');
  assert.equal(resolveShiftWindow('Night'), '10:00 PM - 06:00 AM');

  assert.equal(
    validateGuardUpdateInput({
      name: 'Kofi Mensah',
      email: 'kofi@company.gh',
      phone: '0245550190',
      postName: 'North Gate',
      shiftType: 'Night',
      status: 'On Duty',
    }).valid,
    true,
  );
  assert.equal(
    validateGuardUpdateInput({
      name: 'K',
      phone: '0245550190',
      postName: 'Gate',
      shiftType: 'Day',
    }).valid,
    false,
  );
  assert.equal(
    validateGuardUpdateInput({
      name: 'Kofi Mensah',
      email: 'bad-email',
      phone: '0245550190',
      postName: 'Gate',
      shiftType: 'Day',
    }).valid,
    false,
  );

  assert.equal(
    validateSupervisorUpdateInput({
      name: 'Kojo Mensah',
      email: 'kojo@company.gh',
      phone: '+233241112233',
      status: 'Active',
    }).valid,
    true,
  );
  assert.equal(
    validateSupervisorUpdateInput({
      name: 'Kojo Mensah',
      email: 'bad-email',
      phone: '+233241112233',
      status: 'Active',
    }).valid,
    false,
  );
  assert.equal(
    validateSupervisorUpdateInput({
      name: 'Kojo Mensah',
      email: 'kojo@company.gh',
      phone: '123',
      status: 'On Leave',
    }).valid,
    false,
  );
  assert.equal(
    validateSupervisorUpdateInput({
      name: 'Kojo Mensah',
      email: 'kojo@company.gh',
      phone: '+233241112233',
      status: 'InvalidStatus',
    }).valid,
    false,
  );

  assert.equal(
    validateSelfPasswordSetupInput({
      token: '',
      password: 'StrongPassword1',
      confirmPassword: 'StrongPassword1',
    }).valid,
    false,
  );
  assert.equal(
    validateSelfPasswordSetupInput({
      token: 'invite-token-123456',
      password: 'StrongPassword1',
      confirmPassword: 'StrongPassword1',
    }).valid,
    true,
  );
  assert.equal(
    validateSelfPasswordSetupInput({
      token: 'invite-token-123456',
      password: 'short',
      confirmPassword: 'short',
    }).valid,
    false,
  );
  assert.equal(
    validateSelfPasswordSetupInput({
      token: 'invite-token-123456',
      password: 'StrongPassword1',
      confirmPassword: 'MismatchPassword',
    }).valid,
    false,
  );

  assert.equal(
    validatePasswordChangeInput({
      currentPassword: 'OldPassword1',
      newPassword: 'OldPassword1',
      confirmPassword: 'OldPassword1',
    }).valid,
    false,
  );
  assert.equal(
    validatePasswordChangeInput({
      currentPassword: 'OldPassword1',
      newPassword: 'NewPassword2',
      confirmPassword: 'NewPassword2',
    }).valid,
    true,
  );
});

test('Live Guard Locations map defaults to zoomed-in Ghana view and prevents zooming out past operational floor', () => {
  const emptyViewport = resolveInitialMapViewport([]);
  assert.deepEqual(emptyViewport.center, GHANA_DEFAULT_CENTER);
  assert.equal(emptyViewport.zoom, DEFAULT_OPERATIONS_ZOOM);
  assert.equal(emptyViewport.zoom >= 14, true);
  assert.equal(isWithinGhanaBounds(emptyViewport.center), true);

  const markerViewport = resolveInitialMapViewport([
    { lat: 51.5072, lng: -0.1276 }, // outside Ghana (ignored)
    { lat: 6.6885, lng: -1.6244 }, // Kumasi, Ghana
  ]);
  assert.deepEqual(markerViewport.center, { lat: 6.6885, lng: -1.6244 });
  assert.equal(markerViewport.zoom, DEFAULT_OPERATIONS_ZOOM);

  assert.equal(clampOperationalZoom(6), MIN_OPERATIONAL_ZOOM);
  assert.equal(clampOperationalZoom(7), MIN_OPERATIONAL_ZOOM);
  assert.equal(clampOperationalZoom(14), 14);
  assert.equal(clampOperationalZoom(21, MAX_FIT_ZOOM), MAX_FIT_ZOOM);
  assert.equal(clampOperationalZoom(undefined), DEFAULT_OPERATIONS_ZOOM);
});

test('buildLocationAttendanceAnalytics aggregates real site metrics, SLA tiers, and sort modes', () => {
  const empty = buildLocationAttendanceAnalytics([]);
  assert.equal(empty.totalLocations, 0);
  assert.equal(empty.averageAttendance, 0);
  assert.equal(empty.topLocationName, null);
  assert.equal(empty.items.length, 0);

  assert.equal(classifyAttendanceSlaTier(95), 'nominal');
  assert.equal(classifyAttendanceSlaTier(90), 'nominal');
  assert.equal(classifyAttendanceSlaTier(84), 'watch');
  assert.equal(classifyAttendanceSlaTier(68), 'critical');
  assert.equal(formatShortLocationLabel('Airport City Financial Hub', 14), 'Airport City…');

  const thirdLocation: LocationRecord = {
    ...sampleLocations[1],
    id: 'loc3',
    name: 'Tema Harbor Depot Gate',
    attendanceRate: 71,
    assignedGuardsCount: 8,
    onDutyCount: 5,
  };
  const summary = buildLocationAttendanceAnalytics([...sampleLocations, thirdLocation], {
    sortBy: 'highest',
    limit: 5,
  });

  assert.equal(summary.totalLocations, 3);
  assert.equal(summary.averageAttendance, 88);
  assert.equal(summary.totalOnDuty, 25);
  assert.equal(summary.totalAssigned, 30);
  assert.equal(summary.locationsMeetingSla, 2);
  assert.equal(summary.topLocationName, 'Riverside Mall');
  assert.equal(summary.topLocationRate, 98);
  assert.deepEqual(
    summary.items.map((i) => i.id),
    ['loc1', 'loc2', 'loc3'],
  );
  assert.equal(summary.items[2].tier, 'critical');
  assert.equal(summary.items[2].coverageRate, 63);

  const lowestFirst = buildLocationAttendanceAnalytics([...sampleLocations, thirdLocation], {
    sortBy: 'lowest',
  });
  assert.equal(lowestFirst.items[0].id, 'loc3');
});

test('evaluateCompanyAccessLock enforces Moolre payment, manual Super-Admin approval, and monthly expiry lock guard', () => {
  const now = new Date('2026-12-01T12:00:00.000Z').getTime();
  const baseCompany: CompanyAccountRecord = {
    id: 'comp-1',
    name: 'Accra Watch Ltd',
    contactPerson: 'Kojo Mensah',
    contactEmail: 'kojo@accrawatch.gh',
    contactPhone: '+233245550190',
    registeredAt: '2026-12-01',
    guardsCount: 0,
    locationsCount: 0,
    approvalStatus: 'Pending',
    subscriptionStatus: 'Pending Payment',
    paymentStatus: 'Unpaid',
    planName: 'Enterprise',
    monthlyFee: 150,
    smsCreditsUsed: 0,
    smsCreditsLimit: 1000,
  };

  // 1. Newly registered company before Moolre payment -> locked (payment_required)
  const step1 = evaluateCompanyAccessLock(baseCompany, now);
  assert.equal(step1.locked, true);
  assert.equal(step1.reason, 'payment_required');

  // 2. Paid via Moolre, still Pending Super-Admin approval -> locked (pending_approval), NEVER auto-approved
  const paidPending: CompanyAccountRecord = { ...baseCompany, paymentStatus: 'Paid' };
  const step2 = evaluateCompanyAccessLock(paidPending, now);
  assert.equal(step2.locked, true);
  assert.equal(step2.reason, 'pending_approval');

  // 3. Approved with 25 days left -> unlocked, not yet in 10-day reminder window
  const approved25Days: CompanyAccountRecord = {
    ...paidPending,
    approvalStatus: 'Approved',
    subscriptionStatus: 'Active',
    subscriptionExpiresAt: new Date(now + 25 * 86_400_000).toISOString(),
  };
  const step3 = evaluateCompanyAccessLock(approved25Days, now);
  assert.equal(step3.locked, false);
  assert.equal(step3.reason, null);
  assert.equal(step3.daysRemaining, 25);
  assert.equal(step3.needsRenewalSoon, false);
  assert.equal(isCompanyEligibleForRenewalReminder(approved25Days, now), false);

  // 4. Approved with 10 days left -> unlocked, needsRenewalSoon=true, eligible for 10-day SMS reminder once
  const approved10Days: CompanyAccountRecord = {
    ...approved25Days,
    subscriptionExpiresAt: new Date(now + 10 * 86_400_000).toISOString(),
  };
  const step4 = evaluateCompanyAccessLock(approved10Days, now);
  assert.equal(step4.locked, false);
  assert.equal(step4.daysRemaining, 10);
  assert.equal(step4.needsRenewalSoon, true);
  assert.equal(isCompanyEligibleForRenewalReminder(approved10Days, now), true);

  // Once reminded for this cycle, do not send duplicate SMS
  const alreadyReminded: CompanyAccountRecord = {
    ...approved10Days,
    renewalReminderSentForExpiryIso: approved10Days.subscriptionExpiresAt,
  };
  assert.equal(isCompanyEligibleForRenewalReminder(alreadyReminded, now), false);

  // 5. Subscription expired -> locked (subscription_expired)
  const expired: CompanyAccountRecord = {
    ...approved25Days,
    subscriptionExpiresAt: new Date(now - 60_000).toISOString(),
  };
  const step5 = evaluateCompanyAccessLock(expired, now);
  assert.equal(step5.locked, true);
  assert.equal(step5.reason, 'subscription_expired');
  assert.equal(isCompanyEligibleForRenewalReminder(expired, now), false);

  // 6. Suspended -> locked (suspended)
  const suspended: CompanyAccountRecord = {
    ...approved25Days,
    approvalStatus: 'Suspended',
  };
  assert.equal(evaluateCompanyAccessLock(suspended, now).reason, 'suspended');
});

test('computeNextMonthlyExpiryIso and Moolre validators behave reliably', () => {
  const now = new Date('2026-12-01T00:00:00.000Z').getTime();

  // Early renewal preserves remaining 5 days + adds 30 days = 35 days
  const fiveDaysLeft = new Date(now + 5 * 86_400_000).toISOString();
  const extendedEarly = computeNextMonthlyExpiryIso(fiveDaysLeft, now);
  assert.equal(
    Math.round((new Date(extendedEarly).getTime() - now) / 86_400_000),
    35,
  );

  // Expired renewal resets to 30 days from now
  const past = new Date(now - 3 * 86_400_000).toISOString();
  const extendedExpired = computeNextMonthlyExpiryIso(past, now);
  assert.equal(
    Math.round((new Date(extendedExpired).getTime() - now) / 86_400_000),
    30,
  );

  assert.equal(normalizePhoneForMoolreGhana('+233 24 555 0190'), '0245550190');
  assert.equal(normalizePhoneForMoolreGhana('0541234567'), '0541234567');

  assert.equal(validateMoolreCheckoutInput({ channel: 'LINK' }).valid, true);
  assert.equal(validateMoolreCheckoutInput({ channel: 'MTN', payerPhone: '' }).valid, false);
  const momoCheck = validateMoolreCheckoutInput({ channel: 'MTN', payerPhone: '+233245550190' });
  assert.equal(momoCheck.valid, true);
  assert.equal(momoCheck.payerPhone, '0245550190');
});



