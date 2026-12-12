import React from 'react';
import { motion } from 'motion/react';
import { ArrowUpRight, ArrowDownRight, Minus } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { EASE_ARCHITECTURAL } from './ScrollMotion';

export type KpiTone = 'navy' | 'emerald' | 'amber' | 'indigo';

interface KpiCardProps {
  label: string;
  value: string | number;
  trend?: string;
  trendDirection?: 'up' | 'down' | 'flat';
  tone: KpiTone;
  icon: LucideIcon;
  onClick?: () => void;
}

const TONE_STYLES: Record<KpiTone, string> = {
  navy: 'bg-[#10213D] text-white border-[#1E355C]',
  emerald: 'bg-[#10A878] text-white border-[#16BC87]',
  amber: 'bg-[#F5820D] text-white border-[#FB9832]',
  indigo: 'bg-[#6B4CE6] text-white border-[#8065EC]',
};

export function KpiCard({
  label,
  value,
  trend,
  trendDirection = 'up',
  tone,
  icon: Icon,
  onClick,
}: KpiCardProps) {
  const cardContent = (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
            <Icon className="w-5 h-5 text-white" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-medium text-white/85 truncate">{label}</p>
            <p className="text-2xl font-bold tracking-tight tabular-nums text-white mt-0.5">
              {value}
            </p>
          </div>
        </div>
      </div>
      {trend && (
        <div className="mt-2.5 flex items-center gap-1 text-xs font-medium text-white/90 tabular-nums">
          {trendDirection === 'down' ? (
            <ArrowDownRight className="w-3.5 h-3.5 shrink-0" />
          ) : trendDirection === 'flat' ? (
            <Minus className="w-3.5 h-3.5 shrink-0 opacity-80" />
          ) : (
            <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{trend}</span>
        </div>
      )}
    </>
  );

  if (onClick) {
    return (
      <motion.button
        type="button"
        onClick={onClick}
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        whileHover={{ y: -2 }}
        whileTap={{ scale: 0.99 }}
        transition={{ duration: 0.25, ease: EASE_ARCHITECTURAL }}
        className={`w-full text-left rounded-xl border p-4 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#10A878] ${TONE_STYLES[tone]}`}
      >
        {cardContent}
      </motion.button>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: EASE_ARCHITECTURAL }}
      className={`w-full text-left rounded-xl border p-4 ${TONE_STYLES[tone]}`}
    >
      {cardContent}
    </motion.div>
  );
}
