import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  Lock,
  LogOut,
  Phone,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { BrandLogo } from '../common/BrandLogo';
import { StatusBadge } from '../common/StatusBadge';
import { EmptyState } from '../common/EmptyState';
import { billingApi } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { MONTHLY_SUBSCRIPTION_FEE_GHS } from '../../utils/operations';
import type {
  BillingInvoiceRecord,
  CompanyAccessEvaluation,
  CompanyAccountRecord,
  MoolrePaymentChannel,
  MoolrePaymentRecord,
} from '../../types/guardops';

interface CompanyLockAndBillingGateProps {
  mode: 'locked-gate' | 'billing-page';
  companyName: string;
  companyProfile: CompanyAccountRecord | null;
  accessLock: CompanyAccessEvaluation;
  moolreConfigured: boolean;
  invoices: BillingInvoiceRecord[];
  moolrePayments: MoolrePaymentRecord[];
  activeGuardsCount?: number;
  locationsCount?: number;
  initialVerifyRef?: string | null;
  onRefreshData: () => Promise<void> | void;
}

const CHANNEL_OPTIONS: Array<{
  id: MoolrePaymentChannel;
  label: string;
  sub: string;
}> = [
  { id: 'MTN', label: 'MTN MoMo', sub: 'Direct mobile prompt' },
  { id: 'Telecel', label: 'Telecel Cash', sub: 'Direct mobile prompt' },
  { id: 'AT', label: 'AT Money', sub: 'Direct mobile prompt' },
  { id: 'LINK', label: 'Moolre Web Checkout', sub: 'Hosted card & MoMo link' },
];

