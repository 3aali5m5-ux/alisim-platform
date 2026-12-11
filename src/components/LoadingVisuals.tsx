import React from 'react';
import { ChevronRight, ChevronLeft, ShieldCheck, Wallet, Check, Radio } from 'lucide-react';
import { AppLanguage } from '../types';

export interface WaitingSignalOrbProps {
  size?: 'sm' | 'md' | 'lg';
  tone?: 'cyan' | 'emerald' | 'amber';
  variant?: 'orbit' | 'radar' | 'wave' | 'shield' | 'ledger';
  label?: string;
  sublabel?: string;
  className?: string;
}

const TONE_MAP = {
  cyan: {
    outerRing: 'stroke-cyan-400/25',
    sweepPrimary: 'stroke-cyan-400',
    sweepSecondary: 'stroke-indigo-400',
    rippleBorder: 'border-cyan-400/50',
    beamFrom: 'rgba(34, 211, 238, 0.42)',
    beamTo: 'rgba(34, 211, 238, 0)',
    coreFill: 'bg-cyan-400/20 border-cyan-400/50 text-cyan-300',
    coreDot: 'bg-cyan-400 shadow-[0_0_12px_rgba(34,211,238,0.85)]',
    barFill: 'bg-cyan-400',
    text: 'text-cyan-200',
    gradientBar: 'from-indigo-500 via-cyan-400 to-emerald-400',
  },
  emerald: {
    outerRing: 'stroke-emerald-400/25',
    sweepPrimary: 'stroke-emerald-400',
    sweepSecondary: 'stroke-cyan-400',
    rippleBorder: 'border-emerald-400/50',
    beamFrom: 'rgba(52, 211, 153, 0.42)',
    beamTo: 'rgba(52, 211, 153, 0)',
    coreFill: 'bg-emerald-400/20 border-emerald-400/50 text-emerald-300',
    coreDot: 'bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.85)]',
    barFill: 'bg-emerald-400',
    text: 'text-emerald-200',
    gradientBar: 'from-emerald-500 via-cyan-400 to-teal-300',
  },
  amber: {
    outerRing: 'stroke-amber-400/25',
    sweepPrimary: 'stroke-amber-400',
    sweepSecondary: 'stroke-orange-400',
    rippleBorder: 'border-amber-400/50',
    beamFrom: 'rgba(251, 191, 36, 0.42)',
    beamTo: 'rgba(251, 191, 36, 0)',
    coreFill: 'bg-amber-400/20 border-amber-400/50 text-amber-300',
    coreDot: 'bg-amber-400 shadow-[0_0_12px_rgba(251,191,36,0.85)]',
    barFill: 'bg-amber-400',
    text: 'text-amber-200',
    gradientBar: 'from-amber-500 via-orange-400 to-yellow-300',
  },
};

