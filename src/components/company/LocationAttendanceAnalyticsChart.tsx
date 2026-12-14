import React, { useMemo, useState } from 'react';
import { MapPin } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { EmptyState } from '../common/EmptyState';
import { useTheme } from '../../context/ThemeContext';
import type { LocationRecord } from '../../types/guardops';
import {
  ATTENDANCE_SLA_TARGET,
  buildLocationAttendanceAnalytics,
  type AttendanceSlaTier,
  type LocationAttendanceChartDatum,
} from '../../utils/operations';

interface LocationAttendanceAnalyticsChartProps {
  locations: LocationRecord[];
  cardCls: string;
}

type SortMode = 'highest' | 'lowest' | 'coverage';

const TIER_META: Record<
  AttendanceSlaTier,
  { label: string; textCls: string; swatchCls: string; gradientUrl: string }
> = {
  nominal: {
    label: 'On Target (≥90%)',
    textCls: 'text-emerald-600 dark:text-emerald-400',
    swatchCls: 'bg-[#10A878]',
    gradientUrl: 'url(#slaNominalGrad)',
  },
  watch: {
    label: 'Watch (75–89%)',
    textCls: 'text-amber-600 dark:text-amber-400',
    swatchCls: 'bg-amber-500',
    gradientUrl: 'url(#slaWatchGrad)',
  },
  critical: {
    label: 'Below SLA (<75%)',
    textCls: 'text-red-600 dark:text-red-400',
    swatchCls: 'bg-red-500',
    gradientUrl: 'url(#slaCriticalGrad)',
  },
};

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: LocationAttendanceChartDatum }>;
  isDark: boolean;
}

function AttendanceCustomTooltip({ active, payload, isDark }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0]?.payload;
  if (!item) return null;
  const tierInfo = TIER_META[item.tier];

  return (
    <div
      className={`min-w-[230px] rounded-xl border px-3.5 py-3 shadow-xl ${
        isDark
          ? 'bg-[#0F1E38]/95 border-[#263C61] text-slate-100'
          : 'bg-white/95 border-slate-200 text-slate-900'
      }`}
    >
      <div className="flex items-start justify-between gap-3 pb-2 border-b border-slate-200/70 dark:border-[#1E2E4A]">
        <div className="min-w-0">
          <p className="text-xs font-bold truncate">{item.name}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {item.clientName} · {item.zone}
          </p>
        </div>
        <span className={`font-mono-tabular text-sm font-extrabold shrink-0 ${tierInfo.textCls}`}>
          {item.attendanceRate}%
        </span>
      </div>

      <div className="pt-2 space-y-1 text-[11px]">
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-500 dark:text-slate-400">SLA Standing</span>
          <span className={`font-semibold ${tierInfo.textCls}`}>{tierInfo.label}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-500 dark:text-slate-400">Guards On Duty</span>
          <span className="font-mono-tabular font-semibold">
            {item.onDutyCount} / {item.assignedGuardsCount} ({item.coverageRate}%)
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-500 dark:text-slate-400">Site Status</span>
          <span className="font-semibold">{item.status}</span>
        </div>
      </div>
    </div>
  );
}

