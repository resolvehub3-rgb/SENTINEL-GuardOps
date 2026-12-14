import 'dotenv/config';
import crypto from 'node:crypto';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import type {
  ActivityEvent,
  AnnouncementRecord,
  AttendanceRecord,
  AuditLogRecord,
  AuthUser,
  BillingInvoiceRecord,
  ClientRecord,
  CompanyAccountRecord,
  DutyScheduleRecord,
  GuardRecord,
  GuardShiftHistoryItem,
  IncidentRecord,
  LocationRecord,
  MaintenanceConfig,
  MaintenanceHistoryRecord,
  MoolrePaymentRecord,
  NotificationRecord,
  OccurrenceRecord,
  PlatformUserRecord,
  ShiftReportRecord,
  SmsTransactionRecord,
  SosAlertRecord,
  SupervisorRecord,
  SupportTicketRecord,
  SystemServiceHealthRecord,
} from '../src/types/guardops.ts';

export interface UserCredentialRecord extends AuthUser {
  passwordHash: string;
  activationToken?: string;
}

export interface GuardOpsDatabase {
  users: UserCredentialRecord[];
  clients: ClientRecord[];
  locations: LocationRecord[];
  supervisors: SupervisorRecord[];
  guards: GuardRecord[];
  schedules: DutyScheduleRecord[];
  attendance: AttendanceRecord[];
  occurrences: OccurrenceRecord[];
  incidents: IncidentRecord[];
  shiftReports: ShiftReportRecord[];
  activities: ActivityEvent[];
  announcements: AnnouncementRecord[];
  notifications: NotificationRecord[];
  companies: CompanyAccountRecord[];
  platformUsers: PlatformUserRecord[];
  invoices: BillingInvoiceRecord[];
  supportTickets: SupportTicketRecord[];
  auditLogs: AuditLogRecord[];
  systemHealth: SystemServiceHealthRecord[];
  guardShiftHistory: GuardShiftHistoryItem[];
  smsTransactions: SmsTransactionRecord[];
  sosAlerts: SosAlertRecord[];
  moolrePayments: MoolrePaymentRecord[];
  platformSettings: {
    superAdminPhone: string;
  };
  incidentSeries: {
    today: Array<{ label: string; current: number; previous: number }>;
    '7d': Array<{ label: string; current: number; previous: number }>;
    '30d': Array<{ label: string; current: number; previous: number }>;
  };
  billingMonthlySeries: Array<{ month: string; revenue: number }>;
  guardActiveShiftIso: Record<string, string | null>;
  companyFleetOnDutyOffset: number;
  supervisorFleetOffset: number;
  maintenance: MaintenanceConfig;
  maintenanceHistory: MaintenanceHistoryRecord[];
}

export function hashPassword(password: string): string {
  return crypto.createHash('sha256').update(password).digest('hex');
}

function createInitialDatabase(): GuardOpsDatabase {
  const users: UserCredentialRecord[] = [
    {
      id: 'usr-admin-1',
      name: 'Platform Super Admin',
      email: 'samteck@gmail.com',
      passwordHash: hashPassword('GoodGod1$'),
      role: 'admin',
      companyName: 'Samley Technologies',
      initials: 'SA',
      title: 'Platform Super Admin',
    },
  ];

  return {
    users,
    clients: [],
    locations: [],
    supervisors: [],
    guards: [],
    schedules: [],
    attendance: [],
    occurrences: [],
    incidents: [],
    shiftReports: [],
    activities: [],
    announcements: [],
    notifications: [],
    companies: [],
    platformUsers: [],
    invoices: [],
    supportTickets: [],
    auditLogs: [],
    systemHealth: [],
    guardShiftHistory: [],
    smsTransactions: [],
    sosAlerts: [],
    moolrePayments: [],
    platformSettings: {
      superAdminPhone: process.env.SUPER_ADMIN_PHONE?.trim() || '',
    },
    incidentSeries: {
      today: [],
      '7d': [],
      '30d': [],
    },
    billingMonthlySeries: [],
    guardActiveShiftIso: {},
    companyFleetOnDutyOffset: 0,
    supervisorFleetOffset: 0,
    maintenance: {
      enabled: false,
      title: 'System Under Scheduled Maintenance',
      message:
        'Sentinel GuardOps is undergoing scheduled maintenance to optimize operational services and database performance. Normal dashboard access will resume shortly.',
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
      contactNote:
        'For urgent field escalations during maintenance, contact your regional dispatch lead.',
      updatedAt: 'Never',
      updatedBy: 'System Default',
    },
    maintenanceHistory: [],
  };
}

const supabaseUrl =
  process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
const supabaseKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  '';

function initSupabaseClient(): SupabaseClient | null {
  if (!supabaseUrl || !supabaseKey || !/^https?:\/\//i.test(supabaseUrl)) {
    return null;
  }
  try {
    return createClient(supabaseUrl, supabaseKey);
  } catch {
    return null;
  }
}

