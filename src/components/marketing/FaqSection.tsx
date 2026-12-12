import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Plus, Minus } from 'lucide-react';
import { FAQ_ITEMS, type FaqItem } from '../../data/marketingContent';
import { ScrollReveal, ScrollStagger, ScrollStaggerItem } from '../common/ScrollMotion';

export function FaqSection() {
  const midpoint = Math.ceil(FAQ_ITEMS.length / 2);
  const [openIndices, setOpenIndices] = useState<Set<number>>(() => new Set([0, midpoint]));

  const allExpanded = openIndices.size === FAQ_ITEMS.length;

  const toggleIndex = (idx: number) => {
    setOpenIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) {
        next.delete(idx);
      } else {
        next.add(idx);
      }
      return next;
    });
  };

  const toggleAll = () => {
    if (allExpanded) {
      setOpenIndices(new Set());
    } else {
      setOpenIndices(new Set(FAQ_ITEMS.map((_, idx) => idx)));
    }
  };

  const leftColumn = FAQ_ITEMS.slice(0, midpoint).map((item, offset) => ({
    item,
    idx: offset,
  }));
  const rightColumn = FAQ_ITEMS.slice(midpoint).map((item, offset) => ({
    item,
    idx: midpoint + offset,
  }));

  const renderFaqCard = (item: FaqItem, idx: number) => {
    const isOpen = openIndices.has(idx);
    const numLabel = String(idx + 1).padStart(2, '0');
    const panelId = `faq-answer-${idx}`;
    const triggerId = `faq-trigger-${idx}`;

    return (
      <ScrollStaggerItem key={item.question} hoverLift>
        <div
          className={`rounded-xl border transition-all duration-200 motion-reduce:transition-none ${
            isOpen
              ? 'border-[#10A878]/45 dark:border-[#10A878]/40 bg-white dark:bg-[#121E36] shadow-[0_10px_28px_-12px_rgba(16,33,61,0.12)] dark:shadow-[0_12px_30px_-12px_rgba(0,0,0,0.45)]'
              : 'border-slate-200/90 dark:border-[#1E2E4A] bg-white/95 dark:bg-[#101A30] hover:border-slate-300 dark:hover:border-[#2C4268]'
          }`}
        >
          <button
            id={triggerId}
            type="button"
            aria-expanded={isOpen}
            aria-controls={panelId}
            onClick={() => toggleIndex(idx)}
            className="w-full px-5 sm:px-6 py-4.5 sm:py-5 flex items-start justify-between gap-4 text-left cursor-pointer rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[#10A878] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#0D162B]"
          >
            <div className="flex items-start gap-3.5 min-w-0">
              <span
                className={`font-mono-tabular text-xs font-semibold pt-0.5 shrink-0 transition-colors duration-150 ${
                  isOpen
                    ? 'text-[#10A878]'
                    : 'text-slate-400 dark:text-slate-500'
                }`}
              >
                {numLabel}
              </span>
              <span className="text-[15px] font-bold leading-snug text-[#10213D] dark:text-white">
                {item.question}
              </span>
            </div>

            <span
              aria-hidden="true"
              className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 transition-colors duration-150 ${
                isOpen
                  ? 'bg-[#10A878] border-[#10A878] text-white'
                  : 'bg-slate-50 dark:bg-[#16233E] border-slate-200 dark:border-[#25385A] text-slate-500 dark:text-slate-300'
              }`}
            >
              {isOpen ? <Minus className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            </span>
          </button>

          <div
            id={panelId}
            role="region"
            aria-labelledby={triggerId}
            className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
              isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
            }`}
          >
            <div className="overflow-hidden">
              <div className="px-5 sm:px-6 pb-5 pt-0.5">
                <div className="pl-8 pt-3.5 border-t border-slate-100 dark:border-[#1E2E4A] text-[13.5px] sm:text-sm leading-[1.65] text-slate-600 dark:text-slate-300">
                  {item.answer}
                </div>
              </div>
            </div>
          </div>
        </div>
      </ScrollStaggerItem>
    );
  };

  return (
    <section
      aria-labelledby="faq-section-heading"
      className="py-16 sm:py-24 bg-slate-50 dark:bg-[#0D162B] border-t border-slate-200 dark:border-[#1E2E4A]"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Editorial Header */}
        <ScrollReveal className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-10 sm:mb-12 pb-8 border-b border-slate-200/80 dark:border-[#1E2E4A]">
          <div className="max-w-2xl">
            <p className="text-xs font-bold uppercase tracking-wider text-[#10A878] mb-2.5">
              Frequently Asked Questions
            </p>
            <h2
              id="faq-section-heading"
              className="text-2xl sm:text-3xl lg:text-[34px] font-extrabold tracking-tight text-[#10213D] dark:text-white [text-wrap:balance]"
            >
              Clear answers for security company leaders
            </h2>
            <p className="mt-3 text-sm sm:text-[15px] text-slate-600 dark:text-slate-300 leading-relaxed">
              Everything you need to know about onboarding your company, equipping field guards, and
              predictable flat-rate pricing.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={toggleAll}
              className="px-4 py-2.5 rounded-lg border border-slate-200 dark:border-[#24395D] bg-white dark:bg-[#121E36] hover:border-slate-300 dark:hover:border-[#34507F] text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {allExpanded ? 'Collapse all' : 'Expand all'}
            </button>
            <Link
              to="/contact"
              className="px-4 py-2.5 rounded-lg bg-[#10213D] dark:bg-white/10 hover:bg-[#162C50] dark:hover:bg-white/15 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <span>Ask our team</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </ScrollReveal>

        {/* Balanced 2-Column Accordion Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 lg:gap-6 items-start">
          <ScrollStagger className="space-y-4">
            {leftColumn.map(({ item, idx }) => renderFaqCard(item, idx))}
          </ScrollStagger>
          <ScrollStagger className="space-y-4">
            {rightColumn.map(({ item, idx }) => renderFaqCard(item, idx))}
          </ScrollStagger>
        </div>
      </div>
    </section>
  );
}
