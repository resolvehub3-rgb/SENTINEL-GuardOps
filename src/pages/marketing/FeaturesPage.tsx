import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { MarketingLayout } from '../../components/marketing/MarketingLayout';
import { FeatureIcon } from '../../components/marketing/FeatureIcon';
import { FinalCtaSection } from '../../components/marketing/FinalCtaSection';
import { ScrollReveal, ScrollStagger, ScrollStaggerItem } from '../../components/common/ScrollMotion';
import { CORE_FEATURES } from '../../data/marketingContent';
import { usePageMeta } from '../../utils/seo';

export function FeaturesPage() {
  usePageMeta(
    'Platform Features | Sentinel GuardOps',
    'Explore all 12 security operations capabilities in Sentinel GuardOps including live guard monitoring, digital occurrence books, incident reporting, and supervisor shift reviews.',
  );

  return (
    <MarketingLayout>
      {/* Header */}
      <section className="py-12 sm:py-16 lg:py-20 bg-[#10213D] text-white border-b border-[#1E355C] overflow-hidden">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <ScrollReveal immediate className="lg:col-span-6 flex flex-col justify-center">
              <p className="text-xs font-bold uppercase tracking-wider text-[#10A878] mb-3">
                Platform Features
              </p>
              <h1 className="text-3xl sm:text-4xl lg:text-[2.75rem] lg:leading-[1.12] font-extrabold tracking-tight text-white [text-wrap:balance]">
                Everything Required to Run Modern Security Operations
              </h1>
              <p className="mt-4 text-sm sm:text-base text-slate-300 leading-relaxed max-w-xl">
                Sentinel GuardOps connects field guards, site supervisors, and security company leaders
                into one structured system—without scattered spreadsheets or paper logs.
              </p>
              <div className="mt-5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-medium text-slate-300">
                <span>12 Operational Modules</span>
                <span aria-hidden="true" className="text-slate-500">·</span>
                <span>Live Ghana GPS &amp; SOS</span>
                <span aria-hidden="true" className="text-slate-500">·</span>
                <span>Multi-Portal Access</span>
              </div>
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Link
                  to="/register"
                  className="h-11 px-6 rounded-xl bg-[#10A878] hover:bg-[#0E9369] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
                >
                  <span>Register Your Company</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
                <Link
                  to="/pricing"
                  className="h-11 px-6 rounded-xl border border-white/25 hover:border-white text-white text-xs sm:text-sm font-bold inline-flex items-center transition-colors whitespace-nowrap shrink-0"
                >
                  View Pricing (GH₵150 / mo)
                </Link>
              </div>
            </ScrollReveal>

            <ScrollReveal immediate className="lg:col-span-6 flex">
              <div className="relative w-full aspect-[4/3] lg:aspect-auto lg:min-h-[380px] rounded-2xl overflow-hidden border border-white/15 bg-gradient-to-br from-[#0B172C] via-[#10213D] to-[#0B2A2B] shadow-2xl">
                <img
                  src="/src/assets/images/features_command_hero_1797243394268.jpg"
                  alt="Security operations supervisor and uniformed field officer reviewing live city patrol map and mobile dispatch tablet inside a modern command center"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover object-center"
                />
                <div
                  className="absolute inset-0 bg-gradient-to-t from-[#081121]/85 via-[#081121]/20 to-transparent pointer-events-none"
                  aria-hidden="true"
                />
                <div className="absolute bottom-4 left-5 right-5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-200">
                  <span className="font-semibold text-white">
                    Command Center &amp; Field Dispatch
                  </span>
                  <span className="text-slate-300">
                    Live Map · Roster · Mobile Patrol Sync
                  </span>
                </div>
              </div>
            </ScrollReveal>
          </div>
        </div>
      </section>

      {/* Full 12 Features Grid */}
      <section className="py-16 sm:py-20 bg-white dark:bg-[#0B1324]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <ScrollStagger className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6" staggerDelay={0.045}>
            {CORE_FEATURES.map((feat) => (
              <ScrollStaggerItem key={feat.id} hoverLift className="h-full">
                <div className="h-full rounded-xl border border-slate-200 dark:border-[#1E2E4A] bg-slate-50/70 dark:bg-[#121E36] p-6 flex flex-col justify-between transition-colors hover:border-slate-300 dark:hover:border-[#2C4268]">
                  <div>
                    <div className="w-11 h-11 rounded-xl bg-[#10213D] text-[#10A878] flex items-center justify-center mb-4">
                      <FeatureIcon name={feat.iconName} />
                    </div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">
                      {feat.title}
                    </h2>
                    <p className="mt-2 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 leading-relaxed">
                      {feat.summary}
                    </p>
                    <p className="mt-2.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {feat.details}
                    </p>
                  </div>
                  <p className="mt-5 pt-3 border-t border-slate-200 dark:border-[#1E2E4A] text-[11px] font-bold text-[#10A878]">
                    Designed for: {feat.audience}
                  </p>
                </div>
              </ScrollStaggerItem>
            ))}
          </ScrollStagger>
        </div>
      </section>

      <FinalCtaSection />
    </MarketingLayout>
  );
}