const supabase: SupabaseClient | null = initSupabaseClient();

function formatSupabaseError(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as { message: unknown }).message);
  }
  return String(err);
}

interface StateSnapshot {
  data: GuardOpsDatabase;
  version: number;
}

// Set to false once we learn the guardops_state.version column is missing
// (i.e. supabase/vercel_migration.sql has not been run yet). We then fall
// back to last-write-wins persistence so the app keeps working.
let casSupported = true;

function hydrateState(
  parsed: Partial<GuardOpsDatabase>,
  fallback: GuardOpsDatabase,
): GuardOpsDatabase {
  const cleanAvatar = (val: string | undefined) =>
    val && val.startsWith('/src/assets/images/avatar_') ? '' : (val ?? '');
  return {
    ...fallback,
    ...parsed,
    users: (parsed.users ?? fallback.users).map((u) => ({
      ...u,
      avatar: u.avatar ? cleanAvatar(u.avatar) : u.avatar,
    })),
    supervisors: (parsed.supervisors ?? []).map((s) => ({
      ...s,
      avatar: cleanAvatar(s.avatar),
    })),
    guards: (parsed.guards ?? []).map((g) => ({
      ...g,
      avatar: cleanAvatar(g.avatar),
    })),
    shiftReports: (parsed.shiftReports ?? []).map((r) => ({
      ...r,
      guardAvatar: cleanAvatar(r.guardAvatar),
    })),
    auditLogs: (parsed.auditLogs ?? []).map((a) => ({
      ...a,
      ipAddress: a.ipAddress === '10.24.18.9' ? 'recorded' : a.ipAddress,
    })),
    maintenance: parsed.maintenance
      ? {
          ...fallback.maintenance,
          ...parsed.maintenance,
          affectedScopes: {
            ...fallback.maintenance.affectedScopes,
            ...(parsed.maintenance.affectedScopes ?? {}),
          },
        }
      : fallback.maintenance,
    maintenanceHistory: parsed.maintenanceHistory ?? fallback.maintenanceHistory,
    smsTransactions: parsed.smsTransactions ?? fallback.smsTransactions,
    sosAlerts: parsed.sosAlerts ?? fallback.sosAlerts,
    moolrePayments: parsed.moolrePayments ?? fallback.moolrePayments,
    platformSettings: {
      superAdminPhone:
        parsed.platformSettings?.superAdminPhone?.trim() ||
        process.env.SUPER_ADMIN_PHONE?.trim() ||
        '',
    },
  };
}

async function fetchStateRow(): Promise<StateSnapshot | null> {
  if (!supabase) return null;
  const client: SupabaseClient = supabase;

  const run = async (): Promise<{ data: Record<string, unknown> | null; error: unknown }> => {
    const { data, error } = await client
      .from('guardops_state')
      .select(casSupported ? 'data, version' : 'data')
      .eq('id', 'main')
      .maybeSingle();
    return { data: data as Record<string, unknown> | null, error };
  };

  let result = await run();
  if (result.error && casSupported) {
    const message = String(
      (result.error as { message?: string })?.message ?? result.error,
    );
    if (message.includes('version')) {
      casSupported = false;
      console.warn(
        'guardops_state.version column is missing — run supabase/vercel_migration.sql in the Supabase SQL editor. Falling back to last-write-wins persistence.',
      );
      result = await run();
    }
  }
  if (result.error) throw result.error;
  if (!result.data) return null;
  return {
    data: hydrateState(
      (result.data.data ?? {}) as Partial<GuardOpsDatabase>,
      createInitialDatabase(),
    ),
    version: Number(result.data.version ?? 0),
  };
}

