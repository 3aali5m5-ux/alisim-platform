import React from 'react';
import { ChevronRight, ChevronLeft } from 'lucide-react';
import { AppLanguage } from '../types';

export interface WaitingSignalOrbProps {
  size?: 'sm' | 'md' | 'lg';
  tone?: 'cyan' | 'emerald' | 'amber';
  label?: string;
  sublabel?: string;
  className?: string;
}

const TONE_MAP = {
  cyan: {
    outerRing: 'stroke-cyan-400/30',
    sweepPrimary: 'stroke-cyan-400',
    sweepSecondary: 'stroke-indigo-400',
    coreFill: 'bg-cyan-400/20 border-cyan-400/50 text-cyan-300',
    coreDot: 'bg-cyan-400',
    text: 'text-cyan-200',
  },
  emerald: {
    outerRing: 'stroke-emerald-400/30',
    sweepPrimary: 'stroke-emerald-400',
    sweepSecondary: 'stroke-cyan-400',
    coreFill: 'bg-emerald-400/20 border-emerald-400/50 text-emerald-300',
    coreDot: 'bg-emerald-400',
    text: 'text-emerald-200',
  },
  amber: {
    outerRing: 'stroke-amber-400/30',
    sweepPrimary: 'stroke-amber-400',
    sweepSecondary: 'stroke-orange-400',
    coreFill: 'bg-amber-400/20 border-amber-400/50 text-amber-300',
    coreDot: 'bg-amber-400',
    text: 'text-amber-200',
  },
};

