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
  NotificationRecord,
  OccurrenceRecord,
  PlatformUserRecord,
  ShiftReportRecord,
  SupervisorRecord,
  SupportTicketRecord,
  SystemServiceHealthRecord,
  UserRole,
} from '../src/types/guardops.ts';

export interface UserCredentialRecord extends AuthUser {
  passwordHash: string;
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
let supabaseAvailable = Boolean(supabase);

function formatSupabaseError(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as { message: unknown }).message);
  }
  return String(err);
}

async function loadInitialDatabase(): Promise<GuardOpsDatabase> {
  const fallback = createInitialDatabase();
  if (!supabase) {
    console.warn('Supabase is not configured. Using in-memory seed data.');
    return fallback;
  }

  try {
    const { data, error } = await supabase
      .from('guardops_state')
      .select('data')
      .eq('id', 'main')
      .maybeSingle();

    if (error) throw error;

    if (data?.data) {
      const parsed = data.data as Partial<GuardOpsDatabase>;
      return {
        ...fallback,
        ...parsed,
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
        maintenanceHistory:
          parsed.maintenanceHistory ?? fallback.maintenanceHistory,
      };
    }

    // Seed the remote database with the initial super-admin state.
    const { error: insertError } = await supabase
      .from('guardops_state')
      .upsert({ id: 'main', data: fallback, updated_at: new Date().toISOString() });

    if (insertError) throw insertError;
    return fallback;
  } catch (err) {
    supabaseAvailable = false;
    console.warn(
      'Supabase unavailable, using in-memory seed data:',
      formatSupabaseError(err),
    );
    return fallback;
  }
}

const loadedData = await loadInitialDatabase();

class DatabaseStore {
  private data: GuardOpsDatabase;

  constructor(initial: GuardOpsDatabase) {
    this.data = initial;
  }

  public read(): GuardOpsDatabase {
    return this.data;
  }

  public mutate<T>(fn: (db: GuardOpsDatabase) => T): T {
    const result = fn(this.data);
    this.save(this.data);
    return result;
  }

  private save(snapshot: GuardOpsDatabase): void {
    if (!supabase || !supabaseAvailable) return;
    void Promise.resolve(
      supabase
        .from('guardops_state')
        .upsert({ id: 'main', data: snapshot, updated_at: new Date().toISOString() }),
    ).then(
      ({ error }) => {
        if (error) {
          supabaseAvailable = false;
          console.warn(
            'Supabase persistence disabled, using in-memory state:',
            formatSupabaseError(error),
          );
        }
      },
      (err) => {
        supabaseAvailable = false;
        console.warn(
          'Supabase persistence disabled, using in-memory state:',
          formatSupabaseError(err),
        );
      },
    );
  }

  public sanitizeUser(user: UserCredentialRecord): AuthUser {
    const { passwordHash: _ignored, ...safe } = user;
    return safe;
  }

  public findUserByEmail(email: string): UserCredentialRecord | undefined {
    return this.data.users.find((u) => u.email.toLowerCase() === email.trim().toLowerCase());
  }

  public findUserByRole(role: UserRole): UserCredentialRecord | undefined {
    return this.data.users.find((u) => u.role === role);
  }

  public findUserById(id: string): UserCredentialRecord | undefined {
    return this.data.users.find((u) => u.id === id);
  }
}

export const dbStore = new DatabaseStore(loadedData);
export { supabase };
