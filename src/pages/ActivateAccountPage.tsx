import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Moon,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { BrandLogo } from '../components/common/BrandLogo';
import { ScrollReveal } from '../components/common/ScrollMotion';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { authApi, type ActivationAccountInfo } from '../services/api';
import { usePageMeta } from '../utils/seo';

export function ActivateAccountPage() {
  usePageMeta(
    'Accept Invite & Create Password | Sentinel GuardOps',
    'Open your private Sentinel GuardOps invite link to create your Guard or Supervisor password.',
  );
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { setupPassword } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();

  const token = (searchParams.get('token') ?? '').trim();
  const [loadingInfo, setLoadingInfo] = useState(Boolean(token));
  const [accountInfo, setAccountInfo] = useState<ActivationAccountInfo['account'] | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(
    token ? null : 'A valid private invite link is required to create your portal password.',
  );

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setLoadingInfo(false);
      setAccountInfo(null);
      setTokenError('A valid private invite link is required to create your portal password.');
      return;
    }
    let active = true;
    setLoadingInfo(true);
    setTokenError(null);
    authApi
      .getActivationInfo(token)
      .then((res) => {
        if (!active) return;
        setAccountInfo(res.account);
      })
      .catch((err) => {
        if (!active) return;
        setAccountInfo(null);
        setTokenError(
          err instanceof Error
            ? err.message
            : 'This invite link is invalid or has already been used.',
        );
      })
      .finally(() => {
        if (active) setLoadingInfo(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!token) {
      setError('Invalid invite link.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const user = await setupPassword({ token, password, confirmPassword });
      showToast({
        title: 'Password created & account activated',
        description: `Welcome, ${user.name}. Redirecting to your ${user.role} portal.`,
        tone: 'success',
      });
      navigate(user.role === 'supervisor' ? '/supervisor' : '/guard', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete invite password setup');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F1F5F9] dark:bg-[#0B1324] text-slate-900 dark:text-slate-100 flex flex-col justify-between p-4 sm:p-6">
      <div className="w-full max-w-5xl mx-auto flex items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <Link to="/" className="focus:outline-none">
            <BrandLogo lightText={theme === 'dark'} />
          </Link>
          <Link
            to="/login"
            className="hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-[#10A878] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Sign In</span>
          </Link>
        </div>
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          className="p-2.5 rounded-xl border border-slate-200 dark:border-[#1E2E4A] bg-white dark:bg-[#121E36] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </div>

      <main className="w-full max-w-[480px] mx-auto my-8">
        <ScrollReveal
          immediate
          className="rounded-2xl border border-slate-200 dark:border-[#1E2E4A] bg-white dark:bg-[#121E36] p-6 sm:p-8 shadow-xl"
        >
          <div className="flex flex-col items-center text-center mb-6">
            <div className="w-11 h-11 rounded-2xl bg-[#10A878]/15 border border-[#10A878]/30 text-[#10A878] flex items-center justify-center mb-3">
              <KeyRound className="w-5 h-5" />
            </div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              Create Your Portal Password
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Accept your private invite to activate your Guard or Supervisor account
            </p>
          </div>

          {loadingInfo ? (
            <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Verifying your invite link...
            </div>
          ) : tokenError || !accountInfo ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-200 space-y-1.5">
                <div className="flex items-center gap-2 font-bold">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Invite Link Required</span>
                </div>
                <p>{tokenError ?? 'This invite link is invalid or has already been used.'}</p>
                <p className="text-[11px] opacity-90">
                  Open the private invite link sent to your phone via SMS, or ask your company owner
                  to copy and share your invite link from their dashboard.
                </p>
              </div>
              <Link
                to="/login"
                className="w-full h-11 rounded-xl bg-[#10A878] hover:bg-[#0E9369] text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors"
              >
                <span>Go to Sign In</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          ) : (
            <>
              <div className="mb-5 rounded-xl border border-[#10A878]/30 bg-[#10A878]/8 p-3.5 text-xs space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-bold text-[#10A878]">
                    <BadgeCheck className="w-4 h-4" />
                    Verified {accountInfo.role === 'supervisor' ? 'Supervisor' : 'Guard'} Invite
                  </span>
                  {accountInfo.employeeId && (
                    <span className="font-mono-tabular font-bold text-slate-700 dark:text-slate-200">
                      {accountInfo.employeeId}
                    </span>
                  )}
                </div>
                <p className="font-bold text-sm text-slate-900 dark:text-white">
                  {accountInfo.name}
                </p>
                <p className="text-slate-600 dark:text-slate-300">
                  {accountInfo.email}
                  {accountInfo.companyName ? ` · ${accountInfo.companyName}` : ''}
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-red-600 dark:text-red-300"
                >
                  {error}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label
                    htmlFor="activate-password"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Create Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="activate-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 8 characters"
                      className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-slate-200 dark:border-[#24395D] bg-slate-50 dark:bg-[#0D182D] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#10A878]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="activate-confirm"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Confirm Password
                  </label>
                  <div className="relative">
                    <ShieldCheck className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="activate-confirm"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter your password"
                      className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-[#24395D] bg-slate-50 dark:bg-[#0D182D] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#10A878]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-11 rounded-xl bg-[#10A878] hover:bg-[#0E9369] disabled:opacity-60 text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <span>{submitting ? 'Activating Account...' : 'Create Password & Enter Portal'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>

              <p className="mt-5 text-center text-xs text-slate-500 dark:text-slate-400">
                Already created your password?{' '}
                <Link to="/login" className="font-bold text-[#10A878] hover:underline">
                  Sign In
                </Link>
              </p>
            </>
          )}
        </ScrollReveal>
      </main>

      <footer className="text-center text-[11px] text-slate-500">
        Samley Technologies · Sentinel GuardOps Security Operations Platform
      </footer>
    </div>
  );
}
