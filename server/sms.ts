import crypto from 'node:crypto';
import { dbStore } from './database.ts';
import { broadcastEvent } from './realtime.ts';
import {
  MONTHLY_SUBSCRIPTION_FEE_GHS,
  evaluateCompanyAccessLock,
  isCompanyEligibleForRenewalReminder,
  isValidSmsPhoneNumber,
  normalizePhoneForSms,
} from '../src/utils/operations.ts';
import type {
  SmsCategory,
  SmsDispatchStatus,
  SmsRecipientRole,
  SmsTransactionRecord,
} from '../src/types/guardops.ts';

export async function dispatchRealTimeSms(params: {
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

export async function runRenewalReminderSweep(baseUrl?: string): Promise<{
  checkedCount: number;
  remindedCompanyIds: string[];
  dispatches: SmsTransactionRecord[];
}> {
  const db = dbStore.read();
  const nowMs = Date.now();
  const eligible = db.companies.filter((c) => isCompanyEligibleForRenewalReminder(c, nowMs));
  const remindedCompanyIds: string[] = [];
  const dispatches: SmsTransactionRecord[] = [];
  const base = (baseUrl ?? process.env.APP_URL ?? '').replace(/\/$/, '');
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
