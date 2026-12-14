import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import { dbStore, hashPassword } from './server/database.ts';
import {
  MONTHLY_SUBSCRIPTION_FEE_GHS,
  computeAdminMetrics,
  computeCompanyMetrics,
  computeNextMonthlyExpiryIso,
  computeSupervisorMetrics,
  evaluateCompanyAccessLock,
  filterOnDutyGuardsForLiveMap,
  isCompanyEligibleForRenewalReminder,
  isValidSmsPhoneNumber,
  normalizePhoneForSms,
  resolveShiftWindow,
  sanitizeSosNote,
  sortSosAlertsByUrgency,
  validateClientOnboardingInput,
  validateCompanyRegistrationInput,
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
} from './src/utils/operations.ts';
import type {
  AuthUser,
  BillingInvoiceRecord,
  ClientRecord,
  CompanyAccountRecord,
  GuardRecord,
  IncidentRecord,
  LocationRecord,
  MaintenanceConfig,
  MoolrePaymentRecord,
  OccurrenceRecord,
  ShiftReportRecord,
  SmsCategory,
  SmsDispatchStatus,
  SmsRecipientRole,
  SmsTransactionRecord,
  SosAlertRecord,
  SupervisorRecord,
  UserRole,
} from './src/types/guardops.ts';

interface SessionRecord {
  token: string;
  userId: string;
  role: UserRole;
  createdAt: number;
}

const sessions = new Map<string, SessionRecord>();
const SESSION_COOKIE = 'guardops_session';

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const key = part.slice(0, idx).trim();
      const val = decodeURIComponent(part.slice(idx + 1).trim());
      result[key] = val;
    }
  }
  return result;
}

function getTokenFromRequest(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE] ?? null;
}

function createSessionForUser(user: AuthUser, res: Response): string {
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, {
    token,
    userId: user.id,
    role: user.role,
    createdAt: Date.now(),
  });
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 1000 * 60 * 60 * 12,
  });
  return token;
}

function resolveClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  const raw = Array.isArray(forwarded)
    ? forwarded[0]
    : typeof forwarded === 'string'
      ? forwarded.split(',')[0]
      : '';
  const candidate = (raw || req.ip || req.socket.remoteAddress || '').trim();
  if (!candidate) return 'unknown';
  return candidate.startsWith('::ffff:') ? candidate.slice(7) : candidate;
}

interface AuthedRequest extends Request {
  authUser?: AuthUser;
  sessionToken?: string;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = getTokenFromRequest(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const session = sessions.get(token);
  if (!session) {
    res.status(401).json({ error: 'Session expired or invalid' });
    return;
  }
  const userRecord = dbStore.findUserById(session.userId);
  if (!userRecord) {
    res.status(401).json({ error: 'Account not found' });
    return;
  }
  req.authUser = dbStore.sanitizeUser(userRecord);
  req.sessionToken = token;
  next();
}

function requireRole(allowed: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!allowed.includes(req.authUser.role)) {
      res.status(403).json({ error: 'Insufficient permissions for this operational role' });
      return;
    }
    next();
  };
}

function getCompanyAccessForUser(user: AuthUser) {
  if (user.role === 'admin') {
    return {
      locked: false,
      reason: null,
      title: 'Super Admin',
      message: 'Platform administration access.',
      daysRemaining: null,
      expiresAtIso: null,
      needsRenewalSoon: false,
    };
  }
  const db = dbStore.read();
  const comp = db.companies.find((c) => c.id === user.companyId) ?? null;
  return evaluateCompanyAccessLock(comp);
}

function requireActiveCompanySubscription(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): void {
  if (!req.authUser) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (req.authUser.role === 'admin') {
    next();
    return;
  }
  const accessLock = getCompanyAccessForUser(req.authUser);
  if (accessLock.locked) {
    res.status(402).json({
      error: accessLock.message,
      code: 'SUBSCRIPTION_LOCKED',
      lockReason: accessLock.reason,
      accessLock,
    });
    return;
  }
  next();
}

function parseCoordinatePair(
  rawLat: unknown,
  rawLng: unknown,
): { latitude: number; longitude: number } | null {
  const latitude = typeof rawLat === 'number' ? rawLat : Number(rawLat);
  const longitude = typeof rawLng === 'number' ? rawLng : Number(rawLng);
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return null;
  }
  return { latitude, longitude };
}

