import React from 'react';
import {
  AlertTriangle,
  BookOpen,
  Building2,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileCheck2,
  MapPin,
  Shield,
  Users,
} from 'lucide-react';
import { BrandLogo } from '../common/BrandLogo';
import { StatusBadge } from '../common/StatusBadge';

interface ShowcasePin {
  id: string;
  mapX: number;
  mapY: number;
  state: 'On Duty' | 'Location Stale';
}

const SHOWCASE_PINS: ShowcasePin[] = [
  { id: 'pin-sector-a', mapX: 34, mapY: 42, state: 'On Duty' },
  { id: 'pin-sector-b', mapX: 56, mapY: 50, state: 'On Duty' },
  { id: 'pin-sector-c', mapX: 70, mapY: 36, state: 'Location Stale' },
];

function ShowcaseVectorMap({
  heightClass = 'h-56',
  showLegend = true,
}: {
  heightClass?: string;
  showLegend?: boolean;
}) {
  return (
    <div className="flex flex-col">
      <div
        className={`relative w-full ${heightClass} rounded-xl overflow-hidden border border-slate-200 dark:border-[#1E2E4A] bg-[#E8EFF7] dark:bg-[#0D1A30] select-none`}
      >
        <svg
          viewBox="0 0 800 440"
          className="w-full h-full object-cover"
          preserveAspectRatio="xMidYMid slice"
          aria-hidden="true"
        >
          <rect width="800" height="440" className="fill-[#EAF0F6] dark:fill-[#0F1C34]" />
          <path d="M30 40 L170 40 L150 150 L20 140 Z" className="fill-[#D4EBDD] dark:fill-[#132E33]" />
          <path d="M570 260 L770 250 L780 410 L550 400 Z" className="fill-[#D4EBDD] dark:fill-[#132E33]" />
          <path
            d="M-20 110 C180 120, 290 210, 420 280 C520 335, 620 390, 740 460 L820 460 L820 390 C680 330, 560 270, 460 215 C320 140, 210 60, -20 55 Z"
            className="fill-[#BED8F6] dark:fill-[#163159]"
          />
          <g className="stroke-white dark:stroke-[#1E3358]" strokeLinecap="round">
            <path d="M0 95 L800 135" strokeWidth="6" />
            <path d="M0 245 L800 205" strokeWidth="7" />
            <path d="M0 355 L800 325" strokeWidth="5" />
            <path d="M165 0 L195 440" strokeWidth="6" />
            <path d="M395 0 L375 440" strokeWidth="7" />
            <path d="M590 0 L620 440" strokeWidth="6" />
          </g>
        </svg>
        {SHOWCASE_PINS.map((pin) => {
          const pinBg =
            pin.state === 'On Duty'
              ? 'bg-[#10A878] border-white dark:border-[#0B1324]'
              : 'bg-amber-500 border-white dark:border-[#0B1324]';
          return (
            <div
              key={pin.id}
              style={{ left: `${pin.mapX}%`, top: `${pin.mapY}%` }}
              className="absolute -translate-x-1/2 -translate-y-1/2 z-10"
            >
              <span className={`flex items-center justify-center w-7 h-7 rounded-full border-2 shadow-md ${pinBg}`}>
                <MapPin className="w-3.5 h-3.5 text-white" />
              </span>
            </div>
          );
        })}
        <div className="absolute bottom-3 left-3 z-20 px-2.5 py-1 rounded-md bg-[#10213D]/85 text-white text-[11px] font-medium backdrop-blur-sm">
          Real-Time Ghana GPS · Active Posts Only
        </div>
      </div>
      {showLegend && (
        <div className="flex flex-wrap items-center gap-5 mt-3 text-xs font-medium text-slate-600 dark:text-slate-300">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#10A878]" aria-hidden="true" />
            <span>On Duty</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500" aria-hidden="true" />
            <span>Location Stale</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-slate-500" aria-hidden="true" />
            <span>Location Unavailable</span>
          </div>
        </div>
      )}
    </div>
  );
}

interface PreviewKpiTileProps {
  label: string;
  value: string;
  tone: 'navy' | 'emerald' | 'amber' | 'indigo';
  icon: typeof Shield;
}

const PREVIEW_TONE_CLASSES: Record<PreviewKpiTileProps['tone'], string> = {
  navy: 'bg-[#10213D] border-[#1E355C] text-white',
  emerald: 'bg-[#10A878] border-[#16BC87] text-white',
  amber: 'bg-[#F5820D] border-[#FB9832] text-white',
  indigo: 'bg-[#6B4CE6] border-[#8065EC] text-white',
};

function PreviewKpiTile({ label, value, tone, icon: Icon }: PreviewKpiTileProps) {
  return (
    <div className={`rounded-xl border p-2.5 sm:p-3 ${PREVIEW_TONE_CLASSES[tone]}`}>
      <div className="flex items-center gap-2">
        <div className="w-7 h-7 rounded-lg bg-white/15 flex items-center justify-center shrink-0">
          <Icon className="w-3.5 h-3.5 text-white" />
        </div>
        <div className="min-w-0">
          <p className="text-[10px] font-semibold text-white/85 whitespace-nowrap">{label}</p>
          <p className="text-xs sm:text-sm font-bold tracking-tight text-white leading-tight">
            {value}
          </p>
        </div>
      </div>
    </div>
  );
}

