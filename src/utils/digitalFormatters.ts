import { AppLanguage } from '../types';

export interface DigitalSpecField {
  key: 'format' | 'duration' | 'warranty' | 'devices' | 'type' | 'region';
  label: string;
  value: string;
  isLtr?: boolean;
}

export interface ParsedDigitalDescription {
  specs: DigitalSpecField[];
  notes: string[];
  warnings: string[];
}

const SPEC_LABELS: Record<AppLanguage, Record<DigitalSpecField['key'], string>> = {
  ar: {
    format: 'صيغة التسليم',
    duration: 'مدة الاشتراك',
    warranty: 'الضمان',
    devices: 'الأجهزة المدعومة',
    type: 'النوع / الفئة',
    region: 'الدولة / النطاق',
  },
  tr: {
    format: 'Teslimat Formatı',
    duration: 'Paket Süresi',
    warranty: 'Garanti',
    devices: 'Cihaz Desteği',
    type: 'Hesap Türü',
    region: 'Bölge / IP',
  },
  en: {
    format: 'Delivery Format',
    duration: 'Package Duration',
    warranty: 'Warranty',
    devices: 'Devices',
    type: 'Account Type',
    region: 'Region / IP',
  },
};

function cleanSegment(raw: string): string {
  return raw
    .replace(/^[\s\-–—•*✅☑️🔸🔹⭐💎🔥❤️‍🔥💚🇻🇳🇺🇸⚡]+/u, '')
    .replace(/^(?:Description|Mô tả)\s*:\s*/i, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanDigitalProductTitle(rawTitle: string): string {
  return String(rawTitle || '')
    .replace(/^[\s🔥💎💚❤️‍🔥🇻🇳⭐⚡]+/u, '')
    .replace(/^\[(?:\s*(?:VIP|KING|SALE|HOT|NEW|BEST)\s*)\]\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function summarizeDigitalDescription(rawDesc?: string): string {
  const text = String(rawDesc || '').trim();
  if (!text) return '';
  const preSplit = text
    .replace(/\r\n/g, '\n')
    .replace(/\s+(?=(?:Format|Package\s*(?:duration|term)|Duration|Warranty|Type|Note|Requirement|Warning)\s*:)/gi, '\n')
    .replace(/\s+[•✅⚠️🔸🔹]\s*/g, '\n');

  const cleanedLines = preSplit
    .split('\n')
    .map(cleanSegment)
    .filter((line) => line.length >= 3 && !/^format\s*:/i.test(line));

  const chosen = cleanedLines.length > 0 ? cleanedLines : text.split('\n').map(cleanSegment).filter((l) => l.length >= 3);
  return chosen.slice(0, 2).join(' · ');
}

export function normalizeSpecQuickPhrase(val: string, lang: AppLanguage): string {
  const trimmed = val.trim();
  if (!trimmed) return trimmed;
  if (lang === 'en') return trimmed;

  const lower = trimmed.toLowerCase();
  if (lang === 'ar') {
    if (/^(no\s*warranty|without\s*warranty|not\s*guaranteed)$/i.test(lower)) return 'بدون ضمان (تأكد عند الدخول الأول)';
    if (/^full\s*(?:duration\s*)?warranty$/i.test(lower)) return 'ضمان كامل المدة';
    if (/^(private|personal)\s*account$/i.test(lower)) return 'حساب خاص';
    if (/^shared\s*account$/i.test(lower)) return 'حساب مشترك';
    if (/^global|worldwide$/i.test(lower)) return 'عالمي (جميع الدول)';
  } else if (lang === 'tr') {
    if (/^(no\s*warranty|without\s*warranty|not\s*guaranteed)$/i.test(lower)) return 'Garantisiz';
    if (/^full\s*(?:duration\s*)?warranty$/i.test(lower)) return 'Tam Süre Garantili';
    if (/^(private|personal)\s*account$/i.test(lower)) return 'Kişisel Hesap';
    if (/^shared\s*account$/i.test(lower)) return 'Paylaşımlı Hesap';
    if (/^global|worldwide$/i.test(lower)) return 'Küresel';
  }
  return trimmed;
}

export function parseDigitalDescription(
  rawDesc: string | undefined,
  lang: AppLanguage = 'ar'
): ParsedDigitalDescription {
  const specs: DigitalSpecField[] = [];
  const notes: string[] = [];
  const warnings: string[] = [];
  const raw = String(rawDesc || '').trim();
  if (!raw) return { specs, notes, warnings };

  const labels = SPEC_LABELS[lang] || SPEC_LABELS.ar;
  const seenKeys = new Set<DigitalSpecField['key']>();
  const seenLines = new Set<string>();

  // Break dense lines on explicit inline bullets / field keywords before parsing
  const preSplit = raw
    .replace(/\r\n/g, '\n')
    .replace(/\s+(?=(?:Format|Package\s*(?:duration|term)|Warranty|Type|Note|Requirement|Warning)\s*:)/gi, '\n')
    .replace(/\s+[•✅⚠️🔸🔹]\s*/g, '\n')
    .replace(/\s+-\s+(?=[A-Z0-9])/g, '\n');

  const lines = preSplit
    .split('\n')
    .map(cleanSegment)
    .filter((l) => l.length >= 2);

  const pushSpec = (key: DigitalSpecField['key'], value: string, isLtr = false) => {
    const val = isLtr ? value.trim() : normalizeSpecQuickPhrase(value, lang);
    if (!val || seenKeys.has(key)) return;
    seenKeys.add(key);
    specs.push({ key, label: labels[key], value: val, isLtr });
  };

  for (const line of lines) {
    const kvMatch = line.match(
      /^(Format|Package\s*(?:duration|term)|Duration|Warranty|Type|Devices?|Region|Country|Suffix)\s*:\s*(.+)$/i
    );
    if (kvMatch) {
      const k = kvMatch[1].toLowerCase();
      const v = kvMatch[2].trim();
      if (k === 'format') {
        pushSpec('format', v, true);
        continue;
      }
      if (k.includes('duration') || k.includes('term')) {
        pushSpec('duration', v);
        continue;
      }
      if (k === 'warranty') {
        pushSpec('warranty', v);
        continue;
      }
      if (k.startsWith('device')) {
        pushSpec('devices', v);
        continue;
      }
      if (k === 'type' || k === 'suffix') {
        pushSpec('type', v, k === 'suffix');
        continue;
      }
      if (k === 'region' || k === 'country') {
        pushSpec('region', v);
        continue;
      }
    }

    const norm = line.toLowerCase();
    if (seenLines.has(norm)) continue;
    seenLines.add(norm);

    const isWarning =
      /^(note|warning|requirement|caution|important|تنبيه|ملاحظة|تحذير)\s*:/i.test(line) ||
      /(no warranty|not warranty|not guaranteed|without warranty|not covered|fake\s*ip|proxy|do not leave|restricted|passkey|change\s*(?:email|2fa|password)|بدون ضمان|لا تغيّر|ممنوع)/i.test(
        line
      );

    const cleanNote = line.replace(/^(?:note|warning|requirement|caution|important)\s*:\s*/i, '').trim();
    if (!cleanNote) continue;

    if (isWarning) {
      warnings.push(cleanNote);
    } else {
      notes.push(cleanNote);
    }
  }

  return { specs, notes, warnings };
}