export const WaitingSignalOrb: React.FC<WaitingSignalOrbProps> = ({
  size = 'md',
  tone = 'cyan',
  variant = 'orbit',
  label,
  sublabel,
  className = '',
}) => {
  const palette = TONE_MAP[tone];
  const dim =
    size === 'sm' ? 'w-8 h-8' : size === 'lg' ? 'w-20 h-20' : 'w-12 h-12';
  const dotDim =
    size === 'sm' ? 'w-2 h-2' : size === 'lg' ? 'w-3.5 h-3.5' : 'w-2.5 h-2.5';
  const gradId = `radar-grad-${tone}-${size}-${variant}`;

  return (
    <div className={`inline-flex items-center gap-3 min-w-0 ${className}`}>
      <div
        className={`relative ${dim} flex items-center justify-center shrink-0`}
        aria-hidden="true"
      >
        {/* Expanding ambient signal rings */}
        <span
          className={`absolute inset-0 rounded-full border ${palette.rippleBorder} signal-ripple`}
        />
        {size !== 'sm' && (
          <span
            className={`absolute inset-0 rounded-full border ${palette.rippleBorder} signal-ripple-delayed`}
          />
        )}

        {variant === 'radar' ? (
          <>
            <svg viewBox="0 0 80 80" className="w-full h-full" fill="none">
              <defs>
                <linearGradient id={gradId} x1="40" y1="40" x2="72" y2="14" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor={palette.beamFrom} />
                  <stop offset="100%" stopColor={palette.beamTo} />
                </linearGradient>
              </defs>
              {/* Precision concentric reticle rings */}
              <circle cx="40" cy="40" r="35" strokeWidth="1.25" className={palette.outerRing} />
              <circle cx="40" cy="40" r="24" strokeWidth="1" strokeDasharray="3 4" className={palette.outerRing} />
              <circle cx="40" cy="40" r="13" strokeWidth="1" className={palette.outerRing} />
              {/* Reticle crosshairs */}
              <line x1="40" y1="7" x2="40" y2="73" strokeWidth="0.75" className={palette.outerRing} />
              <line x1="7" y1="40" x2="73" y2="40" strokeWidth="0.75" className={palette.outerRing} />
              {/* Sweeping radar sector */}
              <g className="radar-sweep">
                <path d="M40 40 L40 5 A35 35 0 0 1 70 22 Z" fill={`url(#${gradId})`} />
                <line x1="40" y1="40" x2="40" y2="5" strokeWidth="2" strokeLinecap="round" className={palette.sweepPrimary} />
                <circle cx="56" cy="21" r="2.2" className={palette.sweepPrimary} fill="currentColor" />
              </g>
            </svg>
            <span className={`absolute rounded-full ${dotDim} ${palette.coreDot}`} />
          </>
        ) : (
          <>
            <svg
              viewBox="0 0 64 64"
              className="w-full h-full orbit-spin"
              fill="none"
            >
              <circle
                cx="32"
                cy="32"
                r="27"
                strokeWidth="2"
                className={palette.outerRing}
              />
              <circle
                cx="32"
                cy="32"
                r="27"
                strokeWidth="3"
                strokeLinecap="round"
                strokeDasharray="52 118"
                className={palette.sweepPrimary}
              />
            </svg>

            <svg
              viewBox="0 0 64 64"
              className="w-[72%] h-[72%] absolute orbit-spin-reverse"
              fill="none"
            >
              <circle
                cx="32"
                cy="32"
                r="23"
                strokeWidth="2.25"
                strokeLinecap="round"
                strokeDasharray="32 112"
                className={palette.sweepSecondary}
              />
            </svg>

            {variant === 'wave' ? (
              <div className="absolute flex items-end gap-[2px] h-3">
                {[0, 140, 280].map((delay, i) => (
                  <span
                    key={i}
                    className={`w-[2.5px] h-full rounded-full ${palette.barFill} wave-bar`}
                    style={{ animationDelay: `${delay}ms` }}
                  />
                ))}
              </div>
            ) : (
              <span className={`absolute rounded-full ${dotDim} ${palette.coreDot}`} />
            )}
          </>
        )}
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

export const SmsSignalWave: React.FC<{
  tone?: 'cyan' | 'emerald' | 'amber';
  className?: string;
}> = ({ tone = 'cyan', className = '' }) => {
  const fill = TONE_MAP[tone].barFill;
  const delays = [0, 130, 260, 170, 60];
  const heights = ['h-2.5', 'h-4', 'h-5', 'h-3.5', 'h-2.5'];
  return (
    <div
      className={`inline-flex items-end gap-[3px] h-5 shrink-0 ${className}`}
      aria-hidden="true"
    >
      {delays.map((delay, idx) => (
        <span
          key={idx}
          className={`w-[3px] ${heights[idx]} rounded-full ${fill} wave-bar`}
          style={{ animationDelay: `${delay}ms` }}
        />
      ))}
    </div>
  );
};

export const IndeterminateScanBar: React.FC<{
  tone?: 'cyan' | 'emerald' | 'amber';
  className?: string;
}> = ({ tone = 'cyan', className = '' }) => {
  const grad = TONE_MAP[tone].gradientBar;
  return (
    <div
      className={`w-full h-1 rounded-full bg-white/10 overflow-hidden ${className}`}
      aria-hidden="true"
    >
      <div
        className={`h-full rounded-full bg-gradient-to-l ${grad} indeterminate-bar-fill`}
      />
    </div>
  );
};

export interface PaymentMonitorCardProps {
  title: string;
  subtitle: string;
  gatewayLabel: string;
  elapsedSec?: number;
  tone?: 'cyan' | 'emerald';
  mode?: 'webhook' | 'blockchain';
}

export const PaymentMonitorCard: React.FC<PaymentMonitorCardProps> = ({
  title,
  subtitle,
  gatewayLabel,
  elapsedSec,
  tone = 'cyan',
  mode = 'webhook',
}) => {
  const isEmerald = tone === 'emerald';
  const accentText = isEmerald ? 'text-emerald-300' : 'text-cyan-300';
  const borderAccent = isEmerald ? 'border-emerald-500/40' : 'border-cyan-500/40';
  const packetBg = isEmerald
    ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)]'
    : 'bg-cyan-400 shadow-[0_0_10px_rgba(34,211,238,0.9)]';

  const steps =
    mode === 'blockchain'
      ? [
          { label: 'استلام رمز العملية', done: true },
          { label: 'فحص الشبكة المباشر', active: true },
          { label: 'إضافة الرصيد فوراً', done: false },
        ]
      : [
          { label: 'تسجيل الطلب', done: true },
          { label: 'المراقبة والمطابقة التلقائية', active: true },
          { label: 'الشحن الفوري', done: false },
        ];

  return (
    <div
      className={`payment-monitor-card scan-surface-sheen rounded-2xl bg-[#070B14] border ${borderAccent} p-4 space-y-3.5 shadow-lg`}
      role="status"
      aria-live="polite"
    >
      {/* Top Row: Radar Orb + Title + Live Elapsed Counter */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <WaitingSignalOrb size="md" tone={tone} variant="radar" />
          <div className="min-w-0 space-y-0.5">
            <div className={`text-xs sm:text-sm font-black ${accentText} leading-snug`}>
              {title}
            </div>
            <p className="text-[11px] text-slate-300 leading-relaxed">{subtitle}</p>
          </div>
        </div>
        {typeof elapsedSec === 'number' && (
          <div className="shrink-0 text-left font-mono tabular-nums text-xs font-extrabold text-cyan-300 bg-white/5 border border-white/10 rounded-lg px-2 py-1" dir="ltr">
            {String(Math.floor(elapsedSec / 60)).padStart(2, '0')}:
            {String(elapsedSec % 60).padStart(2, '0')}
          </div>
        )}
      </div>

      {/* Animated Live Data Link: Gateway Node <-> Traveling Verification Packets <-> Wallet Vault */}
      <div className="flex items-center justify-between gap-2 px-2 py-2.5 rounded-xl bg-black/25 border border-white/5">
        <div className="payment-monitor-node flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#0D1322] border border-white/10 text-[11px] font-bold text-slate-200 shrink-0">
          <Radio className={`w-3.5 h-3.5 ${accentText} shrink-0`} />
          <span className="truncate max-w-[115px]">{gatewayLabel}</span>
        </div>

        <div className="relative flex-1 h-5 flex items-center justify-center overflow-hidden">
          <div className="w-full h-[2px] bg-gradient-to-l from-indigo-500/20 via-cyan-400/45 to-emerald-400/20 rounded-full" />
          <span className={`absolute w-2 h-2 rounded-full ${packetBg} packet-dot`} />
          <span
            className={`absolute w-1.5 h-1.5 rounded-full ${packetBg} packet-dot`}
            style={{ animationDelay: '550ms' }}
          />
          <span
            className={`absolute w-1.5 h-1.5 rounded-full ${packetBg} packet-dot`}
            style={{ animationDelay: '1100ms' }}
          />
        </div>

        <div className="payment-monitor-node flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#0D1322] border border-emerald-500/30 text-[11px] font-bold text-emerald-300 shrink-0">
          <Wallet className="w-3.5 h-3.5 shrink-0" />
          <span>محفظتك</span>
        </div>
      </div>

      {/* 3-Stage Verification Progress */}
      <div className="grid grid-cols-3 gap-2 pt-0.5">
        {steps.map((st, idx) => (
          <div
            key={idx}
            className={`flex items-center gap-1.5 text-[10px] sm:text-[11px] font-bold min-w-0 ${
              st.done
                ? 'text-emerald-300'
                : st.active
                ? accentText
                : 'text-slate-500'
            }`}
          >
            <span
              className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 border text-[9px] font-mono ${
                st.done
                  ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-300'
                  : st.active
                  ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-300'
                  : 'bg-white/5 border-white/10 text-slate-500'
              }`}
            >
              {st.done ? <Check className="w-2.5 h-2.5" /> : idx + 1}
            </span>
            <span className="truncate">{st.label}</span>
          </div>
        ))}
      </div>

      <IndeterminateScanBar tone={tone} />
    </div>
  );
};

export const KycReviewScannerVisual: React.FC = () => (
  <div className="relative w-24 h-16 flex items-center justify-center" aria-hidden="true">
    {/* Corner precision scanner brackets */}
    <span className="absolute top-0 left-0 w-3.5 h-3.5 border-t-2 border-l-2 border-amber-400 rounded-tl-md" />
    <span className="absolute top-0 right-0 w-3.5 h-3.5 border-t-2 border-r-2 border-amber-400 rounded-tr-md" />
    <span className="absolute bottom-0 left-0 w-3.5 h-3.5 border-b-2 border-l-2 border-amber-400 rounded-bl-md" />
    <span className="absolute bottom-0 right-0 w-3.5 h-3.5 border-b-2 border-r-2 border-amber-400 rounded-br-md" />

    {/* Miniature ID card silhouette */}
    <div className="w-20 h-12 rounded-lg bg-amber-500/10 border border-amber-400/30 p-2 flex items-center gap-2 overflow-hidden relative">
      <div className="w-6 h-7 rounded bg-amber-400/20 border border-amber-400/35 flex items-center justify-center shrink-0">
        <ShieldCheck className="w-3.5 h-3.5 text-amber-300" />
      </div>
      <div className="flex-1 space-y-1.5">
        <div className="h-1.5 w-full rounded-full bg-amber-300/35" />
        <div className="h-1.5 w-3/4 rounded-full bg-amber-300/20" />
        <div className="h-1.5 w-1/2 rounded-full bg-amber-300/20" />
      </div>
      {/* Vertical sweeping verification beam */}
      <div className="kyc-scan-line absolute inset-x-0 top-1/2 h-[2px] bg-gradient-to-r from-transparent via-amber-400 to-transparent shadow-[0_0_10px_rgba(251,191,36,0.95)]" />
    </div>
  </div>
);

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
