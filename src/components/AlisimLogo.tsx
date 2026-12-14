import React from 'react';

interface AlisimLogoProps {
  /** 'icon' renders the full midnight-sapphire adaptive tile; 'mark' renders the transparent vector emblem; 'lockup' renders icon + wordmark */
  variant?: 'icon' | 'mark' | 'lockup';
  /** Pixel size for the square icon/mark */
  size?: number;
  /** Optional custom className on root wrapper */
  className?: string;
  /** Plays precision motion-graphics draw/pulse choreography (used on launch splash screen) */
  animated?: boolean;
  /** Optional override for light mode rendering when outside html.light-theme context */
  theme?: 'auto' | 'dark' | 'light';
  /** Optional platform brand title for lockup mode */
  brandName?: string;
}

export const AlisimLogo: React.FC<AlisimLogoProps> = ({
  variant = 'icon',
  size = 44,
  className = '',
  animated = false,
  theme = 'auto',
  brandName = 'alisim',
}) => {
  const uid = React.useId().replace(/:/g, '');
  const isLightForced = theme === 'light';

  const renderEmblemSvg = (px: number) => (
    <svg
      width={px}
      height={px}
      viewBox="0 0 512 512"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={variant === 'icon' ? 'block shrink-0' : 'block shrink-0'}
      aria-label={brandName}
      role="img"
    >
      <defs>
        <radialGradient id={`alisim-tile-${uid}`} cx="50%" cy="46%" r="66%">
          <stop offset="0%" stopColor="#152E58" />
          <stop offset="65%" stopColor="#0B1933" />
          <stop offset="100%" stopColor="#071124" />
        </radialGradient>
        <linearGradient id={`alisim-cyan-${uid}`} x1="200" y1="306" x2="366" y2="336" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#22D3EE" />
        </linearGradient>
        <linearGradient id={`alisim-rim-${uid}`} x1="0" y1="0" x2="512" y2="512" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="rgba(186, 230, 253, 0.34)" />
          <stop offset="50%" stopColor="rgba(56, 189, 248, 0.14)" />
          <stop offset="100%" stopColor="rgba(148, 163, 184, 0.18)" />
        </linearGradient>
      </defs>

      {variant !== 'mark' && (
        <rect
          x="10"
          y="10"
          width="492"
          height="492"
          rx="116"
          fill={`url(#alisim-tile-${uid})`}
          stroke={`url(#alisim-rim-${uid})`}
          strokeWidth="6"
          className={animated ? 'splash-tile-frame' : undefined}
        />
      )}

      <g transform="translate(8, 12)">
        {/* Chamfered Nano-SIM Architectural Contour */}
        <path
          d="M142 128 H274 C281 128 288 131 293 136 L348 191 C353 196 356 203 356 210 V298 H326 V214 L270 158 H148 C142 158 138 162 138 168 V366 C138 372 142 376 148 376 H316 C322 376 326 372 326 366 V348 H356 V372 C356 391 341 406 322 406 H142 C123 406 108 391 108 372 V162 C108 143 123 128 142 128 Z"
          className={`${
            variant === 'mark'
              ? isLightForced
                ? 'fill-[#0B1933]'
                : 'fill-[#F8FAFC] alisim-mark-primary'
              : 'fill-[#F8FAFC]'
          } ${animated ? 'splash-sim-body' : ''}`}
        />

        {/* Animated Stroke Trace Overlay for Splash Choreography */}
        {animated && (
          <path
            d="M142 143 H272 L341 212 V372 C341 383 332 391 322 391 H142 C131 391 123 383 123 372 V162 C123 151 131 143 142 143 Z"
            fill="none"
            stroke="#38BDF8"
            strokeWidth="8"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="splash-sim-trace"
          />
        )}

        {/* Bold Architectural 'A' Monogram Fused into SIM Base */}
        <path
          d="M214 198 H252 L292 294 H256 L233 234 L172 384 H134 L214 198 Z"
          className={`${
            variant === 'mark'
              ? isLightForced
                ? 'fill-[#0B1933]'
                : 'fill-[#F8FAFC] alisim-mark-primary'
              : 'fill-[#F8FAFC]'
          } ${animated ? 'splash-letter-a' : ''}`}
        />
        <path
          d="M276 346 H312 L332 392 H295 L276 346 Z"
          className={`${
            variant === 'mark'
              ? isLightForced
                ? 'fill-[#0B1933]'
                : 'fill-[#F8FAFC] alisim-mark-primary'
              : 'fill-[#F8FAFC]'
          } ${animated ? 'splash-letter-a' : ''}`}
        />

        {/* Calm Sky-Cyan Precision Signal Crossbar */}
        <polygon
          points="212,306 356,306 356,336 200,336"
          fill={`url(#alisim-cyan-${uid})`}
          className={animated ? 'splash-signal-bar' : undefined}
        />

        {/* Twin Concentric Minimalist Wireless Signal Arcs */}
        <path
          d="M324 128 A64 64 0 0 1 388 192"
          stroke={variant === 'mark' && isLightForced ? '#0284C7' : '#38BDF8'}
          strokeWidth="22"
          strokeLinecap="butt"
          fill="none"
          className={animated ? 'splash-wave-inner' : undefined}
        />
        <path
          d="M324 84 A108 108 0 0 1 432 192"
          stroke={variant === 'mark' && isLightForced ? '#0EA5E9' : '#38BDF8'}
          strokeWidth="22"
          strokeLinecap="butt"
          fill="none"
          className={animated ? 'splash-wave-outer' : undefined}
        />
      </g>
    </svg>
  );

  if (variant === 'lockup') {
    const cleanName = (brandName || 'alisim').trim();
    const isDefaultAlisim = cleanName.toLowerCase() === 'alisim';

    return (
      <div className={`inline-flex items-center gap-2.5 select-none ${className}`}>
        <div
          className="rounded-[24%] overflow-hidden shrink-0 shadow-[0_6px_20px_-6px_rgba(7,17,36,0.55)]"
          style={{ width: size, height: size }}
        >
          {renderEmblemSvg(size)}
        </div>
        <span
          dir="ltr"
          className={`font-black tracking-tight leading-none whitespace-nowrap ${
            isLightForced ? 'text-[#0B1933]' : 'text-white alisim-wordmark-text'
          }`}
          style={{ fontSize: Math.max(18, Math.round(size * 0.5)) }}
        >
          {isDefaultAlisim ? (
            <>
              <span>ali</span>
              <span className={isLightForced ? 'text-sky-600' : 'text-sky-400'}>SIM</span>
            </>
          ) : (
            cleanName
          )}
        </span>
      </div>
    );
  }

  return (
    <div
      className={`inline-flex items-center justify-center shrink-0 ${
        variant === 'icon' ? 'rounded-[24%] overflow-hidden' : ''
      } ${className}`}
      style={{ width: size, height: size }}
    >
      {renderEmblemSvg(size)}
    </div>
  );
};