export function CompanyLockAndBillingGate({
  mode,
  companyName,
  companyProfile,
  accessLock,
  moolreConfigured,
  invoices,
  moolrePayments,
  activeGuardsCount = 0,
  locationsCount = 0,
  initialVerifyRef,
  onRefreshData,
}: CompanyLockAndBillingGateProps) {
  const { logout } = useAuth();
  const { showToast } = useToast();

  const [channel, setChannel] = useState<MoolrePaymentChannel>('MTN');
  const [payerPhone, setPayerPhone] = useState(companyProfile?.contactPhone ?? '');
  const [submittingCheckout, setSubmittingCheckout] = useState(false);
  const [verifyingRef, setVerifyingRef] = useState<string | null>(null);
  const [activePaymentLink, setActivePaymentLink] = useState<string | null>(null);
  const [activeRef, setActiveRef] = useState<string | null>(
    initialVerifyRef || companyProfile?.latestPaymentRef || null,
  );
  const [statusError, setStatusError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!payerPhone && companyProfile?.contactPhone) {
      setPayerPhone(companyProfile.contactPhone);
    }
  }, [companyProfile?.contactPhone, payerPhone]);

  useEffect(() => {
    if (initialVerifyRef) {
      setActiveRef(initialVerifyRef);
    }
  }, [initialVerifyRef]);

  const pendingPayments = moolrePayments.filter((p) => p.status === 'Pending');
  const latestPendingRef = activeRef || pendingPayments[0]?.externalRef || null;

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusError(null);
    setSubmittingCheckout(true);
    try {
      const res = await billingApi.initiateMoolreCheckout({
        channel,
        payerPhone: channel === 'LINK' ? undefined : payerPhone,
      });
      setActiveRef(res.payment.externalRef);
      setActivePaymentLink(res.paymentLinkUrl ?? null);
      showToast({
        title: res.settled ? 'Moolre payment confirmed' : 'Moolre payment initiated',
        description: res.message,
        tone: 'success',
      });
      await onRefreshData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to start Moolre payment';
      setStatusError(msg);
      showToast({
        title: 'Moolre checkout failed',
        description: msg,
        tone: 'error',
      });
    } finally {
      setSubmittingCheckout(false);
    }
  };

  const handleVerifyPayment = async (refToVerify: string) => {
    setStatusError(null);
    setVerifyingRef(refToVerify);
    try {
      const res = await billingApi.verifyMoolrePayment(refToVerify);
      if (res.paid) {
        showToast({
          title: 'Payment Verified on Moolre',
          description:
            companyProfile?.approvalStatus === 'Approved'
              ? 'Your 30-day subscription has been renewed.'
              : 'Super-Admin has been notified via SMS to verify and approve your dashboard.',
          tone: 'success',
        });
        await onRefreshData();
      } else if (res.status === 'Failed') {
        setStatusError(res.message ?? 'Payment was declined or cancelled on Moolre.');
        showToast({
          title: 'Payment not completed',
          description: res.message ?? 'Transaction failed on Moolre.',
          tone: 'error',
        });
        await onRefreshData();
      } else {
        showToast({
          title: 'Awaiting MoMo Confirmation',
          description: res.message ?? 'Please approve the prompt on your phone, then verify again.',
          tone: 'info',
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to verify Moolre status';
      setStatusError(msg);
      showToast({
        title: 'Verification error',
        description: msg,
        tone: 'error',
      });
    } finally {
      setVerifyingRef(null);
    }
  };

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshData();
    } finally {
      setRefreshing(false);
    }
  };

  const monthlyFee = companyProfile?.monthlyFee || MONTHLY_SUBSCRIPTION_FEE_GHS;
  const smsUsed = companyProfile?.smsCreditsUsed ?? 0;
  const smsLimit = companyProfile?.smsCreditsLimit ?? 1000;
  const expiryText = companyProfile?.subscriptionExpiresAt
    ? new Date(companyProfile.subscriptionExpiresAt).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : 'Not active yet';

  const cardCls =
    'rounded-xl border border-slate-200 dark:border-[#1E2E4A] bg-white dark:bg-[#121E36] p-5';

  const isPendingApproval = accessLock.reason === 'pending_approval';
  const isSuspended = accessLock.reason === 'suspended';

  const onboardingSteps = [
    { label: 'Register Company', done: true },
    {
      label: `Pay GH₵${monthlyFee} (Moolre)`,
      done: companyProfile?.paymentStatus === 'Paid' && accessLock.reason !== 'subscription_expired',
      active: accessLock.reason === 'payment_required' || accessLock.reason === 'subscription_expired',
    },
    {
      label: 'Super-Admin SMS Approval',
      done: companyProfile?.approvalStatus === 'Approved',
      active: isPendingApproval,
    },
    {
      label: 'Dashboard Unlocked',
      done: !accessLock.locked,
      active: false,
    },
  ];

  const mainContent = (
    <div className="space-y-6">
      {/* Subscription Lifecycle Banner (Locked or Active) */}
      <section
        className={`rounded-2xl border p-5 sm:p-6 ${
          accessLock.locked
            ? isPendingApproval
              ? 'border-amber-500/40 bg-amber-500/10'
              : 'border-red-500/35 bg-red-500/5 dark:bg-red-950/20'
            : accessLock.needsRenewalSoon
              ? 'border-amber-500/40 bg-amber-500/10'
              : 'border-[#10A878]/35 bg-[#10A878]/5'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div
              className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                accessLock.locked
                  ? isPendingApproval
                    ? 'bg-amber-500 text-white'
                    : 'bg-red-600 text-white'
                  : 'bg-[#10A878] text-white'
              }`}
            >
              {accessLock.locked ? (
                isPendingApproval ? (
                  <Clock className="w-5 h-5" />
                ) : (
                  <Lock className="w-5 h-5" />
                )
              ) : (
                <ShieldCheck className="w-5 h-5" />
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
                  {accessLock.title}
                </h2>
                <StatusBadge
                  label={
                    accessLock.locked
                      ? companyProfile?.approvalStatus === 'Approved'
                        ? 'Expired'
                        : companyProfile?.paymentStatus === 'Paid'
                          ? 'Pending Approval'
                          : 'Payment Required'
                      : 'Active'
                  }
                  tone={
                    accessLock.locked
                      ? isPendingApproval
                        ? 'amber'
                        : 'red'
                      : accessLock.needsRenewalSoon
                        ? 'amber'
                        : 'emerald'
                  }
                  compact
                />
              </div>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1 max-w-2xl leading-relaxed">
                {accessLock.message}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleManualRefresh()}
            className="h-10 px-4 rounded-xl border border-slate-200 dark:border-[#24395D] bg-white dark:bg-[#121E36] hover:border-[#10A878] text-xs font-bold text-slate-800 dark:text-white inline-flex items-center gap-2 shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Checking...' : 'Refresh Status'}</span>
          </button>
        </div>

        {/* 4-Step Activation Tracker */}
        <div className="mt-5 pt-4 border-t border-slate-200/70 dark:border-white/10 grid grid-cols-2 lg:grid-cols-4 gap-3">
          {onboardingSteps.map((step, index) => (
            <div
              key={step.label}
              className={`rounded-xl border px-3 py-2.5 text-xs flex items-center gap-2.5 ${
                step.done
                  ? 'border-[#10A878]/40 bg-[#10A878]/10 text-slate-900 dark:text-white'
                  : step.active
                    ? 'border-amber-500/50 bg-amber-500/10 text-slate-900 dark:text-white'
                    : 'border-slate-200 dark:border-[#1E2E4A] bg-white/60 dark:bg-[#0D182D] text-slate-400'
              }`}
            >
              <span
                className={`w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 ${
                  step.done
                    ? 'bg-[#10A878] text-white'
                    : step.active
                      ? 'bg-amber-500 text-white'
                      : 'bg-slate-200 dark:bg-[#1E2E4A] text-slate-500'
                }`}
              >
                {step.done ? '✓' : index + 1}
              </span>
              <span className="font-semibold truncate">{step.label}</span>
            </div>
          ))}
        </div>
      </section>

      {/* Plan Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className={cardCls}>
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <CreditCard className="w-4 h-4 text-[#10A878]" />
            <span>Monthly Plan Fee</span>
          </div>
          <p className="text-xl font-bold tabular-nums mt-2">GH₵{monthlyFee.toLocaleString()}</p>
          <p className="text-xs text-slate-500 mt-1">Billed every 30 days via Moolre</p>
        </div>

        <div className={cardCls}>
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <CalendarClock className="w-4 h-4 text-[#10A878]" />
            <span>Cycle Expiry</span>
          </div>
          <p className="text-xl font-bold tabular-nums mt-2">{expiryText}</p>
          <p className="text-xs text-slate-500 mt-1">
            {accessLock.daysRemaining !== null
              ? `${accessLock.daysRemaining} day(s) remaining`
              : companyProfile?.approvalStatus ?? 'Pending'}
          </p>
        </div>

        <div className={cardCls}>
          <span className="text-xs text-slate-400">Registered Roster</span>
          <p className="text-xl font-bold tabular-nums mt-2">{activeGuardsCount}</p>
          <p className="text-xs text-slate-500 mt-1">
            Across {companyProfile?.locationsCount ?? locationsCount} sites
          </p>
        </div>

        <div className={cardCls}>
          <span className="text-xs text-slate-400">SMS Alert Credits</span>
          <p className="text-xl font-bold tabular-nums mt-2">
            {smsUsed.toLocaleString()} / {smsLimit.toLocaleString()}
          </p>
          <p className="text-xs text-slate-500 mt-1">10-day SMS reminders enabled</p>
        </div>
      </div>

      {/* Main Content Grid: Moolre Checkout or Verification Pending + Invoices */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className={`${cardCls} lg:col-span-7`}>
          {isPendingApproval ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-[#10A878]" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Moolre Payment Received — Pending Super-Admin Approval
                </h3>
              </div>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Super-Admin has received an automated SMS alert with your Moolre payment reference.
                Once verified and approved, your dashboard unlocks immediately and you will receive
                an SMS confirmation with your direct login link at{' '}
                <strong className="font-mono-tabular text-slate-900 dark:text-white">
                  {companyProfile?.contactPhone || 'your registered phone'}
                </strong>
                .
              </p>

              <div className="rounded-xl border border-slate-200 dark:border-[#1E2E4A] bg-slate-50 dark:bg-[#0D182D] p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <span className="text-slate-400 block">Moolre Reference</span>
                  <span className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                    {companyProfile?.latestPaymentRef ?? 'Confirmed'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block">Amount Paid</span>
                  <span className="font-bold tabular-nums text-[#10A878]">
                    GH₵{(companyProfile?.latestPaymentAmount ?? monthlyFee).toLocaleString()}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block">Verification Status</span>
                  <span className="font-bold text-amber-500">Awaiting Super-Admin</span>
                </div>
              </div>
            </div>
          ) : isSuspended ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-red-500">
                <AlertTriangle className="w-5 h-5" />
                <h3 className="text-base font-bold">Workspace Access Suspended</h3>
              </div>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                Please contact Sentinel GuardOps administration to review and reactivate{' '}
                <strong>{companyName}</strong>.
              </p>
            </div>
          ) : (
            <form onSubmit={handleCheckout} className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Pay Monthly Subscription via Moolre
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {companyProfile?.approvalStatus === 'Approved'
                      ? 'Extends your active access by 30 days immediately upon payment confirmation.'
                      : 'Triggers Super-Admin SMS payment alert for verification & approval.'}
                  </p>
                </div>
                <span className="text-lg font-extrabold tabular-nums text-[#10A878]">
                  GH₵{monthlyFee.toFixed(2)}
                </span>
              </div>

              {!moolreConfigured && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-700 dark:text-amber-300 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Moolre API keys (<code>MOOLRE_API_USER</code>, <code>MOOLRE_API_PUBKEY</code>,{' '}
                    <code>MOOLRE_API_KEY</code>, <code>MOOLRE_ACCOUNT_NUMBER</code>) are not
                    configured on the server yet. Real Moolre transactions require these credentials.
                  </span>
                </div>
              )}

              {statusError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs font-semibold text-red-600 dark:text-red-300"
                >
                  {statusError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {CHANNEL_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setChannel(opt.id)}
                    className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      channel === opt.id
                        ? 'border-[#10A878] bg-[#10A878]/10'
                        : 'border-slate-200 dark:border-[#24395D] bg-slate-50 dark:bg-[#0D182D] hover:border-[#10A878]/50'
                    }`}
                  >
                    <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <Smartphone className="w-3.5 h-3.5 text-[#10A878]" />
                      {opt.label}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {opt.sub}
                    </p>
                  </button>
                ))}
              </div>

              {channel !== 'LINK' && (
                <div>
                  <label
                    htmlFor="moolre-payer-phone"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Mobile Money Number ({channel}) *
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="moolre-payer-phone"
                      type="tel"
                      required
                      value={payerPhone}
                      onChange={(e) => setPayerPhone(e.target.value)}
                      placeholder="024 555 0190 or +233245550190"
                      className="w-full h-11 pl-10 pr-3.5 rounded-xl border border-slate-200 dark:border-[#24395D] bg-slate-50 dark:bg-[#0D182D] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-[#10A878]"
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="submit"
                  disabled={submittingCheckout}
                  className="h-11 px-5 rounded-xl bg-[#10A878] hover:bg-[#0E9369] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <CreditCard className="w-4 h-4" />
                  <span>
                    {submittingCheckout
                      ? 'Connecting to Moolre...'
                      : channel === 'LINK'
                        ? `Generate Moolre Checkout (GH₵${monthlyFee})`
                        : `Send ${channel} Prompt (GH₵${monthlyFee})`}
                  </span>
                </button>

                {activePaymentLink && (
                  <a
                    href={activePaymentLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-11 px-4 rounded-xl bg-[#10213D] hover:bg-[#193055] text-white text-xs font-bold inline-flex items-center gap-2"
                  >
                    <span>Open Moolre Payment Page</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>

              {latestPendingRef && (
                <div className="mt-4 rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">
                      Pending Moolre Reference:{' '}
                      <span className="font-mono-tabular">{latestPendingRef}</span>
                    </p>
                    <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                      Approved the MoMo prompt or finished Moolre Web Checkout? Click verify to
                      confirm settlement.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={verifyingRef === latestPendingRef}
                    onClick={() => void handleVerifyPayment(latestPendingRef)}
                    className="h-9 px-4 rounded-lg bg-[#10A878] hover:bg-[#0E9369] disabled:opacity-60 text-white font-bold shrink-0 cursor-pointer"
                  >
                    {verifyingRef === latestPendingRef
                      ? 'Verifying Moolre...'
                      : 'Verify Moolre Payment'}
                  </button>
                </div>
              )}
            </form>
          )}
        </div>

        {/* Payment & Invoice History */}
        <div className={`${cardCls} lg:col-span-5`}>
          <h3 className="text-sm font-bold mb-3">Moolre Payments &amp; Invoices</h3>
          {moolrePayments.length === 0 && invoices.length === 0 ? (
            <EmptyState
              title="No payments or invoices yet"
              description="Your Moolre subscription payments and monthly billing invoices will appear here."
              icon={CreditCard}
            />
          ) : (
            <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
              {moolrePayments.map((pay) => (
                <div
                  key={pay.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-[#1E2E4A] bg-slate-50/70 dark:bg-[#0D182D] flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-bold font-mono-tabular truncate">{pay.externalRef}</p>
                    <p className="text-slate-500">
                      Moolre ({pay.channel}) · {pay.createdAt.slice(0, 10)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-bold tabular-nums">GH₵{pay.amount.toLocaleString()}</span>
                    <StatusBadge
                      label={pay.status}
                      tone={pay.status === 'Paid' ? 'emerald' : pay.status === 'Failed' ? 'red' : 'amber'}
                      compact
                    />
                    {pay.status === 'Pending' && (
                      <button
                        type="button"
                        disabled={verifyingRef === pay.externalRef}
                        onClick={() => void handleVerifyPayment(pay.externalRef)}
                        className="px-2 py-1 rounded bg-[#10A878] text-white text-[10px] font-bold cursor-pointer"
                      >
                        {verifyingRef === pay.externalRef ? '...' : 'Verify'}
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {invoices
                .filter((inv) => !moolrePayments.some((p) => p.invoiceId === inv.id))
                .map((inv) => (
                  <div
                    key={inv.id}
                    className="flex items-center justify-between py-2.5 border-b last:border-b-0 border-slate-100 dark:border-[#1D2D4A] text-xs"
                  >
                    <div>
                      <p className="font-bold font-mono-tabular">{inv.id}</p>
                      <p className="text-slate-500">
                        {inv.period} · {inv.planName}
                      </p>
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
    </div>
  );

  if (mode === 'billing-page') {
    return (
      <div className="space-y-5">
        <div>
          <h2 className="text-lg font-bold">Subscription &amp; Billing</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {companyName} · Enterprise Plan (GH₵{monthlyFee.toLocaleString()} / month via Moolre)
          </p>
        </div>
        {mainContent}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0B1324] text-slate-900 dark:text-white flex flex-col">
      <header className="h-16 border-b border-slate-200 dark:border-[#1E2E4A] bg-white dark:bg-[#0E1930] px-4 sm:px-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <BrandLogo size="sm" />
          <div className="hidden sm:block pl-3 border-l border-slate-200 dark:border-[#1E2E4A]">
            <p className="text-xs font-bold">{companyName}</p>
            <p className="text-[11px] text-slate-400">Subscription &amp; Activation Lock Guard</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void logout()}
          className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-[#24395D] text-xs font-semibold inline-flex items-center gap-1.5 hover:border-red-500 hover:text-red-500 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out</span>
        </button>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8">
        {mainContent}
      </main>
    </div>
  );
}