async function geocodeAddress(
  address: string,
): Promise<{ latitude: number; longitude: number; formattedAddress?: string } | null> {
  const apiKey = process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY;
  const trimmed = address.trim();
  if (!apiKey || trimmed.length < 3) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    const params = new URLSearchParams({
      regionCode: 'gh',
      'locationBias.rectangle.low.latitude': '4.65',
      'locationBias.rectangle.low.longitude': '-3.35',
      'locationBias.rectangle.high.latitude': '11.25',
      'locationBias.rectangle.high.longitude': '1.30',
    });
    const url = `https://geocode.googleapis.com/v4/geocode/address/${encodeURIComponent(trimmed)}?${params.toString()}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'results.placeId,results.location,results.formattedAddress',
        'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      if (response.status === 429) {
        console.warn('Geocoding API quota exceeded (429); skipping server geocode.');
      }
      return null;
    }
    const payload = (await response.json()) as {
      results?: Array<{
        location?: { latitude?: number; longitude?: number };
        formattedAddress?: string;
      }>;
    };
    const first = payload.results?.[0];
    const coords = parseCoordinatePair(first?.location?.latitude, first?.location?.longitude);
    if (!coords) return null;
    return {
      latitude: coords.latitude,
      longitude: coords.longitude,
      formattedAddress: first?.formattedAddress,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

async function startServer(): Promise<void> {
  await dbStore.init();
  const app = express();
  app.use(
    express.json({
      limit: '4mb',
      verify: (req, _res, buf) => {
        (req as RawBodyRequest).rawBody = buf;
      },
    }),
  );

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  function broadcastEvent(event: string, payload: unknown): void {
    const message = JSON.stringify({ event, payload, timestamp: new Date().toISOString() });
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(message);
      }
    }
  }

  function generateActivationToken(): string {
    return crypto.randomBytes(16).toString('hex');
  }

  function makeUserInitials(fullName: string): string {
    return (
      fullName
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() ?? '')
        .join('') || 'SG'
    );
  }

  function resolveAppBaseUrl(req: Request): string {
    if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, '');
    const host = req.get('host');
    const proto = req.headers['x-forwarded-proto'] ? String(req.headers['x-forwarded-proto']).split(',')[0] : req.protocol;
    if (host) return `${proto || 'https'}://${host}`;
    return '';
  }

  function resolveAppLoginUrl(req: Request): string {
    const base = resolveAppBaseUrl(req);
    return base ? `${base}/login` : '/login';
  }

  function resolveActivationUrl(req: Request, token: string): string {
    const base = resolveAppBaseUrl(req);
    return base ? `${base}/activate?token=${token}` : `/activate?token=${token}`;
  }

  function enrichGuardForCompany(
    db: ReturnType<typeof dbStore.read>,
    guard: GuardRecord,
  ): GuardRecord {
    const user = db.users.find((u) => u.id === guard.id);
    const setupRequired = Boolean(user?.passwordSetupRequired);
    return {
      ...guard,
      email: guard.email ?? user?.email,
      passwordSetupRequired: setupRequired,
      activationPath:
        setupRequired && user?.activationToken
          ? `/activate?token=${user.activationToken}`
          : undefined,
    };
  }

  function enrichSupervisorForCompany(
    db: ReturnType<typeof dbStore.read>,
    supervisor: SupervisorRecord,
  ): SupervisorRecord {
    const user = db.users.find((u) => u.id === supervisor.id);
    const setupRequired = Boolean(user?.passwordSetupRequired);
    return {
      ...supervisor,
      passwordSetupRequired: setupRequired,
      activationPath:
        setupRequired && user?.activationToken
          ? `/activate?token=${user.activationToken}`
          : undefined,
    };
  }

  async function dispatchRealTimeSms(params: {
    companyId: string;
    recipientName: string;
    recipientRole: SmsRecipientRole;
    to: string;
    category: SmsCategory;
    message: string;
    messagePreview?: string;
    bypassCreditLimit?: boolean;
  }): Promise<SmsTransactionRecord> {
    const normalizedPhone = normalizePhoneForSms(params.to);
    const mode: 'sandbox' | 'live' =
      (process.env.SASUSYNC_MODE || 'sandbox').toLowerCase() === 'live' ? 'live' : 'sandbox';
    const baseUrl = (process.env.SASUSYNC_BASE_URL || 'https://sms.sasusync.com').replace(/\/$/, '');
    const apiKey = process.env.SASUSYNC_API_KEY?.trim();
    const senderId = process.env.SASUSYNC_SENDER_ID?.trim();
    const preview = params.messagePreview ?? params.message;
    const nowIso = new Date().toISOString();

    let status: SmsDispatchStatus = 'failed';
    let taskId: string | undefined;
    let errorReason: string | undefined;

    if (!isValidSmsPhoneNumber(normalizedPhone)) {
      errorReason = 'Invalid or missing recipient phone number.';
    } else {
      const comp = dbStore.read().companies.find((c) => c.id === params.companyId);
      if (
        !params.bypassCreditLimit &&
        comp &&
        comp.smsCreditsLimit > 0 &&
        comp.smsCreditsUsed >= comp.smsCreditsLimit
      ) {
        errorReason = 'Company monthly SMS credit limit reached.';
      } else if (!apiKey || !senderId) {
        status = 'not_configured';
        errorReason = 'Set SASUSYNC_API_KEY and SASUSYNC_SENDER_ID in server secrets to deliver live SMS.';
      } else {
        const endpoint =
          mode === 'live' ? `${baseUrl}/api/v1/send` : `${baseUrl}/smssandbox/v1/send`;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 6000);
        try {
          const providerRes = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'X-API-Key': apiKey,
              'Content-Type': 'application/json',
              'Idempotency-Key': crypto.randomUUID(),
            },
            body: JSON.stringify({
              sender: senderId,
              recipients: [normalizedPhone],
              message: params.message,
            }),
            signal: controller.signal,
          });
          const rawText = await providerRes.text();
          let parsed: Record<string, unknown> = {};
          try {
            parsed = JSON.parse(rawText) as Record<string, unknown>;
          } catch {
            parsed = { raw: rawText };
          }
          const dataObj =
            parsed.data && typeof parsed.data === 'object'
              ? (parsed.data as Record<string, unknown>)
              : undefined;
          const rawTaskId = dataObj?.task_id ?? dataObj?.job_id;
          if (rawTaskId) taskId = String(rawTaskId);

          if (!providerRes.ok) {
            status = 'failed';
            errorReason = String(
              parsed.detail || parsed.message || parsed.error || `SasuSync HTTP ${providerRes.status}`,
            );
          } else if (parsed.queued) {
            status = 'queued';
          } else if (parsed.success !== false) {
            status = 'sent';
          } else {
            status = 'failed';
            errorReason = String(parsed.message || parsed.error || 'SMS rejected by gateway');
          }
        } catch (err) {
          status = 'failed';
          errorReason = err instanceof Error ? err.message : 'Unable to reach SMS gateway';
        } finally {
          clearTimeout(timeout);
        }
      }
    }

    const tx: SmsTransactionRecord = {
      id: `sms-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      companyId: params.companyId,
      recipientName: params.recipientName,
      recipientRole: params.recipientRole,
      recipientPhone: normalizedPhone || params.to,
      category: params.category,
      messagePreview: preview,
      status,
      mode,
      taskId,
      errorReason,
      createdAt: nowIso,
    };

    dbStore.mutate((db) => {
      db.smsTransactions.unshift(tx);
      db.smsTransactions = db.smsTransactions.slice(0, 200);

      if ((status === 'sent' || status === 'queued') && !params.bypassCreditLimit) {
        const comp = db.companies.find((c) => c.id === params.companyId);
        if (comp) {
          comp.smsCreditsUsed += 1;
        }
      }

      db.activities.unshift({
        id: `act-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        companyId: params.companyId === 'platform' ? undefined : params.companyId,
        scope: params.companyId === 'platform' ? 'admin' : 'company',
        type: 'assignment',
        message:
          status === 'sent' || status === 'queued'
            ? `Real-time SMS ${status} to ${params.recipientName} (${tx.recipientPhone})`
            : status === 'not_configured'
              ? `SMS queued pending SasuSync keys for ${params.recipientName} (${tx.recipientPhone})`
              : `SMS delivery failed for ${params.recipientName} (${tx.recipientPhone})`,
        timeAgo: 'Just now',
        createdAt: nowIso,
        statusLabel:
          status === 'sent'
            ? 'SMS Sent'
            : status === 'queued'
              ? 'SMS Queued'
              : status === 'not_configured'
                ? 'SMS Config Needed'
                : 'SMS Failed',
        tone:
          status === 'sent' || status === 'queued'
            ? 'emerald'
            : status === 'not_configured'
              ? 'amber'
              : 'red',
      });
    });

    broadcastEvent('sms:dispatched', tx);
    return tx;
  }

  function getMoolreEnvConfig() {
    const baseUrl = (process.env.MOOLRE_BASE_URL || 'https://api.moolre.com').replace(/\/$/, '');
    const apiUser = process.env.MOOLRE_API_USER?.trim() || '';
    const apiPubKey = process.env.MOOLRE_API_PUBKEY?.trim() || '';
    const apiKey = process.env.MOOLRE_API_KEY?.trim() || '';
    const accountNumber = process.env.MOOLRE_ACCOUNT_NUMBER?.trim() || '';
    const webhookSecret = process.env.MOOLRE_WEBHOOK_SECRET?.trim() || '';
    const configured = Boolean(apiUser && apiPubKey && apiKey && accountNumber);
    return {
      baseUrl,
      apiUser,
      apiPubKey,
      apiKey,
      accountNumber,
      webhookSecret,
      configured,
    };
  }

  function resolveSuperAdminNotificationPhone(): string {
    const dbPhone = dbStore.read().platformSettings?.superAdminPhone?.trim() || '';
    const envPhone = process.env.SUPER_ADMIN_PHONE?.trim() || '';
    return dbPhone || envPhone;
  }

  function verifyMoolreSignature(rawBody: Buffer | undefined, signatureHeader: string | undefined, secret: string): boolean {
    if (!secret) return true;
    if (!rawBody || !signatureHeader) return false;
    const expectedHex = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    const provided = signatureHeader.trim().replace(/^sha256=/i, '');
    const a = Buffer.from(expectedHex, 'utf8');
    const b = Buffer.from(provided, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  async function queryMoolreTransactionStatus(externalRef: string): Promise<{
    ok: boolean;
    txstatus: number | null;
    transactionId?: string;
    amount?: number;
    rawMessage?: string;
  }> {
    const cfg = getMoolreEnvConfig();
    if (!cfg.apiUser || !cfg.apiKey || !cfg.accountNumber) {
      return { ok: false, txstatus: null, rawMessage: 'Moolre API credentials are not configured.' };
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(`${cfg.baseUrl}/open/transact/status`, {
        method: 'POST',
        headers: {
          'X-API-USER': cfg.apiUser,
          'X-API-KEY': cfg.apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          type: 1,
          idtype: 1,
          id: externalRef,
          accountnumber: cfg.accountNumber,
        }),
        signal: controller.signal,
      });
      const text = await response.text();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = { raw: text };
      }
      const dataObj =
        parsed.data && typeof parsed.data === 'object'
          ? (parsed.data as Record<string, unknown>)
          : parsed;
      const rawTxStatus = dataObj.txstatus;
      const txstatus = typeof rawTxStatus === 'number' ? rawTxStatus : Number(rawTxStatus);
      const amountVal = Number(dataObj.amount ?? dataObj.value);
      return {
        ok: response.ok,
        txstatus: Number.isFinite(txstatus) ? txstatus : null,
        transactionId: dataObj.transactionid ? String(dataObj.transactionid) : undefined,
        amount: Number.isFinite(amountVal) ? amountVal : undefined,
        rawMessage: typeof parsed.message === 'string' ? parsed.message : undefined,
      };
    } catch (err) {
      return {
        ok: false,
        txstatus: null,
        rawMessage: err instanceof Error ? err.message : 'Unable to reach Moolre status endpoint',
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  async function settleConfirmedMoolrePayment(params: {
    externalRef: string;
    moolreTransactionId?: string;
    paidAmount?: number;
  }): Promise<{
    alreadyProcessed: boolean;
    payment: MoolrePaymentRecord;
    company: CompanyAccountRecord;
    invoice: BillingInvoiceRecord | null;
    adminSmsDispatch?: SmsTransactionRecord;
  } | null> {
    const nowIso = new Date().toISOString();
    const result = dbStore.mutate((db) => {
      const payment = db.moolrePayments.find((p) => p.externalRef === params.externalRef);
      if (!payment) return null;
      const comp = db.companies.find((c) => c.id === payment.companyId);
      if (!comp) return null;
      const inv = db.invoices.find((i) => i.id === payment.invoiceId) ?? null;

      if (payment.status === 'Paid') {
        return { alreadyProcessed: true, payment, company: comp, invoice: inv };
      }

      payment.status = 'Paid';
      payment.paidAt = nowIso;
      if (params.moolreTransactionId) {
        payment.moolreTransactionId = params.moolreTransactionId;
      }

      if (inv) {
        inv.status = 'Paid';
        inv.paidAt = nowIso;
      }

      comp.paymentStatus = 'Paid';
      comp.latestPaymentRef = payment.externalRef;
      comp.latestPaymentProvider = 'Moolre';
      comp.latestPaymentChannel = payment.channel;
      comp.latestPaymentAmount = params.paidAmount ?? payment.amount;
      comp.latestPaymentPaidAt = nowIso;
      comp.monthlyFee = MONTHLY_SUBSCRIPTION_FEE_GHS;

      // CRITICAL: Do NOT auto-approve newly registered companies after payment.
      // Only extend subscription cycle automatically if the company is ALREADY approved (monthly renewal).
      if (comp.approvalStatus === 'Approved') {
        comp.subscriptionStatus = 'Active';
        comp.subscriptionExpiresAt = computeNextMonthlyExpiryIso(comp.subscriptionExpiresAt);
        comp.renewalReminderSentForExpiryIso = undefined;
      }

      db.activities.unshift({
        id: `act-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        companyId: comp.id,
        scope: 'admin',
        type: 'billing',
        message:
          comp.approvalStatus === 'Approved'
            ? `Moolre renewal payment confirmed for ${comp.name} (GH₵${payment.amount} · Ref: ${payment.externalRef})`
            : `Moolre registration payment received for ${comp.name} (GH₵${payment.amount} · Ref: ${payment.externalRef}) — awaiting Super-Admin verification`,
        timeAgo: 'Just now',
        createdAt: nowIso,
        statusLabel: comp.approvalStatus === 'Approved' ? 'Renewed' : 'Verify & Approve',
        tone: comp.approvalStatus === 'Approved' ? 'emerald' : 'amber',
      });

      db.notifications.unshift({
        id: `not-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        roleTarget: 'admin',
        title:
          comp.approvalStatus === 'Approved'
            ? `Monthly Renewal Paid — ${comp.name}`
            : `New Payment Needs Verification — ${comp.name}`,
        message:
          comp.approvalStatus === 'Approved'
            ? `${comp.name} renewed GH₵${payment.amount} via Moolre (${payment.externalRef}).`
            : `${comp.name} paid GH₵${payment.amount} via Moolre (${payment.externalRef}). Review and approve their account to send their dashboard access SMS.`,
        timeAgo: 'Just now',
        read: false,
        tone: comp.approvalStatus === 'Approved' ? 'success' : 'warning',
      });

      return { alreadyProcessed: false, payment, company: comp, invoice: inv };
    });

    if (!result) return null;

    let adminSmsDispatch: SmsTransactionRecord | undefined;
    if (!result.alreadyProcessed) {
      const adminPhone = resolveSuperAdminNotificationPhone();
      const smsMsg =
        result.company.approvalStatus === 'Approved'
          ? `Sentinel GuardOps: ${result.company.name} completed GH₵${result.payment.amount} monthly Moolre renewal (Ref: ${result.payment.externalRef}).`
          : `Sentinel GuardOps Payment Alert: ${result.company.name} paid GH₵${result.payment.amount} via Moolre (Ref: ${result.payment.externalRef}). Open Super-Admin to verify and approve this company.`;

      if (adminPhone && isValidSmsPhoneNumber(adminPhone)) {
        adminSmsDispatch = await dispatchRealTimeSms({
          companyId: 'platform',
          recipientName: 'Super Admin',
          recipientRole: 'admin',
          to: adminPhone,
          category: 'super_admin_payment_alert',
          message: smsMsg,
          messagePreview: smsMsg,
          bypassCreditLimit: true,
        });
        dbStore.mutate((db) => {
          const p = db.moolrePayments.find((item) => item.externalRef === result.payment.externalRef);
          if (p) p.superAdminNotifiedAt = new Date().toISOString();
        });
      }

      if (result.invoice) {
        broadcastEvent('billing:updated', result.invoice);
      }
      broadcastEvent('company:updated', result.company);
    }

    return { ...result, adminSmsDispatch };
  }

  async function runRenewalReminderSweep(req?: Request): Promise<{
    checkedCount: number;
    remindedCompanyIds: string[];
    dispatches: SmsTransactionRecord[];
  }> {
    const db = dbStore.read();
    const nowMs = Date.now();
    const eligible = db.companies.filter((c) => isCompanyEligibleForRenewalReminder(c, nowMs));
    const remindedCompanyIds: string[] = [];
    const dispatches: SmsTransactionRecord[] = [];
    const base = req ? resolveAppBaseUrl(req) : (process.env.APP_URL || '').replace(/\/$/, '');
    const billingUrl = base ? `${base}/company/subscription` : '/company/subscription';

    for (const comp of eligible) {
      const access = evaluateCompanyAccessLock(comp, nowMs);
      const daysLeft = access.daysRemaining ?? 10;
      const expiryLabel = comp.subscriptionExpiresAt
        ? new Date(comp.subscriptionExpiresAt).toLocaleDateString('en-GB', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
          })
        : 'soon';
      const smsMsg = `Sentinel GuardOps Renewal Reminder: ${comp.name} subscription expires in ${daysLeft} day(s) on ${expiryLabel}. Pay GH₵${MONTHLY_SUBSCRIPTION_FEE_GHS} via Moolre to prevent dashboard lock: ${billingUrl}`;

      const tx = await dispatchRealTimeSms({
        companyId: comp.id,
        recipientName: comp.contactPerson,
        recipientRole: 'company',
        to: comp.contactPhone || '',
        category: 'subscription_reminder',
        message: smsMsg,
        messagePreview: smsMsg,
        bypassCreditLimit: true,
      });

      dispatches.push(tx);
      remindedCompanyIds.push(comp.id);

      dbStore.mutate((mutDb) => {
        const target = mutDb.companies.find((c) => c.id === comp.id);
        if (target && target.subscriptionExpiresAt) {
          target.renewalReminderSentForExpiryIso = target.subscriptionExpiresAt;
          target.lastRenewalReminderAt = new Date().toISOString();
        }
        mutDb.notifications.unshift({
          id: `not-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
          roleTarget: 'company',
          title: `Subscription Expires in ${daysLeft} Day(s)`,
          message: `Renew your GH₵${MONTHLY_SUBSCRIPTION_FEE_GHS} monthly Moolre subscription before ${expiryLabel} to keep all dashboards unlocked.`,
          timeAgo: 'Just now',
          read: false,
          tone: 'warning',
        });
      });
    }

    return {
      checkedCount: db.companies.length,
      remindedCompanyIds,
      dispatches,
    };
  }

  wss.on('connection', (ws) => {
    ws.send(JSON.stringify({ event: 'ws:connected', payload: { status: 'connected' }, timestamp: new Date().toISOString() }));
  });

  // Health Check & Platform Maintenance State
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'Sentinel GuardOps API', timestamp: new Date().toISOString() });
  });

  app.get('/api/platform/maintenance', (_req, res) => {
    const db = dbStore.read();
    res.json({ maintenance: db.maintenance });
  });

  // Auth Endpoints
  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body as { email?: string; password?: string };
    if (!email || !password) {
      res.status(400).json({ error: 'Work email or Employee ID and password are required' });
      return;
    }
    const userRecord = dbStore.findUserByIdentifier(email);
    if (!userRecord) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }
    if (userRecord.passwordSetupRequired || !userRecord.passwordHash) {
      res.status(403).json({
        error: 'Open your private invite link sent via SMS (or shared by your company owner) to create your password first.',
        code: 'PASSWORD_SETUP_REQUIRED',
        email: userRecord.email,
        employeeId: userRecord.employeeId,
        role: userRecord.role,
      });
      return;
    }
    if (userRecord.passwordHash !== hashPassword(password)) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }
    dbStore.mutate((db) => {
      const pu = db.platformUsers.find(
        (p) => p.email.toLowerCase() === userRecord.email.toLowerCase(),
      );
      if (pu) {
        pu.status = 'Active';
        pu.lastLogin = 'Just now';
      }
    });
    const safeUser = dbStore.sanitizeUser(userRecord);
    const token = createSessionForUser(safeUser, res);
    res.json({ user: safeUser, token });
  });

  app.get('/api/auth/activation-info', (req, res) => {
    const token = String(req.query.token ?? '').trim();
    if (!token) {
      res.status(400).json({ error: 'Invite link token is required' });
      return;
    }
    const userRecord = dbStore.findUserByActivationToken(token);
    if (!userRecord || !userRecord.passwordSetupRequired) {
      res.status(404).json({ error: 'This invite link is invalid or has already been used.' });
      return;
    }
    res.json({
      valid: true,
      account: {
        name: userRecord.name,
        email: userRecord.email,
        employeeId: userRecord.employeeId,
        role: userRecord.role,
        companyName: userRecord.companyName,
        title: userRecord.title,
      },
    });
  });

  app.post('/api/auth/setup-password', (req, res) => {
    const { token, password, confirmPassword } = req.body as {
      token?: string;
      password?: string;
      confirmPassword?: string;
    };
    const validation = validateSelfPasswordSetupInput({
      token,
      password,
      confirmPassword,
    });
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const cleanToken = token!.trim();
    const outcome = dbStore.mutate((db) => {
      const userRecord = db.users.find((u) => u.activationToken === cleanToken);

      if (!userRecord) {
        return {
          error: 'Invalid or expired invite link. Ask your company owner to share your invite link again.',
          status: 404 as const,
        };
      }

      if (userRecord.role !== 'guard' && userRecord.role !== 'supervisor') {
        return {
          error: 'Invite password setup is only available for guards and supervisors.',
          status: 403 as const,
        };
      }

      if (!userRecord.passwordSetupRequired && userRecord.passwordHash) {
        return {
          error: 'Your password is already configured. Please sign in with your email/Employee ID and password.',
          status: 409 as const,
        };
      }

      userRecord.passwordHash = hashPassword(password!);
      userRecord.passwordSetupRequired = false;
      userRecord.activationToken = undefined;

      const pu = db.platformUsers.find(
        (p) => p.email.toLowerCase() === userRecord!.email.toLowerCase(),
      );
      if (pu) {
        pu.status = 'Active';
        pu.lastLogin = 'Just now';
      }

      let updatedGuard: GuardRecord | undefined;
      let updatedSupervisor: SupervisorRecord | undefined;

      if (userRecord.role === 'guard') {
        const g = db.guards.find((item) => item.id === userRecord!.id);
        if (g) {
          if (g.status === 'Pending') {
            g.status = 'Off Duty';
          }
          g.lastActivity = 'Password created & account activated';
          g.passwordSetupRequired = false;
          g.activationPath = undefined;
          updatedGuard = g;
        }
      } else if (userRecord.role === 'supervisor') {
        const s = db.supervisors.find((item) => item.id === userRecord!.id);
        if (s) {
          s.passwordSetupRequired = false;
          s.activationPath = undefined;
          updatedSupervisor = s;
        }
      }

      if (userRecord.companyId) {
        db.activities.unshift({
          id: `act-${Date.now()}`,
          companyId: userRecord.companyId,
          scope: 'company',
          type: 'assignment',
          message: `${userRecord.name} (${userRecord.employeeId ?? userRecord.role}) created portal password & activated account`,
          timeAgo: 'Just now',
          createdAt: new Date().toISOString(),
          statusLabel: 'Activated',
          tone: 'emerald',
        });
      }

      return { userRecord, updatedGuard, updatedSupervisor };
    });

    if ('error' in outcome) {
      res.status(outcome.status ?? 400).json({ error: outcome.error });
      return;
    }

    if (outcome.updatedGuard) {
      broadcastEvent('guard:updated', enrichGuardForCompany(dbStore.read(), outcome.updatedGuard));
    }
    if (outcome.updatedSupervisor) {
      broadcastEvent(
        'supervisor:updated',
        enrichSupervisorForCompany(dbStore.read(), outcome.updatedSupervisor),
      );
    }

    const safeUser = dbStore.sanitizeUser(outcome.userRecord);
    const sessionToken = createSessionForUser(safeUser, res);
    res.json({ user: safeUser, token: sessionToken });
  });

  app.post('/api/auth/change-password', requireAuth, (req: AuthedRequest, res) => {
    const { currentPassword, newPassword, confirmPassword } = req.body as {
      currentPassword?: string;
      newPassword?: string;
      confirmPassword?: string;
    };
    const validation = validatePasswordChangeInput({
      currentPassword,
      newPassword,
      confirmPassword,
    });
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }
    const userId = req.authUser!.id;
    const result = dbStore.mutate((db) => {
      const userRecord = db.users.find((u) => u.id === userId);
      if (!userRecord) return { error: 'Account not found', status: 404 as const };
      if (userRecord.passwordHash !== hashPassword(currentPassword!)) {
        return { error: 'Current password is incorrect', status: 401 as const };
      }
      userRecord.passwordHash = hashPassword(newPassword!);
      userRecord.passwordSetupRequired = false;
      userRecord.activationToken = undefined;
      return { ok: true };
    });
    if ('error' in result) {
      res.status(result.status ?? 400).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/auth/register-company', (req, res) => {
    const { companyName, contactName, email, password, phone } = req.body as {
      companyName?: string;
      contactName?: string;
      email?: string;
      password?: string;
      phone?: string;
    };
    const validation = validateCompanyRegistrationInput({
      companyName,
      contactName,
      email,
      phone,
      password,
    });
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const normalizedEmail = email!.trim().toLowerCase();
    const normalizedPhone = normalizePhoneForSms(phone ?? '');
    if (dbStore.findUserByEmail(normalizedEmail)) {
      res.status(409).json({ error: 'An account with this email already exists' });
      return;
    }

    const { user: createdUser, company: createdCompany } = dbStore.mutate((db) => {
      const compId = `comp-${Date.now()}`;
      const userId = `usr-comp-${Date.now()}`;
      const initials =
        contactName!
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((p) => p[0]?.toUpperCase() ?? '')
          .join('') || 'CO';

      const newCompany: CompanyAccountRecord = {
        id: compId,
        name: companyName!.trim(),
        contactPerson: contactName!.trim(),
        contactEmail: normalizedEmail,
        contactPhone: normalizedPhone,
        registeredAt: new Date().toISOString().slice(0, 10),
        guardsCount: 0,
        locationsCount: 0,
        approvalStatus: 'Pending',
        subscriptionStatus: 'Pending Payment',
        paymentStatus: 'Unpaid',
        planName: 'Enterprise',
        monthlyFee: MONTHLY_SUBSCRIPTION_FEE_GHS,
        smsCreditsUsed: 0,
        smsCreditsLimit: 1000,
      };

      const newUser = {
        id: userId,
        name: contactName!.trim(),
        email: normalizedEmail,
        phone: normalizedPhone,
        passwordHash: hashPassword(password!),
        role: 'company' as const,
        companyId: compId,
        companyName: companyName!.trim(),
        initials,
        title: 'Company Owner',
      };

      db.companies.unshift(newCompany);
      db.users.push(newUser);
      db.platformUsers.unshift({
        id: `pu-${Date.now()}`,
        name: contactName!.trim(),
        email: normalizedEmail,
        role: 'company',
        companyName: companyName!.trim(),
        status: 'Active',
        lastLogin: 'Just now',
      });
      db.activities.unshift({
        id: `act-${Date.now()}`,
        scope: 'admin',
        type: 'company',
        message: `New company registered — ${newCompany.name} (${normalizedPhone}) · awaiting Moolre payment`,
        timeAgo: 'Just now',
        createdAt: new Date().toISOString(),
        statusLabel: 'Pending Payment',
        tone: 'amber',
      });

      return { user: newUser, company: newCompany };
    });

    const safeUser = dbStore.sanitizeUser(createdUser);
    const token = createSessionForUser(safeUser, res);
    const accessLock = evaluateCompanyAccessLock(createdCompany);
    broadcastEvent('company:updated', createdCompany);
    res.status(201).json({ user: safeUser, company: createdCompany, accessLock, token });
  });

  app.get('/api/auth/session', (req, res) => {
    const token = getTokenFromRequest(req);
    if (!token) {
      res.json({ authenticated: false, user: null });
      return;
    }
    const session = sessions.get(token);
    const userRecord = session ? dbStore.findUserById(session.userId) : undefined;
    if (!userRecord) {
      res.json({ authenticated: false, user: null });
      return;
    }
    res.json({ authenticated: true, user: dbStore.sanitizeUser(userRecord) });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: req.authUser });
  });

  app.post('/api/auth/logout', (req: AuthedRequest, res) => {
    const token = getTokenFromRequest(req);
    if (token) sessions.delete(token);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  // Shared Notifications for authenticated user's role
  app.get('/api/notifications', requireAuth, (req: AuthedRequest, res) => {
    const db = dbStore.read();
    const role = req.authUser!.role;
    const list = db.notifications.filter((n) => n.roleTarget === role || n.roleTarget === 'all');
    res.json({ notifications: list });
  });

  app.post('/api/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
    const updated = dbStore.mutate((db) => {
      const target = db.notifications.find((n) => n.id === req.params.id);
      if (!target) return null;
      target.read = true;
      return target;
    });
    if (!updated) {
      res.status(404).json({ error: 'Notification not found' });
      return;
    }
    broadcastEvent('notification:updated', updated);
    res.json({ notification: updated });
  });

  // =========================================================================
  // COMPANY OWNER / MANAGEMENT APIs
  // =========================================================================
  app.get('/api/company/overview', requireAuth, requireRole(['company']), (req: AuthedRequest, res) => {
    const db = dbStore.read();
    const companyId = req.authUser!.companyId ?? '';
    const companyProfile = db.companies.find((c) => c.id === companyId) ?? null;
    const accessLock = evaluateCompanyAccessLock(companyProfile);
    const companyInvoices = db.invoices.filter((i) => i.companyId === companyId);
    const moolrePayments = db.moolrePayments.filter((p) => p.companyId === companyId).slice(0, 25);
    const moolreConfigured = getMoolreEnvConfig().configured;
    const smsGatewayConfigured = Boolean(
      process.env.SASUSYNC_API_KEY?.trim() && process.env.SASUSYNC_SENDER_ID?.trim(),
    );

    if (accessLock.locked) {
      res.json({
        companyName: companyProfile?.name ?? req.authUser!.companyName ?? 'Company Workspace',
        companyProfile,
        accessLock,
        moolreConfigured,
        moolrePayments,
        kpis: {
          guardsOnDuty: 0,
          totalGuards: 0,
          activeLocations: 0,
          openIncidents: 0,
          attendanceRate: 0,
        },
        liveMapGuards: [],
        allGuards: [],
        locations: [],
        topLocations: [],
        recentActivity: [],
        incidentSeries: [],
        incidents: [],
        occurrences: [],
        schedules: [],
        attendance: [],
        shiftReports: [],
        clients: [],
        supervisors: [],
        announcements: [],
        invoices: companyInvoices,
        smsTransactions: [],
        sosAlerts: [],
        smsGatewayConfigured,
      });
      return;
    }

    const companyGuards = db.guards.filter((g) => g.companyId === companyId);
    const companyLocations = db.locations.filter((l) => l.companyId === companyId);
    const companyIncidents = db.incidents.filter((i) => i.companyId === companyId);
    const companyOccurrences = db.occurrences.filter((o) => o.companyId === companyId);
    const companySchedules = db.schedules.filter((s) => s.companyId === companyId);
    const companyAttendance = db.attendance.filter((a) => a.companyId === companyId);
    const companyShiftReports = db.shiftReports.filter((r) => r.companyId === companyId);
    const companyClients = db.clients.filter((c) => c.companyId === companyId);
    const companySupervisors = db.supervisors.filter((s) => s.companyId === companyId);
    const companyAnnouncements = db.announcements.filter((a) => a.companyId === companyId);
    const companyActivities = db.activities
      .filter((a) => a.scope === 'company' && (!a.companyId || a.companyId === companyId))
      .slice(0, 8);

    const kpis = computeCompanyMetrics(
      companyGuards,
      companyLocations,
      companyIncidents,
      db.companyFleetOnDutyOffset,
    );
    const onDutyGuards = filterOnDutyGuardsForLiveMap(companyGuards, '', 'all', 'all');
    const topLocations = companyLocations.slice(0, 5);

    const incidentSeries =
      companyIncidents.length === 0
        ? []
        : (['Low', 'Medium', 'High', 'Critical'] as const).map((sev) => ({
            label: sev,
            current: companyIncidents.filter((inc) => inc.severity === sev && inc.status !== 'Resolved').length,
            previous: companyIncidents.filter((inc) => inc.severity === sev && inc.status === 'Resolved').length,
          }));

    const enrichedGuards = companyGuards.map((g) => enrichGuardForCompany(db, g));
    const enrichedLiveGuards = onDutyGuards.map((g) => enrichGuardForCompany(db, g));
    const enrichedSupervisors = companySupervisors.map((s) => enrichSupervisorForCompany(db, s));

    res.json({
      companyName: companyProfile?.name ?? req.authUser!.companyName ?? 'Company Workspace',
      companyProfile,
      accessLock,
      moolreConfigured,
      moolrePayments,
      kpis,
      liveMapGuards: enrichedLiveGuards,
      allGuards: enrichedGuards,
      locations: companyLocations,
      topLocations,
      recentActivity: companyActivities,
      incidentSeries,
      incidents: companyIncidents,
      occurrences: companyOccurrences,
      schedules: companySchedules,
      attendance: companyAttendance,
      shiftReports: companyShiftReports,
      clients: companyClients,
      supervisors: enrichedSupervisors,
      announcements: companyAnnouncements,
      invoices: companyInvoices,
      smsTransactions: db.smsTransactions.filter((s) => s.companyId === companyId).slice(0, 50),
      sosAlerts: sortSosAlertsByUrgency(
        db.sosAlerts.filter((a) => a.companyId === companyId),
      ).slice(0, 50),
      smsGatewayConfigured,
    });
  });

  app.get('/api/company/billing/summary', requireAuth, requireRole(['company']), (req: AuthedRequest, res) => {
    const db = dbStore.read();
    const companyId = req.authUser!.companyId ?? '';
    const comp = db.companies.find((c) => c.id === companyId) ?? null;
    res.json({
      companyProfile: comp,
      accessLock: evaluateCompanyAccessLock(comp),
      moolreConfigured: getMoolreEnvConfig().configured,
      monthlyFeeGhs: MONTHLY_SUBSCRIPTION_FEE_GHS,
      invoices: db.invoices.filter((i) => i.companyId === companyId),
      moolrePayments: db.moolrePayments.filter((p) => p.companyId === companyId).slice(0, 30),
    });
  });

  app.post('/api/company/billing/moolre/checkout', requireAuth, requireRole(['company']), async (req: AuthedRequest, res) => {
    const companyId = req.authUser!.companyId ?? '';
    const db = dbStore.read();
    const comp = db.companies.find((c) => c.id === companyId);
    if (!comp) {
      res.status(404).json({ error: 'Company account not found' });
      return;
    }

    const body = (req.body ?? {}) as { channel?: string; payerPhone?: string };
    const validation = validateMoolreCheckoutInput(body);
    if (!validation.valid || !validation.channel) {
      res.status(400).json({ error: validation.error ?? 'Invalid Moolre checkout request' });
      return;
    }

    const cfg = getMoolreEnvConfig();
    if (!cfg.configured) {
      res.status(503).json({
        error:
          'Moolre payment gateway is not configured on this server yet. Set MOOLRE_API_USER, MOOLRE_API_PUBKEY, MOOLRE_API_KEY, and MOOLRE_ACCOUNT_NUMBER.',
        code: 'MOOLRE_NOT_CONFIGURED',
      });
      return;
    }

    const amountNumber = MONTHLY_SUBSCRIPTION_FEE_GHS;
    const amountStr = amountNumber.toFixed(2);
    const externalRef = `SGOPS-${comp.id.slice(-6).toUpperCase()}-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const appBase = resolveAppBaseUrl(req);
    const callbackUrl = appBase ? `${appBase}/api/billing/moolre/webhook` : undefined;
    const redirectUrl = appBase ? `${appBase}/company/subscription?ref=${encodeURIComponent(externalRef)}` : undefined;
    const purpose: MoolrePaymentRecord['purpose'] =
      comp.approvalStatus === 'Approved' ? 'monthly_renewal' : 'initial_onboarding';

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    let paymentLinkUrl: string | undefined;
    let moolreTransactionId: string | undefined;
    let immediateTxStatus: number | null = null;
    let providerMessage = '';

    try {
      const endpoint =
        validation.channel === 'LINK'
          ? `${cfg.baseUrl}/embed/link`
          : `${cfg.baseUrl}/open/transact/payment`;

      const payload =
        validation.channel === 'LINK'
          ? {
              type: 1,
              amount: amountStr,
              currency: 'GHS',
              accountnumber: cfg.accountNumber,
              email: comp.contactEmail,
              externalref: externalRef,
              reusable: '0',
              callback: callbackUrl,
              redirect: redirectUrl,
              reference: `Sentinel GuardOps Monthly Subscription (${comp.name})`,
            }
          : {
              type: 1,
              channel: validation.channel,
              currency: 'GHS',
              payer: validation.payerPhone,
              amount: amountStr,
              externalref: externalRef,
              accountnumber: cfg.accountNumber,
              reference: `Sentinel GuardOps Monthly Subscription (${comp.name})`,
            };

      const moolreRes = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'X-API-USER': cfg.apiUser,
          'X-API-PUBKEY': cfg.apiPubKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      const rawText = await moolreRes.text();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        parsed = { raw: rawText };
      }

      const dataObj =
        parsed.data && typeof parsed.data === 'object'
          ? (parsed.data as Record<string, unknown>)
          : parsed;

      providerMessage = typeof parsed.message === 'string' ? parsed.message : '';
      if (!moolreRes.ok || parsed.status === 0) {
        res.status(502).json({
          error: providerMessage || `Moolre checkout failed (HTTP ${moolreRes.status})`,
          code: 'MOOLRE_CHECKOUT_FAILED',
        });
        return;
      }

      const rawLink = dataObj.authorization_url ?? dataObj.link ?? dataObj.url ?? parsed.authorization_url ?? parsed.url;
      if (typeof rawLink === 'string' && rawLink.trim()) {
        paymentLinkUrl = rawLink.trim();
      }
      if (dataObj.transactionid) {
        moolreTransactionId = String(dataObj.transactionid);
      }
      if (dataObj.txstatus !== undefined) {
        const parsedStatus = Number(dataObj.txstatus);
        if (Number.isFinite(parsedStatus)) immediateTxStatus = parsedStatus;
      }
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to connect to Moolre API',
        code: 'MOOLRE_NETWORK_ERROR',
      });
      return;
    } finally {
      clearTimeout(timeout);
    }

    const nowIso = new Date().toISOString();
    const periodLabel = new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
    const { invoice, payment } = dbStore.mutate((mutDb) => {
      const targetComp = mutDb.companies.find((c) => c.id === comp.id)!;
      const invId = `INV-${new Date().getFullYear()}-${String(1100 + mutDb.invoices.length + 1)}`;
      const newInv: BillingInvoiceRecord = {
        id: invId,
        companyId: targetComp.id,
        companyName: targetComp.name,
        planName: targetComp.planName,
        amount: amountNumber,
        period: periodLabel,
        status: 'Pending',
        issuedAt: nowIso.slice(0, 10),
        externalRef,
        provider: 'Moolre',
        channel: validation.channel,
      };
      const newPayment: MoolrePaymentRecord = {
        id: `moolre-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        externalRef,
        companyId: targetComp.id,
        companyName: targetComp.name,
        invoiceId: invId,
        amount: amountNumber,
        currency: 'GHS',
        channel: validation.channel!,
        payerPhone: validation.payerPhone,
        paymentLinkUrl,
        moolreTransactionId,
        purpose,
        status: 'Pending',
        createdAt: nowIso,
      };
      mutDb.invoices.unshift(newInv);
      mutDb.moolrePayments.unshift(newPayment);
      targetComp.latestPaymentRef = externalRef;
      targetComp.latestPaymentProvider = 'Moolre';
      targetComp.latestPaymentChannel = validation.channel;
      if (targetComp.paymentStatus !== 'Paid') {
        targetComp.paymentStatus = 'Pending Verification';
      }
      return { invoice: newInv, payment: newPayment };
    });

    let settled: Awaited<ReturnType<typeof settleConfirmedMoolrePayment>> = null;
    if (immediateTxStatus === 1) {
      settled = await settleConfirmedMoolrePayment({
        externalRef,
        moolreTransactionId,
        paidAmount: amountNumber,
      });
    }

    res.status(201).json({
      payment: settled?.payment ?? payment,
      invoice: settled?.invoice ?? invoice,
      paymentLinkUrl,
      message:
        settled
          ? 'Moolre payment confirmed.'
          : validation.channel === 'LINK'
            ? providerMessage || 'Moolre checkout link generated. Complete payment to proceed.'
            : providerMessage || 'MoMo payment prompt sent to your phone. Approve the prompt, then click Verify Payment.',
      settled: Boolean(settled),
      accessLock: evaluateCompanyAccessLock(settled?.company ?? dbStore.read().companies.find((c) => c.id === comp.id) ?? comp),
    });
  });

  app.post('/api/company/billing/moolre/verify', requireAuth, requireRole(['company']), async (req: AuthedRequest, res) => {
    const companyId = req.authUser!.companyId ?? '';
    const externalRef = String((req.body as { externalRef?: string })?.externalRef ?? '').trim();
    if (!externalRef) {
      res.status(400).json({ error: 'Moolre transaction reference (externalRef) is required' });
      return;
    }

    const db = dbStore.read();
    const existingPayment = db.moolrePayments.find(
      (p) => p.externalRef === externalRef && p.companyId === companyId,
    );
    if (!existingPayment) {
      res.status(404).json({ error: 'Moolre payment reference not found for this company' });
      return;
    }

    if (existingPayment.status === 'Paid') {
      const comp = db.companies.find((c) => c.id === companyId) ?? null;
      res.json({
        paid: true,
        status: 'Paid',
        payment: existingPayment,
        company: comp,
        accessLock: evaluateCompanyAccessLock(comp),
      });
      return;
    }

    const statusCheck = await queryMoolreTransactionStatus(externalRef);
    if (statusCheck.txstatus === 1) {
      const settled = await settleConfirmedMoolrePayment({
        externalRef,
        moolreTransactionId: statusCheck.transactionId,
        paidAmount: statusCheck.amount,
      });
      if (!settled) {
        res.status(404).json({ error: 'Unable to settle payment record' });
        return;
      }
      res.json({
        paid: true,
        status: 'Paid',
        payment: settled.payment,
        invoice: settled.invoice,
        company: settled.company,
        adminSmsDispatch: settled.adminSmsDispatch,
        accessLock: evaluateCompanyAccessLock(settled.company),
      });
      return;
    }

    if (statusCheck.txstatus === 2) {
      dbStore.mutate((mutDb) => {
        const p = mutDb.moolrePayments.find((item) => item.externalRef === externalRef);
        if (p) p.status = 'Failed';
      });
      res.json({
        paid: false,
        status: 'Failed',
        message: statusCheck.rawMessage || 'Moolre reported this transaction failed or was cancelled.',
      });
      return;
    }

    res.json({
      paid: false,
      status: 'Pending',
      message: statusCheck.rawMessage || 'Payment is still awaiting confirmation on Moolre.',
    });
  });

  app.post('/api/billing/moolre/webhook', async (req: RawBodyRequest, res) => {
    const cfg = getMoolreEnvConfig();
    if (cfg.webhookSecret) {
      const sigHeader = req.headers['x-moolre-signature'];
      const sigStr = Array.isArray(sigHeader) ? sigHeader[0] : sigHeader;
      if (!verifyMoolreSignature(req.rawBody, sigStr, cfg.webhookSecret)) {
        res.status(401).json({ error: 'Invalid Moolre webhook signature' });
        return;
      }
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const dataObj =
      body.data && typeof body.data === 'object'
        ? (body.data as Record<string, unknown>)
        : body;
    const externalRef = String(dataObj.externalref ?? '').trim();
    if (!externalRef) {
      res.status(400).json({ error: 'externalref is required' });
      return;
    }

    const existing = dbStore.read().moolrePayments.find((p) => p.externalRef === externalRef);
    if (!existing) {
      res.status(404).json({ error: 'Payment reference not found' });
      return;
    }

    let confirmedPaid = Number(dataObj.txstatus) === 1;
    let moolreTxId = dataObj.transactionid ? String(dataObj.transactionid) : undefined;
    let paidAmount = Number(dataObj.amount ?? dataObj.value);

    // Defense in depth: if webhook secret isn't set, independently verify with Moolre Status API before crediting!
    if (confirmedPaid && !cfg.webhookSecret && cfg.configured) {
      const verified = await queryMoolreTransactionStatus(externalRef);
      confirmedPaid = verified.txstatus === 1;
      if (verified.transactionId) moolreTxId = verified.transactionId;
      if (verified.amount) paidAmount = verified.amount;
    }

    if (confirmedPaid) {
      await settleConfirmedMoolrePayment({
        externalRef,
        moolreTransactionId: moolreTxId,
        paidAmount: Number.isFinite(paidAmount) ? paidAmount : undefined,
      });
    } else if (Number(dataObj.txstatus) === 2) {
      dbStore.mutate((db) => {
        const p = db.moolrePayments.find((item) => item.externalRef === externalRef);
        if (p && p.status !== 'Paid') p.status = 'Failed';
      });
    }

    res.json({ received: true, externalRef });
  });

  app.get('/api/company/sms-logs', requireAuth, requireRole(['company']), requireActiveCompanySubscription, (req: AuthedRequest, res) => {
    const db = dbStore.read();
    const companyId = req.authUser!.companyId ?? '';
    res.json({
      smsTransactions: db.smsTransactions.filter((s) => s.companyId === companyId).slice(0, 100),
      smsGatewayConfigured: Boolean(
        process.env.SASUSYNC_API_KEY?.trim() && process.env.SASUSYNC_SENDER_ID?.trim(),
      ),
    });
  });

  app.post('/api/company/sms/status/:taskId', requireAuth, requireRole(['company']), requireActiveCompanySubscription, async (req: AuthedRequest, res) => {
    const taskId = String(req.params.taskId || '').trim();
    if (!taskId) {
      res.status(400).json({ error: 'Task ID is required' });
      return;
    }
    const companyId = req.authUser!.companyId ?? '';
    const existingTx = dbStore
      .read()
      .smsTransactions.find((s) => s.companyId === companyId && s.taskId === taskId);
    if (!existingTx) {
      res.status(404).json({ error: 'SMS transaction not found for this company' });
      return;
    }
    const apiKey = process.env.SASUSYNC_API_KEY?.trim();
    if (!apiKey) {
      res.status(503).json({ error: 'SasuSync API key is not configured on the server.' });
      return;
    }
    const baseUrl = (process.env.SASUSYNC_BASE_URL || 'https://sms.sasusync.com').replace(/\/$/, '');
    const providerRes = await fetch(`${baseUrl}/api/v1/status/${encodeURIComponent(taskId)}`, {
      method: 'GET',
      headers: { 'X-API-Key': apiKey },
    });
    const text = await providerRes.text();
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(text) as Record<string, unknown>;
    } catch {
      payload = { raw: text };
    }
    res.status(providerRes.status).json({ statusPayload: payload, transaction: existingTx });
  });

  app.get('/api/company/live-map', requireAuth, requireRole(['company']), requireActiveCompanySubscription, (req: AuthedRequest, res) => {
    const db = dbStore.read();
    const companyId = req.authUser!.companyId ?? '';
    const companyGuards = db.guards.filter((g) => g.companyId === companyId);
    const companyLocations = db.locations.filter((l) => l.companyId === companyId);
    const search = String(req.query.search ?? '');
    const locationFilter = String(req.query.locationId ?? 'all');
    const postFilter = String(req.query.postName ?? 'all');
    const guards = filterOnDutyGuardsForLiveMap(companyGuards, search, locationFilter, postFilter);
    res.json({
      guards,
      locations: companyLocations.slice(0, 12),
    });
  });

  app.post('/api/company/supervisors', requireAuth, requireRole(['company']), requireActiveCompanySubscription, async (req: AuthedRequest, res) => {
    const { name, email, phone } = req.body as {
      name?: string;
      email?: string;
      phone?: string;
    };
    if (!name || name.trim().length < 2 || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      res.status(400).json({ error: 'Supervisor full name and valid email address are required' });
      return;
    }
    if (!isValidSmsPhoneNumber(phone)) {
      res.status(400).json({ error: 'Valid supervisor phone number is required for SMS alerts' });
      return;
    }
    const companyId = req.authUser!.companyId ?? '';
    const companyName = req.authUser!.companyName ?? 'Sentinel GuardOps';
    const normalizedEmail = email.trim().toLowerCase();
    const normalizedPhone = normalizePhoneForSms(phone!);
    const activationToken = generateActivationToken();

    const outcome = dbStore.mutate((db) => {
      if (db.users.some((u) => u.email.toLowerCase() === normalizedEmail)) {
        return { error: 'An account with this email already exists', status: 409 as const };
      }
      const nextNum = db.supervisors.length + 1;
      const empId = `SUP-${String(nextNum).padStart(3, '0')}`;
      const supId = `sup-${Date.now()}`;
      const newSup: SupervisorRecord = {
        id: supId,
        companyId,
        name: name.trim(),
        employeeId: empId,
        email: normalizedEmail,
        phone: normalizedPhone,
        avatar: '',
        assignedLocations: [],
        assignedGuardsCount: 0,
        avgResponseMinutes: 0,
        status: 'Active',
        passwordSetupRequired: true,
        activationPath: `/activate?token=${activationToken}`,
      };
      db.supervisors.unshift(newSup);
      db.users.push({
        id: supId,
        name: newSup.name,
        email: normalizedEmail,
        passwordHash: '',
        passwordSetupRequired: true,
        activationToken,
        phone: normalizedPhone,
        role: 'supervisor',
        companyId,
        companyName,
        employeeId: empId,
        initials: makeUserInitials(newSup.name),
        title: 'Regional Supervisor',
      });
      db.platformUsers.unshift({
        id: `pu-${Date.now()}`,
        name: newSup.name,
        email: normalizedEmail,
        role: 'supervisor',
        companyName,
        status: 'Invited',
        lastLogin: 'Pending Password Setup',
      });
      db.activities.unshift({
        id: `act-${Date.now()}`,
        companyId,
        scope: 'company',
        type: 'assignment',
        message: `Supervisor invited — ${newSup.name} (${newSup.employeeId})`,
        timeAgo: 'Just now',
        createdAt: new Date().toISOString(),
        statusLabel: 'Pending Setup',
        tone: 'blue',
      });
      return { supervisor: newSup };
    });

    if ('error' in outcome) {
      res.status(outcome.status ?? 400).json({ error: outcome.error });
      return;
    }

    const created = outcome.supervisor;
    const activationUrl = resolveActivationUrl(req, activationToken);
    const smsDispatch = await dispatchRealTimeSms({
      companyId,
      recipientName: created.name,
      recipientRole: 'supervisor',
      to: created.phone,
      category: 'supervisor_registration',
      message: `${companyName}: Welcome ${created.name} (${created.employeeId})! Open your private invite link to create your Supervisor password: ${activationUrl}`,
      messagePreview: `${companyName}: Welcome ${created.name} (${created.employeeId}). Invite link dispatched via SMS.`,
    });

    broadcastEvent('supervisor:created', created);
    res.status(201).json({
      supervisor: created,
      smsDispatch,
      activationPath: `/activate?token=${activationToken}`,
    });
  });

  app.patch('/api/company/supervisors/:id', requireAuth, requireRole(['company']), requireActiveCompanySubscription, (req: AuthedRequest, res) => {
    const supervisorId = req.params.id;
    const companyId = req.authUser!.companyId ?? '';
    const body = req.body as {
      name?: string;
      email?: string;
      phone?: string;
      status?: SupervisorRecord['status'];
    };

    const validation = validateSupervisorUpdateInput({
      name: body.name,
      email: body.email,
      phone: body.phone,
      status: body.status,
    });
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const normalizedEmail = body.email!.trim().toLowerCase();
    const normalizedPhone = normalizePhoneForSms(body.phone!);

    const result = dbStore.mutate((db) => {
      const sup = db.supervisors.find((s) => s.id === supervisorId && s.companyId === companyId);
      if (!sup) return { error: 'Supervisor not found', status: 404 as const };

      if (db.users.some((u) => u.id !== sup.id && u.email.toLowerCase() === normalizedEmail)) {
        return { error: 'Another user account already uses this email address', status: 409 as const };
      }

      sup.name = body.name!.trim();
      sup.email = normalizedEmail;
      sup.phone = normalizedPhone;
      if (body.status) {
        sup.status = body.status;
      }

      const linkedUser = db.users.find((u) => u.id === sup.id);
      const oldEmail = linkedUser?.email;
      if (linkedUser) {
        linkedUser.name = sup.name;
        linkedUser.email = normalizedEmail;
        linkedUser.phone = normalizedPhone;
        linkedUser.initials = makeUserInitials(sup.name);
      }

      const pu = db.platformUsers.find(
        (p) =>
          (oldEmail && p.email.toLowerCase() === oldEmail.toLowerCase()) ||
          p.email.toLowerCase() === normalizedEmail,
      );
      if (pu) {
        pu.name = sup.name;
        pu.email = normalizedEmail;
      }

      const affectedLocations: LocationRecord[] = [];
      for (const loc of db.locations) {
        if (loc.companyId === companyId && loc.supervisorId === sup.id) {
          loc.supervisorName = sup.name;
          affectedLocations.push(loc);
        }
      }
      sup.assignedLocations = affectedLocations.map((l) => l.name);

      const affectedGuards: GuardRecord[] = [];
      for (const guard of db.guards) {
        if (guard.companyId === companyId && guard.supervisorId === sup.id) {
          guard.supervisorName = sup.name;
          affectedGuards.push(enrichGuardForCompany(db, guard));
          const guardUser = db.users.find((u) => u.id === guard.id);
          if (guardUser) {
            guardUser.supervisorName = sup.name;
          }
        }
      }
      sup.assignedGuardsCount = affectedGuards.length;

      db.activities.unshift({
        id: `act-${Date.now()}`,
        companyId,
        scope: 'company',
        type: 'assignment',
        message: `Updated supervisor ${sup.name} (${sup.employeeId})`,
        timeAgo: 'Just now',
        createdAt: new Date().toISOString(),
        statusLabel: 'Updated',
        tone: 'blue',
      });

      return {
        supervisor: enrichSupervisorForCompany(db, sup),
        affectedLocations,
        affectedGuards,
      };
    });

    if ('error' in result) {
      res.status(result.status ?? 400).json({ error: result.error });
      return;
    }

    broadcastEvent('supervisor:updated', result.supervisor);
    for (const loc of result.affectedLocations) {
      broadcastEvent('location:updated', loc);
    }
    for (const guard of result.affectedGuards) {
      broadcastEvent('guard:updated', guard);
    }
    res.json({ supervisor: result.supervisor });
  });

  app.delete('/api/company/supervisors/:id', requireAuth, requireRole(['company']), requireActiveCompanySubscription, (req: AuthedRequest, res) => {
    const supervisorId = req.params.id;
    const companyId = req.authUser!.companyId ?? '';

    const result = dbStore.mutate((db) => {
      const idx = db.supervisors.findIndex((s) => s.id === supervisorId && s.companyId === companyId);
      if (idx === -1) return null;

      const [removed] = db.supervisors.splice(idx, 1);
      const userIdx = db.users.findIndex((u) => u.id === supervisorId);
      const removedEmail = userIdx >= 0 ? db.users[userIdx].email.toLowerCase() : removed.email?.toLowerCase();
      if (userIdx >= 0) {
        db.users.splice(userIdx, 1);
      }

      if (removedEmail) {
        db.platformUsers = db.platformUsers.filter(
          (pu) => pu.email.toLowerCase() !== removedEmail,
        );
      }

      const affectedLocations: LocationRecord[] = [];
      for (const loc of db.locations) {
        if (loc.companyId === companyId && loc.supervisorId === supervisorId) {
          loc.supervisorId = '';
          loc.supervisorName = 'Unassigned';
          affectedLocations.push(loc);
        }
      }

      const affectedGuards: GuardRecord[] = [];
      for (const guard of db.guards) {
        if (guard.companyId === companyId && guard.supervisorId === supervisorId) {
          guard.supervisorId = '';
          guard.supervisorName = 'Unassigned';
          affectedGuards.push(enrichGuardForCompany(db, guard));
          const guardUser = db.users.find((u) => u.id === guard.id);
          if (guardUser) {
            guardUser.supervisorId = '';
            guardUser.supervisorName = 'Unassigned';
          }
        }
      }

      db.activities.unshift({
        id: `act-${Date.now()}`,
        companyId,
        scope: 'company',
        type: 'assignment',
        message: `Removed supervisor ${removed.name} (${removed.employeeId}) from team`,
        timeAgo: 'Just now',
        createdAt: new Date().toISOString(),
        statusLabel: 'Removed',
        tone: 'amber',
      });

      return { removed, affectedLocations, affectedGuards };
    });

    if (!result) {
      res.status(404).json({ error: 'Supervisor not found' });
      return;
    }

    for (const [tok, sess] of sessions.entries()) {
      if (sess.userId === supervisorId) {
        sessions.delete(tok);
      }
    }

    for (const loc of result.affectedLocations) {
      broadcastEvent('location:updated', loc);
    }
    for (const guard of result.affectedGuards) {
      broadcastEvent('guard:updated', guard);
    }
    broadcastEvent('supervisor:deleted', {
      id: supervisorId,
      companyId,
    });
    res.json({ ok: true, deletedSupervisorId: supervisorId });
  });

  app.post('/api/company/guards', requireAuth, requireRole(['company']), requireActiveCompanySubscription, async (req: AuthedRequest, res) => {
    const { name, email, phone, locationId, postName, shiftType } = req.body as {
      name?: string;
      email?: string;
      phone?: string;
      locationId?: string;
      postName?: string;
      shiftType?: 'Day' | 'Evening' | 'Night';
    };
    if (!name || name.trim().length < 2) {
      res.status(400).json({ error: 'Guard full name is required' });
      return;
    }
    if (!isValidSmsPhoneNumber(phone)) {
      res.status(400).json({ error: 'Valid guard phone number is required for SMS dispatch' });
      return;
    }
    const companyId = req.authUser!.companyId ?? '';
    const companyName = req.authUser!.companyName ?? 'Sentinel GuardOps';
    const normalizedPhone = normalizePhoneForSms(phone!);
    const activationToken = generateActivationToken();

    const result = dbStore.mutate((db) => {
      const companyLocations = db.locations.filter((l) => l.companyId === companyId);
      const loc = companyLocations.find((l) => l.id === locationId) ?? companyLocations[0];
      if (!loc) {
        return { error: 'Please create a security location or client station before deploying a guard.', status: 400 as const };
      }
      const nextNum = 1001 + db.guards.length;
      const empId = `GRD-${nextNum}`;
      const guardEmail =
        email?.trim().toLowerCase() ||
        `${empId.toLowerCase()}.${Date.now().toString().slice(-4)}@sentinelguardops.com`;
      if (db.users.some((u) => u.email.toLowerCase() === guardEmail)) {
        return { error: 'An account with this guard email already exists', status: 409 as const };
      }
      const selectedShift: 'Day' | 'Evening' | 'Night' = shiftType ?? 'Day';
      const shiftWin = resolveShiftWindow(selectedShift);
      const guardId = `grd-${Date.now()}`;
      const newGuard: GuardRecord = {
        id: guardId,
        companyId,
        name: name.trim(),
        employeeId: empId,
        email: guardEmail,
        avatar: '',
        phone: normalizedPhone,
        status: 'Pending',
        trackingState: 'Location Unavailable',
        locationId: loc.id,
        locationName: loc.name,
        postName: postName?.trim() || loc.postCode,
        supervisorId: loc.supervisorId,
        supervisorName: loc.supervisorName || 'Unassigned',
        shiftType: selectedShift,
        shiftWindow: shiftWin,
        shiftStartTime: null,
        lastActivity: 'Invited — pending password setup',
        lastGpsUpdate: loc.latitude !== undefined && loc.longitude !== undefined ? 'Station post' : 'Awaiting GPS',
        gpsAccuracyMeters: loc.latitude !== undefined && loc.longitude !== undefined ? 15 : 0,
        latitude: loc.latitude,
        longitude: loc.longitude,
        gpsSource: loc.latitude !== undefined && loc.longitude !== undefined ? 'station' : 'none',
        lastGpsIso: loc.latitude !== undefined && loc.longitude !== undefined ? new Date().toISOString() : null,
        mapX: loc.mapX,
        mapY: loc.mapY,
        attendanceScore: 100,
        passwordSetupRequired: true,
        activationPath: `/activate?token=${activationToken}`,
      };
      db.guards.unshift(newGuard);
      db.users.push({
        id: guardId,
        name: newGuard.name,
        email: guardEmail,
        passwordHash: '',
        passwordSetupRequired: true,
        activationToken,
        phone: normalizedPhone,
        role: 'guard',
        companyId,
        companyName,
        employeeId: empId,
        initials: makeUserInitials(newGuard.name),
        title: 'Security Officer',
        assignedPostId: loc.id,
        assignedPostName: `${loc.name} — ${newGuard.postName}`,
        supervisorId: loc.supervisorId,
        supervisorName: loc.supervisorName || 'Unassigned',
      });
      db.platformUsers.unshift({
        id: `pu-${Date.now()}`,
        name: newGuard.name,
        email: guardEmail,
        role: 'guard',
        companyName,
        status: 'Invited',
        lastLogin: 'Pending Password Setup',
      });

      const guardsAtLoc = db.guards.filter((g) => g.locationId === loc.id);
      loc.assignedGuardsCount = guardsAtLoc.length;
      loc.onDutyCount = guardsAtLoc.filter((g) => g.status === 'On Duty').length;

      const sup = db.supervisors.find((s) => s.id === loc.supervisorId);
      if (sup) {
        sup.assignedGuardsCount = db.guards.filter((g) => g.supervisorId === sup.id).length;
      }

      const comp = db.companies.find((c) => c.id === companyId);
      if (comp) {
        comp.guardsCount = db.guards.filter((g) => g.companyId === companyId).length;
      }

      db.activities.unshift({
        id: `act-${Date.now()}`,
        companyId,
        scope: 'company',
        type: 'assignment',
        message: `Guard ${newGuard.name} (${newGuard.employeeId}) added & invited to ${loc.name}`,
        timeAgo: 'Just now',
        createdAt: new Date().toISOString(),
        statusLabel: 'Pending Setup',
        tone: 'blue',
      });
      return { guard: newGuard, guardEmail };
    });

    if ('error' in result) {
      res.status(result.status ?? 400).json({ error: result.error });
      return;
    }

    const activationUrl = resolveActivationUrl(req, activationToken);
    const smsDispatch = await dispatchRealTimeSms({
      companyId,
      recipientName: result.guard.name,
      recipientRole: 'guard',
      to: result.guard.phone,
      category: 'guard_registration',
      message: `${companyName}: Welcome ${result.guard.name} (${result.guard.employeeId})! Post: ${result.guard.locationName} (${result.guard.postName}, ${result.guard.shiftType} Shift). Open your private invite link to create your password: ${activationUrl}`,
      messagePreview: `${companyName}: Guard ${result.guard.name} (${result.guard.employeeId}) added to ${result.guard.locationName}. Invite link dispatched via SMS.`,
    });

    broadcastEvent('guard:created', result.guard);
    res.status(201).json({
      guard: result.guard,
      smsDispatch,
      activationPath: `/activate?token=${activationToken}`,
    });
  });

  app.patch('/api/company/guards/:id', requireAuth, requireRole(['company']), requireActiveCompanySubscription, (req: AuthedRequest, res) => {
    const guardId = req.params.id;
    const companyId = req.authUser!.companyId ?? '';
    const body = req.body as {
      name?: string;
      email?: string;
      phone?: string;
      locationId?: string;
      postName?: string;
      shiftType?: 'Day' | 'Evening' | 'Night';
      status?: GuardRecord['status'];
    };

    const validation = validateGuardUpdateInput({
      name: body.name,
      email: body.email,
      phone: body.phone,
      postName: body.postName,
      shiftType: body.shiftType,
      status: body.status,
    });
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const normalizedPhone = normalizePhoneForSms(body.phone!);
    const normalizedEmail = body.email?.trim().toLowerCase() || undefined;

    const result = dbStore.mutate((db) => {
      const guard = db.guards.find((g) => g.id === guardId && g.companyId === companyId);
      if (!guard) return { error: 'Guard not found', status: 404 as const };

      if (
        normalizedEmail &&
        db.users.some((u) => u.id !== guard.id && u.email.toLowerCase() === normalizedEmail)
      ) {
        return { error: 'Another user account already uses this email address', status: 409 as const };
      }

      const previousLocationId = guard.locationId;
      const previousSupervisorId = guard.supervisorId;

      let targetLoc = db.locations.find(
        (l) => l.id === (body.locationId || guard.locationId) && l.companyId === companyId,
      );
      if (!targetLoc) {
        return { error: 'Selected security location not found', status: 404 as const };
      }

      guard.name = body.name!.trim();
      guard.phone = normalizedPhone;
      if (normalizedEmail) {
        guard.email = normalizedEmail;
      }
      guard.postName = body.postName!.trim();
      guard.shiftType = body.shiftType!;
      guard.shiftWindow = resolveShiftWindow(body.shiftType!);

      if (targetLoc.id !== previousLocationId) {
        guard.locationId = targetLoc.id;
        guard.locationName = targetLoc.name;
        guard.supervisorId = targetLoc.supervisorId;
        guard.supervisorName = targetLoc.supervisorName || 'Unassigned';
        guard.mapX = targetLoc.mapX;
        guard.mapY = targetLoc.mapY;
        if (guard.gpsSource !== 'device') {
          guard.latitude = targetLoc.latitude;
          guard.longitude = targetLoc.longitude;
          guard.gpsSource =
            targetLoc.latitude !== undefined && targetLoc.longitude !== undefined
              ? 'station'
              : 'none';
        }
      }

      if (body.status) {
        guard.status = body.status;
        if (body.status === 'On Duty') {
          guard.trackingState = 'On Duty';
          if (!guard.shiftStartTime) {
            guard.shiftStartTime = new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            });
          }
          if (!db.guardActiveShiftIso[guard.id]) {
            db.guardActiveShiftIso[guard.id] = new Date().toISOString();
          }
        } else {
          guard.trackingState = body.status === 'Late' ? 'Location Stale' : 'Location Unavailable';
          if (body.status === 'Off Duty' || body.status === 'Pending') {
            db.guardActiveShiftIso[guard.id] = null;
          }
        }
      }

      guard.lastActivity = `Profile updated by ${req.authUser!.name}`;

      const linkedUser = db.users.find((u) => u.id === guard.id);
      const oldEmail = linkedUser?.email;
      if (linkedUser) {
        linkedUser.name = guard.name;
        if (normalizedEmail) linkedUser.email = normalizedEmail;
        linkedUser.phone = normalizedPhone;
        linkedUser.initials = makeUserInitials(guard.name);
        linkedUser.assignedPostId = guard.locationId;
        linkedUser.assignedPostName = `${guard.locationName} — ${guard.postName}`;
        linkedUser.supervisorId = guard.supervisorId;
        linkedUser.supervisorName = guard.supervisorName;
      }

      const pu = db.platformUsers.find(
        (p) =>
          (oldEmail && p.email.toLowerCase() === oldEmail.toLowerCase()) ||
          (normalizedEmail && p.email.toLowerCase() === normalizedEmail),
      );
      if (pu) {
        pu.name = guard.name;
        if (normalizedEmail) pu.email = normalizedEmail;
      }

      const affectedLocationIds = new Set([previousLocationId, guard.locationId]);
      const affectedLocations: LocationRecord[] = [];
      for (const locId of affectedLocationIds) {
        const loc = db.locations.find((l) => l.id === locId);
        if (loc) {
          const atLoc = db.guards.filter((g) => g.locationId === loc.id);
          loc.assignedGuardsCount = atLoc.length;
          loc.onDutyCount = atLoc.filter((g) => g.status === 'On Duty').length;
          affectedLocations.push(loc);
        }
      }

      for (const supId of new Set([previousSupervisorId, guard.supervisorId])) {
        const sup = db.supervisors.find((s) => s.id === supId);
        if (sup) {
          sup.assignedGuardsCount = db.guards.filter((g) => g.supervisorId === sup.id).length;
        }
      }

      for (const sch of db.schedules) {
        if (sch.companyId === companyId) {
          const idxInSch = sch.assignedGuardIds.indexOf(guard.id);
          if (idxInSch >= 0) {
            sch.assignedGuardNames[idxInSch] = guard.name;
          }
        }
      }

      db.activities.unshift({
        id: `act-${Date.now()}`,
        companyId,
        scope: 'company',
        type: 'assignment',
        message: `Updated guard ${guard.name} (${guard.employeeId}) — ${guard.locationName} · ${guard.postName}`,
        timeAgo: 'Just now',
        createdAt: new Date().toISOString(),
        statusLabel: 'Updated',
        tone: 'blue',
      });

      return { guard: enrichGuardForCompany(db, guard), affectedLocations };
    });

    if ('error' in result) {
      res.status(result.status ?? 400).json({ error: result.error });
      return;
    }

    broadcastEvent('guard:updated', result.guard);
    for (const loc of result.affectedLocations) {
      broadcastEvent('location:updated', loc);
    }
    res.json({ guard: result.guard });
  });

  app.delete('/api/company/guards/:id', requireAuth, requireRole(['company']), requireActiveCompanySubscription, (req: AuthedRequest, res) => {
    const guardId = req.params.id;
    const companyId = req.authUser!.companyId ?? '';

    const result = dbStore.mutate((db) => {
      const idx = db.guards.findIndex((g) => g.id === guardId && g.companyId === companyId);
      if (idx === -1) return null;

      const [removed] = db.guards.splice(idx, 1);
      const userIdx = db.users.findIndex((u) => u.id === guardId);
      const removedEmail = userIdx >= 0 ? db.users[userIdx].email.toLowerCase() : removed.email?.toLowerCase();
      if (userIdx >= 0) {
        db.users.splice(userIdx, 1);
      }

      if (removedEmail) {
        db.platformUsers = db.platformUsers.filter(
          (pu) => pu.email.toLowerCase() !== removedEmail,
        );
      }

      delete db.guardActiveShiftIso[guardId];

      for (const sch of db.schedules) {
        if (sch.companyId === companyId && sch.assignedGuardIds.includes(guardId)) {
          const keepIndexes: number[] = [];
          sch.assignedGuardIds.forEach((id, i) => {
            if (id !== guardId) keepIndexes.push(i);
          });
          sch.assignedGuardIds = keepIndexes.map((i) => sch.assignedGuardIds[i]);
          sch.assignedGuardNames = keepIndexes
            .map((i) => sch.assignedGuardNames[i])
            .filter((n): n is string => Boolean(n));
        }
      }

      const loc = db.locations.find((l) => l.id === removed.locationId);
      if (loc) {
        const atLoc = db.guards.filter((g) => g.locationId === loc.id);
        loc.assignedGuardsCount = atLoc.length;
        loc.onDutyCount = atLoc.filter((g) => g.status === 'On Duty').length;
      }

      const sup = db.supervisors.find((s) => s.id === removed.supervisorId);
      if (sup) {
        sup.assignedGuardsCount = db.guards.filter((g) => g.supervisorId === sup.id).length;
      }

      const comp = db.companies.find((c) => c.id === companyId);
      if (comp) {
        comp.guardsCount = db.guards.filter((g) => g.companyId === companyId).length;
      }

      db.activities.unshift({
        id: `act-${Date.now()}`,
        companyId,
        scope: 'company',
        type: 'assignment',
        message: `Removed guard ${removed.name} (${removed.employeeId}) from roster`,
        timeAgo: 'Just now',
        createdAt: new Date().toISOString(),
        statusLabel: 'Removed',
        tone: 'amber',
      });

      return { removed, updatedLocation: loc };
    });

    if (!result) {
      res.status(404).json({ error: 'Guard not found' });
      return;
    }

    for (const [tok, sess] of sessions.entries()) {
      if (sess.userId === guardId) {
        sessions.delete(tok);
      }
    }

    if (result.updatedLocation) {
      broadcastEvent('location:updated', result.updatedLocation);
    }
    broadcastEvent('guard:deleted', {
      id: guardId,
      companyId,
      locationId: result.removed.locationId,
      supervisorId: result.removed.supervisorId,
    });
    res.json({ ok: true, deletedGuardId: guardId });
  });

  app.post('/api/company/locations', requireAuth, requireRole(['company']), requireActiveCompanySubscription, async (req: AuthedRequest, res) => {
    const { name, clientId, address, zone, supervisorId, latitude, longitude } = req.body as {
      name?: string;
      clientId?: string;
      address?: string;
      zone?: string;
      supervisorId?: string;
      latitude?: number;
      longitude?: number;
    };
    if (!name || !address) {
      res.status(400).json({ error: 'Location name and address are required' });
      return;
    }
    const explicitCoords = parseCoordinatePair(latitude, longitude);
    const geocoded = explicitCoords ? null : await geocodeAddress(address);
    const coords = explicitCoords ?? (geocoded ? { latitude: geocoded.latitude, longitude: geocoded.longitude } : null);

    const companyId = req.authUser!.companyId ?? '';
    const created = dbStore.mutate((db) => {
      const client = db.clients.find((c) => c.id === clientId && c.companyId === companyId);
      const sup = db.supervisors.find((s) => s.id === supervisorId && s.companyId === companyId);
      const companyLocations = db.locations.filter((l) => l.companyId === companyId);
      const newLoc: LocationRecord = {
        id: `loc-${Date.now()}`,
        companyId,
        clientId: client?.id ?? '',
        clientName: client?.name ?? 'Direct Site',
        name: name.trim(),
        postCode: `POST-${companyLocations.length + 1}`,
        address: address.trim(),
        zone: zone?.trim() || 'Metro Zone',
        supervisorId: sup?.id ?? '',
        supervisorName: sup?.name ?? 'Unassigned',
        assignedGuardsCount: 0,
        onDutyCount: 0,
        attendanceRate: 0,
        sharePercent: 0,
        status: 'Active',
        mapX: 32 + ((companyLocations.length * 13) % 46),
        mapY: 30 + ((companyLocations.length * 17) % 45),
        latitude: coords?.latitude,
        longitude: coords?.longitude,
        formattedAddress: geocoded?.formattedAddress,
      };
      db.locations.unshift(newLoc);
      if (sup && !sup.assignedLocations.includes(newLoc.name)) {
        sup.assignedLocations.push(newLoc.name);
      }
      const comp = db.companies.find((c) => c.id === companyId);
      if (comp) {
        comp.locationsCount = db.locations.filter((l) => l.companyId === companyId).length;
      }
      db.activities.unshift({
        id: `act-${Date.now()}`,
        companyId,
        scope: 'company',
        type: 'assignment',
        message: `Security post created — ${newLoc.name}`,
        timeAgo: 'Just now',
        createdAt: new Date().toISOString(),
        statusLabel: 'Active',
        tone: 'blue',
      });
      return newLoc;
    });
    broadcastEvent('location:created', created);
    res.status(201).json({ location: created });
  });

  app.post('/api/company/locations/:id/coordinates', requireAuth, requireRole(['company']), requireActiveCompanySubscription, (req: AuthedRequest, res) => {
    const locationId = req.params.id;
    const coords = parseCoordinatePair(
      (req.body as { latitude?: unknown }).latitude,
      (req.body as { longitude?: unknown }).longitude,
    );
    if (!coords) {
      res.status(400).json({ error: 'Valid latitude and longitude coordinates are required' });
      return;
    }

    const companyId = req.authUser!.companyId ?? '';
    const result = dbStore.mutate((db) => {
      const loc = db.locations.find((l) => l.id === locationId && l.companyId === companyId);
      if (!loc) return null;
      loc.latitude = coords.latitude;
      loc.longitude = coords.longitude;

      const updatedGuards: GuardRecord[] = [];
      for (const g of db.guards) {
        if (g.locationId === loc.id && g.gpsSource !== 'device') {
          g.latitude = coords.latitude;
          g.longitude = coords.longitude;
          g.gpsSource = 'station';
          g.lastGpsUpdate = 'Station pinned';
          g.lastGpsIso = new Date().toISOString();
          updatedGuards.push(g);
        }
      }

      return { location: loc, updatedGuards };
    });

    if (!result) {
      res.status(404).json({ error: 'Location not found' });
      return;
    }

    broadcastEvent('location:updated', result.location);
    for (const guard of result.updatedGuards) {
      broadcastEvent('guard:location', guard);
    }
    res.json(result);
  });

  app.post('/api/company/clients', requireAuth, requireRole(['company']), requireActiveCompanySubscription, async (req: AuthedRequest, res) => {
    const body = req.body as {
      clientName?: string;
      industry?: string;
      contactName?: string;
      contactEmail?: string;
      contactPhone?: string;
      stationName?: string;
      stationAddress?: string;
      zone?: string;
      postName?: string;
      monthlyPrice?: number | string;
      billingCycle?: 'Monthly' | 'Quarterly' | 'Annual';
      shiftCoverage?: string;
      requiredGuards?: number | string;
      contractStartDate?: string;
      serviceNotes?: string;
      status?: 'Active' | 'Onboarding' | 'Renewing';
      latitude?: number;
      longitude?: number;
    };

    const validation = validateClientOnboardingInput({
      clientName: body.clientName,
      contactName: body.contactName,
      contactEmail: body.contactEmail,
      contactPhone: body.contactPhone,
      stationName: body.stationName,
      stationAddress: body.stationAddress,
      monthlyPrice: body.monthlyPrice,
    });
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const explicitCoords = parseCoordinatePair(body.latitude, body.longitude);
    const geocoded = explicitCoords ? null : await geocodeAddress(body.stationAddress!);
    const coords = explicitCoords ?? (geocoded ? { latitude: geocoded.latitude, longitude: geocoded.longitude } : null);

    const monthlyPrice = Number(body.monthlyPrice);
    const reqGuards = Math.max(1, Number(body.requiredGuards) || 1);
    const companyId = req.authUser?.companyId ?? '';
    const companyName = req.authUser?.companyName ?? 'Sentinel GuardOps';

    const { client, location } = dbStore.mutate((db) => {
      const now = Date.now();
      const newClient: ClientRecord = {
        id: `cli-${now}`,
        companyId,
        name: body.clientName!.trim(),
        industry: body.industry?.trim() || 'Commercial Security',
        contactName: body.contactName!.trim(),
        contactEmail: body.contactEmail!.trim().toLowerCase(),
        contactPhone: normalizePhoneForSms(body.contactPhone!),
        activeSites: 1,
        contractValueMonthly: monthlyPrice,
        status: body.status ?? 'Onboarding',
        billingCycle: body.billingCycle ?? 'Monthly',
        serviceNotes: body.serviceNotes?.trim() || undefined,
        contractStartDate: body.contractStartDate?.trim() || new Date().toISOString().slice(0, 10),
        createdByCompanyOwner: true,
      };

      const postPrefix = body.stationName!
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() ?? 'S')
        .join('');

      const newLocation: LocationRecord = {
        id: `loc-${now + 1}`,
        companyId,
        clientId: newClient.id,
        clientName: newClient.name,
        name: body.stationName!.trim(),
        postCode: body.postName?.trim() || `POST-${postPrefix}${db.locations.length + 1}`,
        address: body.stationAddress!.trim(),
        zone: body.zone?.trim() || 'Metro Zone',
        supervisorId: '',
        supervisorName: 'Unassigned',
        assignedGuardsCount: 0,
        onDutyCount: 0,
        attendanceRate: 100,
        sharePercent: 5,
        status: 'Active',
        mapX: 36 + (db.locations.length % 40),
        mapY: 32 + ((db.locations.length * 7) % 45),
        latitude: coords?.latitude,
        longitude: coords?.longitude,
        formattedAddress: geocoded?.formattedAddress,
        monthlyFee: monthlyPrice,
        requiredGuards: reqGuards,
        shiftCoverage: body.shiftCoverage?.trim() || '24/7 Coverage',
        serviceNotes: body.serviceNotes?.trim() || undefined,
      };

      db.clients.unshift(newClient);
      db.locations.unshift(newLocation);

      const comp = db.companies.find((c) => c.id === companyId);
      if (comp) {
        comp.locationsCount += 1;
      }

      db.activities.unshift({
        id: `act-${now}`,
        companyId,
        scope: 'company',
        type: 'company',
        message: `Registered client ${newClient.name} · Station: ${newLocation.name} (GH₵${monthlyPrice.toLocaleString()}/mo)`,
        timeAgo: 'Just now',
        createdAt: new Date().toISOString(),
        statusLabel: 'Registered',
        tone: 'blue',
      });

      return { client: newClient, location: newLocation };
    });

    const smsDispatch = await dispatchRealTimeSms({
      companyId,
      recipientName: client.contactName,
      recipientRole: 'client',
      to: client.contactPhone,
      category: 'client_registration',
      message: `${companyName}: Dear ${client.contactName}, ${client.name} has been registered successfully. Station: ${location.name} (${location.address}). Plan: GHS ${client.contractValueMonthly.toLocaleString()}/${client.billingCycle ?? 'Monthly'}. We will notify you once your guard & supervisor are assigned.`,
    });

    broadcastEvent('client:created', client);
    broadcastEvent('location:created', location);
    res.status(201).json({ client, location, smsDispatch });
  });

  app.post('/api/company/stations/:id/assign', requireAuth, requireRole(['company']), requireActiveCompanySubscription, async (req: AuthedRequest, res) => {
    const locationId = req.params.id;
    const companyId = req.authUser!.companyId ?? '';
    const companyName = req.authUser!.companyName ?? 'Sentinel GuardOps';
    const body = req.body as {
      supervisorMode?: 'existing' | 'new';
      supervisorId?: string;
      newSupervisorName?: string;
      newSupervisorEmail?: string;
      newSupervisorPhone?: string;
      guardMode?: 'existing' | 'new';
      guardId?: string;
      newGuardName?: string;
      newGuardPhone?: string;
      postName?: string;
      shiftType?: 'Day' | 'Evening' | 'Night';
    };

    const validation = validateStationAssignmentInput({
      locationId,
      supervisorMode: body.supervisorMode ?? 'existing',
      supervisorId: body.supervisorId,
      newSupervisorName: body.newSupervisorName,
      newSupervisorPhone: body.newSupervisorPhone,
      guardMode: body.guardMode ?? 'existing',
      guardId: body.guardId,
      newGuardName: body.newGuardName,
      newGuardPhone: body.newGuardPhone,
      shiftType: body.shiftType ?? 'Day',
    });
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const newSupToken = (body.supervisorMode ?? 'existing') === 'new' ? generateActivationToken() : null;
    const newGuardToken = (body.guardMode ?? 'existing') === 'new' ? generateActivationToken() : null;

    const result = dbStore.mutate((db) => {
      const loc = db.locations.find((l) => l.id === locationId && l.companyId === companyId);
      if (!loc) return { error: 'Station not found', status: 404 as const };

      let sup = (body.supervisorMode ?? 'existing') === 'existing'
        ? db.supervisors.find((s) => s.id === body.supervisorId && s.companyId === companyId)
        : undefined;

      let createdSupervisor = false;
      if ((body.supervisorMode ?? 'existing') === 'new') {
        const nextSupNum = db.supervisors.length + 1;
        const empId = `SUP-${String(nextSupNum).padStart(3, '0')}`;
        const supEmail =
          body.newSupervisorEmail?.trim().toLowerCase() ||
          `${empId.toLowerCase()}.${Date.now().toString().slice(-4)}@sentinelguardops.com`;
        if (db.users.some((u) => u.email.toLowerCase() === supEmail)) {
          return { error: 'A user account with this supervisor email already exists', status: 409 as const };
        }
        const supId = `sup-${Date.now()}`;
        const supPhone = normalizePhoneForSms(body.newSupervisorPhone!);
        sup = {
          id: supId,
          companyId: loc.companyId,
          name: body.newSupervisorName!.trim(),
          employeeId: empId,
          email: supEmail,
          phone: supPhone,
          avatar: '',
          assignedLocations: [],
          assignedGuardsCount: 0,
          avgResponseMinutes: 0,
          status: 'Active',
          passwordSetupRequired: true,
          activationPath: `/activate?token=${newSupToken!}`,
        };
        db.supervisors.unshift(sup);
        db.users.push({
          id: supId,
          name: sup.name,
          email: supEmail,
          passwordHash: '',
          passwordSetupRequired: true,
          activationToken: newSupToken!,
          phone: supPhone,
          role: 'supervisor',
          companyId: loc.companyId,
          companyName,
          employeeId: empId,
          initials: makeUserInitials(sup.name),
          title: 'Regional Supervisor',
        });
        db.platformUsers.unshift({
          id: `pu-${Date.now()}`,
          name: sup.name,
          email: supEmail,
          role: 'supervisor',
          companyName,
          status: 'Invited',
          lastLogin: 'Pending Password Setup',
        });
        createdSupervisor = true;
      }

      if (!sup) return { error: 'Supervisor not found', status: 404 as const };

      const shiftType: 'Day' | 'Evening' | 'Night' = body.shiftType ?? 'Day';
      const shiftWin = resolveShiftWindow(shiftType);
      const schedTimes =
        shiftType === 'Night'
          ? { startTime: '22:00', endTime: '06:00' }
          : shiftType === 'Evening'
            ? { startTime: '14:00', endTime: '22:00' }
            : { startTime: '06:00', endTime: '14:00' };

      loc.supervisorId = sup.id;
      loc.supervisorName = sup.name;
      if (!sup.assignedLocations.includes(loc.name)) {
        sup.assignedLocations.push(loc.name);
      }

      let assignedGuard: GuardRecord;
      let createdGuard = false;
      let createdGuardEmail: string | undefined;
      if ((body.guardMode ?? 'existing') === 'new') {
        const nextNum = 1001 + db.guards.length;
        const empId = `GRD-${nextNum}`;
        const guardEmail = `${empId.toLowerCase()}.${Date.now().toString().slice(-4)}@sentinelguardops.com`;
        const guardId = `grd-${Date.now()}`;
        const guardPhone = normalizePhoneForSms(body.newGuardPhone!);
        assignedGuard = {
          id: guardId,
          companyId: loc.companyId,
          name: body.newGuardName!.trim(),
          employeeId: empId,
          email: guardEmail,
          avatar: '',
          phone: guardPhone,
          status: 'Pending',
          trackingState: 'Location Unavailable',
          locationId: loc.id,
          locationName: loc.name,
          postName: body.postName?.trim() || loc.postCode,
          supervisorId: sup.id,
          supervisorName: sup.name,
          shiftType,
          shiftWindow: shiftWin,
          shiftStartTime: null,
          lastActivity: `Invited to ${loc.name} — pending password setup`,
          lastGpsUpdate: loc.latitude !== undefined && loc.longitude !== undefined ? 'Station post' : 'Awaiting GPS',
          gpsAccuracyMeters: loc.latitude !== undefined && loc.longitude !== undefined ? 15 : 0,
          latitude: loc.latitude,
          longitude: loc.longitude,
          gpsSource: loc.latitude !== undefined && loc.longitude !== undefined ? 'station' : 'none',
          lastGpsIso: loc.latitude !== undefined && loc.longitude !== undefined ? new Date().toISOString() : null,
          mapX: loc.mapX,
          mapY: loc.mapY,
          attendanceScore: 100,
          passwordSetupRequired: true,
          activationPath: `/activate?token=${newGuardToken!}`,
        };
        db.guards.unshift(assignedGuard);
        db.users.push({
          id: guardId,
          name: assignedGuard.name,
          email: guardEmail,
          passwordHash: '',
          passwordSetupRequired: true,
          activationToken: newGuardToken!,
          phone: guardPhone,
          role: 'guard',
          companyId: loc.companyId,
          companyName,
          employeeId: empId,
          initials: makeUserInitials(assignedGuard.name),
          title: 'Security Officer',
          assignedPostId: loc.id,
          assignedPostName: `${loc.name} — ${assignedGuard.postName}`,
          supervisorId: sup.id,
          supervisorName: sup.name,
        });
        db.platformUsers.unshift({
          id: `pu-${Date.now() + 1}`,
          name: assignedGuard.name,
          email: guardEmail,
          role: 'guard',
          companyName,
          status: 'Invited',
          lastLogin: 'Pending Password Setup',
        });
        createdGuard = true;
        createdGuardEmail = guardEmail;
      } else {
        const existing = db.guards.find((g) => g.id === body.guardId && g.companyId === companyId);
        if (!existing) return { error: 'Selected guard not found', status: 404 as const };
        existing.locationId = loc.id;
        existing.locationName = loc.name;
        existing.postName = body.postName?.trim() || loc.postCode;
        existing.supervisorId = sup.id;
        existing.supervisorName = sup.name;
        existing.shiftType = shiftType;
        existing.shiftWindow = shiftWin;
        existing.lastActivity = `Reassigned to ${loc.name}`;
        existing.mapX = loc.mapX;
        existing.mapY = loc.mapY;
        if (existing.gpsSource !== 'device') {
          existing.latitude = loc.latitude;
          existing.longitude = loc.longitude;
          existing.gpsSource =
            loc.latitude !== undefined && loc.longitude !== undefined ? 'station' : 'none';
        }
        assignedGuard = existing;
      }

      const guardsAtStation = db.guards.filter((g) => g.locationId === loc.id);
      loc.assignedGuardsCount = guardsAtStation.length;
      loc.onDutyCount = guardsAtStation.filter((g) => g.status === 'On Duty').length;
      const comp = db.companies.find((c) => c.id === loc.companyId);
      if (comp) {
        comp.guardsCount = db.guards.filter((g) => g.companyId === loc.companyId).length;
      }

      sup.assignedGuardsCount = db.guards.filter((g) => g.supervisorId === sup.id).length;

      const parentClient = db.clients.find((c) => c.id === loc.clientId);
      if (parentClient && parentClient.status === 'Onboarding') {
        parentClient.status = 'Active';
      }

      const newSchedule = {
        id: `sch-${Date.now()}`,
        companyId: loc.companyId,
        locationId: loc.id,
        locationName: loc.name,
        supervisorId: sup.id,
        shiftType,
        startTime: schedTimes.startTime,
        endTime: schedTimes.endTime,
        date: new Date().toISOString().slice(0, 10),
        assignedGuardIds: [assignedGuard.id],
        assignedGuardNames: [assignedGuard.name],
        requiredGuards: loc.requiredGuards ?? 1,
        status: 'Scheduled' as const,
      };
      db.schedules.unshift(newSchedule);

      db.activities.unshift({
        id: `act-${Date.now()}`,
        companyId: loc.companyId,
        scope: 'company',
        type: 'assignment',
        message: `Assigned ${sup.name} (Supervisor) & ${assignedGuard.name} (Guard) to ${loc.name}`,
        timeAgo: 'Just now',
        createdAt: new Date().toISOString(),
        statusLabel: 'Deployed',
        tone: 'emerald',
      });

      db.notifications.unshift({
        id: `not-${Date.now()}`,
        roleTarget: 'supervisor',
        title: `New Station Assigned: ${loc.name}`,
        message: `${req.authUser!.name} assigned you to oversee ${loc.name} (${loc.clientName}) with guard ${assignedGuard.name}.`,
        timeAgo: 'Just now',
        read: false,
        tone: 'info',
      });

      db.notifications.unshift({
        id: `not-${Date.now() + 1}`,
        roleTarget: 'guard',
        title: `Station Assignment: ${loc.name}`,
        message: `You are assigned to ${loc.name} (${assignedGuard.postName}) under Supervisor ${sup.name}.`,
        timeAgo: 'Just now',
        read: false,
        tone: 'success',
      });

      return {
        location: loc,
        supervisor: enrichSupervisorForCompany(db, sup),
        guard: enrichGuardForCompany(db, assignedGuard),
        schedule: newSchedule,
        parentClient,
        createdSupervisor,
        createdGuard,
        createdGuardEmail,
      };
    });

    if ('error' in result) {
      res.status(result.status ?? 400).json({ error: result.error });
      return;
    }

    const smsPromises: Array<Promise<SmsTransactionRecord>> = [];

    if (result.parentClient && isValidSmsPhoneNumber(result.parentClient.contactPhone)) {
      smsPromises.push(
        dispatchRealTimeSms({
          companyId,
          recipientName: result.parentClient.contactName,
          recipientRole: 'client',
          to: result.parentClient.contactPhone,
          category: 'station_assignment',
          message: `${companyName}: Team assigned to ${result.location.name} (${result.guard.postName}, ${result.guard.shiftType} Shift). Guard: ${result.guard.name} (${result.guard.phone || 'On file'}). Supervisor: ${result.supervisor.name} (${result.supervisor.phone || 'On file'}).`,
        }),
      );
    }

    if (isValidSmsPhoneNumber(result.supervisor.phone)) {
      const supActivateUrl = newSupToken ? resolveActivationUrl(req, newSupToken) : resolveAppLoginUrl(req);
      const supMsg = result.createdSupervisor
        ? `${companyName}: Welcome ${result.supervisor.name} (${result.supervisor.employeeId})! Assigned to oversee ${result.location.name} (${result.location.clientName}) with Guard ${result.guard.name} (${result.guard.phone || 'N/A'}). Open your invite link to create your password: ${supActivateUrl}`
        : `${companyName}: Station assignment — oversee ${result.location.name} (${result.location.address}) with Guard ${result.guard.name} (${result.guard.phone || 'N/A'}) for ${result.guard.shiftType} Shift.`;
      const supPreview = result.createdSupervisor
        ? `${companyName}: Supervisor ${result.supervisor.name} (${result.supervisor.employeeId}) assigned to ${result.location.name}. Invite link sent via SMS.`
        : supMsg;

      smsPromises.push(
        dispatchRealTimeSms({
          companyId,
          recipientName: result.supervisor.name,
          recipientRole: 'supervisor',
          to: result.supervisor.phone,
          category: result.createdSupervisor ? 'supervisor_registration' : 'station_assignment',
          message: supMsg,
          messagePreview: supPreview,
        }),
      );
    }

    if (isValidSmsPhoneNumber(result.guard.phone)) {
      const grdActivateUrl = newGuardToken ? resolveActivationUrl(req, newGuardToken) : resolveAppLoginUrl(req);
      const grdMsg = result.createdGuard
        ? `${companyName}: Welcome ${result.guard.name} (${result.guard.employeeId})! Assigned to ${result.location.name} (${result.guard.postName}, ${result.guard.shiftType} Shift ${result.guard.shiftWindow}). Supervisor: ${result.supervisor.name} (${result.supervisor.phone || 'N/A'}). Open your invite link to create your password: ${grdActivateUrl}`
        : `${companyName}: Post assignment — ${result.location.name} (${result.guard.postName}), ${result.guard.shiftType} Shift (${result.guard.shiftWindow}). Supervisor: ${result.supervisor.name} (${result.supervisor.phone || 'N/A'}).`;
      const grdPreview = result.createdGuard
        ? `${companyName}: Guard ${result.guard.name} (${result.guard.employeeId}) assigned to ${result.location.name}. Invite link sent via SMS.`
        : grdMsg;

      smsPromises.push(
        dispatchRealTimeSms({
          companyId,
          recipientName: result.guard.name,
          recipientRole: 'guard',
          to: result.guard.phone,
          category: result.createdGuard ? 'guard_registration' : 'station_assignment',
          message: grdMsg,
          messagePreview: grdPreview,
        }),
      );
    }

    const smsDispatches = await Promise.all(smsPromises);

    broadcastEvent('location:assigned', result.location);
    if (result.createdSupervisor) {
      broadcastEvent('supervisor:created', result.supervisor);
    }
    broadcastEvent(result.createdGuard ? 'guard:created' : 'guard:updated', result.guard);
    broadcastEvent('schedule:created', result.schedule);
    res.json({
      location: result.location,
      supervisor: result.supervisor,
      guard: result.guard,
      schedule: result.schedule,
      smsDispatches,
    });
  });

  app.post('/api/company/reports/:id/verify', requireAuth, requireRole(['company']), requireActiveCompanySubscription, (req: AuthedRequest, res) => {
    const companyId = req.authUser!.companyId ?? '';
    const report = dbStore.mutate((db) => {
      const target = db.shiftReports.find((r) => r.id === req.params.id && r.companyId === companyId);
      if (!target) return null;
      target.status = 'Verified by Owner';
      target.verifiedAt = 'Just now';
      db.activities.unshift({
        id: `act-${Date.now()}`,
        companyId,
        scope: 'company',
        type: 'verification',
        message: `Owner verified shift report for ${target.locationName}`,
        timeAgo: 'Just now',
        createdAt: new Date().toISOString(),
        statusLabel: 'Verified',
        tone: 'emerald',
      });
      return target;
    });
    if (!report) {
      res.status(404).json({ error: 'Report not found' });
      return;
    }
    broadcastEvent('report:reviewed', report);
    res.json({ report });
  });

  app.post('/api/company/incidents/:id/status', requireAuth, requireRole(['company', 'supervisor']), requireActiveCompanySubscription, (req: AuthedRequest, res) => {
    const { status } = req.body as { status?: 'Open' | 'Investigating' | 'Resolved' | 'Escalated' };
    if (!status) {
      res.status(400).json({ error: 'Status is required' });
      return;
    }
    const companyId = req.authUser!.companyId ?? '';
    const updated = dbStore.mutate((db) => {
      const inc = db.incidents.find((i) => i.id === req.params.id && i.companyId === companyId);
      if (!inc) return null;
      inc.status = status;
      db.activities.unshift({
        id: `act-${Date.now()}`,
        companyId,
        scope: 'company',
        type: 'incident',
        message: `Incident ${inc.type} at ${inc.locationName} marked ${status}`,
        timeAgo: 'Just now',
        createdAt: new Date().toISOString(),
        statusLabel: status,
        tone: status === 'Resolved' ? 'emerald' : 'amber',
      });
      return inc;
    });
    if (!updated) {
      res.status(404).json({ error: 'Incident not found' });
      return;
    }
    broadcastEvent('incident:updated', updated);
    res.json({ incident: updated });
  });

  app.post('/api/company/sos/:id/acknowledge', requireAuth, requireRole(['company', 'supervisor']), requireActiveCompanySubscription, (req: AuthedRequest, res) => {
    const companyId = req.authUser!.companyId ?? '';
    const actorRole = req.authUser!.role;
    const actorId = req.authUser!.id;
    const actorName = req.authUser!.name;
    const nowIso = new Date().toISOString();

    const updated = dbStore.mutate((db) => {
      const alert = db.sosAlerts.find((a) => a.id === req.params.id && a.companyId === companyId);
      if (!alert) return null;
      if (actorRole === 'supervisor' && alert.supervisorId !== actorId) {
        return 'forbidden' as const;
      }
      if (alert.status === 'Resolved') {
        return alert;
      }
      alert.status = 'Acknowledged';
      alert.acknowledgedAt = alert.acknowledgedAt ?? nowIso;
      alert.acknowledgedBy = alert.acknowledgedBy ?? actorName;

      db.activities.unshift({
        id: `act-${Date.now()}`,
        companyId,
        scope: 'company',
        type: 'sos',
        message: `${actorName} acknowledged SOS panic alert for ${alert.guardName} at ${alert.locationName}`,
        timeAgo: 'Just now',
        createdAt: nowIso,
        statusLabel: 'Acknowledged',
        tone: 'amber',
      });
      return alert;
    });

    if (updated === 'forbidden') {
      res.status(403).json({ error: 'Forbidden: alert belongs to another supervisor' });
      return;
    }
    if (!updated) {
      res.status(404).json({ error: 'SOS alert not found' });
      return;
    }
    broadcastEvent('sos:updated', updated);
    res.json({ alert: updated });
  });

  app.post('/api/company/sos/:id/resolve', requireAuth, requireRole(['company', 'supervisor']), requireActiveCompanySubscription, (req: AuthedRequest, res) => {
    const companyId = req.authUser!.companyId ?? '';
    const actorRole = req.authUser!.role;
    const actorId = req.authUser!.id;
    const actorName = req.authUser!.name;
    const nowIso = new Date().toISOString();

    const updated = dbStore.mutate((db) => {
      const alert = db.sosAlerts.find((a) => a.id === req.params.id && a.companyId === companyId);
      if (!alert) return null;
      if (actorRole === 'supervisor' && alert.supervisorId !== actorId) {
        return 'forbidden' as const;
      }
      alert.status = 'Resolved';
      alert.acknowledgedAt = alert.acknowledgedAt ?? nowIso;
      alert.acknowledgedBy = alert.acknowledgedBy ?? actorName;
      alert.resolvedAt = nowIso;
      alert.resolvedBy = actorName;

      const guard = db.guards.find((g) => g.id === alert.guardId && g.companyId === companyId);
      if (guard && guard.lastActivity === 'SOS PANIC ALERT') {
        guard.lastActivity = 'SOS cleared by command';
      }

      db.activities.unshift({
        id: `act-${Date.now()}`,
        companyId,
        scope: 'company',
        type: 'sos',
        message: `${actorName} resolved SOS panic alert for ${alert.guardName} (${alert.locationName})`,
        timeAgo: 'Just now',
        createdAt: nowIso,
        statusLabel: 'Resolved',
        tone: 'emerald',
      });
      return alert;
    });

    if (updated === 'forbidden') {
      res.status(403).json({ error: 'Forbidden: alert belongs to another supervisor' });
      return;
    }
    if (!updated) {
      res.status(404).json({ error: 'SOS alert not found' });
      return;
    }
    broadcastEvent('sos:updated', updated);
    res.json({ alert: updated });
  });

  app.post('/api/announcements', requireAuth, requireRole(['company', 'supervisor']), requireActiveCompanySubscription, (req: AuthedRequest, res) => {
    const { title, body, audience, priority } = req.body as {
      title?: string;
      body?: string;
      audience?: 'All Personnel' | 'Supervisors Only' | 'Field Guards';
      priority?: 'Standard' | 'Urgent';
    };
    if (!title || !body) {
      res.status(400).json({ error: 'Title and announcement message are required' });
      return;
    }
    const companyId = req.authUser!.companyId ?? '';
    const created = dbStore.mutate((db) => {
      const item = {
        id: `ann-${Date.now()}`,
        companyId,
        title: title.trim(),
        body: body.trim(),
        audience: audience ?? 'All Personnel',
        author: `${req.authUser!.name} (${req.authUser!.role === 'company' ? 'Management' : 'Supervisor'})`,
        createdAt: 'Just now',
        priority: priority ?? 'Standard',
      };
      db.announcements.unshift(item);
      return item;
    });
    broadcastEvent('announcement:created', created);
    res.status(201).json({ announcement: created });
  });

  app.post('/api/company/schedules', requireAuth, requireRole(['company', 'supervisor']), requireActiveCompanySubscription, (req: AuthedRequest, res) => {
    const { locationId, shiftType, date, startTime, endTime, guardId } = req.body as {
      locationId?: string;
      shiftType?: 'Day' | 'Evening' | 'Night';
      date?: string;
      startTime?: string;
      endTime?: string;
      guardId?: string;
    };
    if (!locationId || !shiftType || !date) {
      res.status(400).json({ error: 'Location, shift type, and date are required' });
      return;
    }
    const companyId = req.authUser!.companyId ?? '';
    const result = dbStore.mutate((db) => {
      const companyLocations = db.locations.filter((l) => l.companyId === companyId);
      const loc = companyLocations.find((l) => l.id === locationId) ?? companyLocations[0];
      if (!loc) {
        return { error: 'Please create a location before creating a duty schedule.' };
      }
      const guard = db.guards.find((g) => g.id === guardId && g.companyId === companyId);
      const sch = {
        id: `sch-${Date.now()}`,
        companyId,
        locationId: loc.id,
        locationName: loc.name,
        supervisorId: loc.supervisorId,
        shiftType,
        startTime: startTime || '06:00',
        endTime: endTime || '14:00',
        date,
        assignedGuardIds: guard ? [guard.id] : [],
        assignedGuardNames: guard ? [guard.name] : ['Unassigned'],
        requiredGuards: loc.requiredGuards ?? 1,
        status: 'Scheduled' as const,
      };
      db.schedules.unshift(sch);
      return { schedule: sch };
    });

    if ('error' in result) {
      res.status(400).json({ error: result.error });
      return;
    }

    broadcastEvent('schedule:created', result.schedule);
    res.status(201).json({ schedule: result.schedule });
  });

  // =========================================================================
  // SUPERVISOR APIs (Strictly scoped to assigned guards/locations; NO company Live Map)
  // =========================================================================
  app.get('/api/supervisor/overview', requireAuth, requireRole(['supervisor']), (req: AuthedRequest, res) => {
    const db = dbStore.read();
    const supId = req.authUser!.id;
    const companyId = req.authUser!.companyId ?? '';
    const comp = db.companies.find((c) => c.id === companyId) ?? null;
    const accessLock = evaluateCompanyAccessLock(comp);

    if (accessLock.locked) {
      res.json({
        supervisor: req.authUser,
        accessLock,
        kpis: {
          assignedGuards: 0,
          guardsOnDuty: 0,
          incidentsNeedingAttention: 0,
          reportsAwaitingReview: 0,
          avgResponseMinutes: 0,
        },
        assignedGuards: [],
        assignedLocations: [],
        occurrences: [],
        incidents: [],
        shiftReports: [],
        schedules: [],
        attendance: [],
        announcements: [],
      });
      return;
    }

    const assignedGuards = db.guards.filter((g) => g.supervisorId === supId);
    const assignedLocations = db.locations.filter((l) => l.supervisorId === supId);
    const occurrences = db.occurrences.filter((o) => o.supervisorId === supId);
    const incidents = db.incidents.filter((i) => i.supervisorId === supId);
    const shiftReports = db.shiftReports.filter((r) => r.supervisorId === supId);
    const schedules = db.schedules.filter((s) => s.supervisorId === supId);
    const assignedGuardIds = new Set(assignedGuards.map((g) => g.id));
    const attendance = db.attendance.filter((a) => assignedGuardIds.has(a.guardId));
    const kpis = computeSupervisorMetrics(
      db.guards,
      db.incidents,
      db.shiftReports,
      supId,
      db.supervisorFleetOffset,
    );

    res.json({
      supervisor: req.authUser,
      accessLock,
      kpis,
      assignedGuards,
      assignedLocations,
      occurrences,
      incidents,
      shiftReports,
      schedules,
      attendance,
      announcements: db.announcements.filter((a) => a.companyId === companyId),
    });
  });

  app.post('/api/supervisor/occurrences/:id/acknowledge', requireAuth, requireRole(['supervisor']), requireActiveCompanySubscription, (req, res) => {
    const updated = dbStore.mutate((db) => {
      const occ = db.occurrences.find((o) => o.id === req.params.id);
      if (!occ) return null;
      occ.status = 'Acknowledged';
      return occ;
    });
    if (!updated) {
      res.status(404).json({ error: 'Occurrence not found' });
      return;
    }
    broadcastEvent('occurrence:updated', updated);
    res.json({ occurrence: updated });
  });

  app.post('/api/supervisor/reports/:id/review', requireAuth, requireRole(['supervisor']), requireActiveCompanySubscription, (req: AuthedRequest, res) => {
    const { action, reason } = req.body as { action?: 'finalize' | 'return'; reason?: string };
    if (!action || (action !== 'finalize' && action !== 'return')) {
      res.status(400).json({ error: 'Invalid review action' });
      return;
    }
    const validation = validateReportReviewAction(action, reason);
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const reviewerName = req.authUser!.name;
    const updated = dbStore.mutate((db) => {
      const report = db.shiftReports.find((r) => r.id === req.params.id);
      if (!report) return null;
      report.status = action === 'finalize' ? 'Finalized' : 'Returned for Correction';
      report.reviewReason = action === 'return' ? reason?.trim() : undefined;
      report.reviewedAt = 'Just now';

      const hist = db.guardShiftHistory.find((h) => h.id === report.id);
      if (hist) hist.reportStatus = report.status;

      db.activities.unshift({
        id: `act-${Date.now()}`,
        companyId: report.companyId,
        scope: 'company',
        type: 'review',
        message:
          action === 'finalize'
            ? `Supervisor finalized ${report.guardName}'s shift report (${report.locationName})`
            : `Supervisor returned ${report.guardName}'s shift report for correction`,
        timeAgo: 'Just now',
        createdAt: new Date().toISOString(),
        statusLabel: report.status,
        tone: action === 'finalize' ? 'emerald' : 'amber',
      });

      db.notifications.unshift({
        id: `not-${Date.now()}`,
        roleTarget: 'guard',
        title:
          action === 'finalize'
            ? 'Shift Report Finalized'
            : 'Shift Report Returned for Correction',
        message:
          action === 'finalize'
            ? `Your shift report for ${report.locationName} was finalized by ${reviewerName}.`
            : `Correction requested: ${report.reviewReason}`,
        timeAgo: 'Just now',
        read: false,
        tone: action === 'finalize' ? 'success' : 'warning',
      });

      return report;
    });

    if (!updated) {
      res.status(404).json({ error: 'Shift report not found' });
      return;
    }

    broadcastEvent('report:reviewed', updated);
    res.json({ report: updated });
  });

  // =========================================================================
  // GUARD MOBILE APIs
  // =========================================================================
  app.get('/api/guard/state', requireAuth, requireRole(['guard']), (req: AuthedRequest, res) => {
    const db = dbStore.read();
    const guardId = req.authUser!.id;
    const guard = db.guards.find((g) => g.id === guardId) ?? null;
    const companyId = guard?.companyId ?? req.authUser!.companyId ?? '';
    const comp = db.companies.find((c) => c.id === companyId) ?? null;
    const accessLock = evaluateCompanyAccessLock(comp);

    if (!guard || accessLock.locked) {
      res.json({
        guard: accessLock.locked ? null : guard,
        user: req.authUser,
        accessLock,
        companyName: comp?.name ?? req.authUser!.companyName ?? 'Company Workspace',
        isOnDuty: false,
        shiftStartedIso: null,
        activeSosAlert: null,
        todayOccurrences: [],
        todayIncidents: [],
        shiftHistory: [],
      });
      return;
    }

    const isOnDuty = guard.status === 'On Duty';
    const shiftStartedIso = db.guardActiveShiftIso[guard.id] ?? null;
    const activeSosAlert =
      db.sosAlerts.find((a) => a.guardId === guard.id && a.status !== 'Resolved') ?? null;

    res.json({
      guard,
      user: req.authUser,
      accessLock,
      companyName:
        comp?.name ??
        req.authUser!.companyName ??
        'Company Workspace',
      isOnDuty,
      shiftStartedIso,
      activeSosAlert,
      todayOccurrences: db.occurrences.filter((o) => o.guardId === guard.id),
      todayIncidents: db.incidents.filter((i) => i.guardId === guard.id),
      shiftHistory: db.guardShiftHistory.filter((h) => !h.guardId || h.guardId === guard.id),
    });
  });

  app.post('/api/guard/report-duty', requireAuth, requireRole(['guard']), requireActiveCompanySubscription, (req: AuthedRequest, res) => {
    const guardId = req.authUser!.id;
    const body = (req.body ?? {}) as {
      latitude?: unknown;
      longitude?: unknown;
      accuracy?: unknown;
      heading?: unknown;
      speed?: unknown;
    };
    const deviceCoords = parseCoordinatePair(body.latitude, body.longitude);
    const accuracyNum = Number(body.accuracy);
    const headingNum = Number(body.heading);
    const speedNum = Number(body.speed);

    const result = dbStore.mutate((db) => {
      const guard = db.guards.find((g) => g.id === guardId);
      if (!guard) return null;
      const nowIso = new Date().toISOString();
      const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const stationLoc = db.locations.find((l) => l.id === guard.locationId);

      guard.status = 'On Duty';
      guard.trackingState = 'On Duty';
      guard.shiftStartTime = timeStr;
      guard.lastActivity = 'Reported on duty';

      if (deviceCoords) {
        guard.latitude = deviceCoords.latitude;
        guard.longitude = deviceCoords.longitude;
        guard.gpsAccuracyMeters = Number.isFinite(accuracyNum) && accuracyNum > 0 ? Math.round(accuracyNum) : 10;
        guard.heading = Number.isFinite(headingNum) ? headingNum : null;
        guard.speedMps = Number.isFinite(speedNum) ? speedNum : null;
        guard.gpsSource = 'device';
        guard.lastGpsIso = nowIso;
        guard.lastGpsUpdate = 'Live GPS';
      } else if (stationLoc?.latitude !== undefined && stationLoc?.longitude !== undefined) {
        guard.latitude = stationLoc.latitude;
        guard.longitude = stationLoc.longitude;
        guard.gpsAccuracyMeters = 15;
        guard.heading = null;
        guard.speedMps = null;
        guard.gpsSource = 'station';
        guard.lastGpsIso = nowIso;
        guard.lastGpsUpdate = 'Station post';
      } else {
        guard.gpsSource = 'none';
        guard.lastGpsUpdate = 'Awaiting GPS';
      }

      db.guardActiveShiftIso[guard.id] = nowIso;

      db.attendance.unshift({
        id: `att-${Date.now()}`,
        companyId: guard.companyId,
        guardId: guard.id,
        guardName: guard.name,
        employeeId: guard.employeeId,
        locationName: guard.locationName,
        shiftDate: new Date().toISOString().slice(0, 10),
        scheduledStart: guard.shiftWindow.split(' - ')[0] ?? '06:00 AM',
        actualCheckIn: timeStr,
        checkOut: null,
        status: 'Active',
      });

      db.activities.unshift({
        id: `act-${Date.now()}`,
        companyId: guard.companyId,
        scope: 'company',
        type: 'checkin',
        message: `${guard.name} reported on duty at ${guard.locationName}`,
        timeAgo: 'Just now',
        createdAt: nowIso,
        statusLabel: 'On Duty',
        tone: 'emerald',
      });

      return { guard, shiftStartedIso: nowIso };
    });

    if (!result) {
      res.status(404).json({ error: 'No guard station assignment found for this account yet.' });
      return;
    }
    broadcastEvent('duty:updated', result.guard);
    if (result.guard.latitude !== undefined && result.guard.longitude !== undefined) {
      broadcastEvent('guard:location', result.guard);
    }
    res.json(result);
  });

  app.post('/api/guard/location', requireAuth, requireRole(['guard']), requireActiveCompanySubscription, (req: AuthedRequest, res) => {
    const body = (req.body ?? {}) as {
      latitude?: unknown;
      longitude?: unknown;
      accuracy?: unknown;
      heading?: unknown;
      speed?: unknown;
    };
    const coords = parseCoordinatePair(body.latitude, body.longitude);
    if (!coords) {
      res.status(400).json({ error: 'Valid latitude and longitude coordinates are required' });
      return;
    }

    const accuracyNum = Number(body.accuracy);
    const headingNum = Number(body.heading);
    const speedNum = Number(body.speed);
    const guardId = req.authUser!.id;
    const nowIso = new Date().toISOString();

    const updatedGuard = dbStore.mutate((db) => {
      const guard = db.guards.find((g) => g.id === guardId);
      if (!guard) return null;
      guard.latitude = coords.latitude;
      guard.longitude = coords.longitude;
      guard.gpsAccuracyMeters = Number.isFinite(accuracyNum) && accuracyNum > 0 ? Math.round(accuracyNum) : guard.gpsAccuracyMeters || 10;
      guard.heading = Number.isFinite(headingNum) ? headingNum : null;
      guard.speedMps = Number.isFinite(speedNum) ? speedNum : null;
      guard.gpsSource = 'device';
      guard.lastGpsIso = nowIso;
      guard.lastGpsUpdate = 'Live GPS';
      guard.trackingState = 'On Duty';
      return guard;
    });

    if (!updatedGuard) {
      res.status(404).json({ error: 'No guard station assignment found for this account yet.' });
      return;
    }

    broadcastEvent('guard:location', updatedGuard);
    res.json({ guard: updatedGuard });
  });

  app.post('/api/guard/occurrences', requireAuth, requireRole(['guard']), requireActiveCompanySubscription, (req: AuthedRequest, res) => {
    const { category, description, evidenceUrl, evidenceType, latitude, longitude, accuracy } = req.body as {
      category?: string;
      description?: string;
      evidenceUrl?: string;
      evidenceType?: 'photo' | 'video';
      latitude?: unknown;
      longitude?: unknown;
      accuracy?: unknown;
    };
    const validation = validateOccurrenceInput({ category, description });
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const deviceCoords = parseCoordinatePair(latitude, longitude);
    const accuracyNum = Number(accuracy);
    const guardId = req.authUser!.id;
    const result = dbStore.mutate((db) => {
      const guard = db.guards.find((g) => g.id === guardId);
      if (!guard) return null;
      if (deviceCoords) {
        guard.latitude = deviceCoords.latitude;
        guard.longitude = deviceCoords.longitude;
        guard.gpsAccuracyMeters = Number.isFinite(accuracyNum) && accuracyNum > 0 ? Math.round(accuracyNum) : guard.gpsAccuracyMeters;
        guard.gpsSource = 'device';
        guard.lastGpsIso = new Date().toISOString();
        guard.lastGpsUpdate = 'Live GPS';
      }
      const coordTag =
        guard.latitude !== undefined && guard.longitude !== undefined
          ? ` (${guard.latitude.toFixed(5)}, ${guard.longitude.toFixed(5)})`
          : '';
      const occ = {
        id: `occ-${Date.now()}`,
        companyId: guard.companyId,
        guardId: guard.id,
        guardName: guard.name,
        locationId: guard.locationId,
        locationName: guard.locationName,
        supervisorId: guard.supervisorId,
        shiftType: guard.shiftType,
        category: category as OccurrenceRecord['category'],
        description: description!.trim(),
        evidenceUrl,
        evidenceType,
        gpsLabel: `${guard.locationName} · ${guard.postName}${coordTag}`,
        createdAt: 'Just now',
        status: category === 'Suspicious Activity' ? ('Flagged' as const) : ('Logged' as const),
      };
      db.occurrences.unshift(occ);
      guard.lastActivity = `Logged ${category}`;
      db.activities.unshift({
        id: `act-${Date.now()}`,
        companyId: guard.companyId,
        scope: 'company',
        type: 'occurrence',
        message: `${guard.name} recorded ${category} at ${guard.locationName}`,
        timeAgo: 'Just now',
        createdAt: new Date().toISOString(),
        statusLabel: 'Logged',
        tone: 'blue',
      });
      return { occ, guard, coordsUpdated: Boolean(deviceCoords) };
    });

    if (!result) {
      res.status(404).json({ error: 'No guard station assignment found for this account yet.' });
      return;
    }

    if (result.coordsUpdated) {
      broadcastEvent('guard:location', result.guard);
    }
    broadcastEvent('occurrence:created', result.occ);
    res.status(201).json({ occurrence: result.occ });
  });

  app.post('/api/guard/incidents', requireAuth, requireRole(['guard']), requireActiveCompanySubscription, (req: AuthedRequest, res) => {
    const { type, severity, description, locationName, evidenceUrl, latitude, longitude, accuracy } = req.body as {
      type?: string;
      severity?: string;
      description?: string;
      locationName?: string;
      evidenceUrl?: string;
      latitude?: unknown;
      longitude?: unknown;
      accuracy?: unknown;
    };
    const validation = validateIncidentInput({ type, severity, description, locationName });
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const deviceCoords = parseCoordinatePair(latitude, longitude);
    const accuracyNum = Number(accuracy);
    const guardId = req.authUser!.id;
    const result = dbStore.mutate((db) => {
      const guard = db.guards.find((g) => g.id === guardId);
      if (!guard) return null;
      if (deviceCoords) {
        guard.latitude = deviceCoords.latitude;
        guard.longitude = deviceCoords.longitude;
        guard.gpsAccuracyMeters = Number.isFinite(accuracyNum) && accuracyNum > 0 ? Math.round(accuracyNum) : guard.gpsAccuracyMeters;
        guard.gpsSource = 'device';
        guard.lastGpsIso = new Date().toISOString();
        guard.lastGpsUpdate = 'Live GPS';
      }
      const inc = {
        id: `inc-${Date.now()}`,
        companyId: guard.companyId,
        guardId: guard.id,
        guardName: guard.name,
        locationId: guard.locationId,
        locationName: locationName!.trim(),
        supervisorId: guard.supervisorId,
        type: type!.trim(),
        severity: severity as IncidentRecord['severity'],
        description: description!.trim(),
        evidenceUrl,
        reportedAt: 'Just now',
        status: 'Open' as const,
      };
      db.incidents.unshift(inc);
      guard.lastActivity = `Reported ${type}`;
      db.activities.unshift({
        id: `act-${Date.now()}`,
        companyId: guard.companyId,
        scope: 'company',
        type: 'incident',
        message: `${severity} incident: ${type} at ${locationName}`,
        timeAgo: 'Just now',
        createdAt: new Date().toISOString(),
        statusLabel: severity ?? 'Alert',
        tone: severity === 'Critical' || severity === 'High' ? 'red' : 'amber',
      });
      db.notifications.unshift({
        id: `not-${Date.now()}`,
        roleTarget: 'supervisor',
        title: `${severity} Incident Reported`,
        message: `${guard.name} reported ${type} at ${locationName}.`,
        timeAgo: 'Just now',
        read: false,
        tone: severity === 'Critical' ? 'critical' : 'warning',
      });
      return { inc, guard, coordsUpdated: Boolean(deviceCoords) };
    });

    if (!result) {
      res.status(404).json({ error: 'No guard station assignment found for this account yet.' });
      return;
    }

    if (result.coordsUpdated) {
      broadcastEvent('guard:location', result.guard);
    }
    broadcastEvent('incident:created', result.inc);
    res.status(201).json({ incident: result.inc });
  });

  app.post('/api/guard/sos', requireAuth, requireRole(['guard']), requireActiveCompanySubscription, async (req: AuthedRequest, res) => {
    const body = (req.body ?? {}) as {
      latitude?: unknown;
      longitude?: unknown;
      accuracy?: unknown;
      note?: unknown;
    };
    const deviceCoords = parseCoordinatePair(body.latitude, body.longitude);
    const accuracyNum = Number(body.accuracy);
    const note = sanitizeSosNote(body.note);
    const guardId = req.authUser!.id;
    const nowIso = new Date().toISOString();

    const result = dbStore.mutate((db) => {
      const guard = db.guards.find((g) => g.id === guardId);
      if (!guard) return null;

      const stationLoc = db.locations.find((l) => l.id === guard.locationId);
      const supervisor = db.supervisors.find((s) => s.id === guard.supervisorId);
      const company = db.companies.find((c) => c.id === guard.companyId);

      let coordSource: SosAlertRecord['coordSource'] = 'none';
      if (deviceCoords) {
        guard.latitude = deviceCoords.latitude;
        guard.longitude = deviceCoords.longitude;
        guard.gpsAccuracyMeters =
          Number.isFinite(accuracyNum) && accuracyNum > 0
            ? Math.round(accuracyNum)
            : guard.gpsAccuracyMeters || 10;
        guard.gpsSource = 'device';
        guard.lastGpsIso = nowIso;
        guard.lastGpsUpdate = 'SOS Live GPS';
        guard.trackingState = 'On Duty';
        coordSource = 'device';
      } else if (guard.latitude !== undefined && guard.longitude !== undefined) {
        coordSource = guard.gpsSource === 'device' ? 'device' : 'station';
      } else if (stationLoc?.latitude !== undefined && stationLoc?.longitude !== undefined) {
        guard.latitude = stationLoc.latitude;
        guard.longitude = stationLoc.longitude;
        guard.gpsSource = 'station';
        guard.lastGpsIso = nowIso;
        guard.lastGpsUpdate = 'Station post';
        coordSource = 'station';
      }

      guard.lastActivity = 'SOS PANIC ALERT';

      const recentActive = db.sosAlerts.find(
        (a) =>
          a.guardId === guard.id &&
          a.status === 'Active' &&
          Date.now() - new Date(a.triggeredAt).getTime() < 4000,
      );

      let alert: SosAlertRecord;
      if (recentActive) {
        recentActive.latitude = guard.latitude;
        recentActive.longitude = guard.longitude;
        recentActive.accuracyMeters = guard.gpsAccuracyMeters ?? undefined;
        recentActive.coordSource = coordSource;
        if (note) recentActive.note = note;
        alert = recentActive;
      } else {
        alert = {
          id: `sos-${Date.now()}`,
          companyId: guard.companyId,
          guardId: guard.id,
          guardName: guard.name,
          employeeId: guard.employeeId,
          guardPhone: guard.phone,
          locationId: guard.locationId,
          locationName: guard.locationName,
          postName: guard.postName,
          supervisorId: guard.supervisorId,
          supervisorName: guard.supervisorName,
          latitude: guard.latitude,
          longitude: guard.longitude,
          accuracyMeters: guard.gpsAccuracyMeters ?? undefined,
          coordSource,
          note,
          status: 'Active',
          triggeredAt: nowIso,
        };
        db.sosAlerts.unshift(alert);
      }

      const coordText =
        alert.latitude !== undefined && alert.longitude !== undefined
          ? `GPS ${alert.latitude.toFixed(5)}, ${alert.longitude.toFixed(5)}`
          : 'GPS unavailable';

      const incident: IncidentRecord = {
        id: `inc-sos-${Date.now()}`,
        companyId: guard.companyId,
        guardId: guard.id,
        guardName: guard.name,
        locationId: guard.locationId,
        locationName: `${guard.locationName} (${guard.postName})`,
        supervisorId: guard.supervisorId,
        type: 'SOS Panic Alert',
        severity: 'Critical',
        description: note
          ? `SOS PANIC TRIGGERED (${coordText}): ${note}`
          : `SOS PANIC TRIGGERED by ${guard.name} at ${guard.locationName} (${coordText}). Immediate backup requested.`,
        reportedAt: 'Just now',
        status: 'Escalated',
      };
      db.incidents.unshift(incident);

      db.activities.unshift({
        id: `act-${Date.now()}`,
        companyId: guard.companyId,
        scope: 'company',
        type: 'sos',
        message: `SOS PANIC ALERT: ${guard.name} at ${guard.locationName} (${coordText})`,
        timeAgo: 'Just now',
        createdAt: nowIso,
        statusLabel: 'SOS Active',
        tone: 'red',
      });

      db.notifications.unshift({
        id: `not-sos-comp-${Date.now()}`,
        roleTarget: 'company',
        title: 'SOS PANIC ALERT',
        message: `${guard.name} (${guard.employeeId}) triggered SOS at ${guard.locationName} · ${coordText}.`,
        timeAgo: 'Just now',
        read: false,
        tone: 'critical',
      });

      db.notifications.unshift({
        id: `not-sos-sup-${Date.now() + 1}`,
        roleTarget: 'supervisor',
        title: 'SOS PANIC ALERT',
        message: `${guard.name} triggered SOS at ${guard.locationName} · ${coordText}.`,
        timeAgo: 'Just now',
        read: false,
        tone: 'critical',
      });

      return {
        alert,
        guard,
        incident,
        supervisor,
        companyName: company?.name ?? 'Sentinel GuardOps',
        coordText,
      };
    });

    if (!result) {
      res.status(404).json({ error: 'No guard station assignment found for this account yet.' });
      return;
    }

    if (result.guard.latitude !== undefined && result.guard.longitude !== undefined) {
      broadcastEvent('guard:location', result.guard);
    }
    broadcastEvent('incident:created', result.incident);
    broadcastEvent('sos:triggered', result.alert);

    let smsDispatch: SmsTransactionRecord | null = null;
    if (result.supervisor?.phone && isValidSmsPhoneNumber(result.supervisor.phone)) {
      smsDispatch = await dispatchRealTimeSms({
        companyId: result.alert.companyId,
        recipientName: result.supervisor.name,
        recipientRole: 'supervisor',
        to: result.supervisor.phone,
        category: 'sos_alert',
        message: `EMERGENCY SOS: ${result.alert.guardName} (${result.alert.employeeId}) triggered panic alert at ${result.alert.locationName} (${result.alert.postName}). ${result.coordText}.${note ? ` Note: ${note}` : ''}`,
      });
    }

    res.status(201).json({
      alert: result.alert,
      guard: result.guard,
      incident: result.incident,
      smsDispatch,
    });
  });

  app.post('/api/guard/close-shift', requireAuth, requireRole(['guard']), requireActiveCompanySubscription, (req: AuthedRequest, res) => {
    const { handoverNotes, finalSummary, reviewedConfirmed } = req.body as {
      handoverNotes?: string;
      finalSummary?: string;
      reviewedConfirmed?: boolean;
    };
    const validation = validateShiftCloseInput({ handoverNotes, finalSummary, reviewedConfirmed });
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const guardId = req.authUser!.id;
    const result = dbStore.mutate((db) => {
      const guard = db.guards.find((g) => g.id === guardId);
      if (!guard) return null;
      const endStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const occCount = db.occurrences.filter((o) => o.guardId === guard.id).length;
      const incCount = db.incidents.filter((i) => i.guardId === guard.id).length;
      const reportId = `sr-${Date.now()}`;

      const report: ShiftReportRecord = {
        id: reportId,
        companyId: guard.companyId,
        guardId: guard.id,
        guardName: guard.name,
        guardAvatar: guard.avatar,
        employeeId: guard.employeeId,
        locationId: guard.locationId,
        locationName: guard.locationName,
        supervisorId: guard.supervisorId,
        supervisorName: guard.supervisorName,
        shiftType: guard.shiftType,
        shiftDate: new Date().toISOString().slice(0, 10),
        shiftStart: guard.shiftStartTime ?? '06:00 AM',
        shiftEnd: endStr,
        submittedAt: 'Just now',
        attendanceStatus: `On Time (${guard.shiftStartTime ?? '06:00 AM'})`,
        occurrencesCount: occCount,
        incidentsCount: incCount,
        handoverNotes: handoverNotes!.trim(),
        finalSummary: finalSummary!.trim(),
        evidenceUrls: [],
        status: 'Awaiting Review',
      };

      db.shiftReports.unshift(report);
      db.guardShiftHistory.unshift({
        id: reportId,
        guardId: guard.id,
        date: report.shiftDate,
        postName: `${guard.locationName} — ${guard.postName}`,
        shiftWindow: guard.shiftWindow,
        checkIn: report.shiftStart,
        checkOut: endStr,
        occurrencesLogged: occCount,
        incidentsReported: incCount,
        reportStatus: 'Awaiting Review',
      });

      guard.status = 'Off Duty';
      guard.trackingState = 'Location Unavailable';
      guard.lastActivity = 'Shift closed & report submitted';
      guard.shiftStartTime = null;
      guard.heading = null;
      guard.speedMps = null;
      guard.gpsSource = 'none';
      db.guardActiveShiftIso[guard.id] = null;

      db.activities.unshift({
        id: `act-${Date.now()}`,
        companyId: guard.companyId,
        scope: 'company',
        type: 'review',
        message: `${guard.name} submitted final shift report for ${guard.locationName}`,
        timeAgo: 'Just now',
        createdAt: new Date().toISOString(),
        statusLabel: 'Awaiting Review',
        tone: 'amber',
      });

      return { report, guard };
    });

    if (!result) {
      res.status(404).json({ error: 'No guard station assignment found for this account yet.' });
      return;
    }

    broadcastEvent('guard:location', result.guard);
    broadcastEvent('report:submitted', result.report);
    res.status(201).json({ report: result.report });
  });

  // =========================================================================
  // SUPER ADMIN APIs
  // =========================================================================
  app.get('/api/admin/overview', requireAuth, requireRole(['admin']), (_req, res) => {
    const db = dbStore.read();
    const kpis = computeAdminMetrics(db.companies, db.systemHealth);
    const totalSmsSent = db.companies.reduce((sum, c) => sum + c.smsCreditsUsed, 0);
    const totalSmsLimit = db.companies.reduce((sum, c) => sum + c.smsCreditsLimit, 0);

    const billingMap = new Map<string, number>();
    for (const inv of db.invoices) {
      billingMap.set(inv.period, (billingMap.get(inv.period) ?? 0) + inv.amount);
    }
    const billingSeries = Array.from(billingMap.entries()).map(([month, revenue]) => ({
      month,
      revenue,
    }));

    res.json({
      kpis,
      companies: db.companies,
      onboardingQueue: db.companies.filter(
        (c) => c.approvalStatus === 'Pending' || c.approvalStatus === 'In Review',
      ),
      billingSeries,
      platformActivity: db.activities.filter((a) => a.scope === 'admin').slice(0, 8),
      systemHealth: db.systemHealth,
      platformUsers: db.platformUsers,
      invoices: db.invoices,
      moolrePayments: db.moolrePayments.slice(0, 50),
      billingConfig: {
        moolreConfigured: getMoolreEnvConfig().configured,
        smsGatewayConfigured: Boolean(
          process.env.SASUSYNC_API_KEY?.trim() && process.env.SASUSYNC_SENDER_ID?.trim(),
        ),
        superAdminPhone: resolveSuperAdminNotificationPhone(),
      },
      supportTickets: db.supportTickets,
      auditLogs: db.auditLogs,
      maintenance: db.maintenance,
      maintenanceHistory: db.maintenanceHistory,
      smsSummary: {
        creditsUsed: totalSmsSent,
        creditsLimit: totalSmsLimit,
        messagesSent:
          db.smsTransactions.filter((s) => s.status === 'sent' || s.status === 'queued').length ||
          totalSmsSent,
        failedMessages: db.smsTransactions.filter((s) => s.status === 'failed').length,
      },
    });
  });

  app.post('/api/admin/billing-settings', requireAuth, requireRole(['admin']), (req: AuthedRequest, res) => {
    const { superAdminPhone } = (req.body ?? {}) as { superAdminPhone?: string };
    const trimmed = String(superAdminPhone ?? '').trim();
    if (trimmed && !isValidSmsPhoneNumber(trimmed)) {
      res.status(400).json({ error: 'Please enter a valid Super-Admin notification phone number.' });
      return;
    }
    const normalized = trimmed ? normalizePhoneForSms(trimmed) : '';
    dbStore.mutate((db) => {
      db.platformSettings = {
        ...(db.platformSettings ?? {}),
        superAdminPhone: normalized,
      };
      db.auditLogs.unshift({
        id: `aud-${Date.now()}`,
        actor: req.authUser!.name,
        role: 'Super Admin',
        action: 'Updated Payment Notification Phone',
        target: normalized || 'Cleared',
        timestamp: new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC',
        ipAddress: resolveClientIp(req),
      });
    });
    res.json({
      superAdminPhone: resolveSuperAdminNotificationPhone(),
      moolreConfigured: getMoolreEnvConfig().configured,
      smsGatewayConfigured: Boolean(
        process.env.SASUSYNC_API_KEY?.trim() && process.env.SASUSYNC_SENDER_ID?.trim(),
      ),
    });
  });

  app.post('/api/admin/subscriptions/check-reminders', requireAuth, requireRole(['admin']), async (req: AuthedRequest, res) => {
    const result = await runRenewalReminderSweep(req);
    dbStore.mutate((db) => {
      db.auditLogs.unshift({
        id: `aud-${Date.now()}`,
        actor: req.authUser!.name,
        role: 'Super Admin',
        action: 'Renewal SMS Sweep',
        target: `${result.remindedCompanyIds.length} company reminder(s) sent`,
        timestamp: new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC',
        ipAddress: resolveClientIp(req),
      });
    });
    res.json(result);
  });

  app.post('/api/admin/maintenance', requireAuth, requireRole(['admin']), (req: AuthedRequest, res) => {
    const body = req.body as Partial<MaintenanceConfig>;
    const current = dbStore.read().maintenance;

    const nextTitle = body.title !== undefined ? body.title.trim() : current.title;
    const nextMessage = body.message !== undefined ? body.message.trim() : current.message;
    const nextDuration =
      body.estimatedDuration !== undefined
        ? body.estimatedDuration.trim()
        : current.estimatedDuration;

    const validation = validateMaintenanceConfigInput({
      title: nextTitle,
      message: nextMessage,
      estimatedDuration: nextDuration,
    });
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const nextEnabled = typeof body.enabled === 'boolean' ? body.enabled : current.enabled;
    const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
    const actionType: 'Enabled' | 'Disabled' | 'Updated' =
      nextEnabled !== current.enabled ? (nextEnabled ? 'Enabled' : 'Disabled') : 'Updated';

    const updated = dbStore.mutate((db) => {
      const nextConfig: MaintenanceConfig = {
        enabled: nextEnabled,
        title: nextTitle,
        message: nextMessage,
        severity: body.severity ?? current.severity,
        estimatedDuration: nextDuration,
        scheduledWindow:
          body.scheduledWindow !== undefined
            ? body.scheduledWindow.trim() || 'Immediate'
            : current.scheduledWindow,
        affectedScopes: {
          companyDashboard:
            body.affectedScopes?.companyDashboard ?? current.affectedScopes.companyDashboard,
          supervisorDashboard:
            body.affectedScopes?.supervisorDashboard ?? current.affectedScopes.supervisorDashboard,
          guardDashboard:
            body.affectedScopes?.guardDashboard ?? current.affectedScopes.guardDashboard,
        },
        allowReadOnlyAccess:
          typeof body.allowReadOnlyAccess === 'boolean'
            ? body.allowReadOnlyAccess
            : current.allowReadOnlyAccess,
        notifyUsersBanner:
          typeof body.notifyUsersBanner === 'boolean'
            ? body.notifyUsersBanner
            : current.notifyUsersBanner,
        contactNote:
          body.contactNote !== undefined ? body.contactNote.trim() : current.contactNote,
        updatedAt: timestamp,
        updatedBy: req.authUser!.name,
      };

      db.maintenance = nextConfig;
      db.maintenanceHistory.unshift({
        id: `mh-${Date.now()}`,
        action: actionType,
        title: nextConfig.title,
        severity: nextConfig.severity,
        duration: nextConfig.estimatedDuration,
        actor: req.authUser!.name,
        timestamp,
      });
      db.maintenanceHistory = db.maintenanceHistory.slice(0, 20);

      // Reflect maintenance state in Application Services system health record
      const appService = db.systemHealth.find((s) => s.id === 'svc-app');
      if (appService) {
        appService.status = nextConfig.enabled ? 'Maintenance' : 'Operational';
        appService.note = nextConfig.enabled
          ? `Maintenance mode active (${nextConfig.severity})`
          : 'Express API healthy';
      }

      db.activities.unshift({
        id: `act-${Date.now()}`,
        scope: 'admin',
        type: 'company',
        message:
          actionType === 'Enabled'
            ? `Platform maintenance enabled (${nextConfig.severity})`
            : actionType === 'Disabled'
              ? 'Platform maintenance disabled — systems operational'
              : `Maintenance configuration updated (${nextConfig.title})`,
        timeAgo: 'Just now',
        createdAt: new Date().toISOString(),
        statusLabel: nextConfig.enabled ? 'Maintenance' : 'Operational',
        tone: nextConfig.enabled ? 'amber' : 'emerald',
      });

      db.auditLogs.unshift({
        id: `aud-${Date.now()}`,
        actor: req.authUser!.name,
        role: 'Super Admin',
        action: `Maintenance ${actionType}`,
        target: `${nextConfig.title} (${nextConfig.estimatedDuration})`,
        timestamp,
        ipAddress: resolveClientIp(req),
      });

      return nextConfig;
    });

    broadcastEvent('maintenance:updated', updated);
    res.json({ maintenance: updated });
  });

  app.post('/api/admin/invoices', requireAuth, requireRole(['admin']), (req: AuthedRequest, res) => {
    const { companyId, amount, period, planName, status } = req.body as {
      companyId?: string;
      amount?: number;
      period?: string;
      planName?: string;
      status?: 'Paid' | 'Pending' | 'Overdue';
    };
    const numericAmount = Number(amount);
    if (!companyId || !period || !period.trim() || !Number.isFinite(numericAmount) || numericAmount <= 0) {
      res.status(400).json({ error: 'Valid company, billing period, and positive amount are required' });
      return;
    }

    const created = dbStore.mutate((db) => {
      const comp = db.companies.find((c) => c.id === companyId);
      if (!comp) return null;
      const invoiceId = `INV-${new Date().getFullYear()}-${String(1100 + db.invoices.length + 1)}`;
      const inv: BillingInvoiceRecord = {
        id: invoiceId,
        companyId: comp.id,
        companyName: comp.name,
        planName: (planName ?? comp.planName).trim(),
        amount: numericAmount,
        period: period.trim(),
        status: status ?? 'Pending',
        issuedAt: new Date().toISOString().slice(0, 10),
      };
      db.invoices.unshift(inv);
      db.activities.unshift({
        id: `act-${Date.now()}`,
        scope: 'admin',
        type: 'billing',
        message: `Generated invoice ${inv.id} for ${comp.name} (GH₵${inv.amount.toLocaleString()})`,
        timeAgo: 'Just now',
        createdAt: new Date().toISOString(),
        statusLabel: inv.status,
        tone: inv.status === 'Paid' ? 'emerald' : 'amber',
      });
      db.auditLogs.unshift({
        id: `aud-${Date.now()}`,
        actor: req.authUser!.name,
        role: 'Super Admin',
        action: 'Generated Invoice',
        target: `${inv.id} · ${comp.name}`,
        timestamp: new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC',
        ipAddress: resolveClientIp(req),
      });
      return inv;
    });

    if (!created) {
      res.status(404).json({ error: 'Company not found' });
      return;
    }

    broadcastEvent('billing:updated', created);
    res.status(201).json({ invoice: created });
  });

  app.post('/api/admin/invoices/:id/status', requireAuth, requireRole(['admin']), (req: AuthedRequest, res) => {
    const { status } = req.body as { status?: 'Paid' | 'Pending' | 'Overdue' };
    if (!status || !['Paid', 'Pending', 'Overdue'].includes(status)) {
      res.status(400).json({ error: 'Valid invoice status is required' });
      return;
    }

    const updated = dbStore.mutate((db) => {
      const inv = db.invoices.find((i) => i.id === req.params.id);
      if (!inv) return null;
      inv.status = status;
      db.activities.unshift({
        id: `act-${Date.now()}`,
        scope: 'admin',
        type: 'billing',
        message: `Invoice ${inv.id} (${inv.companyName}) marked ${status}`,
        timeAgo: 'Just now',
        createdAt: new Date().toISOString(),
        statusLabel: status,
        tone: status === 'Paid' ? 'emerald' : status === 'Overdue' ? 'red' : 'amber',
      });
      db.auditLogs.unshift({
        id: `aud-${Date.now()}`,
        actor: req.authUser!.name,
        role: 'Super Admin',
        action: `Invoice Marked ${status}`,
        target: `${inv.id} · ${inv.companyName}`,
        timestamp: new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC',
        ipAddress: resolveClientIp(req),
      });
      return inv;
    });

    if (!updated) {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }

    broadcastEvent('billing:updated', updated);
    res.json({ invoice: updated });
  });

  app.post('/api/admin/companies/:id/manage', requireAuth, requireRole(['admin']), async (req: AuthedRequest, res) => {
    const { action, forceWithoutPayment } = req.body as {
      action?: 'approve' | 'suspend' | 'activate' | 'renew';
      forceWithoutPayment?: boolean;
    };
    if (!action) {
      res.status(400).json({ error: 'Action is required' });
      return;
    }

    const existingComp = dbStore.read().companies.find((c) => c.id === req.params.id);
    if (!existingComp) {
      res.status(404).json({ error: 'Company not found' });
      return;
    }

    if (action === 'approve' && existingComp.paymentStatus !== 'Paid' && !forceWithoutPayment) {
      res.status(400).json({
        error:
          'This company has not completed a verified Moolre payment yet. Confirm payment or choose override approval.',
        code: 'PAYMENT_NOT_VERIFIED',
      });
      return;
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const updated = dbStore.mutate((db) => {
      const comp = db.companies.find((c) => c.id === req.params.id);
      if (!comp) return null;

      if (action === 'approve') {
        comp.approvalStatus = 'Approved';
        comp.subscriptionStatus = 'Active';
        comp.monthlyFee = MONTHLY_SUBSCRIPTION_FEE_GHS;
        comp.subscriptionStartedAt = comp.subscriptionStartedAt ?? nowIso;
        comp.subscriptionExpiresAt = computeNextMonthlyExpiryIso(comp.subscriptionExpiresAt, nowMs);
        comp.renewalReminderSentForExpiryIso = undefined;
      } else if (action === 'suspend') {
        comp.approvalStatus = 'Suspended';
      } else if (action === 'activate') {
        comp.approvalStatus = 'Approved';
        comp.subscriptionStatus = 'Active';
        comp.monthlyFee = MONTHLY_SUBSCRIPTION_FEE_GHS;
        if (!comp.subscriptionExpiresAt || new Date(comp.subscriptionExpiresAt).getTime() <= nowMs) {
          comp.subscriptionExpiresAt = computeNextMonthlyExpiryIso(comp.subscriptionExpiresAt, nowMs);
        }
      } else if (action === 'renew') {
        comp.subscriptionStatus = 'Active';
        comp.approvalStatus = 'Approved';
        comp.monthlyFee = MONTHLY_SUBSCRIPTION_FEE_GHS;
        comp.paymentStatus = 'Paid';
        comp.latestPaymentPaidAt = nowIso;
        comp.subscriptionExpiresAt = computeNextMonthlyExpiryIso(comp.subscriptionExpiresAt, nowMs);
        comp.renewalReminderSentForExpiryIso = undefined;
      }

      db.activities.unshift({
        id: `act-${Date.now()}`,
        scope: 'admin',
        type: 'company',
        message:
          action === 'approve'
            ? `Super-Admin verified & approved ${comp.name} (active until ${comp.subscriptionExpiresAt?.slice(0, 10)})`
            : `Company ${action}d — ${comp.name}`,
        timeAgo: 'Just now',
        createdAt: nowIso,
        statusLabel: comp.approvalStatus,
        tone: action === 'suspend' ? 'red' : 'emerald',
      });

      db.auditLogs.unshift({
        id: `aud-${Date.now()}`,
        actor: req.authUser!.name,
        role: 'Super Admin',
        action: `Company ${action}`,
        target: comp.name,
        timestamp: nowIso.replace('T', ' ').slice(0, 16) + ' UTC',
        ipAddress: resolveClientIp(req),
      });

      return comp;
    });

    if (!updated) {
      res.status(404).json({ error: 'Company not found' });
      return;
    }

    let approvalSmsDispatch: SmsTransactionRecord | undefined;
    if (action === 'approve' && updated.contactPhone) {
      const loginUrl = resolveAppLoginUrl(req);
      const approvalMessage = `Sentinel GuardOps Approved: Welcome ${updated.contactPerson}! Your account for ${updated.name} has been verified and activated. Access your dashboard here: ${loginUrl}`;
      approvalSmsDispatch = await dispatchRealTimeSms({
        companyId: updated.id,
        recipientName: updated.contactPerson,
        recipientRole: 'company',
        to: updated.contactPhone,
        category: 'company_approval',
        message: approvalMessage,
        messagePreview: `Approval & dashboard link sent to ${updated.name}`,
        bypassCreditLimit: true,
      });
    }

    broadcastEvent('company:updated', updated);
    res.json({ company: updated, approvalSmsDispatch });
  });

  app.delete('/api/admin/companies/:id', requireAuth, requireRole(['admin']), (req: AuthedRequest, res) => {
    const targetId = req.params.id;
    const nowIso = new Date().toISOString();
    const removed = dbStore.mutate((db) => {
      const comp = db.companies.find((c) => c.id === targetId);
      if (!comp) return null;

      const companyUsers = db.users.filter((u) => u.companyId === targetId);
      const companyUserIds = new Set(companyUsers.map((u) => u.id));
      const companyEmails = new Set(companyUsers.map((u) => u.email.toLowerCase()));
      const companyGuardIds = new Set(
        db.guards.filter((g) => g.companyId === targetId).map((g) => g.id),
      );

      db.companies = db.companies.filter((c) => c.id !== targetId);
      db.users = db.users.filter((u) => u.companyId !== targetId);
      db.platformUsers = db.platformUsers.filter(
        (pu) => pu.companyName !== comp.name && !companyEmails.has(pu.email.toLowerCase()),
      );
      db.clients = db.clients.filter((c) => c.companyId !== targetId);
      db.locations = db.locations.filter((l) => l.companyId !== targetId);
      db.supervisors = db.supervisors.filter((s) => s.companyId !== targetId);
      db.guards = db.guards.filter((g) => g.companyId !== targetId);
      db.schedules = db.schedules.filter((s) => s.companyId !== targetId);
      db.attendance = db.attendance.filter((a) => a.companyId !== targetId);
      db.occurrences = db.occurrences.filter((o) => o.companyId !== targetId);
      db.incidents = db.incidents.filter((i) => i.companyId !== targetId);
      db.shiftReports = db.shiftReports.filter((r) => r.companyId !== targetId);
      db.announcements = db.announcements.filter((a) => a.companyId !== targetId);
      db.invoices = db.invoices.filter((i) => i.companyId !== targetId);
      db.moolrePayments = db.moolrePayments.filter((p) => p.companyId !== targetId);
      db.smsTransactions = db.smsTransactions.filter((s) => s.companyId !== targetId);
      db.sosAlerts = db.sosAlerts.filter((a) => a.companyId !== targetId);
      db.activities = db.activities.filter(
        (a) => a.companyId !== targetId && !a.message.includes(comp.name),
      );
      for (const gid of companyGuardIds) {
        delete db.guardActiveShiftIso[gid];
      }

      db.activities.unshift({
        id: `act-${Date.now()}`,
        scope: 'admin',
        type: 'company',
        message: `Company deleted — ${comp.name}`,
        timeAgo: 'Just now',
        createdAt: nowIso,
        statusLabel: 'Deleted',
        tone: 'red',
      });

      db.auditLogs.unshift({
        id: `aud-${Date.now()}`,
        actor: req.authUser!.name,
        role: 'Super Admin',
        action: 'Company Deleted',
        target: comp.name,
        timestamp: nowIso.replace('T', ' ').slice(0, 16) + ' UTC',
        ipAddress: resolveClientIp(req),
      });

      return { company: comp, companyUserIds };
    });

    if (!removed) {
      res.status(404).json({ error: 'Company not found' });
      return;
    }

    for (const [tok, sess] of sessions.entries()) {
      if (removed.companyUserIds.has(sess.userId)) {
        sessions.delete(tok);
      }
    }

    broadcastEvent('company:deleted', {
      id: removed.company.id,
      name: removed.company.name,
    });
    res.json({ ok: true, removedCompanyId: removed.company.id });
  });

  app.post('/api/admin/tickets/:id/resolve', requireAuth, requireRole(['admin']), (req, res) => {
    const updated = dbStore.mutate((db) => {
      const tkt = db.supportTickets.find((t) => t.id === req.params.id);
      if (!tkt) return null;
      tkt.status = 'Resolved';
      tkt.updatedAt = 'Just now';
      return tkt;
    });
    if (!updated) {
      res.status(404).json({ error: 'Support ticket not found' });
      return;
    }
    res.json({ ticket: updated });
  });

  // Vite Dev Middleware or Static Production Serve
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(3000, '0.0.0.0', () => {
    console.log('Sentinel GuardOps server running on http://localhost:3000');
    void runRenewalReminderSweep().catch((err) => {
      console.warn('Initial renewal reminder sweep skipped:', err);
    });
    setInterval(() => {
      void runRenewalReminderSweep().catch((err) => {
        console.warn('Periodic renewal reminder sweep failed:', err);
      });
    }, 6 * 60 * 60 * 1000);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Sentinel GuardOps server:', err);
  process.exit(1);
});
