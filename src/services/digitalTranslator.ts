import { useEffect, useMemo, useState } from 'react';
import { AppLanguage } from '../types';

const STORAGE_KEY = 'alisim_digital_tr_v2';
const HAS_ARABIC_REGEX = /[\u0600-\u06FF]/;
const HAS_NON_ASCII_REGEX = /[^\u0000-\u007F]/;

// Fast in-memory + persistent cache for product titles, descriptions & manual section/order notes
const memoryCache = new Map<string, string>();
const inFlightKeys = new Set<string>();
const pendingQueue: Record<AppLanguage, Set<string>> = {
  ar: new Set(),
  en: new Set(),
  tr: new Set(),
};
const listeners = new Set<() => void>();
let batchTimer: number | null = null;

// Common short technical strings / credential formats that must NEVER be machine-translated
const TECHNICAL_SKIP_REGEX =
  /^(?:[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|https?:\/\/\S+|[A-Za-z0-9_-]+\s*\|\s*[A-Za-z0-9_-]+(?:\s*\|\s*[A-Za-z0-9_-]+)*|[\d\s.,:%/$+\-–—()]+)$/i;

const PURE_CODE_TOKEN_REGEX = /^(?:USD|VND|EUR|TRY|SYP|USDT|VIP|PRO|PLUS|MAX|ULTRA|2FA|OTP|VPN|API|ID)$/i;

function loadPersistedCache() {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string' && v.trim()) {
          memoryCache.set(k, v);
        }
      }
    }
  } catch {
    // ignore storage errors
  }
}
loadPersistedCache();

function persistCache() {
  if (typeof window === 'undefined') return;
  try {
    const entries = Array.from(memoryCache.entries()).slice(-1200);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // ignore storage quota errors
  }
}

function notifyListeners() {
  listeners.forEach((fn) => fn());
}

export function shouldSkipDigitalTranslation(raw: string, targetLang: AppLanguage): boolean {
  const clean = raw.trim();
  if (!clean || clean.length < 2) return true;
  if (TECHNICAL_SKIP_REGEX.test(clean) || PURE_CODE_TOKEN_REGEX.test(clean)) return true;

  if (targetLang === 'ar') {
    // Already Arabic with no meaningful Latin words to translate
    const hasArabic = HAS_ARABIC_REGEX.test(clean);
    const hasLatinPhrase = /[A-Za-z]{3,}/.test(clean);
    if (hasArabic && !hasLatinPhrase) return true;
    // Skip if it has no letters at all
    if (!/[A-Za-z\u00C0-\u024F\u0400-\u04FF\u1E00-\u1EFF]{2,}/.test(clean)) return true;
    return false;
  }

  if (targetLang === 'en') {
    // English UI: translate if there is Arabic or non-ASCII (e.g. Vietnamese / Cyrillic / Turkish)
    return !HAS_ARABIC_REGEX.test(clean) && !HAS_NON_ASCII_REGEX.test(clean);
  }

  // Turkish UI: translate Arabic or English product text (skip if neither exists)
  return !HAS_ARABIC_REGEX.test(clean) && !/[A-Za-z]{3,}/.test(clean);
}

async function sendTranslateChunk(targetLang: AppLanguage, chunk: string[]): Promise<boolean> {
  try {
    const res = await fetch('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetLang, sourceLang: 'auto', texts: chunk }),
    });
    if (!res.ok) return false;
    const data = await res.json();
    const map: Record<string, string> = data?.translations || {};
    let changed = false;
    for (const src of chunk) {
      const key = `${targetLang}::${src}`;
      const translated = map[src];
      if (typeof translated === 'string' && translated.trim()) {
        memoryCache.set(key, translated.trim());
        changed = true;
      }
    }
    return changed;
  } catch {
    return false;
  }
}

async function flushTranslationBatch(targetLang: AppLanguage) {
  const items = Array.from(pendingQueue[targetLang]);
  pendingQueue[targetLang].clear();
  if (items.length === 0) return;

  const toFetch = items.filter((t) => {
    const key = `${targetLang}::${t}`;
    if (memoryCache.has(key) || inFlightKeys.has(key)) return false;
    inFlightKeys.add(key);
    return true;
  });

  if (toFetch.length === 0) return;

  const CHUNK_SIZE = 28;
  const chunks: string[][] = [];
  for (let i = 0; i < toFetch.length; i += CHUNK_SIZE) {
    chunks.push(toFetch.slice(i, i + CHUNK_SIZE));
  }

  const results = await Promise.all(chunks.map((chunk) => sendTranslateChunk(targetLang, chunk)));

  for (const src of toFetch) {
    inFlightKeys.delete(`${targetLang}::${src}`);
  }

  if (results.some(Boolean)) {
    persistCache();
    notifyListeners();
  }
}

function enqueueTranslation(text: string, targetLang: AppLanguage) {
  const clean = text.trim();
  if (shouldSkipDigitalTranslation(clean, targetLang)) return;
  const key = `${targetLang}::${clean}`;
  if (memoryCache.has(key) || inFlightKeys.has(key)) return;

  pendingQueue[targetLang].add(clean);
  if (batchTimer === null && typeof window !== 'undefined') {
    batchTimer = window.setTimeout(() => {
      batchTimer = null;
      flushTranslationBatch('ar');
      flushTranslationBatch('tr');
      flushTranslationBatch('en');
    }, 55);
  }
}

export function getDigitalTranslatedSync(text: string | undefined, lang: AppLanguage): string {
  if (!text) return '';
  const clean = text.trim();
  if (!clean) return '';
  if (shouldSkipDigitalTranslation(clean, lang)) return clean;

  const key = `${lang}::${clean}`;
  const cached = memoryCache.get(key);
  if (cached) return cached;

  enqueueTranslation(clean, lang);
  return clean;
}

/**
 * Translates dynamic digital store texts (titles, specs, notes, warnings, custom sections)
 * into Arabic (`ar`), Turkish (`tr`), or English (`en`) using /api/translate + localStorage cache.
 */
export function useDigitalTranslations(
  texts: (string | undefined | null)[],
  targetLang: AppLanguage
): (raw?: string) => string {
  const [, setVersion] = useState(0);

  const uniqueTexts = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const t of texts) {
      const clean = typeof t === 'string' ? t.trim() : '';
      if (!clean || seen.has(clean)) continue;
      if (shouldSkipDigitalTranslation(clean, targetLang)) continue;
      seen.add(clean);
      out.push(clean);
    }
    return out;
  }, [texts, targetLang]);

  const signature = useMemo(() => uniqueTexts.join('\u0001'), [uniqueTexts]);

  useEffect(() => {
    if (!signature) return;
    const onUpdate = () => setVersion((v) => v + 1);
    listeners.add(onUpdate);
    for (const item of uniqueTexts) {
      enqueueTranslation(item, targetLang);
    }
    return () => {
      listeners.delete(onUpdate);
    };
  }, [signature, uniqueTexts, targetLang]);

  return (raw?: string) => getDigitalTranslatedSync(raw, targetLang);
}