export function LocationAttendanceAnalyticsChart({
  locations,
  cardCls,
}: LocationAttendanceAnalyticsChartProps) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [sortMode, setSortMode] = useState<SortMode>('highest');

  const analytics = useMemo(
    () => buildLocationAttendanceAnalytics(locations, { sortBy: sortMode, limit: 8 }),
    [locations, sortMode],
  );

  return (
    <section className={cardCls} aria-label="Attendance Rate by Top Security Locations">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-100 dark:border-[#1D2D4A]">
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">
            Attendance Rate by Top Security Locations (%)
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {analytics.totalLocations === 0
              ? 'Site attendance compliance benchmarked against 90% SLA target'
              : `Showing top ${analytics.items.length} of ${analytics.totalLocations} tracked sites · ${ATTENDANCE_SLA_TARGET}% SLA target · Live roster data`}
          </p>
        </div>

        {analytics.totalLocations > 0 && (
          <div
            role="group"
            aria-label="Sort location performance chart"
            className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0C172C] border border-slate-200 dark:border-[#1E2E4A] self-start lg:self-auto"
          >
            {(
              [
                { id: 'highest', label: 'Top Performing' },
                { id: 'coverage', label: 'Most On-Duty' },
                { id: 'lowest', label: 'Needs Attention' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSortMode(opt.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  sortMode === opt.id
                    ? 'bg-white dark:bg-[#17294A] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {analytics.items.length === 0 ? (
        <div className="pt-4">
          <EmptyState
            title="No location analytics available yet"
            description="Add security locations and deploy guards to view site performance charts."
            icon={MapPin}
          />
        </div>
      ) : (
        <div className="pt-5 space-y-6">
          {/* Executive Summary Strip with Hairline Dividers */}
          <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-[#1E2E4A] pb-5 border-b border-slate-100 dark:border-[#1D2D4A]">
            <div className="px-4 py-2 first:pl-0">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Fleet Average Rate
              </p>
              <p className="font-mono-tabular text-xl font-bold text-slate-900 dark:text-white mt-0.5">
                {analytics.averageAttendance}%
              </p>
            </div>
            <div className="px-4 py-2">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                On-Duty Coverage
              </p>
              <p className="font-mono-tabular text-xl font-bold text-slate-900 dark:text-white mt-0.5">
                {analytics.totalOnDuty} / {analytics.totalAssigned}
              </p>
            </div>
            <div className="px-4 py-2">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Meeting {ATTENDANCE_SLA_TARGET}% SLA
              </p>
              <p className="font-mono-tabular text-xl font-bold text-[#10A878] mt-0.5">
                {analytics.locationsMeetingSla} / {analytics.totalLocations}
              </p>
            </div>
            <div className="px-4 py-2 min-w-0">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Leading Site
              </p>
              <p className="text-sm font-bold text-slate-900 dark:text-white mt-1 truncate">
                {analytics.topLocationName ?? '—'} ·{' '}
                <span className="font-mono-tabular text-[#10A878]">
                  {analytics.topLocationRate}%
                </span>
              </p>
            </div>
          </div>

          {/* Primary Recharts Visualization */}
          <div className="h-80 w-full" data-testid="location-attendance-chart">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={analytics.items}
                margin={{ top: 28, right: 64, left: -4, bottom: 8 }}
                barCategoryGap="24%"
              >
                <defs>
                  <linearGradient id="slaNominalGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#14C88F" stopOpacity={1} />
                    <stop offset="100%" stopColor="#09815C" stopOpacity={0.85} />
                  </linearGradient>
                  <linearGradient id="slaWatchGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#FBBF24" stopOpacity={1} />
                    <stop offset="100%" stopColor="#D97706" stopOpacity={0.88} />
                  </linearGradient>
                  <linearGradient id="slaCriticalGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#F87171" stopOpacity={1} />
                    <stop offset="100%" stopColor="#DC2626" stopOpacity={0.88} />
                  </linearGradient>
                </defs>

                <CartesianGrid
                  vertical={false}
                  strokeDasharray="4 4"
                  stroke={isDark ? '#1E2E4A' : '#E2E8F0'}
                />

                <XAxis
                  dataKey="shortName"
                  axisLine={false}
                  tickLine={false}
                  interval={0}
                  dy={8}
                  tick={{
                    fontSize: 12,
                    fontWeight: 600,
                    fill: isDark ? '#CBD5E1' : '#475569',
                  }}
                />

                <YAxis
                  domain={[0, 100]}
                  ticks={[0, 25, 50, 75, 90, 100]}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => `${v}%`}
                  tick={{
                    fontSize: 11,
                    fill: isDark ? '#94A3B8' : '#64748B',
                    fontFamily: 'JetBrains Mono, monospace',
                  }}
                />

                <ReferenceLine
                  y={ATTENDANCE_SLA_TARGET}
                  stroke="#10A878"
                  strokeDasharray="5 5"
                  strokeWidth={1.5}
                  label={{
                    value: `${ATTENDANCE_SLA_TARGET}% SLA`,
                    position: 'right',
                    fill: '#10A878',
                    fontSize: 11,
                    fontWeight: 700,
                    dx: 6,
                  }}
                />

                <Tooltip
                  cursor={{
                    fill: isDark ? 'rgba(16, 168, 120, 0.08)' : 'rgba(16, 168, 120, 0.06)',
                    radius: 8,
                  }}
                  content={<AttendanceCustomTooltip isDark={isDark} />}
                />

                <Bar
                  dataKey="attendanceRate"
                  maxBarSize={56}
                  radius={[8, 8, 2, 2]}
                  background={{
                    fill: isDark ? 'rgba(30, 46, 74, 0.35)' : 'rgba(241, 245, 249, 0.9)',
                    radius: 8,
                  }}
                  animationDuration={450}
                >
                  {analytics.items.map((entry) => (
                    <Cell key={entry.id} fill={TIER_META[entry.tier].gradientUrl} />
                  ))}
                  <LabelList
                    dataKey="attendanceRate"
                    position="top"
                    offset={8}
                    formatter={(val: unknown) => `${val}%`}
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      fill: isDark ? '#F1F5F9' : '#0F172A',
                      fontFamily: 'JetBrains Mono, monospace',
                    }}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Clean Unboxed Legend */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-[#1D2D4A] text-xs text-slate-600 dark:text-slate-300">
            <div className="flex flex-wrap items-center gap-5">
              {(['nominal', 'watch', 'critical'] as const).map((tierKey) => (
                <div key={tierKey} className="flex items-center gap-2">
                  <span
                    className={`w-2.5 h-2.5 rounded-sm ${TIER_META[tierKey].swatchCls}`}
                    aria-hidden="true"
                  />
                  <span>{TIER_META[tierKey].label}</span>
                </div>
              ))}
            </div>
            <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
              <span
                className="inline-block w-5 border-t-2 border-dashed border-[#10A878]"
                aria-hidden="true"
              />
              <span>90% Contractual SLA Benchmark</span>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