async function loadInitialDatabase(): Promise<StateSnapshot> {
  const fallback = createInitialDatabase();
  if (!supabase) {
    console.warn('Supabase is not configured. Using empty in-memory store.');
    return { data: fallback, version: 0 };
  }

  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error('Supabase connection timed out')), 3000);
    });

    const snapshot = await Promise.race([fetchStateRow(), timeoutPromise]);
    if (snapshot) return snapshot;

    // Seed the remote database with the initial super-admin state.
    const seedRow: Record<string, unknown> = {
      id: 'main',
      data: fallback,
      updated_at: new Date().toISOString(),
    };
    if (casSupported) seedRow.version = 0;
    const { error: insertError } = await Promise.race([
      supabase.from('guardops_state').upsert(seedRow),
      timeoutPromise,
    ]);

    if (insertError) throw insertError;
    return { data: fallback, version: 0 };
  } catch (err) {
    console.warn(
      'Supabase unavailable, using empty in-memory store:',
      formatSupabaseError(err),
    );
    return { data: fallback, version: 0 };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class DatabaseStore {
  private data: GuardOpsDatabase;
  private initialized = false;
  private version = 0;
  private pending: Array<(db: GuardOpsDatabase) => unknown> = [];
  private flushPromise: Promise<void> | null = null;

  constructor(initial: GuardOpsDatabase) {
    this.data = initial;
  }

  public async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    const snapshot = await loadInitialDatabase();
    this.data = snapshot.data;
    this.version = snapshot.version;
  }

  public read(): GuardOpsDatabase {
    return this.data;
  }

  // Flush pending local mutations, then re-read the shared state document so
  // this instance sees writes made by other serverless function instances.
  public async refresh(): Promise<void> {
    if (!supabase) return;
    try {
      await this.ensureFlushed();
      const snapshot = await fetchStateRow();
      if (!snapshot) return;
      if (casSupported ? snapshot.version > this.version : true) {
        this.data = snapshot.data;
        this.version = snapshot.version;
      }
    } catch (err) {
      console.warn('State refresh failed:', formatSupabaseError(err));
    }
  }

  // Synchronous on purpose: mutations apply to the in-memory document right
  // away (callers read the result immediately) and are queued for an
  // optimistic-concurrency (CAS) write to Supabase.
  public mutate<T>(fn: (db: GuardOpsDatabase) => T): T {
    const result = fn(this.data);
    this.pending.push(fn);
    this.scheduleFlush();
    return result;
  }

  private scheduleFlush(): void {
    if (!supabase || this.flushPromise) return;
    this.flushPromise = this.flushLoop()
      .catch((err) => {
        console.warn('State flush failed:', formatSupabaseError(err));
      })
      .finally(() => {
        this.flushPromise = null;
      });
  }

  private async ensureFlushed(): Promise<void> {
    if (!this.flushPromise && this.pending.length > 0) {
      this.scheduleFlush();
    }
    while (this.flushPromise) {
      await this.flushPromise;
    }
  }

  private async flushLoop(): Promise<void> {
    if (!supabase) {
      this.pending = [];
      return;
    }
    let failures = 0;
    while (this.pending.length > 0) {
      const batch = this.pending.splice(0, this.pending.length);
      let committed = false;
      while (!committed) {
        try {
          const snapshot = await fetchStateRow();
          const base = snapshot ? snapshot.data : this.data;
          const baseVersion = snapshot ? snapshot.version : 0;
          const merged = structuredClone(base);
          for (const fn of batch) fn(merged);

          if (snapshot && casSupported) {
            const { data: updated, error } = await supabase
              .from('guardops_state')
              .update({
                data: merged,
                updated_at: new Date().toISOString(),
                version: baseVersion + 1,
              })
              .eq('id', 'main')
              .eq('version', baseVersion)
              .select('id');
            if (error) throw error;
            if (!updated || updated.length === 0) {
              // Another instance committed first — refetch and reapply.
              failures += 1;
              if (failures > 8) {
                this.pending.unshift(...batch);
                console.warn(
                  'State save conflict limit reached; will retry on next request.',
                );
                return;
              }
              continue;
            }
            this.version = baseVersion + 1;
          } else {
            const { error } = await supabase
              .from('guardops_state')
              .upsert({
                id: 'main',
                data: merged,
                updated_at: new Date().toISOString(),
              });
            if (error) throw error;
          }

          failures = 0;
          committed = true;
          if (this.pending.length === 0) {
            // Adopt the merged snapshot; it may include other instances' writes.
            this.data = merged;
          }
        } catch (err) {
          failures += 1;
          if (failures > 3) {
            this.pending.unshift(...batch);
            console.warn(
              'State persistence failed; will retry on next request:',
              formatSupabaseError(err),
            );
            return;
          }
          await sleep(50 * failures);
        }
      }
    }
  }

  public sanitizeUser(user: UserCredentialRecord): AuthUser {
    const { passwordHash: _ignoredHash, activationToken: _ignoredToken, ...safe } = user;
    return safe;
  }

  public findUserByEmail(email: string): UserCredentialRecord | undefined {
    return this.data.users.find((u) => u.email.toLowerCase() === email.trim().toLowerCase());
  }

  public findUserByIdentifier(identifier: string): UserCredentialRecord | undefined {
    const normalized = identifier.trim().toLowerCase();
    if (!normalized) return undefined;
    return this.data.users.find(
      (u) =>
        u.email.toLowerCase() === normalized ||
        (u.employeeId && u.employeeId.toLowerCase() === normalized),
    );
  }

  public findUserByActivationToken(token: string): UserCredentialRecord | undefined {
    const trimmed = token.trim();
    if (!trimmed) return undefined;
    return this.data.users.find((u) => u.activationToken === trimmed);
  }

  public findUserById(id: string): UserCredentialRecord | undefined {
    return this.data.users.find((u) => u.id === id);
  }
}

export const dbStore = new DatabaseStore(createInitialDatabase());
export { supabase };
