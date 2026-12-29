import React, { useEffect, useState } from 'react';
import {
  Sparkles,
  Tv,
  Palette,
  Gamepad2,
  Shield,
  MessageCircle,
  Package,
  Crown,
  Gift,
  Zap,
  Star,
  KeyRound,
  CreditCard,
  Globe,
  Smartphone,
  Layers,
  Award,
  Flame,
  ShoppingBag,
} from 'lucide-react';
import { DigitalProductCategory } from '../types';

export interface DigitalIconPresetItem {
  key: string;
  labelAr: string;
  accentHex: string;
  Icon: React.FC<{ className?: string }>;
}

export const DIGITAL_ICON_PRESETS: DigitalIconPresetItem[] = [
  { key: 'crown', labelAr: 'تاج VIP', accentHex: '#FBBF24', Icon: Crown },
  { key: 'sparkles', labelAr: 'ذكاء وبريميوم', accentHex: '#22D3EE', Icon: Sparkles },
  { key: 'gamepad', labelAr: 'ألعاب وشحن', accentHex: '#34D399', Icon: Gamepad2 },
  { key: 'gift', labelAr: 'هدايا وبطاقات', accentHex: '#F472B6', Icon: Gift },
  { key: 'tv', labelAr: 'بث وترفيه', accentHex: '#FB7185', Icon: Tv },
  { key: 'zap', labelAr: 'تفعيل سريع', accentHex: '#FACC15', Icon: Zap },
  { key: 'star', labelAr: 'مميز', accentHex: '#F59E0B', Icon: Star },
  { key: 'shield', labelAr: 'حماية وأمان', accentHex: '#38BDF8', Icon: Shield },
  { key: 'key', labelAr: 'مفاتيح وتراخيص', accentHex: '#A78BFA', Icon: KeyRound },
  { key: 'credit-card', labelAr: 'بطاقات دفع', accentHex: '#2DD4BF', Icon: CreditCard },
  { key: 'globe', labelAr: 'خدمات عالمية', accentHex: '#60A5FA', Icon: Globe },
  { key: 'smartphone', labelAr: 'تطبيقات هاتف', accentHex: '#818CF8', Icon: Smartphone },
  { key: 'layers', labelAr: 'باقات متعددة', accentHex: '#C084FC', Icon: Layers },
  { key: 'award', labelAr: 'رسمي ومعتمد', accentHex: '#4ADE80', Icon: Award },
  { key: 'flame', labelAr: 'الأكثر طلباً', accentHex: '#FB923C', Icon: Flame },
  { key: 'shopping-bag', labelAr: 'متجر رقمي', accentHex: '#38BDF8', Icon: ShoppingBag },
];

export interface DigitalBrandMatch {
  id: string;
  label: string;
  domain: string;
  glyph: string;
  accentHex: string;
  keywords: RegExp;
  quickFilter?: boolean;
}

