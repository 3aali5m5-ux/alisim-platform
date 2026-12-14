import React, { useEffect, useState, useCallback } from 'react';
import { AppLanguage } from '../types';
import { AlisimLogo } from './AlisimLogo';

interface AppSplashScreenProps {
  lang: AppLanguage;
  themeMode: 'dark' | 'light';
  brandName?: string;
  /** True once initial bootstrap data is hydrated (or fallback ready) */
  isAppReady?: boolean;
  onFinish?: () => void;
}

const SPLASH_COPY: Record<
  AppLanguage,
  {
    tagline: string;
    pillars: [string, string];
  }
> = {
  ar: {
    tagline: 'اتصال رقمي عالمي بلا حدود',
    pillars: ['أرقام تفعيل SMS فورية', 'شرائح eSIM عالمية'],
  },
  en: {
    tagline: 'Borderless Digital Connectivity',
    pillars: ['Instant SMS Verification', 'Global eSIM Plans'],
  },
  tr: {
    tagline: 'Sınırsız Dijital Bağlantı',
    pillars: ['Anlık SMS Onayı', 'Global eSIM Paketleri'],
  },
};

export const AppSplashScreen: React.FC<AppSplashScreenProps> = ({
  lang,
  themeMode,
  brandName = 'alisim',
  isAppReady = true,
  onFinish,
}) => {
  const [hasNativeBootSplash] = useState<boolean>(
    () => typeof document !== 'undefined' && Boolean(document.getElementById('alisim-boot-splash'))
  );
  const [phase, setPhase] = useState<'active' | 'exiting' | 'done'>('active');
  const [minElapsed, setMinElapsed] = useState(false);
  const [maxElapsed, setMaxElapsed] = useState(false);

  const isLight = themeMode === 'light';
  const copy = SPLASH_COPY[lang] || SPLASH_COPY.ar;
  const cleanName = (brandName || 'alisim').trim();
  const isDefaultAlisim = cleanName.toLowerCase() === 'alisim';

  const triggerExit = useCallback(() => {
    setPhase((prev) => (prev === 'active' ? 'exiting' : prev));
  }, []);

  // Sync live CMS brand name & language into the existing pre-React boot splash if present
  useEffect(() => {
    if (!hasNativeBootSplash) return;
    const brandEl = document.getElementById('alisim-boot-brand');
    const tagEl = document.getElementById('alisim-boot-tagline');
    const p1El = document.getElementById('alisim-boot-p1');
    const p2El = document.getElementById('alisim-boot-p2');
    if (brandEl && !isDefaultAlisim) {
      brandEl.textContent = cleanName;
    }
    if (tagEl) tagEl.textContent = copy.tagline;
    if (p1El) p1El.textContent = copy.pillars[0];
    if (p2El) p2El.textContent = copy.pillars[1];
  }, [hasNativeBootSplash, cleanName, isDefaultAlisim, copy]);

  // Measure timing smoothly from page boot start (so animation never stalls or restarts)
  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const bootStart =
      typeof window !== 'undefined' &&
      typeof (window as unknown as { __ALISIM_BOOT_START?: number }).__ALISIM_BOOT_START === 'number'
        ? (window as unknown as { __ALISIM_BOOT_START: number }).__ALISIM_BOOT_START
        : Date.now();
    const alreadyElapsed = Math.max(0, Date.now() - bootStart);

    const minTargetMs = reduced ? 550 : 1650;
    const maxTargetMs = reduced ? 1200 : 6500;

    const remainingMin = Math.max(0, minTargetMs - alreadyElapsed);
    const remainingMax = Math.max(400, maxTargetMs - alreadyElapsed);

    const minTimer = window.setTimeout(() => setMinElapsed(true), remainingMin);
    const maxTimer = window.setTimeout(() => setMaxElapsed(true), remainingMax);

    return () => {
      window.clearTimeout(minTimer);
      window.clearTimeout(maxTimer);
    };
  }, []);

  // Begin exit smoothly ONLY once minimum choreography completes AND app data is loaded (or max cap reached)
  useEffect(() => {
    if (phase !== 'active') return;
    if ((minElapsed && isAppReady) || maxElapsed) {
      triggerExit();
    }
  }, [phase, minElapsed, isAppReady, maxElapsed, triggerExit]);

  // Animate & remove native boot splash (or React fallback) on exit
  useEffect(() => {
    if (phase !== 'exiting') return;
    const nativeEl = hasNativeBootSplash ? document.getElementById('alisim-boot-splash') : null;
    if (nativeEl) {
      nativeEl.classList.add('alisim-boot-splash--exiting');
    }
    const doneTimer = window.setTimeout(() => {
      if (nativeEl && nativeEl.parentNode) {
        nativeEl.parentNode.removeChild(nativeEl);
      }
      const bootCss = document.getElementById('alisim-boot-splash-css');
      if (bootCss && bootCss.parentNode) {
        bootCss.parentNode.removeChild(bootCss);
      }
      setPhase('done');
      onFinish?.();
    }, 480);
    return () => window.clearTimeout(doneTimer);
  }, [phase, hasNativeBootSplash, onFinish]);

  // Allow user to dismiss once app is ready via tap or Escape
  useEffect(() => {
    if (phase !== 'active' || !isAppReady) return;
    const nativeEl = hasNativeBootSplash ? document.getElementById('alisim-boot-splash') : null;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        triggerExit();
      }
    };
    const onNativeClick = () => triggerExit();
    window.addEventListener('keydown', onKeyDown);
    if (nativeEl) {
      nativeEl.style.cursor = 'pointer';
      nativeEl.addEventListener('click', onNativeClick);
    }
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (nativeEl) {
        nativeEl.removeEventListener('click', onNativeClick);
      }
    };
  }, [phase, isAppReady, hasNativeBootSplash, triggerExit]);

  // When the millisecond-0 HTML boot splash is already active on screen, let it handle visuals seamlessly
  if (hasNativeBootSplash || phase === 'done') return null;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={cleanName}
      onClick={triggerExit}
      className={`alisim-splash-shell fixed inset-0 z-[100] flex flex-col items-center justify-center overflow-hidden select-none cursor-pointer transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] ${
        phase === 'exiting' ? 'opacity-0 scale-[1.03] pointer-events-none' : 'opacity-100 scale-100'
      } ${
        isLight
          ? 'bg-[#F4F7FB] text-[#0B1933]'
          : 'bg-[#060C18] text-slate-50'
      }`}
    >
      {/* Calm Studio Radial Ambient Backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background: isLight
            ? 'radial-gradient(circle at 50% 44%, rgba(14, 165, 233, 0.11) 0%, rgba(15, 23, 42, 0.02) 45%, transparent 72%)'
            : 'radial-gradient(circle at 50% 44%, rgba(56, 189, 248, 0.13) 0%, rgba(15, 36, 74, 0.28) 42%, transparent 72%)',
        }}
      />

      {/* Architectural Global Connectivity Orbits (Motion Graphics Layer) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex items-center justify-center"
      >
        <svg
          viewBox="0 0 600 600"
          className="w-[min(86vw,520px)] h-[min(86vw,520px)] overflow-visible"
          fill="none"
        >
          {/* Outer Calm Meridian Ring */}
          <circle
            cx="300"
            cy="300"
            r="232"
            stroke={isLight ? 'rgba(11, 25, 51, 0.08)' : 'rgba(148, 210, 255, 0.1)'}
            strokeWidth="1"
            strokeDasharray="6 10"
            className="splash-orbit-outer"
          />

          {/* Tilted Global eSIM Orbit Path + Traveling Signal Node */}
          <g className="splash-orbit-tilt">
            <ellipse
              cx="300"
              cy="300"
              rx="196"
              ry="84"
              transform="rotate(-24 300 300)"
              stroke={isLight ? 'rgba(2, 132, 199, 0.18)' : 'rgba(56, 189, 248, 0.18)'}
              strokeWidth="1.2"
            />
            <ellipse
              cx="300"
              cy="300"
              rx="196"
              ry="84"
              transform="rotate(24 300 300)"
              stroke={isLight ? 'rgba(11, 25, 51, 0.1)' : 'rgba(148, 210, 255, 0.11)'}
              strokeWidth="1"
            />
          </g>

          {/* Expanding Calm Signal Ripple Rings from Emblem Core */}
          <circle
            cx="300"
            cy="300"
            r="92"
            stroke={isLight ? 'rgba(2, 132, 199, 0.28)' : 'rgba(56, 189, 248, 0.3)'}
            strokeWidth="1.4"
            className="splash-ripple-ring"
          />
          <circle
            cx="300"
            cy="300"
            r="92"
            stroke={isLight ? 'rgba(2, 132, 199, 0.2)' : 'rgba(56, 189, 248, 0.22)'}
            strokeWidth="1.2"
            className="splash-ripple-ring-delayed"
          />
        </svg>
      </div>

      {/* Centered Emblem + Wordmark Choreography */}
      <div className="relative z-10 flex flex-col items-center text-center px-6">
        {/* Elevated Adaptive Emblem Stage */}
        <div className="relative splash-emblem-stage">
          <div
            aria-hidden="true"
            className={`absolute -inset-3 rounded-[34px] blur-2xl transition-opacity duration-700 ${
              isLight ? 'bg-sky-400/20' : 'bg-sky-400/18'
            }`}
          />
          <div
            className={`relative rounded-[26%] p-[1px] ${
              isLight
                ? 'shadow-[0_24px_56px_-18px_rgba(11,25,51,0.34)]'
                : 'shadow-[0_28px_68px_-16px_rgba(2,8,23,0.9),0_0_40px_-10px_rgba(56,189,248,0.25)]'
            }`}
          >
            <AlisimLogo
              variant="icon"
              size={104}
              animated
              theme={themeMode}
              brandName={cleanName}
            />
          </div>
        </div>

        {/* Crisp Architectural Wordmark */}
        <div className="mt-7 splash-wordmark-reveal">
          <h1
            dir="ltr"
            className={`text-3xl sm:text-[34px] font-black tracking-[-0.02em] leading-none ${
              isLight ? 'text-[#0B1933]' : 'text-white'
            }`}
          >
            {isDefaultAlisim ? (
              <>
                <span>ali</span>
                <span className={isLight ? 'text-sky-600' : 'text-sky-400'}>SIM</span>
              </>
            ) : (
              cleanName
            )}
          </h1>

          {/* Calm Unboxed Domain Specialty Caption */}
          <p
            className={`mt-2.5 text-sm font-semibold tracking-tight ${
              isLight ? 'text-slate-600' : 'text-slate-300'
            }`}
          >
            {copy.tagline}
          </p>

          <div
            className={`mt-2 flex items-center justify-center gap-2 text-xs font-medium ${
              isLight ? 'text-slate-500' : 'text-slate-400'
            }`}
          >
            <span>{copy.pillars[0]}</span>
            <span aria-hidden="true" className={isLight ? 'text-sky-600' : 'text-sky-400'}>
              ·
            </span>
            <span>{copy.pillars[1]}</span>
          </div>
        </div>

        {/* Minimal Precision Progress Hairline */}
        <div className="mt-8 w-36 splash-loader-reveal">
          <div
            className={`h-[2px] w-full rounded-full overflow-hidden ${
              isLight ? 'bg-slate-300/80' : 'bg-white/10'
            }`}
          >
            <div
              className={`h-full rounded-full splash-progress-fill ${
                isLight
                  ? 'bg-gradient-to-r from-[#0B1933] via-sky-500 to-cyan-500'
                  : 'bg-gradient-to-r from-sky-400 via-cyan-300 to-sky-500'
              }`}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