export function HeroProductPreview() {
  return (
    <div className="relative mx-auto w-full max-w-2xl">
      {/* Desktop Command Preview Frame */}
      <div className="rounded-2xl border border-slate-200 dark:border-[#1E355C] bg-white dark:bg-[#0E1A32] shadow-2xl overflow-hidden">
        {/* Browser Chrome */}
        <div className="h-9 px-4 bg-[#10213D] border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-slate-500/60" />
            <span className="w-2.5 h-2.5 rounded-full bg-slate-500/60" />
            <span className="w-2.5 h-2.5 rounded-full bg-slate-500/60" />
          </div>
          <span className="text-[11px] font-semibold text-slate-300">
            Company Operations Dashboard
          </span>
          <span className="text-[11px] font-semibold text-[#10A878]">Live View</span>
        </div>

        {/* App Shell */}
        <div className="p-4 sm:p-5 bg-[#F1F5F9] dark:bg-[#0B1324] space-y-4">
          <div className="flex items-center justify-between gap-2">
            <BrandLogo size="sm" lightText={false} />
            <StatusBadge label="Live Operations" compact />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <PreviewKpiTile label="On Duty" value="Live GPS" tone="navy" icon={Shield} />
            <PreviewKpiTile label="Locations" value="Multi-Site" tone="emerald" icon={MapPin} />
            <PreviewKpiTile label="SOS & Alerts" value="Instant" tone="amber" icon={AlertTriangle} />
            <PreviewKpiTile label="Attendance" value="Verified" tone="indigo" icon={Clock} />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
            <div className="sm:col-span-3 rounded-xl border border-slate-200 dark:border-[#1E2E4A] bg-white dark:bg-[#121E36] p-3">
              <div className="flex items-center justify-between mb-2">
                <p className="text-xs font-bold text-slate-900 dark:text-white">
                  Live Guard Locations
                </p>
                <span className="text-[11px] font-semibold text-[#10A878]">On Duty Only</span>
              </div>
              <ShowcaseVectorMap heightClass="h-44" showLegend={false} />
            </div>

            <div className="sm:col-span-2 rounded-xl border border-slate-200 dark:border-[#1E2E4A] bg-white dark:bg-[#121E36] p-3 flex flex-col justify-between">
              <div>
                <p className="text-xs font-bold text-slate-900 dark:text-white mb-2.5">
                  Operations Stream
                </p>
                <div className="space-y-2.5 text-[11px]">
                  <div className="p-2 rounded-lg bg-slate-50 dark:bg-[#0D182D] border border-slate-100 dark:border-[#1E2E4A]">
                    <p className="font-semibold text-slate-800 dark:text-slate-100">
                      Duty check-in verification
                    </p>
                    <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                      GPS-stamped post arrival
                    </p>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-50 dark:bg-[#0D182D] border border-slate-100 dark:border-[#1E2E4A]">
                    <p className="font-semibold text-slate-800 dark:text-slate-100">
                      Supervisor shift sign-off
                    </p>
                    <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                      Two-stage report audit
                    </p>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-50 dark:bg-[#0D182D] border border-slate-100 dark:border-[#1E2E4A]">
                    <p className="font-semibold text-slate-800 dark:text-slate-100">
                      Real-time SMS &amp; SOS alerts
                    </p>
                    <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                      Instant command dispatch
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Overlapping Mobile Guard App Frame on Large Screens */}
      <div className="hidden sm:block sm:w-60 sm:ml-auto sm:-mt-28 sm:mr-3 relative z-10 rounded-2xl border-2 border-[#1E355C] bg-[#0B1324] shadow-2xl overflow-hidden">
        <div className="h-7 px-3 bg-[#10213D] flex items-center justify-between border-b border-white/10">
          <span className="text-[11px] font-bold text-white">Guard Mobile</span>
          <span className="text-[11px] font-semibold text-[#10A878]">On Duty</span>
        </div>
        <div className="p-3 space-y-2.5 text-white">
          <div className="rounded-lg bg-[#10213D] p-2.5 border border-[#1E355C]">
            <p className="text-[11px] text-slate-300">Assigned Post</p>
            <p className="text-xs font-bold mt-0.5 truncate">Station Post · Active Shift</p>
          </div>
          <div className="h-9 rounded-lg bg-[#10A878] flex items-center justify-center gap-1.5 text-xs font-bold text-white">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>REPORT ON DUTY</span>
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <div className="rounded-lg bg-[#121E36] border border-[#1E2E4A] p-2 text-center font-semibold">
              Observation
            </div>
            <div className="rounded-lg bg-[#121E36] border border-[#1E2E4A] p-2 text-center font-semibold">
              Incident
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

interface PortalFrameProps {
  portalId: 'company' | 'supervisor' | 'guard';
}

export function PortalMockupFrame({ portalId }: PortalFrameProps) {
  if (portalId === 'company') {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-[#1E2E4A] bg-[#F1F5F9] dark:bg-[#0B1324] p-4 sm:p-6 shadow-lg space-y-4">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#1E2E4A] pb-3">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-[#10A878]" />
            <span className="text-xs font-bold text-slate-900 dark:text-white">
              Security Company Management Console
            </span>
          </div>
          <StatusBadge label="Live Workspace" compact />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <PreviewKpiTile label="On Duty" value="Live GPS" tone="navy" icon={Shield} />
          <PreviewKpiTile label="Locations" value="Multi-Site" tone="emerald" icon={MapPin} />
          <PreviewKpiTile label="Incidents" value="Real-Time" tone="amber" icon={AlertTriangle} />
          <PreviewKpiTile label="Attendance" value="Tracked" tone="indigo" icon={Users} />
        </div>
        <ShowcaseVectorMap heightClass="h-56" />
      </div>
    );
  }

  if (portalId === 'supervisor') {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-[#1E2E4A] bg-[#F1F5F9] dark:bg-[#0B1324] p-4 sm:p-6 shadow-lg space-y-4">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#1E2E4A] pb-3">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-[#10A878]" />
            <span className="text-xs font-bold text-slate-900 dark:text-white">
              Supervisor Command &amp; Report Review
            </span>
          </div>
          <StatusBadge label="Field Ops" compact />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <PreviewKpiTile label="Assigned" value="Team Scope" tone="navy" icon={Users} />
          <PreviewKpiTile label="On Duty" value="Live Sync" tone="emerald" icon={CheckCircle2} />
          <PreviewKpiTile label="Open Alerts" value="Priority" tone="amber" icon={AlertTriangle} />
          <PreviewKpiTile label="Review Queue" value="Verified" tone="indigo" icon={FileCheck2} />
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-[#1E2E4A] bg-white dark:bg-[#121E36] divide-y divide-slate-200 dark:divide-[#1E2E4A]">
          {[
            {
              title: 'Shift Handover Verification · Assigned Station',
              status: 'Awaiting Review',
            },
            {
              title: 'Perimeter Patrol Audit · Client Post',
              status: 'Finalized',
            },
            {
              title: 'Field Incident Escalation · Priority Follow-Up',
              status: 'Investigating',
            },
          ].map((row) => (
            <div key={row.title} className="px-4 py-3 flex items-center justify-between gap-3">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                {row.title}
              </span>
              <StatusBadge label={row.status} compact />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="flex justify-center py-2">
      <div className="w-full max-w-[340px] rounded-3xl border-4 border-[#10213D] bg-[#0B1324] text-white p-4 shadow-2xl space-y-3.5">
        <div className="flex items-center justify-between pb-2 border-b border-white/10">
          <BrandLogo size="sm" lightText />
          <StatusBadge label="On Duty" compact />
        </div>
        <div className="rounded-xl bg-[#121E36] border border-[#1E355C] p-3.5 space-y-1.5">
          <p className="text-[11px] font-semibold text-slate-400">Assigned Site &amp; Post</p>
          <p className="text-sm font-bold text-white">Client Security Station</p>
          <div className="flex items-center justify-between text-xs text-slate-300 pt-1">
            <span>Assigned Post Gate</span>
            <span className="font-mono-tabular text-[#10A878] font-bold">Active Shift</span>
          </div>
        </div>
        <div className="h-11 rounded-xl bg-[#10A878] text-white text-xs font-bold flex items-center justify-center gap-2">
          <CheckCircle2 className="w-4 h-4" />
          <span>REPORT ON DUTY</span>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-xl bg-[#121E36] border border-[#1E2E4A] p-3 flex flex-col items-center gap-1.5 text-center">
            <BookOpen className="w-4 h-4 text-[#10A878]" />
            <span className="text-xs font-semibold">Record Observation</span>
          </div>
          <div className="rounded-xl bg-[#121E36] border border-[#1E2E4A] p-3 flex flex-col items-center gap-1.5 text-center">
            <AlertTriangle className="w-4 h-4 text-amber-400" />
            <span className="text-xs font-semibold">Report Incident</span>
          </div>
          <div className="rounded-xl bg-[#121E36] border border-[#1E2E4A] p-3 flex flex-col items-center gap-1.5 text-center">
            <Camera className="w-4 h-4 text-blue-400" />
            <span className="text-xs font-semibold">Capture Evidence</span>
          </div>
          <div className="rounded-xl bg-[#121E36] border border-[#1E2E4A] p-3 flex flex-col items-center gap-1.5 text-center">
            <FileCheck2 className="w-4 h-4 text-emerald-400" />
            <span className="text-xs font-semibold">Close Shift</span>
          </div>
        </div>
      </div>
    </div>
  );
}