export const DIGITAL_BRAND_MATCHERS: DigitalBrandMatch[] = [
  {
    id: 'chatgpt',
    label: 'ChatGPT',
    domain: 'openai.com',
    glyph: 'OA',
    accentHex: '#10A37F',
    keywords: /\b(chatgpt|openai|codex|gpt)\b/i,
    quickFilter: true,
  },
  {
    id: 'claude',
    label: 'Claude',
    domain: 'claude.ai',
    glyph: 'CL',
    accentHex: '#D97757',
    keywords: /\b(claude|anthropic)\b/i,
    quickFilter: true,
  },
  {
    id: 'gemini',
    label: 'Gemini',
    domain: 'gemini.google.com',
    glyph: 'GM',
    accentHex: '#4285F4',
    keywords: /\b(gemini|veo3|veo|antigravity)\b/i,
    quickFilter: true,
  },
  {
    id: 'grok',
    label: 'Grok',
    domain: 'x.ai',
    glyph: 'GK',
    accentHex: '#94A3B8',
    keywords: /\bgrok\b/i,
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    domain: 'deepseek.com',
    glyph: 'DS',
    accentHex: '#4D6BFE',
    keywords: /\bdeepseek\b/i,
  },
  {
    id: 'kling',
    label: 'Kling AI',
    domain: 'klingai.com',
    glyph: 'KL',
    accentHex: '#22C55E',
    keywords: /\bkling(?:ai)?\b/i,
  },
  {
    id: 'higgsfield',
    label: 'Higgsfield',
    domain: 'higgsfield.ai',
    glyph: 'HF',
    accentHex: '#A855F7',
    keywords: /\bhiggsfield\b/i,
  },
  {
    id: 'elevenlabs',
    label: 'ElevenLabs',
    domain: 'elevenlabs.io',
    glyph: '11',
    accentHex: '#E2E8F0',
    keywords: /\belevenlabs\b/i,
  },
  {
    id: 'perplexity',
    label: 'Perplexity',
    domain: 'perplexity.ai',
    glyph: 'PX',
    accentHex: '#22B8CF',
    keywords: /\bperplexity\b/i,
  },
  {
    id: 'midjourney',
    label: 'Midjourney',
    domain: 'midjourney.com',
    glyph: 'MJ',
    accentHex: '#CBD5E1',
    keywords: /\bmidjourney\b/i,
  },
  {
    id: 'cursor',
    label: 'Cursor',
    domain: 'cursor.com',
    glyph: 'CR',
    accentHex: '#38BDF8',
    keywords: /\bcursor\b/i,
  },
  {
    id: 'runway',
    label: 'Runway',
    domain: 'runwayml.com',
    glyph: 'RW',
    accentHex: '#EC4899',
    keywords: /\brunway\b/i,
  },
  {
    id: 'suno',
    label: 'Suno',
    domain: 'suno.com',
    glyph: 'SN',
    accentHex: '#F97316',
    keywords: /\bsuno\b/i,
  },
  {
    id: 'gamma',
    label: 'Gamma',
    domain: 'gamma.app',
    glyph: 'GA',
    accentHex: '#8B5CF6',
    keywords: /\bgamma\b/i,
  },
  {
    id: 'minimax',
    label: 'MiniMax',
    domain: 'minimaxi.com',
    glyph: 'MM',
    accentHex: '#3B82F6',
    keywords: /\b(minimax|hailuo)\b/i,
  },
  {
    id: 'capcut',
    label: 'CapCut',
    domain: 'capcut.com',
    glyph: 'CC',
    accentHex: '#E2E8F0',
    keywords: /\bcapcut\b/i,
    quickFilter: true,
  },
  {
    id: 'canva',
    label: 'Canva',
    domain: 'canva.com',
    glyph: 'CV',
    accentHex: '#00C4CC',
    keywords: /\bcanva\b/i,
    quickFilter: true,
  },
  {
    id: 'adobe',
    label: 'Adobe',
    domain: 'adobe.com',
    glyph: 'Ad',
    accentHex: '#FF0000',
    keywords: /\b(adobe|photoshop|illustrator|premiere|lightroom)\b/i,
  },
  {
    id: 'figma',
    label: 'Figma',
    domain: 'figma.com',
    glyph: 'FG',
    accentHex: '#A259FF',
    keywords: /\bfigma\b/i,
  },
  {
    id: 'autodesk',
    label: 'Autodesk',
    domain: 'autodesk.com',
    glyph: 'AD',
    accentHex: '#0696D7',
    keywords: /\bautodesk\b/i,
  },
  {
    id: 'netflix',
    label: 'Netflix',
    domain: 'netflix.com',
    glyph: 'NF',
    accentHex: '#E50914',
    keywords: /\bnetflix\b/i,
    quickFilter: true,
  },
  {
    id: 'youtube',
    label: 'YouTube',
    domain: 'youtube.com',
    glyph: 'YT',
    accentHex: '#FF0000',
    keywords: /\byoutube\b/i,
    quickFilter: true,
  },
  {
    id: 'spotify',
    label: 'Spotify',
    domain: 'spotify.com',
    glyph: 'SP',
    accentHex: '#1DB954',
    keywords: /\bspotify\b/i,
    quickFilter: true,
  },
  {
    id: 'primevideo',
    label: 'Prime Video',
    domain: 'primevideo.com',
    glyph: 'PV',
    accentHex: '#00A8E1',
    keywords: /\b(prime\s*video|amazon\s*prime)\b/i,
  },
  {
    id: 'crunchyroll',
    label: 'Crunchyroll',
    domain: 'crunchyroll.com',
    glyph: 'CR',
    accentHex: '#F47521',
    keywords: /\bcrunchyroll\b/i,
  },
  {
    id: 'disney',
    label: 'Disney+',
    domain: 'disneyplus.com',
    glyph: 'D+',
    accentHex: '#113CCF',
    keywords: /\bdisney\b/i,
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    domain: 'tiktok.com',
    glyph: 'TT',
    accentHex: '#EE1D52',
    keywords: /\btiktok\b/i,
    quickFilter: true,
  },
  {
    id: 'telegram',
    label: 'Telegram',
    domain: 'telegram.org',
    glyph: 'TG',
    accentHex: '#26A5E4',
    keywords: /\btelegram\b/i,
  },
  {
    id: 'linkedin',
    label: 'LinkedIn',
    domain: 'linkedin.com',
    glyph: 'in',
    accentHex: '#0A66C2',
    keywords: /\blinkedin\b/i,
  },
  {
    id: 'facebook',
    label: 'Facebook',
    domain: 'facebook.com',
    glyph: 'fb',
    accentHex: '#1877F2',
    keywords: /\bfacebook\b/i,
  },
  {
    id: 'instagram',
    label: 'Instagram',
    domain: 'instagram.com',
    glyph: 'IG',
    accentHex: '#E4405F',
    keywords: /\binstagram\b/i,
  },
  {
    id: 'discord',
    label: 'Discord',
    domain: 'discord.com',
    glyph: 'DC',
    accentHex: '#5865F2',
    keywords: /\b(discord|nitro)\b/i,
  },
  {
    id: 'gmail',
    label: 'Gmail',
    domain: 'mail.google.com',
    glyph: 'GM',
    accentHex: '#EA4335',
    keywords: /\b(gmail|googlemail)\b/i,
    quickFilter: true,
  },
  {
    id: 'hotmail',
    label: 'Outlook',
    domain: 'outlook.live.com',
    glyph: 'OL',
    accentHex: '#0078D4',
    keywords: /\b(hotmail|outlook)\b/i,
  },
  {
    id: 'microsoft',
    label: 'Microsoft',
    domain: 'microsoft.com',
    glyph: 'MS',
    accentHex: '#00A4EF',
    keywords: /\b(microsoft|office\s*365)\b/i,
  },
  {
    id: 'apple',
    label: 'Apple ID',
    domain: 'apple.com',
    glyph: 'AP',
    accentHex: '#CBD5E1',
    keywords: /\b(apple\s*id|icloud)\b/i,
  },
  {
    id: 'nordvpn',
    label: 'NordVPN',
    domain: 'nordvpn.com',
    glyph: 'NV',
    accentHex: '#4687FF',
    keywords: /\bnord\s*vpn|\bnordvpn\b/i,
  },
  {
    id: 'expressvpn',
    label: 'ExpressVPN',
    domain: 'expressvpn.com',
    glyph: 'EV',
    accentHex: '#DA3940',
    keywords: /\bexpress\s*vpn|\bexpressvpn\b/i,
  },
  {
    id: 'surfshark',
    label: 'Surfshark',
    domain: 'surfshark.com',
    glyph: 'SS',
    accentHex: '#178A9C',
    keywords: /\bsurfshark\b/i,
  },
  {
    id: 'proton',
    label: 'Proton',
    domain: 'proton.me',
    glyph: 'PR',
    accentHex: '#6D4AFF',
    keywords: /\bproton\b/i,
  },
  {
    id: 'hma',
    label: 'HMA VPN',
    domain: 'hidemyass.com',
    glyph: 'HM',
    accentHex: '#FFB400',
    keywords: /\bhma\b/i,
  },
  {
    id: 'kaspersky',
    label: 'Kaspersky',
    domain: 'kaspersky.com',
    glyph: 'KP',
    accentHex: '#006D5C',
    keywords: /\bkaspersky\b/i,
  },
  {
    id: 'adguard',
    label: 'AdGuard',
    domain: 'adguard.com',
    glyph: 'AG',
    accentHex: '#68BC71',
    keywords: /\badguard\b/i,
  },
  {
    id: 'purevpn',
    label: 'PureVPN',
    domain: 'purevpn.com',
    glyph: 'PV',
    accentHex: '#50C878',
    keywords: /\bpurevpn\b/i,
  },
  {
    id: 'norton',
    label: 'Norton',
    domain: 'norton.com',
    glyph: 'NT',
    accentHex: '#FFE01B',
    keywords: /\bnorton\b/i,
  },
  {
    id: 'duolingo',
    label: 'Duolingo',
    domain: 'duolingo.com',
    glyph: 'DL',
    accentHex: '#58CC02',
    keywords: /\bduolingo\b/i,
  },
  {
    id: 'github',
    label: 'GitHub',
    domain: 'github.com',
    glyph: 'GH',
    accentHex: '#CBD5E1',
    keywords: /\b(github|copilot)\b/i,
  },
  {
    id: 'notion',
    label: 'Notion',
    domain: 'notion.so',
    glyph: 'NO',
    accentHex: '#E2E8F0',
    keywords: /\bnotion\b/i,
  },
];

