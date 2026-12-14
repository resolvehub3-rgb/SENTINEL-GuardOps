import type {
  AuthUser,
  BillingInvoiceRecord,
  CompanyAccessEvaluation,
  CompanyAccountRecord,
  MoolrePaymentChannel,
  MoolrePaymentRecord,
  SmsTransactionRecord,
} from '../types/guardops';

const TOKEN_STORAGE_KEY = 'guardops_auth_token';

export class ApiError extends Error {
  status: number;
  code?: string;
  details?: Record<string, unknown>;

  constructor(
    message: string,
    status: number,
    code?: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function getStoredToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage restriction
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    let code: string | undefined;
    let details: Record<string, unknown> | undefined;
    try {
      const payload = (await response.json()) as Record<string, unknown>;
      if (typeof payload.error === 'string' && payload.error) {
        message = payload.error;
      }
      if (typeof payload.code === 'string') {
        code = payload.code;
      }
      details = payload;
    } catch {
      // ignore non-json error
    }
    throw new ApiError(message, response.status, code, details);
  }

  return (await response.json()) as T;
}

export interface ActivationAccountInfo {
  valid: boolean;
  account: {
    name: string;
    email: string;
    employeeId?: string;
    role: AuthUser['role'];
    companyName?: string;
    title: string;
  };
}

export interface SetupPasswordPayload {
  token: string;
  password: string;
  confirmPassword: string;
}

export interface CompanyBillingSummary {
  companyProfile: CompanyAccountRecord | null;
  accessLock: CompanyAccessEvaluation;
  moolreConfigured: boolean;
  monthlyFeeGhs: number;
  invoices: BillingInvoiceRecord[];
  moolrePayments: MoolrePaymentRecord[];
}

export interface MoolreCheckoutResponse {
  payment: MoolrePaymentRecord;
  invoice: BillingInvoiceRecord;
  paymentLinkUrl?: string;
  message: string;
  settled: boolean;
  accessLock: CompanyAccessEvaluation;
}

export interface MoolreVerifyResponse {
  paid: boolean;
  status: 'Paid' | 'Pending' | 'Failed';
  message?: string;
  payment?: MoolrePaymentRecord;
  invoice?: BillingInvoiceRecord | null;
  company?: CompanyAccountRecord | null;
  adminSmsDispatch?: SmsTransactionRecord;
  accessLock?: CompanyAccessEvaluation;
}

export const billingApi = {
  getSummary: () => apiRequest<CompanyBillingSummary>('/api/company/billing/summary'),
  initiateMoolreCheckout: (payload: {
    channel: MoolrePaymentChannel;
    payerPhone?: string;
  }) =>
    apiRequest<MoolreCheckoutResponse>('/api/company/billing/moolre/checkout', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  verifyMoolrePayment: (externalRef: string) =>
    apiRequest<MoolreVerifyResponse>('/api/company/billing/moolre/verify', {
      method: 'POST',
      body: JSON.stringify({ externalRef }),
    }),
};

export const authApi = {
  login: (email: string, password: string) =>
    apiRequest<{ user: AuthUser; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  getActivationInfo: (token: string) =>
    apiRequest<ActivationAccountInfo>(
      `/api/auth/activation-info?token=${encodeURIComponent(token)}`,
    ),
  setupPassword: (payload: SetupPasswordPayload) =>
    apiRequest<{ user: AuthUser; token: string }>('/api/auth/setup-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  changePassword: (payload: {
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
  }) =>
    apiRequest<{ ok: boolean; message: string }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  registerCompany: (payload: {
    companyName: string;
    contactName: string;
    email: string;
    password: string;
    phone?: string;
  }) =>
    apiRequest<{
      user: AuthUser;
      company: CompanyAccountRecord;
      accessLock: CompanyAccessEvaluation;
      token: string;
    }>('/api/auth/register-company', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  me: async () => {
    const res = await apiRequest<{ authenticated: boolean; user: AuthUser | null }>('/api/auth/session');
    if (!res.authenticated || !res.user) {
      throw new Error('Not authenticated');
    }
    return { user: res.user };
  },
  logout: () => apiRequest<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
};