export const WaitingSignalOrb: React.FC<WaitingSignalOrbProps> = ({
  size = 'md',
  tone = 'cyan',
  label,
  sublabel,
  className = '',
}) => {
  const palette = TONE_MAP[tone];
  const dim =
    size === 'sm' ? 'w-7 h-7' : size === 'lg' ? 'w-16 h-16' : 'w-11 h-11';
  const dotDim =
    size === 'sm' ? 'w-2 h-2' : size === 'lg' ? 'w-4 h-4' : 'w-2.5 h-2.5';

  return (
    <div className={`inline-flex items-center gap-2.5 min-w-0 ${className}`}>
      <div
        className={`relative ${dim} flex items-center justify-center shrink-0`}
        aria-hidden="true"
      >
        <svg
          viewBox="0 0 64 64"
          className="w-full h-full orbit-spin"
          fill="none"
        >
          <circle
            cx="32"
            cy="32"
            r="27"
            strokeWidth="2.5"
            className={palette.outerRing}
          />
          <circle
            cx="32"
            cy="32"
            r="27"
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray="48 122"
            className={palette.sweepPrimary}
          />
        </svg>

        <svg
          viewBox="0 0 64 64"
          className="w-[74%] h-[74%] absolute orbit-spin-reverse"
          fill="none"
        >
          <circle
            cx="32"
            cy="32"
            r="24"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeDasharray="34 118"
            className={palette.sweepSecondary}
          />
        </svg>

        <span
          className={`absolute rounded-full ${dotDim} ${palette.coreDot} shadow-sm`}
        />
      </div>

      {(label || sublabel) && (
        <div className="min-w-0 text-start">
          {label && (
            <div className={`text-xs font-extrabold truncate ${palette.text}`}>
              {label}
            </div>
          )}
          {sublabel && (
            <div className="text-[11px] text-slate-400 font-mono tabular-nums truncate">
              {sublabel}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const SmsCountriesSkeleton: React.FC<{ rows?: number }> = ({ rows = 12 }) => (
  <div className="space-y-1 p-2" aria-busy="true" aria-label="Loading countries">
    {Array.from({ length: rows }).map((_, idx) => (
      <div
        key={idx}
        className="w-full h-[38px] px-2 rounded-xl flex items-center justify-between gap-2 border border-transparent bg-white/[0.02]"
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <div className="w-4 h-4 rounded skeleton-shimmer shrink-0" />
          <div className="w-6 h-4 rounded-[3px] skeleton-shimmer shrink-0" />
          <div
            className="h-3 rounded-md skeleton-shimmer"
            style={{ width: `${55 + ((idx * 17) % 30)}%` }}
          />
        </div>
        <div className="w-10 h-5 rounded-md skeleton-shimmer shrink-0" />
      </div>
    ))}
  </div>
);

export const SmsServicesSkeleton: React.FC<{ rows?: number }> = ({ rows = 8 }) => (
  <div className="space-y-2" aria-busy="true" aria-label="Loading services">
    {Array.from({ length: rows }).map((_, idx) => (
      <div
        key={idx}
        className="p-2.5 sm:p-3 rounded-xl border border-white/10 bg-[#090D18]/90 flex items-center justify-between gap-2"
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div className="w-4 h-4 rounded skeleton-shimmer shrink-0" />
          <div className="w-9 h-9 rounded-xl skeleton-shimmer shrink-0" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex items-center gap-2">
              <div
                className="h-3.5 rounded-md skeleton-shimmer"
                style={{ width: `${38 + ((idx * 19) % 34)}%` }}
              />
              <div className="w-8 h-4 rounded skeleton-shimmer" />
            </div>
            <div className="flex items-center gap-2">
              <div className="w-16 h-2.5 rounded skeleton-shimmer" />
              <div className="w-14 h-4 rounded-md skeleton-shimmer" />
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="w-14 h-4 rounded-md skeleton-shimmer" />
          <div className="w-10 h-10 rounded-xl skeleton-shimmer" />
        </div>
      </div>
    ))}
  </div>
);

export const ESimPlansSkeleton: React.FC<{ cards?: number }> = ({ cards = 6 }) => (
  <div
    className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2"
    aria-busy="true"
    aria-label="Loading eSIM plans"
  >
    {Array.from({ length: cards }).map((_, idx) => (
      <div
        key={idx}
        className="p-4 rounded-xl bg-[#090D18]/90 border border-white/10 flex flex-col justify-between gap-4 min-h-[214px]"
      >
        <div>
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="w-10 h-7 rounded-[4px] skeleton-shimmer shrink-0" />
              <div className="min-w-0 flex-1 space-y-2">
                <div
                  className="h-4 rounded-md skeleton-shimmer"
                  style={{ width: `${45 + ((idx * 13) % 30)}%` }}
                />
                <div className="w-28 h-3 rounded-md skeleton-shimmer" />
              </div>
            </div>
            <div className="w-14 h-4 rounded-md skeleton-shimmer shrink-0" />
          </div>

          <div className="mt-4 pt-3 border-t border-white/10 grid grid-cols-3 gap-2">
            <div className="flex flex-col items-center gap-1.5">
              <div className="w-12 h-2.5 rounded skeleton-shimmer" />
              <div className="w-14 h-3.5 rounded skeleton-shimmer" />
            </div>
            <div className="flex flex-col items-center gap-1.5">
              <div className="w-12 h-2.5 rounded skeleton-shimmer" />
              <div className="w-10 h-3.5 rounded skeleton-shimmer" />
            </div>
            <div className="flex flex-col items-center gap-1.5">
              <div className="w-12 h-2.5 rounded skeleton-shimmer" />
              <div className="w-12 h-3.5 rounded skeleton-shimmer" />
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between pt-3 border-t border-white/10">
          <div className="w-20 h-5 rounded-md skeleton-shimmer" />
          <div className="w-32 h-10 rounded-xl skeleton-shimmer" />
        </div>
      </div>
    ))}
  </div>
);

interface CatalogPaginationProps {
  lang?: AppLanguage;
  totalItems: number;
  currentPage: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  compact?: boolean;
}

const PAGINATION_COPY: Record<
  AppLanguage,
  { prev: string; next: string; showing: string; of: string; page: string }
> = {
  ar: { prev: 'السابق', next: 'التالي', showing: 'عرض', of: 'من', page: 'صفحة' },
  tr: { prev: 'Önceki', next: 'Sonraki', showing: 'Gösterilen', of: '/', page: 'Sayfa' },
  en: { prev: 'Prev', next: 'Next', showing: 'Showing', of: 'of', page: 'Page' },
};

export const CatalogPagination: React.FC<CatalogPaginationProps> = ({
  lang = 'ar',
  totalItems,
  currentPage,
  pageSize,
  onPageChange,
  compact = false,
}) => {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (totalItems === 0) return null;

  const c = PAGINATION_COPY[lang];
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIdx = (safePage - 1) * pageSize + 1;
  const endIdx = Math.min(totalItems, safePage * pageSize);

  const buildPages = (): (number | 'e-l' | 'e-r')[] => {
    const maxVisible = compact ? 5 : 7;
    if (totalPages <= maxVisible) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    const pages: (number | 'e-l' | 'e-r')[] = [1];
    if (safePage > 3) pages.push('e-l');
    const winStart = Math.max(2, safePage - (compact ? 0 : 1));
    const winEnd = Math.min(totalPages - 1, safePage + (compact ? 0 : 1));
    for (let p = winStart; p <= winEnd; p++) pages.push(p);
    if (safePage < totalPages - 2) pages.push('e-r');
    pages.push(totalPages);
    return pages;
  };

  const pages = buildPages();
  const isRtl = lang === 'ar';

  return (
    <div
      className={`border-t border-white/10 bg-[#070A12]/70 flex flex-wrap items-center justify-between gap-2 shrink-0 ${
        compact ? 'px-3 py-2 text-[10px]' : 'px-4 py-3 mt-4 rounded-xl border text-[11px]'
      }`}
    >
      <div className="text-slate-400 font-mono tabular-nums whitespace-nowrap">
        {c.showing} <strong className="text-white">{startIdx}</strong>–
        <strong className="text-white">{endIdx}</strong> {c.of}{' '}
        <strong className="text-cyan-300">{totalItems}</strong>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center gap-1 flex-wrap">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => onPageChange(safePage - 1)}
            aria-label={c.prev}
            className="h-7 px-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 font-bold flex items-center gap-0.5 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
          >
            {isRtl ? (
              <ChevronRight className="w-3.5 h-3.5" />
            ) : (
              <ChevronLeft className="w-3.5 h-3.5" />
            )}
            {!compact && <span>{c.prev}</span>}
          </button>

          {pages.map((item) =>
            typeof item === 'string' ? (
              <span key={item} className="px-1 text-slate-500 font-mono">
                …
              </span>
            ) : (
              <button
                key={item}
                type="button"
                onClick={() => onPageChange(item)}
                className={`min-w-[28px] h-7 px-1.5 rounded-lg font-mono tabular-nums font-extrabold transition-colors cursor-pointer shrink-0 ${
                  item === safePage
                    ? 'bg-gradient-to-l from-indigo-600 to-cyan-600 text-white shadow-sm btn-solid-white'
                    : 'bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300'
                }`}
              >
                {item}
              </button>
            )
          )}

          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(safePage + 1)}
            aria-label={c.next}
            className="h-7 px-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 font-bold flex items-center gap-0.5 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
          >
            {!compact && <span>{c.next}</span>}
            {isRtl ? (
              <ChevronLeft className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      )}
    </div>
  );
};