export function matchDigitalBrand(name: string): DigitalBrandMatch | null {
  const txt = String(name || '');
  for (const brand of DIGITAL_BRAND_MATCHERS) {
    if (brand.keywords.test(txt)) {
      return brand;
    }
  }
  return null;
}

export function getPrimaryFaviconUrl(domain: string): string {
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`;
}

export function getFallbackFaviconUrl(domain: string): string {
  return `https://icons.duckduckgo.com/ip3/${encodeURIComponent(domain)}.ico`;
}

const prewarmedDomains = new Set<string>();
const resolvedDomainSrc = new Map<string, string>();
const failedDomainSet = new Set<string>();

export function prewarmDigitalBrandIcons(names: string[], limit = 30): void {
  if (typeof window === 'undefined') return;
  let count = 0;
  for (const name of names) {
    if (count >= limit) break;
    const match = matchDigitalBrand(name);
    if (!match || prewarmedDomains.has(match.domain)) continue;
    prewarmedDomains.add(match.domain);
    count += 1;

    const primary = getPrimaryFaviconUrl(match.domain);
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';
    img.onload = () => {
      if (img.naturalWidth >= 16) {
        resolvedDomainSrc.set(match.domain, primary);
      } else {
        const secondary = getFallbackFaviconUrl(match.domain);
        const img2 = new Image();
        img2.referrerPolicy = 'no-referrer';
        img2.onload = () => {
          if (img2.naturalWidth >= 16) resolvedDomainSrc.set(match.domain, secondary);
          else failedDomainSet.add(match.domain);
        };
        img2.onerror = () => failedDomainSet.add(match.domain);
        img2.src = secondary;
      }
    };
    img.onerror = () => {
      const secondary = getFallbackFaviconUrl(match.domain);
      const img2 = new Image();
      img2.referrerPolicy = 'no-referrer';
      img2.onload = () => {
        if (img2.naturalWidth >= 16) resolvedDomainSrc.set(match.domain, secondary);
        else failedDomainSet.add(match.domain);
      };
      img2.onerror = () => failedDomainSet.add(match.domain);
      img2.src = secondary;
    };
    img.src = primary;
  }
}

interface DigitalBrandIconProps {
  name: string;
  category?: DigitalProductCategory | string;
  iconUrl?: string;
  brandOverride?: DigitalBrandMatch | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<'xs' | 'sm' | 'md' | 'lg', { box: string; img: string; text: string }> = {
  xs: { box: 'w-4 h-4 rounded', img: 'w-3.5 h-3.5', text: 'text-[8px]' },
  sm: { box: 'w-7 h-7 rounded-lg', img: 'w-4 h-4', text: 'text-[10px]' },
  md: { box: 'w-11 h-11 rounded-xl', img: 'w-7 h-7', text: 'text-xs' },
  lg: { box: 'w-12 h-12 rounded-xl', img: 'w-8 h-8', text: 'text-sm' },
};

function CategoryFallbackIcon({
  category,
  className,
}: {
  category?: DigitalProductCategory | string;
  className: string;
}) {
  switch (category) {
    case 'ai':
      return <Sparkles className={`${className} text-cyan-300`} />;
    case 'streaming':
      return <Tv className={`${className} text-rose-300`} />;
    case 'design':
      return <Palette className={`${className} text-indigo-300`} />;
    case 'gaming':
      return <Gamepad2 className={`${className} text-emerald-300`} />;
    case 'vpn':
      return <Shield className={`${className} text-sky-300`} />;
    case 'social':
      return <MessageCircle className={`${className} text-cyan-300`} />;
    default:
      return <Package className={`${className} text-slate-300`} />;
  }
}

export const DigitalBrandIcon: React.FC<DigitalBrandIconProps> = ({
  name,
  category = 'other',
  iconUrl,
  brandOverride,
  size = 'md',
  className = '',
}) => {
  const cleanIconUrl = typeof iconUrl === 'string' ? iconUrl.trim() : '';
  const isPresetIcon = cleanIconUrl.startsWith('lucide:');
  const presetKey = isPresetIcon ? cleanIconUrl.slice(7).trim() : '';
  const presetMatch = presetKey
    ? DIGITAL_ICON_PRESETS.find((p) => p.key === presetKey) || DIGITAL_ICON_PRESETS[0]
    : null;
  const isCustomImageUrl =
    Boolean(cleanIconUrl) &&
    !isPresetIcon &&
    (cleanIconUrl.startsWith('http://') ||
      cleanIconUrl.startsWith('https://') ||
      cleanIconUrl.startsWith('data:image/'));

  const [customImgFailed, setCustomImgFailed] = useState(false);

  useEffect(() => {
    setCustomImgFailed(false);
  }, [cleanIconUrl]);

  const match = brandOverride ?? matchDigitalBrand(name);
  const dims = SIZE_CLASSES[size];

  const [step, setStep] = useState<'primary' | 'secondary' | 'fallback'>(() => {
    if (!match) return 'fallback';
    if (failedDomainSet.has(match.domain)) return 'fallback';
    const cached = resolvedDomainSrc.get(match.domain);
    if (cached === getFallbackFaviconUrl(match.domain)) return 'secondary';
    return 'primary';
  });

  useEffect(() => {
    if (!match) {
      setStep('fallback');
      return;
    }
    if (failedDomainSet.has(match.domain)) {
      setStep('fallback');
      return;
    }
    const cached = resolvedDomainSrc.get(match.domain);
    if (cached === getFallbackFaviconUrl(match.domain)) {
      setStep('secondary');
    } else {
      setStep('primary');
    }
  }, [match?.domain]);

  if (presetMatch) {
    const PresetIcon = presetMatch.Icon;
    return (
      <div
        className={`${dims.box} bg-[#0B1120] border border-white/10 flex items-center justify-center shrink-0 overflow-hidden select-none ${className}`}
        title={name}
      >
        <span style={{ color: presetMatch.accentHex }} className="flex items-center justify-center">
          <PresetIcon className={dims.img} />
        </span>
      </div>
    );
  }

  if (isCustomImageUrl && !customImgFailed) {
    return (
      <div
        className={`${dims.box} bg-[#0B1120] border border-white/10 flex items-center justify-center shrink-0 overflow-hidden select-none ${className}`}
        title={name}
      >
        <img
          src={cleanIconUrl}
          alt={name}
          loading={size === 'lg' || size === 'xs' ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setCustomImgFailed(true)}
          className={`${dims.img} object-cover rounded-sm`}
        />
      </div>
    );
  }

  const imgSrc =
    match && step === 'primary'
      ? getPrimaryFaviconUrl(match.domain)
      : match && step === 'secondary'
      ? getFallbackFaviconUrl(match.domain)
      : null;

  return (
    <div
      className={`${dims.box} bg-[#0B1120] border border-white/10 flex items-center justify-center shrink-0 overflow-hidden select-none ${className}`}
      title={match?.label || name}
    >
      {imgSrc && match ? (
        <img
          src={imgSrc}
          alt={match.label}
          loading={size === 'lg' || size === 'xs' ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={(e) => {
            const target = e.currentTarget;
            if (target.naturalWidth < 16) {
              if (step === 'primary') {
                setStep('secondary');
              } else {
                failedDomainSet.add(match.domain);
                setStep('fallback');
              }
            } else {
              resolvedDomainSrc.set(match.domain, imgSrc);
            }
          }}
          onError={() => {
            if (step === 'primary') {
              setStep('secondary');
            } else {
              failedDomainSet.add(match.domain);
              setStep('fallback');
            }
          }}
          className={`${dims.img} object-contain rounded-sm`}
        />
      ) : match ? (
        <span
          className={`font-black tracking-tight ${dims.text}`}
          style={{ color: match.accentHex }}
        >
          {match.glyph}
        </span>
      ) : (
        <CategoryFallbackIcon category={category} className={dims.img} />
      )}
    </div>
  );
};
