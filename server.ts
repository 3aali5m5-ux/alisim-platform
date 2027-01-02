import express from 'express';
import http from 'http';
import crypto from 'crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import * as webpushModule from 'web-push';
import { GoogleGenAI } from '@google/genai';
import {
  generateBase32Secret,
  verifyTotpCode,
  buildTotpOtpAuthUrl,
  generateRecoveryCodes,
  hashNormalizedToken,
  sha256Hex,
  constantTimeHexEqual,
  buildVerificationEmailHtml,
  sendPlatformEmail,
  type EmailDeliveryConfig,
} from './src/server/securityAndEmail';
const webpush: any = (webpushModule as any).default || webpushModule;

dotenv.config({ override: true });

const app = express();
app.set('trust proxy', 1);
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// ============================================================================
// 1. PERSISTENT PLATFORM CONFIG & STATE (Synchronized with GrizzlySMS & Syria Today)
// ============================================================================

interface ServerConfig {
  grizzlyApiKey: string;
  syriaTodayApiKey: string;
  smsMarkupPercent: number;
  esimMarkupPercent: number;
  usdToSypRate: number;
  usdToTryRate: number;
  rubToUsdRate: number;
  syriatelMerchantCode: string;
  syriatelMerchantName: string;
  shamcashWalletAddress: string;
  shamcashAccountHolder: string;
  binancePayId: string;
  binanceUsdtTrc20: string;
  binanceUsdtBep20: string;
  autoVerifyPayments: boolean;
  lowProviderBalanceThresholdUsd: number;
}

const serverConfig: ServerConfig = {
  grizzlyApiKey: process.env.GRIZZLY_API_KEY || '',
  syriaTodayApiKey: process.env.SYRIA_TODAY_API_KEY || '',
  smsMarkupPercent: 25,
  esimMarkupPercent: 20,
  usdToSypRate: Number(process.env.USD_TO_SYP_RATE) || 14800,
  usdToTryRate: Number(process.env.USD_TO_TRY_RATE) || 50.5,
  rubToUsdRate: 1,
  syriatelMerchantCode: process.env.SYRIATEL_MERCHANT_CODE || '',
  syriatelMerchantName: '',
  shamcashWalletAddress: process.env.SHAMCASH_WALLET_ADDRESS || '',
  shamcashAccountHolder: '',
  binancePayId: process.env.BINANCE_PAY_ID || '',
  binanceUsdtTrc20: process.env.USDT_TRC20_ADDRESS || '',
  binanceUsdtBep20: process.env.USDT_BEP20_ADDRESS || '',
  autoVerifyPayments: true,
  lowProviderBalanceThresholdUsd: Number(process.env.LOW_PROVIDER_BALANCE_USD) || 20,
};

const DATA_DIR = path.resolve(process.cwd(), 'data');
const RECEIPTS_ARCHIVE_DIR = path.resolve(DATA_DIR, 'receipts-archive');
const USED_REFS_PATH = path.resolve(DATA_DIR, 'used-references.json');
const VOUCHERS_PATH = path.resolve(DATA_DIR, 'vouchers.json');
const AUDIT_TRAIL_PATH = path.resolve(DATA_DIR, 'staff-audit-trail.json');
const OTP_TELEMETRY_PATH = path.resolve(DATA_DIR, 'otp-telemetry.json');
const SECURITY_POLICY_PATH = path.resolve(DATA_DIR, 'security-policy.json');
const FRAUD_EVENTS_PATH = path.resolve(DATA_DIR, 'fraud-events.json');
const RESELLER_CONFIG_PATH = path.resolve(DATA_DIR, 'reseller-config.json');
const RESELLER_APPS_PATH = path.resolve(DATA_DIR, 'reseller-applications.json');
const PAYMENT_INVOICES_PATH = path.resolve(DATA_DIR, 'payment-invoices.json');
const PAYMENT_HISTORY_PATH = path.resolve(DATA_DIR, 'payment-history.json');
const SMS_ORDERS_PATH = path.resolve(DATA_DIR, 'sms-orders.json');
const ESIM_ORDERS_PATH = path.resolve(DATA_DIR, 'esim-orders.json');
const AUTH_SESSIONS_PATH = path.resolve(DATA_DIR, 'auth-sessions.json');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(RECEIPTS_ARCHIVE_DIR)) fs.mkdirSync(RECEIPTS_ARCHIVE_DIR, { recursive: true });
}

function readJsonFileSafe<T>(filePath: string, fallback: T): T {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
    }
  } catch {
    // ignore malformed json
  }
  return fallback;
}

function writeJsonFileSafe(filePath: string, data: unknown) {
  try {
    ensureDataDir();
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  } catch {
    // ignore disk error
  }
}

function normalizePaymentRef(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

interface UsedRefEntry {
  userId: string;
  userNameAr: string;
  gatewayId: string;
  status: 'PENDING' | 'APPROVED' | 'VERIFIED';
  createdAt: number;
}

const usedReferenceRegistry = new Map<string, UsedRefEntry>(
  Object.entries(readJsonFileSafe<Record<string, UsedRefEntry>>(USED_REFS_PATH, {}))
);

// ============================================================================
// SERVER-SIDE SUPABASE CLOUD DATABASE CONNECTOR (Keys stay strictly on Server)
// ============================================================================
let supabaseHealthState: {
  configured: boolean;
  connected: boolean;
  tablesReady: boolean;
  message: string;
  lastCheckedAt: number | null;
  lastSyncedAt: number | null;
} = {
  configured: Boolean(
    process.env.SUPABASE_URL?.trim() &&
      (process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || process.env.SUPABASE_ANON_KEY?.trim())
  ),
  connected: false,
  tablesReady: false,
  message: 'جاري التحقق من اتصال Supabase...',
  lastCheckedAt: null,
  lastSyncedAt: null,
};

function getSupabaseServerConfig(): { url: string; key: string } | null {
  const url = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || ''
  ).trim();
  if (!url || !key) return null;
  return { url, key };
}

function isSupabaseConfigured(): boolean {
  return Boolean(getSupabaseServerConfig());
}

function buildSupabaseHeaders(key: string, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: key,
    'Content-Type': 'application/json',
    ...extra,
  };
  // New sb_publishable_ / sb_secret_ keys must NOT be sent as Bearer JWTs; legacy eyJ... JWTs use Bearer
  if (key.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

async function checkSupabaseHealth(): Promise<typeof supabaseHealthState> {
  const cfg = getSupabaseServerConfig();
    if (!cfg) {
    supabaseHealthState = {
      configured: false,
      connected: false,
      tablesReady: false,
      message: 'متغيرات قاعدة البيانات السحابية غير مضبوطة على الخادم.',
      lastCheckedAt: Date.now(),
      lastSyncedAt: supabaseHealthState.lastSyncedAt,
    };
    return supabaseHealthState;
  }

  try {
    const resp = await fetch(`${cfg.url}/rest/v1/app_settings?select=id&limit=1`, {
      headers: buildSupabaseHeaders(cfg.key),
      signal: AbortSignal.timeout(7000),
    });
    const text = await resp.text();
    if (resp.ok) {
      supabaseHealthState = {
        configured: true,
        connected: true,
        tablesReady: true,
        message: 'متصل بقاعدة البيانات السحابية وجميع الجداول جاهزة ✓',
        lastCheckedAt: Date.now(),
        lastSyncedAt: supabaseHealthState.lastSyncedAt,
      };
    } else if (resp.status === 404 && text.includes('PGRST205')) {
      supabaseHealthState = {
        configured: true,
        connected: true,
        tablesReady: false,
        message:
          'متصل بقاعدة البيانات — يلزم تشغيل كود إنشاء الجداول (SQL) لتفعيل الحفظ السحابي الكامل.',
        lastCheckedAt: Date.now(),
        lastSyncedAt: supabaseHealthState.lastSyncedAt,
      };
    } else {
      supabaseHealthState = {
        configured: true,
        connected: false,
        tablesReady: false,
        message: `تعذر التحقق من جداول قاعدة البيانات (رمز ${resp.status}).`,
        lastCheckedAt: Date.now(),
        lastSyncedAt: supabaseHealthState.lastSyncedAt,
      };
    }
  } catch {
    supabaseHealthState = {
      configured: true,
      connected: false,
      tablesReady: false,
      message: 'تعذر الوصول إلى قاعدة البيانات السحابية حالياً.',
      lastCheckedAt: Date.now(),
      lastSyncedAt: supabaseHealthState.lastSyncedAt,
    };
  }
  return supabaseHealthState;
}

// ============================================================================
// 1B. DIRECT SERVER-SIDE SUPABASE POSTGRESQL CLIENT (Production Data Layer)
// ============================================================================
async function supabaseSelect<T = any>(table: string, query = ''): Promise<T[]> {
  const cfg = getSupabaseServerConfig();
  if (!cfg) return [];
  try {
    const resp = await fetch(`${cfg.url}/rest/v1/${table}${query}`, {
      headers: buildSupabaseHeaders(cfg.key),
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) return [];
    const data = await resp.json();
    return Array.isArray(data) ? (data as T[]) : [];
  } catch {
    return [];
  }
}

async function supabaseUpsert<T = any>(
  table: string,
  rows: Record<string, any> | Record<string, any>[],
  onConflict?: string
): Promise<{ ok: boolean; data: T[] }> {
  const cfg = getSupabaseServerConfig();
  if (!cfg) return { ok: false, data: [] };
  try {
    const qs = onConflict ? `?on_conflict=${encodeURIComponent(onConflict)}` : '';
    const resp = await fetch(`${cfg.url}/rest/v1/${table}${qs}`, {
      method: 'POST',
      headers: buildSupabaseHeaders(cfg.key, {
        Prefer: 'resolution=merge-duplicates,return=representation',
      }),
      body: JSON.stringify(rows),
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) return { ok: false, data: [] };
    const data = await resp.json().catch(() => []);
    return { ok: true, data: Array.isArray(data) ? (data as T[]) : [] };
  } catch {
    return { ok: false, data: [] };
  }
}

async function supabasePatch(
  table: string,
  filterQuery: string,
  patch: Record<string, any>
): Promise<boolean> {
  const cfg = getSupabaseServerConfig();
  if (!cfg) return false;
  try {
    const resp = await fetch(`${cfg.url}/rest/v1/${table}?${filterQuery}`, {
      method: 'PATCH',
      headers: buildSupabaseHeaders(cfg.key, { Prefer: 'return=minimal' }),
      body: JSON.stringify(patch),
      signal: AbortSignal.timeout(8000),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

async function supabasePatchReturning<T = any>(
  table: string,
  filterQuery: string,
  patch: Record<string, any>
): Promise<T[]> {
  const cfg = getSupabaseServerConfig();
  if (!cfg) return [];
  try {
    const resp = await fetch(`${cfg.url}/rest/v1/${table}?${filterQuery}`, {
      method: 'PATCH',
      headers: buildSupabaseHeaders(cfg.key, { Prefer: 'return=representation' }),
      body: JSON.stringify(patch),
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) return [];
    const data = await resp.json().catch(() => []);
    return Array.isArray(data) ? (data as T[]) : [];
  } catch {
    return [];
  }
}

async function supabaseDelete(table: string, filterQuery: string): Promise<boolean> {
  const cfg = getSupabaseServerConfig();
  if (!cfg) return false;
  try {
    const resp = await fetch(`${cfg.url}/rest/v1/${table}?${filterQuery}`, {
      method: 'DELETE',
      headers: buildSupabaseHeaders(cfg.key, { Prefer: 'return=minimal' }),
      signal: AbortSignal.timeout(8000),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

async function supabaseSyncWallet(
  userId: string,
  userNameAr: string,
  emailOrPhone: string,
  balanceUsd: number,
  role = 'USER',
  ordersCount?: number,
  totalSpentUsd?: number
) {
  const payload: Record<string, any> = {
    user_id: userId,
    user_name_ar: userNameAr || 'عميل المنصة',
    email_or_phone: emailOrPhone || null,
    balance_usd: Number(Math.max(0, balanceUsd).toFixed(4)),
    role,
    updated_at: new Date().toISOString(),
  };
  if (typeof ordersCount === 'number') payload.orders_count = ordersCount;
  if (typeof totalSpentUsd === 'number') payload.total_spent_usd = Number(totalSpentUsd.toFixed(4));
  await supabaseUpsert('user_wallets', [payload], 'user_id');
}

// ============================================================================
// 1C. ACCOUNT NOTIFICATIONS, KYC VERIFICATIONS & KV HELPERS (Supabase + Cache)
// ============================================================================
interface ServerNotificationItem {
  id: string;
  category: 'otp' | 'wallet' | 'support' | 'order' | 'announcement' | 'system';
  titleAr: string;
  bodyAr: string;
  imageUrl?: string;
  createdAt: number;
  isRead: boolean;
}

interface ServerKycRecord {
  id: string;
  userId: string;
  userNameAr: string;
  userEmail: string;
  fullName: string;
  documentNumber: string;
  idFrontImageUrl: string;
  idBackImageUrl: string;
  selfieWithIdImageUrl: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  rejectionReason?: string;
  submittedAt: number;
  reviewedAt?: number;
  reviewedBy?: string;
}

const kvMemoryFallback = new Map<string, any>();
const kycRecordsCache = new Map<string, ServerKycRecord>();
const userNotificationsCache = new Map<string, ServerNotificationItem[]>();
const OAUTH_STATE_SIGNING_KEY = process.env.OAUTH_STATE_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

async function getKvValue<T>(key: string, fallback: T): Promise<T> {
  if (isSupabaseConfigured()) {
    const rows = await supabaseSelect<any>(
      'platform_kv_store',
      `?key=eq.${encodeURIComponent(key)}&select=value&limit=1`
    );
    if (rows[0] && rows[0].value !== undefined && rows[0].value !== null) {
      kvMemoryFallback.set(key, rows[0].value);
      return rows[0].value as T;
    }
  }
  return kvMemoryFallback.has(key) ? (kvMemoryFallback.get(key) as T) : fallback;
}

async function setKvValue(key: string, value: unknown): Promise<void> {
  kvMemoryFallback.set(key, value);
  if (isSupabaseConfigured()) {
    await supabaseUpsert(
      'platform_kv_store',
      [{ key, value, updated_at: new Date().toISOString() }],
      'key'
    );
  }
}

// ============================================================================
// DIGITAL ACCOUNTS & SUBSCRIPTIONS (CANBOSO MULTI-BOT ENGINE)
// ============================================================================

interface StoredDigitalBotProvider {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  isEnabled: boolean;
  priority: number;
  markupPercent?: number;
  cachedBalance: number | null;
  cachedCurrency: string;
  productsCount: number;
  lastSyncAt: number | null;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

interface StoredDigitalStoreConfig {
  enabled: boolean;
  smartCheapestRouting: boolean;
  defaultMarkupPercent: number;
  vndToUsdRate: number;
}

const DEFAULT_DIGITAL_STORE_CONFIG: StoredDigitalStoreConfig = {
  enabled: true,
  smartCheapestRouting: true,
  defaultMarkupPercent: 20,
  vndToUsdRate: 25500,
};

const cachedCanbosoProductsByProvider = new Map<
  string,
  { timestamp: number; walletCurrency: string; products: any[] }
>();

function maskDigitalApiKey(rawKey: string): string {
  const k = String(rawKey || '').trim();
  if (!k) return '';
  if (k.length <= 10) return `${k.slice(0, 4)}••••`;
  return `${k.slice(0, 8)}••••••••${k.slice(-4)}`;
}

function normalizeDigitalBaseUrl(rawUrl?: string): string {
  const raw = String(rawUrl || '').trim() || 'https://canboso.com';
  try {
    const parsed = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return 'https://canboso.com';
  }
}

const CANONICAL_NOISE_WORDS_SERVER = new Set([
  'vip',
  'king',
  'queen',
  'sale',
  'hot',
  'new',
  'cdk',
  'nxapi',
  'vibi',
  'vibipro',
  'kvapi',
  'teamsoclo',
  'zapi',
  'loveh',
  'lovev',
  'no1',
  'astra',
  'cover',
  'covered',
  'coverage',
  'fully',
  'full',
  'limit',
  'unlimited',
  'with',
  'without',
  'for',
  'the',
  'and',
  'or',
  'of',
  'to',
  'in',
  'on',
  'by',
  'from',
  'a',
  'an',
  'is',
  'are',
  'does',
  'not',
  'come',
  'comes',
  'get',
  'random',
  'receive',
  'duration',
  'available',
  'warranty',
  'guarantee',
  'warr',
  'bh',
  'kbh',
  'nobh',
  'nowarranty',
  'fullwarranty',
  'promo',
  'deal',
  'best',
  'seller',
  'bestseller',
  'top',
  'fresh',
  'ready',
  'fast',
  'instant',
  'auto',
  'direct',
  'legit',
  'stable',
  'super',
  'mega',
  'ultra',
  'edition',
  'ver',
  'version',
  'mode',
  'official',
  'officially',
  'owned',
  'owner',
  'bonus',
  'via',
  'package',
  'tier',
  'level',
  'has',
  'can',
  'use',
  'ggpay',
  'applepay',
  'gopay',
  'pay',
  'apple',
  'personal',
  'private',
  'shared',
]);

interface ParsedDigitalWarranty {
  warrantyHours: number;
  warrantyBucket: string;
  warrantyIsFull: boolean;
  warrantyLabelAr: string;
  warrantyLabelEn: string;
  warrantyLabelTr: string;
}

function cleanDigitalTextForMatchingServer(name: string): string {
  return String(name || '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\u20E3]/gu, '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{25A0}-\u{25FF}]/gu, ' ')
    .toLowerCase()
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function digitalUnitToHoursServer(num: number, rawUnit: string): number {
  const u = rawUnit.toLowerCase();
  if (u.startsWith('y')) return num * 8760;
  if (u === 'mo' || u === 'mos' || u.startsWith('month')) return num === 12 ? 8760 : num * 720;
  if (u.startsWith('w')) return num * 168;
  if (u.startsWith('d')) return num * 24;
  if (u.startsWith('h')) return num;
  if (u.startsWith('min') || u === 'm') return Math.max(0.25, num / 60);
  return 0;
}

function formatDigitalWarrantyLabelsServer(
  hours: number,
  isFull: boolean,
  isUnspecified: boolean,
  isNone: boolean,
  isLogin: boolean,
  isLifetime: boolean
): { warrantyLabelAr: string; warrantyLabelEn: string; warrantyLabelTr: string } {
  if (isNone) {
    return { warrantyLabelAr: 'بدون ضمان', warrantyLabelEn: 'No Warranty', warrantyLabelTr: 'Garantisiz' };
  }
  if (isLogin) {
    return {
      warrantyLabelAr: 'ضمان الدخول فقط',
      warrantyLabelEn: 'Login Warranty',
      warrantyLabelTr: 'Giriş Garantili',
    };
  }
  if (isLifetime) {
    return {
      warrantyLabelAr: 'ضمان مدى الحياة',
      warrantyLabelEn: 'Lifetime Warranty',
      warrantyLabelTr: 'Ömür Boyu Garanti',
    };
  }
  if (isUnspecified) {
    return {
      warrantyLabelAr: 'غير محدد الضمان',
      warrantyLabelEn: 'Unspecified',
      warrantyLabelTr: 'Belirtilmemiş',
    };
  }
  if (hours <= 0) {
    return isFull
      ? { warrantyLabelAr: 'ضمان كامل المدة', warrantyLabelEn: 'Full Warranty', warrantyLabelTr: 'Tam Garanti' }
      : { warrantyLabelAr: 'غير محدد الضمان', warrantyLabelEn: 'Unspecified', warrantyLabelTr: 'Belirtilmemiş' };
  }

  let durAr = '';
  let durEn = '';
  let durTr = '';
  if (hours >= 8760) {
    const yrs = Math.round((hours / 8760) * 10) / 10;
    durAr = yrs === 1 ? 'سنة' : yrs === 2 ? 'سنتين' : `${yrs} سنوات`;
    durEn = yrs === 1 ? '1 Year' : `${yrs} Years`;
    durTr = `${yrs} Yıl`;
  } else if (hours >= 720 && hours % 720 === 0) {
    const mo = hours / 720;
    durAr = mo === 1 ? 'شهر' : mo === 2 ? 'شهرين' : `${mo} أشهر`;
    durEn = mo === 1 ? '1 Month' : `${mo} Months`;
    durTr = `${mo} Ay`;
  } else if (hours >= 24) {
    const days = Math.round((hours / 24) * 10) / 10;
    durAr =
      days === 1
        ? 'يوم'
        : days === 2
        ? 'يومين'
        : days >= 3 && days <= 10
        ? `${days} أيام`
        : `${days} يوم`;
    durEn = days === 1 ? '1 Day' : `${days} Days`;
    durTr = `${days} Gün`;
  } else {
    const hrs = Math.round(hours * 10) / 10;
    durAr =
      hrs === 1
        ? 'ساعة'
        : hrs === 2
        ? 'ساعتين'
        : hrs >= 3 && hrs <= 10
        ? `${hrs} ساعات`
        : `${hrs} ساعة`;
    durEn = hrs === 1 ? '1 Hour' : `${hrs} Hours`;
    durTr = `${hrs} Saat`;
  }

  if (isFull) {
    return {
      warrantyLabelAr: `ضمان كامل (${durAr})`,
      warrantyLabelEn: `Full (${durEn})`,
      warrantyLabelTr: `Tam (${durTr})`,
    };
  }
  return {
    warrantyLabelAr: `ضمان ${durAr}`,
    warrantyLabelEn: `${durEn} Warranty`,
    warrantyLabelTr: `${durTr} Garanti`,
  };
}

function extractProductDurationHoursServer(s: string): number {
  if (/\b(?:lifetime|permanent|forever)\b/.test(s)) return 87600;
  const rangeM = s.match(
    /(\d+(?:\.\d+)?)\s*-\s*\d+(?:\.\d+)?\s*(years?|yrs?|months?|mos?|weeks?|wks?|days?|d|hours?|hrs?|h)\b/
  );
  if (rangeM) return digitalUnitToHoursServer(Number(rangeM[1]), rangeM[2]);
  const units = Array.from(
    s.matchAll(/\b(\d+(?:\.\d+)?)\s*(years?|yrs?|y|months?|mos?|mo|weeks?|wks?|w|days?|d|hours?|hrs?|h)\b/g)
  );
  let maxH = 0;
  for (const m of units) {
    const h = digitalUnitToHoursServer(Number(m[1]), m[2]);
    if (h > 0 && h <= 87600 && h > maxH) maxH = h;
  }
  return maxH;
}

function parseDigitalWarrantyServer(name: string): ParsedDigitalWarranty {
  const s = cleanDigitalTextForMatchingServer(name);

  if (
    /(?:does\s+not\s+(?:come\s+with\s+(?:a\s+)?)?(?:warranty|guarantee)|\bno[\s-]*(?:warranty|guarantee|bh)\b|\bwithout\s+(?:a\s+)?(?:warranty|guarantee)\b|\bkbh\b|\bnot\s+covered\b|\bnon[\s-]*warranty\b|بدون\s*ضمان)/.test(
      s
    )
  ) {
    return {
      warrantyHours: -2,
      warrantyBucket: 'none',
      warrantyIsFull: false,
      ...formatDigitalWarrantyLabelsServer(-2, false, false, true, false, false),
    };
  }

  if (
    /(?:\blogin\s*(?:only\s*)?(?:warranty|guarantee|cover|covered|bh)\b|\bwarranty\s*[:-]?\s*login\b|ضمان\s*الدخول)/.test(
      s
    )
  ) {
    return {
      warrantyHours: 0.1,
      warrantyBucket: 'login',
      warrantyIsFull: false,
      ...formatDigitalWarrantyLabelsServer(0.1, false, false, false, true, false),
    };
  }

  if (
    /(?:\b(?:lifetime|permanent|forever)\s*(?:full\s*)?(?:warranty|guarantee|covered|coverage|bh)\b|\b(?:warranty|guarantee|bh)\s*[:-]?\s*(?:lifetime|permanent|forever)\b|ضمان\s*مدى\s*الحياة)/.test(
      s
    )
  ) {
    return {
      warrantyHours: 87600,
      warrantyBucket: 'lifetime',
      warrantyIsFull: true,
      ...formatDigitalWarrantyLabelsServer(87600, true, false, false, false, true),
    };
  }

  // POST-keyword warranty MUST run before PRE-keyword so "3 Years warranty 1 Year" -> 1 Year
  const postMatch = s.match(
    /(?:\b(?:warranty|guarantee|bh|covered)\s*[:-]?\s*(?:for\s+)?(\d+(?:\.\d+)?)\s*(years?|yrs?|y|months?|mos?|mo|weeks?|wks?|w|days?|d|hours?|hrs?|h|mins?|minutes?)\b|\bbh\s*(\d+)\s*(h|d|mo|y)\b)/
  );
  if (postMatch) {
    const num = Number(postMatch[1] || postMatch[3]);
    const unit = postMatch[2] || postMatch[4];
    const h = digitalUnitToHoursServer(num, unit);
    if (h > 0) {
      return {
        warrantyHours: h,
        warrantyBucket: `h_${Math.round(h)}`,
        warrantyIsFull: false,
        ...formatDigitalWarrantyLabelsServer(h, false, false, false, false, false),
      };
    }
  }

  if (
    /(?:\b(?:full|all[\s-]*time|fully)\s*-?\s*(?:duration\s*|time\s*)?(?:warranty|guarantee|covered|coverage)\b|\bis\s+fully\s+covered\b|\bwith\s+full\s+coverage\b|ضمان\s*كامل)/.test(
      s
    )
  ) {
    const stripped = s.replace(
      /\b(?:full|all[\s-]*time|fully)\s*-?\s*(?:duration\s*|time\s*)?(?:warranty|guarantee|covered|coverage)\b/g,
      ' '
    );
    const durH = extractProductDurationHoursServer(stripped);
    if (durH >= 87600) {
      return {
        warrantyHours: 87600,
        warrantyBucket: 'lifetime',
        warrantyIsFull: true,
        ...formatDigitalWarrantyLabelsServer(87600, true, false, false, false, true),
      };
    }
    if (durH > 0) {
      return {
        warrantyHours: durH,
        warrantyBucket: `h_${Math.round(durH)}`,
        warrantyIsFull: true,
        ...formatDigitalWarrantyLabelsServer(durH, true, false, false, false, false),
      };
    }
    return {
      warrantyHours: 720,
      warrantyBucket: 'full',
      warrantyIsFull: true,
      ...formatDigitalWarrantyLabelsServer(0, true, false, false, false, false),
    };
  }

  const preRangeMatch = s.match(
    /(\d+(?:\.\d+)?)\s*-\s*\d+(?:\.\d+)?\s*(years?|yrs?|y|months?|mos?|mo|weeks?|wks?|w|days?|d|hours?|hrs?|h)\s*-?\s*(?:full\s*)?(?:warranty|guarantee|coverage|covered|bh)\b/
  );
  if (preRangeMatch) {
    const h = digitalUnitToHoursServer(Number(preRangeMatch[1]), preRangeMatch[2]);
    if (h > 0) {
      return {
        warrantyHours: h,
        warrantyBucket: `h_${Math.round(h)}`,
        warrantyIsFull: false,
        ...formatDigitalWarrantyLabelsServer(h, false, false, false, false, false),
      };
    }
  }

  const preMatch = s.match(
    /\b(\d+(?:\.\d+)?)\s*-?\s*(years?|yrs?|y|months?|mos?|mo|weeks?|wks?|w|days?|d|hours?|hrs?|h|mins?|minutes?)\s*-?\s*(?:full\s*)?(?:warranty|guarantee|coverage|covered|bh)\b/
  );
  if (preMatch) {
    const h = digitalUnitToHoursServer(Number(preMatch[1]), preMatch[2]);
    if (h > 0) {
      return {
        warrantyHours: h,
        warrantyBucket: `h_${Math.round(h)}`,
        warrantyIsFull: false,
        ...formatDigitalWarrantyLabelsServer(h, false, false, false, false, false),
      };
    }
  }

  return {
    warrantyHours: -1,
    warrantyBucket: 'unspecified',
    warrantyIsFull: false,
    ...formatDigitalWarrantyLabelsServer(-1, false, true, false, false, false),
  };
}

function normalizeDigitalProductName(name: string): string {
  const s = cleanDigitalTextForMatchingServer(name)
    .replace(/\[\s*(?:vip|king|queen|sale|hot|new|promo|best|top|loveh|lovev|no1|astra)\s*(?:pro)?\s*\d*\s*\]/gi, ' ')
    .replace(/\(\s*(?:vip|king|queen|sale|hot|new|promo|best\s*seller|top|loveh|lovev|no1|astra)\s*(?:pro)?\s*\d*\s*\)/gi, ' ')
    .replace(/\bvip\s+pro\b/gi, ' ')
    .replace(/\bvibi\.?pro\b|\bnxapi\b|\bkvapi\b|\bteamsoclo\b|\bzapi\b/gi, ' ')
    .replace(/\bdoes\s+not\s+(?:come\s+with\s+(?:a\s+)?)?(?:warranty|guarantee)\b/gi, ' ')
    .replace(/\b(?:no|without|not)\s+(?:a\s+)?(?:warranty|guarantee|bh|covered)\b/gi, ' ')
    .replace(/\bis\s+fully\s+covered\b/gi, ' ')
    .replace(/\bwith\s+full\s+coverage\b/gi, ' ')
    .replace(/\b(?:lifetime|permanent|forever)\s*(?:full\s*)?(?:warranty|guarantee|covered|coverage|bh)\b/gi, ' ')
    .replace(/\b(?:full|all[\s-]*time|fully)\s*-?\s*(?:duration\s*|time\s*)?(?:warranty|guarantee|covered|coverage)\b/gi, ' ')
    .replace(/\blogin\s*(?:only\s*)?(?:warranty|guarantee|cover|covered|bh)\b/gi, ' ')
    .replace(/\b(?:warranty|guarantee|bh|covered)\s*[:-]?\s*(?:for\s+)?\d+(?:\.\d+)?\s*(?:years?|yrs?|y|months?|mos?|mo|weeks?|wks?|w|days?|d|hours?|hrs?|h|mins?|minutes?)\b/gi, ' ')
    .replace(/\bbh\s*\d+\s*(?:h|d|mo|y)\b/gi, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?\s*(?:years?|yrs?|y|months?|mos?|mo|weeks?|wks?|w|days?|d|hours?|hrs?|h)\s*-?\s*(?:warranty|guarantee|coverage|covered|bh)\b/gi, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*-?\s*(?:years?|yrs?|y|months?|mos?|mo|weeks?|wks?|w|days?|d|hours?|hrs?|h|mins?|minutes?)\s*-?\s*(?:warranty|guarantee|coverage|covered|bh)\b/gi, ' ')
    .replace(/\(\s*\d+\s*d\s*package\s*\)/gi, ' ')
    .replace(/[-_/\\()[\]{}|+,.:;!?"'`~*·•…]+/g, ' ')
    // Never eat duration numbers like "VIP 12 Months" or "VIP 30 Days"
    .replace(/\bvip\s*\d+(?!\s*(?:m|mo|mos|month|months|d|day|days|y|yr|yrs|year|years|h|hr|hrs|hour|hours|k|b|credit|credits|token|tokens|device|devices)\b)\b/gi, ' ')
    .replace(/\bapple\s+pay\b/gi, 'applepay')
    .replace(/\bgg\s+pay\b/gi, 'ggpay')
    .replace(/\bgoogle\s+pay\b/gi, 'ggpay')
    .replace(/(\d+(?:\.\d+)?)\s*billion\b/gi, '$1b')
    .replace(/(\d+(?:\.\d+)?)\s*million\b/gi, '$1m')
    .replace(/\b(?:1\s*months?|1\s*mo|30\s*days?|30\s*d)\b/gi, '30d')
    .replace(/\b(?:12\s*months?|12\s*mo|1\s*years?|1\s*yr|1\s*y|365\s*d(?:ays?)?)\b/gi, '1y')
    .replace(/\b(\d+)\s*(?:months?|mos?|mo)\b/gi, '$1mo')
    .replace(/\b(\d+)\s*(?:days?|d)\b/gi, '$1d')
    .replace(/\b(?:24\s*hours?|24\s*h|1\s*days?|1\s*d)\b/gi, '24h')
    .replace(/\b(\d+)\s*(?:hours?|hrs?|h)\b/gi, '$1h')
    .replace(/\b(\d+)\s*(?:years?|yrs?|y)\b/gi, '$1y')
    .replace(/(\d+)\s*credits?\b/gi, '$1credit')
    .replace(/\bcredits?\b/gi, 'credit')
    .replace(/(\d+)\s*tokens?\b/gi, '$1token')
    .replace(/\btokens?\b/gi, 'token')
    .replace(/(\d+)\s*videos?\b/gi, '$1video')
    .replace(/\bvideos?\b/gi, 'video')
    .replace(/(\d+)\s*devices?\b/gi, '$1device')
    .replace(/\bdevices?\b/gi, 'device')
    .replace(/\s+/g, ' ')
    .trim();

  const tokens = Array.from(
    new Set(
      s
        .split(' ')
        .map((t) => t.trim())
        .filter((t) => t.length > 0 && !CANONICAL_NOISE_WORDS_SERVER.has(t))
    )
  ).sort();

  return tokens.join(' ');
}

function categorizeDigitalProduct(name: string, productType: string): string {
  const s = `${name} ${productType}`.toLowerCase();
  if (/(chatgpt|gpt|openai|codex|claude|anthropic|gemini|veo3|\bveo\b|antigravity|perplexity|midjourney|cursor|copilot|grok|poe|elevenlabs|runway|suno|kling|higgsfield|deepseek|minimax|hailuo|muse|seedance|gamma|sora|lovable|windsurf|manus|\bai\b)/.test(s)) {
    return 'ai';
  }
  if (/(canva|adobe|photoshop|figma|capcut|envato|freepik|illustrator|premiere|corel|lightroom|wink|meitu|autodesk|topaz)/.test(s)) {
    return 'design';
  }
  if (/(netflix|spotify|youtube|disney|shahid|osn|hbo|prime video|amazon prime|apple tv|apple music|crunchyroll|iptv|hulu|tidal|deezer)/.test(s)) {
    return 'streaming';
  }
  if (/(steam|xbox|playstation|psn|roblox|discord|nitro|epic|twitch|pubg|valorant|ea play|minecraft|fortnite)/.test(s)) {
    return 'gaming';
  }
  if (/(vpn|nord|expressvpn|surfshark|proton|mullvad|cyberghost|windscribe|tunnelbear|hma|kaspersky|adguard|purevpn|ipvanish|norton|\bpia\b)/.test(s)) {
    return 'vpn';
  }
  if (/(telegram|instagram|tiktok|facebook|twitter|snapchat|linkedin|whatsapp)/.test(s)) {
    return 'social';
  }
  return 'other';
}

function toDigitalProviderView(p: StoredDigitalBotProvider) {
  return {
    id: p.id,
    name: p.name,
    baseUrl: p.baseUrl,
    maskedApiKey: maskDigitalApiKey(p.apiKey),
    hasApiKey: Boolean(p.apiKey && p.apiKey.trim().length >= 8),
    isEnabled: p.isEnabled !== false,
    priority: Number(p.priority || 1),
    markupPercent: typeof p.markupPercent === 'number' ? p.markupPercent : undefined,
    cachedBalance: typeof p.cachedBalance === 'number' ? p.cachedBalance : null,
    cachedCurrency: String(p.cachedCurrency || 'USD'),
    productsCount: Number(p.productsCount || 0),
    lastSyncAt: typeof p.lastSyncAt === 'number' ? p.lastSyncAt : null,
    lastError: p.lastError || null,
  };
}

async function loadDigitalProviders(): Promise<StoredDigitalBotProvider[]> {
  const list = await getKvValue<StoredDigitalBotProvider[]>('digital_bot_providers', []);
  if (!Array.isArray(list)) return [];
  return list
    .filter((p) => p && typeof p === 'object' && p.id && p.name)
    .map((p, idx) => ({
      id: String(p.id),
      name: String(p.name),
      baseUrl: normalizeDigitalBaseUrl(p.baseUrl),
      apiKey: String(p.apiKey || '').trim(),
      isEnabled: p.isEnabled !== false,
      priority: Number.isFinite(Number(p.priority)) ? Number(p.priority) : idx + 1,
      markupPercent: typeof p.markupPercent === 'number' && Number.isFinite(p.markupPercent) ? p.markupPercent : undefined,
      cachedBalance: typeof p.cachedBalance === 'number' && Number.isFinite(p.cachedBalance) ? p.cachedBalance : null,
      cachedCurrency: String(p.cachedCurrency || 'USD'),
      productsCount: Number(p.productsCount || 0),
      lastSyncAt: typeof p.lastSyncAt === 'number' ? p.lastSyncAt : null,
      lastError: p.lastError ? String(p.lastError) : null,
      createdAt: Number(p.createdAt || Date.now()),
      updatedAt: Number(p.updatedAt || Date.now()),
    }));
}

async function saveDigitalProviders(list: StoredDigitalBotProvider[]) {
  await setKvValue('digital_bot_providers', list);
}

async function loadDigitalStoreConfig(): Promise<StoredDigitalStoreConfig> {
  const stored = await getKvValue<Partial<StoredDigitalStoreConfig> | null>('digital_store_config', null);
  return {
    enabled: stored?.enabled !== false,
    smartCheapestRouting: stored?.smartCheapestRouting !== false,
    defaultMarkupPercent:
      typeof stored?.defaultMarkupPercent === 'number' && Number.isFinite(stored.defaultMarkupPercent)
        ? Math.max(0, Math.min(200, stored.defaultMarkupPercent))
        : DEFAULT_DIGITAL_STORE_CONFIG.defaultMarkupPercent,
    vndToUsdRate:
      typeof stored?.vndToUsdRate === 'number' && stored.vndToUsdRate >= 1000
        ? stored.vndToUsdRate
        : DEFAULT_DIGITAL_STORE_CONFIG.vndToUsdRate,
  };
}

async function loadDigitalOrders(): Promise<any[]> {
  const list = await getKvValue<any[]>('digital_orders_list', []);
  return Array.isArray(list) ? list : [];
}

async function saveDigitalOrders(orders: any[]) {
  await setKvValue('digital_orders_list', orders.slice(0, 600));
}

interface StoredDigitalCustomSectionServer {
  id: string;
  nameAr: string;
  nameEn?: string;
  nameTr?: string;
  descriptionAr?: string;
  iconUrl?: string;
  sortOrder: number;
  isEnabled: boolean;
  createdAt: number;
  updatedAt: number;
}

interface StoredDigitalManualProductServer {
  id: string;
  sectionId: string;
  nameAr: string;
  nameEn?: string;
  nameTr?: string;
  descriptionAr: string;
  descriptionEn?: string;
  descriptionTr?: string;
  iconUrl?: string;
  priceUsd: number;
  stockCount: number;
  soldCount: number;
  requireCustomerInput?: boolean;
  customerInputLabelAr?: string;
  deliveryEtaAr?: string;
  isEnabled: boolean;
  createdAt: number;
  updatedAt: number;
}

async function loadDigitalCustomSectionsServer(): Promise<StoredDigitalCustomSectionServer[]> {
  const list = await getKvValue<StoredDigitalCustomSectionServer[]>('digital_custom_sections', []);
  if (!Array.isArray(list)) return [];
  return list
    .filter((s) => s && typeof s === 'object' && s.id && s.nameAr)
    .map((s, idx) => ({
      id: String(s.id),
      nameAr: String(s.nameAr).trim(),
      nameEn: s.nameEn ? String(s.nameEn).trim() : undefined,
      nameTr: s.nameTr ? String(s.nameTr).trim() : undefined,
      descriptionAr: s.descriptionAr ? String(s.descriptionAr).trim() : undefined,
      iconUrl: s.iconUrl ? String(s.iconUrl).trim() : undefined,
      sortOrder: Number.isFinite(Number(s.sortOrder)) ? Number(s.sortOrder) : idx + 1,
      isEnabled: s.isEnabled !== false,
      createdAt: Number(s.createdAt || Date.now()),
      updatedAt: Number(s.updatedAt || Date.now()),
    }))
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

async function saveDigitalCustomSectionsServer(list: StoredDigitalCustomSectionServer[]) {
  await setKvValue('digital_custom_sections', list);
}

async function loadDigitalManualProductsServer(): Promise<StoredDigitalManualProductServer[]> {
  const list = await getKvValue<StoredDigitalManualProductServer[]>('digital_manual_products', []);
  if (!Array.isArray(list)) return [];
  return list
    .filter((p) => p && typeof p === 'object' && p.id && p.nameAr && p.sectionId)
    .map((p) => ({
      id: String(p.id),
      sectionId: String(p.sectionId),
      nameAr: String(p.nameAr).trim(),
      nameEn: p.nameEn ? String(p.nameEn).trim() : undefined,
      nameTr: p.nameTr ? String(p.nameTr).trim() : undefined,
      descriptionAr: String(p.descriptionAr || '').trim(),
      descriptionEn: p.descriptionEn ? String(p.descriptionEn).trim() : undefined,
      descriptionTr: p.descriptionTr ? String(p.descriptionTr).trim() : undefined,
      iconUrl: p.iconUrl ? String(p.iconUrl).trim() : undefined,
      priceUsd: Number(Math.max(0.01, Number(p.priceUsd || 0)).toFixed(2)),
      stockCount: Math.max(0, Math.floor(Number(p.stockCount || 0))),
      soldCount: Math.max(0, Math.floor(Number(p.soldCount || 0))),
      requireCustomerInput: Boolean(p.requireCustomerInput),
      customerInputLabelAr: p.customerInputLabelAr ? String(p.customerInputLabelAr).trim() : undefined,
      deliveryEtaAr: p.deliveryEtaAr ? String(p.deliveryEtaAr).trim() : undefined,
      isEnabled: p.isEnabled !== false,
      createdAt: Number(p.createdAt || Date.now()),
      updatedAt: Number(p.updatedAt || Date.now()),
    }));
}

async function saveDigitalManualProductsServer(list: StoredDigitalManualProductServer[]) {
  await setKvValue('digital_manual_products', list);
}

function buildManualCatalogItemsServer(
  sections: StoredDigitalCustomSectionServer[],
  manualProducts: StoredDigitalManualProductServer[],
  resellerDiscountPct: number,
  usdToSypRate: number
) {
  const sectionMap = new Map(sections.filter((s) => s.isEnabled !== false).map((s) => [s.id, s]));
  const factor = resellerDiscountPct > 0 ? 1 - Math.min(40, resellerDiscountPct) / 100 : 1;
  const out: any[] = [];
  for (const prod of manualProducts) {
    if (prod.isEnabled === false) continue;
    const sec = sectionMap.get(prod.sectionId);
    if (!sec) continue;
    const finalPriceUsd = Number(Math.max(0.01, prod.priceUsd * factor).toFixed(2));
    const finalPriceSyp = Math.ceil((finalPriceUsd * usdToSypRate) / 500) * 500;
    const wMeta = parseDigitalWarrantyServer(`${prod.nameAr} ${prod.nameEn || ''} ${prod.descriptionAr}`);
    out.push({
      key: `manual::${prod.id}`,
      productId: prod.id,
      name: prod.nameAr,
      description: prod.descriptionAr,
      nameAr: prod.nameAr,
      nameEn: prod.nameEn,
      nameTr: prod.nameTr,
      descriptionAr: prod.descriptionAr,
      descriptionEn: prod.descriptionEn,
      descriptionTr: prod.descriptionTr,
      category: sec.id,
      customSectionId: sec.id,
      customSectionName: sec.nameAr,
      productType: 'manual',
      deliveryMode: 'manual',
      iconUrl: prod.iconUrl || sec.iconUrl || undefined,
      manualDeliveryEta: prod.deliveryEtaAr || 'تسليم يدوي عبر الإدارة',
      customerInputLabel: prod.customerInputLabelAr || undefined,
      baseCostUsd: prod.priceUsd,
      finalPriceUsd,
      finalPriceSyp,
      available: prod.stockCount,
      sold: prod.soldCount,
      purchaseRequirements: prod.requireCustomerInput ? { customerEmail: true } : undefined,
      providerId: 'manual_store',
      offersCount: 1,
      collapsedCount: 0,
      ...wMeta,
    });
  }
  return out;
}

async function canbosoRequest(
  provider: StoredDigitalBotProvider,
  endpointPath: string,
  options: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number } = {}
): Promise<{ ok: boolean; status: number; data: any; error?: string }> {
  const baseUrl = normalizeDigitalBaseUrl(provider.baseUrl);
  const apiKey = String(provider.apiKey || '').trim();
  if (!apiKey) {
    return { ok: false, status: 400, data: null, error: 'MISSING_API_KEY' };
  }
  const targetUrl = new URL(`${baseUrl}${endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`}`);
  targetUrl.searchParams.set('key', apiKey);

  try {
    const resp = await fetch(targetUrl.toString(), {
      method: options.method || 'GET',
      headers: {
        Accept: 'application/json',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {}),
      },
      body: options.body,
      signal: AbortSignal.timeout(options.timeoutMs || 9500),
    });
    const text = await resp.text();
    let parsed: any = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = { raw: text };
    }
    const apiOk = resp.ok && parsed?.success !== false;
    return {
      ok: apiOk,
      status: resp.status,
      data: parsed,
      error: !apiOk ? String(parsed?.message || parsed?.error || `HTTP_${resp.status}`) : undefined,
    };
  } catch (err: any) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: err?.message || 'NETWORK_ERROR',
    };
  }
}

async function fetchCanbosoBalanceServer(provider: StoredDigitalBotProvider) {
  const res = await canbosoRequest(provider, '/api/v2/telegram-buyer/balance', { timeoutMs: 7000 });
  if (!res.ok) {
    return { ok: false, balance: null as number | null, currency: provider.cachedCurrency || 'USD', error: res.error || 'BALANCE_ERROR' };
  }
  const bal = Number(res.data?.balance ?? NaN);
  const currency = String(res.data?.currency || 'USD').toUpperCase();
  return {
    ok: true,
    balance: Number.isFinite(bal) ? Number(bal.toFixed(currency === 'VND' ? 0 : 2)) : null,
    currency,
    error: null as string | null,
  };
}

async function fetchCanbosoProductsServer(provider: StoredDigitalBotProvider, forceRefresh = false) {
  const cached = cachedCanbosoProductsByProvider.get(provider.id);
  if (!forceRefresh && cached && Date.now() - cached.timestamp < 60_000) {
    return {
      ok: true,
      walletCurrency: cached.walletCurrency,
      products: cached.products,
      fromCache: true,
      error: null as string | null,
    };
  }
  const res = await canbosoRequest(provider, '/api/v2/telegram-buyer/products', { timeoutMs: 9500 });
  if (!res.ok || !Array.isArray(res.data?.products)) {
    if (cached && Array.isArray(cached.products)) {
      return {
        ok: true,
        walletCurrency: cached.walletCurrency,
        products: cached.products,
        fromCache: true,
        error: res.error || 'RATE_LIMITED_CACHED',
      };
    }
    return {
      ok: false,
      walletCurrency: provider.cachedCurrency || 'USD',
      products: [] as any[],
      fromCache: false,
      error: res.error || 'PRODUCTS_FETCH_FAILED',
    };
  }
  const walletCurrency = String(res.data?.walletCurrency || provider.cachedCurrency || 'USD').toUpperCase();
  const products = res.data.products;
  cachedCanbosoProductsByProvider.set(provider.id, {
    timestamp: Date.now(),
    walletCurrency,
    products,
  });
  return {
    ok: true,
    walletCurrency,
    products,
    fromCache: false,
    error: null as string | null,
  };
}

function computeDigitalPriceDetailsServer(
  rawAmount: number,
  rawCurrency: string,
  vndToUsdRate: number,
  markupPercent: number,
  resellerDiscountPct: number,
  usdToSypRate: number
) {
  const curr = String(rawCurrency || 'USD').toUpperCase();
  const rawUsd =
    curr === 'VND'
      ? rawAmount / Math.max(1000, vndToUsdRate || 25500)
      : rawAmount;
  const baseCostUsd = Number(Math.max(0.01, rawUsd).toFixed(4));
  const rawMarkedUsd = baseCostUsd * (1 + Math.max(0, markupPercent) / 100);
  const afterResellerUsd =
    resellerDiscountPct > 0
      ? Math.max(baseCostUsd * 1.03, rawMarkedUsd * (1 - resellerDiscountPct / 100))
      : rawMarkedUsd;
  const finalPriceUsd = Number(Math.max(0.01, afterResellerUsd).toFixed(2));
  const finalPriceSyp = Math.ceil((finalPriceUsd * usdToSypRate) / 500) * 500;
  return {
    baseCostUsd: Number(baseCostUsd.toFixed(baseCostUsd < 1 ? 3 : 2)),
    finalPriceUsd,
    finalPriceSyp,
    rawAmount,
    rawCurrency: curr,
  };
}

function normalizeDigitalProductOfferServer(
  provider: StoredDigitalBotProvider,
  rawItem: any,
  storeCfg: StoredDigitalStoreConfig,
  resellerDiscountPct: number,
  usdToSypRate: number
) {
  const productId = String(rawItem?.productId || rawItem?.id || '').trim();
  const name = String(rawItem?.name || productId).trim();
  const productTypeRaw = String(rawItem?.productType || 'account');
  const productType: 'account' | 'slot' | 'upgrade_account' =
    productTypeRaw === 'slot' || productTypeRaw === 'upgrade_account' ? productTypeRaw : 'account';
  const rawAmount = Number(rawItem?.price?.amount ?? rawItem?.price ?? 0);
  const rawCurrency = String(rawItem?.price?.currency || provider.cachedCurrency || 'USD').toUpperCase();
  const markupPct =
    typeof provider.markupPercent === 'number' && Number.isFinite(provider.markupPercent)
      ? provider.markupPercent
      : storeCfg.defaultMarkupPercent;
  const pricing = computeDigitalPriceDetailsServer(
    rawAmount,
    rawCurrency,
    storeCfg.vndToUsdRate,
    markupPct,
    resellerDiscountPct,
    usdToSypRate
  );
  const available = Math.max(0, Number(rawItem?.availability?.available ?? 0));
  const sold = Math.max(0, Number(rawItem?.availability?.sold ?? 0));
  const reqRaw =
    rawItem?.purchaseRequirements && typeof rawItem.purchaseRequirements === 'object'
      ? rawItem.purchaseRequirements
      : undefined;
  const purchaseRequirements = reqRaw
    ? {
        customerEmail: Boolean(reqRaw.customerEmail),
        customerAccounts: Boolean(reqRaw.customerAccounts),
        slotMonths: Boolean(reqRaw.slotMonths),
        quantityFixed: typeof reqRaw.quantityFixed === 'number' ? reqRaw.quantityFixed : undefined,
        allowedMonths: Array.isArray(reqRaw.allowedMonths)
          ? reqRaw.allowedMonths.map(Number).filter((n: number) => Number.isFinite(n) && n > 0)
          : undefined,
      }
    : undefined;
  const promotions = Array.isArray(rawItem?.promotions)
    ? rawItem.promotions.map((pr: any) => ({
        minQuantity: Number(pr?.minQuantity || 1),
        bonusQuantity: Number(pr?.bonusQuantity || 0),
        description: pr?.description ? String(pr.description) : undefined,
      }))
    : undefined;

  return {
    productId,
    name,
    description: String(rawItem?.description || '').trim(),
    productType,
    category: categorizeDigitalProduct(name, productType),
    baseCostUsd: pricing.baseCostUsd,
    finalPriceUsd: pricing.finalPriceUsd,
    finalPriceSyp: pricing.finalPriceSyp,
    rawPriceAmount: pricing.rawAmount,
    rawPriceCurrency: pricing.rawCurrency,
    available,
    sold,
    promotions: promotions && promotions.length > 0 ? promotions : undefined,
    purchaseRequirements,
    providerId: provider.id,
    providerName: provider.name,
    providerPriority: provider.priority,
  };
}

async function buildMergedDigitalCatalogServer(
  providers: StoredDigitalBotProvider[],
  storeCfg: StoredDigitalStoreConfig,
  usdToSypRate: number,
  options: {
    isStaff?: boolean;
    resellerDiscountPct?: number;
    forceRefresh?: boolean;
    providerIdFilter?: string;
    includeOutOfStock?: boolean;
  } = {}
) {
  const isStaff = Boolean(options.isStaff);
  const resellerPct = Number(options.resellerDiscountPct || 0);
  const forceRefresh = Boolean(options.forceRefresh);
  const filterPid = String(options.providerIdFilter || '').trim();
  const includeOutOfStock = Boolean(options.includeOutOfStock || isStaff);

  const targetProviders = providers.filter((p) => {
    if (!p.apiKey) return false;
    if (filterPid && filterPid !== 'all') return p.id === filterPid;
    return p.isEnabled !== false;
  });

  const fetchedResults = await Promise.all(
    targetProviders.map(async (p) => {
      const prodRes = await fetchCanbosoProductsServer(p, forceRefresh);
      return { provider: p, prodRes };
    })
  );

  const rawOffers: ReturnType<typeof normalizeDigitalProductOfferServer>[] = [];
  for (const { provider, prodRes } of fetchedResults) {
    if (!prodRes.ok || !Array.isArray(prodRes.products)) continue;
    for (const item of prodRes.products) {
      const offer = normalizeDigitalProductOfferServer(
        provider,
        item,
        storeCfg,
        resellerPct,
        usdToSypRate
      );
      if (offer.productId && offer.name && offer.finalPriceUsd > 0) {
        rawOffers.push(offer);
      }
    }
  }

  const useGrouping = storeCfg.smartCheapestRouting && (!filterPid || filterPid === 'all');

  if (!useGrouping) {
    const filteredRaw = includeOutOfStock ? rawOffers : rawOffers.filter((o) => o.available > 0);
    const enriched = filteredRaw.map((o) => ({
      offer: o,
      wMeta: parseDigitalWarrantyServer(o.name),
    }));
    enriched.sort((a, b) => {
      if ((a.offer.available > 0) !== (b.offer.available > 0)) return a.offer.available > 0 ? -1 : 1;
      if (b.wMeta.warrantyHours !== a.wMeta.warrantyHours) return b.wMeta.warrantyHours - a.wMeta.warrantyHours;
      if (b.offer.sold !== a.offer.sold) return b.offer.sold - a.offer.sold;
      return a.offer.finalPriceUsd - b.offer.finalPriceUsd;
    });
    return enriched.map(({ offer: o, wMeta }) => ({
      key: `${o.providerId}::${o.productId}`,
      productId: o.productId,
      name: o.name,
      description: o.description,
      productType: o.productType,
      category: o.category,
      baseCostUsd: o.baseCostUsd,
      finalPriceUsd: o.finalPriceUsd,
      finalPriceSyp: o.finalPriceSyp,
      rawPriceAmount: isStaff ? o.rawPriceAmount : undefined,
      rawPriceCurrency: isStaff ? o.rawPriceCurrency : undefined,
      available: o.available,
      sold: o.sold,
      promotions: o.promotions,
      purchaseRequirements: o.purchaseRequirements,
      providerId: o.providerId,
      offersCount: 1,
      collapsedCount: 0,
      ...wMeta,
      ...(isStaff ? { cheapestProviderName: o.providerName } : {}),
    }));
  }

  // Group strictly by (productType, canonical core product name, warranty duration bucket)
  // so every core product keeps ONE cheapest in-stock offer per warranty duration.
  const groups = new Map<
    string,
    Array<{
      offer: ReturnType<typeof normalizeDigitalProductOfferServer>;
      wMeta: ParsedDigitalWarranty;
    }>
  >();
  for (const o of rawOffers) {
    if (!includeOutOfStock && o.available <= 0) continue;
    const wMeta = parseDigitalWarrantyServer(o.name);
    const coreKey = normalizeDigitalProductName(o.name);
    const gKey = `${o.productType}::${coreKey}::${wMeta.warrantyBucket}`;
    const arr = groups.get(gKey) || [];
    arr.push({ offer: o, wMeta });
    groups.set(gKey, arr);
  }

  const merged: any[] = [];
  for (const [gKey, entries] of groups.entries()) {
    const sortedEntries = [...entries].sort((a, b) => {
      const aAvail = a.offer.available > 0 ? 1 : 0;
      const bAvail = b.offer.available > 0 ? 1 : 0;
      if (aAvail !== bAvail) return bAvail - aAvail;
      if (a.offer.baseCostUsd !== b.offer.baseCostUsd) return a.offer.baseCostUsd - b.offer.baseCostUsd;
      if (a.offer.finalPriceUsd !== b.offer.finalPriceUsd) return a.offer.finalPriceUsd - b.offer.finalPriceUsd;
      if (b.offer.sold !== a.offer.sold) return b.offer.sold - a.offer.sold;
      return a.offer.providerPriority - b.offer.providerPriority;
    });
    const winner = sortedEntries[0];
    if (!winner) continue;
    const best = winner.offer;
    const wMeta = winner.wMeta;
    merged.push({
      key: gKey,
      productId: best.productId,
      name: best.name,
      description: best.description,
      productType: best.productType,
      category: best.category,
      baseCostUsd: best.baseCostUsd,
      finalPriceUsd: best.finalPriceUsd,
      finalPriceSyp: best.finalPriceSyp,
      rawPriceAmount: isStaff ? best.rawPriceAmount : undefined,
      rawPriceCurrency: isStaff ? best.rawPriceCurrency : undefined,
      available: best.available,
      sold: sortedEntries.reduce((maxS, item) => Math.max(maxS, item.offer.sold), 0),
      promotions: best.promotions,
      purchaseRequirements: best.purchaseRequirements,
      providerId: best.providerId,
      offersCount: sortedEntries.length,
      collapsedCount: Math.max(0, sortedEntries.length - 1),
      ...wMeta,
      ...(isStaff
        ? {
            cheapestProviderName: best.providerName,
            allOffers: sortedEntries.map((item) => ({
              providerId: item.offer.providerId,
              providerName: item.offer.providerName,
              productId: item.offer.productId,
              baseCostUsd: item.offer.baseCostUsd,
              finalPriceUsd: item.offer.finalPriceUsd,
              available: item.offer.available,
              rawPriceAmount: item.offer.rawPriceAmount,
              rawPriceCurrency: item.offer.rawPriceCurrency,
            })),
          }
        : {}),
    });
  }

  return merged.sort((a, b) => {
    if ((a.available > 0) !== (b.available > 0)) return a.available > 0 ? -1 : 1;
    const wa = typeof a.warrantyHours === 'number' ? a.warrantyHours : -1;
    const wb = typeof b.warrantyHours === 'number' ? b.warrantyHours : -1;
    if (wb !== wa) return wb - wa;
    if (b.sold !== a.sold) return b.sold - a.sold;
    return a.finalPriceUsd - b.finalPriceUsd;
  });
}

function normalizeDeliveredAccountsServer(rawAccounts: any): Array<{
  user?: string;
  password?: string;
  verifyEmail?: string;
  expiryText?: string;
  otherInfo?: string;
}> {
  if (!Array.isArray(rawAccounts)) return [];
  return rawAccounts
    .filter((acc) => acc && typeof acc === 'object')
    .map((acc) => ({
      user: acc.user ? String(acc.user) : acc.email ? String(acc.email) : acc.username ? String(acc.username) : undefined,
      password: acc.password ? String(acc.password) : acc.pass ? String(acc.pass) : undefined,
      verifyEmail: acc.verifyEmail ? String(acc.verifyEmail) : undefined,
      expiryText: acc.expiryText ? String(acc.expiryText) : undefined,
      otherInfo: acc.otherInfo ? String(acc.otherInfo) : acc.note ? String(acc.note) : undefined,
    }));
}

async function syncSingleDigitalProviderServer(
  provider: StoredDigitalBotProvider,
  forceRefresh = true
): Promise<StoredDigitalBotProvider> {
  const [balRes, prodRes] = await Promise.all([
    fetchCanbosoBalanceServer(provider),
    fetchCanbosoProductsServer(provider, forceRefresh),
  ]);
  const lastError = !balRes.ok
    ? balRes.error
    : !prodRes.ok
    ? prodRes.error
    : prodRes.error === 'RATE_LIMITED_CACHED'
    ? null
    : null;
  return {
    ...provider,
    cachedBalance: balRes.ok ? balRes.balance : provider.cachedBalance,
    cachedCurrency: balRes.ok ? balRes.currency : prodRes.walletCurrency || provider.cachedCurrency,
    productsCount: prodRes.ok ? prodRes.products.length : provider.productsCount,
    lastSyncAt: Date.now(),
    lastError,
    updatedAt: Date.now(),
  };
}

async function syncPendingDigitalOrdersServer(
  options: { targetUserId?: string } = {}
): Promise<{ delivered: number; refunded: number; pending: number }> {
  const [ordersRaw, providers] = await Promise.all([loadDigitalOrders(), loadDigitalProviders()]);
  if (!ordersRaw.length) return { delivered: 0, refunded: 0, pending: 0 };

  const providerById = new Map<string, StoredDigitalBotProvider>(providers.map((p) => [p.id, p]));
  let dirty = false;
  let delivered = 0;
  let refunded = 0;
  let pending = 0;

  for (let i = 0; i < ordersRaw.length; i += 1) {
    const order = ordersRaw[i];
    if (!order || order.status !== 'PENDING_DELIVERY') continue;
    if (order.deliveryMode === 'manual' || order.providerId === 'manual_store') {
      continue;
    }
    if (options.targetUserId && String(order.userId) !== String(options.targetUserId)) continue;

    const provider = providerById.get(String(order.providerId));
    if (!provider || !provider.apiKey || !order.upstreamOrderCode) {
      pending += 1;
      continue;
    }

    const ordRes = await canbosoRequest(
      provider,
      `/api/v2/telegram-buyer/orders?orderCode=${encodeURIComponent(String(order.upstreamOrderCode))}`,
      { timeoutMs: 8500 }
    );
    if (!ordRes.ok) {
      pending += 1;
      continue;
    }
    const ordersArr = Array.isArray(ordRes.data?.orders) ? ordRes.data.orders : [];
    const upOrd =
      ordersArr.find((o: any) => String(o?.orderCode) === String(order.upstreamOrderCode)) || ordersArr[0];
    if (!upOrd) {
      pending += 1;
      continue;
    }

    const upStatus = String(upOrd.status || '').toLowerCase();
    const upFulfill = String(upOrd.fulfillmentStatus || '').toLowerCase();
    const accounts = normalizeDeliveredAccountsServer(upOrd.delivery?.accounts);

    if (
      accounts.length > 0 ||
      upStatus === 'completed' ||
      upStatus === 'delivered' ||
      upStatus === 'done' ||
      upFulfill === 'completed' ||
      upFulfill === 'delivered'
    ) {
      ordersRaw[i] = {
        ...order,
        status: 'DELIVERED',
        upstreamStatus: upStatus || 'completed',
        fulfillmentStatus: upFulfill || 'completed',
        accounts,
        deliveredAt: Date.now(),
        updatedAt: Date.now(),
      };
      dirty = true;
      delivered += 1;

      void pushAccountNotificationToDb(
        String(order.userId),
        'order',
        `تم تسليم طلب الحساب (${order.productName}) ✓`,
        accounts.length > 0
          ? `تم تسليم بيانات الحساب تلقائياً (${accounts.length}). افتح متجر الحسابات أو سجل الطلبات للنسخ الفوري.`
          : `اكتمل تنفيذ طلبك (${order.productName}) تلقائياً بنجاح.`,
        { tag: `digital-delivered-${order.id}` }
      );
      void supabaseInsertActivityLog(
        'DIGITAL_BUY',
        `تسليم تلقائي لحساب/اشتراك (${order.productName})`,
        `الطلب ${order.id} · كود المصدر: ${order.upstreamOrderCode}`,
        Number(order.priceUsd || 0),
        Math.max(0, Number((Number(order.priceUsd || 0) - Number(order.baseCostUsd || 0)).toFixed(2)))
      );
    } else if (
      upStatus === 'cancelled' ||
      upStatus === 'canceled' ||
      upStatus === 'failed' ||
      upStatus === 'refunded' ||
      upStatus === 'expired' ||
      upFulfill === 'cancelled' ||
      upFulfill === 'failed'
    ) {
      ordersRaw[i] = {
        ...order,
        status: upStatus === 'failed' || upFulfill === 'failed' ? 'FAILED' : 'CANCELLED',
        upstreamStatus: upStatus || 'cancelled',
        fulfillmentStatus: upFulfill || 'cancelled',
        refundedAt: Date.now(),
        updatedAt: Date.now(),
      };
      dirty = true;
      refunded += 1;

      const refundUsd = Number(order.priceUsd || 0);
      if (order.userId && refundUsd > 0) {
        const [walletRows, userRows] = await Promise.all([
          supabaseSelect<any>('user_wallets', `?user_id=eq.${encodeURIComponent(order.userId)}&limit=1`),
          supabaseSelect<any>('auth_users', `?id=eq.${encodeURIComponent(order.userId)}&limit=1`),
        ]);
        const curBal = Number(walletRows[0]?.balance_usd ?? userRows[0]?.balance_usd ?? 0);
        const nextBal = Number((curBal + refundUsd).toFixed(2));
        await Promise.all([
          supabaseSyncWallet(
            order.userId,
            userRows[0]?.name_ar || walletRows[0]?.user_name_ar || 'عميل المنصة',
            userRows[0]?.email || walletRows[0]?.email_or_phone || order.userId,
            nextBal,
            userRows[0]?.role || walletRows[0]?.role || 'USER'
          ),
          supabasePatch('auth_users', `id=eq.${encodeURIComponent(order.userId)}`, { balance_usd: nextBal }),
        ]);
        void pushAccountNotificationToDb(
          String(order.userId),
          'wallet',
          `تم إلغاء طلب الحساب (${order.productName}) واسترداد الرصيد`,
          `تعذر إكمال الطلب حالياً، وتمت إعادة مبلغ $${refundUsd.toFixed(2)} إلى محفظتك فوراً.`,
          { tag: `digital-refund-${order.id}` }
        );
        void supabaseInsertActivityLog(
          'DIGITAL_CANCEL',
          `إلغاء واسترداد طلب حساب (${order.productName})`,
          `الطلب ${order.id} · كود المصدر: ${order.upstreamOrderCode} — استرداد $${refundUsd.toFixed(2)}`,
          refundUsd,
          0
        );
      }
    } else {
      pending += 1;
    }
  }

  if (dirty) {
    await saveDigitalOrders(ordersRaw);
  }
  return { delivered, refunded, pending };
}

async function loadKycMap(): Promise<Record<string, ServerKycRecord>> {
  const mapObj = await getKvValue<Record<string, ServerKycRecord>>('kyc_verifications_map', {});
  if (mapObj && typeof mapObj === 'object') {
    for (const [uid, rec] of Object.entries(mapObj)) {
      if (rec && rec.userId) kycRecordsCache.set(uid, rec);
    }
    return mapObj;
  }
  const obj: Record<string, ServerKycRecord> = {};
  for (const [k, v] of kycRecordsCache.entries()) obj[k] = v;
  return obj;
}

async function saveKycRecord(rec: ServerKycRecord): Promise<void> {
  kycRecordsCache.set(rec.userId, rec);
  const current = await loadKycMap();
  current[rec.userId] = rec;
  await setKvValue('kyc_verifications_map', current);
}

function getCachedKycStatus(userId: string): {
  kycStatus: 'NOT_SUBMITTED' | 'PENDING' | 'APPROVED' | 'REJECTED';
  kycRejectionReason: string | null;
} {
  const rec = kycRecordsCache.get(userId);
  if (!rec) return { kycStatus: 'NOT_SUBMITTED', kycRejectionReason: null };
  return {
    kycStatus: rec.status,
    kycRejectionReason: rec.rejectionReason || null,
  };
}

interface BroadcastNotificationItem {
  id: string;
  titleAr: string;
  bodyAr: string;
  imageUrl?: string;
  category: 'announcement' | 'system' | 'wallet' | 'order';
  audience: 'ALL' | 'USERS' | 'RESELLERS' | 'STAFF';
  recipientsCount: number;
  sentByName: string;
  createdAt: number;
}

interface UserBroadcastReadState {
  readIds: string[];
  clearedBefore: number;
}

interface PaymentGatewayMetaEntry {
  showInstantBadge?: boolean;
  showVerificationBadge?: boolean;
  isAutomated?: boolean;
  allowReceiptUpload?: boolean;
  requireReceiptUpload?: boolean;
  iconUrl?: string;
  qrImageUrl?: string;
  customFields?: Array<{
    id: string;
    labelAr: string;
    placeholder?: string;
    type: 'text' | 'number' | 'tel';
    required: boolean;
  }>;
}

function sanitizeGatewayMediaUrl(raw: unknown, maxLen = 2_200_000): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const val = raw.trim();
  if (!val || val.length > maxLen) return undefined;
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(val)) {
    return val;
  }
  try {
    const u = new URL(val);
    if (u.protocol === 'https:' || u.protocol === 'http:') return val;
  } catch {
    // invalid url
  }
  return undefined;
}

function matchesBroadcastAudience(audience: BroadcastNotificationItem['audience'], role?: string): boolean {
  const r = String(role || 'USER').toUpperCase();
  if (audience === 'ALL') return true;
  if (audience === 'STAFF') return r === 'ADMIN' || r === 'MODERATOR';
  if (audience === 'RESELLERS') return r === 'RESELLER';
  return r === 'USER';
}

async function loadGlobalBroadcasts(): Promise<BroadcastNotificationItem[]> {
  const rows = await getKvValue<BroadcastNotificationItem[]>('global_broadcast_notifications', []);
  return Array.isArray(rows) ? rows.slice(0, 40) : [];
}

async function saveGlobalBroadcasts(list: BroadcastNotificationItem[]): Promise<void> {
  await setKvValue('global_broadcast_notifications', list.slice(0, 40));
}

async function loadUserBroadcastState(userId: string): Promise<UserBroadcastReadState> {
  const st = await getKvValue<UserBroadcastReadState>(`user_broadcast_state::${userId}`, {
    readIds: [],
    clearedBefore: 0,
  });
  return {
    readIds: Array.isArray(st?.readIds) ? st.readIds.slice(-120) : [],
    clearedBefore: Number(st?.clearedBefore || 0),
  };
}

async function saveUserBroadcastState(userId: string, state: UserBroadcastReadState): Promise<void> {
  await setKvValue(`user_broadcast_state::${userId}`, {
    readIds: Array.from(new Set(state.readIds)).slice(-120),
    clearedBefore: Number(state.clearedBefore || 0),
  });
}

async function loadUserNotifications(userId: string, userRole?: string): Promise<ServerNotificationItem[]> {
  if (!userId) return [];
  const [personalRows, broadcasts, bState] = await Promise.all([
    getKvValue<ServerNotificationItem[]>(`user_notifications::${userId}`, []),
    loadGlobalBroadcasts(),
    loadUserBroadcastState(userId),
  ]);
  const personal = Array.isArray(personalRows) ? personalRows.slice(0, 60) : [];
  const readSet = new Set(bState.readIds);
  const broadcastItems: ServerNotificationItem[] = broadcasts
    .filter((b) => b.createdAt > bState.clearedBefore && matchesBroadcastAudience(b.audience, userRole))
    .map((b) => ({
      id: b.id,
      category: b.category,
      titleAr: b.titleAr,
      bodyAr: b.bodyAr,
      imageUrl: b.imageUrl || undefined,
      createdAt: b.createdAt,
      isRead: readSet.has(b.id),
    }));

  const merged = [...personal, ...broadcastItems]
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
    .slice(0, 80);
  userNotificationsCache.set(userId, merged);
  return merged;
}

async function saveUserNotifications(userId: string, list: ServerNotificationItem[]): Promise<void> {
  if (!userId) return;
  const personalOnly = list.filter((n) => !String(n.id || '').startsWith('bcast-')).slice(0, 60);
  userNotificationsCache.set(userId, personalOnly);
  await setKvValue(`user_notifications::${userId}`, personalOnly);
}

async function pushAccountNotificationToDb(
  userId: string,
  category: ServerNotificationItem['category'],
  titleAr: string,
  bodyAr: string,
  pushOpts?: { skipWebPush?: boolean; otpCode?: string; tag?: string; url?: string }
): Promise<ServerNotificationItem | null> {
  if (!userId || userId === 'guest') return null;
  const existing = await getKvValue<ServerNotificationItem[]>(`user_notifications::${userId}`, []);
  const item: ServerNotificationItem = {
    id: `ntf-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    category,
    titleAr: String(titleAr).slice(0, 160),
    bodyAr: String(bodyAr).slice(0, 500),
    createdAt: Date.now(),
    isRead: false,
  };
  await saveUserNotifications(userId, [item, ...(Array.isArray(existing) ? existing : [])]);
  if (!pushOpts?.skipWebPush) {
    void sendWebPushToUser(userId, {
      title: item.titleAr,
      body: item.bodyAr,
      tag: pushOpts?.tag || `alisim-srv-${item.id}`,
      otpCode: pushOpts?.otpCode,
      url: pushOpts?.url || './',
    }).catch(() => {});
  }
  return item;
}

async function supabaseSyncSmsOrder(order: any) {
  await supabaseUpsert(
    'sms_activations_history',
    [
      {
        id: String(order.id),
        activation_id: String(order.activationId || order.id),
        service_code: String(order.serviceCode || 'ot'),
        service_name_ar: String(order.serviceNameAr || ''),
        country_id: String(order.countryId || '0'),
        country_name_ar: String(order.countryNameAr || ''),
        iso2: String(order.iso2 || 'un'),
        phone_number: String(order.phoneNumber || ''),
        base_cost_usd: Number(order.activationCostOrigin || 0),
        price_usd: Number(order.priceUsd || 0),
        price_syp: Number(order.priceSyp || 0),
        status: String(order.status || 'WAITING_SMS'),
        sms_code: order.smsCode || null,
        full_sms_text: order.fullSmsText || null,
        created_at: new Date(order.createdAt || Date.now()).toISOString(),
        expires_at: new Date(order.expiresAt || Date.now() + 20 * 60_000).toISOString(),
      },
    ],
    'id'
  );
}

async function supabaseSyncESimOrder(order: any) {
  await supabaseUpsert(
    'esim_orders',
    [
      {
        id: String(order.id),
        iccid: String(order.iccid || ''),
        plan_id: String(order.planId || ''),
        country_name_ar: String(order.countryNameAr || ''),
        iso2: String(order.iso2 || 'un'),
        data_label_ar: String(order.dataLabelAr || ''),
        validity_days: Number(order.validityDays || 7),
        network_type: String(order.networkType || '5G'),
        smdp_address: String(order.smdpAddress || ''),
        activation_code: String(order.activationCode || ''),
        lpa_string: String(order.lpaString || ''),
        status: String(order.status || 'READY_TO_INSTALL'),
        base_cost_usd: Number(order.baseCostUsd || 0),
        price_usd: Number(order.priceUsd || 0),
        price_syp: Number(order.priceSyp || 0),
        purchased_at: new Date(order.purchasedAt || Date.now()).toISOString(),
      },
    ],
    'id'
  );
}

async function supabaseInsertActivityLog(
  eventType: string,
  titleAr: string,
  detailsAr: string,
  amountUsd = 0,
  netProfitUsd = 0
) {
  await supabaseUpsert(
    'activity_logs',
    [
      {
        id: `act-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
        event_type: eventType,
        title_ar: titleAr,
        details_ar: detailsAr,
        amount_usd: Number(amountUsd || 0),
        net_profit_usd: Number(netProfitUsd || 0),
        created_at: new Date().toISOString(),
      },
    ],
    'id'
  );
}

async function loadLiveSnapshotFromSupabase(authUser: AuthRecord | null) {
  const isStaffUser = Boolean(authUser && (authUser.role === 'ADMIN' || authUser.role === 'MODERATOR'));
  const [
    settingsRows,
    gatewayRows,
    pricingRows,
    customEsimRows,
    walletRows,
    smsRows,
    esimRows,
    topupRows,
    activityRows,
    lpaRows,
    favRows,
    gatewayMetaMap,
    smsOrderOwnersMap,
    esimOrderOwnersMap,
    smsOrderMetaMap,
    esimOrderMetaMap,
    grizzlyEsimSession,
    digitalProvidersRaw,
    digitalStoreConfig,
    digitalOrdersRaw,
    digitalCustomSectionsRaw,
  ] = await Promise.all([
    supabaseSelect<any>('app_settings', '?id=eq.global_config&limit=1'),
    supabaseSelect<any>('payment_gateways', '?select=*&order=id.asc'),
    supabaseSelect<any>('pricing_overrides', '?select=*&order=updated_at.desc'),
    supabaseSelect<any>('esim_custom_catalog', '?select=*&order=updated_at.desc'),
    authUser ? supabaseSelect<any>('user_wallets', '?select=*&order=updated_at.desc') : Promise.resolve([]),
    authUser ? supabaseSelect<any>('sms_activations_history', '?select=*&order=created_at.desc&limit=100') : Promise.resolve([]),
    authUser ? supabaseSelect<any>('esim_orders', '?select=*&order=purchased_at.desc&limit=100') : Promise.resolve([]),
    authUser ? supabaseSelect<any>('topup_requests', '?select=*&order=created_at.desc&limit=200') : Promise.resolve([]),
    isStaffUser ? supabaseSelect<any>('activity_logs', '?select=*&order=created_at.desc&limit=150') : Promise.resolve([]),
    isStaffUser ? supabaseSelect<any>('esim_lpa_inventory', '?select=*&order=added_at.desc&limit=200') : Promise.resolve([]),
    supabaseSelect<any>('user_favorites', '?select=*&limit=1'),
    getKvValue<Record<string, PaymentGatewayMetaEntry>>('payment_gateways_meta', {}),
    authUser ? getKvValue<Record<string, string>>('sms_order_owners', {}) : Promise.resolve({}),
    authUser ? getKvValue<Record<string, string>>('esim_order_owners', {}) : Promise.resolve({}),
    authUser
      ? getKvValue<Record<string, { canGetAnotherSms?: boolean; cancelAvailableAt?: number; cancelLockSec?: number }>>(
          'sms_order_meta',
          {}
        )
      : Promise.resolve({}),
    authUser ? getKvValue<Record<string, ServerEsimOrderMeta>>('esim_order_meta', {}) : Promise.resolve({}),
    loadGrizzlyEsimSession(),
    loadDigitalProviders(),
    loadDigitalStoreConfig(),
    authUser ? loadDigitalOrders() : Promise.resolve([]),
    loadDigitalCustomSectionsServer(),
  ]);

  const appRow = settingsRows[0] || null;
  if (appRow) {
    if (Number.isFinite(Number(appRow.sms_markup_percent))) {
      serverConfig.smsMarkupPercent = Number(appRow.sms_markup_percent);
    }
    if (Number.isFinite(Number(appRow.esim_markup_percent))) {
      serverConfig.esimMarkupPercent = Number(appRow.esim_markup_percent);
    }
  }

  const gwMetaObj = gatewayMetaMap && typeof gatewayMetaMap === 'object' ? gatewayMetaMap : {};

  // Hydrate payment gateways from Supabase (DB overrides .env defaults!)
  const paymentGateways = gatewayRows.map((g: any) => {
    const code = String(g.code || '').toLowerCase();
    const isAuto = code === 'binance' || code === 'usdt_trc20' || code === 'usdt_bep20';
    const meta = gwMetaObj[String(g.id)] || gwMetaObj[code] || {};
    const dbAddr = String(g.account_address || '').trim();
    if (code === 'binance') {
      serverConfig.binancePayId = dbAddr;
    }
    if (code === 'usdt_trc20') {
      serverConfig.binanceUsdtTrc20 = dbAddr;
    }
    if (code === 'usdt_bep20') {
      serverConfig.binanceUsdtBep20 = dbAddr;
    }
    if (code === 'shamcash') {
      serverConfig.shamcashWalletAddress = dbAddr;
      if (g.account_holder !== undefined) {
        serverConfig.shamcashAccountHolder = String(g.account_holder || '');
      }
    }
    if (code === 'syriatel') {
      serverConfig.syriatelMerchantCode = dbAddr;
      if (g.account_holder !== undefined) {
        serverConfig.syriatelMerchantName = String(g.account_holder || '');
      }
    }
    const rawIcon = typeof meta.iconUrl === 'string' ? meta.iconUrl.trim() : '';
    const rawQr = typeof meta.qrImageUrl === 'string' ? meta.qrImageUrl.trim() : '';
    const servedIconUrl = rawIcon.startsWith('data:image/')
      ? `/api/gateway-asset/${encodeURIComponent(String(g.id))}/icon?v=${fastAssetHashServer(rawIcon)}`
      : rawIcon || undefined;
    const servedQrUrl = rawQr.startsWith('data:image/')
      ? `/api/gateway-asset/${encodeURIComponent(String(g.id))}/qr?v=${fastAssetHashServer(rawQr)}`
      : rawQr || undefined;
    return {
      id: String(g.id),
      code: String(g.code),
      nameAr: String(g.name_ar || g.code),
      accountAddress: String(g.account_address || ''),
      accountHolder: String(g.account_holder || ''),
      qrCodeText: String(g.qr_code_text || g.account_address || ''),
      iconUrl: servedIconUrl,
      qrImageUrl: servedQrUrl,
      minTopUpAmount: Number(g.min_topup_amount || 1),
      currency: (g.currency || 'USD') as 'USD' | 'USDT' | 'SYP' | 'TRY',
      isEnabled: g.is_enabled !== false,
      isAutomated: typeof meta.isAutomated === 'boolean' ? meta.isAutomated : isAuto,
      showInstantBadge: typeof meta.showInstantBadge === 'boolean' ? meta.showInstantBadge : isAuto,
      showVerificationBadge:
        typeof meta.showVerificationBadge === 'boolean' ? meta.showVerificationBadge : false,
      allowReceiptUpload:
        typeof meta.allowReceiptUpload === 'boolean' ? meta.allowReceiptUpload : !isAuto,
      requireReceiptUpload:
        typeof meta.requireReceiptUpload === 'boolean' ? meta.requireReceiptUpload : !isAuto,
      customFields: Array.isArray(meta.customFields) ? meta.customFields : undefined,
      instructionsAr: String(g.instructions_ar || ''),
    };
  });

  const pricingOverrides = pricingRows.map((r: any) => ({
    id: String(r.id),
    targetType: r.target_type === 'country' ? 'country' : 'service',
    targetCode: String(r.target_code),
    targetNameAr: String(r.target_name_ar || r.target_code),
    customMarkupPercent: r.custom_markup_percent != null ? Number(r.custom_markup_percent) : undefined,
    fixedPriceUsd: r.fixed_price_usd != null ? Number(r.fixed_price_usd) : undefined,
    isHidden: Boolean(r.is_hidden),
  }));

  const customESimPlans = customEsimRows
    .filter((r: any) => r.is_available !== false)
    .map((r: any) => {
      const baseCostUsd = Number(r.base_cost_usd || 0);
      const finalPriceUsd = Number((baseCostUsd * (1 + serverConfig.esimMarkupPercent / 100)).toFixed(2));
      const payload = (r.payload && typeof r.payload === 'object' ? r.payload : {}) as Record<string, any>;
      return {
        ...payload,
        id: String(r.id),
        countryNameAr: String(r.country_name_ar || ''),
        countryNameEn: String(payload.countryNameEn || r.country_name_ar || ''),
        iso2: String(r.iso2 || 'un').toLowerCase(),
        region: (r.region || 'local') as 'local' | 'regional' | 'global',
        dataLabelAr: String(r.data_label_ar || ''),
        dataAmountGb: payload.dataAmountGb ?? 1,
        validityDays: Number(r.validity_days || 30),
        networkType: String(r.network_type || '5G'),
        baseCostUsd,
        finalPriceUsd,
        finalPriceSyp: Math.ceil((finalPriceUsd * serverConfig.usdToSypRate) / 500) * 500,
        isLiveGrizzlyCatalog: false,
      };
    });

  // Resolve real authenticated wallet balance directly from Supabase user_wallets
  let realWalletUsd = 0;
  if (authUser) {
    const matchedWallet = walletRows.find(
      (w: any) =>
        String(w.user_id) === authUser.id ||
        (w.email_or_phone &&
          String(w.email_or_phone).toLowerCase() === authUser.email.toLowerCase())
    );
    if (matchedWallet) {
      realWalletUsd = Number(Number(matchedWallet.balance_usd || 0).toFixed(2));
      authUser.balanceUsd = realWalletUsd;
    } else {
      realWalletUsd = 0;
      authUser.balanceUsd = 0;
    }
  }

  await loadKycMap();
  const userNotifications = authUser ? await loadUserNotifications(authUser.id, authUser.role) : [];

  const managedUsers = isStaffUser
    ? walletRows.map((w: any) => {
        const uid = String(w.user_id);
        const kyc = getCachedKycStatus(uid);
        return {
          id: uid,
          nameAr: String(w.user_name_ar || 'عميل المنصة'),
          emailOrPhone: String(w.email_or_phone || uid),
          balanceUsd: Number(Number(w.balance_usd || 0).toFixed(2)),
          totalSpentUsd: Number(Number(w.total_spent_usd || 0).toFixed(2)),
          ordersCount: Number(w.orders_count || 0),
          role: (['ADMIN', 'MODERATOR', 'RESELLER', 'USER'].includes(String(w.role).toUpperCase())
            ? String(w.role).toUpperCase()
            : 'USER') as AuthRecord['role'],
          kycStatus: kyc.kycStatus,
          kycRejectionReason: kyc.kycRejectionReason,
          vipDiscountPercent: Number(w.vip_discount_percent || 0),
          lastActiveAt: w.updated_at ? new Date(w.updated_at).getTime() : Date.now(),
        };
      })
    : [];

  const smsOwners: Record<string, string> =
    smsOrderOwnersMap && typeof smsOrderOwnersMap === 'object'
      ? (smsOrderOwnersMap as Record<string, string>)
      : {};
  const esimOwners: Record<string, string> =
    esimOrderOwnersMap && typeof esimOrderOwnersMap === 'object'
      ? (esimOrderOwnersMap as Record<string, string>)
      : {};

  const smsMetaObj: Record<
    string,
    { canGetAnotherSms?: boolean; cancelAvailableAt?: number; cancelLockSec?: number }
  > =
    smsOrderMetaMap && typeof smsOrderMetaMap === 'object'
      ? (smsOrderMetaMap as Record<
          string,
          { canGetAnotherSms?: boolean; cancelAvailableAt?: number; cancelLockSec?: number }
        >)
      : {};

  const smsOrdersFromDb = !authUser
    ? []
    : smsRows
        .filter((s: any) => {
          if (isStaffUser) return true;
          const sid = String(s.id);
          const localMatch = activeSmsOrders.find((o) => o.id === sid);
          const ownerId = smsOwners[sid] || localMatch?.userId || s.user_id || '';
          return Boolean(ownerId && String(ownerId) === authUser.id);
        })
        .map((s: any) => {
          const sid = String(s.id);
          const createdAtMs = s.created_at ? new Date(s.created_at).getTime() : Date.now();
          const minCancelAt = createdAtMs + 120_000;
          const localMatch = activeSmsOrders.find((o) => o.id === sid);
          const savedMeta = smsMetaObj[sid];
          const cancelAvailableAt = Math.max(
            Number(localMatch?.cancelAvailableAt || 0),
            Number(savedMeta?.cancelAvailableAt || 0),
            minCancelAt
          );
          const resolvedCanGetAnotherSms =
            typeof localMatch?.canGetAnotherSms === 'boolean'
              ? localMatch.canGetAnotherSms
              : typeof savedMeta?.canGetAnotherSms === 'boolean'
              ? savedMeta.canGetAnotherSms
              : false;
          const savedHistory: Array<{ code: string; text: string; receivedAt: number }> = [];
          const seedHistory = Array.isArray(localMatch?.smsHistory)
            ? localMatch.smsHistory
            : Array.isArray((savedMeta as any)?.smsHistory)
            ? (savedMeta as any).smsHistory
            : [];
          for (const h of seedHistory) {
            const hc = String(h?.code || '').trim();
            if (hc && !savedHistory.some((x) => x.code === hc)) {
              savedHistory.push({
                code: hc,
                text: String(h?.text || `كود التفعيل: ${hc}`),
                receivedAt: Number(h?.receivedAt || createdAtMs),
              });
            }
          }
          const dbSmsCode = s.sms_code ? String(s.sms_code).trim() : '';
          if (dbSmsCode && !savedHistory.some((x) => x.code === dbSmsCode)) {
            savedHistory.push({
              code: dbSmsCode,
              text: String(s.full_sms_text || `كود التفعيل: ${dbSmsCode}`),
              receivedAt: createdAtMs,
            });
          }
          return {
            id: sid,
            userId: smsOwners[sid] || localMatch?.userId || undefined,
            activationId: String(s.activation_id),
            serviceCode: String(s.service_code),
            serviceNameAr: String(s.service_name_ar),
            countryId: String(s.country_id),
            countryNameAr: String(s.country_name_ar),
            iso2: String(s.iso2 || 'un'),
            phoneNumber: String(s.phone_number),
            priceUsd: Number(s.price_usd || 0),
            priceSyp: Number(s.price_syp || 0),
            canGetAnotherSms: resolvedCanGetAnotherSms,
            status: String(s.status || 'WAITING_SMS'),
            smsCode: s.sms_code || null,
            fullSmsText: s.full_sms_text || null,
            smsHistory: savedHistory,
            createdAt: createdAtMs,
            expiresAt: s.expires_at ? new Date(s.expires_at).getTime() : Date.now(),
            cancelLockSec: Math.max(
              MIN_SMS_CANCEL_LOCK_SEC,
              Number(savedMeta?.cancelLockSec || 0) ||
                Math.round((cancelAvailableAt - createdAtMs) / 1000)
            ),
            cancelAvailableAt,
            cancelLockedByParent: Boolean((savedMeta as any)?.cancelLockedByParent),
            isLiveApi: true,
          };
        });

  const esimMetaObj: Record<string, ServerEsimOrderMeta> =
    esimOrderMetaMap && typeof esimOrderMetaMap === 'object'
      ? (esimOrderMetaMap as Record<string, ServerEsimOrderMeta>)
      : {};
  const esimOrdersFromDb = !authUser
    ? []
    : esimRows
        .filter((e: any) => {
          if (isStaffUser) return true;
          const eid = String(e.id);
          const localMatch = activeESimOrders.find((o) => o.id === eid);
          const ownerId = esimOwners[eid] || localMatch?.userId || e.user_id || '';
          return Boolean(ownerId && String(ownerId) === authUser.id);
        })
        .map((e: any) => {
          const meta = esimMetaObj[String(e.id)];
          return {
            id: String(e.id),
            userId: esimOwners[String(e.id)] || undefined,
            iccid: String(e.iccid),
            planId: String(e.plan_id),
            countryNameAr: String(e.country_name_ar),
            iso2: String(e.iso2 || 'un'),
            dataLabelAr: String(e.data_label_ar),
            validityDays: Number(e.validity_days || 7),
            networkType: String(e.network_type || '5G'),
            smdpAddress: String(e.smdp_address),
            activationCode: String(e.activation_code),
            lpaString: String(e.lpa_string),
            status: String(e.status || 'READY_TO_INSTALL'),
            upstreamOrderId: meta?.upstreamOrderId || undefined,
            provisioningSource: meta?.provisioningSource || undefined,
            priceUsd: Number(e.price_usd || 0),
            priceSyp: Number(e.price_syp || 0),
            purchasedAt: e.purchased_at ? new Date(e.purchased_at).getTime() : Date.now(),
            expiresAt:
              (e.purchased_at ? new Date(e.purchased_at).getTime() : Date.now()) +
              Number(e.validity_days || 7) * 86400 * 1000,
          };
        });

  const mappedTopUps = topupRows
    .filter((t: any) => isStaffUser || (authUser && String(t.user_id) === authUser.id))
    .map((t: any) => ({
      id: String(t.id),
      userId: String(t.user_id),
      userNameAr: String(t.user_name_ar || 'عميل المنصة'),
      gatewayId: String(t.gateway_id),
      gatewayNameAr: String(t.gateway_name_ar || t.gateway_id),
      referenceId: String(t.reference_id),
      amountOriginal: Number(t.amount_original || 0),
      currencyOriginal: (t.currency_original || 'USD') as 'USD' | 'USDT' | 'SYP' | 'TRY',
      equivalentUsd: Number(t.equivalent_usd || 0),
      equivalentSyp: Number(t.equivalent_syp || 0),
      status: (t.status || 'PENDING') as 'PENDING' | 'APPROVED' | 'REJECTED',
      rejectionReason: t.rejection_reason || undefined,
      createdAt: t.created_at ? new Date(t.created_at).getTime() : Date.now(),
      processedAt: t.processed_at ? new Date(t.processed_at).getTime() : undefined,
    }));

  const paymentHistoryFromDb = mappedTopUps
    .filter((t) => t.status === 'APPROVED')
    .map((t) => ({
      id: t.id,
      gateway: t.gatewayId,
      gatewayLabelAr: t.gatewayNameAr,
      referenceId: t.referenceId,
      amountOriginal: t.amountOriginal,
      currencyOriginal: t.currencyOriginal,
      creditedUsd: t.equivalentUsd,
      creditedSyp: t.equivalentSyp,
      status: 'VERIFIED' as const,
      createdAt: t.processedAt || t.createdAt,
    }));

  const activityLogs = isStaffUser
    ? activityRows.map((a: any) => ({
        id: String(a.id),
        type: String(a.event_type || 'ADMIN_UPDATE'),
        titleAr: String(a.title_ar || ''),
        detailsAr: String(a.details_ar || ''),
        amountUsd: Number(a.amount_usd || 0),
        netProfitUsd: Number(a.net_profit_usd || 0),
        createdAt: a.created_at ? new Date(a.created_at).getTime() : Date.now(),
      }))
    : [];

  const lpaInventory = isStaffUser
    ? lpaRows.map((l: any) => ({
        id: String(l.id),
        planId: String(l.plan_id),
        countryNameAr: String(l.country_name_ar),
        iso2: String(l.iso2 || 'un'),
        dataLabelAr: String(l.data_label_ar),
        smdpAddress: String(l.smdp_address),
        activationCode: String(l.activation_code),
        lpaString: String(l.lpa_string),
        iccid: String(l.iccid),
        isUsed: Boolean(l.is_used),
        assignedOrderId: l.assigned_order_id || undefined,
        addedAt: l.added_at ? new Date(l.added_at).getTime() : Date.now(),
      }))
    : [];

  const fav = favRows[0] || null;
  const pinnedCountries = Array.isArray(fav?.pinned_countries) ? fav.pinned_countries : [];
  const pinnedServices = Array.isArray(fav?.pinned_services) ? fav.pinned_services : [];

  const rawCms = appRow?.cms_payload && typeof appRow.cms_payload === 'object' ? appRow.cms_payload : null;
  const servedCms =
    rawCms
      ? {
          ...rawCms,
          siteLogoUrl:
            typeof rawCms.siteLogoUrl === 'string' && rawCms.siteLogoUrl.trim().startsWith('data:image/')
              ? `/api/brand-icon.png?size=512&v=${fastAssetHashServer(rawCms.siteLogoUrl.trim())}`
              : rawCms.siteLogoUrl,
        }
      : null;

  return {
    cmsConfig: servedCms,
    walletUsd: realWalletUsd,
    paymentGateways,
    pricingOverrides,
    customESimPlans,
    managedUsers,
    smsOrdersFromDb,
    esimOrdersFromDb,
    topUpRequests: mappedTopUps,
    paymentHistoryFromDb,
    activityLogs,
    lpaInventory,
    pinnedCountries,
    pinnedServices,
    userNotifications,
    grizzlyEsimSession,
    digitalProvidersRaw,
    digitalStoreConfig,
    digitalOrdersRaw,
    digitalCustomSectionsRaw,
  };
}

function persistUsedReferences() {
  writeJsonFileSafe(USED_REFS_PATH, Object.fromEntries(usedReferenceRegistry.entries()));
}

const seenReceiptImageHashes = new Set<string>();

interface OtpTelemetryEntry {
  received: number;
  failed: number;
  lastUpdatedAt: number;
}

const otpTelemetryMap = new Map<string, OtpTelemetryEntry>(
  Object.entries(readJsonFileSafe<Record<string, OtpTelemetryEntry>>(OTP_TELEMETRY_PATH, {}))
);

function recordOtpOutcome(countryId: string, serviceCode: string, outcome: 'received' | 'failed') {
  const key = `${countryId}::${serviceCode}`;
  const current = otpTelemetryMap.get(key) || { received: 0, failed: 0, lastUpdatedAt: Date.now() };
  if (outcome === 'received') current.received += 1;
  else current.failed += 1;
  current.lastUpdatedAt = Date.now();
  otpTelemetryMap.set(key, current);
  writeJsonFileSafe(OTP_TELEMETRY_PATH, Object.fromEntries(otpTelemetryMap.entries()));
}

function computeServiceSuccessMetrics(
  countryId: string,
  serviceCode: string,
  tiers: { deliveryRate: number; count: number }[],
  stockCount: number
): { successRate: number; successBadge: 'excellent' | 'good' | 'moderate'; successSampleCount: number } {
  const key = `${countryId}::${serviceCode}`;
  const stats = otpTelemetryMap.get(key);
  const sampleCount = stats ? stats.received + stats.failed : 0;

  // Baseline from upstream tier delivery rates & stock health
  const avgTierRate =
    tiers.length > 0
      ? Math.round(tiers.reduce((acc, t) => acc + t.deliveryRate, 0) / tiers.length)
      : 90;
  const stockAdjustment = stockCount >= 500 ? 3 : stockCount >= 100 ? 1 : stockCount < 15 ? -7 : -2;
  const baselineRate = Math.max(68, Math.min(99, avgTierRate + stockAdjustment));

  let finalRate = baselineRate;
  if (stats && sampleCount > 0) {
    // Bayesian blend: real observed outcomes carry increasing weight as sampleCount grows
    const liveRate = (stats.received / sampleCount) * 100;
    const weight = Math.min(0.85, sampleCount / (sampleCount + 5));
    finalRate = Math.round(baselineRate * (1 - weight) + liveRate * weight);
  }

  finalRate = Math.max(55, Math.min(99, finalRate));
  const successBadge: 'excellent' | 'good' | 'moderate' =
    finalRate >= 90 ? 'excellent' : finalRate >= 80 ? 'good' : 'moderate';

  return { successRate: finalRate, successBadge, successSampleCount: sampleCount };
}

let userWalletUsd = 0;
const usedPaymentReferences = new Set<string>(Array.from(usedReferenceRegistry.keys()));
const paymentHistory: any[] = readJsonFileSafe<any[]>(PAYMENT_HISTORY_PATH, []);
const activeSmsOrders: any[] = readJsonFileSafe<any[]>(SMS_ORDERS_PATH, []);
const activeESimOrders: any[] = readJsonFileSafe<any[]>(ESIM_ORDERS_PATH, []);

function persistOrdersAndPayments() {
  writeJsonFileSafe(PAYMENT_HISTORY_PATH, paymentHistory.slice(0, 500));
  writeJsonFileSafe(SMS_ORDERS_PATH, activeSmsOrders.slice(0, 500));
  writeJsonFileSafe(ESIM_ORDERS_PATH, activeESimOrders.slice(0, 500));
}

// ============================================================================
// 2. LIVE GRIZZLYSMS COUNTRIES, SERVICES & ICONS LOADER (100% Live API, Zero Hardcoded Lists)
// ============================================================================

interface LiveGrizzlyCountryItem {
  id: string;
  nameAr: string;
  nameEn: string;
  nameTr: string;
  iso2: string;
  dialCode: string;
  iconUrl?: string;
  region: 'arab' | 'europe' | 'asia' | 'americas';
}

interface LiveGrizzlyServiceMeta {
  code: string;
  grizzlyInternalId?: number;
  nameAr: string;
  nameEn: string;
  nameTr: string;
  iconUrl?: string;
  category: 'social' | 'messaging' | 'finance' | 'shopping' | 'tech' | 'other';
  rank: number;
}

interface GrizzlyCountryDeliveryEntry {
  countryDelivery: number | null;
  tiers: { providerId: string; priceUsd: number; quantity: number; delivery: number | null }[];
  bestDelivery: number | null;
}

const cachedGrizzlyDeliveryByServiceId = new Map<
  number,
  { timestamp: number; byCountry: Map<string, GrizzlyCountryDeliveryEntry> }
>();

function parseGrizzlyDeliveryNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Number(Math.min(100, n).toFixed(1));
}

async function fetchGrizzlyDeliveryByServiceId(
  grizzlyInternalId: number
): Promise<Map<string, GrizzlyCountryDeliveryEntry>> {
  const cached = cachedGrizzlyDeliveryByServiceId.get(grizzlyInternalId);
  if (cached && Date.now() - cached.timestamp < 120_000) {
    return cached.byCountry;
  }
  const byCountry = new Map<string, GrizzlyCountryDeliveryEntry>();
  try {
    const resp = await fetch(
      `https://grizzlysms.com/api/country/get-prices/${encodeURIComponent(String(grizzlyInternalId))}`,
      {
        headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
        signal: AbortSignal.timeout(4500),
      }
    );
    if (resp.ok) {
      const rows = await resp.json();
      if (Array.isArray(rows)) {
        for (const row of rows) {
          const cid = String(row?.country_external_id ?? '').trim();
          if (!cid) continue;
          const countryDelivery = parseGrizzlyDeliveryNumber(row?.delivery);
          const rawPrices = Array.isArray(row?.prices) ? row.prices : [];
          const tiers: GrizzlyCountryDeliveryEntry['tiers'] = [];
          let bestDelivery: number | null = countryDelivery;
          for (const p of rawPrices) {
            const d = parseGrizzlyDeliveryNumber(p?.delivery);
            const priceUsd = Number(p?.value);
            const quantity = Number(p?.quantity || 0);
            const providerId = String(p?.providerId ?? '').trim();
            if (Number.isFinite(priceUsd) && priceUsd > 0) {
              tiers.push({ providerId, priceUsd, quantity, delivery: d });
            }
            if (d !== null && (bestDelivery === null || d > bestDelivery)) {
              bestDelivery = d;
            }
          }
          byCountry.set(cid, { countryDelivery, tiers, bestDelivery });
        }
      }
    }
  } catch {}
  cachedGrizzlyDeliveryByServiceId.set(grizzlyInternalId, { timestamp: Date.now(), byCountry });
  return byCountry;
}

function matchRealGrizzlyTierDelivery(
  entry: GrizzlyCountryDeliveryEntry | undefined,
  providerId: string,
  baseCostUsd: number
): number | null {
  if (!entry) return null;
  const provSet = new Set(
    String(providerId || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
  for (const t of entry.tiers) {
    if (t.delivery === null) continue;
    const tProvs = t.providerId.split(',').map((s) => s.trim()).filter(Boolean);
    if (tProvs.some((id) => provSet.has(id)) && Math.abs(t.priceUsd - baseCostUsd) <= 0.02) {
      return t.delivery;
    }
  }
  for (const t of entry.tiers) {
    if (t.delivery === null) continue;
    if (Math.abs(t.priceUsd - baseCostUsd) <= 0.006) {
      return t.delivery;
    }
  }
  for (const t of entry.tiers) {
    if (t.delivery === null) continue;
    const tProvs = t.providerId.split(',').map((s) => s.trim()).filter(Boolean);
    if (tProvs.some((id) => provSet.has(id))) {
      return t.delivery;
    }
  }
  return entry.countryDelivery;
}

// ============================================================================
// 3. OFFICIAL GRIZZLYSMS HTTP CLIENT & HELPERS
// ============================================================================

let cachedProviderBalanceRub: number | null = null;
let cachedStaticWalletTrx: string | null = null;
let lastBalanceCheck = 0;
const pricesCache = new Map<string, { timestamp: number; data: any }>();
const esimLiveCache = new Map<string, { timestamp: number; data: any }>();

async function callGrizzlyApi(params: Record<string, string>): Promise<string> {
  const apiKey = serverConfig.grizzlyApiKey.trim();
  if (!apiKey) {
    throw new Error('NO_API_KEY');
  }
  const url = new URL('https://api.grizzlysms.com/stubs/handler_api.php');
  url.searchParams.set('api_key', apiKey);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      url.searchParams.set(k, v);
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7500);
  try {
    const response = await fetch(url.toString(), { signal: controller.signal });
    const text = await response.text();
    return text.trim();
  } finally {
    clearTimeout(timeout);
  }
}

async function syncProviderBalance(): Promise<{ isLive: boolean; balanceRub: number | null; error?: string }> {
  const apiKey = serverConfig.grizzlyApiKey.trim();
  if (!apiKey) {
    cachedProviderBalanceRub = null;
    return { isLive: false, balanceRub: null };
  }

  if (Date.now() - lastBalanceCheck < 10000 && cachedProviderBalanceRub !== null) {
    return { isLive: true, balanceRub: cachedProviderBalanceRub };
  }

  try {
    const text = await callGrizzlyApi({ action: 'getBalance' });
    if (text.startsWith('ACCESS_BALANCE:')) {
      const rub = parseFloat(text.split(':')[1] || '0');
      cachedProviderBalanceRub = isNaN(rub) ? 0 : rub;
      lastBalanceCheck = Date.now();
      return { isLive: true, balanceRub: cachedProviderBalanceRub };
    } else {
      cachedProviderBalanceRub = null;
      return { isLive: false, balanceRub: null, error: text };
    }
  } catch (err: any) {
    return { isLive: false, balanceRub: cachedProviderBalanceRub, error: err?.message || 'NETWORK_ERROR' };
  }
}

function maskKey(key: string): string {
  if (!key || !key.trim()) return '';
  return '••••••••••••••••';
}

const MIN_SMS_CANCEL_LOCK_SEC = 120; // Strict minimum 2 minutes (120 seconds) before cancel & refund
let lastActiveActivationsFetch = 0;
let cachedActiveActivationsList: any[] = [];

function parseGrizzlyTimestampMs(val: unknown, refNowMs: number = Date.now()): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val > 1e12 ? val : val > 1e9 ? val * 1000 : null;
  }
  const s = String(val).trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return n > 1e12 ? n : n > 1e9 ? n * 1000 : null;
  }
  // GrizzlySMS naive timestamps ("YYYY-MM-DD HH:MM:SS") are frequently UTC+3 (Moscow) or UTC.
  // Disambiguate cleanly against refNowMs so countdown never drifts by 3 hours!
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) {
    const baseIso = s.replace(' ', 'T');
    const utcMs = Date.parse(`${baseIso}Z`);
    const mskMs = Date.parse(`${baseIso}+03:00`);
    const utcDiff = Number.isFinite(utcMs) ? Math.abs(utcMs - refNowMs) : Number.POSITIVE_INFINITY;
    const mskDiff = Number.isFinite(mskMs) ? Math.abs(mskMs - refNowMs) : Number.POSITIVE_INFINITY;
    const best = mskDiff < utcDiff ? mskMs : utcMs;
    if (Number.isFinite(best) && Math.min(utcDiff, mskDiff) <= 30 * 60 * 1000) {
      return best;
    }
    return Number.isFinite(best) ? best : null;
  }
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) ? parsed : null;
}

function resolveGrizzlyCancelWindow(
  rawObj: Record<string, any> | null | undefined,
  createdAtMs: number,
  existingCancelAvailableAt?: number,
  upstreamDeniedUntil?: number
): {
  cancelLockSec: number;
  cancelAvailableAt: number;
  canBeCancelled: boolean;
} {
  const nowMs = Date.now();
  const safeCreatedAt = Number.isFinite(createdAtMs) && createdAtMs > 0 ? createdAtMs : nowMs;
  const obj = rawObj && typeof rawObj === 'object' ? rawObj : {};
  const parsedActTime = parseGrizzlyTimestampMs(obj.activationTime, safeCreatedAt);
  const activationTimeMs =
    parsedActTime && Math.abs(parsedActTime - safeCreatedAt) <= 10 * 60 * 1000
      ? parsedActTime
      : safeCreatedAt;

  const GRIZZLY_SYNC_BUFFER_MS = 3_000;
  const baseMinAllowedAt = activationTimeMs + MIN_SMS_CANCEL_LOCK_SEC * 1000 + GRIZZLY_SYNC_BUFFER_MS;
  let candidateAt =
    typeof existingCancelAvailableAt === 'number' && existingCancelAvailableAt > 0
      ? Math.max(existingCancelAvailableAt, baseMinAllowedAt)
      : baseMinAllowedAt;

  // Prefer exact upstream cancelTime / canCancelAt when provided
  const explicitCancelAt = parseGrizzlyTimestampMs(obj.cancelTime ?? obj.canCancelAt, activationTimeMs + 120_000);
  if (explicitCancelAt && Math.abs(explicitCancelAt - activationTimeMs) <= 20 * 60 * 1000) {
    candidateAt = Math.max(candidateAt, explicitCancelAt + 2_000);
  }

  const rawSec = Number(obj.cancelAfter ?? obj.minCancelSec ?? obj.cancelTimeout ?? 0);
  if (Number.isFinite(rawSec) && rawSec > 0) {
    const secClamped = Math.max(30, Math.min(900, Math.round(rawSec)));
    candidateAt = Math.max(candidateAt, activationTimeMs + secClamped * 1000 + 2_000);
  }

  const deniedFloor = typeof upstreamDeniedUntil === 'number' && upstreamDeniedUntil > 0 ? upstreamDeniedUntil : 0;
  if (deniedFloor > candidateAt) {
    candidateAt = deniedFloor;
  }

  const hasFlag = obj.canBeCancelled !== undefined || obj.canCancel !== undefined;
  const rawFlag = obj.canBeCancelled ?? obj.canCancel;
  const upstreamSaysBlocked =
    hasFlag &&
    (rawFlag === false ||
      rawFlag === 0 ||
      String(rawFlag).toLowerCase() === 'false' ||
      String(rawFlag) === '0');
  const upstreamSaysAllowed =
    hasFlag &&
    (rawFlag === true ||
      rawFlag === 1 ||
      String(rawFlag).toLowerCase() === 'true' ||
      String(rawFlag) === '1');

  if (upstreamSaysBlocked) {
    // Advance cleanly along Grizzly's real provider tiers (2m -> 3m -> 5m) rather than trapping in +15s micro-loops
    if (candidateAt <= nowMs) {
      const elapsedSec = Math.max(0, (nowMs - activationTimeMs) / 1000);
      if (elapsedSec < 178) {
        candidateAt = Math.max(nowMs + 15_000, activationTimeMs + 182_000);
      } else if (elapsedSec < 298) {
        candidateAt = Math.max(nowMs + 15_000, activationTimeMs + 302_000);
      } else {
        candidateAt = nowMs + 30_000;
      }
    }
  } else if (upstreamSaysAllowed && nowMs >= deniedFloor) {
    // Upstream confirms cancellation is available right now (only if no active EARLY_CANCEL_DENIED floor)
    candidateAt = Math.min(candidateAt, nowMs);
  }

  const cancelLockSec = Math.max(
    0,
    Math.min(900, Math.round((candidateAt - safeCreatedAt) / 1000))
  );
  return {
    cancelLockSec,
    cancelAvailableAt: candidateAt,
    canBeCancelled: nowMs >= candidateAt && !upstreamSaysBlocked,
  };
}

function parseEarlyCancelDenial(
  cancelResp: string,
  createdAtMs: number,
  actItem: Record<string, any> | null | undefined,
  nowMs: number = Date.now()
): { lockedUntil: number; remainingSec: number } {
  const safeCreatedAt = Number.isFinite(createdAtMs) && createdAtMs > 0 ? createdAtMs : nowMs;
  const parsedActTime = actItem ? parseGrizzlyTimestampMs(actItem.activationTime, safeCreatedAt) : null;
  const activationTimeMs =
    parsedActTime && Math.abs(parsedActTime - safeCreatedAt) <= 10 * 60 * 1000
      ? parsedActTime
      : safeCreatedAt;

  // 1. Check explicit cancelTime/cancelAfter on getActiveActivations if available
  if (actItem) {
    const win = resolveGrizzlyCancelWindow(actItem, activationTimeMs);
    if (win.cancelAvailableAt > nowMs + 2_000) {
      return {
        lockedUntil: win.cancelAvailableAt,
        remainingSec: Math.max(1, Math.ceil((win.cancelAvailableAt - nowMs) / 1000)),
      };
    }
  }

  // 2. Parse suffix after ':' carefully (distinguish Unix timestamps/dates from seconds!)
  const colonIdx = cancelResp.indexOf(':');
  const suffix = colonIdx >= 0 ? cancelResp.slice(colonIdx + 1).trim() : '';
  if (suffix) {
    if (/^\d+$/.test(suffix)) {
      const n = Number(suffix);
      if (n >= 1_000_000_000) {
        const tsMs = n > 1e12 ? n : n * 1000;
        if (tsMs > nowMs && tsMs - nowMs <= 20 * 60_000) {
          const lockedUntil = tsMs + 2_000;
          return {
            lockedUntil,
            remainingSec: Math.max(1, Math.ceil((lockedUntil - nowMs) / 1000)),
          };
        }
      } else if (n > 0 && n <= 1200) {
        const lockedUntil = nowMs + (n + 2) * 1000;
        return { lockedUntil, remainingSec: n + 2 };
      }
    } else {
      const parsedDateMs = parseGrizzlyTimestampMs(suffix, nowMs);
      if (parsedDateMs && parsedDateMs > nowMs && parsedDateMs - nowMs <= 20 * 60_000) {
        const lockedUntil = parsedDateMs + 2_000;
        return {
          lockedUntil,
          remainingSec: Math.max(1, Math.ceil((lockedUntil - nowMs) / 1000)),
        };
      }
    }
  }

  // 3. Bare EARLY_CANCEL_DENIED: align with GrizzlySMS real 3m (180s) -> 5m (300s) lock tiers
  const elapsedSec = Math.max(0, (nowMs - activationTimeMs) / 1000);
  let lockedUntil: number;
  if (elapsedSec < 178) {
    lockedUntil = Math.max(nowMs + 15_000, activationTimeMs + 182_000);
  } else if (elapsedSec < 298) {
    lockedUntil = Math.max(nowMs + 15_000, activationTimeMs + 302_000);
  } else {
    lockedUntil = nowMs + 60_000;
  }
  return {
    lockedUntil,
    remainingSec: Math.max(1, Math.ceil((lockedUntil - nowMs) / 1000)),
  };
}

async function fetchGrizzlyActiveActivations(force = false): Promise<any[]> {
  if (!serverConfig.grizzlyApiKey.trim()) return [];
  if (!force && Date.now() - lastActiveActivationsFetch < 8000) {
    return cachedActiveActivationsList;
  }
  try {
    const raw = await callGrizzlyApi({ action: 'getActiveActivations' });
    if (raw.startsWith('{') || raw.startsWith('[')) {
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.activeActivations)
        ? parsed.activeActivations
        : Array.isArray(parsed.data)
        ? parsed.data
        : [];
      cachedActiveActivationsList = list;
      lastActiveActivationsFetch = Date.now();
      return list;
    }
  } catch {}
  return cachedActiveActivationsList;
}

// ============================================================================
// 4. API ENDPOINTS (MULTI-TIER SMS + LIVE ESIM + PAYMENTS + INTERACTIVE CONSOLE)
// ============================================================================

let cachedDynamicCountries: { timestamp: number; list: LiveGrizzlyCountryItem[] } | null = null;
let cachedDynamicServices: { timestamp: number; map: Map<string, LiveGrizzlyServiceMeta> } | null = null;

async function fetchDynamicCountries(): Promise<LiveGrizzlyCountryItem[]> {
  if (cachedDynamicCountries && cachedDynamicCountries.list.length > 0 && Date.now() - cachedDynamicCountries.timestamp < 10 * 60_000) {
    return cachedDynamicCountries.list;
  }

  const list: LiveGrizzlyCountryItem[] = [];
  const seenIds = new Set<string>();

  // Fetch authoritative handler_api getCountries alongside public catalog for strict ID compatibility
  const handlerCountriesMap = new Map<string, any>();
  const [webRes, handlerRaw] = await Promise.all([
    fetch(
      'https://grizzlysms.com/api/country?per-page=500&fields=external_id,name,phone_code,popular,sort,sort_list,status,slug,icon_id,name_intl',
      { signal: AbortSignal.timeout(8000) }
    ).catch(() => null),
    serverConfig.grizzlyApiKey.trim()
      ? callGrizzlyApi({ action: 'getCountries' }).catch(() => '')
      : Promise.resolve(''),
  ]);

  if (handlerRaw && (handlerRaw.trim().startsWith('{') || handlerRaw.trim().startsWith('['))) {
    try {
      const parsed = JSON.parse(handlerRaw);
      const entries = Array.isArray(parsed)
        ? parsed.map((item: any) => [String(item?.id ?? ''), item])
        : Object.entries(parsed);
      for (const [k, val] of entries) {
        const id = String((val as any)?.id ?? k).trim();
        if (id) handlerCountriesMap.set(id, val);
      }
    } catch {}
  }

  if (webRes && webRes.ok) {
    try {
      const rawList = await webRes.json();
      if (Array.isArray(rawList)) {
        const active = rawList
          .filter((c: any) => {
            if (!c || Number(c.status ?? 1) !== 1) return false;
            const extId = c.external_id !== null && c.external_id !== undefined ? String(c.external_id).trim() : '';
            if (!extId) return false;
            // Exclude non-existent IDs that handler_api.php does not recognize
            if (handlerCountriesMap.size > 0 && !handlerCountriesMap.has(extId)) return false;
            return true;
          })
          .sort((a: any, b: any) => {
            const popA = Number(a.popular || 0);
            const popB = Number(b.popular || 0);
            if (popA !== popB) return popB - popA;
            const sortA = a.sort !== null && a.sort !== undefined ? Number(a.sort) : 999999;
            const sortB = b.sort !== null && b.sort !== undefined ? Number(b.sort) : 999999;
            if (sortA !== sortB) return sortA - sortB;
            return String(a.name || '').localeCompare(String(b.name || ''));
          });

        for (const c of active) {
          const id = String(c.external_id).trim();
          if (!id || seenIds.has(id)) continue;
          seenIds.add(id);
          const nameEn = String(c.name_intl?.en || c.name || `Country #${id}`).trim();
          const nameAr = String(c.name_intl?.ar || nameEn).trim();
          const nameTr = String(c.name_intl?.tr || nameEn).trim();
          const dial = c.phone_code ? `+${String(c.phone_code).replace(/^\+/, '')}` : '';
          const iconUrl = c.icon_id
            ? `https://grizzlysms.com/api/storage/image/${c.icon_id}_fit-crop_w-64_h-64.webp`
            : undefined;
          list.push({
            id,
            nameAr,
            nameEn,
            nameTr,
            iso2: String(c.slug || id).toLowerCase(),
            dialCode: dial,
            iconUrl,
            region: 'europe',
          });
        }
      }
    } catch {}
  }

  // Append any valid countries present in handler_api getCountries that were missing from public web catalog
  if (handlerCountriesMap.size > 0) {
    for (const [id, v] of handlerCountriesMap.entries()) {
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);
      const eng = String(v?.eng || v?.name || v?.title || `Country #${id}`).trim();
      const dial = v?.phone_code ? `+${String(v.phone_code).replace(/^\+/, '')}` : '';
      list.push({
        id,
        nameAr: eng,
        nameEn: eng,
        nameTr: eng,
        iso2: String(v?.iso || v?.iso2 || id).toLowerCase(),
        dialCode: dial,
        region: 'europe',
      });
    }
  }

  if (list.length > 0) {
    cachedDynamicCountries = { timestamp: Date.now(), list };
  }
  return list;
}

async function fetchLiveGrizzlyServicesMap(): Promise<Map<string, LiveGrizzlyServiceMeta>> {
  if (cachedDynamicServices && cachedDynamicServices.map.size > 0 && Date.now() - cachedDynamicServices.timestamp < 10 * 60_000) {
    return cachedDynamicServices.map;
  }

  const map = new Map<string, LiveGrizzlyServiceMeta>();

  try {
    const resp = await fetch(
      'https://grizzlysms.com/api/service?per-page=5000&fields=id,external_id,name,icon,category',
      { signal: AbortSignal.timeout(8500) }
    );
    if (resp.ok) {
      const rawList = await resp.json();
      if (Array.isArray(rawList)) {
        rawList.forEach((s: any, idx: number) => {
          const code = String(s?.external_id || '').trim();
          if (!code || map.has(code)) return;
          const grizzlyInternalId = Number(s?.id);
          const name = String(s?.name || code.toUpperCase()).trim();
          const catCode = String(s?.category?.code || '');
          const category: LiveGrizzlyServiceMeta['category'] =
            catCode === 'messengers'
              ? 'messaging'
              : catCode === 'social_media' || catCode === 'dating'
              ? 'social'
              : catCode === 'payment_systems'
              ? 'finance'
              : catCode === 'marketplaces' || catCode === 'shops' || catCode === 'food' || catCode === 'taxi'
              ? 'shopping'
              : catCode === 'ecosystems' || catCode === 'games'
              ? 'tech'
              : 'other';
          const iconUrl = s?.icon
            ? `https://grizzlysms.com/api/storage/image/${s.icon}_fit-default_w-92_h-92.webp`
            : undefined;
          map.set(code, {
            code,
            grizzlyInternalId: Number.isFinite(grizzlyInternalId) && grizzlyInternalId > 0 ? grizzlyInternalId : undefined,
            nameAr: name,
            nameEn: name,
            nameTr: name,
            iconUrl,
            category,
            rank: idx,
          });
        });
      }
    }
  } catch {}

  if (serverConfig.grizzlyApiKey.trim()) {
    try {
      const raw = await callGrizzlyApi({ action: 'getServicesList' });
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed?.services) ? parsed.services : Array.isArray(parsed) ? parsed : [];
      list.forEach((s: any, idx: number) => {
        const code = String(s?.code || s?.external_id || '').trim();
        if (!code || map.has(code)) return;
        const name = String(s?.name || code.toUpperCase()).trim();
        map.set(code, {
          code,
          nameAr: name,
          nameEn: name,
          nameTr: name,
          category: 'other',
          rank: 100000 + idx,
        });
      });
    } catch {}
  }

  if (map.size > 0) {
    cachedDynamicServices = { timestamp: Date.now(), map };
  }
  return map;
}

app.get('/api/grizzly/sms/countries', async (_req, res) => {
  const list = await fetchDynamicCountries();
  res.json({ countries: list, total: list.length });
});

function isSafeExternalHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function fastAssetHashServer(val: string): string {
  let h = 2166136261;
  const sample = `${val.length}|${val.slice(0, 96)}|${val.slice(-48)}`;
  for (let i = 0; i < sample.length; i += 1) {
    h ^= sample.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

let cachedGatewayMetaServer: { timestamp: number; data: Record<string, PaymentGatewayMetaEntry> } | null = null;

app.get('/api/gateway-asset/:id/:kind', async (req, res) => {
  const gwId = String(req.params.id || '').trim();
  const kind = String(req.params.kind || '').trim();
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(gwId) || (kind !== 'icon' && kind !== 'qr')) {
    return res.status(400).end();
  }
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  let gwMeta: Record<string, PaymentGatewayMetaEntry>;
  if (cachedGatewayMetaServer && Date.now() - cachedGatewayMetaServer.timestamp < 5 * 60_000) {
    gwMeta = cachedGatewayMetaServer.data;
  } else {
    gwMeta = await getKvValue<Record<string, PaymentGatewayMetaEntry>>('payment_gateways_meta', {});
    cachedGatewayMetaServer = { timestamp: Date.now(), data: gwMeta && typeof gwMeta === 'object' ? gwMeta : {} };
  }
  const entry = gwMeta[gwId] || gwMeta[gwId.toLowerCase()];
  const rawMedia = typeof (kind === 'icon' ? entry?.iconUrl : entry?.qrImageUrl) === 'string'
    ? String(kind === 'icon' ? entry.iconUrl : entry.qrImageUrl).trim()
    : '';

  const dataUrlMatch = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(rawMedia);
  if (dataUrlMatch) {
    try {
      const mime = dataUrlMatch[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : dataUrlMatch[1].toLowerCase();
      const buf = Buffer.from(dataUrlMatch[2].replace(/\s+/g, ''), 'base64');
      if (buf.length > 0 && buf.length <= 4 * 1024 * 1024) {
        res.setHeader('Content-Type', mime);
        res.setHeader('Cache-Control', req.query.v ? 'public, max-age=86400, immutable' : 'public, max-age=600');
        return res.status(200).send(buf);
      }
    } catch {
      // ignore
    }
  }
  if (rawMedia.startsWith('https://') && isSafeExternalHttpsUrl(rawMedia)) {
    res.setHeader('Cache-Control', 'public, max-age=600');
    return res.redirect(302, rawMedia);
  }
  return res.status(404).end();
});

async function loadLatestBrandCmsForManifest(): Promise<{
  platformName: string;
  appShortName: string;
  siteLogoUrl: string;
}> {
  let platformName = 'alisim';
  let appShortName = 'alisim';
  let siteLogoUrl = './pwa-192x192.png';
  try {
    const rows = await supabaseSelect<any>('app_settings', '?id=eq.global_config&select=cms_payload&limit=1');
    const cms = rows[0]?.cms_payload;
    if (cms && typeof cms === 'object') {
      if (typeof cms.platformName === 'string' && cms.platformName.trim()) {
        platformName = cms.platformName.trim().slice(0, 80);
      }
      if (typeof cms.appShortName === 'string' && cms.appShortName.trim()) {
        appShortName = cms.appShortName.trim().slice(0, 32);
      } else {
        appShortName = platformName.slice(0, 24);
      }
      if (typeof cms.siteLogoUrl === 'string' && cms.siteLogoUrl.trim()) {
        siteLogoUrl = cms.siteLogoUrl.trim();
      }
    }
  } catch {
    // Use defaults
  }
  return { platformName, appShortName, siteLogoUrl };
}

// Dynamic brand icon endpoint so Admin CMS uploaded logo is served as a real HTTP image for PWA manifests
app.get('/api/brand-icon.png', async (req, res) => {
  const sizeParam = String(req.query.size || '512');
  const brand = await loadLatestBrandCmsForManifest();
  const logo = brand.siteLogoUrl || '';
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const dataUrlMatch = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(logo);
  if (dataUrlMatch) {
    try {
      const mime = dataUrlMatch[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : dataUrlMatch[1].toLowerCase();
      const buf = Buffer.from(dataUrlMatch[2].replace(/\s+/g, ''), 'base64');
      if (buf.length > 0 && buf.length <= 4 * 1024 * 1024) {
        res.setHeader('Content-Type', mime);
        res.setHeader('Cache-Control', req.query.v ? 'public, max-age=86400, immutable' : 'public, max-age=300');
        return res.status(200).send(buf);
      }
    } catch {
      // Fallback to static icon
    }
  }

  if (logo.startsWith('https://') && isSafeExternalHttpsUrl(logo)) {
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.redirect(302, logo);
  }

  const fileName = sizeParam === '192' ? 'pwa-192x192.png' : 'pwa-512x512.png';
  const candidatePath = path.join(process.cwd(), 'public', fileName);
  if (fs.existsSync(candidatePath)) {
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.sendFile(candidatePath);
  }
  return res.status(404).end();
});

// Hosted compressed Big-Picture images for Web Push notifications (keeps Web Push JSON payload well under 4KB)
async function storePushNotificationImageServer(
  rawDataUrl: string
): Promise<{ id: string; mime: string; sizeBytes: number } | null> {
  const match = /^data:(image\/(?:webp|jpeg|jpg|png));base64,([A-Za-z0-9+/=\s]+)$/i.exec(
    rawDataUrl.trim()
  );
  if (!match) return null;
  const mime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const base64Clean = match[2].replace(/\s+/g, '');
  const buf = Buffer.from(base64Clean, 'base64');
  if (buf.length === 0 || buf.length > 380 * 1024) return null;

  const id = `pm_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  await setKvValue(`push_media::${id}`, {
    mime,
    base64: base64Clean,
    createdAt: Date.now(),
  });
  const index = await getKvValue<string[]>('push_media_index', []);
  const nextIndex = [id, ...(Array.isArray(index) ? index.filter((x) => x !== id) : [])];
  if (nextIndex.length > 25) {
    const staleIds = nextIndex.slice(25);
    await Promise.all(staleIds.map((oldId) => setKvValue(`push_media::${oldId}`, null).catch(() => {})));
  }
  await setKvValue('push_media_index', nextIndex.slice(0, 25));
  return { id, mime, sizeBytes: buf.length };
}

app.get('/api/push/image/:id', async (req, res) => {
  const rawId = String(req.params.id || '').trim();
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (!/^[a-z0-9_-]{8,48}$/.test(rawId)) {
    return res.status(400).end();
  }
  const media = await getKvValue<{ mime?: string; base64?: string } | null>(
    `push_media::${rawId}`,
    null
  );
  if (!media || !media.base64 || !media.mime) {
    return res.status(404).end();
  }
  const allowedMimes = new Set(['image/webp', 'image/jpeg', 'image/png']);
  if (!allowedMimes.has(media.mime)) {
    return res.status(404).end();
  }
  try {
    const buf = Buffer.from(media.base64, 'base64');
    if (buf.length === 0 || buf.length > 420 * 1024) {
      return res.status(404).end();
    }
    res.setHeader('Content-Type', media.mime);
    res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    return res.status(200).send(buf);
  } catch {
    return res.status(404).end();
  }
});

// Dynamic PWA Web App Manifest synced live with Admin CMS logo & platform name
app.get('/api/manifest.webmanifest', async (req, res) => {
  const brand = await loadLatestBrandCmsForManifest();
  const rawOrigin = String(req.query.origin || '').trim();
  const rawBase = String(req.query.base || '/').trim();

  let safeOrigin = '';
  try {
    if (rawOrigin) {
      const parsed = new URL(rawOrigin);
      if (parsed.protocol === 'https:' || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
        safeOrigin = parsed.origin;
      }
    }
  } catch {
    safeOrigin = '';
  }

  const safeBase = /^\/[A-Za-z0-9._\-/]*\/$/.test(rawBase) ? rawBase : '/';
  const startUrl = safeOrigin ? `${safeOrigin}${safeBase}` : '/';
  const scopeUrl = safeOrigin ? `${safeOrigin}${safeBase}` : '/';

  const hasCustomLogo =
    brand.siteLogoUrl.startsWith('data:image/') ||
    (brand.siteLogoUrl.startsWith('https://') && isSafeExternalHttpsUrl(brand.siteLogoUrl));

  let logoHash = 0;
  const sig = `${brand.platformName}|${brand.appShortName}|${brand.siteLogoUrl.slice(0, 80)}|${brand.siteLogoUrl.length}`;
  for (let i = 0; i < sig.length; i += 1) {
    logoHash = (logoHash * 31 + sig.charCodeAt(i)) >>> 0;
  }
  const v = logoHash.toString(36);

  const apiPrefix = safeOrigin || '';
  const icon192 = hasCustomLogo
    ? `${apiPrefix}/api/brand-icon.png?size=192&v=${v}`
    : `${safeOrigin ? `${safeOrigin}${safeBase}` : '/'}pwa-192x192.png?v=6`;
  const iconMaskable192 = hasCustomLogo
    ? `${apiPrefix}/api/brand-icon.png?size=192&maskable=1&v=${v}`
    : `${safeOrigin ? `${safeOrigin}${safeBase}` : '/'}pwa-maskable-192x192.png?v=6`;
  const icon512 = hasCustomLogo
    ? `${apiPrefix}/api/brand-icon.png?size=512&v=${v}`
    : `${safeOrigin ? `${safeOrigin}${safeBase}` : '/'}pwa-512x512.png?v=6`;
  const iconMaskable512 = hasCustomLogo
    ? `${apiPrefix}/api/brand-icon.png?size=512&maskable=1&v=${v}`
    : `${safeOrigin ? `${safeOrigin}${safeBase}` : '/'}pwa-maskable-512x512.png?v=6`;

  const manifest = {
    id: startUrl,
    name: `${brand.platformName} — منصة الأرقام الافتراضية وشرائح eSIM`,
    short_name: brand.appShortName || brand.platformName || 'alisim',
    description: `منصة ${brand.platformName} الاحترافية لشرائح البيانات الإلكترونية eSIM وأرقام التفعيل الفورية SMS.`,
    theme_color: '#0A2458',
    background_color: '#0A2458',
    display: 'standalone',
    orientation: 'portrait',
    dir: 'rtl',
    lang: 'ar',
    start_url: startUrl,
    scope: scopeUrl,
    icons: [
      { src: icon192, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: iconMaskable192, sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: icon512, sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: iconMaskable512, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };

  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, max-age=0');
  return res.status(200).send(JSON.stringify(manifest));
});

app.get('/api/bootstrap', async (req, res) => {
  const authUser = await resolveAuthUserFromRequest(req);
  const isStaff = Boolean(authUser && (authUser.role === 'ADMIN' || authUser.role === 'MODERATOR'));
  const [ , syncStatus, dynamicCountries, dbSnap] = await Promise.all([
    checkSupabaseHealth(),
    isStaff
      ? syncProviderBalance()
      : Promise.resolve({ isLive: Boolean(serverConfig.grizzlyApiKey.trim()), balanceRub: null as number | null, error: undefined }),
    fetchDynamicCountries(),
    loadLiveSnapshotFromSupabase(authUser),
  ]);
  const balanceUsd =
    syncStatus.balanceRub !== null
      ? Number(syncStatus.balanceRub.toFixed(2))
      : null;

  const liveWalletUsd = authUser ? dbSnap.walletUsd : 0;

  res.json({
    walletUsd: liveWalletUsd,
    walletSyp: Math.round(liveWalletUsd * serverConfig.usdToSypRate),
    countries: dynamicCountries,
    cmsConfig: dbSnap.cmsConfig,
    paymentGateways: dbSnap.paymentGateways,
    pricingOverrides: dbSnap.pricingOverrides,
    customESimPlans: dbSnap.customESimPlans,
    topUpRequests: dbSnap.topUpRequests,
    managedUsers: dbSnap.managedUsers,
    activityLogs: dbSnap.activityLogs,
    lpaInventory: dbSnap.lpaInventory,
    pinnedCountries: dbSnap.pinnedCountries,
    pinnedServices: dbSnap.pinnedServices,
    notifications: dbSnap.userNotifications,
    settings: {
      hasApiKey: Boolean(serverConfig.grizzlyApiKey.trim()),
      maskedApiKey: maskKey(serverConfig.grizzlyApiKey.trim()),
      hasSyriaTodayKey: Boolean(serverConfig.syriaTodayApiKey.trim()),
      isLiveMode: syncStatus.isLive,
      apiStatusError: syncStatus.error || null,
      providerBalanceRub: syncStatus.balanceRub,
      providerBalanceUsd: balanceUsd,
      staticCryptoWalletTrx: cachedStaticWalletTrx,
      lastSyncAt: Date.now(),
      smsMarkupPercent: serverConfig.smsMarkupPercent,
      esimMarkupPercent: serverConfig.esimMarkupPercent,
      usdToSypRate: serverConfig.usdToSypRate,
      usdToTryRate: serverConfig.usdToTryRate,
      rubToUsdRate: serverConfig.rubToUsdRate,
      syriatelMerchantCode: serverConfig.syriatelMerchantCode,
      syriatelMerchantName: serverConfig.syriatelMerchantName,
      shamcashWalletAddress: serverConfig.shamcashWalletAddress,
      shamcashAccountHolder: serverConfig.shamcashAccountHolder,
      binancePayId: serverConfig.binancePayId,
      binanceUsdtTrc20: serverConfig.binanceUsdtTrc20,
      binanceUsdtBep20: serverConfig.binanceUsdtBep20,
      hasBinanceApiKeys: Boolean(
        process.env.BINANCE_API_KEY?.trim() && process.env.BINANCE_API_SECRET?.trim()
      ),
      hasGoogleOAuth: Boolean(
        process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim()
      ),
      hasSupabaseConfig: supabaseHealthState.configured,
      supabaseTablesReady: supabaseHealthState.tablesReady,
      supabaseStatusMessage: supabaseHealthState.message,
      autoVerifyPayments: serverConfig.autoVerifyPayments,
      lowProviderBalanceThresholdUsd: serverConfig.lowProviderBalanceThresholdUsd,
      isProviderBalanceLow:
        balanceUsd !== null && balanceUsd < serverConfig.lowProviderBalanceThresholdUsd,
      hasGrizzlyEsimSession: Boolean(dbSnap.grizzlyEsimSession && (dbSnap.grizzlyEsimSession.accessToken || dbSnap.grizzlyEsimSession.refreshToken)),
      grizzlyEsimSessionMode:
        dbSnap.grizzlyEsimSession && dbSnap.grizzlyEsimSession.refreshToken
          ? 'AUTO_REFRESH'
          : dbSnap.grizzlyEsimSession && dbSnap.grizzlyEsimSession.accessToken
          ? 'TOKEN_ONLY'
          : 'DISCONNECTED',
      grizzlyEsimLastError: isStaff ? dbSnap.grizzlyEsimSession?.lastError || null : null,
      grizzlyEsimLastSyncAt: isStaff ? dbSnap.grizzlyEsimSession?.lastSyncAt || null : null,
      grizzlyEsimAccountLabel: isStaff ? dbSnap.grizzlyEsimSession?.accountLabel || null : null,
      grizzlyEsimBalanceUsd: isStaff ? dbSnap.grizzlyEsimSession?.balanceUsd ?? null : null,
    },
    activeSmsOrders: dbSnap.smsOrdersFromDb,
    activeESimOrders: dbSnap.esimOrdersFromDb,
    activeDigitalOrders: !authUser
      ? []
      : (dbSnap.digitalOrdersRaw || [])
          .filter((o: any) => isStaff || String(o?.userId || '') === String(authUser.id))
          .map((o: any) => {
            if (isStaff) return o;
            const { providerName: _omit, ...safeOrder } = o;
            return safeOrder;
          }),
    digitalStoreConfig: dbSnap.digitalStoreConfig,
    digitalCustomSections: (dbSnap.digitalCustomSectionsRaw || []).filter((s: any) => s.isEnabled !== false),
    ...(isStaff
      ? { digitalProviders: (dbSnap.digitalProvidersRaw || []).map(toDigitalProviderView) }
      : {}),
    paymentHistory: dbSnap.paymentHistoryFromDb,
    serverNowMs: Date.now(),
  });
});

// Get SMS Catalog with automatic multi-tier pricing (getPricesV3 + getPricesV2)
app.get('/api/grizzly/sms/catalog', async (req, res) => {
  const countryId = String(req.query.country || '16');
  const queryCountry = countryId === 'any' ? '0' : countryId;
  const reqUser = await resolveAuthUserFromRequest(req);
  const resellerDiscountPct =
    reqUser && reqUser.role === 'RESELLER'
      ? Math.max(0, Math.min(40, Number(reqUser.resellerDiscountPercent || resellerConfig.silverDiscountPercent)))
      : 0;

  const applyResellerToCatalog = (cat: { countryId: string; sourceMode: string; services: any[] }) => {
    if (resellerDiscountPct <= 0) return cat;
    const factor = 1 - resellerDiscountPct / 100;
    return {
      ...cat,
      resellerDiscountPercent: resellerDiscountPct,
      services: cat.services.map((svc) => {
        const discountedTiers = Array.isArray(svc.priceTiers)
          ? svc.priceTiers.map((tier: any) => {
              const rawDisc = tier.finalPriceUsd * factor;
              const fUsd = Number(Math.max(0.01, rawDisc).toFixed(rawDisc > 0 && rawDisc < 0.1 ? 3 : 2));
              return {
                ...tier,
                finalPriceUsd: fUsd,
                finalPriceSyp: Math.ceil((fUsd * serverConfig.usdToSypRate) / 100) * 100,
              };
            })
          : svc.priceTiers;
        const lowest = discountedTiers?.[0];
        const rawSvcDisc = svc.finalPriceUsd * factor;
        const fallbackUsd = Number(Math.max(0.01, rawSvcDisc).toFixed(rawSvcDisc > 0 && rawSvcDisc < 0.1 ? 3 : 2));
        return {
          ...svc,
          finalPriceUsd: lowest ? lowest.finalPriceUsd : fallbackUsd,
          finalPriceSyp: lowest
            ? lowest.finalPriceSyp
            : Math.ceil((fallbackUsd * serverConfig.usdToSypRate) / 100) * 100,
          priceTiers: discountedTiers,
        };
      }),
    };
  };

  const cacheKey = `${countryId}_${serverConfig.grizzlyApiKey}_${serverConfig.smsMarkupPercent}_${serverConfig.usdToSypRate}`;
  const cached = pricesCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < 15000) {
    return res.json(applyResellerToCatalog(cached.data));
  }

  let livePricesObj: Record<string, { cost: number; count: number; rawTiers?: { providerId: string; count: number; priceRub: number }[] }> | null = null;
  const sourceMode: 'LIVE_GRIZZLY_API' = 'LIVE_GRIZZLY_API';

  if (serverConfig.grizzlyApiKey.trim()) {
    try {
      const raw = await callGrizzlyApi({ action: 'getPricesV3', country: queryCountry });
      const parsed = JSON.parse(raw);
      const countryMap = parsed[queryCountry] || parsed;
      if (countryMap && typeof countryMap === 'object') {
        livePricesObj = {};
        for (const [serviceCode, val] of Object.entries(countryMap)) {
          if (val && typeof val === 'object') {
            const vObj = val as any;
            const cost = Number(vObj.price ?? vObj.cost ?? 0);
            const count = Number(vObj.count ?? 0);
            const byPrice = new Map<string, { providerId: string; count: number; priceRub: number }>();
            // Always anchor Tier 0 to Grizzly's official headline market price with open provider routing ('direct')
            // so we never trap buyers inside a throttled sub-market phantom provider that returns NO_NUMBERS.
            if (cost > 0) {
              const basePriceKey = Number(cost.toFixed(4)).toFixed(4);
              byPrice.set(basePriceKey, {
                providerId: 'direct',
                count,
                priceRub: Number(cost.toFixed(4)),
              });
            }
            if (vObj.providers && typeof vObj.providers === 'object') {
              for (const [pId, pData] of Object.entries(vObj.providers)) {
                const pd = pData as any;
                const pPrices = Array.isArray(pd.price) ? pd.price.map(Number) : [Number(pd.price || cost)];
                const pCount = Number(pd.count || 0);
                if (pCount <= 0) continue;
                for (const pr of pPrices) {
                  // Ignore phantom sub-market prices strictly below Grizzly's official market price
                  if (pr > 0 && (cost <= 0 || pr >= cost * 0.995)) {
                    const priceKey = Number(pr.toFixed(4)).toFixed(4);
                    const existing = byPrice.get(priceKey);
                    if (!existing) {
                      byPrice.set(priceKey, {
                        providerId: 'direct',
                        count: pCount,
                        priceRub: Number(pr.toFixed(4)),
                      });
                    } else if (existing.providerId !== 'direct') {
                      existing.count += pCount;
                    }
                  }
                }
              }
            }
            const rawTiers = Array.from(byPrice.values()).sort((a, b) => a.priceRub - b.priceRub);
            if (cost > 0 && count > 0) {
              livePricesObj[serviceCode] = { cost, count, rawTiers };
            }
          }
        }
      }
    } catch {
      try {
        const raw = await callGrizzlyApi({ action: 'getPrices', country: queryCountry });
        const parsed = JSON.parse(raw);
        const countryMap = parsed[queryCountry] || parsed;
        if (countryMap && typeof countryMap === 'object') {
          livePricesObj = {};
          for (const [serviceCode, val] of Object.entries(countryMap)) {
            if (val && typeof val === 'object') {
              const vObj = val as any;
              const cost = Number(vObj.cost ?? 0);
              const count = Number(vObj.count ?? 0);
              if (cost > 0 && count > 0) {
                livePricesObj[serviceCode] = { cost, count };
              }
            }
          }
        }
      } catch {
        // Production Mode: never synthesize fake prices on upstream error
      }
    }
  }

  // Production Mode: return empty list if live provider is unreachable or has zero stock
  if (!livePricesObj || Object.keys(livePricesObj).length === 0) {
    return res.json({
      countryId,
      sourceMode,
      services: [],
      error: serverConfig.grizzlyApiKey.trim()
        ? 'لا تتوفر أرقام حية لهذه الدولة في الوقت الحالي.'
        : 'مفتاح مزود الأرقام (GRIZZLY_API_KEY) غير مضبوط على الخادم.',
    });
  }

  const [liveServicesMap, settingsRows, pricingRows] = await Promise.all([
    fetchLiveGrizzlyServicesMap(),
    supabaseSelect<any>('app_settings', '?id=eq.global_config&limit=1'),
    supabaseSelect<any>('pricing_overrides', '?select=*'),
  ]);
  const appRow = settingsRows[0] || null;
  if (appRow) {
    if (Number.isFinite(Number(appRow.sms_markup_percent))) {
      serverConfig.smsMarkupPercent = Number(appRow.sms_markup_percent);
    }
    if (Number.isFinite(Number(appRow.usd_to_syp_rate)) && Number(appRow.usd_to_syp_rate) > 100) {
      serverConfig.usdToSypRate = Number(appRow.usd_to_syp_rate);
    }
  }
  const countryRule = pricingRows.find(
    (r: any) => r.target_type === 'country' && String(r.target_code) === String(countryId)
  );
  const markupFactor = 1 + serverConfig.smsMarkupPercent / 100;

  const allServiceCodes = Object.keys(livePricesObj)
    .filter((code) => {
      const svcRule = pricingRows.find(
        (r: any) => r.target_type === 'service' && String(r.target_code).toLowerCase() === code.toLowerCase()
      );
      return !svcRule?.is_hidden && !countryRule?.is_hidden;
    })
    .sort((a, b) => {
      const rankA = liveServicesMap.get(a)?.rank ?? 999999;
      const rankB = liveServicesMap.get(b)?.rank ?? 999999;
      return rankA - rankB;
    });

  // Read already-cached authentic GrizzlySMS delivery rates synchronously (0ms) and warm missing ones in background without blocking
  const priorityForDelivery = allServiceCodes
    .filter((code) => {
      const m = liveServicesMap.get(code);
      return Boolean(m?.grizzlyInternalId && livePricesObj![code]?.count > 0);
    })
    .slice(0, 18);

  const deliveryByServiceCode = new Map<string, GrizzlyCountryDeliveryEntry | undefined>();
  const missingDeliveryIds: number[] = [];
  for (const code of priorityForDelivery) {
    const internalId = liveServicesMap.get(code)?.grizzlyInternalId;
    if (!internalId) continue;
    const cachedDeliv = cachedGrizzlyDeliveryByServiceId.get(internalId);
    if (cachedDeliv && Date.now() - cachedDeliv.timestamp < 120_000) {
      deliveryByServiceCode.set(code, cachedDeliv.byCountry.get(String(countryId)));
    } else {
      if (cachedDeliv) {
        deliveryByServiceCode.set(code, cachedDeliv.byCountry.get(String(countryId)));
      }
      missingDeliveryIds.push(internalId);
    }
  }
  if (missingDeliveryIds.length > 0) {
    void Promise.allSettled(missingDeliveryIds.map((id) => fetchGrizzlyDeliveryByServiceId(id)));
  }

  const services = allServiceCodes.map((code) => {
    const meta = liveServicesMap.get(code) || {
      code,
      grizzlyInternalId: undefined,
      nameAr: code.toUpperCase(),
      nameEn: code.toUpperCase(),
      nameTr: code.toUpperCase(),
      iconUrl: undefined,
      category: 'other' as const,
      rank: 999999,
    };
    const svcRule = pricingRows.find(
      (r: any) => r.target_type === 'service' && String(r.target_code).toLowerCase() === code.toLowerCase()
    );
    const liveItem = livePricesObj![code];
    const baseCostUsdOrigin = liveItem.cost;
    const count = liveItem.count;
    const realDeliveryEntry = deliveryByServiceCode.get(code);

    const calcTier = (
      rawCostUsd: number,
      providerId: string,
      labelAr: string,
      deliveryRate: number | null,
      tierCount: number
    ) => {
      const bUsd = Number(rawCostUsd.toFixed(4));
      let rawFinalUsd = bUsd * markupFactor;
      if (svcRule && svcRule.fixed_price_usd != null && Number(svcRule.fixed_price_usd) > 0) {
        rawFinalUsd = Number(svcRule.fixed_price_usd);
      } else if (svcRule && svcRule.custom_markup_percent != null) {
        rawFinalUsd = bUsd * (1 + Number(svcRule.custom_markup_percent) / 100);
      } else if (countryRule && countryRule.fixed_price_usd != null && Number(countryRule.fixed_price_usd) > 0) {
        rawFinalUsd = Number(countryRule.fixed_price_usd);
      } else if (countryRule && countryRule.custom_markup_percent != null) {
        rawFinalUsd = bUsd * (1 + Number(countryRule.custom_markup_percent) / 100);
      }
      const fUsd = Number(Math.max(0.01, rawFinalUsd).toFixed(rawFinalUsd > 0 && rawFinalUsd < 0.1 ? 3 : 2));
      const fSyp = Math.ceil((fUsd * serverConfig.usdToSypRate) / 100) * 100;
      return {
        providerId,
        providerLabelAr: labelAr,
        deliveryRate,
        count: Math.max(1, tierCount),
        baseCostRub: bUsd,
        baseCostUsd: bUsd,
        finalPriceUsd: fUsd,
        finalPriceSyp: fSyp,
      };
    };

    let priceTiers = [];
    if (liveItem.rawTiers && liveItem.rawTiers.length > 0) {
      const sorted = [...liveItem.rawTiers].sort((a, b) => a.priceRub - b.priceRub);
      const rawCalculated = sorted.map((t) =>
        calcTier(
          t.priceRub,
          t.providerId,
          '',
          matchRealGrizzlyTierDelivery(realDeliveryEntry, t.providerId, t.priceRub),
          t.count || count
        )
      );
      const byFinalUsd = new Map<string, any>();
      for (const tier of rawCalculated) {
        const key = tier.finalPriceUsd.toFixed(4);
        const existing = byFinalUsd.get(key);
        if (!existing) {
          byFinalUsd.set(key, { ...tier });
        } else {
          existing.count += tier.count;
          if (tier.deliveryRate !== null && (existing.deliveryRate === null || tier.deliveryRate > existing.deliveryRate)) {
            existing.deliveryRate = tier.deliveryRate;
          }
        }
      }
      const uniqueFinalTiers = Array.from(byFinalUsd.values()).sort(
        (a, b) => a.finalPriceUsd - b.finalPriceUsd
      );
      priceTiers = uniqueFinalTiers.map((t, idx) => {
        const tierLabel =
          uniqueFinalTiers.length === 1
            ? 'الفئة السعرية 1 (السعر الأساسي)'
            : idx === 0
            ? 'الفئة السعرية 1 (السعر الأدنى)'
            : idx === uniqueFinalTiers.length - 1
            ? `الفئة السعرية ${idx + 1} (أولوية وصول قصوى)`
            : `الفئة السعرية ${idx + 1}`;
        return {
          ...t,
          providerLabelAr: tierLabel,
        };
      });
    } else {
      const singleRate = matchRealGrizzlyTierDelivery(realDeliveryEntry, 'direct', baseCostUsdOrigin);
      priceTiers = [calcTier(baseCostUsdOrigin, 'direct', 'الفئة السعرية 1 (السعر الأساسي)', singleRate, count)];
    }

    const lowestTier = priceTiers[0];
    const tierRealRates = priceTiers
      .map((t: any) => t.deliveryRate)
      .filter((r: unknown): r is number => typeof r === 'number' && r > 0);
    const authenticRate =
      tierRealRates.length > 0
        ? Math.max(...tierRealRates)
        : realDeliveryEntry?.bestDelivery ?? null;
    const authenticBadge: 'excellent' | 'good' | 'moderate' | undefined =
      authenticRate === null
        ? undefined
        : authenticRate >= 40
        ? 'excellent'
        : authenticRate >= 15
        ? 'good'
        : 'moderate';

    return {
      code,
      nameAr: meta.nameAr,
      nameEn: meta.nameEn,
      nameTr: meta.nameTr,
      iconUrl: meta.iconUrl,
      category: meta.category,
      count,
      baseCostRub: lowestTier.baseCostRub,
      baseCostUsd: lowestTier.baseCostUsd,
      finalPriceUsd: lowestTier.finalPriceUsd,
      finalPriceSyp: lowestTier.finalPriceSyp,
      priceTiers,
      successRate: authenticRate,
      successBadge: authenticBadge,
      successSampleCount: 0,
      deliverySource: 'LIVE_GRIZZLY_API' as const,
    };
  });

  const payload = {
    countryId,
    sourceMode,
    services,
  };

  pricesCache.set(cacheKey, { timestamp: Date.now(), data: payload });
  res.json(applyResellerToCatalog(payload));
});

app.get('/api/grizzly/service-delivery', async (req, res) => {
  const countryId = String(req.query.countryId || '').trim();
  const serviceCode = String(req.query.serviceCode || '').trim();
  if (!countryId || !serviceCode) {
    return res.status(400).json({ error: 'countryId and serviceCode are required' });
  }
  const liveServicesMap = await fetchLiveGrizzlyServicesMap();
  const meta = liveServicesMap.get(serviceCode);
  if (!meta?.grizzlyInternalId) {
    return res.json({ countryId, serviceCode, successRate: null, tiers: [] });
  }
  const byCountry = await fetchGrizzlyDeliveryByServiceId(meta.grizzlyInternalId);
  const entry = byCountry.get(countryId);
  return res.json({
    countryId,
    serviceCode,
    successRate: entry?.bestDelivery ?? null,
    countryDelivery: entry?.countryDelivery ?? null,
    tiers: entry?.tiers || [],
  });
});

// Buy SMS Number supporting tier price selection and maxPrice upgrading
app.post('/api/grizzly/sms/buy', async (req, res) => {
  const buyer = await resolveAuthUserFromRequest(req);
  if (!buyer) {
    return res.status(401).json({
      error: 'يرجى تسجيل الدخول أولاً لشراء رقم تفعيل حي.',
      code: 'AUTH_REQUIRED',
    });
  }
  const restriction = checkUserRestriction(buyer);
  if (restriction.blocked) {
    return res.status(403).json({ error: restriction.error, code: 'ACCOUNT_RESTRICTED' });
  }

  const {
    countryId,
    serviceCode,
    useV2 = true,
    selectedTierPriceUsd,
    selectedTierPriceRub,
    maxPrice,
    minPrice,
    providerIds,
    exceptProviderIds,
    phoneException,
  } = req.body;

  const [liveCountries, liveServicesMap] = await Promise.all([
    fetchDynamicCountries(),
    fetchLiveGrizzlyServicesMap(),
  ]);
  const country = liveCountries.find((c) => c.id === String(countryId)) || liveCountries[0] || {
    id: String(countryId || '16'),
    nameAr: String(countryId || '16'),
    nameEn: String(countryId || '16'),
    nameTr: String(countryId || '16'),
    iso2: 'un',
    dialCode: '',
    region: 'europe' as const,
  };
  const serviceMeta = liveServicesMap.get(String(serviceCode)) || {
    code: String(serviceCode),
    nameAr: String(serviceCode).toUpperCase(),
    nameEn: String(serviceCode).toUpperCase(),
    nameTr: String(serviceCode).toUpperCase(),
    category: 'other' as const,
    rank: 999999,
  };

  const markupFactor = 1 + serverConfig.smsMarkupPercent / 100;
  const baseCostRub = Number(selectedTierPriceRub || 0);
  const baseCostUsd = baseCostRub;
  const rawPriceUsd = selectedTierPriceUsd
    ? Number(selectedTierPriceUsd)
    : Math.max(0.01, baseCostUsd * markupFactor);
  let finalPriceUsd = Number(rawPriceUsd.toFixed(rawPriceUsd > 0 && rawPriceUsd < 0.1 ? 3 : 2));
  if (buyer.role === 'RESELLER' && buyer.resellerDiscountPercent && !selectedTierPriceUsd) {
    const disc = Math.max(baseCostUsd * 1.03, finalPriceUsd * (1 - buyer.resellerDiscountPercent / 100));
    finalPriceUsd = Number(disc.toFixed(disc > 0 && disc < 0.1 ? 3 : 2));
  }
  const finalPriceSyp = Math.ceil((finalPriceUsd * serverConfig.usdToSypRate) / 100) * 100;

  let liveBalanceUsd = Number(buyer.balanceUsd || 0);
  const walletRows = await supabaseSelect<any>(
    'user_wallets',
    `?user_id=eq.${encodeURIComponent(buyer.id)}&select=balance_usd&limit=1`
  );
  if (walletRows && walletRows.length > 0) {
    liveBalanceUsd = Number(walletRows[0].balance_usd || 0);
    buyer.balanceUsd = liveBalanceUsd;
  }

  if (liveBalanceUsd < finalPriceUsd) {
    return res.status(400).json({
      error: `رصيد المحفظة غير كافٍ لإتمام الشراء (رصيدك الحالي $${liveBalanceUsd.toFixed(2)}). يرجى شحن الرصيد أولاً.`,
      code: 'NO_WALLET_BALANCE',
    });
  }

  let activationId = '';
  let phoneNumber = '';
  let isLiveApi = false;
  let canGetAnotherSms = false;
  let activationCostOrigin = baseCostRub;
  let currencyIso = 840;
  const purchaseTimeMs = Date.now();
  // Mirror GrizzlySMS upstream's exact 120s default cancel timer (no artificial price inflation)
  let cancelLockSec = MIN_SMS_CANCEL_LOCK_SEC;
  let cancelAvailableAtMs = purchaseTimeMs + cancelLockSec * 1000;
  let orderCreatedAtMs = purchaseTimeMs;

  if (serverConfig.grizzlyApiKey.trim()) {
    try {
      const apiParams: Record<string, string> = {
        action: useV2 ? 'getNumberV2' : 'getNumber',
        service: String(serviceCode).trim(),
        country: country.id === 'any' ? 'any' : String(country.id).trim(),
      };
      const numericMax = Number(maxPrice || 0);
      const numericTierBase = Number(selectedTierPriceRub || 0);
      const effectiveMaxPrice =
        numericMax > 0
          ? numericMax
          : numericTierBase > 0
          ? Number((numericTierBase * 1.08).toFixed(4))
          : 0;
      if (effectiveMaxPrice > 0) {
        apiParams.maxPrice = String(effectiveMaxPrice);
      }
      if (minPrice) apiParams.minPrice = String(minPrice);
      // Only forward providerIds if a single clean numeric provider ID was explicitly specified
      const cleanProviderId =
        providerIds && /^\d+$/.test(String(providerIds).trim()) ? String(providerIds).trim() : '';
      if (cleanProviderId) apiParams.providerIds = cleanProviderId;
      if (exceptProviderIds) apiParams.exceptProviderIds = String(exceptProviderIds);
      if (phoneException) apiParams.phoneException = String(phoneException);

      let apiResp = (await callGrizzlyApi(apiParams)).trim();

      // If locked providerIds returned NO_NUMBERS, immediately retry with open provider routing (same maxPrice)
      if (apiResp === 'NO_NUMBERS' && apiParams.providerIds) {
        const openParams = { ...apiParams };
        delete openParams.providerIds;
        apiResp = (await callGrizzlyApi(openParams)).trim();
      }

      // If getNumberV2 returned WRONG_MAX_PRICE or BAD_ACTION, fall back cleanly to getNumber
      if (
        useV2 &&
        (apiResp.startsWith('WRONG_MAX_PRICE') || apiResp === 'BAD_ACTION')
      ) {
        const fallbackParams: Record<string, string> = {
          action: 'getNumber',
          service: apiParams.service,
          country: apiParams.country,
        };
        if (effectiveMaxPrice > 0) {
          fallbackParams.maxPrice = String(Number((effectiveMaxPrice * 1.05).toFixed(4)));
        }
        apiResp = (await callGrizzlyApi(fallbackParams)).trim();
      }

      if (apiResp.startsWith('{')) {
        const parsed = JSON.parse(apiResp);
        if (parsed.activationId && parsed.phoneNumber) {
          activationId = String(parsed.activationId);
          phoneNumber = String(parsed.phoneNumber).startsWith('+')
            ? String(parsed.phoneNumber)
            : `+${parsed.phoneNumber}`;
          activationCostOrigin = Number(parsed.activationCost || baseCostRub);
          currencyIso = Number(parsed.currency || 840);
          canGetAnotherSms =
            parsed.canGetAnotherSms === true ||
            parsed.canGetAnotherSms === 1 ||
            String(parsed.canGetAnotherSms) === '1' ||
            String(parsed.canGetAnotherSms).toLowerCase() === 'true';
          const parsedCreatedAt = parseGrizzlyTimestampMs(parsed.activationTime, purchaseTimeMs) ?? purchaseTimeMs;
          orderCreatedAtMs =
            Math.abs(parsedCreatedAt - purchaseTimeMs) <= 5 * 60 * 1000
              ? parsedCreatedAt
              : purchaseTimeMs;
          const win = resolveGrizzlyCancelWindow(parsed, orderCreatedAtMs);
          cancelLockSec = win.cancelLockSec;
          cancelAvailableAtMs = win.cancelAvailableAt;
          isLiveApi = true;
        }
      } else if (apiResp.startsWith('ACCESS_NUMBER:')) {
        const parts = apiResp.split(':');
        activationId = parts[1];
        phoneNumber = parts[2].startsWith('+') ? parts[2] : `+${parts[2]}`;
        cancelLockSec = MIN_SMS_CANCEL_LOCK_SEC;
        cancelAvailableAtMs = purchaseTimeMs + cancelLockSec * 1000;
        isLiveApi = true;
      } else if (apiResp === 'NO_NUMBERS' || apiResp.startsWith('NO_NUMBERS')) {
        return res.status(400).json({
          error: 'لم يتم العثور على رقم متاح بهذا السعر حالياً. اختر فئة سعرية أعلى من القائمة أدناه وحاول مجدداً.',
          code: 'NO_NUMBERS',
        });
      } else if (apiResp === 'NO_BALANCE' || apiResp.startsWith('NO_BALANCE')) {
        return res.status(400).json({
          error: 'الخدمة غير متاحة مؤقتاً لتنفيذ الطلب، يرجى المحاولة بعد قليل أو التواصل مع الدعم.',
          code: 'NO_BALANCE',
        });
      } else if (apiResp === 'BAD_KEY') {
        return res.status(400).json({
          error: 'تعذر إتمام الطلب مؤقتاً بسبب إعدادات التفعيل، يرجى التواصل مع الإدارة.',
          code: 'BAD_KEY',
        });
      } else if (apiResp === 'BAD_SERVICE' || apiResp === 'BAD_COUNTRY') {
        return res.status(400).json({
          error: 'هذا التطبيق أو الدولة غير مدعومين حالياً على الخادم الأساسي. يرجى تحديث القائمة واختيار دولة أخرى.',
          code: apiResp,
        });
      } else if (apiResp.includes('SERVICE_UNAVAILABLE_REGION')) {
        return res.status(400).json({
          error: 'الخدمة غير متاحة مؤقتاً في هذه المنطقة.',
          code: 'REGION_ERROR',
        });
      } else if (apiResp) {
        return res.status(400).json({
          error: 'تعذر إصدار الرقم حالياً. يرجى اختيار فئة سعرية أخرى أو دولة أخرى.',
          code: 'UPSTREAM_ERROR',
        });
      }
    } catch {
      return res.status(500).json({
        error: 'تعذر إتمام الاتصال بخدمة التفعيل حالياً، يرجى المحاولة مجدداً.',
        code: 'UPSTREAM_NETWORK_ERROR',
      });
    }
  }

  if (!activationId || !phoneNumber) {
    return res.status(400).json({
      code: 'UPSTREAM_ACTIVATION_FAILED',
      error: serverConfig.grizzlyApiKey.trim()
        ? 'تعذر إصدار رقم جديد حالياً، يرجى اختيار دولة أو فئة سعرية أخرى والمحاولة مجدداً.'
        : 'خدمة الأرقام قيد الإعداد حالياً على الخادم.',
    });
  }

  const newBuyerBalance = Number(Math.max(0, liveBalanceUsd - finalPriceUsd).toFixed(2));
  buyer.balanceUsd = newBuyerBalance;
  userWalletUsd = newBuyerBalance;
  const nowMs = Date.now();

  const newOrder = {
    id: `SMS-${nowMs.toString().slice(-5)}-${crypto.randomBytes(2).toString('hex')}`,
    userId: buyer.id,
    activationId,
    serviceCode: String(serviceCode),
    serviceNameAr: serviceMeta.nameAr,
    countryId: country.id,
    countryNameAr: country.nameAr,
    iso2: country.iso2,
    phoneNumber,
    priceUsd: finalPriceUsd,
    priceSyp: finalPriceSyp,
    activationCostOrigin,
    currencyIso,
    canGetAnotherSms,
    verificationType: 1,
    status: 'WAITING_SMS',
    smsCode: null,
    fullSmsText: null,
    smsDateTime: null,
    smsHistory: [] as Array<{ code: string; text: string; receivedAt: number }>,
    createdAt: orderCreatedAtMs,
    expiresAt: nowMs + 20 * 60 * 1000,
    cancelLockSec,
    cancelAvailableAt: cancelAvailableAtMs,
    isLiveApi: true,
  };

  activeSmsOrders.unshift(newOrder);
  persistOrdersAndPayments();
  await supabaseSyncSmsOrder(newOrder);
  const smsMeta = await getKvValue<
    Record<
      string,
      {
        canGetAnotherSms?: boolean;
        cancelAvailableAt?: number;
        cancelLockSec?: number;
        smsHistory?: Array<{ code: string; text: string; receivedAt: number }>;
      }
    >
  >('sms_order_meta', {});
  smsMeta[newOrder.id] = {
    canGetAnotherSms: newOrder.canGetAnotherSms,
    cancelAvailableAt: newOrder.cancelAvailableAt,
    cancelLockSec: newOrder.cancelLockSec,
    smsHistory: [],
  };
  await setKvValue('sms_order_meta', smsMeta);
  if (buyer) {
    const owners = await getKvValue<Record<string, string>>('sms_order_owners', {});
    owners[newOrder.id] = buyer.id;
    await setKvValue('sms_order_owners', owners);
    await supabaseSyncWallet(buyer.id, buyer.nameAr, buyer.email, buyer.balanceUsd, buyer.role);
  }
  await supabaseInsertActivityLog(
    'SMS_BUY',
    `شراء رقم تفعيل حي (${serviceMeta.nameAr})`,
    `رقم ${phoneNumber} (${country.nameAr}) بقيمة $${finalPriceUsd.toFixed(2)}`,
    finalPriceUsd,
    0
  );

  const responseWallet = buyer ? buyer.balanceUsd : userWalletUsd;
  res.json({
    order: newOrder,
    walletUsd: responseWallet,
    walletSyp: Math.round(responseWallet * serverConfig.usdToSypRate),
    serverNowMs: Date.now(),
  });
});

function appendUniqueSmsCode(order: any, code: string, text: string) {
  const cleanCode = String(code || '').trim();
  const cleanText = String(text || '').trim();
  if (!cleanCode) return;
  const history: { code: string; text: string; receivedAt: number }[] = Array.isArray(order.smsHistory)
    ? [...order.smsHistory]
    : [];
  const last = history[history.length - 1];
  if (!last || last.code !== cleanCode || (cleanText && last.text !== cleanText)) {
    // If same code got enriched with full text from V2, update latest entry instead of duplicating
    if (last && last.code === cleanCode && Date.now() - last.receivedAt < 15000) {
      history[history.length - 1] = {
        ...last,
        text: cleanText || last.text,
      };
    } else {
      history.push({
        code: cleanCode,
        text: cleanText || `كود التفعيل الخاص بك هو: ${cleanCode}`,
        receivedAt: Date.now(),
      });
    }
  }
  order.smsHistory = history;
}

// Poll active SMS orders using getStatusV2, getStatus, and getActiveActivations cancel state (Authenticated only)
app.get('/api/grizzly/sms/poll', requireAuth, async (req, res) => {
  const caller: AuthRecord = (req as any).authUser;
  const isStaffCaller = caller.role === 'ADMIN' || caller.role === 'MODERATOR';
  const [smsOwners, smsMetaMap] = await Promise.all([
    getKvValue<Record<string, string>>('sms_order_owners', {}),
    getKvValue<
      Record<
        string,
        {
          canGetAnotherSms?: boolean;
          cancelAvailableAt?: number;
          cancelLockSec?: number;
          smsHistory?: Array<{ code: string; text: string; receivedAt: number }>;
        }
      >
    >('sms_order_meta', {}),
  ]);
  let smsMetaDirty = false;
  const waitingOrders = activeSmsOrders.filter(
    (o) =>
      o.isLiveApi &&
      ['WAITING_SMS', 'READY_SENT', 'WAIT_RETRY', 'WAIT_RESEND'].includes(o.status) &&
      Date.now() < o.expiresAt
  );

  // Hydrate saved meta & resolve orders to poll in parallel
  const ordersToPoll: typeof activeSmsOrders = [];
  for (const order of activeSmsOrders) {
    const savedMeta = smsMetaMap[order.id];
    if (savedMeta?.smsHistory && Array.isArray(savedMeta.smsHistory) && savedMeta.smsHistory.length > 0) {
      for (const h of savedMeta.smsHistory) {
        if (h?.code) appendUniqueSmsCode(order, h.code, h.text || '');
      }
    }
    if (typeof savedMeta?.cancelAvailableAt === 'number' && savedMeta.cancelAvailableAt > Number(order.cancelAvailableAt || 0)) {
      order.cancelAvailableAt = savedMeta.cancelAvailableAt;
    }

    const canKeepPolling =
      ['WAITING_SMS', 'READY_SENT', 'WAIT_RETRY', 'WAIT_RESEND'].includes(order.status) ||
      (order.status === 'SMS_RECEIVED' && order.canGetAnotherSms !== false && Date.now() < order.expiresAt);
    if (!canKeepPolling) continue;

    if (Date.now() > order.expiresAt) {
      if (order.status !== 'SMS_RECEIVED') {
        order.status = 'EXPIRED';
        userWalletUsd = Number((userWalletUsd + order.priceUsd).toFixed(2));
        recordOtpOutcome(order.countryId, order.serviceCode, 'failed');
      } else {
        order.status = 'COMPLETED';
      }
      continue;
    }

    if (order.isLiveApi && serverConfig.grizzlyApiKey.trim()) {
      ordersToPoll.push(order);
    }
  }

  const [liveActs] = await Promise.all([
    waitingOrders.length > 0 && serverConfig.grizzlyApiKey.trim()
      ? fetchGrizzlyActiveActivations(false)
      : Promise.resolve([]),
    Promise.allSettled(
      ordersToPoll.map(async (order) => {
        try {
          const statusText = await callGrizzlyApi({
            action: 'getStatus',
            id: order.activationId,
          });
          if (statusText.startsWith('STATUS_OK:')) {
            let code = statusText.replace('STATUS_OK:', '').trim();
            let fullText = `كود التفعيل الخاص بك لخدمة ${order.serviceNameAr} هو: ${code}`;
            const wasFirstReceive = !order.smsHistory || order.smsHistory.length === 0;
            order.status = 'SMS_RECEIVED';
            order.smsCode = code;
            order.fullSmsText = fullText;
            order.smsDateTime = new Date().toISOString().replace('T', ' ').slice(0, 19);

            try {
              const v2Raw = await callGrizzlyApi({
                action: 'getStatusV2',
                id: order.activationId,
              });
              if (v2Raw.startsWith('{')) {
                const v2Json = JSON.parse(v2Raw);
                if (v2Json.sms) {
                  code = v2Json.sms.code || code;
                  fullText = v2Json.sms.text || fullText;
                  order.smsCode = code;
                  order.fullSmsText = fullText;
                  order.smsDateTime = v2Json.sms.dateTime || order.smsDateTime;
                  order.verificationType = v2Json.verificationType || 1;
                }
              }
            } catch {}

            const prevCodeCount = Array.isArray(order.smsHistory) ? order.smsHistory.length : 0;
            appendUniqueSmsCode(order, code, fullText);
            const newCodeCount = Array.isArray(order.smsHistory) ? order.smsHistory.length : 0;
            smsMetaMap[order.id] = {
              ...(smsMetaMap[order.id] || {}),
              canGetAnotherSms: order.canGetAnotherSms,
              cancelAvailableAt: order.cancelAvailableAt,
              cancelLockSec: order.cancelLockSec,
              smsHistory: Array.isArray(order.smsHistory) ? order.smsHistory : [],
            };
            smsMetaDirty = true;
            if (newCodeCount > prevCodeCount) {
              const ownerId = smsOwners[String(order.id)] || order.userId || '';
              const otpDedupeKey = `${order.id}-${code}`;
              if (ownerId && !serverDispatchedOtpPushKeys.has(otpDedupeKey)) {
                serverDispatchedOtpPushKeys.add(otpDedupeKey);
                void pushAccountNotificationToDb(
                  ownerId,
                  'otp',
                  `وصل كود التفعيل (${code}) لخدمة ${order.serviceNameAr}`,
                  `الرقم ${order.phoneNumber} — ${fullText || 'جاهز للنسخ الفوري'}`,
                  {
                    tag: `alisim-otp-${order.id}-${code}`,
                    otpCode: code,
                    url: './?open_otp=1',
                  }
                ).catch(() => {});
              }
            }
            if (wasFirstReceive) {
              recordOtpOutcome(order.countryId, order.serviceCode, 'received');
            }
          } else if (statusText.startsWith('STATUS_WAIT_RETRY:')) {
            const prevCode = statusText.replace('STATUS_WAIT_RETRY:', '').trim();
            if (prevCode) {
              appendUniqueSmsCode(order, prevCode, `كود التفعيل المستلم: ${prevCode}`);
              smsMetaMap[order.id] = {
                ...(smsMetaMap[order.id] || {}),
                canGetAnotherSms: order.canGetAnotherSms,
                cancelAvailableAt: order.cancelAvailableAt,
                cancelLockSec: order.cancelLockSec,
                smsHistory: Array.isArray(order.smsHistory) ? order.smsHistory : [],
              };
              smsMetaDirty = true;
            }
            order.status = 'WAIT_RETRY';
          } else if (statusText === 'STATUS_WAIT_RESEND') {
            order.status = 'WAIT_RESEND';
          } else if (statusText === 'STATUS_CANCEL') {
            order.status = 'CANCELLED';
            if (!order.smsHistory || order.smsHistory.length === 0) {
              userWalletUsd = Number((userWalletUsd + order.priceUsd).toFixed(2));
              recordOtpOutcome(order.countryId, order.serviceCode, 'failed');
            }
          }
          if (statusText.startsWith('STATUS_OK:') || statusText === 'STATUS_CANCEL') {
            await supabaseSyncSmsOrder(order);
          }
        } catch {}
      })
    ),
  ]);

  const actById = new Map<string, any>();
  for (const item of liveActs) {
    const idStr = String(item?.activationId || item?.id || '');
    if (idStr) actById.set(idStr, item);
  }

  for (const order of ordersToPoll) {
    const savedMeta = smsMetaMap[order.id];
    const liveActItem = actById.get(String(order.activationId || ''));
    if (liveActItem && liveActItem.canGetAnotherSms !== undefined) {
      order.canGetAnotherSms =
        liveActItem.canGetAnotherSms === true ||
        liveActItem.canGetAnotherSms === 1 ||
        String(liveActItem.canGetAnotherSms) === '1' ||
        String(liveActItem.canGetAnotherSms).toLowerCase() === 'true';
    }
    const prevCancelAt = Number(order.cancelAvailableAt || 0);
    const savedDeniedUntil = Number((savedMeta as any)?.upstreamDeniedUntil || 0);
    const cancelWin = resolveGrizzlyCancelWindow(
      liveActItem,
      Number(order.createdAt || Date.now()),
      prevCancelAt,
      savedDeniedUntil
    );
    order.cancelLockSec = cancelWin.cancelLockSec;
    order.cancelAvailableAt = cancelWin.cancelAvailableAt;
    if (Math.abs(order.cancelAvailableAt - prevCancelAt) >= 1000) {
      smsMetaMap[order.id] = {
        ...(smsMetaMap[order.id] || {}),
        canGetAnotherSms: order.canGetAnotherSms,
        cancelAvailableAt: order.cancelAvailableAt,
        cancelLockSec: order.cancelLockSec,
        smsHistory: Array.isArray(order.smsHistory) ? order.smsHistory : [],
      };
      smsMetaDirty = true;
    }
  }

  if (smsMetaDirty) {
    await setKvValue('sms_order_meta', smsMetaMap);
  }

  const visibleOrders = isStaffCaller
    ? activeSmsOrders
    : activeSmsOrders.filter((o) => {
        const ownerId = smsOwners[String(o.id)] || o.userId || '';
        return Boolean(ownerId && String(ownerId) === caller.id);
      });

  const callerBal = Number(caller.balanceUsd || 0);
  res.json({
    activeSmsOrders: visibleOrders,
    walletUsd: callerBal,
    walletSyp: Math.round(callerBal * serverConfig.usdToSypRate),
    serverNowMs: Date.now(),
  });
});

// Sync active activations directly from upstream (action=getActiveActivations)
app.post('/api/grizzly/sms/sync-active', requireAuth, async (req, res) => {
  const caller: AuthRecord = (req as any).authUser;
  const isStaffCaller = caller.role === 'ADMIN' || caller.role === 'MODERATOR';
  if (!serverConfig.grizzlyApiKey.trim()) {
    return res.status(400).json({
      error: 'تعذر مزامنة التفعيلات النشطة حالياً، يرجى التحقق من إعدادات النظام.',
    });
  }

  try {
    const raw = await callGrizzlyApi({ action: 'getActiveActivations' });
    if (raw.startsWith('{') || raw.startsWith('[')) {
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.activeActivations)
        ? parsed.activeActivations
        : Array.isArray(parsed.data)
        ? parsed.data
        : [];
      cachedActiveActivationsList = list;
      lastActiveActivationsFetch = Date.now();

      const liveServicesMap = await fetchLiveGrizzlyServicesMap();
      let importedCount = 0;
      for (const item of list) {
        const actId = String(item.activationId || item.id || '');
        if (!actId) continue;
        const existing = activeSmsOrders.find((o) => o.activationId === actId);
        const itemCreatedAt = parseGrizzlyTimestampMs(item.activationTime) ?? Date.now();
        if (existing) {
          const win = resolveGrizzlyCancelWindow(item, Number(existing.createdAt || itemCreatedAt), existing.cancelAvailableAt);
          existing.cancelLockSec = win.cancelLockSec;
          existing.cancelAvailableAt = win.cancelAvailableAt;
        } else {
          const srvCode = String(item.serviceCode || item.service || 'ot');
          const srvMeta = liveServicesMap.get(srvCode) || { nameAr: srvCode.toUpperCase() };
          const win = resolveGrizzlyCancelWindow(item, itemCreatedAt);
          activeSmsOrders.unshift({
            id: `SMS-${actId.slice(-5)}`,
            activationId: actId,
            serviceCode: srvCode,
            serviceNameAr: srvMeta.nameAr,
            countryId: String(item.countryCode || '16'),
            countryNameAr: String(item.countryName || 'دولي'),
            iso2: 'un',
            phoneNumber: String(item.phoneNumber || '').startsWith('+')
              ? String(item.phoneNumber)
              : `+${item.phoneNumber}`,
            priceUsd: Number(item.activationCost || 0.25),
            priceSyp: Math.round(Number(item.activationCost || 0.25) * serverConfig.usdToSypRate),
            canGetAnotherSms: item.canGetAnotherSms !== undefined ? String(item.canGetAnotherSms) === '1' : true,
            status: item.smsCode ? 'SMS_RECEIVED' : 'WAITING_SMS',
            smsCode: item.smsCode ? String(item.smsCode) : null,
            fullSmsText: item.smsText ? String(item.smsText) : null,
            createdAt: itemCreatedAt,
            expiresAt: itemCreatedAt + 20 * 60 * 1000,
            cancelLockSec: win.cancelLockSec,
            cancelAvailableAt: win.cancelAvailableAt,
            isLiveApi: true,
          });
          importedCount++;
        }
      }
      const smsOwners = await getKvValue<Record<string, string>>('sms_order_owners', {});
      const visibleOrders = isStaffCaller
        ? activeSmsOrders
        : activeSmsOrders.filter((o) => {
            const ownerId = smsOwners[String(o.id)] || o.userId || '';
            return Boolean(ownerId && String(ownerId) === caller.id);
          });
      return res.json({
        activeSmsOrders: visibleOrders,
        importedCount,
        serverNowMs: Date.now(),
        rawResponse: isStaffCaller ? parsed : undefined,
      });
    }
    const smsOwners = await getKvValue<Record<string, string>>('sms_order_owners', {});
    const visibleOrders = isStaffCaller
      ? activeSmsOrders
      : activeSmsOrders.filter((o) => {
          const ownerId = smsOwners[String(o.id)] || o.userId || '';
          return Boolean(ownerId && String(ownerId) === caller.id);
        });
    return res.json({ activeSmsOrders: visibleOrders, importedCount: 0, serverNowMs: Date.now() });
  } catch (e: any) {
    return res.status(500).json({ error: e?.message || 'تعذر جلب التفعيلات النشطة' });
  }
});

// Set Activation Status (1, 3, 6, 8, -1)
app.post('/api/grizzly/sms/set-status', requireAuth, async (req, res) => {
  const actor: AuthRecord = (req as any).authUser;
  const isStaffActor = actor.role === 'ADMIN' || actor.role === 'MODERATOR';
  const { orderId, action } = req.body;
  let order = activeSmsOrders.find((o) => o.id === orderId);
  if (!order && isSupabaseConfigured()) {
    const dbRows = await supabaseSelect<any>(
      'sms_activations_history',
      `?id=eq.${encodeURIComponent(String(orderId || ''))}&limit=1`
    );
    if (dbRows[0]) {
      const s = dbRows[0];
      const createdAtMs = s.created_at ? new Date(s.created_at).getTime() : Date.now();
      order = {
        id: String(s.id),
        activationId: String(s.activation_id),
        serviceCode: String(s.service_code),
        serviceNameAr: String(s.service_name_ar),
        countryId: String(s.country_id),
        countryNameAr: String(s.country_name_ar),
        iso2: String(s.iso2 || 'un'),
        phoneNumber: String(s.phone_number),
        priceUsd: Number(s.price_usd || 0),
        priceSyp: Number(s.price_syp || 0),
        status: String(s.status || 'WAITING_SMS'),
        smsCode: s.sms_code || null,
        fullSmsText: s.full_sms_text || null,
        createdAt: createdAtMs,
        expiresAt: s.expires_at ? new Date(s.expires_at).getTime() : Date.now(),
        cancelLockSec: MIN_SMS_CANCEL_LOCK_SEC,
        cancelAvailableAt: createdAtMs + MIN_SMS_CANCEL_LOCK_SEC * 1000 + 3_000,
        isLiveApi: true,
      };
      activeSmsOrders.unshift(order);
    }
  }
  if (!order) {
    return res.status(404).json({ error: 'الطلب غير موجود' });
  }

  if (!isStaffActor) {
    const smsOwners = await getKvValue<Record<string, string>>('sms_order_owners', {});
    const ownerId = smsOwners[String(order.id)] || order.userId || '';
    if (!ownerId || String(ownerId) !== actor.id) {
      return res.status(403).json({ error: 'غير مصرح لك بتعديل هذا الطلب.' });
    }
  }

  if (action === 'SIMULATE_SMS') {
    return res.status(400).json({ error: 'وضع المحاكاة ملغى بالكامل في وضع الإنتاج الحقيقي.' });
  }

  if (action === 'READY_1') {
    if (order.isLiveApi && serverConfig.grizzlyApiKey.trim()) {
      try {
        await callGrizzlyApi({ action: 'setStatus', status: '1', id: order.activationId });
      } catch {}
    }
    order.status = 'READY_SENT';
    await supabaseSyncSmsOrder(order);
  } else if (action === 'RETRY_3') {
    if (order.isLiveApi && serverConfig.grizzlyApiKey.trim()) {
      try {
        await callGrizzlyApi({ action: 'setStatus', status: '3', id: order.activationId });
      } catch {}
    }
    const smsMetaRetry = await getKvValue<Record<string, any>>('sms_order_meta', {});
    const prevMetaHist = Array.isArray(smsMetaRetry[order.id]?.smsHistory)
      ? smsMetaRetry[order.id].smsHistory
      : [];
    for (const h of prevMetaHist) {
      if (h?.code) appendUniqueSmsCode(order, h.code, h.text || '');
    }
    if (order.smsCode) {
      appendUniqueSmsCode(order, order.smsCode, order.fullSmsText || `كود التفعيل: ${order.smsCode}`);
    }
    order.status = 'WAIT_RETRY';
    order.smsCode = null;
    order.fullSmsText = null;
    order.retriedAt = Date.now();
    smsMetaRetry[order.id] = {
      ...(smsMetaRetry[order.id] || {}),
      canGetAnotherSms: order.canGetAnotherSms,
      cancelAvailableAt: order.cancelAvailableAt,
      cancelLockSec: order.cancelLockSec,
      smsHistory: Array.isArray(order.smsHistory) ? order.smsHistory : [],
    };
    await Promise.all([
      setKvValue('sms_order_meta', smsMetaRetry),
      supabaseSyncSmsOrder(order),
    ]);
  } else if (action === 'COMPLETE_6' || action === 'COMPLETE') {
    if (order.isLiveApi && serverConfig.grizzlyApiKey.trim()) {
      try {
        await callGrizzlyApi({ action: 'setStatus', status: '6', id: order.activationId });
      } catch {}
    }
    order.status = 'COMPLETED';
    await supabaseSyncSmsOrder(order);
  } else if (action === 'CANCEL_8' || action === 'CANCEL') {
    if (order.status === 'SMS_RECEIVED' || order.status === 'COMPLETED' || order.status === 'CANCELLED') {
      return res.status(400).json({
        error:
          order.status === 'CANCELLED'
            ? 'تم إلغاء هذا الرقم واسترداد رصيده مسبقاً.'
            : 'لا يمكن إلغاء الرقم بعد استلام كود التفعيل.',
      });
    }

    const smsMetaCancel = await getKvValue<Record<string, any>>('sms_order_meta', {});
    const orderCreatedMs = Number(order.createdAt || Date.now());
    const nowMs = Date.now();
    const minBaselineAt = orderCreatedMs + MIN_SMS_CANCEL_LOCK_SEC * 1000 + 3_000;
    const explicitDeniedUntil = Number(smsMetaCancel[order.id]?.upstreamDeniedUntil || 0);
    const hardMinCancelAt = Math.max(minBaselineAt, explicitDeniedUntil);

    if (nowMs < hardMinCancelAt) {
      order.cancelAvailableAt = hardMinCancelAt;
      const remainingSec = Math.max(1, Math.ceil((hardMinCancelAt - nowMs) / 1000));
      return res.status(400).json({
        code: 'EARLY_CANCEL_DENIED',
        cancelAvailableAt: hardMinCancelAt,
        remainingSec,
        serverNowMs: nowMs,
        error: `لا يمكن إلغاء الرقم واسترداد الرصيد قبل انتهاء مدة التقييد المطابقة للوحة الأم (${remainingSec} ثانية متبقية).`,
      });
    }

    if (order.isLiveApi && serverConfig.grizzlyApiKey.trim()) {
      let cancelResp = '';
      try {
        // Send cancel request directly to GrizzlySMS parent API once initial lock elapsed
        cancelResp = (
          await callGrizzlyApi({
            action: 'setStatus',
            status: '8',
            id: order.activationId,
          })
        ).trim();
      } catch {
        return res.status(502).json({
          code: 'UPSTREAM_UNREACHABLE',
          serverNowMs: Date.now(),
          error: 'تعذر تنفيذ الإلغاء حالياً، يرجى المحاولة بعد لحظات.',
        });
      }

      if (
        cancelResp.includes('EARLY_CANCEL_DENIED') ||
        cancelResp.includes('WAIT_CANCEL')
      ) {
        const liveActs = await fetchGrizzlyActiveActivations(true).catch(() => []);
        const actItem = liveActs.find(
          (x: any) => String(x?.activationId || x?.id || '') === String(order!.activationId)
        );
        const denial = parseEarlyCancelDenial(cancelResp, orderCreatedMs, actItem, Date.now());
        order.cancelAvailableAt = denial.lockedUntil;
        order.cancelLockSec = Math.max(
          MIN_SMS_CANCEL_LOCK_SEC,
          Math.round((denial.lockedUntil - orderCreatedMs) / 1000)
        );
        smsMetaCancel[order.id] = {
          ...(smsMetaCancel[order.id] || {}),
          cancelAvailableAt: denial.lockedUntil,
          upstreamDeniedUntil: denial.lockedUntil,
          cancelLockSec: order.cancelLockSec,
        };
        await setKvValue('sms_order_meta', smsMetaCancel);
        return res.status(400).json({
          code: 'EARLY_CANCEL_DENIED',
          cancelAvailableAt: denial.lockedUntil,
          remainingSec: denial.remainingSec,
          serverNowMs: Date.now(),
          error: `يتطلب النظام انتظار ${denial.remainingSec} ثانية إضافية قبل إتاحة إلغاء هذا الرقم. تم ضبط العداد ليطابقها.`,
        });
      }

      if (
        cancelResp.includes('CANT_CANCEL') ||
        cancelResp.includes('NO_ACTIVATION') ||
        cancelResp.includes('BAD_STATUS') ||
        cancelResp.includes('ALREADY_CANCEL')
      ) {
        let liveStatus = '';
        try {
          liveStatus = (await callGrizzlyApi({ action: 'getStatus', id: order.activationId })).trim();
        } catch {}

        if (liveStatus.startsWith('STATUS_OK:')) {
          let code = liveStatus.replace('STATUS_OK:', '').trim();
          let fullText = `كود التفعيل الخاص بك لخدمة ${order.serviceNameAr} هو: ${code}`;
          order.status = 'SMS_RECEIVED';
          order.smsCode = code;
          order.fullSmsText = fullText;
          appendUniqueSmsCode(order, code, fullText);
          await supabaseSyncSmsOrder(order);
          const callerBalNow = actor ? Number(actor.balanceUsd || 0) : userWalletUsd;
          return res.json({
            order,
            smsJustArrived: true,
            walletUsd: callerBalNow,
            walletSyp: Math.round(callerBalNow * serverConfig.usdToSypRate),
            serverNowMs: Date.now(),
          });
        }

        const isAlreadyClosedOrCancelled =
          liveStatus === 'STATUS_CANCEL' ||
          cancelResp.includes('NO_ACTIVATION') ||
          cancelResp.includes('ALREADY_CANCEL');

        if (!isAlreadyClosedOrCancelled && cancelResp.includes('CANT_CANCEL')) {
          const elapsedSec = Math.max(0, (Date.now() - orderCreatedMs) / 1000);
          if (elapsedSec < 178) {
            const denial = parseEarlyCancelDenial('EARLY_CANCEL_DENIED', orderCreatedMs, null, Date.now());
            order.cancelAvailableAt = denial.lockedUntil;
            smsMetaCancel[order.id] = {
              ...(smsMetaCancel[order.id] || {}),
              cancelAvailableAt: denial.lockedUntil,
              upstreamDeniedUntil: denial.lockedUntil,
              cancelLockSec: Math.round((denial.lockedUntil - orderCreatedMs) / 1000),
            };
            await setKvValue('sms_order_meta', smsMetaCancel);
            return res.status(400).json({
              code: 'EARLY_CANCEL_DENIED',
              cancelAvailableAt: denial.lockedUntil,
              remainingSec: denial.remainingSec,
              serverNowMs: Date.now(),
              error: `يتطلب النظام انتظار ${denial.remainingSec} ثانية إضافية قبل إتاحة إلغاء هذا الرقم.`,
            });
          }
          order.cancelLockedByParent = true;
          smsMetaCancel[order.id] = {
            ...(smsMetaCancel[order.id] || {}),
            cancelLockedByParent: true,
          };
          await setKvValue('sms_order_meta', smsMetaCancel);
          return res.status(400).json({
            code: 'CANT_CANCEL',
            serverNowMs: Date.now(),
            error:
              'لا يمكن إلغاء هذا الرقم في الوقت الحالي. في حال عدم وصول كود التفعيل، سيُسترد الرصيد تلقائياً عند انتهاء مدة الجلسة.',
          });
        }
        // Otherwise STATUS_CANCEL / NO_ACTIVATION / ALREADY_CANCEL -> proceed to cancel & refund cleanly
      }
    }

    order.status = 'CANCELLED';
    persistOrdersAndPayments();
    await supabaseSyncSmsOrder(order);

    const targetUser =
      (order.userId && Array.from(authUsers.values()).find((u) => u.id === order.userId)) || actor;
    if (targetUser) {
      const walletRows = await supabaseSelect<any>(
        'user_wallets',
        `?user_id=eq.${encodeURIComponent(targetUser.id)}&select=balance_usd&limit=1`
      );
      const currentBal = walletRows[0] ? Number(walletRows[0].balance_usd || 0) : Number(targetUser.balanceUsd || 0);
      const refundedBal = Number((currentBal + Number(order.priceUsd || 0)).toFixed(2));
      targetUser.balanceUsd = refundedBal;
      userWalletUsd = refundedBal;
      await Promise.all([
        supabaseSyncWallet(targetUser.id, targetUser.nameAr, targetUser.email, refundedBal, targetUser.role),
        supabasePatch('auth_users', `id=eq.${encodeURIComponent(targetUser.id)}`, { balance_usd: refundedBal }),
      ]);
    } else {
      userWalletUsd = Number((userWalletUsd + Number(order.priceUsd || 0)).toFixed(2));
    }

    recordOtpOutcome(order.countryId, order.serviceCode, 'failed');

    // Track excessive rapid cancellations without OTP per user/IP
    const cancelKey = actor ? actor.id : req.ip || 'guest';
    const nowTs = Date.now();
    const recentCancels = (userCancelAbuseMap.get(cancelKey) || []).filter(
      (ts) => nowTs - ts < 3600_000
    );
    recentCancels.push(nowTs);
    userCancelAbuseMap.set(cancelKey, recentCancels);
    if (recentCancels.length >= 6 && actor && actor.role !== 'ADMIN') {
      recordFraudStrike({
        user: actor,
        ipAddress: req.ip || 'unknown',
        eventType: 'EXCESSIVE_CANCEL_ABUSE',
        points: 25,
        details: `إلغاء عشوائي متكرر (${recentCancels.length} عمليات إلغاء بدون كود خلال ساعة واحدة)`,
      });
    }
  }

  const finalWallet = actor ? actor.balanceUsd : userWalletUsd;
  res.json({
    order,
    walletUsd: finalWallet,
    walletSyp: Math.round(finalWallet * serverConfig.usdToSypRate),
    serverNowMs: Date.now(),
  });
});

// ============================================================================
// 5. LIVE GRIZZLYSMS eSIM DATA CATALOG PROXY (https://grizzlysms.com/api/esim/plans)
// ============================================================================

function matchLpaRowsForPlan(unusedRows: any[], plan: any): any[] {
  const planId = String(plan?.id || '').trim();
  const planIso2 = String(plan?.iso2 || '').trim().toUpperCase();
  const planDataNorm = String(plan?.dataLabelAr || '')
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/جيجابايت|غيغابايت/g, 'gb')
    .replace(/ميجابايت|ميغابايت/g, 'mb');
  const coveredSet = new Set<string>(
    Array.isArray(plan?.coveredCountries)
      ? plan.coveredCountries
          .map((c: any) => String(c?.iso2 || '').trim().toUpperCase())
          .filter(Boolean)
      : []
  );

  const tier1: any[] = [];
  const tier2: any[] = [];
  const tier3: any[] = [];
  const tier4: any[] = [];
  const tier5: any[] = [];

  for (const row of unusedRows) {
    if (!row || row.is_used) continue;
    const rPlanId = String(row.plan_id || '').trim();
    const rIso2 = String(row.iso2 || '').trim().toUpperCase();
    const rDataNorm = String(row.data_label_ar || '')
      .toLowerCase()
      .replace(/\s+/g, '')
      .replace(/جيجابايت|غيغابايت/g, 'gb')
      .replace(/ميجابايت|ميغابايت/g, 'mb');

    if (rPlanId && rPlanId === planId) {
      tier1.push(row);
    } else if (
      planIso2 &&
      planIso2 !== 'GL' &&
      rIso2 === planIso2 &&
      ((planDataNorm && rDataNorm && (rDataNorm.includes(planDataNorm) || planDataNorm.includes(rDataNorm))) ||
        rPlanId.toUpperCase() === 'ANY')
    ) {
      tier2.push(row);
    } else if (planIso2 && planIso2 !== 'GL' && rIso2 === planIso2) {
      tier3.push(row);
    } else if (coveredSet.size > 0 && coveredSet.has(rIso2)) {
      tier4.push(row);
    } else if (rIso2 === 'ANY' || rPlanId.toUpperCase() === 'ANY') {
      tier5.push(row);
    }
  }

  return [...tier1, ...tier2, ...tier3, ...tier4, ...tier5];
}

app.get('/api/grizzly/esim/catalog', async (req, res) => {
  const countryIso = String(req.query.country || '').trim().toUpperCase();
  const minDays = String(req.query.validity || '').trim();
  const minGb = String(req.query.data || '').trim();
  const sort = String(req.query.sort || 'price').trim();
  const page = Number(req.query.page || 1);
  const limit = Number(req.query.limit || 24);

  const reqUser = await resolveAuthUserFromRequest(req);
  const resellerDiscountPct =
    reqUser && reqUser.role === 'RESELLER'
      ? Math.max(0, Math.min(40, Number(reqUser.resellerDiscountPercent || resellerConfig.silverDiscountPercent)))
      : 0;

  const cacheKey = `esim_${countryIso}_${minDays}_${minGb}_${sort}_${page}_${serverConfig.esimMarkupPercent}_${serverConfig.usdToSypRate}_rd${resellerDiscountPct}`;
  const cached = esimLiveCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < 30000) {
    return res.json(cached.data);
  }

  const markupFactor = (1 + serverConfig.esimMarkupPercent / 100) * (1 - resellerDiscountPct / 100);
  const unusedLpas = await supabaseSelect<any>(
    'esim_lpa_inventory',
    '?is_used=eq.false&select=id,plan_id,iso2,data_label_ar,is_used&limit=300'
  ).catch(() => []);

  try {
    const url = new URL('https://grizzlysms.com/api/esim/plans');
    url.searchParams.set('page', String(page));
    url.searchParams.set('limit', String(limit));
    if (countryIso && countryIso !== 'ALL') {
      url.searchParams.set('country', countryIso);
    }
    if (minDays) url.searchParams.set('validity', minDays);
    if (minGb) url.searchParams.set('data', minGb);
    if (sort) url.searchParams.set('sort', sort);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7500);
    const response = await fetch(url.toString(), {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (response.ok) {
      const data = await response.json();
      const rawItems = Array.isArray(data.items) ? data.items : [];

      const plans = rawItems.map((item: any) => {
        const countriesArr = Array.isArray(item.countries) ? item.countries : [];
        const primaryCountry = countriesArr[0] || {};
        const nameAr =
          primaryCountry?.name_intl?.ar ||
          primaryCountry?.name ||
          item.name;
        const nameEn = primaryCountry?.name_intl?.en || primaryCountry?.name || item.name;
        const iso2 = String(primaryCountry?.iso2 || item.coverage?.[0] || 'GL').toLowerCase();
        const iconUrl = primaryCountry?.icon || undefined;

        const gbNum = parseFloat(item.data_gb || '1');
        const isUnlim = Number(item.is_unlimited) === 1;
        let dataLabelAr = '';
        if (isUnlim) {
          dataLabelAr = 'بيانات غير محدودة (Unlimited)';
        } else if (gbNum < 1) {
          dataLabelAr = `${Math.round(gbNum * 1024)} ميجابايت`;
        } else {
          dataLabelAr = `${Math.round(gbNum * 10) / 10} جيجابايت`;
        }

        const baseCostUsd = Math.max(0.3, parseFloat(item.sale_price_usd || '1.0'));
        const finalPriceUsd = Number((baseCostUsd * markupFactor).toFixed(2));
        const finalPriceSyp = Math.ceil((finalPriceUsd * serverConfig.usdToSypRate) / 500) * 500;

        const countriesCount = Number(item.countries_count || countriesArr.length || 1);
        const regionType =
          countriesCount > 25 ? 'global' : countriesCount > 1 ? 'regional' : 'local';
        const coveredCountries = countriesArr.slice(0, 12).map((c: any) => ({
          iso2: String(c.iso2 || '').toLowerCase(),
          nameAr: c.name_intl?.ar || c.name,
          nameEn: c.name_intl?.en || c.name,
          iconUrl: c.icon,
        }));
        const planId = `grz-esim-${item.id}`;
        const realStockCount = matchLpaRowsForPlan(unusedLpas, {
          id: planId,
          iso2,
          dataLabelAr,
          coveredCountries,
        }).length;

        return {
          id: planId,
          rawPlanId: Number(item.id),
          version: item.version ? String(item.version) : undefined,
          nameEn: String(item.name || ''),
          countryId: String(primaryCountry?.external_id || primaryCountry?.id || '0'),
          countryNameAr:
            countriesCount > 1
              ? `${nameAr} (+${countriesCount - 1} دولة)`
              : nameAr,
          countryNameEn: nameEn,
          iso2,
          iconUrl,
          region: regionType,
          countriesCount,
          coveredCountries,
          dataAmountGb: isUnlim ? 'unlimited' : Number(gbNum.toFixed(2)),
          dataLabelAr,
          validityDays: Number(item.duration_days || 7),
          networkType: '5G / LTE',
          tetheringAllowed: true,
          providerName: 'AliSMS Official eSIM',
          baseCostUsd,
          finalPriceUsd,
          finalPriceSyp,
          stockCount: realStockCount,
          isLiveGrizzlyCatalog: true,
        };
      });

      const payload = {
        plans,
        total: Number(data.total || plans.length),
        page: Number(data.page || page),
        source: 'LIVE_GRIZZLYSMS_ESIM_API',
      };
      esimLiveCache.set(cacheKey, { timestamp: Date.now(), data: payload });
      return res.json(payload);
    }
  } catch {}

  // Real Supabase custom catalog fallback (zero hardcoded fake plans)
  const customRows = await supabaseSelect<any>('esim_custom_catalog', '?is_available=eq.true&order=updated_at.desc');
  const customPlans = customRows.map((r: any) => {
    const baseCostUsd = Number(r.base_cost_usd || 0);
    const finalPriceUsd = Number((baseCostUsd * markupFactor).toFixed(2));
    const finalPriceSyp = Math.ceil((finalPriceUsd * serverConfig.usdToSypRate) / 500) * 500;
    const payload = (r.payload && typeof r.payload === 'object' ? r.payload : {}) as Record<string, any>;
    const planId = String(r.id);
    const iso2 = String(r.iso2 || 'un').toLowerCase();
    const dataLabelAr = String(r.data_label_ar || '');
    const realStockCount = matchLpaRowsForPlan(unusedLpas, {
      id: planId,
      iso2,
      dataLabelAr,
      coveredCountries: payload.coveredCountries,
    }).length;
    return {
      ...payload,
      id: planId,
      countryNameAr: String(r.country_name_ar || ''),
      countryNameEn: String(payload.countryNameEn || r.country_name_ar || ''),
      iso2,
      region: (r.region || 'local') as 'local' | 'regional' | 'global',
      dataLabelAr,
      dataAmountGb: payload.dataAmountGb ?? 1,
      validityDays: Number(r.validity_days || 30),
      networkType: String(r.network_type || '5G'),
      baseCostUsd,
      finalPriceUsd,
      finalPriceSyp,
      stockCount: realStockCount,
      isCustomAdminPlan: true,
      isLiveGrizzlyCatalog: false,
    };
  });

  res.json({
    plans: customPlans,
    total: customPlans.length,
    page: 1,
    source: 'SUPABASE_ESIM_CATALOG',
  });
});

app.post('/api/grizzly/esim/buy', async (req, res) => {
  const buyer = await resolveAuthUserFromRequest(req);
  if (!buyer) {
    return res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً لشراء شريحة eSIM.' });
  }
  const restriction = checkUserRestriction(buyer);
  if (restriction.blocked) {
    return res.status(403).json({ error: restriction.error, code: 'ACCOUNT_RESTRICTED' });
  }
  const { plan } = req.body;
  if (!plan || !plan.id) {
    return res.status(400).json({ error: 'بيانات الباقة غير صالحة.' });
  }

  // Load real balance directly from Supabase user_wallets
  const walletRows = await supabaseSelect<any>(
    'user_wallets',
    `?user_id=eq.${encodeURIComponent(buyer.id)}&limit=1`
  );
  const currentBalanceUsd = walletRows[0] ? Number(walletRows[0].balance_usd || 0) : buyer.balanceUsd;
  buyer.balanceUsd = Number(currentBalanceUsd.toFixed(2));

  let finalPriceUsd = Number(plan.finalPriceUsd || 0);
  if (!Number.isFinite(finalPriceUsd) || finalPriceUsd <= 0) {
    return res.status(400).json({ error: 'سعر الباقة غير صالح.' });
  }
  if (buyer.role === 'RESELLER' && buyer.resellerDiscountPercent) {
    const baseUsd = Number(plan.baseCostUsd || finalPriceUsd * 0.75);
    finalPriceUsd = Number(
      Math.max(baseUsd * 1.03, finalPriceUsd * (1 - buyer.resellerDiscountPercent / 100)).toFixed(2)
    );
  }
  const finalPriceSyp = Math.ceil((finalPriceUsd * serverConfig.usdToSypRate) / 500) * 500;

  if (buyer.balanceUsd < finalPriceUsd) {
    return res.status(400).json({
      error: 'رصيد المحفظة غير كافٍ لشراء شريحة الـ eSIM. يرجى شحن الرصيد أولاً.',
    });
  }

  const orderId = `ESIM-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;

  // 1. Try allocating a matching unused LPA profile from Supabase esim_lpa_inventory (atomic claim)
  const unusedLpas = await supabaseSelect<any>(
    'esim_lpa_inventory',
    '?is_used=eq.false&order=added_at.asc&limit=200'
  ).catch(() => []);
  const candidateLpas = matchLpaRowsForPlan(unusedLpas, plan);

  let claimedLpa: any = null;
  const supaCfg = getSupabaseServerConfig();
  for (const cand of candidateLpas) {
    if (!supaCfg) break;
    try {
      const claimResp = await fetch(
        `${supaCfg.url}/rest/v1/esim_lpa_inventory?id=eq.${encodeURIComponent(String(cand.id))}&is_used=eq.false`,
        {
          method: 'PATCH',
          headers: buildSupabaseHeaders(supaCfg.key, { Prefer: 'return=representation' }),
          body: JSON.stringify({ is_used: true, assigned_order_id: orderId }),
          signal: AbortSignal.timeout(6000),
        }
      );
      if (claimResp.ok) {
        const rows = await claimResp.json().catch(() => []);
        if (Array.isArray(rows) && rows.length > 0) {
          claimedLpa = rows[0];
          break;
        }
      }
    } catch {
      // try next candidate
    }
  }

  let upstreamOrderId = '';
  let instantGrizzlyInst: { lpaString: string; smdpAddress: string; activationCode: string; iccid: string } | null = null;
  const rawPlanId =
    Number(plan.rawPlanId || 0) ||
    Number(String(plan.id || '').replace(/^grz-esim-/, '')) ||
    0;

  if (!claimedLpa) {
    const grizzlySession = await loadGrizzlyEsimSession();
    if (!grizzlySession || (!grizzlySession.accessToken && !grizzlySession.refreshToken)) {
      return res.status(400).json({
        error: 'التسليم التلقائي لباقات eSIM غير متاح حالياً، يرجى المحاولة لاحقاً.',
        code: 'GRIZZLY_ESIM_SESSION_REQUIRED',
      });
    }
    if (!rawPlanId || !Number.isFinite(rawPlanId)) {
      return res.status(400).json({
        error: 'هذه الباقة غير متوفرة حالياً للتفعيل الفوري.',
      });
    }

    let planVersion = String(plan.version || '').trim();
    if (!planVersion) {
      const freshMeta = await resolveFreshGrizzlyPlanVersion(rawPlanId, String(plan.iso2 || ''));
      if (freshMeta?.version) planVersion = freshMeta.version;
    }
    if (!planVersion) {
      return res.status(400).json({
        error: 'تعذر تحديث بيانات الباقة حالياً. يرجى تحديث القائمة والمحاولة مجدداً.',
      });
    }

    const idempotencyKey = crypto.randomBytes(24).toString('hex');
    const createOrderResp = await grizzlyWebRequest('/esim/orders', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({
        plan_id: Number(rawPlanId),
        version: planVersion,
        operation_type: 'new_esim',
      }),
      timeoutMs: 12000,
    });

    if (!createOrderResp.ok) {
      const upMsg = String(createOrderResp.data?.message || createOrderResp.data?.error || createOrderResp.error || '');
      if (upMsg === 'ESIM_PRICE_CHANGED') {
        esimLiveCache.clear();
        return res.status(409).json({
          error: 'تم تحديث سعر الباقة للتو — يرجى تحديث الباقات والمحاولة مجدداً.',
          code: 'ESIM_PRICE_CHANGED',
        });
      }
      if (createOrderResp.status === 401 || createOrderResp.status === 403) {
        return res.status(503).json({
          error: 'الخدمة غير متاحة مؤقتاً، يرجى المحاولة بعد قليل.',
          code: 'GRIZZLY_SESSION_EXPIRED',
        });
      }
      if (upMsg.toLowerCase().includes('balance') || createOrderResp.status === 402) {
        return res.status(503).json({
          error: 'هذه الباقة غير متاحة مؤقتاً، يرجى المحاولة بعد قليل. لم يتم خصم أي مبلغ من محفظتك.',
          code: 'PROVIDER_BALANCE_LOW',
        });
      }
      return res.status(502).json({
        error: 'تعذر إصدار الشريحة حالياً. لم يتم خصم أي مبلغ من محفظتك.',
      });
    }

    const createdOrder = createOrderResp.data?.order || createOrderResp.data || {};
    upstreamOrderId = String(createdOrder?.id || '').trim();
    if (!upstreamOrderId) {
      return res.status(502).json({
        error: 'تعذر تأكيد إصدار الشريحة حالياً. لم يتم خصم أي مبلغ من محفظتك.',
      });
    }

    await new Promise((r) => setTimeout(r, 900));
    const quickOrdResp = await grizzlyWebRequest(`/esim/orders/${encodeURIComponent(upstreamOrderId)}`);
    const qOrd = quickOrdResp.data?.order || quickOrdResp.data || {};
    if (String(qOrd?.status || '') === 'completed' || String(qOrd?.step || '') === 'done') {
      const quickInstResp = await grizzlyWebRequest(
        `/esim/orders/${encodeURIComponent(upstreamOrderId)}/installation`
      );
      if (quickInstResp.ok) {
        const norm = normalizeGrizzlyInstallation(
          quickInstResp.data,
          String(qOrd?.iccid || qOrd?.profile?.iccid || '')
        );
        if (norm.smdpAddress && norm.activationCode && norm.lpaString) {
          instantGrizzlyInst = norm;
        }
      }
    }
  }

  buyer.balanceUsd = Number((buyer.balanceUsd - finalPriceUsd).toFixed(2));
  userWalletUsd = buyer.balanceUsd;

  const totalDataMb =
    plan.dataAmountGb === 'unlimited'
      ? 102400
      : Math.max(100, Math.round(Number(plan.dataAmountGb || 1) * 1024));

  const isInstantReady = Boolean(claimedLpa || instantGrizzlyInst);
  const newESim = {
    id: orderId,
    iccid: claimedLpa
      ? String(claimedLpa.iccid || 'VERIFIED-ESIM')
      : instantGrizzlyInst
      ? instantGrizzlyInst.iccid
      : 'قيد التجهيز',
    planId: String(plan.id),
    countryNameAr: String(claimedLpa?.country_name_ar || plan.countryNameAr || plan.countryNameEn || 'Global'),
    iso2: String(claimedLpa?.iso2 || plan.iso2 || 'gl').toLowerCase(),
    dataLabelAr: String(claimedLpa?.data_label_ar || plan.dataLabelAr || ''),
    totalDataMb,
    usedDataMb: 0,
    validityDays: Number(plan.validityDays || 7),
    networkType: String(plan.networkType || '5G / LTE'),
    smdpAddress: claimedLpa
      ? String(claimedLpa.smdp_address || '')
      : instantGrizzlyInst
      ? instantGrizzlyInst.smdpAddress
      : '',
    activationCode: claimedLpa
      ? String(claimedLpa.activation_code || '')
      : instantGrizzlyInst
      ? instantGrizzlyInst.activationCode
      : '',
    lpaString: claimedLpa
      ? String(claimedLpa.lpa_string || '')
      : instantGrizzlyInst
      ? instantGrizzlyInst.lpaString
      : '',
    status: isInstantReady ? 'READY_TO_INSTALL' : 'PENDING_PROVISIONING',
    upstreamOrderId: upstreamOrderId || undefined,
    provisioningSource: claimedLpa ? 'LPA_INVENTORY' : 'GRIZZLY_AUTO',
    baseCostUsd: Number(plan.baseCostUsd || 0),
    priceUsd: finalPriceUsd,
    priceSyp: finalPriceSyp,
    purchasedAt: Date.now(),
    expiresAt: Date.now() + Number(plan.validityDays || 7) * 86400 * 1000,
  };

  esimLiveCache.clear();
  (newESim as any).userId = buyer.id;
  activeESimOrders.unshift(newESim);
  persistOrdersAndPayments();
  const [esimOwners, esimMetaMap, claimedMap] = await Promise.all([
    getKvValue<Record<string, string>>('esim_order_owners', {}),
    getKvValue<Record<string, ServerEsimOrderMeta>>('esim_order_meta', {}),
    upstreamOrderId && instantGrizzlyInst
      ? getKvValue<Record<string, string>>('esim_claimed_upstream_ids', {})
      : Promise.resolve(null),
  ]);
  esimOwners[newESim.id] = buyer.id;
  if (upstreamOrderId) {
    esimMetaMap[newESim.id] = {
      upstreamOrderId,
      rawPlanId: rawPlanId || undefined,
      iso2: newESim.iso2,
      dataLabelAr: newESim.dataLabelAr,
      provisioningSource: 'GRIZZLY_AUTO',
      createdAt: Date.now(),
      lastStep: instantGrizzlyInst ? 'done' : 'pending',
    };
  }
  if (claimedMap && upstreamOrderId) {
    claimedMap[upstreamOrderId] = newESim.id;
  }

  await Promise.all([
    setKvValue('esim_order_owners', esimOwners),
    upstreamOrderId ? setKvValue('esim_order_meta', esimMetaMap) : Promise.resolve(),
    claimedMap ? setKvValue('esim_claimed_upstream_ids', claimedMap) : Promise.resolve(),
    supabaseSyncESimOrder(newESim),
    supabaseSyncWallet(buyer.id, buyer.nameAr, buyer.email, buyer.balanceUsd, buyer.role),
    supabasePatch('auth_users', `id=eq.${encodeURIComponent(buyer.id)}`, { balance_usd: buyer.balanceUsd }),
    supabaseInsertActivityLog(
      isInstantReady ? 'ESIM_BUY' : 'ESIM_BUY_PENDING',
      isInstantReady
        ? `شراء وإصدار شريحة eSIM (${newESim.countryNameAr})`
        : `إرسال طلب eSIM للتفعيل التلقائي من غرزلي (${newESim.countryNameAr})`,
      `باقة ${newESim.dataLabelAr} — المعرف: ${newESim.id}${upstreamOrderId ? ` · Grizzly #${upstreamOrderId}` : ''}`,
      finalPriceUsd,
      Math.max(0, Number((finalPriceUsd - Number(plan.baseCostUsd || 0)).toFixed(2)))
    ),
  ]);

  if (!isInstantReady) {
    await pushAccountNotificationToDb(
      buyer.id,
      'order',
      `تم إرسال طلب eSIM للتفعيل التلقائي (${newESim.countryNameAr})`,
      `باقة ${newESim.dataLabelAr} قيد التجهيز الآلي الآن، وستصلك بيانات التثبيت ورمز QR تلقائياً فور جهوزيتها.`,
      { tag: `esim-pending-${newESim.id}` }
    );
  }

  res.json({
    esimOrder: newESim,
    isPendingProvisioning: !isInstantReady,
    walletUsd: buyer.balanceUsd,
    walletSyp: Math.round(buyer.balanceUsd * serverConfig.usdToSypRate),
  });
});

app.get('/api/grizzly/esim/poll', async (req, res) => {
  const authUser = await resolveAuthUserFromRequest(req);
  if (!authUser) {
    return res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً.' });
  }
  const isStaffCaller = authUser.role === 'ADMIN' || authUser.role === 'MODERATOR';
  const [esimOwners, pendingRows] = await Promise.all([
    getKvValue<Record<string, string>>('esim_order_owners', {}),
    supabaseSelect<any>('esim_orders', '?status=eq.PENDING_PROVISIONING&order=purchased_at.desc&limit=30'),
  ]);
  const scopedPending = pendingRows.filter((e: any) => {
    if (isStaffCaller) return true;
    const ownerId = esimOwners[String(e.id)] || e.user_id || '';
    return Boolean(ownerId && String(ownerId) === authUser.id);
  });
  const syncSummary = await syncPendingEsimOrdersWithGrizzly(scopedPending, esimOwners);

  const [updatedRows, walletRows, esimMetaMap] = await Promise.all([
    supabaseSelect<any>('esim_orders', '?select=*&order=purchased_at.desc&limit=100'),
    supabaseSelect<any>('user_wallets', `?user_id=eq.${encodeURIComponent(authUser.id)}&limit=1`),
    getKvValue<Record<string, ServerEsimOrderMeta>>('esim_order_meta', {}),
  ]);
  const activeOrdersList = updatedRows
    .filter((e: any) => {
      if (isStaffCaller) return true;
      const ownerId = esimOwners[String(e.id)] || e.user_id || '';
      return Boolean(ownerId && String(ownerId) === authUser.id);
    })
    .map((e: any) => {
      const meta = esimMetaMap?.[String(e.id)];
      return {
        id: String(e.id),
        userId: esimOwners[String(e.id)] || undefined,
        iccid: String(e.iccid),
        planId: String(e.plan_id),
        countryNameAr: String(e.country_name_ar),
        iso2: String(e.iso2 || 'un'),
        dataLabelAr: String(e.data_label_ar),
        validityDays: Number(e.validity_days || 7),
        networkType: String(e.network_type || '5G'),
        smdpAddress: String(e.smdp_address),
        activationCode: String(e.activation_code),
        lpaString: String(e.lpa_string),
        status: String(e.status || 'READY_TO_INSTALL'),
        upstreamOrderId: meta?.upstreamOrderId || undefined,
        provisioningSource: meta?.provisioningSource || undefined,
        priceUsd: Number(e.price_usd || 0),
        priceSyp: Number(e.price_syp || 0),
        purchasedAt: e.purchased_at ? new Date(e.purchased_at).getTime() : Date.now(),
        expiresAt:
          (e.purchased_at ? new Date(e.purchased_at).getTime() : Date.now()) +
          Number(e.validity_days || 7) * 86400 * 1000,
      };
    });
  const liveWalletUsd = Number((walletRows[0]?.balance_usd ?? authUser.balanceUsd ?? 0).toFixed(2));
  res.json({
    activeESimOrders: activeOrdersList,
    walletUsd: liveWalletUsd,
    walletSyp: Math.round(liveWalletUsd * serverConfig.usdToSypRate),
    syncSummary,
  });
});

// ============================================================================
// 6. API EXPLORER & LIVE METHOD TESTER
// ============================================================================

app.post('/api/grizzly/docs-tester', async (req, res) => {
  const { methodKey, params = {} } = req.body;
  const apiKey = serverConfig.grizzlyApiKey.trim();

  if (!apiKey) {
    return res.status(400).json({
      error: 'لا يوجد مفتاح API محفوظ حالياً. يرجى ضبط المفتاح في إعدادات الخادم لتجربة الاتصال المباشر.',
    });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    let targetUrl: URL;
    if (methodKey === 'GetStaticCryptoWallet') {
      targetUrl = new URL('https://api.grizzlysms.com/public/crypto/wallet');
      targetUrl.searchParams.set('api_key', apiKey);
      targetUrl.searchParams.set('coin', params.coin || 'usdt');
      targetUrl.searchParams.set('network', params.network || 'tron');
    } else {
      targetUrl = new URL('https://api.grizzlysms.com/stubs/handler_api.php');
      targetUrl.searchParams.set('api_key', apiKey);
      targetUrl.searchParams.set('action', methodKey);
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== '') {
          targetUrl.searchParams.set(k, String(v));
        }
      }
    }

    const startTime = Date.now();
    const response = await fetch(targetUrl.toString(), { signal: controller.signal });
    const rawText = await response.text();
    const latencyMs = Date.now() - startTime;

    if (methodKey === 'GetStaticCryptoWallet' && rawText.startsWith('{')) {
      try {
        const parsed = JSON.parse(rawText);
        if (parsed.wallet_address) {
          cachedStaticWalletTrx = parsed.wallet_address;
        }
      } catch {}
    }

    const maskedUrl = targetUrl.toString().replace(apiKey, maskKey(apiKey));

    let parsedJson: any = null;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {}

    res.json({
      methodKey,
      maskedUrl,
      status: response.status,
      latencyMs,
      rawResponse: rawText.slice(0, 15000),
      isJson: Boolean(parsedJson),
      parsedJson,
    });
  } catch (err: any) {
    res.status(500).json({
      error: `فشل الاتصال بخدمة التفعيل: ${err?.message || 'خطأ في الشبكة'}`,
    });
  } finally {
    clearTimeout(timeout);
  }
});

// ============================================================================
// 7. SECURE AUTHENTICATION (scrypt + Bearer Sessions + Google + Forgot Password)
// ============================================================================

interface AuthRecord {
  id: string;
  nameAr: string;
  email: string;
  canonicalEmail?: string;
  avatarUrl?: string;
  role: 'ADMIN' | 'MODERATOR' | 'RESELLER' | 'USER';
  isProtectedAdmin?: boolean;
  resellerTier?: 'SILVER' | 'GOLD';
  resellerDiscountPercent?: number;
  resellerApprovedAt?: number;
  transferMemoTag?: string;
  fraudScore?: number;
  strikesCount?: number;
  restrictedUntil?: number | null;
  restrictionReason?: string | null;
  authProvider: 'email' | 'google';
  passwordSalt?: string;
  passwordHash?: string;
  balanceUsd: number;
  totalSpentUsd: number;
  ordersCount: number;
  isSuspended?: boolean;
  lastActiveAt: number;
}

const OWNER_ADMIN_EMAIL = '3lishops@gmail.com';
const MAX_SESSION_TTL_SEC = 400 * 24 * 60 * 60; // Maximum browser cookie retention (400 days)
const MAX_SESSION_TTL_MS = MAX_SESSION_TTL_SEC * 1000;
const SESSION_COOKIE_NAME = 'alisim_session';

const authUsers = new Map<string, AuthRecord>();
const activeSessions = new Map<string, { userId: string; role?: string; expiresAt: number }>(
  Object.entries(
    readJsonFileSafe<Record<string, { userId: string; role?: string; expiresAt: number }>>(
      AUTH_SESSIONS_PATH,
      {}
    )
  ).filter(([, s]) => s && typeof s.userId === 'string' && Number(s.expiresAt || 0) > Date.now())
);

function persistAuthSessionsToDisk() {
  const now = Date.now();
  const serializable: Record<string, { userId: string; role?: string; expiresAt: number }> = {};
  for (const [k, v] of activeSessions.entries()) {
    if (v && v.expiresAt > now) serializable[k] = v;
  }
  writeJsonFileSafe(AUTH_SESSIONS_PATH, serializable);
}

const passwordResetCodes = new Map<string, { codeHash: string; salt: string; expiresAt: number }>();
let adminPasswordClaimed = false;

// ============================================================================
// 7A. SECURITY POLICY, EMAIL WHITELIST, ANTI-FRAUD ENGINE & RESELLER SYSTEM
// ============================================================================

interface ServerSecurityPolicy {
  strictAutoPayments: boolean;
  autoPaymentsPanicStop: boolean;
  enforceEmailWhitelist: boolean;
  allowedEmailDomains: string[];
  autoRestrictScoreThreshold: number;
  autoSuspendScoreThreshold: number;
}

interface ServerFraudEvent {
  id: string;
  userId: string;
  userNameAr: string;
  userEmail?: string;
  ipAddress: string;
  eventType:
    | 'DUPLICATE_REF_ATTEMPT'
    | 'DUPLICATE_RECEIPT_IMAGE'
    | 'FAKE_TOPUP_REJECTED'
    | 'VOUCHER_BRUTEFORCE'
    | 'EXCESSIVE_CANCEL_ABUSE'
    | 'MULTI_ACCOUNT_IP'
    | 'BLOCKED_DISPOSABLE_EMAIL'
    | 'AUTO_RESTRICTED'
    | 'AUTO_SUSPENDED';
  pointsAdded: number;
  totalScoreAfter: number;
  details: string;
  createdAt: number;
}

interface ServerResellerConfig {
  silverDiscountPercent: number;
  goldDiscountPercent: number;
  minDepositUsd: number;
  minMonthlySpendUsd: number;
  requireCleanSecurityRecord: boolean;
}

interface ServerResellerApplication {
  id: string;
  userId: string;
  userNameAr: string;
  userEmail: string;
  contactHandle: string;
  expectedMonthlyVolumeUsd: number;
  businessNote: string;
  currentBalanceUsd: number;
  totalSpentUsd: number;
  fraudScore: number;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  assignedTier?: 'SILVER' | 'GOLD';
  assignedDiscountPercent?: number;
  rejectionReason?: string;
  createdAt: number;
  reviewedAt?: number;
  reviewedBy?: string;
}

const DEFAULT_ALLOWED_EMAIL_DOMAINS = [
  'gmail.com',
  'googlemail.com',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'yahoo.com',
  'proton.me',
  'protonmail.com',
];

const securityPolicy: ServerSecurityPolicy = readJsonFileSafe<ServerSecurityPolicy>(
  SECURITY_POLICY_PATH,
  {
    strictAutoPayments: true,
    autoPaymentsPanicStop: false,
    enforceEmailWhitelist: true,
    allowedEmailDomains: DEFAULT_ALLOWED_EMAIL_DOMAINS,
    autoRestrictScoreThreshold: 60,
    autoSuspendScoreThreshold: 100,
  }
);

const fraudEvents: ServerFraudEvent[] = readJsonFileSafe<ServerFraudEvent[]>(FRAUD_EVENTS_PATH, []);

const resellerConfig: ServerResellerConfig = readJsonFileSafe<ServerResellerConfig>(
  RESELLER_CONFIG_PATH,
  {
    silverDiscountPercent: 10,
    goldDiscountPercent: 16,
    minDepositUsd: 50,
    minMonthlySpendUsd: 100,
    requireCleanSecurityRecord: true,
  }
);

const resellerApplications: ServerResellerApplication[] = readJsonFileSafe<
  ServerResellerApplication[]
>(RESELLER_APPS_PATH, []);

const ipRegistrationsMap = new Map<string, number[]>();
const userCancelAbuseMap = new Map<string, number[]>();
const voucherWrongAttemptsMap = new Map<string, { count: number; resetAt: number }>();

function persistSecurityPolicy() {
  writeJsonFileSafe(SECURITY_POLICY_PATH, securityPolicy);
}
function persistFraudEvents() {
  if (fraudEvents.length > 500) fraudEvents.length = 500;
  writeJsonFileSafe(FRAUD_EVENTS_PATH, fraudEvents);
}
function persistResellerConfig() {
  writeJsonFileSafe(RESELLER_CONFIG_PATH, resellerConfig);
}
function persistResellerApplications() {
  writeJsonFileSafe(RESELLER_APPS_PATH, resellerApplications);
}

function generateTransferMemoTag(seedId: string): string {
  const hash = crypto.createHash('sha256').update(seedId).digest('hex').slice(0, 5).toUpperCase();
  return `ALI-${hash}`;
}

function normalizeCanonicalEmail(rawEmail: string): string {
  const clean = String(rawEmail || '').trim().toLowerCase();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return clean;
  let local = clean.slice(0, atIdx);
  let domain = clean.slice(atIdx + 1);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  // Strip +alias on major providers
  const plusIdx = local.indexOf('+');
  if (plusIdx > 0) local = local.slice(0, plusIdx);
  // Strip dots in Gmail local-part (anti multi-account Gmail dot trick)
  if (domain === 'gmail.com') {
    local = local.replace(/\./g, '');
  }
  return `${local}@${domain}`;
}

function isEmailDomainAllowed(rawEmail: string): { allowed: boolean; domain: string } {
  const clean = String(rawEmail || '').trim().toLowerCase();
  const parts = clean.split('@');
  const domain = parts.length === 2 ? parts[1].trim() : '';
  if (!domain || !domain.includes('.')) return { allowed: false, domain };
  if (!securityPolicy.enforceEmailWhitelist) return { allowed: true, domain };
  const allowedList = securityPolicy.allowedEmailDomains.map((d) => d.trim().toLowerCase());
  return { allowed: allowedList.includes(domain), domain };
}

function checkUserRestriction(user: AuthRecord | null | undefined): {
  blocked: boolean;
  error?: string;
} {
  if (!user || user.role === 'ADMIN' || user.isProtectedAdmin) return { blocked: false };
  if (user.isSuspended) {
    return {
      blocked: true,
      error:
        user.restrictionReason ||
        'تم تقييد هذا الحساب تلقائياً بواسطة نظام الحماية من الاحتيال. يرجى التواصل مع الدعم الفني للمراجعة.',
    };
  }
  if (user.restrictedUntil && Date.now() < user.restrictedUntil) {
    const minsLeft = Math.max(1, Math.ceil((user.restrictedUntil - Date.now()) / 60_000));
    return {
      blocked: true,
      error: `حسابك مقيّد مؤقتاً لمدة ${minsLeft} دقيقة بسبب نشاط غير اعتيادي (${user.restrictionReason || 'حماية تلقائية'}).`,
    };
  }
  if (user.restrictedUntil && Date.now() >= user.restrictedUntil) {
    user.restrictedUntil = null;
  }
  return { blocked: false };
}

function recordFraudStrike(params: {
  user?: AuthRecord | null;
  userId?: string;
  userNameAr?: string;
  userEmail?: string;
  ipAddress: string;
  eventType: ServerFraudEvent['eventType'];
  points: number;
  details: string;
}) {
  const targetUser =
    params.user ||
    (params.userId
      ? Array.from(authUsers.values()).find((u) => u.id === params.userId)
      : undefined);

  // Never auto-restrict a protected Super Admin
  const isProtected = Boolean(targetUser?.role === 'ADMIN' || targetUser?.isProtectedAdmin);

  let nextScore = params.points;
  if (targetUser && !isProtected) {
    targetUser.fraudScore = Math.min(300, (targetUser.fraudScore || 0) + params.points);
    targetUser.strikesCount = (targetUser.strikesCount || 0) + 1;
    nextScore = targetUser.fraudScore;
  }

  const entry: ServerFraudEvent = {
    id: `frd-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    userId: targetUser?.id || params.userId || 'guest',
    userNameAr: targetUser?.nameAr || params.userNameAr || 'زائر / غير مسجل',
    userEmail: targetUser?.email || params.userEmail,
    ipAddress: params.ipAddress || 'unknown',
    eventType: params.eventType,
    pointsAdded: params.points,
    totalScoreAfter: nextScore,
    details: params.details.slice(0, 240),
    createdAt: Date.now(),
  };
  fraudEvents.unshift(entry);

  // Graduated Automated Restriction Enforcement
  if (targetUser && !isProtected) {
    if (
      targetUser.fraudScore! >= securityPolicy.autoSuspendScoreThreshold &&
      !targetUser.isSuspended
    ) {
      targetUser.isSuspended = true;
      targetUser.restrictedUntil = Date.now() + 24 * 3600_000;
      targetUser.restrictionReason = `إيقاف تلقائي لتجاوز نقاط المخاطر (${targetUser.fraudScore} نقطة): ${params.details}`;
      fraudEvents.unshift({
        id: `frd-sus-${Date.now().toString(36)}`,
        userId: targetUser.id,
        userNameAr: targetUser.nameAr,
        userEmail: targetUser.email,
        ipAddress: params.ipAddress || 'unknown',
        eventType: 'AUTO_SUSPENDED',
        pointsAdded: 0,
        totalScoreAfter: targetUser.fraudScore!,
        details: `تم تعليق الحساب تلقائياً لمدة 24 ساعة بعد الوصول إلى ${targetUser.fraudScore} نقطة مخاطرة.`,
        createdAt: Date.now(),
      });
    } else if (
      targetUser.fraudScore! >= securityPolicy.autoRestrictScoreThreshold &&
      (!targetUser.restrictedUntil || Date.now() > targetUser.restrictedUntil)
    ) {
      targetUser.restrictedUntil = Date.now() + 30 * 60_000;
      targetUser.restrictionReason = `تقييد مؤقت (30 دقيقة) بسبب نشاط مشبوه (${targetUser.fraudScore} نقطة)`;
      fraudEvents.unshift({
        id: `frd-rst-${Date.now().toString(36)}`,
        userId: targetUser.id,
        userNameAr: targetUser.nameAr,
        userEmail: targetUser.email,
        ipAddress: params.ipAddress || 'unknown',
        eventType: 'AUTO_RESTRICTED',
        pointsAdded: 0,
        totalScoreAfter: targetUser.fraudScore!,
        details: `تم فرض تقييد تلقائي لمدة 30 دقيقة بعد الوصول إلى ${targetUser.fraudScore} نقطة مخاطرة.`,
        createdAt: Date.now(),
      });
    }
  }

  persistFraudEvents();
}

function hashSecret(password: string, salt?: string): { salt: string; hash: string } {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto
    .createHash('sha256')
    .update(`alisim_v1::${s}::${password}`)
    .digest('hex');
  return { salt: s, hash: derived };
}

function verifySecret(password: string, salt: string, expectedHash: string): boolean {
  if (!salt || !expectedHash) return false;
  const sha256Hash = crypto
    .createHash('sha256')
    .update(`alisim_v1::${salt}::${password}`)
    .digest('hex');
  if (sha256Hash.length === expectedHash.length) {
    try {
      const a = Buffer.from(sha256Hash, 'hex');
      const b = Buffer.from(expectedHash, 'hex');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
    } catch {
      // ignore buffer error
    }
  }
  try {
    const scryptHash = crypto.scryptSync(password, salt, 64).toString('hex');
    const a = Buffer.from(scryptHash, 'hex');
    const b = Buffer.from(expectedHash, 'hex');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
  } catch {
    // ignore scrypt error
  }
  return false;
}

function isSafeHttpUrl(url: string | undefined): boolean {
  if (!url) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function sanitizeUser(u: AuthRecord) {
  if (!u.transferMemoTag) {
    u.transferMemoTag = generateTransferMemoTag(u.id);
  }
  const kyc = getCachedKycStatus(u.id);
  return {
    id: u.id,
    nameAr: u.nameAr,
    emailOrPhone: u.email,
    avatarUrl: u.avatarUrl,
    role: u.role,
    isProtectedAdmin: Boolean(u.isProtectedAdmin || u.email === OWNER_ADMIN_EMAIL || u.role === 'ADMIN'),
    resellerTier: u.resellerTier,
    resellerDiscountPercent: u.resellerDiscountPercent,
    resellerApprovedAt: u.resellerApprovedAt,
    transferMemoTag: u.transferMemoTag,
    fraudScore: u.fraudScore || 0,
    restrictedUntil: u.restrictedUntil || null,
    restrictionReason: u.restrictionReason || null,
    authProvider: u.authProvider,
    kycStatus: kyc.kycStatus,
    kycRejectionReason: kyc.kycRejectionReason,
    balanceUsd: u.balanceUsd,
    totalSpentUsd: u.totalSpentUsd,
    ordersCount: u.ordersCount,
    isSuspended: Boolean(u.isSuspended),
    lastActiveAt: u.lastActiveAt,
  };
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function isHttpsRequest(req: express.Request): boolean {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  if (forwardedProto.includes('https')) return true;
  if (req.secure) return true;
  const origin = String(req.headers.origin || '').toLowerCase();
  if (origin.startsWith('https://')) return true;
  const referer = String(req.headers.referer || '').toLowerCase();
  return referer.startsWith('https://');
}

function setSessionCookie(req: express.Request, res: express.Response, token: string) {
  const isHttps = isHttpsRequest(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${MAX_SESSION_TTL_SEC}`,
    `Expires=${new Date(Date.now() + MAX_SESSION_TTL_MS).toUTCString()}`,
    'HttpOnly',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isHttps) {
    attrs.push('Secure', 'Partitioned');
  }
  res.append('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: express.Request, res: express.Response) {
  const isHttps = isHttpsRequest(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    'HttpOnly',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isHttps) {
    attrs.push('Secure', 'Partitioned');
  }
  res.append('Set-Cookie', attrs.join('; '));
}

function extractRequestToken(req: express.Request): { token: string | null; viaCookie: boolean } {
  const header = String(req.headers.authorization || '');
  if (header.startsWith('Bearer ')) {
    const t = header.slice(7).trim();
    if (t && !t.startsWith('sb_publishable_') && !t.startsWith('eyJ')) {
      return { token: t, viaCookie: false };
    }
  }
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    return { token: cookieToken, viaCookie: true };
  }
  return { token: null, viaCookie: false };
}

function isCookieOnlyMutationCsrfSafe(req: express.Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (String(req.headers['x-requested-with'] || '').trim() === 'alisim') return true;
  const origin = String(req.headers.origin || '').trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (origin && host) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  return false;
}

function createSessionToken(userId: string, role = 'USER'): string {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = Date.now() + MAX_SESSION_TTL_MS;
  activeSessions.set(token, { userId, role, expiresAt });
  persistAuthSessionsToDisk();
  supabaseUpsert('auth_sessions', [{ token, user_id: userId, role, expires_at: expiresAt }], 'token').catch(
    () => {}
  );
  return token;
}

function getAuthUserFromRequest(req: express.Request): AuthRecord | null {
  const { token, viaCookie } = extractRequestToken(req);
  if (!token) return null;
  if (viaCookie && !isCookieOnlyMutationCsrfSafe(req)) return null;
  const sess = activeSessions.get(token);
  if (!sess) return null;
  if (Date.now() > sess.expiresAt) {
    activeSessions.delete(token);
    persistAuthSessionsToDisk();
    return null;
  }
  const usr = Array.from(authUsers.values()).find((u) => u.id === sess.userId);
  return usr || null;
}

async function resolveAuthUserFromRequest(req: express.Request): Promise<AuthRecord | null> {
  const { token, viaCookie } = extractRequestToken(req);
  if (!token) return null;
  if (viaCookie && !isCookieOnlyMutationCsrfSafe(req)) return null;

  let sess = activeSessions.get(token);
  if (!sess) {
    const rows = await supabaseSelect<any>(
      'auth_sessions',
      `?token=eq.${encodeURIComponent(token)}&limit=1`
    );
    const dbSess = rows[0];
    if (!dbSess) return null;
    const exp = Number(dbSess.expires_at || 0);
    if (Date.now() > exp) {
      supabaseDelete('auth_sessions', `token=eq.${encodeURIComponent(token)}`).catch(() => {});
      return null;
    }
    sess = { userId: String(dbSess.user_id), role: String(dbSess.role || 'USER'), expiresAt: exp };
    activeSessions.set(token, sess);
    persistAuthSessionsToDisk();
  }

  if (Date.now() > sess.expiresAt) {
    activeSessions.delete(token);
    persistAuthSessionsToDisk();
    supabaseDelete('auth_sessions', `token=eq.${encodeURIComponent(token)}`).catch(() => {});
    return null;
  }

  let usr = Array.from(authUsers.values()).find((u) => u.id === sess!.userId);
  if (!usr) {
    const uRows = await supabaseSelect<any>(
      'auth_users',
      `?id=eq.${encodeURIComponent(sess.userId)}&limit=1`
    );
    const dbRow = uRows[0];
    if (dbRow?.email) {
      usr = await syncAuthUserFromSupabase(String(dbRow.email));
    }
  }
  if (usr) {
    (req as any).authSessionToken = token;
  }
  return usr || null;
}

async function requireAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
  const user = await resolveAuthUserFromRequest(req);
  if (!user) {
    return res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً.' });
  }
  if (user.isSuspended && !req.path.startsWith('/api/support')) {
    return res.status(403).json({
      error:
        user.restrictionReason ||
        'تم إيقاف هذا الحساب مؤقتاً من قبل الإدارة. يمكنك التواصل مع الدعم الفني فقط.',
    });
  }
  (req as any).authUser = user;
  next();
}

async function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
  const user = await resolveAuthUserFromRequest(req);
  if (!user || user.role !== 'ADMIN') {
    return res.status(403).json({ error: 'صلاحيات المدير العام مطلوبة لتنفيذ هذا الإجراء.' });
  }
  (req as any).authUser = user;
  next();
}

async function requireStaff(req: express.Request, res: express.Response, next: express.NextFunction) {
  const user = await resolveAuthUserFromRequest(req);
  if (!user || (user.role !== 'ADMIN' && user.role !== 'MODERATOR')) {
    return res.status(403).json({ error: 'صلاحيات الإدارة أو الإشراف مطلوبة لتنفيذ هذا الإجراء.' });
  }
  if (user.isSuspended) {
    return res.status(403).json({ error: 'هذا الحساب موقوف حالياً.' });
  }
  (req as any).authUser = user;
  next();
}

// Seed initial owner admin metadata (immutable protected Super Admin — real $0 initial balance)
authUsers.set(OWNER_ADMIN_EMAIL, {
  id: 'usr-admin-1',
  nameAr: 'علي — المدير العام',
  email: OWNER_ADMIN_EMAIL,
  canonicalEmail: normalizeCanonicalEmail(OWNER_ADMIN_EMAIL),
  role: 'ADMIN',
  isProtectedAdmin: true,
  transferMemoTag: generateTransferMemoTag('usr-admin-1'),
  authProvider: 'email',
  balanceUsd: 0,
  totalSpentUsd: 0,
  ordersCount: 0,
  lastActiveAt: Date.now(),
});

async function syncAuthUserFromSupabase(email: string): Promise<AuthRecord | undefined> {
  const cleanEmail = email.trim().toLowerCase();
  try {
    const rows = await supabaseSelect<any>(
      'auth_users',
      `?email=eq.${encodeURIComponent(cleanEmail)}&limit=1`
    );
    const dbRow = rows[0];
    if (dbRow) {
      const existing = authUsers.get(cleanEmail);
      const record: AuthRecord = {
        id: String(dbRow.id || existing?.id || `usr-${Date.now().toString(36)}`),
        nameAr: String(dbRow.name_ar || existing?.nameAr || cleanEmail.split('@')[0]),
        email: cleanEmail,
        canonicalEmail: String(dbRow.canonical_email || normalizeCanonicalEmail(cleanEmail)),
        avatarUrl: dbRow.avatar_url || existing?.avatarUrl || undefined,
        role: (dbRow.role || existing?.role || 'USER') as any,
        isProtectedAdmin: Boolean(
          dbRow.is_protected_admin || cleanEmail === OWNER_ADMIN_EMAIL || dbRow.role === 'ADMIN'
        ),
        resellerTier: dbRow.reseller_tier || existing?.resellerTier,
        resellerDiscountPercent:
          dbRow.reseller_discount_percent != null
            ? Number(dbRow.reseller_discount_percent)
            : existing?.resellerDiscountPercent,
        resellerApprovedAt:
          dbRow.reseller_approved_at != null
            ? Number(dbRow.reseller_approved_at)
            : existing?.resellerApprovedAt,
        transferMemoTag:
          dbRow.transfer_memo_tag ||
          existing?.transferMemoTag ||
          generateTransferMemoTag(String(dbRow.id || 'usr')),
        fraudScore: Number(dbRow.fraud_score ?? existing?.fraudScore ?? 0),
        strikesCount: Number(dbRow.strikes_count ?? existing?.strikesCount ?? 0),
        restrictedUntil: dbRow.restricted_until ?? existing?.restrictedUntil ?? null,
        restrictionReason: dbRow.restriction_reason ?? existing?.restrictionReason ?? null,
        authProvider: (dbRow.auth_provider || existing?.authProvider || 'email') as any,
        passwordSalt: dbRow.password_salt || existing?.passwordSalt,
        passwordHash: dbRow.password_hash || existing?.passwordHash,
        balanceUsd: Number(dbRow.balance_usd ?? existing?.balanceUsd ?? 0),
        totalSpentUsd: Number(dbRow.total_spent_usd ?? existing?.totalSpentUsd ?? 0),
        ordersCount: Number(dbRow.orders_count ?? existing?.ordersCount ?? 0),
        isSuspended: Boolean(dbRow.is_suspended ?? existing?.isSuspended ?? false),
        lastActiveAt: Number(dbRow.last_active_at || Date.now()),
      };
      authUsers.set(cleanEmail, record);
      if (cleanEmail === OWNER_ADMIN_EMAIL) {
        userWalletUsd = record.balanceUsd;
      }
      return record;
    }
  } catch {
    // ignore network error
  }
  return authUsers.get(cleanEmail);
}

app.get('/api/auth/status', (_req, res) => {
  res.json({
    adminClaimed: true,
    hasEnvAdminPasscode: false,
    enforceEmailWhitelist: securityPolicy.enforceEmailWhitelist,
    allowedEmailDomains: securityPolicy.allowedEmailDomains,
  });
});

app.post('/api/auth/register', async (req, res) => {
  const nameAr = String(req.body?.nameAr || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const clientIp = req.ip || 'unknown';

  if (!nameAr || nameAr.length < 2) {
    return res.status(400).json({ error: 'يرجى إدخال الاسم الكامل (حرفين على الأقل).' });
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح.' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'كلمة المرور يجب أن تكون 6 محارف على الأقل.' });
  }

  // Enforce Trusted Email Domain Whitelist (Blocks temporary / disposable emails!)
  const domainCheck = isEmailDomainAllowed(email);
  if (!domainCheck.allowed && email !== OWNER_ADMIN_EMAIL) {
    recordFraudStrike({
      userNameAr: nameAr,
      userEmail: email,
      ipAddress: clientIp,
      eventType: 'BLOCKED_DISPOSABLE_EMAIL',
      points: 15,
      details: `محاولة تسجيل ببريد غير معتمد أو مؤقت (@${domainCheck.domain})`,
    });
    return res.status(400).json({
      code: 'EMAIL_DOMAIN_NOT_ALLOWED',
      error: `التسجيل مسموح فقط عبر مزودي البريد الموثوقين (Gmail, Hotmail, Outlook, iCloud, Yahoo, Proton). النطاق @${domainCheck.domain} غير مدعوم.`,
    });
  }

  const existing = await syncAuthUserFromSupabase(email);
  const canonical = normalizeCanonicalEmail(email);
  const canonicalConflict = Array.from(authUsers.values()).find(
    (u) => (u.canonicalEmail || normalizeCanonicalEmail(u.email)) === canonical
  );

  if (existing || canonicalConflict) {
    return res.status(409).json({
      error:
        'هذا البريد الإلكتروني (أو صيغة بديلة منه مثل نقاط أو + في Gmail) مسجل مسبقاً. يرجى تسجيل الدخول.',
    });
  }

  // Track multi-account registration velocity from same IP
  const nowTs = Date.now();
  const ipRegs = (ipRegistrationsMap.get(clientIp) || []).filter((t) => nowTs - t < 24 * 3600_000);
  ipRegs.push(nowTs);
  ipRegistrationsMap.set(clientIp, ipRegs);

  const { salt, hash } = hashSecret(password);
  const newUserId = `usr-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  const newUser: AuthRecord = {
    id: newUserId,
    nameAr,
    email,
    canonicalEmail: canonical,
    role: 'USER',
    transferMemoTag: generateTransferMemoTag(newUserId),
    fraudScore: 0,
    strikesCount: 0,
    authProvider: 'email',
    passwordSalt: salt,
    passwordHash: hash,
    balanceUsd: 0,
    totalSpentUsd: 0,
    ordersCount: 0,
    lastActiveAt: Date.now(),
  };

  authUsers.set(email, newUser);
  supabaseUpsert('auth_users', [
    {
      id: newUser.id,
      email: newUser.email,
      canonical_email: newUser.canonicalEmail,
      name_ar: newUser.nameAr,
      role: newUser.role,
      is_protected_admin: false,
      transfer_memo_tag: newUser.transferMemoTag,
      auth_provider: 'email',
      password_salt: salt,
      password_hash: hash,
      balance_usd: 0,
      total_spent_usd: 0,
      orders_count: 0,
      is_suspended: false,
      last_active_at: Date.now(),
    },
  ]).catch(() => {});
  supabaseSyncWallet(newUser.id, newUser.nameAr, newUser.email, 0, newUser.role, 0, 0).catch(() => {});
  if (ipRegs.length > 3) {
    recordFraudStrike({
      user: newUser,
      ipAddress: clientIp,
      eventType: 'MULTI_ACCOUNT_IP',
      points: 40,
      details: `تسجيل ${ipRegs.length} حسابات متعددة من نفس عنوان IP خلال 24 ساعة`,
    });
  }
  const token = createSessionToken(newUser.id, newUser.role);
  setSessionCookie(req, res, token);

  // Dispatch branded 6-digit email verification code automatically (non-blocking)
  let emailVerificationSent = false;
  try {
    const emailRes = await issueAndSendEmailVerificationCode(newUser);
    emailVerificationSent = emailRes.sent;
  } catch {}

  res.json({
    token,
    user: { ...sanitizeUser(newUser), emailVerified: false, twoFactorEnabled: false },
    emailVerificationSent,
  });
});

app.post('/api/auth/login', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!email || !password) {
    return res.status(400).json({ error: 'يرجى إدخال البريد الإلكتروني وكلمة المرور.' });
  }

  const user = await syncAuthUserFromSupabase(email);
  if (!user) {
    return res.status(401).json({ error: 'بيانات الدخول غير صحيحة.' });
  }
  if (user.isSuspended) {
    return res.status(403).json({ error: 'هذا الحساب موقوف حالياً من الإدارة.' });
  }

  if (!user.passwordSalt || !user.passwordHash || !verifySecret(password, user.passwordSalt, user.passwordHash)) {
    return res.status(401).json({ error: 'البريد الإلكتروني أو كلمة المرور غير صحيحة.' });
  }

  const secFlags = await getUserSecurityFlags(user.id, user.authProvider);
  if (secFlags.twoFactorEnabled) {
    const pending2faToken = crypto.randomBytes(24).toString('hex');
    const pendingMap = await getKvValue<Record<string, { userId: string; email: string; expiresAt: number; attempts: number }>>(
      'pending_2fa_logins',
      {}
    );
    const now = Date.now();
    const cleaned: Record<string, { userId: string; email: string; expiresAt: number; attempts: number }> = {};
    for (const [k, v] of Object.entries(pendingMap || {})) {
      if (v && Number(v.expiresAt) > now) cleaned[k] = v;
    }
    cleaned[sha256Hex(pending2faToken)] = {
      userId: user.id,
      email: user.email,
      expiresAt: now + 5 * 60_000,
      attempts: 0,
    };
    await setKvValue('pending_2fa_logins', cleaned);
    return res.json({
      requires2FA: true,
      pending2faToken,
      email: user.email,
      message: 'يرجى إدخال رمز المصادقة الثنائية (6 أرقام) من تطبيق Authenticator لإتمام الدخول.',
    });
  }

  user.lastActiveAt = Date.now();
  const token = createSessionToken(user.id, user.role);
  setSessionCookie(req, res, token);
  res.json({
    token,
    user: {
      ...sanitizeUser(user),
      emailVerified: secFlags.emailVerified,
      twoFactorEnabled: secFlags.twoFactorEnabled,
    },
  });
});

// ============================================================================
// REAL TOTP 2FA (RFC 6238) + BRANDED EMAIL OTP VERIFICATION & ADMIN MAIL CONFIG
// ============================================================================

interface StoredUser2faConfig {
  enabled: boolean;
  secret?: string;
  pendingSecret?: string;
  backupCodeHashes: string[];
  enabledAt?: number;
  lastUsedStep?: number;
}

interface StoredEmailOtpRecord {
  email: string;
  codeHash: string;
  salt: string;
  expiresAt: number;
  attempts: number;
  lastSentAt: number;
  hourlyCount: number;
  hourlyWindowStart: number;
}

async function getEffectiveEmailDeliveryConfig(): Promise<EmailDeliveryConfig> {
  const kvCfg = await getKvValue<Partial<EmailDeliveryConfig>>('email_delivery_config', {});
  const envResend = (process.env.RESEND_API_KEY || '').trim();
  const envBrevo = (process.env.BREVO_API_KEY || '').trim();
  const envFrom = (process.env.MAIL_FROM || '').trim();
  const envName = (process.env.MAIL_FROM_NAME || 'alisim').trim();

  if (kvCfg && kvCfg.provider && kvCfg.provider !== 'none' && kvCfg.apiKey) {
    return {
      provider: kvCfg.provider === 'brevo' ? 'brevo' : 'resend',
      apiKey: String(kvCfg.apiKey).trim(),
      fromEmail: String(kvCfg.fromEmail || envFrom || '').trim(),
      fromName: String(kvCfg.fromName || envName || 'alisim').trim(),
    };
  }
  if (envResend) {
    return { provider: 'resend', apiKey: envResend, fromEmail: envFrom, fromName: envName };
  }
  if (envBrevo) {
    return { provider: 'brevo', apiKey: envBrevo, fromEmail: envFrom, fromName: envName };
  }
  return { provider: 'none', apiKey: '', fromEmail: envFrom, fromName: envName };
}

async function getUserSecurityFlags(
  userId: string,
  authProvider?: string
): Promise<{ twoFactorEnabled: boolean; emailVerified: boolean; backupCodesRemaining: number }> {
  const [twoFaMap, emailMap] = await Promise.all([
    getKvValue<Record<string, StoredUser2faConfig>>('user_2fa_configs', {}),
    getKvValue<Record<string, { verified: boolean; verifiedAt?: number }>>('user_email_verifications', {}),
  ]);
  const rec2fa = twoFaMap?.[userId];
  const recEmail = emailMap?.[userId];
  return {
    twoFactorEnabled: Boolean(rec2fa?.enabled && rec2fa?.secret),
    emailVerified: Boolean(recEmail?.verified || authProvider === 'google'),
    backupCodesRemaining: Array.isArray(rec2fa?.backupCodeHashes) ? rec2fa.backupCodeHashes.length : 0,
  };
}

async function issueAndSendEmailVerificationCode(user: AuthRecord): Promise<{
  ok: boolean;
  sent: boolean;
  retryAfterSec?: number;
  error?: string;
  message: string;
}> {
  const otpMap = await getKvValue<Record<string, StoredEmailOtpRecord>>('email_verification_codes', {});
  const now = Date.now();
  const existing = otpMap?.[user.id];

  if (existing && now - Number(existing.lastSentAt || 0) < 60_000) {
    const retryAfterSec = Math.ceil((60_000 - (now - Number(existing.lastSentAt))) / 1000);
    return {
      ok: false,
      sent: false,
      retryAfterSec,
      error: `يرجى الانتظار ${retryAfterSec} ثانية قبل طلب رمز تأكيد جديد.`,
      message: `يرجى الانتظار ${retryAfterSec} ثانية قبل طلب رمز جديد.`,
    };
  }

  const withinHour = existing && now - Number(existing.hourlyWindowStart || 0) < 3600_000;
  const hourlyCount = withinHour ? Number(existing.hourlyCount || 0) : 0;
  if (hourlyCount >= 5) {
    return {
      ok: false,
      sent: false,
      retryAfterSec: 600,
      error: 'تجاوزت الحد المسموح به لطلبات الرمز خلال هذه الساعة. يرجى المحاولة لاحقاً.',
      message: 'تجاوزت الحد المسموح به لطلبات الرمز.',
    };
  }

  const code = String(crypto.randomInt(100000, 999999));
  const salt = crypto.randomBytes(12).toString('hex');
  const codeHash = sha256Hex(`${salt}::${code}`);

  const nextMap = { ...(otpMap || {}) };
  nextMap[user.id] = {
    email: user.email,
    codeHash,
    salt,
    expiresAt: now + 15 * 60_000,
    attempts: 0,
    lastSentAt: now,
    hourlyCount: hourlyCount + 1,
    hourlyWindowStart: withinHour ? existing!.hourlyWindowStart : now,
  };
  await setKvValue('email_verification_codes', nextMap);

  const emailCfg = await getEffectiveEmailDeliveryConfig();
  const brandName = emailCfg.fromName || 'alisim';
  const html = buildVerificationEmailHtml({
    platformName: brandName,
    recipientName: user.nameAr || user.email.split('@')[0],
    code,
    expiresMinutes: 15,
    purposeTitle: 'تأكيد البريد الإلكتروني لحسابك',
  });

  const sendRes = await sendPlatformEmail(emailCfg, {
    to: user.email,
    recipientName: user.nameAr,
    subject: `رمز تأكيد البريد الإلكتروني (${code}) — ${brandName}`,
    html,
  });

  if (!sendRes.sent) {
    return {
      ok: true,
      sent: false,
      message: sendRes.error || 'تعذر إرسال البريد الإلكتروني حالياً. يرجى التواصل مع الإدارة لتفعيل مزود البريد.',
    };
  }
  return {
    ok: true,
    sent: true,
    message: `تم إرسال رمز التأكيد (6 أرقام) إلى ${user.email} بنجاح! صالح لمدة 15 دقيقة.`,
  };
}

app.get('/api/auth/security/status', requireAuth, async (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  const [flags, emailCfg] = await Promise.all([
    getUserSecurityFlags(user.id, user.authProvider),
    getEffectiveEmailDeliveryConfig(),
  ]);
  res.json({
    ...flags,
    email: user.email,
    emailProviderConfigured: emailCfg.provider !== 'none' && Boolean(emailCfg.apiKey),
  });
});

app.post('/api/auth/2fa/setup', requireAuth, async (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  const twoFaMap = await getKvValue<Record<string, StoredUser2faConfig>>('user_2fa_configs', {});
  const existing = twoFaMap?.[user.id];
  if (existing?.enabled && existing?.secret) {
    return res.status(400).json({ error: 'المصادقة الثنائية مفعّلة بالفعل لهذا الحساب.' });
  }
  const secret = generateBase32Secret(20);
  const nextMap: Record<string, StoredUser2faConfig> = {
    ...(twoFaMap || {}),
    [user.id]: {
      enabled: false,
      pendingSecret: secret,
      backupCodeHashes: [],
    },
  };
  await setKvValue('user_2fa_configs', nextMap);
  const issuer = (process.env.MAIL_FROM_NAME || 'alisim').trim() || 'alisim';
  const otpauthUrl = buildTotpOtpAuthUrl(user.email, secret, issuer);
  res.json({ secret, otpauthUrl, issuer });
});

app.post('/api/auth/2fa/enable', requireAuth, async (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  const code = String(req.body?.code || '').trim();
  const twoFaMap = await getKvValue<Record<string, StoredUser2faConfig>>('user_2fa_configs', {});
  const rec = twoFaMap?.[user.id];
  if (!rec?.pendingSecret) {
    return res.status(400).json({ error: 'يرجى بدء إعداد المصادقة الثنائية أولاً وتوليد رمز QR.' });
  }
  const verified = verifyTotpCode(rec.pendingSecret, code, 1);
  if (!verified.valid) {
    return res.status(400).json({ error: 'رمز التحقق غير صحيح. تأكد من ضبط وقت جهازك وأدخل الرمز الحالي المكون من 6 أرقام.' });
  }
  const recovery = generateRecoveryCodes(8);
  const nextMap: Record<string, StoredUser2faConfig> = {
    ...(twoFaMap || {}),
    [user.id]: {
      enabled: true,
      secret: rec.pendingSecret,
      backupCodeHashes: recovery.hashes,
      enabledAt: Date.now(),
      lastUsedStep: verified.matchedStep,
    },
  };
  await setKvValue('user_2fa_configs', nextMap);
  res.json({ ok: true, enabled: true, backupCodes: recovery.plain });
});

app.post('/api/auth/2fa/disable', requireAuth, async (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  const code = String(req.body?.code || '').trim();
  const twoFaMap = await getKvValue<Record<string, StoredUser2faConfig>>('user_2fa_configs', {});
  const rec = twoFaMap?.[user.id];
  if (!rec?.enabled || !rec?.secret) {
    return res.status(400).json({ error: 'المصادقة الثنائية غير مفعّلة لهذا الحساب.' });
  }
  const totpCheck = verifyTotpCode(rec.secret, code, 1, rec.lastUsedStep);
  const normHash = hashNormalizedToken(code);
  const backupMatchIdx = (rec.backupCodeHashes || []).findIndex((h) => constantTimeHexEqual(h, normHash));
  if (!totpCheck.valid && backupMatchIdx === -1) {
    return res.status(400).json({ error: 'رمز المصادقة الثنائية أو رمز الاسترداد غير صحيح.' });
  }
  const nextMap = { ...(twoFaMap || {}) };
  delete nextMap[user.id];
  await setKvValue('user_2fa_configs', nextMap);
  res.json({ ok: true, enabled: false });
});

app.post('/api/auth/login/verify-2fa', async (req, res) => {
  const pendingToken = String(req.body?.pending2faToken || '').trim();
  const code = String(req.body?.code || '').trim();
  if (!pendingToken || !code) {
    return res.status(400).json({ error: 'يرجى إدخال رمز المصادقة الثنائية لإتمام تسجيل الدخول.' });
  }
  const tokenHash = sha256Hex(pendingToken);
  const pendingMap = await getKvValue<Record<string, { userId: string; email: string; expiresAt: number; attempts: number }>>(
    'pending_2fa_logins',
    {}
  );
  const entry = pendingMap?.[tokenHash];
  if (!entry || Date.now() > Number(entry.expiresAt || 0)) {
    return res.status(401).json({ error: 'انتهت صلاحية جلسة التحقق بخطوتين. يرجى تسجيل الدخول مجدداً.' });
  }
  if (Number(entry.attempts || 0) >= 5) {
    const nextPending = { ...(pendingMap || {}) };
    delete nextPending[tokenHash];
    await setKvValue('pending_2fa_logins', nextPending);
    return res.status(429).json({ error: 'تم تجاوز عدد المحاولات المسموح بها. يرجى إعادة تسجيل الدخول.' });
  }

  const twoFaMap = await getKvValue<Record<string, StoredUser2faConfig>>('user_2fa_configs', {});
  const rec = twoFaMap?.[entry.userId];
  if (!rec?.enabled || !rec?.secret) {
    return res.status(400).json({ error: 'تعذر التحقق من إعدادات المصادقة الثنائية.' });
  }

  const totpCheck = verifyTotpCode(rec.secret, code, 1, rec.lastUsedStep);
  const normHash = hashNormalizedToken(code);
  const backupIdx = (rec.backupCodeHashes || []).findIndex((h) => constantTimeHexEqual(h, normHash));

  if (!totpCheck.valid && backupIdx === -1) {
    const nextPending = { ...(pendingMap || {}) };
    nextPending[tokenHash] = { ...entry, attempts: Number(entry.attempts || 0) + 1 };
    await setKvValue('pending_2fa_logins', nextPending);
    return res.status(401).json({ error: 'رمز المصادقة الثنائية غير صحيح. حاول مجدداً.' });
  }

  // Consume single-use pending token & update anti-replay step / backup code list
  const nextPending = { ...(pendingMap || {}) };
  delete nextPending[tokenHash];
  const updated2fa: StoredUser2faConfig = {
    ...rec,
    lastUsedStep: totpCheck.valid ? totpCheck.matchedStep : rec.lastUsedStep,
    backupCodeHashes:
      backupIdx !== -1
        ? rec.backupCodeHashes.filter((_, idx) => idx !== backupIdx)
        : rec.backupCodeHashes,
  };
  await Promise.all([
    setKvValue('pending_2fa_logins', nextPending),
    setKvValue('user_2fa_configs', { ...(twoFaMap || {}), [entry.userId]: updated2fa }),
  ]);

  const user = await syncAuthUserFromSupabase(entry.email);
  if (!user) return res.status(404).json({ error: 'الحساب غير موجود.' });
  user.lastActiveAt = Date.now();
  const token = createSessionToken(user.id, user.role);
  setSessionCookie(req, res, token);
  const flags = await getUserSecurityFlags(user.id, user.authProvider);
  res.json({
    token,
    user: { ...sanitizeUser(user), emailVerified: flags.emailVerified, twoFactorEnabled: flags.twoFactorEnabled },
  });
});

app.post('/api/auth/email/send-code', requireAuth, async (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  const flags = await getUserSecurityFlags(user.id, user.authProvider);
  if (flags.emailVerified) {
    return res.json({ ok: true, sent: false, alreadyVerified: true, message: 'بريدك الإلكتروني مؤكد بالفعل ✓' });
  }
  const result = await issueAndSendEmailVerificationCode(user);
  if (!result.ok) {
    return res.status(429).json({ error: result.error, retryAfterSec: result.retryAfterSec });
  }
  res.json({
    ok: true,
    sent: result.sent,
    email: user.email,
    expiresInSec: 900,
    message: result.message,
  });
});

app.post('/api/auth/email/verify-code', requireAuth, async (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  const code = String(req.body?.code || '').trim();
  if (!/^\d{6}$/.test(code)) {
    return res.status(400).json({ error: 'يرجى إدخال رمز التأكيد المكوّن من 6 أرقام.' });
  }
  const otpMap = await getKvValue<Record<string, StoredEmailOtpRecord>>('email_verification_codes', {});
  const rec = otpMap?.[user.id];
  if (!rec || Date.now() > Number(rec.expiresAt || 0)) {
    return res.status(400).json({ error: 'انتهت صلاحية رمز التأكيد أو لم يتم طلبه بعد. اطلب رمزاً جديداً.' });
  }
  if (Number(rec.attempts || 0) >= 5) {
    const nextMap = { ...(otpMap || {}) };
    delete nextMap[user.id];
    await setKvValue('email_verification_codes', nextMap);
    return res.status(429).json({ error: 'تم تجاوز المحاولات المسموح بها. يرجى طلب رمز تأكيد جديد.' });
  }
  const candidateHash = sha256Hex(`${rec.salt}::${code}`);
  if (!constantTimeHexEqual(candidateHash, rec.codeHash)) {
    const nextMap = { ...(otpMap || {}), [user.id]: { ...rec, attempts: Number(rec.attempts || 0) + 1 } };
    await setKvValue('email_verification_codes', nextMap);
    return res.status(400).json({ error: 'رمز تأكيد البريد غير صحيح.' });
  }

  const nextOtpMap = { ...(otpMap || {}) };
  delete nextOtpMap[user.id];
  const emailVerMap = await getKvValue<Record<string, { verified: boolean; verifiedAt: number }>>(
    'user_email_verifications',
    {}
  );
  await Promise.all([
    setKvValue('email_verification_codes', nextOtpMap),
    setKvValue('user_email_verifications', {
      ...(emailVerMap || {}),
      [user.id]: { verified: true, verifiedAt: Date.now() },
    }),
  ]);
  res.json({ ok: true, emailVerified: true, message: 'تم تأكيد بريدك الإلكتروني بنجاح ✓' });
});

app.get('/api/admin/email-settings', requireAdmin, async (_req, res) => {
  const cfg = await getEffectiveEmailDeliveryConfig();
  res.json({
    provider: cfg.provider,
    fromEmail: cfg.fromEmail,
    fromName: cfg.fromName,
    hasApiKey: Boolean(cfg.apiKey),
    maskedApiKey: maskKey(cfg.apiKey),
  });
});

app.post('/api/admin/email-settings', requireAdmin, async (req, res) => {
  const providerRaw = String(req.body?.provider || 'resend').toLowerCase();
  const provider: 'resend' | 'brevo' | 'none' =
    providerRaw === 'brevo' ? 'brevo' : providerRaw === 'none' ? 'none' : 'resend';
  const fromEmail = String(req.body?.fromEmail || '').trim().slice(0, 160);
  const fromName = String(req.body?.fromName || 'alisim').trim().slice(0, 80) || 'alisim';
  const apiKeyInput = String(req.body?.apiKey || '').trim();
  const existing = await getEffectiveEmailDeliveryConfig();
  const nextCfg: EmailDeliveryConfig = {
    provider,
    apiKey: apiKeyInput || existing.apiKey || '',
    fromEmail: fromEmail || existing.fromEmail || '',
    fromName,
  };
  await setKvValue('email_delivery_config', nextCfg);
  res.json({
    ok: true,
    provider: nextCfg.provider,
    fromEmail: nextCfg.fromEmail,
    fromName: nextCfg.fromName,
    hasApiKey: Boolean(nextCfg.apiKey),
    maskedApiKey: maskKey(nextCfg.apiKey),
  });
});

app.post('/api/admin/email-settings/test', requireAdmin, async (req, res) => {
  const admin: AuthRecord = (req as any).authUser;
  const toEmail = String(req.body?.toEmail || admin.email || '').trim();
  if (!toEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) {
    return res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح للإرسال التجريبي.' });
  }
  const cfg = await getEffectiveEmailDeliveryConfig();
  const brandName = cfg.fromName || 'alisim';
  const html = buildVerificationEmailHtml({
    platformName: brandName,
    recipientName: admin.nameAr || 'المدير العام',
    code: '482916',
    expiresMinutes: 15,
    purposeTitle: 'اختبار قالب البريد الرسمي للمنصة',
  });
  const sendRes = await sendPlatformEmail(cfg, {
    to: toEmail,
    recipientName: admin.nameAr,
    subject: `اختبار قالب رسائل التحقق — ${brandName}`,
    html,
  });
  if (!sendRes.sent) {
    return res.status(400).json({ error: sendRes.error || 'تعذر إرسال البريد التجريبي.' });
  }
  res.json({ ok: true, message: `تم إرسال بريد تجريبي بنجاح إلى ${toEmail} عبر ${sendRes.provider.toUpperCase()}!` });
});

function buildSafeGoogleRedirectUri(req: express.Request): string {
  const appUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (appUrl) return `${appUrl}/api/auth/google/callback`;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000').split(',')[0].trim();
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  return `${proto}://${host}/api/auth/google/callback`;
}

function signOAuthState(redirectUri: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      nonce: crypto.randomBytes(12).toString('hex'),
      exp: Date.now() + 10 * 60_000,
      redirectUri,
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', OAUTH_STATE_SIGNING_KEY).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyOAuthState(stateRaw: string): { valid: boolean; redirectUri?: string } {
  const parts = String(stateRaw || '').split('.');
  if (parts.length !== 2) return { valid: false };
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', OAUTH_STATE_SIGNING_KEY).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false };
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed?.exp || Date.now() > Number(parsed.exp)) return { valid: false };
    return { valid: true, redirectUri: String(parsed.redirectUri || '') };
  } catch {
    return { valid: false };
  }
}

async function upsertGoogleVerifiedUser(profile: {
  email: string;
  name: string;
  picture?: string;
}): Promise<{ ok: true; token: string; user: any } | { ok: false; status: number; error: string }> {
  const email = profile.email.trim().toLowerCase();
  const nameAr = profile.name.trim() || email.split('@')[0] || 'مستخدم Google';
  const avatarUrl = profile.picture && isSafeHttpUrl(profile.picture) ? profile.picture : undefined;

  let user = await syncAuthUserFromSupabase(email);
  if (user && (user.role === 'ADMIN' || user.role === 'MODERATOR' || user.passwordHash)) {
    return {
      ok: false,
      status: 403,
      error: 'هذا الحساب محمي بكلمة مرور في قاعدة البيانات. يرجى تسجيل الدخول بالبريد الإلكتروني وكلمة المرور.',
    };
  }

  await loadKycMap();
  if (!user) {
    const newId = `usr-g-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
    user = {
      id: newId,
      nameAr,
      email,
      canonicalEmail: normalizeCanonicalEmail(email),
      avatarUrl,
      role: 'USER',
      transferMemoTag: generateTransferMemoTag(newId),
      authProvider: 'google',
      balanceUsd: 0,
      totalSpentUsd: 0,
      ordersCount: 0,
      lastActiveAt: Date.now(),
    };
    authUsers.set(email, user);
    await Promise.all([
      supabaseUpsert(
        'auth_users',
        [
          {
            id: user.id,
            name_ar: user.nameAr,
            email: user.email,
            canonical_email: user.canonicalEmail,
            avatar_url: user.avatarUrl || null,
            role: 'USER',
            is_protected_admin: false,
            transfer_memo_tag: user.transferMemoTag,
            auth_provider: 'google',
            balance_usd: 0,
            total_spent_usd: 0,
            orders_count: 0,
            last_active_at: user.lastActiveAt,
          },
        ],
        'id'
      ),
      supabaseSyncWallet(user.id, user.nameAr, user.email, 0, 'USER', 0, 0),
    ]);
  } else {
    if (user.isSuspended) {
      return { ok: false, status: 403, error: 'تم إيقاف هذا الحساب من قبل الإدارة.' };
    }
    if (avatarUrl) user.avatarUrl = avatarUrl;
    if (nameAr && !user.nameAr) user.nameAr = nameAr;
    user.lastActiveAt = Date.now();
    await supabasePatch('auth_users', `id=eq.${encodeURIComponent(user.id)}`, {
      last_active_at: user.lastActiveAt,
      ...(avatarUrl ? { avatar_url: avatarUrl } : {}),
    });
  }

  const token = createSessionToken(user.id, user.role);
  return { ok: true, token, user: sanitizeUser(user) };
}

// Real Google OAuth 2.0 URL Generator
app.get('/api/auth/google/url', (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    return res.status(503).json({
      code: 'GOOGLE_OAUTH_NOT_CONFIGURED',
      error: 'تسجيل الدخول بحساب Google غير مفعّل بعد: يرجى إضافة GOOGLE_CLIENT_ID و GOOGLE_CLIENT_SECRET في إعدادات البيئة (Secrets).',
    });
  }

  const requestedRedirect = String(req.query.redirectUri || '').trim();
  let redirectUri = buildSafeGoogleRedirectUri(req);
  if (requestedRedirect) {
    try {
      const parsed = new URL(requestedRedirect);
      if (
        (parsed.protocol === 'https:' || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') &&
        parsed.pathname.endsWith('/api/auth/google/callback')
      ) {
        redirectUri = parsed.toString();
      }
    } catch {
      // ignore invalid override
    }
  }

  const state = signOAuthState(redirectUri);
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    access_type: 'online',
    prompt: 'select_account',
    state,
  });

  res.json({
    url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    redirectUri,
  });
});

// Real Google OAuth 2.0 Callback Handler (returns postMessage bridge HTML for popup)
app.get(['/api/auth/google/callback', '/api/auth/google/callback/'], async (req, res) => {
  const renderPopupResult = (payload: Record<string, any>, fallbackMessage: string) => {
    const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>تسجيل الدخول عبر Google</title></head><body style="background:#06080E;color:#f8fafc;font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;text-align:center;padding:20px;"><div><p>${fallbackMessage}</p></div><script>try{if(window.opener){window.opener.postMessage(${safeJson},'*');setTimeout(function(){window.close();},120);}}catch(e){}</script></body></html>`);
  };

  const errParam = String(req.query.error || '').trim();
  if (errParam) {
    return renderPopupResult(
      { type: 'GOOGLE_OAUTH_ERROR', error: 'تم إلغاء تسجيل الدخول عبر حساب Google.' },
      'تم إلغاء عملية الدخول، يمكنك إغلاق هذه النافذة.'
    );
  }

  const code = String(req.query.code || '').trim();
  const state = String(req.query.state || '').trim();
  const stateCheck = verifyOAuthState(state);
  if (!code || !stateCheck.valid) {
    return renderPopupResult(
      { type: 'GOOGLE_OAUTH_ERROR', error: 'انتهت صلاحية جلسة التحقق من Google. يرجى المحاولة مرة أخرى.' },
      'تعذر التحقق من الجلسة، أعد المحاولة.'
    );
  }

  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    return renderPopupResult(
      { type: 'GOOGLE_OAUTH_ERROR', error: 'إعدادات Google OAuth غير مكتملة على الخادم.' },
      'إعدادات Google OAuth غير مكتملة.'
    );
  }

  try {
    const redirectUri = stateCheck.redirectUri || buildSafeGoogleRedirectUri(req);
    const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }).toString(),
      signal: AbortSignal.timeout(10000),
    });

    const tokenJson: any = await tokenResp.json().catch(() => ({}));
    if (!tokenResp.ok || !tokenJson?.access_token) {
      return renderPopupResult(
        { type: 'GOOGLE_OAUTH_ERROR', error: 'فشل استبدال رمز الدخول مع خوادم Google.' },
        'فشل التحقق من Google، يرجى إعادة المحاولة.'
      );
    }

    const userInfoResp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      signal: AbortSignal.timeout(10000),
    });
    const info: any = await userInfoResp.json().catch(() => ({}));
    if (!userInfoResp.ok || !info?.email || info?.email_verified !== true) {
      return renderPopupResult(
        { type: 'GOOGLE_OAUTH_ERROR', error: 'يجب أن يكون البريد الإلكتروني موثقاً في Google للمتابعة.' },
        'تعذر التحقق من بريد Google.'
      );
    }

    const authResult = await upsertGoogleVerifiedUser({
      email: String(info.email),
      name: String(info.name || info.given_name || ''),
      picture: info.picture ? String(info.picture) : undefined,
    });

    if (!authResult.ok) {
      return renderPopupResult(
        { type: 'GOOGLE_OAUTH_ERROR', error: authResult.error },
        authResult.error
      );
    }

    setSessionCookie(req, res, authResult.token);
    return renderPopupResult(
      { type: 'GOOGLE_OAUTH_SUCCESS', token: authResult.token, user: authResult.user },
      'تم تسجيل الدخول بنجاح! جاري إعادتك للتطبيق...'
    );
  } catch {
    return renderPopupResult(
      { type: 'GOOGLE_OAUTH_ERROR', error: 'تعذر الاتصال بخوادم Google، يرجى المحاولة مجدداً.' },
      'حدث خطأ أثناء الاتصال بـ Google.'
    );
  }
});

// Token-verified Google Sign-In endpoint (verifies Google idToken / accessToken strictly)
app.post('/api/auth/google', async (req, res) => {
  const credential = String(req.body?.credential || req.body?.idToken || '').trim();
  const accessToken = String(req.body?.accessToken || '').trim();
  if (!credential && !accessToken) {
    return res.status(400).json({ error: 'مطلوب رمز تحقق رسمي من Google (OAuth Token).' });
  }

  try {
    let email = '';
    let name = '';
    let picture = '';

    if (credential) {
      const r = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`, {
        signal: AbortSignal.timeout(8000),
      });
      const data: any = await r.json().catch(() => ({}));
      const expectedCid = process.env.GOOGLE_CLIENT_ID?.trim();
      if (!r.ok || !data?.email || String(data.email_verified) !== 'true') {
        return res.status(401).json({ error: 'تعذر التحقق من توكن Google.' });
      }
      if (expectedCid && String(data.aud || '') !== expectedCid) {
        return res.status(401).json({ error: 'تطبيق Google OAuth غير مطابق.' });
      }
      email = String(data.email);
      name = String(data.name || '');
      picture = String(data.picture || '');
    } else {
      const r = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(8000),
      });
      const data: any = await r.json().catch(() => ({}));
      if (!r.ok || !data?.email || data?.email_verified !== true) {
        return res.status(401).json({ error: 'تعذر التحقق من جلسة Google.' });
      }
      email = String(data.email);
      name = String(data.name || '');
      picture = String(data.picture || '');
    }

    const authResult = await upsertGoogleVerifiedUser({ email, name, picture });
    if (!authResult.ok) {
      return res.status(authResult.status).json({ error: authResult.error });
    }
    setSessionCookie(req, res, authResult.token);
    res.json({ token: authResult.token, user: authResult.user });
  } catch {
    res.status(502).json({ error: 'تعذر التحقق مع خوادم Google حالياً.' });
  }
});

// Account-bound Notifications Endpoints (Stored in DB per account, never shown when logged out)
app.get('/api/notifications', requireAuth, async (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  const list = await loadUserNotifications(user.id, user.role);
  res.json({ notifications: list });
});

app.post('/api/notifications', requireAuth, async (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  const category = ['otp', 'wallet', 'support', 'order', 'announcement', 'system'].includes(
    String(req.body?.category || '')
  )
    ? (String(req.body.category) as ServerNotificationItem['category'])
    : 'system';
  const titleAr = String(req.body?.titleAr || '').trim();
  const bodyAr = String(req.body?.bodyAr || '').trim();
  if (!titleAr || !bodyAr) {
    return res.status(400).json({ error: 'عنوان ونص الإشعار مطلوبان.' });
  }
  const item = await pushAccountNotificationToDb(user.id, category, titleAr, bodyAr, {
    skipWebPush: true,
  });
  res.status(201).json({ notification: item });
});

app.patch('/api/notifications/read', requireAuth, async (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  const markAll = Boolean(req.body?.all);
  const targetId = String(req.body?.id || '').trim();
  const [personalRows, broadcasts, bState] = await Promise.all([
    getKvValue<ServerNotificationItem[]>(`user_notifications::${user.id}`, []),
    loadGlobalBroadcasts(),
    loadUserBroadcastState(user.id),
  ]);
  const updatedPersonal = (Array.isArray(personalRows) ? personalRows : []).map((n) =>
    markAll || (targetId && n.id === targetId) ? { ...n, isRead: true } : n
  );
  const nextReadIds = new Set(bState.readIds);
  if (markAll) {
    for (const b of broadcasts) nextReadIds.add(b.id);
  } else if (targetId.startsWith('bcast-')) {
    nextReadIds.add(targetId);
  }
  await Promise.all([
    saveUserNotifications(user.id, updatedPersonal),
    saveUserBroadcastState(user.id, {
      readIds: Array.from(nextReadIds),
      clearedBefore: bState.clearedBefore,
    }),
  ]);
  const merged = await loadUserNotifications(user.id, user.role);
  res.json({ notifications: merged });
});

app.delete('/api/notifications', requireAuth, async (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  await Promise.all([
    saveUserNotifications(user.id, []),
    saveUserBroadcastState(user.id, { readIds: [], clearedBefore: Date.now() }),
  ]);
  res.json({ ok: true, notifications: [] });
});

// Admin Broadcast Push Notifications to Subscribers (Super Admin Only)
app.get('/api/admin/notifications/broadcasts', requireAdmin, async (_req, res) => {
  const [broadcasts, dbUsers, dbWallets] = await Promise.all([
    loadGlobalBroadcasts(),
    supabaseSelect<any>('auth_users', '?select=id,role'),
    supabaseSelect<any>('user_wallets', '?select=user_id,role'),
  ]);
  const subscriberMap = new Map<string, string>();
  for (const u of authUsers.values()) subscriberMap.set(u.id, u.role);
  for (const u of dbUsers) subscriberMap.set(String(u.id), String(u.role || 'USER').toUpperCase());
  for (const w of dbWallets) {
    const uid = String(w.user_id);
    if (!subscriberMap.has(uid)) subscriberMap.set(uid, String(w.role || 'USER').toUpperCase());
  }
  const counts = {
    ALL: subscriberMap.size,
    USERS: Array.from(subscriberMap.values()).filter((r) => r === 'USER').length,
    RESELLERS: Array.from(subscriberMap.values()).filter((r) => r === 'RESELLER').length,
    STAFF: Array.from(subscriberMap.values()).filter((r) => r === 'ADMIN' || r === 'MODERATOR').length,
  };
  res.json({
    broadcasts,
    counts,
    pushEnabledCount: pushSubscriptionsMap.size,
  });
});

app.post('/api/admin/notifications/broadcast', requireAdmin, async (req, res) => {
  const admin: AuthRecord = (req as any).authUser;
  const titleAr = String(req.body?.titleAr || '').trim().slice(0, 140);
  const bodyAr = String(req.body?.bodyAr || '').trim().slice(0, 500);
  const rawCat = String(req.body?.category || 'announcement').trim();
  const category: BroadcastNotificationItem['category'] = ['announcement', 'system', 'wallet', 'order'].includes(
    rawCat
  )
    ? (rawCat as BroadcastNotificationItem['category'])
    : 'announcement';
  const rawAud = String(req.body?.audience || 'ALL').trim().toUpperCase();
  const audience: BroadcastNotificationItem['audience'] = ['ALL', 'USERS', 'RESELLERS', 'STAFF'].includes(
    rawAud
  )
    ? (rawAud as BroadcastNotificationItem['audience'])
    : 'ALL';

  if (titleAr.length < 2 || bodyAr.length < 2) {
    return res.status(400).json({ error: 'يرجى إدخال عنوان ونص واضحين للإشعار الدفعي.' });
  }

  let resolvedImageUrl: string | undefined;
  const rawImageDataUrl = typeof req.body?.imageDataUrl === 'string' ? req.body.imageDataUrl.trim() : '';
  const rawImageUrl = typeof req.body?.imageUrl === 'string' ? req.body.imageUrl.trim() : '';
  if (rawImageDataUrl) {
    const stored = await storePushNotificationImageServer(rawImageDataUrl);
    if (!stored) {
      return res.status(400).json({ error: 'صورة الإشعار غير صالحة أو تتجاوز الحد المسموح بعد الضغط (380KB).' });
    }
    const envOrigin = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
    const protoHeader = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const reqOrigin = hostHeader ? `${protoHeader}://${hostHeader}` : '';
    const publicBase = envOrigin || reqOrigin;
    resolvedImageUrl = publicBase ? `${publicBase}/api/push/image/${stored.id}` : `/api/push/image/${stored.id}`;
  } else if (rawImageUrl && rawImageUrl.startsWith('https://') && isSafeExternalHttpsUrl(rawImageUrl)) {
    resolvedImageUrl = rawImageUrl;
  }

  const [existing, dbUsers, dbWallets] = await Promise.all([
    loadGlobalBroadcasts(),
    supabaseSelect<any>('auth_users', '?select=id,role'),
    supabaseSelect<any>('user_wallets', '?select=user_id,role'),
  ]);

  const subscriberMap = new Map<string, string>();
  for (const u of authUsers.values()) subscriberMap.set(u.id, u.role);
  for (const u of dbUsers) subscriberMap.set(String(u.id), String(u.role || 'USER').toUpperCase());
  for (const w of dbWallets) {
    const uid = String(w.user_id);
    if (!subscriberMap.has(uid)) subscriberMap.set(uid, String(w.role || 'USER').toUpperCase());
  }

  let recipientsCount = 0;
  for (const role of subscriberMap.values()) {
    if (matchesBroadcastAudience(audience, role)) recipientsCount++;
  }

  const record: BroadcastNotificationItem = {
    id: `bcast-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    titleAr,
    bodyAr,
    imageUrl: resolvedImageUrl,
    category,
    audience,
    recipientsCount,
    sentByName: admin.nameAr || admin.email,
    createdAt: Date.now(),
  };

  await saveGlobalBroadcasts([record, ...existing]);

  // Deliver real W3C Web Push to all matching subscribed users (even when browser tab is completely closed)
  const targetUserIds: string[] = [];
  for (const [uid, role] of subscriberMap.entries()) {
    if (matchesBroadcastAudience(audience, role)) {
      targetUserIds.push(uid);
    }
  }
  void sendWebPushToUserIds(targetUserIds, {
    title: titleAr,
    body: bodyAr,
    image: resolvedImageUrl,
    tag: `alisim-bcast-${record.id}`,
    url: './',
  }).catch(() => {});

  appendStaffAuditLog(
    admin,
    'BROADCAST_NOTIFICATION',
    `إرسال إشعار دفعي (${audience}) بعنوان "${titleAr}" إلى ${recipientsCount} مشترك`
  );
  await supabaseInsertActivityLog(
    'ADMIN_UPDATE',
    `إشعار دفعي للمشتركين: ${titleAr}`,
    `الفئة المستهدفة: ${audience} · عدد المستلمين: ${recipientsCount}`,
    0,
    0
  );

  res.status(201).json({
    ok: true,
    broadcast: record,
    recipientsCount,
    message: `تم إرسال الإشعار الدفعي بنجاح إلى ${recipientsCount} مشترك!`,
  });
});

// Optional KYC Identity Verification Endpoints
app.get('/api/kyc/me', requireAuth, async (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  const map = await loadKycMap();
  const rec = map[user.id] || null;
  const kycStatus = rec ? rec.status : 'NOT_SUBMITTED';
  res.json({
    status: kycStatus,
    kycStatus,
    rejectionReason: rec?.rejectionReason || null,
    kycRejectionReason: rec?.rejectionReason || null,
    record: rec,
  });
});

app.post('/api/kyc/submit', requireAuth, async (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  const fullName = String(req.body?.fullName || '').trim();
  const documentNumber = String(req.body?.documentNumber || '').trim();
  const idFrontImageUrl = String(req.body?.idFrontImageUrl || '').trim();
  const idBackImageUrl = String(req.body?.idBackImageUrl || '').trim();
  const selfieWithIdImageUrl = String(req.body?.selfieWithIdImageUrl || '').trim();

  if (fullName.length < 3 || documentNumber.length < 4) {
    return res.status(400).json({ error: 'يرجى إدخال الاسم الكامل ورقم الهوية/الجواز بشكل صحيح.' });
  }
  if (
    !isSafeUploadedImageDataUrl(idFrontImageUrl) ||
    !isSafeUploadedImageDataUrl(idBackImageUrl) ||
    !isSafeUploadedImageDataUrl(selfieWithIdImageUrl)
  ) {
    return res.status(400).json({
      error: 'يرجى رفع الصور الثلاث المطلوبة (الهوية من الأمام، من الخلف، وسيلفي مع الهوية) بصيغة PNG/JPG/WEBP صالحة.',
    });
  }

  const rec: ServerKycRecord = {
    id: `kyc-${user.id}`,
    userId: user.id,
    userNameAr: user.nameAr,
    userEmail: user.email,
    fullName: fullName.slice(0, 120),
    documentNumber: documentNumber.slice(0, 60),
    idFrontImageUrl,
    idBackImageUrl,
    selfieWithIdImageUrl,
    status: 'PENDING',
    submittedAt: Date.now(),
  };

  await saveKycRecord(rec);
  await Promise.all([
    supabaseInsertActivityLog(
      'KYC_SUBMIT',
      `طلب توثيق هوية جديد — ${user.nameAr}`,
      `الاسم: ${rec.fullName} · رقم الوثيقة: ${rec.documentNumber}`,
      0,
      0
    ),
    pushAccountNotificationToDb(
      user.id,
      'system',
      'تم استلام طلب توثيق الهوية بنجاح',
      'ملفك قيد المراجعة الآن من الإدارة.'
    ),
  ]);

  res.status(201).json({ ok: true, status: rec.status, record: rec, user: sanitizeUser(user) });
});

app.get('/api/admin/kyc', requireStaff, async (_req, res) => {
  const map = await loadKycMap();
  const records = Object.values(map).sort((a, b) => b.submittedAt - a.submittedAt);
  res.json({ records });
});

app.post('/api/admin/kyc/:userId/review', requireStaff, async (req, res) => {
  const reviewer: AuthRecord = (req as any).authUser;
  const targetUserId = String(req.params.userId || '').trim();
  const action = String(req.body?.action || '').toUpperCase();
  const reason = String(req.body?.reason || '').trim().slice(0, 240);

  const map = await loadKycMap();
  const rec = map[targetUserId];
  if (!rec) {
    return res.status(404).json({ error: 'طلب توثيق الهوية غير موجود.' });
  }

  if (action === 'APPROVE') {
    rec.status = 'APPROVED';
    rec.rejectionReason = undefined;
    rec.reviewedAt = Date.now();
    rec.reviewedBy = `${reviewer.nameAr} (${reviewer.role})`;
    await saveKycRecord(rec);
    await Promise.all([
      supabaseInsertActivityLog(
        'KYC_APPROVE',
        `اعتماد توثيق هوية: ${rec.userNameAr}`,
        `تمت الموافقة بواسطة ${reviewer.nameAr}`,
        0,
        0
      ),
      pushAccountNotificationToDb(
        targetUserId,
        'wallet',
        'تم توثيق هويتك بنجاح ✓',
        'تم اعتماد هويتك الشخصية بنجاح.'
      ),
    ]);
  } else if (action === 'REJECT') {
    rec.status = 'REJECTED';
    rec.rejectionReason = reason || 'الصور غير واضحة أو البيانات غير مطابقة، يرجى إعادة الإرسال بوضوح.';
    rec.reviewedAt = Date.now();
    rec.reviewedBy = `${reviewer.nameAr} (${reviewer.role})`;
    await saveKycRecord(rec);
    await Promise.all([
      supabaseInsertActivityLog(
        'KYC_REJECT',
        `رفض توثيق هوية: ${rec.userNameAr}`,
        `السبب: ${rec.rejectionReason}`,
        0,
        0
      ),
      pushAccountNotificationToDb(
        targetUserId,
        'system',
        'تعذر قبول طلب توثيق الهوية',
        `السبب: ${rec.rejectionReason}. يمكنك إعادة رفع الصور بوضوح من قسم المحفظة.`
      ),
    ]);
  } else {
    return res.status(400).json({ error: 'إجراء غير صالح (APPROVE أو REJECT).' });
  }

  res.json({ ok: true, record: rec });
});

app.post('/api/auth/forgot-password', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!email || !email.includes('@')) {
    return res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح.' });
  }
  const user = authUsers.get(email);
  if (!user) {
    return res.json({
      success: true,
      message: 'إذا كان البريد مسجلاً لدينا، فقد تم إرسال رمز استعادة مكون من 6 أرقام.',
    });
  }

  const code = String(crypto.randomInt(100000, 999999));
  const { salt, hash } = hashSecret(code);
  passwordResetCodes.set(email, {
    codeHash: hash,
    salt,
    expiresAt: Date.now() + 10 * 60 * 1000,
  });

  res.json({
    success: true,
    message: 'تم إنشاء رمز الاستعادة (صالح لمدة 10 دقائق).',
    // Provided in non-SMTP preview mode so the user can test reset immediately
    previewResetCode: process.env.SMTP_HOST ? undefined : code,
  });
});

app.post('/api/auth/reset-password', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const code = String(req.body?.code || '').trim();
  const newPassword = String(req.body?.newPassword || '');

  if (!email || !code || newPassword.length < 6) {
    return res.status(400).json({ error: 'يرجى إدخال البريد ورمز الاستعادة وكلمة مرور جديدة (6 محارف على الأقل).' });
  }

  const record = passwordResetCodes.get(email);
  if (!record || Date.now() > record.expiresAt) {
    return res.status(400).json({ error: 'انتهت صلاحية رمز الاستعادة أو أنه غير موجود.' });
  }
  if (!verifySecret(code, record.salt, record.codeHash)) {
    return res.status(400).json({ error: 'رمز الاستعادة غير صحيح.' });
  }

  const user = await syncAuthUserFromSupabase(email);
  if (!user) {
    return res.status(404).json({ error: 'الحساب غير موجود.' });
  }

  const { salt, hash } = hashSecret(newPassword);
  user.passwordSalt = salt;
  user.passwordHash = hash;
  passwordResetCodes.delete(email);
  supabaseUpsert('auth_users', [
    {
      id: user.id,
      email: user.email,
      password_salt: salt,
      password_hash: hash,
    },
  ]).catch(() => {});

  res.json({ success: true, message: 'تم تحديث كلمة المرور بنجاح! يمكنك تسجيل الدخول الآن.' });
});

app.get('/api/auth/me', requireAuth, async (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  const token = String((req as any).authSessionToken || extractRequestToken(req).token || '').trim();
  if (token) {
    const newExp = Date.now() + MAX_SESSION_TTL_MS;
    const existingSess = activeSessions.get(token);
    if (existingSess) {
      existingSess.expiresAt = newExp;
      persistAuthSessionsToDisk();
    }
    supabasePatch('auth_sessions', `token=eq.${encodeURIComponent(token)}`, { expires_at: newExp }).catch(() => {});
    setSessionCookie(req, res, token);
  }
  const [, secFlags] = await Promise.all([
    loadKycMap(),
    getUserSecurityFlags(user.id, user.authProvider),
  ]);
  res.json({
    user: {
      ...sanitizeUser(user),
      emailVerified: secFlags.emailVerified,
      twoFactorEnabled: secFlags.twoFactorEnabled,
    },
    token: token || undefined,
  });
});

app.post('/api/auth/profile', requireAuth, (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  const nameAr = String(req.body?.nameAr || '').trim();
  const avatarUrl = String(req.body?.avatarUrl || '').trim();

  if (nameAr.length >= 2) user.nameAr = nameAr;
  if (avatarUrl) {
    if (!isSafeHttpUrl(avatarUrl)) {
      return res.status(400).json({ error: 'رابط الصورة يجب أن يبدأ بـ https:// أو http://' });
    }
    user.avatarUrl = avatarUrl;
  } else {
    user.avatarUrl = undefined;
  }
  res.json({ user: sanitizeUser(user) });
});

app.post('/api/auth/logout', (req, res) => {
  const header = String(req.headers.authorization || '');
  const cookies = parseCookies(req.headers.cookie);
  const tokensToDelete = new Set<string>();
  if (header.startsWith('Bearer ')) {
    const t = header.slice(7).trim();
    if (t) tokensToDelete.add(t);
  }
  if (cookies[SESSION_COOKIE_NAME]) {
    tokensToDelete.add(cookies[SESSION_COOKIE_NAME]);
  }
  for (const t of tokensToDelete) {
    activeSessions.delete(t);
    supabaseDelete('auth_sessions', `token=eq.${encodeURIComponent(t)}`).catch(() => {});
  }
  if (tokensToDelete.size > 0) {
    persistAuthSessionsToDisk();
  }
  clearSessionCookie(req, res);
  res.json({ success: true });
});

// ============================================================================
// 7B. ADMIN STAFF & MODERATOR MANAGEMENT (Strictly ADMIN-only)
// ============================================================================

app.get('/api/admin/staff', requireAdmin, async (_req, res) => {
  try {
    const dbUsers = await supabaseSelect<any>('auth_users', '?select=*');
    for (const row of dbUsers) {
      const email = String(row.email || '').trim().toLowerCase();
      if (email) {
        const existing = authUsers.get(email);
        authUsers.set(email, {
          id: String(row.id || existing?.id),
          nameAr: String(row.name_ar || existing?.nameAr || email),
          email,
          canonicalEmail: String(row.canonical_email || normalizeCanonicalEmail(email)),
          avatarUrl: row.avatar_url || existing?.avatarUrl || undefined,
          role: (row.role || existing?.role || 'USER') as any,
          isProtectedAdmin: Boolean(row.is_protected_admin || email === OWNER_ADMIN_EMAIL || row.role === 'ADMIN'),
          resellerTier: row.reseller_tier || existing?.resellerTier,
          resellerDiscountPercent:
            row.reseller_discount_percent != null
              ? Number(row.reseller_discount_percent)
              : existing?.resellerDiscountPercent,
          resellerApprovedAt:
            row.reseller_approved_at != null
              ? Number(row.reseller_approved_at)
              : existing?.resellerApprovedAt,
          transferMemoTag: row.transfer_memo_tag || existing?.transferMemoTag,
          fraudScore: Number(row.fraud_score ?? existing?.fraudScore ?? 0),
          strikesCount: Number(row.strikes_count ?? existing?.strikesCount ?? 0),
          restrictedUntil: row.restricted_until ?? existing?.restrictedUntil ?? null,
          restrictionReason: row.restriction_reason ?? existing?.restrictionReason ?? null,
          authProvider: (row.auth_provider || existing?.authProvider || 'email') as any,
          passwordSalt: row.password_salt || existing?.passwordSalt,
          passwordHash: row.password_hash || existing?.passwordHash,
          balanceUsd: Number(row.balance_usd ?? existing?.balanceUsd ?? 0),
          totalSpentUsd: Number(row.total_spent_usd ?? existing?.totalSpentUsd ?? 0),
          ordersCount: Number(row.orders_count ?? existing?.ordersCount ?? 0),
          isSuspended: Boolean(row.is_suspended ?? existing?.isSuspended ?? false),
          lastActiveAt: Number(row.last_active_at || Date.now()),
        });
      }
    }
  } catch {
    // fallback to memory
  }
  const users = Array.from(authUsers.values()).map((u) => sanitizeUser(u));
  res.json({ users, accounts: users });
});

app.post('/api/admin/staff', requireAdmin, (req, res) => {
  const nameAr = String(req.body?.nameAr || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const requestedRole = String(req.body?.role || 'MODERATOR').toUpperCase();
  const role: 'ADMIN' | 'MODERATOR' | 'RESELLER' | 'USER' =
    requestedRole === 'ADMIN' || requestedRole === 'MODERATOR' || requestedRole === 'RESELLER'
      ? requestedRole
      : 'USER';

  if (nameAr.length < 2) {
    return res.status(400).json({ error: 'يرجى إدخال اسم صحيح (حرفين على الأقل).' });
  }
  if (!email || !email.includes('@')) {
    return res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح.' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'كلمة المرور يجب أن تكون 6 محارف على الأقل.' });
  }
  if (authUsers.has(email)) {
    return res.status(409).json({ error: 'هذا البريد الإلكتروني مسجل مسبقاً.' });
  }

  const { salt, hash } = hashSecret(password);
  const newId = `usr-staff-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  const newStaff: AuthRecord = {
    id: newId,
    nameAr,
    email,
    canonicalEmail: normalizeCanonicalEmail(email),
    role,
    isProtectedAdmin: role === 'ADMIN',
    resellerTier: role === 'RESELLER' ? 'SILVER' : undefined,
    resellerDiscountPercent: role === 'RESELLER' ? resellerConfig.silverDiscountPercent : undefined,
    resellerApprovedAt: role === 'RESELLER' ? Date.now() : undefined,
    transferMemoTag: generateTransferMemoTag(newId),
    authProvider: 'email',
    passwordSalt: salt,
    passwordHash: hash,
    balanceUsd: 0,
    totalSpentUsd: 0,
    ordersCount: 0,
    lastActiveAt: Date.now(),
  };
  authUsers.set(email, newStaff);
  supabaseUpsert('auth_users', [
    {
      id: newStaff.id,
      email: newStaff.email,
      canonical_email: newStaff.canonicalEmail,
      name_ar: newStaff.nameAr,
      role: newStaff.role,
      is_protected_admin: newStaff.isProtectedAdmin,
      transfer_memo_tag: newStaff.transferMemoTag,
      auth_provider: 'email',
      password_salt: salt,
      password_hash: hash,
      balance_usd: 0,
      total_spent_usd: 0,
      orders_count: 0,
      is_suspended: false,
      last_active_at: Date.now(),
    },
  ]).catch(() => {});
  appendStaffAuditLog(
    (req as any).authUser,
    'STAFF_CREATE',
    `${newStaff.nameAr} (${newStaff.email}) — ${newStaff.role}`
  );
  res.json({ user: sanitizeUser(newStaff) });
});

app.patch('/api/admin/staff/:id', requireAdmin, (req, res) => {
  const actor: AuthRecord = (req as any).authUser;
  const targetId = String(req.params.id);
  const target = Array.from(authUsers.values()).find((u) => u.id === targetId);
  if (!target) {
    return res.status(404).json({ error: 'المستخدم غير موجود.' });
  }

  // Immutable Super Admin protection: ADMIN accounts cannot be demoted or suspended!
  if (target.role === 'ADMIN' || target.isProtectedAdmin || target.email === OWNER_ADMIN_EMAIL) {
    if (typeof req.body?.role === 'string' && req.body.role.toUpperCase() !== 'ADMIN') {
      return res.status(403).json({
        error: 'دور المدير العام محمي أمنياً وغير قابل للتغيير أو التخفيض نهائياً.',
      });
    }
    if (req.body?.isSuspended === true) {
      return res.status(403).json({
        error: 'لا يمكن إيقاف أو تقييد حساب المدير العام.',
      });
    }
  }

  if (typeof req.body?.role === 'string') {
    const r = req.body.role.toUpperCase();
    if (r === 'ADMIN' || r === 'MODERATOR' || r === 'RESELLER' || r === 'USER') {
      target.role = r;
      if (r === 'ADMIN') {
        target.isProtectedAdmin = true;
      } else if (r === 'RESELLER') {
        const tier = req.body?.resellerTier === 'GOLD' ? 'GOLD' : 'SILVER';
        target.resellerTier = tier;
        target.resellerDiscountPercent =
          typeof req.body?.resellerDiscountPercent === 'number'
            ? Math.min(40, Math.max(1, req.body.resellerDiscountPercent))
            : tier === 'GOLD'
            ? resellerConfig.goldDiscountPercent
            : resellerConfig.silverDiscountPercent;
        target.resellerApprovedAt = target.resellerApprovedAt || Date.now();
      } else {
        target.resellerTier = undefined;
        target.resellerDiscountPercent = undefined;
      }
    }
  }
  if (typeof req.body?.resellerDiscountPercent === 'number' && target.role === 'RESELLER') {
    target.resellerDiscountPercent = Math.min(40, Math.max(1, req.body.resellerDiscountPercent));
  }
  if (req.body?.resellerTier === 'SILVER' || req.body?.resellerTier === 'GOLD') {
    target.resellerTier = req.body.resellerTier;
  }
  if (typeof req.body?.isSuspended === 'boolean' && target.role !== 'ADMIN' && !target.isProtectedAdmin) {
    target.isSuspended = req.body.isSuspended;
    if (!req.body.isSuspended) {
      target.restrictedUntil = null;
      target.restrictionReason = null;
    }
  }
  if (typeof req.body?.newPassword === 'string' && req.body.newPassword.length >= 6) {
    const { salt, hash } = hashSecret(req.body.newPassword);
    target.passwordSalt = salt;
    target.passwordHash = hash;
  }
  if (typeof req.body?.deltaUsd === 'number' && Number.isFinite(req.body.deltaUsd)) {
    target.balanceUsd = Math.max(0, Number((target.balanceUsd + Number(req.body.deltaUsd)).toFixed(2)));
    if (target.email === OWNER_ADMIN_EMAIL || target.id === actor.id) {
      userWalletUsd = target.balanceUsd;
    }
  } else if (typeof req.body?.balanceUsd === 'number' && Number.isFinite(req.body.balanceUsd)) {
    target.balanceUsd = Math.max(0, Number(Number(req.body.balanceUsd).toFixed(2)));
    if (target.email === OWNER_ADMIN_EMAIL || target.id === actor.id) {
      userWalletUsd = target.balanceUsd;
    }
  }

  supabaseUpsert('auth_users', [
    {
      id: target.id,
      email: target.email,
      canonical_email: target.canonicalEmail || normalizeCanonicalEmail(target.email),
      name_ar: target.nameAr,
      role: target.role,
      is_protected_admin: Boolean(target.isProtectedAdmin),
      reseller_tier: target.resellerTier || null,
      reseller_discount_percent: target.resellerDiscountPercent ?? 0,
      transfer_memo_tag: target.transferMemoTag,
      auth_provider: target.authProvider || 'email',
      password_salt: target.passwordSalt || '',
      password_hash: target.passwordHash || '',
      balance_usd: target.balanceUsd,
      total_spent_usd: target.totalSpentUsd,
      orders_count: target.ordersCount,
      is_suspended: Boolean(target.isSuspended),
      last_active_at: Date.now(),
    },
  ]).catch(() => {});
  supabaseSyncWallet(
    target.id,
    target.nameAr,
    target.email,
    target.balanceUsd,
    target.role,
    target.totalSpentUsd,
    target.ordersCount
  ).catch(() => {});

  appendStaffAuditLog(
    actor,
    'STAFF_UPDATE',
    `${target.nameAr} (${target.role} · $${target.balanceUsd.toFixed(2)}${target.resellerDiscountPercent ? ` -${target.resellerDiscountPercent}%` : ''}${target.isSuspended ? ' / موقوف' : ''})`
  );
  res.json({ user: sanitizeUser(target), balanceUsd: target.balanceUsd });
});

app.delete('/api/admin/staff/:id', requireAdmin, async (req, res) => {
  const actor: AuthRecord = (req as any).authUser;
  const targetId = String(req.params.id || '').trim();
  if (!targetId) {
    return res.status(400).json({ error: 'معرف المستخدم غير صالح.' });
  }
  let target = Array.from(authUsers.values()).find((u) => u.id === targetId);
  if (!target) {
    const dbRows = await supabaseSelect<any>(
      'auth_users',
      `?id=eq.${encodeURIComponent(targetId)}&limit=1`
    );
    if (dbRows?.[0]) {
      target = {
        id: String(dbRows[0].id),
        nameAr: String(dbRows[0].name_ar || 'مستخدم'),
        email: String(dbRows[0].email || '').toLowerCase(),
        role: (dbRows[0].role || 'USER') as AuthRecord['role'],
        isProtectedAdmin: Boolean(dbRows[0].is_protected_admin),
        authProvider: 'email',
        balanceUsd: Number(dbRows[0].balance_usd || 0),
        totalSpentUsd: Number(dbRows[0].total_spent_usd || 0),
        ordersCount: Number(dbRows[0].orders_count || 0),
        lastActiveAt: Number(dbRows[0].last_active_at || Date.now()),
      };
    }
  }
  const targetEmail = (target?.email || '').toLowerCase();
  const isOwnerTarget = targetEmail === OWNER_ADMIN_EMAIL || targetId === 'usr-admin-1';
  const isSelf = targetId === actor.id;
  if (isOwnerTarget || isSelf || (target && target.isProtectedAdmin && actor.email !== OWNER_ADMIN_EMAIL)) {
    return res.status(403).json({
      error: 'حساب المدير العام محمي أمنياً ولا يمكن حذفه نهائياً.',
    });
  }

  // Delete permanently from Supabase tables so deleted accounts never reappear on refresh
  const encId = encodeURIComponent(targetId);
  await Promise.all([
    supabaseDelete('auth_sessions', `user_id=eq.${encId}`),
    supabaseDelete('user_wallets', `user_id=eq.${encId}`),
    supabaseDelete('support_conversations', `user_id=eq.${encId}`),
    supabaseDelete('user_favorites', `user_id=eq.${encId}`),
    supabaseDelete('auth_users', `id=eq.${encId}`),
  ]);

  // Evict from memory and invalidate active sessions
  if (targetEmail) {
    authUsers.delete(targetEmail);
  }
  for (const [k, u] of authUsers.entries()) {
    if (u.id === targetId) authUsers.delete(k);
  }
  for (const [tok, sess] of activeSessions.entries()) {
    if (sess.userId === targetId) activeSessions.delete(tok);
  }
  persistAuthSessionsToDisk();

  appendStaffAuditLog(
    actor,
    'STAFF_DELETE',
    `${target?.nameAr || targetId} (${targetEmail || targetId})`
  );
  res.json({ ok: true, deletedUserId: targetId });
});

// ============================================================================
// 7C. SERVER-BACKED MANUAL TOP-UP RECEIPTS QUEUE (Customers -> Admin/Moderators)
// ============================================================================

interface ServerTopUpRequest {
  id: string;
  userId: string;
  userNameAr: string;
  gatewayId: string;
  gatewayNameAr: string;
  referenceId: string;
  amountOriginal: number;
  currencyOriginal: 'USD' | 'USDT' | 'SYP' | 'TRY';
  equivalentUsd: number;
  equivalentSyp: number;
  receiptImageUrl?: string;
  receiptArchiveId?: string;
  receiptSizeBytes?: number;
  receiptDuplicateWarning?: boolean;
  customFieldValues?: Record<string, string>;
  reviewedBy?: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  rejectionReason?: string;
  createdAt: number;
  processedAt?: number;
}

const serverTopUpRequests: ServerTopUpRequest[] = [];

function isSafeUploadedImageDataUrl(raw: unknown): boolean {
  if (typeof raw !== 'string' || !raw) return false;
  // Strictly allow raster PNG/JPEG/WEBP/GIF up to ~2.5MB base64; explicitly reject SVG to prevent XSS
  return /^data:image\/(png|jpeg|jpg|webp|gif);base64,/.test(raw) && raw.length <= 3_500_000;
}

function archiveReceiptDataUrl(
  topUpId: string,
  dataUrl: string
): { archiveId: string; sizeBytes: number; isDuplicateImage: boolean } | null {
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,(.+)$/);
  if (!match) return null;
  const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
  const buffer = Buffer.from(match[2], 'base64');
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const isDuplicateImage = seenReceiptImageHashes.has(sha256);
  seenReceiptImageHashes.add(sha256);

  const safeFileName = `${topUpId.replace(/[^a-zA-Z0-9_-]/g, '')}.${ext}`;
  ensureDataDir();
  const targetPath = path.resolve(RECEIPTS_ARCHIVE_DIR, safeFileName);
  // Strict path confinement check
  if (!targetPath.startsWith(RECEIPTS_ARCHIVE_DIR + path.sep)) {
    return null;
  }
  try {
    fs.writeFileSync(targetPath, buffer);
    return { archiveId: safeFileName, sizeBytes: buffer.length, isDuplicateImage };
  } catch {
    return { archiveId: safeFileName, sizeBytes: buffer.length, isDuplicateImage };
  }
}

// Protected Staff-Only Receipt Archive Download Endpoint
app.get('/api/topups/receipt/:fileName', requireStaff, (req, res) => {
  const rawName = path.basename(String(req.params.fileName || ''));
  if (!/^[a-zA-Z0-9_-]+\.(png|jpg|webp|gif)$/.test(rawName)) {
    return res.status(400).json({ error: 'اسم الملف غير صالح.' });
  }
  const resolved = path.resolve(RECEIPTS_ARCHIVE_DIR, rawName);
  if (!resolved.startsWith(RECEIPTS_ARCHIVE_DIR + path.sep) || !fs.existsSync(resolved)) {
    return res.status(404).json({ error: 'صورة الإشعار غير موجودة في الأرشيف.' });
  }
  const ext = path.extname(rawName).slice(1);
  const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
  res.setHeader('Content-Type', mime);
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.sendFile(resolved);
});

app.get('/api/topups', requireStaff, async (_req, res) => {
  const dbRows = await supabaseSelect<any>('topup_requests', '?select=*&order=created_at.desc&limit=200');
  const mapped = dbRows.map((t: any) => ({
    id: String(t.id),
    userId: String(t.user_id),
    userNameAr: String(t.user_name_ar || 'عميل المنصة'),
    gatewayId: String(t.gateway_id),
    gatewayNameAr: String(t.gateway_name_ar || t.gateway_id),
    referenceId: String(t.reference_id),
    amountOriginal: Number(t.amount_original || 0),
    currencyOriginal: (t.currency_original || 'USD') as 'USD' | 'USDT' | 'SYP' | 'TRY',
    equivalentUsd: Number(t.equivalent_usd || 0),
    equivalentSyp: Number(t.equivalent_syp || 0),
    status: (t.status || 'PENDING') as 'PENDING' | 'APPROVED' | 'REJECTED',
    rejectionReason: t.rejection_reason || undefined,
    createdAt: t.created_at ? new Date(t.created_at).getTime() : Date.now(),
    processedAt: t.processed_at ? new Date(t.processed_at).getTime() : undefined,
  }));
  res.json({ requests: mapped, topUps: mapped });
});

app.post('/api/topups', async (req, res) => {
  const authUser = await resolveAuthUserFromRequest(req);
  if (authUser) {
    const restriction = checkUserRestriction(authUser);
    if (restriction.blocked) {
      return res.status(403).json({ error: restriction.error, code: 'ACCOUNT_RESTRICTED' });
    }
  }
  const {
    gatewayId,
    gatewayNameAr,
    referenceId,
    amountOriginal,
    currencyOriginal,
    equivalentUsd,
    equivalentSyp,
    receiptImageUrl,
    customFieldValues,
  } = req.body || {};

  const cleanRef = String(referenceId || '').trim();
  const normRef = normalizePaymentRef(cleanRef);
  const numAmount = Number(amountOriginal);
  const rawCur = String(currencyOriginal || 'USD').trim().toUpperCase();
  const normCurrency: 'USD' | 'USDT' | 'SYP' | 'TRY' =
    rawCur === 'SYP' || rawCur === 'TRY' || rawCur === 'USDT' ? rawCur : 'USD';
  const sypRate = Math.max(100, Number(serverConfig.usdToSypRate || 14800));
  const tryRate = Math.max(1, Number(serverConfig.usdToTryRate || 42));
  const computedEqUsd =
    normCurrency === 'SYP'
      ? numAmount / sypRate
      : normCurrency === 'TRY'
      ? numAmount / tryRate
      : numAmount;
  const eqUsd = Number(computedEqUsd.toFixed(4));
  const eqSyp = normCurrency === 'SYP' ? Math.round(numAmount) : Math.round(eqUsd * sypRate);

  if (!gatewayId || !cleanRef || !Number.isFinite(numAmount) || numAmount <= 0 || !Number.isFinite(eqUsd) || eqUsd <= 0) {
    return res.status(400).json({ error: 'بيانات طلب الشحن غير مكتملة.' });
  }

  // Enforce configured gateway minimum top-up amount from Supabase
  try {
    const cleanGwLookup = String(gatewayId).trim();
    const gwRows = /^[A-Za-z0-9._-]{1,80}$/.test(cleanGwLookup)
      ? await supabaseSelect<any>(
          'payment_gateways',
          `?or=(id.eq.${encodeURIComponent(cleanGwLookup)},code.eq.${encodeURIComponent(cleanGwLookup.toLowerCase())})&select=id,code,name_ar,currency,min_topup_amount&limit=1`
        )
      : [];
    const matchedGw = gwRows[0] || null;
    if (matchedGw) {
      const baseMin = Math.max(0.1, Number(matchedGw.min_topup_amount || 1));
      const gwCur = String(matchedGw.currency || 'USD').toUpperCase();
      let requiredMin = baseMin;
      if (normCurrency === 'SYP' && gwCur !== 'SYP') {
        requiredMin = Math.max(1000, Math.round(baseMin * sypRate));
      } else if (normCurrency !== 'SYP' && gwCur === 'SYP') {
        requiredMin = Math.max(0.1, Number((baseMin / sypRate).toFixed(2)));
      }
      if (numAmount < requiredMin * 0.999) {
        const unitLabel = normCurrency === 'SYP' ? 'ل.س' : normCurrency;
        return res.status(400).json({
          error: `الحد الأدنى للشحن عبر ${String(matchedGw.name_ar || gatewayNameAr || gatewayId)} هو ${requiredMin.toLocaleString('en-US')} ${unitLabel}.`,
        });
      }
    }
  } catch {
    // Allow fallback if gateway lookup temporarily unavailable
  }

  // Global cross-account duplicate Reference ID guard (check both server registry and live Supabase DB!)
  const existingDbRef = await supabaseSelect<any>(
    'topup_requests',
    `?reference_id=ilike.${encodeURIComponent(cleanRef)}&status=in.(PENDING,APPROVED)&limit=1`
  );
  if (existingDbRef.length > 0 || usedReferenceRegistry.has(normRef) || usedPaymentReferences.has(cleanRef)) {
    recordFraudStrike({
      user: authUser,
      ipAddress: req.ip || 'unknown',
      eventType: 'DUPLICATE_REF_ATTEMPT',
      points: 35,
      details: `محاولة إعادة استخدام رقم العملية #${cleanRef} عبر بوابة ${gatewayNameAr || gatewayId}`,
    });
    return res.status(409).json({
      code: 'DUPLICATE_REFERENCE_ID',
      error: 'رقم عملية التحويل هذا تم استخدامه مسبقاً في طلب آخر أو حساب آخر! تم تسجيل المحاولة في نظام الحماية.',
    });
  }

  let safeReceipt: string | undefined;
  let receiptArchiveId: string | undefined;
  let receiptSizeBytes: number | undefined;
  let receiptDuplicateWarning = false;

  const topUpId = `topup-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;

  if (receiptImageUrl) {
    if (!isSafeUploadedImageDataUrl(receiptImageUrl)) {
      return res.status(400).json({ error: 'صورة الإشعار غير صالحة أو يتجاوز حجمها 2 ميغابايت (PNG/JPG/WEBP فقط).' });
    }
    safeReceipt = String(receiptImageUrl);
    const archived = archiveReceiptDataUrl(topUpId, safeReceipt);
    if (archived) {
      receiptArchiveId = archived.archiveId;
      receiptSizeBytes = archived.sizeBytes;
      receiptDuplicateWarning = archived.isDuplicateImage;
      if (receiptDuplicateWarning) {
        recordFraudStrike({
          user: authUser,
          ipAddress: req.ip || 'unknown',
          eventType: 'DUPLICATE_RECEIPT_IMAGE',
          points: 50,
          details: `رفع صورة إشعار مكررة البصمة (SHA-256) للطلب #${cleanRef}`,
        });
      }
    }
  }

  const safeCustomFields: Record<string, string> = {};
  if (customFieldValues && typeof customFieldValues === 'object') {
    for (const [k, v] of Object.entries(customFieldValues)) {
      const cleanK = String(k).trim().slice(0, 80);
      const cleanV = String(v ?? '').trim().slice(0, 300);
      if (cleanK && cleanV) safeCustomFields[cleanK] = cleanV;
    }
  }

  const record: ServerTopUpRequest = {
    id: topUpId,
    userId: authUser?.id || 'guest',
    userNameAr: authUser?.nameAr || 'عميل المنصة',
    gatewayId: String(gatewayId),
    gatewayNameAr: String(gatewayNameAr || gatewayId),
    referenceId: cleanRef,
    amountOriginal: numAmount,
    currencyOriginal: normCurrency,
    equivalentUsd: Number(eqUsd.toFixed(2)),
    equivalentSyp: eqSyp,
    receiptImageUrl: safeReceipt,
    receiptArchiveId,
    receiptSizeBytes,
    receiptDuplicateWarning,
    customFieldValues: Object.keys(safeCustomFields).length > 0 ? safeCustomFields : undefined,
    status: 'PENDING',
    createdAt: Date.now(),
  };

  // Write directly to Supabase topup_requests as PENDING (manual review for ShamCash & manual gateways)
  let autoApproved = false;
  let newBalanceUsd: number | undefined;

  await supabaseUpsert<any>(
    'topup_requests',
    [
      {
        id: record.id,
        user_id: record.userId,
        user_name_ar: record.userNameAr,
        gateway_id: record.gatewayId,
        gateway_name_ar: record.gatewayNameAr,
        reference_id: record.referenceId,
        amount_original: record.amountOriginal,
        currency_original: record.currencyOriginal,
        equivalent_usd: record.equivalentUsd,
        equivalent_syp: record.equivalentSyp,
        status: 'PENDING',
        created_at: new Date(record.createdAt).toISOString(),
      },
    ],
    'id'
  );

  // Also auto-match incoming Syriatel Cash MacroDroid webhook transfers
  const isSyriatelGateway =
    /syriatel|سيرياتيل/i.test(record.gatewayId) || /syriatel|سيرياتيل/i.test(record.gatewayNameAr);
  if (!autoApproved && isSyriatelGateway) {
    const syriatelPool = await getKvValue<Record<string, any>>('syriatel_incoming_transfers', {});
    const incomingSy = syriatelPool && typeof syriatelPool === 'object' ? syriatelPool[normRef] : null;
    if (incomingSy && incomingSy.status === 'UNCLAIMED') {
      const syAmount = Number(incomingSy.amount || 0);
      const syCurrency = String(incomingSy.currency || 'SYP').toUpperCase();
      const syEqUsd = Number(
        incomingSy.equivalentUsd ||
          (syCurrency === 'SYP'
            ? syAmount / (serverConfig.usdToSypRate || 15175)
            : syCurrency === 'TRY'
            ? syAmount / (serverConfig.usdToTryRate || 50.5)
            : syAmount)
      );
      const sameCurrencyMatch =
        record.currencyOriginal === syCurrency &&
        Math.abs(record.amountOriginal - syAmount) <= Math.max(100, syAmount * 0.02);
      const usdTolerance = Math.max(0.08, syEqUsd * 0.025);
      if (sameCurrencyMatch || Math.abs(record.equivalentUsd - syEqUsd) <= usdTolerance) {
        syriatelPool[normRef] = {
          ...incomingSy,
          status: 'CLAIMED',
          matchedTopUpId: record.id,
          claimedByUserId: record.userId,
          claimedAt: Date.now(),
        };
        await setKvValue('syriatel_incoming_transfers', syriatelPool);

        record.status = 'APPROVED';
        record.equivalentUsd = Number(syEqUsd.toFixed(2));
        record.equivalentSyp = Math.round(record.equivalentUsd * (serverConfig.usdToSypRate || 15175));
        record.processedAt = Date.now();
        record.reviewedBy = 'Syriatel Cash Auto-Match';

        userWalletUsd = Number((userWalletUsd + record.equivalentUsd).toFixed(2));
        if (authUser) {
          authUser.balanceUsd = Number((authUser.balanceUsd + record.equivalentUsd).toFixed(2));
          newBalanceUsd = authUser.balanceUsd;
          await supabaseSyncWallet(
            authUser.id,
            authUser.nameAr,
            authUser.email,
            authUser.balanceUsd,
            authUser.role
          );
        } else {
          newBalanceUsd = userWalletUsd;
        }
        await supabasePatch('topup_requests', `id=eq.${encodeURIComponent(record.id)}`, {
          status: 'APPROVED',
          equivalent_usd: record.equivalentUsd,
          equivalent_syp: record.equivalentSyp,
          processed_at: new Date().toISOString(),
        });
        autoApproved = true;
      }
    }
  }

  usedReferenceRegistry.set(normRef, {
    userId: record.userId,
    userNameAr: record.userNameAr,
    gatewayId: record.gatewayId,
    status: autoApproved ? 'APPROVED' : 'PENDING',
    createdAt: record.createdAt,
  });
  usedPaymentReferences.add(cleanRef);
  persistUsedReferences();

  if (autoApproved && record.userId !== 'guest') {
    await Promise.all([
      authUser
        ? supabasePatch('auth_users', `id=eq.${encodeURIComponent(record.userId)}`, {
            balance_usd: newBalanceUsd ?? authUser.balanceUsd,
          })
        : Promise.resolve(),
      pushAccountNotificationToDb(
        record.userId,
        'wallet',
        `تم شحن رصيدك عبر ${record.gatewayNameAr}`,
        `تمت المطابقة التلقائية للحوالة #${record.referenceId} وإضافة $${record.equivalentUsd.toFixed(2)} إلى محفظتك فوراً.`
      ),
    ]);
  }

  serverTopUpRequests.unshift(record);
  res.json({ topUp: record, autoApproved, newBalanceUsd });
});

app.get('/api/topups/:id/status', requireAuth, async (req, res) => {
  const authUser: AuthRecord = (req as any).authUser;
  const id = String(req.params.id || '').trim();
  if (!id) return res.status(400).json({ error: 'معرف الطلب مطلوب.' });

  let dbRow: any = null;
  if (isSupabaseConfigured()) {
    const rows = await supabaseSelect<any>('topup_requests', `?id=eq.${encodeURIComponent(id)}&limit=1`);
    dbRow = rows[0] || null;
    if (
      dbRow &&
      dbRow.status === 'PENDING' &&
      (/syriatel|سيرياتيل/i.test(String(dbRow.gateway_id || '')) ||
        /syriatel|سيرياتيل/i.test(String(dbRow.gateway_name_ar || '')))
    ) {
      const normRef = normalizePaymentRef(String(dbRow.reference_id || ''));
      const syriatelPool = await getKvValue<Record<string, any>>('syriatel_incoming_transfers', {});
      const incomingSy = syriatelPool && typeof syriatelPool === 'object' ? syriatelPool[normRef] : null;
      if (incomingSy && incomingSy.status === 'UNCLAIMED') {
        const syEqUsd = Number(Number(incomingSy.equivalentUsd || 0).toFixed(2));
        const reqUsd = Number(dbRow.equivalent_usd || 0);
        if (syEqUsd > 0 && Math.abs(reqUsd - syEqUsd) <= Math.max(0.08, syEqUsd * 0.025)) {
          syriatelPool[normRef] = {
            ...incomingSy,
            status: 'CLAIMED',
            matchedTopUpId: dbRow.id,
            claimedByUserId: dbRow.user_id,
            claimedAt: Date.now(),
          };
          await setKvValue('syriatel_incoming_transfers', syriatelPool);
          const wRows = await supabaseSelect<any>('user_wallets', `?user_id=eq.${encodeURIComponent(dbRow.user_id)}&limit=1`);
          const prevBal = Number(wRows[0]?.balance_usd ?? 0);
          const nextBal = Number((prevBal + syEqUsd).toFixed(2));
          await Promise.all([
            supabasePatch('topup_requests', `id=eq.${encodeURIComponent(dbRow.id)}`, {
              status: 'APPROVED',
              equivalent_usd: syEqUsd,
              processed_at: new Date().toISOString(),
            }),
            supabasePatch('user_wallets', `user_id=eq.${encodeURIComponent(dbRow.user_id)}`, {
              balance_usd: nextBal,
              updated_at: new Date().toISOString(),
            }),
            supabasePatch('auth_users', `id=eq.${encodeURIComponent(dbRow.user_id)}`, {
              balance_usd: nextBal,
            }),
            pushAccountNotificationToDb(
              String(dbRow.user_id),
              'wallet',
              `تم شحن رصيدك تلقائياً عبر سيرياتيل كاش (+$${syEqUsd.toFixed(2)})`,
              `تمت مطابقة الحوالة #${dbRow.reference_id} تلقائياً وإضافة الرصيد لمحفظتك بنجاح.`
            ),
          ]);
          dbRow = { ...dbRow, status: 'APPROVED', equivalent_usd: syEqUsd };
        }
      }
    }
  }

  const localItem = serverTopUpRequests.find((t) => t.id === id);
  const targetUserId = String(dbRow?.user_id || localItem?.userId || '');
  if (!targetUserId) return res.status(404).json({ error: 'طلب الشحن غير موجود.' });
  if (targetUserId !== authUser.id && authUser.role !== 'ADMIN' && authUser.role !== 'MODERATOR') {
    return res.status(403).json({ error: 'غير مصرح.' });
  }

  const status = String(dbRow?.status || localItem?.status || 'PENDING');
  let latestWalletUsd = authUser.balanceUsd;
  if (status === 'APPROVED') {
    const wRows = await supabaseSelect<any>('user_wallets', `?user_id=eq.${encodeURIComponent(authUser.id)}&limit=1`);
    if (wRows[0]) {
      latestWalletUsd = Number(Number(wRows[0].balance_usd || 0).toFixed(2));
      authUser.balanceUsd = latestWalletUsd;
    }
    if (localItem && localItem.status !== 'APPROVED') {
      localItem.status = 'APPROVED';
      localItem.processedAt = Date.now();
    }
  }

  res.json({
    id,
    status,
    equivalentUsd: Number(dbRow?.equivalent_usd ?? localItem?.equivalentUsd ?? 0),
    walletUsd: latestWalletUsd,
  });
});

app.post('/api/topups/:id/review', requireStaff, async (req, res) => {
  const reviewer: AuthRecord = (req as any).authUser;
  const id = String(req.params.id);
  const action = String(req.body?.action || '').toUpperCase();
  const reason = String(req.body?.reason || '').trim().slice(0, 200);

  let item = serverTopUpRequests.find((t) => t.id === id);
  if (!item) {
    const dbRows = await supabaseSelect<any>('topup_requests', `?id=eq.${encodeURIComponent(id)}&limit=1`);
    if (dbRows[0]) {
      const r = dbRows[0];
      item = {
        id: String(r.id),
        userId: String(r.user_id),
        userNameAr: String(r.user_name_ar || 'عميل المنصة'),
        gatewayId: String(r.gateway_id),
        gatewayNameAr: String(r.gateway_name_ar || r.gateway_id),
        referenceId: String(r.reference_id),
        amountOriginal: Number(r.amount_original || 0),
        currencyOriginal: (r.currency_original || 'USD') as 'USD' | 'USDT' | 'SYP' | 'TRY',
        equivalentUsd: Number(r.equivalent_usd || 0),
        equivalentSyp: Number(r.equivalent_syp || 0),
        status: (r.status || 'PENDING') as 'PENDING' | 'APPROVED' | 'REJECTED',
        createdAt: r.created_at ? new Date(r.created_at).getTime() : Date.now(),
      };
      serverTopUpRequests.unshift(item);
    }
  }
  if (!item) {
    return res.status(404).json({ error: 'طلب الشحن غير موجود في قاعدة البيانات.' });
  }
  if (item.status !== 'PENDING') {
    return res.status(400).json({ error: 'تمت معالجة هذا الطلب مسبقاً.' });
  }

  const normRef = normalizePaymentRef(item.referenceId);

  if (action === 'APPROVE') {
    item.status = 'APPROVED';
    item.processedAt = Date.now();
    item.reviewedBy = `${reviewer.nameAr} (${reviewer.role})`;

    // Read real wallet balance from Supabase and credit atomically
    const wRows = await supabaseSelect<any>(
      'user_wallets',
      `?user_id=eq.${encodeURIComponent(item.userId)}&limit=1`
    );
    const prevBal = wRows[0] ? Number(wRows[0].balance_usd || 0) : 0;
    const nextBal = Number((prevBal + item.equivalentUsd).toFixed(2));

    userWalletUsd = nextBal;
    const owner = Array.from(authUsers.values()).find((u) => u.id === item!.userId);
    if (owner) {
      owner.balanceUsd = nextBal;
    }

    await Promise.all([
      supabasePatch('topup_requests', `id=eq.${encodeURIComponent(item.id)}`, {
        status: 'APPROVED',
        processed_at: new Date().toISOString(),
      }),
      supabaseSyncWallet(
        item.userId,
        item.userNameAr,
        owner?.email || wRows[0]?.email_or_phone || '',
        nextBal,
        owner?.role || wRows[0]?.role || 'USER'
      ),
      supabaseInsertActivityLog(
        'TOPUP_APPROVE',
        `اعتماد شحن رصيد #${item.referenceId}`,
        `موافقة ${reviewer.nameAr} على طلب ${item.userNameAr} بقيمة $${item.equivalentUsd.toFixed(2)}`,
        item.equivalentUsd,
        0
      ),
    ]);

    usedReferenceRegistry.set(normRef, {
      userId: item.userId,
      userNameAr: item.userNameAr,
      gatewayId: item.gatewayId,
      status: 'APPROVED',
      createdAt: item.createdAt,
    });
    persistUsedReferences();
    appendStaffAuditLog(
      reviewer,
      'TOPUP_APPROVE',
      `طلب #${item.referenceId} — ${item.userNameAr} (${item.gatewayNameAr})`,
      item.equivalentUsd
    );
    await Promise.all([
      owner
        ? supabasePatch('auth_users', `id=eq.${encodeURIComponent(item.userId)}`, { balance_usd: nextBal })
        : Promise.resolve(),
      pushAccountNotificationToDb(
        item.userId,
        'wallet',
        `تم اعتماد شحن رصيدك (+$${item.equivalentUsd.toFixed(2)})`,
        `تمت الموافقة على طلب الشحن عبر ${item.gatewayNameAr} (#${item.referenceId}) وإضافته لمحفظتك.`
      ),
    ]);
  } else if (action === 'REJECT') {
    item.status = 'REJECTED';
    item.rejectionReason = reason || 'تعذر التحقق من الإشعار';
    item.processedAt = Date.now();
    item.reviewedBy = `${reviewer.nameAr} (${reviewer.role})`;

    await Promise.all([
      supabasePatch('topup_requests', `id=eq.${encodeURIComponent(item.id)}`, {
        status: 'REJECTED',
        rejection_reason: item.rejectionReason,
        processed_at: new Date().toISOString(),
      }),
      supabaseInsertActivityLog(
        'TOPUP_REJECT',
        `رفض طلب شحن #${item.referenceId}`,
        `رفض بواسطة ${reviewer.nameAr} — السبب: ${item.rejectionReason}`,
        0,
        0
      ),
      pushAccountNotificationToDb(
        item.userId,
        'wallet',
        `تم رفض طلب الشحن #${item.referenceId}`,
        `السبب: ${item.rejectionReason}`
      ),
    ]);

    const reg = usedReferenceRegistry.get(normRef);
    if (reg && reg.status === 'PENDING') {
      usedReferenceRegistry.delete(normRef);
      usedPaymentReferences.delete(item.referenceId);
      persistUsedReferences();
    }
    appendStaffAuditLog(
      reviewer,
      'TOPUP_REJECT',
      `طلب #${item.referenceId} — ${item.userNameAr}`,
      item.equivalentUsd,
      item.rejectionReason
    );
    const ownerAcc = Array.from(authUsers.values()).find((u) => u.id === item!.userId);
    recordFraudStrike({
      user: ownerAcc,
      userId: item.userId,
      userNameAr: item.userNameAr,
      ipAddress: req.ip || 'staff-review',
      eventType: 'FAKE_TOPUP_REJECTED',
      points: 35,
      details: `رفض طلب شحن #${item.referenceId} ($${item.equivalentUsd}) — السبب: ${item.rejectionReason}`,
    });
  } else {
    return res.status(400).json({ error: 'إجراء غير صالح.' });
  }

  res.json({ topUp: item });
});

// ============================================================================
// 7D. GIFT CARDS / VOUCHER CODES + STAFF AUDIT TRAIL + WEB PUSH SUBSCRIPTIONS
// ============================================================================

interface ServerVoucherItem {
  id: string;
  code: string;
  amountUsd: number;
  maxUses: number;
  usedCount: number;
  isActive: boolean;
  note?: string;
  expiresAt?: number | null;
  createdBy: string;
  createdAt: number;
  redemptions: { userId: string; userNameAr: string; redeemedAt: number }[];
}

interface ServerStaffAuditEntry {
  id: string;
  actorId: string;
  actorName: string;
  actorRole: 'ADMIN' | 'MODERATOR';
  actionType: string;
  targetLabel: string;
  amountUsd?: number;
  reason?: string;
  createdAt: number;
}

const serverVouchers: ServerVoucherItem[] = readJsonFileSafe<ServerVoucherItem[]>(VOUCHERS_PATH, []);
const staffAuditLogs: ServerStaffAuditEntry[] = readJsonFileSafe<ServerStaffAuditEntry[]>(
  AUDIT_TRAIL_PATH,
  []
);
const voucherRateMap = new Map<string, { count: number; resetAt: number }>();
interface StoredWebPushSubscription {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
  userAgent?: string;
  updatedAt: number;
}

const pushSubscriptionsMap = new Map<
  string,
  { userId: string; enabled: boolean; swReady: boolean; userAgent: string; updatedAt: number }
>();
const serverDispatchedOtpPushKeys = new Set<string>();
let cachedVapidKeys: { publicKey: string; privateKey: string } | null = null;
let vapidInitPromise: Promise<{ publicKey: string; privateKey: string } | null> | null = null;

const ALLOWED_PUSH_HOST_SUFFIXES = [
  '.googleapis.com',
  'fcm.googleapis.com',
  '.mozilla.com',
  'updates.push.services.mozilla.com',
  '.push.apple.com',
  'web.push.apple.com',
  '.notify.windows.com',
  '.opera.com',
  '.samsung.com',
];

function isValidWebPushEndpoint(rawEndpoint: string): boolean {
  try {
    const u = new URL(rawEndpoint);
    if (u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    const host = u.hostname.toLowerCase();
    // Reject loopback, private IP literals, and non-push hosts to prevent SSRF
    if (
      host === 'localhost' ||
      /^(\d{1,3}\.){3}\d{1,3}$/.test(host) ||
      host.includes(':')
    ) {
      return false;
    }
    return ALLOWED_PUSH_HOST_SUFFIXES.some((suffix) =>
      suffix.startsWith('.') ? host.endsWith(suffix) : host === suffix
    );
  } catch {
    return false;
  }
}

async function ensureVapidKeys(): Promise<{ publicKey: string; privateKey: string } | null> {
  if (cachedVapidKeys) return cachedVapidKeys;
  if (vapidInitPromise) return vapidInitPromise;

  vapidInitPromise = (async () => {
    try {
      const envPub = (process.env.VAPID_PUBLIC_KEY || '').trim();
      const envPriv = (process.env.VAPID_PRIVATE_KEY || '').trim();
      if (envPub && envPriv) {
        cachedVapidKeys = { publicKey: envPub, privateKey: envPriv };
      } else {
        const stored = await getKvValue<{ publicKey?: string; privateKey?: string } | null>(
          'web_push_vapid_keys',
          null
        );
        if (stored?.publicKey && stored?.privateKey) {
          cachedVapidKeys = { publicKey: stored.publicKey, privateKey: stored.privateKey };
        } else {
          const generated = webpush.generateVAPIDKeys();
          cachedVapidKeys = { publicKey: generated.publicKey, privateKey: generated.privateKey };
          await setKvValue('web_push_vapid_keys', cachedVapidKeys);
        }
      }
      webpush.setVapidDetails(
        'mailto:support@alisim.app',
        cachedVapidKeys.publicKey,
        cachedVapidKeys.privateKey
      );
      return cachedVapidKeys;
    } catch {
      return null;
    } finally {
      vapidInitPromise = null;
    }
  })();

  return vapidInitPromise;
}

async function loadAllWebPushSubscriptions(): Promise<Record<string, StoredWebPushSubscription[]>> {
  const stored = await getKvValue<Record<string, StoredWebPushSubscription[]>>(
    'web_push_subscriptions',
    {}
  );
  return stored && typeof stored === 'object' ? stored : {};
}

async function sendWebPushToUser(
  userId: string,
  payload: { title: string; body: string; tag?: string; otpCode?: string; url?: string; icon?: string; image?: string }
): Promise<number> {
  if (!userId || userId === 'guest') return 0;
  const keys = await ensureVapidKeys();
  if (!keys) return 0;
  const allSubs = await loadAllWebPushSubscriptions();
  const userSubs = Array.isArray(allSubs[userId]) ? allSubs[userId] : [];
  if (userSubs.length === 0) return 0;

  const messageJson = JSON.stringify({
    title: String(payload.title || 'alisim').slice(0, 140),
    body: String(payload.body || '').slice(0, 400),
    tag: payload.tag || `alisim-push-${Date.now()}`,
    otpCode: payload.otpCode ? String(payload.otpCode).trim().slice(0, 32) : undefined,
    url: payload.url || './',
    icon: payload.icon || './pwa-192x192.png?v=8',
    image: payload.image ? String(payload.image).trim().slice(0, 2048) : undefined,
  });

  const staleEndpoints = new Set<string>();
  let sentCount = 0;

  await Promise.all(
    userSubs.map(async (sub) => {
      if (!sub?.endpoint || !isValidWebPushEndpoint(sub.endpoint)) {
        if (sub?.endpoint) staleEndpoints.add(sub.endpoint);
        return;
      }
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
          },
          messageJson,
          { TTL: 3600, urgency: payload.otpCode ? 'high' : 'normal' }
        );
        sentCount += 1;
      } catch (err: any) {
        const statusCode = Number(err?.statusCode || 0);
        if (statusCode === 404 || statusCode === 410 || statusCode === 401) {
          staleEndpoints.add(sub.endpoint);
        }
      }
    })
  );

  if (staleEndpoints.size > 0) {
    const remaining = userSubs.filter((s) => !staleEndpoints.has(s.endpoint));
    if (remaining.length > 0) {
      allSubs[userId] = remaining;
    } else {
      delete allSubs[userId];
    }
    await setKvValue('web_push_subscriptions', allSubs);
  }
  return sentCount;
}

async function sendWebPushToUserIds(
  userIds: string[],
  payload: { title: string; body: string; tag?: string; otpCode?: string; url?: string; image?: string }
): Promise<number> {
  const unique = Array.from(new Set(userIds.filter(Boolean)));
  let total = 0;
  for (let i = 0; i < unique.length; i += 10) {
    const batch = unique.slice(i, i + 10);
    const counts = await Promise.all(batch.map((uid) => sendWebPushToUser(uid, payload)));
    total += counts.reduce((acc, n) => acc + n, 0);
  }
  return total;
}

// Background OTP watcher: polls GrizzlySMS every 1.5s in parallel for active waiting orders so W3C Web Push delivers OTPs even when browser is closed
let bgOtpWatcherRunning = false;
function startBackgroundOtpWatcher() {
  setInterval(async () => {
    if (bgOtpWatcherRunning || !serverConfig.grizzlyApiKey.trim()) return;
    const waiting = activeSmsOrders.filter(
      (o) =>
        o.isLiveApi &&
        Date.now() < o.expiresAt &&
        (['WAITING_SMS', 'READY_SENT', 'WAIT_RETRY', 'WAIT_RESEND'].includes(o.status) ||
          (o.status === 'SMS_RECEIVED' && o.canGetAnotherSms === true))
    );
    if (waiting.length === 0) return;
    bgOtpWatcherRunning = true;
    try {
      const smsOwners = await getKvValue<Record<string, string>>('sms_order_owners', {});
      await Promise.allSettled(
        waiting.map(async (order) => {
          try {
            const statusText = await callGrizzlyApi({
              action: 'getStatus',
              id: order.activationId,
            });
            if (statusText.startsWith('STATUS_OK:')) {
              let code = statusText.replace('STATUS_OK:', '').trim();
              let fullText = `كود التفعيل الخاص بك لخدمة ${order.serviceNameAr} هو: ${code}`;
              const prevCount = Array.isArray(order.smsHistory) ? order.smsHistory.length : 0;
              order.status = 'SMS_RECEIVED';
              order.smsCode = code;
              order.fullSmsText = fullText;
              order.smsDateTime = new Date().toISOString().replace('T', ' ').slice(0, 19);
              try {
                const v2Raw = await callGrizzlyApi({
                  action: 'getStatusV2',
                  id: order.activationId,
                });
                if (v2Raw.startsWith('{')) {
                  const v2Json = JSON.parse(v2Raw);
                  if (v2Json.sms) {
                    code = v2Json.sms.code || code;
                    fullText = v2Json.sms.text || fullText;
                    order.smsCode = code;
                    order.fullSmsText = fullText;
                    order.smsDateTime = v2Json.sms.dateTime || order.smsDateTime;
                  }
                }
              } catch {}

              appendUniqueSmsCode(order, code, fullText);
              const newCount = Array.isArray(order.smsHistory) ? order.smsHistory.length : 0;
              if (newCount > prevCount) {
                await supabaseSyncSmsOrder(order);
                const ownerId = smsOwners[String(order.id)] || order.userId || '';
                const otpDedupeKey = `${order.id}-${code}`;
                if (ownerId && !serverDispatchedOtpPushKeys.has(otpDedupeKey)) {
                  serverDispatchedOtpPushKeys.add(otpDedupeKey);
                  await pushAccountNotificationToDb(
                    ownerId,
                    'otp',
                    `وصل كود التفعيل (${code}) لخدمة ${order.serviceNameAr}`,
                    `الرقم ${order.phoneNumber} — ${fullText || 'جاهز للنسخ الفوري'}`,
                    {
                      tag: `alisim-otp-${order.id}-${code}`,
                      otpCode: code,
                      url: './?open_otp=1',
                    }
                  );
                }
              }
            }
          } catch {
            // Ignore single-order transient poll errors
          }
        })
      );
    } finally {
      bgOtpWatcherRunning = false;
    }
  }, 1500);
}

interface GrizzlyEsimSessionRecord {
  accessToken: string;
  refreshToken: string;
  sessionToken?: string;
  accessExpiresAt?: number | null;
  accountLabel?: string | null;
  balanceUsd?: number | null;
  lastSyncAt?: number | null;
  lastError?: string | null;
  updatedAt?: number;
}

interface ServerEsimOrderMeta {
  upstreamOrderId?: string;
  rawPlanId?: number;
  iso2?: string;
  dataLabelAr?: string;
  provisioningSource?: 'LPA_INVENTORY' | 'GRIZZLY_AUTO';
  createdAt?: number;
  lastCheckedAt?: number;
  lastStep?: string;
}

function parseJwtExpServer(token: string): number | null {
  try {
    const parts = String(token || '').split('.');
    if (parts.length < 2) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.padEnd(4 * Math.ceil(b64.length / 4), '=');
    const parsed = JSON.parse(Buffer.from(pad, 'base64').toString('utf8'));
    const exp = Number(parsed?.exp);
    return Number.isFinite(exp) && exp > 0 ? exp : null;
  } catch {
    return null;
  }
}

function parseCookiesServer(cookieHeader: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of String(cookieHeader || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

function parseGrizzlySessionInputServer(
  rawSessionText?: string,
  explicitAccessToken?: string,
  explicitRefreshToken?: string
): { accessToken: string; refreshToken: string; sessionToken?: string } {
  let accessToken = String(explicitAccessToken || '').trim().replace(/^Bearer\s+/i, '');
  let refreshToken = String(explicitRefreshToken || '').trim();
  let sessionToken = '';
  const raw = String(rawSessionText || '').trim();
  if (raw) {
    if (raw.startsWith('{')) {
      try {
        const obj = JSON.parse(raw);
        if (!accessToken) {
          accessToken = String(
            obj?.accessToken || obj?.access_token || obj?.authToken || obj?.token || ''
          )
            .trim()
            .replace(/^Bearer\s+/i, '');
        }
        if (!refreshToken) {
          refreshToken = String(obj?.refreshToken || obj?.refresh_token || '').trim();
        }
        if (!sessionToken && obj?.sessionToken) {
          sessionToken = String(obj.sessionToken).trim();
        }
        if (obj?.cookie && (!accessToken || !refreshToken)) {
          const pc = parseCookiesServer(String(obj.cookie));
          if (!accessToken && pc.authToken) accessToken = pc.authToken.trim();
          if (!refreshToken && pc.refreshToken) refreshToken = pc.refreshToken.trim();
          if (!sessionToken && pc.sessionToken) sessionToken = pc.sessionToken.trim();
        }
      } catch {}
    } else if (raw.includes('=') && (raw.includes('authToken') || raw.includes('refreshToken') || raw.includes(';'))) {
      const pc = parseCookiesServer(raw);
      if (!accessToken && pc.authToken) accessToken = pc.authToken.trim();
      if (!refreshToken && pc.refreshToken) refreshToken = pc.refreshToken.trim();
      if (!sessionToken && pc.sessionToken) sessionToken = pc.sessionToken.trim();
    } else if (!accessToken) {
      accessToken = raw.replace(/^Bearer\s+/i, '').trim();
    }
  }
  return { accessToken, refreshToken, sessionToken };
}

async function loadGrizzlyEsimSession(): Promise<GrizzlyEsimSessionRecord | null> {
  const stored = await getKvValue<GrizzlyEsimSessionRecord | null>('grizzly_esim_session', null);
  const envAccess = (process.env.GRIZZLY_ESIM_ACCESS_TOKEN || '').trim();
  const envRefresh = (process.env.GRIZZLY_ESIM_REFRESH_TOKEN || '').trim();
  if (stored && (stored.accessToken || stored.refreshToken)) {
    return {
      accessToken: String(stored.accessToken || envAccess || '').trim(),
      refreshToken: String(stored.refreshToken || envRefresh || '').trim(),
      sessionToken: stored.sessionToken ? String(stored.sessionToken).trim() : undefined,
      accessExpiresAt:
        Number(stored.accessExpiresAt || 0) ||
        parseJwtExpServer(String(stored.accessToken || envAccess || '')),
      accountLabel: stored.accountLabel || null,
      balanceUsd: typeof stored.balanceUsd === 'number' ? stored.balanceUsd : null,
      lastSyncAt: typeof stored.lastSyncAt === 'number' ? stored.lastSyncAt : null,
      lastError: stored.lastError || null,
      updatedAt: stored.updatedAt || Date.now(),
    };
  }
  if (envAccess || envRefresh) {
    return {
      accessToken: envAccess,
      refreshToken: envRefresh,
      accessExpiresAt: parseJwtExpServer(envAccess),
      updatedAt: Date.now(),
    };
  }
  return null;
}

async function refreshGrizzlyEsimSession(
  session: GrizzlyEsimSessionRecord
): Promise<{ ok: boolean; session: GrizzlyEsimSessionRecord; error?: string }> {
  const nowSec = Math.floor(Date.now() / 1000);
  try {
    const canRefresh = Boolean(session.refreshToken);
    const canMigrate = !canRefresh && Boolean(session.accessToken);
    if (!canRefresh && !canMigrate) {
      return { ok: false, session, error: 'MISSING_REFRESH_OR_ACCESS_TOKEN' };
    }
    const endpoint = canRefresh
      ? 'https://grizzlysms.com/api/auth/refresh'
      : 'https://grizzlysms.com/api/auth/migrate';
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'Mozilla/5.0',
    };
    if (canMigrate) headers.Authorization = `Bearer ${session.accessToken}`;
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(canRefresh ? { refresh_token: session.refreshToken } : {}),
      signal: AbortSignal.timeout(8000),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const msg = String(data?.message || data?.error || `HTTP_${resp.status}`);
      const nextSession: GrizzlyEsimSessionRecord = {
        ...session,
        lastError: `AUTH_REFRESH_FAILED: ${msg}`,
        updatedAt: Date.now(),
      };
      await setKvValue('grizzly_esim_session', nextSession);
      return { ok: false, session: nextSession, error: msg };
    }
    const nextAccess = String(data?.access_token || data?.token || '').trim();
    const nextRefresh = String(data?.refresh_token || session.refreshToken || '').trim();
    if (!nextAccess) return { ok: false, session, error: 'INCOMPLETE_REFRESH_RESPONSE' };
    const expSec =
      Number(data?.access_token_expires_at) ||
      (data?.expires_in ? nowSec + Number(data.expires_in) : null) ||
      parseJwtExpServer(nextAccess) ||
      nowSec + 3600;
    const updatedSession: GrizzlyEsimSessionRecord = {
      ...session,
      accessToken: nextAccess,
      refreshToken: nextRefresh,
      accessExpiresAt: expSec,
      lastError: null,
      lastSyncAt: Date.now(),
      updatedAt: Date.now(),
    };
    await setKvValue('grizzly_esim_session', updatedSession);
    return { ok: true, session: updatedSession };
  } catch (e: any) {
    return { ok: false, session, error: e?.message || 'NETWORK_ERROR' };
  }
}

async function grizzlyWebRequest(
  apiPath: string,
  init: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number } = {}
): Promise<{ ok: boolean; status: number; data: any; session: GrizzlyEsimSessionRecord | null; error?: string }> {
  let session = await loadGrizzlyEsimSession();
  if (!session || (!session.accessToken && !session.refreshToken)) {
    return { ok: false, status: 401, data: null, session: null, error: 'NO_GRIZZLY_ESIM_SESSION' };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const expiresSoon = Boolean(session.accessExpiresAt && session.accessExpiresAt - 60 <= nowSec);
  if ((!session.accessToken || expiresSoon) && session.refreshToken) {
    const refreshed = await refreshGrizzlyEsimSession(session);
    session = refreshed.session;
  }
  const runOnce = async (tok: string) => {
    const reqHeaders: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': 'Mozilla/5.0',
      Authorization: `Bearer ${tok}`,
      ...(init.headers || {}),
    };
    if (init.body && !reqHeaders['Content-Type']) {
      reqHeaders['Content-Type'] = 'application/json';
    }
    const resp = await fetch(`https://grizzlysms.com/api${apiPath}`, {
      method: init.method || 'GET',
      headers: reqHeaders,
      body: init.body,
      signal: AbortSignal.timeout(init.timeoutMs || 10000),
    });
    const data = await resp.json().catch(() => ({}));
    return { resp, data };
  };
  let res = await runOnce(session.accessToken);
  if (res.resp.status === 401 && (session.refreshToken || session.accessToken)) {
    const refreshed = await refreshGrizzlyEsimSession(session);
    if (refreshed.ok && refreshed.session.accessToken) {
      session = refreshed.session;
      res = await runOnce(session.accessToken);
    }
  }
  if (res.resp.status === 401 || res.resp.status === 403) {
    const errMsg = String(res.data?.message || res.data?.error || `HTTP_${res.resp.status}`);
    await setKvValue('grizzly_esim_session', {
      ...session,
      lastError: `SESSION_EXPIRED: ${errMsg}`,
      updatedAt: Date.now(),
    });
    return { ok: false, status: res.resp.status, data: res.data, session, error: errMsg };
  }
  return { ok: res.resp.ok, status: res.resp.status, data: res.data, session };
}

function normalizeGrizzlyInstallation(inst: any, fallbackIccid?: string) {
  let lpaString = String(inst?.lpa_code || inst?.lpa || inst?.lpaString || '').trim();
  let smdpAddress = String(inst?.smdp_address || inst?.smdp || inst?.smdpAddress || '').trim();
  let activationCode = String(inst?.activation_code || inst?.code || inst?.activationCode || '').trim();
  if (lpaString && lpaString.toUpperCase().startsWith('LPA:') && (!smdpAddress || !activationCode)) {
    const parts = lpaString.split('$');
    if (!smdpAddress && parts[1]) smdpAddress = parts[1].trim();
    if (!activationCode && parts[2]) activationCode = parts[2].trim();
  }
  if (!lpaString && smdpAddress && activationCode) {
    lpaString = `LPA:1$${smdpAddress}$${activationCode}`;
  }
  const iccid = String(fallbackIccid || inst?.iccid || '').trim() || 'VERIFIED-ESIM';
  return { lpaString, smdpAddress, activationCode, iccid };
}

async function resolveFreshGrizzlyPlanVersion(
  rawPlanId: number,
  countryIso?: string
): Promise<{ id: number; version: string; salePriceUsd?: number } | null> {
  const tryFetch = async (countryParam?: string, page = 1) => {
    const u = new URL('https://grizzlysms.com/api/esim/plans');
    u.searchParams.set('page', String(page));
    u.searchParams.set('limit', '100');
    if (countryParam && countryParam !== 'GL' && countryParam !== 'ALL' && countryParam !== 'UN') {
      u.searchParams.set('country', countryParam.toUpperCase());
    }
    const resp = await fetch(u.toString(), {
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(6500),
    });
    if (!resp.ok) return null;
    const data = await resp.json().catch(() => ({}));
    const items = Array.isArray(data?.items) ? data.items : [];
    const hit = items.find((it: any) => Number(it?.id) === Number(rawPlanId));
    if (hit && hit.version) {
      return {
        id: Number(hit.id),
        version: String(hit.version),
        salePriceUsd: Number(hit.sale_price_usd || 0) || undefined,
      };
    }
    return null;
  };
  if (countryIso) {
    const byCountry = await tryFetch(countryIso, 1);
    if (byCountry) return byCountry;
  }
  for (let p = 1; p <= 3; p++) {
    const byPage = await tryFetch(undefined, p);
    if (byPage) return byPage;
  }
  return null;
}

async function syncPendingEsimOrdersWithGrizzly(
  pendingRows: any[],
  esimOwners: Record<string, string>
): Promise<{
  fulfilledCount: number;
  refundedCount: number;
  remainingPendingCount: number;
  delivered: number;
  refunded: number;
  pending: number;
}> {
  if (!pendingRows.length) {
    return { fulfilledCount: 0, refundedCount: 0, remainingPendingCount: 0, delivered: 0, refunded: 0, pending: 0 };
  }
  const session = await loadGrizzlyEsimSession();
  if (!session || (!session.accessToken && !session.refreshToken)) {
    return {
      fulfilledCount: 0,
      refundedCount: 0,
      remainingPendingCount: pendingRows.length,
      delivered: 0,
      refunded: 0,
      pending: pendingRows.length,
    };
  }
  const [esimMetaMapRaw, claimedMapRaw] = await Promise.all([
    getKvValue<Record<string, ServerEsimOrderMeta>>('esim_order_meta', {}),
    getKvValue<Record<string, string>>('esim_claimed_upstream_ids', {}),
  ]);
  const esimMetaMap: Record<string, ServerEsimOrderMeta> =
    esimMetaMapRaw && typeof esimMetaMapRaw === 'object' ? { ...esimMetaMapRaw } : {};
  const claimedMap: Record<string, string> =
    claimedMapRaw && typeof claimedMapRaw === 'object' ? { ...claimedMapRaw } : {};

  let metaDirty = false;
  let fulfilledCount = 0;
  let refundedCount = 0;
  let cachedUpstreamList: { orders: any[]; profiles: any[] } | null = null;

  const ensureUpstreamList = async () => {
    if (cachedUpstreamList) return cachedUpstreamList;
    const [ordRes, profRes] = await Promise.all([
      grizzlyWebRequest('/esim/orders?limit=60'),
      grizzlyWebRequest('/esim/profiles?limit=60'),
    ]);
    cachedUpstreamList = {
      orders: Array.isArray(ordRes.data?.items) ? ordRes.data.items : [],
      profiles: Array.isArray(profRes.data?.items) ? profRes.data.items : [],
    };
    return cachedUpstreamList;
  };

  for (const row of pendingRows) {
    const cleanId = String(row.id);
    const meta = esimMetaMap[cleanId] || {};
    const ownerId = esimOwners[cleanId] || row.user_id || undefined;
    let upstreamId = meta.upstreamOrderId ? String(meta.upstreamOrderId) : '';

    if (!upstreamId) {
      const list = await ensureUpstreamList();
      const rawPlanId =
        Number(meta.rawPlanId || 0) ||
        Number(String(row.plan_id || '').replace(/^grz-esim-/, '')) ||
        0;
      const purchasedMs = row.purchased_at ? new Date(row.purchased_at).getTime() : 0;
      const rowIso2 = String(row.iso2 || '').toUpperCase();
      const rowDays = Number(row.validity_days || 0);
      const matchedUpstream = list.orders.find((uOrd: any) => {
        const uid = String(uOrd?.id || '');
        if (!uid || claimedMap[uid]) return false;
        if (String(uOrd?.status || '') !== 'completed' && String(uOrd?.step || '') !== 'done') return false;
        const uPlanId = Number(uOrd?.plan_id || uOrd?.plan?.id || 0);
        const rawCreated = uOrd?.created_at;
        let uCreatedMs = Date.now();
        if (typeof rawCreated === 'number' || (typeof rawCreated === 'string' && /^\d+$/.test(rawCreated.trim()))) {
          const n = Number(rawCreated);
          uCreatedMs = n < 1e12 ? n * 1000 : n;
        } else if (rawCreated) {
          const parsedTs = new Date(rawCreated).getTime();
          if (Number.isFinite(parsedTs)) uCreatedMs = parsedTs;
        }
        if (purchasedMs && uCreatedMs + 10 * 60_000 < purchasedMs) return false;
        if (rawPlanId && uPlanId === rawPlanId) return true;
        const uIso = String(
          uOrd?.country?.iso2 ||
            uOrd?.plan?.countries?.[0]?.iso2 ||
            uOrd?.snapshot?.coverage?.[0] ||
            uOrd?.snapshot?.countries?.[0]?.iso2 ||
            ''
        ).toUpperCase();
        if (!rowIso2 || !uIso || uIso !== rowIso2) return false;
        const uDays = Number(uOrd?.snapshot?.duration_days || uOrd?.plan?.duration_days || 0);
        if (rowDays > 0 && uDays > 0 && rowDays !== uDays) return false;
        return true;
      });
      if (matchedUpstream?.id) {
        upstreamId = String(matchedUpstream.id);
        esimMetaMap[cleanId] = { ...meta, upstreamOrderId: upstreamId };
        metaDirty = true;
      }
    }

    if (!upstreamId) continue;

    const ordResp = await grizzlyWebRequest(`/esim/orders/${encodeURIComponent(upstreamId)}`);
    if (!ordResp.ok && ordResp.status === 401) break;
    const upstreamOrder = ordResp.data?.order || ordResp.data || null;
    if (!upstreamOrder || typeof upstreamOrder !== 'object') continue;

    const uStatus = String(upstreamOrder.status || '').toLowerCase();
    const uStep = String(upstreamOrder.step || '').toLowerCase();
    esimMetaMap[cleanId] = {
      ...(esimMetaMap[cleanId] || {}),
      upstreamOrderId: upstreamId,
      lastCheckedAt: Date.now(),
      lastStep: uStep || uStatus,
    };
    metaDirty = true;

    if (uStatus === 'failed' || uStep === 'failed' || uStep === 'refunded') {
      const cancelledRows = await supabasePatchReturning<any>(
        'esim_orders',
        `id=eq.${encodeURIComponent(cleanId)}&status=eq.PENDING_PROVISIONING`,
        { status: 'CANCELLED' }
      );
      if (cancelledRows.length > 0) {
        const localOrd = activeESimOrders.find((o) => o.id === cleanId);
        if (localOrd) {
          localOrd.status = 'CANCELLED';
          persistOrdersAndPayments();
        }
        const priceUsd = Number(row.price_usd || 0);
        const countryAr = String(row.country_name_ar || '');
        if (ownerId && priceUsd > 0) {
          const targetUser = Array.from(authUsers.values()).find((u) => u.id === ownerId);
          const walletRows = await supabaseSelect<any>(
            'user_wallets',
            `?user_id=eq.${encodeURIComponent(ownerId)}&limit=1`
          );
          const curBal = walletRows[0] ? Number(walletRows[0].balance_usd || 0) : Number(targetUser?.balanceUsd || 0);
          const nextBal = Number((curBal + priceUsd).toFixed(2));
          if (targetUser) targetUser.balanceUsd = nextBal;
          await Promise.all([
            supabaseSyncWallet(
              ownerId,
              targetUser?.nameAr || walletRows[0]?.user_name_ar || 'عميل المنصة',
              targetUser?.email || walletRows[0]?.email_or_phone || ownerId,
              nextBal,
              targetUser?.role || walletRows[0]?.role || 'USER'
            ),
            supabasePatch('auth_users', `id=eq.${encodeURIComponent(ownerId)}`, { balance_usd: nextBal }),
            pushAccountNotificationToDb(
              ownerId,
              'wallet',
              `تعذر إصدار شريحة eSIM (${countryAr}) وتم استرداد الرصيد`,
              `تم إلغاء الطلب تلقائياً وإعادة مبلغ $${priceUsd.toFixed(2)} إلى محفظتك فوراً.`,
              { tag: `esim-refund-${cleanId}` }
            ),
          ]);
        }
        refundedCount++;
      }
      continue;
    }

    if (uStatus === 'completed' || uStep === 'done') {
      const instResp = await grizzlyWebRequest(
        `/esim/orders/${encodeURIComponent(upstreamId)}/installation`
      );
      if (!instResp.ok) continue;
      let resolvedIccid = String(upstreamOrder.iccid || upstreamOrder.profile?.iccid || '').trim();
      if (!resolvedIccid && (upstreamOrder.profile_id || upstreamOrder.profile?.id)) {
        const list = await ensureUpstreamList();
        const prof = list.profiles.find(
          (p: any) => String(p?.id) === String(upstreamOrder.profile_id || upstreamOrder.profile?.id)
        );
        if (prof?.iccid) resolvedIccid = String(prof.iccid).trim();
      }
      const norm = normalizeGrizzlyInstallation(instResp.data, resolvedIccid);
      if (norm.smdpAddress && norm.activationCode && norm.lpaString) {
        const updatedRows = await supabasePatchReturning<any>(
          'esim_orders',
          `id=eq.${encodeURIComponent(cleanId)}&status=eq.PENDING_PROVISIONING`,
          {
            iccid: norm.iccid,
            smdp_address: norm.smdpAddress,
            activation_code: norm.activationCode,
            lpa_string: norm.lpaString,
            status: 'READY_TO_INSTALL',
          }
        );
        if (updatedRows.length > 0) {
          const localOrd = activeESimOrders.find((o) => o.id === cleanId);
          if (localOrd) {
            localOrd.iccid = norm.iccid;
            localOrd.smdpAddress = norm.smdpAddress;
            localOrd.activationCode = norm.activationCode;
            localOrd.lpaString = norm.lpaString;
            localOrd.status = 'READY_TO_INSTALL';
            persistOrdersAndPayments();
          }
          claimedMap[upstreamId] = cleanId;
          esimMetaMap[cleanId] = {
            ...(esimMetaMap[cleanId] || {}),
            upstreamOrderId: upstreamId,
            provisioningSource: 'GRIZZLY_AUTO',
            lastCheckedAt: Date.now(),
            lastStep: 'done',
          };
          const countryAr = String(row.country_name_ar || '');
          const dataLabelAr = String(row.data_label_ar || '');
          if (ownerId) {
            await pushAccountNotificationToDb(
              ownerId,
              'order',
              `تم تفعيل شريحة eSIM تلقائياً (${countryAr})!`,
              `باقة ${dataLabelAr} جاهزة الآن — افتح قسم شرائح eSIM لمسح رمز QR أو نسخ بيانات SM-DP+.`,
              { tag: `esim-ready-${cleanId}` }
            );
          }
          fulfilledCount++;
          metaDirty = true;
        }
      }
    }
  }

  if (metaDirty) {
    await Promise.all([
      setKvValue('esim_order_meta', esimMetaMap),
      setKvValue('esim_claimed_upstream_ids', claimedMap),
    ]);
  }
  const remainingPendingCount = Math.max(0, pendingRows.length - fulfilledCount - refundedCount);
  return {
    fulfilledCount,
    refundedCount,
    remainingPendingCount,
    delivered: fulfilledCount,
    refunded: refundedCount,
    pending: remainingPendingCount,
  };
}

let bgEsimWatcherRunning = false;
function startBackgroundEsimWatcher() {
  setInterval(async () => {
    if (bgEsimWatcherRunning) return;
    bgEsimWatcherRunning = true;
    try {
      const pendingRows = await supabaseSelect<any>(
        'esim_orders',
        '?status=eq.PENDING_PROVISIONING&order=purchased_at.desc&limit=30'
      );
      if (!pendingRows.length) return;
      const esimOwners = await getKvValue<Record<string, string>>('esim_order_owners', {});
      await syncPendingEsimOrdersWithGrizzly(pendingRows, esimOwners);
    } catch {
      // ignore transient errors
    } finally {
      bgEsimWatcherRunning = false;
    }
  }, 3000);
}

let bgDigitalWatcherRunning = false;
function startBackgroundDigitalWatcher() {
  setInterval(async () => {
    if (bgDigitalWatcherRunning) return;
    bgDigitalWatcherRunning = true;
    try {
      await syncPendingDigitalOrdersServer();
    } catch {
      // ignore transient errors
    } finally {
      bgDigitalWatcherRunning = false;
    }
  }, 7000);
}

function persistVouchers() {
  writeJsonFileSafe(VOUCHERS_PATH, serverVouchers);
}

function appendStaffAuditLog(
  actor: AuthRecord | undefined,
  actionType: string,
  targetLabel: string,
  amountUsd?: number,
  reason?: string
) {
  if (!actor || (actor.role !== 'ADMIN' && actor.role !== 'MODERATOR')) return;
  const entry: ServerStaffAuditEntry = {
    id: `aud-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    actorId: actor.id,
    actorName: actor.nameAr,
    actorRole: actor.role,
    actionType,
    targetLabel: String(targetLabel || '').slice(0, 180),
    amountUsd: typeof amountUsd === 'number' && Number.isFinite(amountUsd) ? Number(amountUsd.toFixed(2)) : undefined,
    reason: reason ? String(reason).slice(0, 200) : undefined,
    createdAt: Date.now(),
  };
  staffAuditLogs.unshift(entry);
  if (staffAuditLogs.length > 500) staffAuditLogs.length = 500;
  writeJsonFileSafe(AUDIT_TRAIL_PATH, staffAuditLogs);
}

function generateSecureVoucherCode(prefix = 'ALIS'): string {
  const cleanPrefix = prefix.replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 6) || 'ALIS';
  const part1 = crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 4);
  const part2 = crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 4);
  return `${cleanPrefix}-${part1}-${part2}`;
}

function checkVoucherRateLimit(key: string): boolean {
  const now = Date.now();
  const entry = voucherRateMap.get(key);
  if (!entry || now > entry.resetAt) {
    voucherRateMap.set(key, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 6) return false;
  entry.count += 1;
  return true;
}

app.get('/api/admin/vouchers', requireAdmin, (_req, res) => {
  res.json({ vouchers: serverVouchers });
});

app.post('/api/admin/vouchers', requireAdmin, (req, res) => {
  const adminUser: AuthRecord = (req as any).authUser;
  const amountUsd = Number(req.body?.amountUsd);
  const quantity = Math.min(50, Math.max(1, Math.floor(Number(req.body?.quantity || 1))));
  const maxUses = Math.min(1000, Math.max(1, Math.floor(Number(req.body?.maxUses || 1))));
  const customCode = String(req.body?.customCode || '').trim().toUpperCase();
  const prefix = String(req.body?.prefix || 'ALIS').trim().toUpperCase();
  const note = String(req.body?.note || '').trim().slice(0, 120);
  const expiryDays = Number(req.body?.expiryDays || 0);

  if (!Number.isFinite(amountUsd) || amountUsd <= 0 || amountUsd > 10000) {
    return res.status(400).json({ error: 'قيمة القسيمة يجب أن تكون بين 0.10$ و 10,000$.' });
  }

  const expiresAt =
    Number.isFinite(expiryDays) && expiryDays > 0
      ? Date.now() + Math.round(expiryDays) * 86400_000
      : null;

  const created: ServerVoucherItem[] = [];
  if (customCode) {
    if (!/^[A-Z0-9-]{4,24}$/.test(customCode)) {
      return res.status(400).json({ error: 'صيغة كود القسيمة غير صالحة (حروف إنجليزية وأرقام وشرطة فقط).' });
    }
    if (serverVouchers.some((v) => v.code === customCode)) {
      return res.status(409).json({ error: 'كود القسيمة هذا موجود مسبقاً.' });
    }
    const item: ServerVoucherItem = {
      id: `vch-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
      code: customCode,
      amountUsd: Number(amountUsd.toFixed(2)),
      maxUses,
      usedCount: 0,
      isActive: true,
      note: note || undefined,
      expiresAt,
      createdBy: adminUser.nameAr,
      createdAt: Date.now(),
      redemptions: [],
    };
    serverVouchers.unshift(item);
    created.push(item);
  } else {
    for (let i = 0; i < quantity; i++) {
      let code = generateSecureVoucherCode(prefix);
      while (serverVouchers.some((v) => v.code === code)) {
        code = generateSecureVoucherCode(prefix);
      }
      const item: ServerVoucherItem = {
        id: `vch-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}-${i}`,
        code,
        amountUsd: Number(amountUsd.toFixed(2)),
        maxUses,
        usedCount: 0,
        isActive: true,
        note: note || undefined,
        expiresAt,
        createdBy: adminUser.nameAr,
        createdAt: Date.now(),
        redemptions: [],
      };
      serverVouchers.unshift(item);
      created.push(item);
    }
  }

  persistVouchers();
  appendStaffAuditLog(
    adminUser,
    'VOUCHER_CREATE',
    created.length === 1
      ? `قسيمة ${created[0].code} ($${created[0].amountUsd})`
      : `توليد ${created.length} قسيمة بقيمة $${amountUsd.toFixed(2)} لكل قسيمة`,
    Number((amountUsd * created.length).toFixed(2))
  );

  res.json({ created, vouchers: serverVouchers });
});

app.patch('/api/admin/vouchers/:id', requireAdmin, (req, res) => {
  const adminUser: AuthRecord = (req as any).authUser;
  const v = serverVouchers.find((item) => item.id === String(req.params.id));
  if (!v) return res.status(404).json({ error: 'القسيمة غير موجودة.' });
  if (typeof req.body?.isActive === 'boolean') {
    v.isActive = req.body.isActive;
  }
  persistVouchers();
  appendStaffAuditLog(
    adminUser,
    'VOUCHER_TOGGLE',
    `${v.code} → ${v.isActive ? 'مفعّلة' : 'موقوفة'}`,
    v.amountUsd
  );
  res.json({ voucher: v });
});

app.delete('/api/admin/vouchers/:id', requireAdmin, (req, res) => {
  const adminUser: AuthRecord = (req as any).authUser;
  const idx = serverVouchers.findIndex((item) => item.id === String(req.params.id));
  if (idx === -1) return res.status(404).json({ error: 'القسيمة غير موجودة.' });
  const [removed] = serverVouchers.splice(idx, 1);
  persistVouchers();
  appendStaffAuditLog(adminUser, 'VOUCHER_DELETE', removed.code, removed.amountUsd);
  res.json({ ok: true });
});

app.post('/api/vouchers/redeem', requireAuth, (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  const restriction = checkUserRestriction(user);
  if (restriction.blocked) {
    return res.status(403).json({ error: restriction.error, code: 'ACCOUNT_RESTRICTED' });
  }
  const rateKey = `${req.ip || 'ip'}::${user.id}`;
  if (!checkVoucherRateLimit(rateKey)) {
    recordFraudStrike({
      user,
      ipAddress: req.ip || 'unknown',
      eventType: 'VOUCHER_BRUTEFORCE',
      points: 35,
      details: 'تجاوز الحد المسموح من محاولات تخمين أكواد قسائم الشحن',
    });
    return res.status(429).json({
      error: 'تجاوزت عدد محاولات تفعيل القسائم (6 محاولات بالدقيقة). يرجى الانتظار قليلاً.',
    });
  }

  const rawCode = String(req.body?.code || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!rawCode || rawCode.length < 4) {
    return res.status(400).json({ error: 'يرجى إدخال كود قسيمة الشحن بشكل صحيح.' });
  }

  const voucher = serverVouchers.find((v) => v.code === rawCode);
  if (!voucher) {
    const wrongKey = user.id;
    const now = Date.now();
    const entry = voucherWrongAttemptsMap.get(wrongKey);
    if (!entry || now > entry.resetAt) {
      voucherWrongAttemptsMap.set(wrongKey, { count: 1, resetAt: now + 15 * 60_000 });
    } else {
      entry.count += 1;
      if (entry.count >= 5) {
        entry.count = 0;
        recordFraudStrike({
          user,
          ipAddress: req.ip || 'unknown',
          eventType: 'VOUCHER_BRUTEFORCE',
          points: 30,
          details: '5 محاولات متتالية خاطئة لتخمين كود قسيمة شحن',
        });
      }
    }
    return res.status(404).json({ error: 'كود قسيمة الشحن غير صحيح أو غير موجود.' });
  }
  if (!voucher.isActive) {
    return res.status(400).json({ error: 'هذه القسيمة موقوفة حالياً من الإدارة.' });
  }
  if (voucher.expiresAt && Date.now() > voucher.expiresAt) {
    return res.status(400).json({ error: 'انتهت صلاحية هذه القسيمة.' });
  }
  if (voucher.usedCount >= voucher.maxUses) {
    return res.status(400).json({ error: 'تم استخدام هذه القسيمة بالكامل مسبقاً.' });
  }
  if (voucher.redemptions.some((r) => r.userId === user.id)) {
    return res.status(400).json({ error: 'لقد قمت باستخدام هذه القسيمة مسبقاً في حسابك.' });
  }

  voucher.usedCount += 1;
  voucher.redemptions.unshift({
    userId: user.id,
    userNameAr: user.nameAr,
    redeemedAt: Date.now(),
  });
  persistVouchers();

  const creditedUsd = Number(voucher.amountUsd.toFixed(2));
  const creditedSyp = Math.round(creditedUsd * serverConfig.usdToSypRate);
  user.balanceUsd = Number((user.balanceUsd + creditedUsd).toFixed(2));
  userWalletUsd = Number((userWalletUsd + creditedUsd).toFixed(2));

  const tx = {
    id: `VCH-${Date.now().toString().slice(-5)}`,
    gateway: 'voucher',
    gatewayLabelAr: 'قسيمة شحن',
    referenceId: voucher.code,
    amountOriginal: creditedUsd,
    currencyOriginal: 'USD' as const,
    creditedUsd,
    creditedSyp,
    status: 'VERIFIED' as const,
    createdAt: Date.now(),
    note: voucher.note || `شحن فوري عبر قسيمة الشحن ${voucher.code}`,
  };
  paymentHistory.unshift(tx);

  res.json({
    ok: true,
    creditedUsd,
    walletUsd: user.balanceUsd,
    transaction: tx,
    message: `تم تفعيل القسيمة وإضافة $${creditedUsd.toFixed(2)} إلى محفظتك فوراً!`,
  });
});

// Staff Audit Trail Endpoints
app.post('/api/admin/audit-logs', requireStaff, (req, res) => {
  const actor: AuthRecord = (req as any).authUser;
  const actionType = String(req.body?.actionType || '').trim();
  const targetLabel = String(req.body?.targetLabel || '').trim();
  const amountUsd = req.body?.amountUsd !== undefined ? Number(req.body.amountUsd) : undefined;
  const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
  if (!actionType || !targetLabel) {
    return res.status(400).json({ error: 'بيانات سجل التدقيق غير مكتملة.' });
  }
  appendStaffAuditLog(actor, actionType, targetLabel, amountUsd, reason);
  res.json({ ok: true });
});

app.get('/api/admin/audit-logs', requireAdmin, (_req, res) => {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const todayMs = startOfToday.getTime();

  const summaryMap = new Map<
    string,
    {
      actorId: string;
      actorName: string;
      actorRole: 'ADMIN' | 'MODERATOR';
      approvedCount: number;
      approvedUsd: number;
      rejectedCount: number;
      walletAdjustCount: number;
      ordersActionCount: number;
      totalActions: number;
    }
  >();

  for (const log of staffAuditLogs) {
    if (log.createdAt < todayMs) continue;
    let row = summaryMap.get(log.actorId);
    if (!row) {
      row = {
        actorId: log.actorId,
        actorName: log.actorName,
        actorRole: log.actorRole,
        approvedCount: 0,
        approvedUsd: 0,
        rejectedCount: 0,
        walletAdjustCount: 0,
        ordersActionCount: 0,
        totalActions: 0,
      };
      summaryMap.set(log.actorId, row);
    }
    row.totalActions += 1;
    if (log.actionType === 'TOPUP_APPROVE') {
      row.approvedCount += 1;
      row.approvedUsd = Number((row.approvedUsd + (log.amountUsd || 0)).toFixed(2));
    } else if (log.actionType === 'TOPUP_REJECT') {
      row.rejectedCount += 1;
    } else if (log.actionType === 'WALLET_ADJUST') {
      row.walletAdjustCount += 1;
    } else if (log.actionType === 'ORDER_CANCEL' || log.actionType === 'ORDER_COMPLETE') {
      row.ordersActionCount += 1;
    }
  }

  res.json({
    logs: staffAuditLogs.slice(0, 200),
    dailySummary: Array.from(summaryMap.values()).sort((a, b) => b.totalActions - a.totalActions),
  });
});

// Web Push Notification Subscription Endpoints (Real W3C VAPID Background Push)
app.get('/api/push/vapid-public-key', async (_req, res) => {
  const keys = await ensureVapidKeys();
  if (!keys?.publicKey) {
    return res.status(503).json({ error: 'تعذر تجهيز مفتاح الإشعارات الدفعية حالياً.' });
  }
  res.json({ publicKey: keys.publicKey });
});

app.get('/api/push/status', requireAuth, async (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  const allSubs = await loadAllWebPushSubscriptions();
  const userSubs = Array.isArray(allSubs[user.id]) ? allSubs[user.id] : [];
  const sub = pushSubscriptionsMap.get(user.id);
  res.json({
    enabled: userSubs.length > 0 || Boolean(sub?.enabled),
    devicesCount: userSubs.length,
    updatedAt: userSubs[0]?.updatedAt || sub?.updatedAt || null,
  });
});

app.post('/api/push/subscribe', requireAuth, async (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  const rawSub = req.body?.subscription;
  const userAgent = String(req.body?.userAgent || '').slice(0, 180);

  if (rawSub && typeof rawSub === 'object') {
    const endpoint = String(rawSub.endpoint || '').trim();
    const p256dh = String(rawSub.keys?.p256dh || '').trim();
    const auth = String(rawSub.keys?.auth || '').trim();
    if (!endpoint || !isValidWebPushEndpoint(endpoint) || !p256dh || !auth) {
      return res.status(400).json({ error: 'بيانات اشتراك الإشعارات غير صالحة.' });
    }
    const allSubs = await loadAllWebPushSubscriptions();
    const existing = Array.isArray(allSubs[user.id]) ? allSubs[user.id] : [];
    const nextList: StoredWebPushSubscription[] = [
      {
        endpoint,
        expirationTime: rawSub.expirationTime ?? null,
        keys: { p256dh, auth },
        userAgent,
        updatedAt: Date.now(),
      },
      ...existing.filter((item) => item.endpoint !== endpoint),
    ].slice(0, 6);
    allSubs[user.id] = nextList;
    await setKvValue('web_push_subscriptions', allSubs);
  }

  pushSubscriptionsMap.set(user.id, {
    userId: user.id,
    enabled: true,
    swReady: Boolean(req.body?.swReady),
    userAgent,
    updatedAt: Date.now(),
  });
  res.json({ ok: true, enabled: true });
});

app.post('/api/push/unsubscribe', requireAuth, async (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  const endpointToRemove = String(req.body?.endpoint || '').trim();
  const allSubs = await loadAllWebPushSubscriptions();
  const existing = Array.isArray(allSubs[user.id]) ? allSubs[user.id] : [];

  if (endpointToRemove) {
    const remaining = existing.filter((item) => item.endpoint !== endpointToRemove);
    if (remaining.length > 0) {
      allSubs[user.id] = remaining;
    } else {
      delete allSubs[user.id];
      pushSubscriptionsMap.delete(user.id);
    }
  } else {
    delete allSubs[user.id];
    pushSubscriptionsMap.delete(user.id);
  }
  await setKvValue('web_push_subscriptions', allSubs);
  res.json({ ok: true, enabled: false });
});

// ============================================================================
// 7E. RESELLER PROGRAM & SECURITY / ANTI-FRAUD CONTROL CENTER ENDPOINTS
// ============================================================================

app.get('/api/reseller/my-status', requireAuth, (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  const latestApp = resellerApplications.find((a) => a.userId === user.id) || null;
  res.json({
    role: user.role,
    resellerTier: user.resellerTier || null,
    resellerDiscountPercent: user.resellerDiscountPercent || 0,
    fraudScore: user.fraudScore || 0,
    balanceUsd: user.balanceUsd,
    totalSpentUsd: user.totalSpentUsd,
    config: resellerConfig,
    latestApplication: latestApp,
  });
});

app.post('/api/reseller/apply', requireAuth, (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  if (user.role === 'RESELLER') {
    return res.status(400).json({ error: 'حسابك مفعّل كبائع معتمد بالفعل!' });
  }
  if (user.role === 'ADMIN' || user.role === 'MODERATOR') {
    return res.status(400).json({ error: 'حسابات الإدارة والإشراف لا تحتاج للتقديم كبائع.' });
  }
  if (resellerConfig.requireCleanSecurityRecord && (user.fraudScore || 0) >= 35) {
    return res.status(403).json({
      error: 'لا يمكن التقديم لبرنامج البائعين حالياً لوجود مخالفات أمنية مسجلة على الحساب.',
    });
  }
  const existingPending = resellerApplications.find(
    (a) => a.userId === user.id && a.status === 'PENDING'
  );
  if (existingPending) {
    return res.status(409).json({ error: 'لديك طلب انضمام قيد المراجعة بالفعل من قبل المدير العام.' });
  }

  const contactHandle = String(req.body?.contactHandle || '').trim().slice(0, 100);
  const expectedMonthlyVolumeUsd = Math.max(0, Number(req.body?.expectedMonthlyVolumeUsd || 100));
  const businessNote = String(req.body?.businessNote || '').trim().slice(0, 400);

  if (contactHandle.length < 4) {
    return res.status(400).json({ error: 'يرجى إدخال رقم واتساب أو معرف تيليجرام للتواصل وتأكيد الهوية.' });
  }

  const appRecord: ServerResellerApplication = {
    id: `rsl-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    userId: user.id,
    userNameAr: user.nameAr,
    userEmail: user.email,
    contactHandle,
    expectedMonthlyVolumeUsd,
    businessNote: businessNote || 'طلب انضمام لبرنامج البائعين والموزعين',
    currentBalanceUsd: user.balanceUsd,
    totalSpentUsd: user.totalSpentUsd,
    fraudScore: user.fraudScore || 0,
    status: 'PENDING',
    createdAt: Date.now(),
  };

  resellerApplications.unshift(appRecord);
  persistResellerApplications();
  res.json({
    ok: true,
    application: appRecord,
    message: 'تم إرسال طلب الانضمام لبرنامج البائعين بنجاح! سيقوم المدير العام بمراجعته وتفعيل خصمك الخاص.',
  });
});

app.get('/api/admin/resellers', requireAdmin, (_req, res) => {
  const activeResellers = Array.from(authUsers.values())
    .filter((u) => u.role === 'RESELLER')
    .map((u) => sanitizeUser(u));
  res.json({
    config: resellerConfig,
    applications: resellerApplications,
    activeResellers,
  });
});

app.post('/api/admin/resellers/config', requireAdmin, (req, res) => {
  const adminUser: AuthRecord = (req as any).authUser;
  const silver = Number(req.body?.silverDiscountPercent);
  const gold = Number(req.body?.goldDiscountPercent);
  const minDep = Number(req.body?.minDepositUsd);
  const minMonthly = Number(req.body?.minMonthlySpendUsd);

  if (Number.isFinite(silver) && silver >= 1 && silver <= 40) resellerConfig.silverDiscountPercent = silver;
  if (Number.isFinite(gold) && gold >= 1 && gold <= 40) resellerConfig.goldDiscountPercent = gold;
  if (Number.isFinite(minDep) && minDep >= 0) resellerConfig.minDepositUsd = minDep;
  if (Number.isFinite(minMonthly) && minMonthly >= 0) resellerConfig.minMonthlySpendUsd = minMonthly;
  if (typeof req.body?.requireCleanSecurityRecord === 'boolean') {
    resellerConfig.requireCleanSecurityRecord = req.body.requireCleanSecurityRecord;
  }
  persistResellerConfig();
  appendStaffAuditLog(
    adminUser,
    'SETTINGS_UPDATE',
    `تحديث شروط برنامج البائعين (فضي ${resellerConfig.silverDiscountPercent}%، ذهبي ${resellerConfig.goldDiscountPercent}%، حد إيداع $${resellerConfig.minDepositUsd})`
  );
  res.json({ ok: true, config: resellerConfig });
});

app.post('/api/admin/resellers/:id/review', requireAdmin, (req, res) => {
  const adminUser: AuthRecord = (req as any).authUser;
  const appItem = resellerApplications.find((a) => a.id === String(req.params.id));
  if (!appItem) return res.status(404).json({ error: 'طلب البائع غير موجود.' });
  if (appItem.status !== 'PENDING') {
    return res.status(400).json({ error: 'تمت معالجة هذا الطلب مسبقاً.' });
  }

  const action = String(req.body?.action || '').toUpperCase();
  if (action === 'APPROVE') {
    const tier: 'SILVER' | 'GOLD' = req.body?.tier === 'GOLD' ? 'GOLD' : 'SILVER';
    const customDiscount = Number(req.body?.discountPercent);
    const discountPct =
      Number.isFinite(customDiscount) && customDiscount >= 1 && customDiscount <= 40
        ? customDiscount
        : tier === 'GOLD'
        ? resellerConfig.goldDiscountPercent
        : resellerConfig.silverDiscountPercent;

    appItem.status = 'APPROVED';
    appItem.assignedTier = tier;
    appItem.assignedDiscountPercent = discountPct;
    appItem.reviewedAt = Date.now();
    appItem.reviewedBy = adminUser.nameAr;

    const targetUser = Array.from(authUsers.values()).find((u) => u.id === appItem.userId);
    if (targetUser && targetUser.role !== 'ADMIN' && !targetUser.isProtectedAdmin) {
      targetUser.role = 'RESELLER';
      targetUser.resellerTier = tier;
      targetUser.resellerDiscountPercent = discountPct;
      targetUser.resellerApprovedAt = Date.now();
    }
    persistResellerApplications();
    appendStaffAuditLog(
      adminUser,
      'STAFF_UPDATE',
      `ترقية ${appItem.userNameAr} إلى بائع معتمد (${tier} — خصم ${discountPct}%)`
    );
    return res.json({ ok: true, application: appItem });
  }

  if (action === 'REJECT') {
    appItem.status = 'REJECTED';
    appItem.rejectionReason = String(req.body?.reason || 'لم يستوفِ شروط برنامج البائعين حالياً').slice(
      0,
      200
    );
    appItem.reviewedAt = Date.now();
    appItem.reviewedBy = adminUser.nameAr;
    persistResellerApplications();
    appendStaffAuditLog(
      adminUser,
      'STAFF_UPDATE',
      `رفض طلب بائع ${appItem.userNameAr}`,
      undefined,
      appItem.rejectionReason
    );
    return res.json({ ok: true, application: appItem });
  }

  res.status(400).json({ error: 'إجراء غير صالح.' });
});

// Security & Anti-Fraud Control Center Endpoints (Super Admin Only)
app.get('/api/admin/security/overview', requireAdmin, (_req, res) => {
  const riskProfiles = Array.from(authUsers.values())
    .filter(
      (u) =>
        (u.fraudScore || 0) > 0 ||
        u.isSuspended ||
        (u.restrictedUntil && u.restrictedUntil > Date.now())
    )
    .map((u) => ({
      userId: u.id,
      userNameAr: u.nameAr,
      userEmail: u.email,
      riskScore: u.fraudScore || 0,
      strikesCount: u.strikesCount || 0,
      restrictedUntil: u.restrictedUntil || null,
      isSuspended: Boolean(u.isSuspended),
      restrictionReason: u.restrictionReason || null,
      lastEventAt: u.lastActiveAt,
    }))
    .sort((a, b) => b.riskScore - a.riskScore);

  res.json({
    policy: securityPolicy,
    riskProfiles,
    events: fraudEvents.slice(0, 200),
  });
});

app.post('/api/admin/security/config', requireAdmin, (req, res) => {
  const adminUser: AuthRecord = (req as any).authUser;
  if (typeof req.body?.strictAutoPayments === 'boolean') {
    securityPolicy.strictAutoPayments = req.body.strictAutoPayments;
  }
  if (typeof req.body?.autoPaymentsPanicStop === 'boolean') {
    securityPolicy.autoPaymentsPanicStop = req.body.autoPaymentsPanicStop;
  }
  if (typeof req.body?.enforceEmailWhitelist === 'boolean') {
    securityPolicy.enforceEmailWhitelist = req.body.enforceEmailWhitelist;
  }
  if (Array.isArray(req.body?.allowedEmailDomains)) {
    const cleaned = req.body.allowedEmailDomains
      .map((d: unknown) => String(d || '').trim().toLowerCase().replace(/^@/, ''))
      .filter((d: string) => d.includes('.') && d.length >= 4 && d.length <= 60);
    if (cleaned.length > 0) {
      securityPolicy.allowedEmailDomains = Array.from(new Set(cleaned));
    }
  }
  const restrictThr = Number(req.body?.autoRestrictScoreThreshold);
  const suspendThr = Number(req.body?.autoSuspendScoreThreshold);
  if (Number.isFinite(restrictThr) && restrictThr >= 20 && restrictThr <= 200) {
    securityPolicy.autoRestrictScoreThreshold = restrictThr;
  }
  if (Number.isFinite(suspendThr) && suspendThr >= 40 && suspendThr <= 300) {
    securityPolicy.autoSuspendScoreThreshold = suspendThr;
  }
  persistSecurityPolicy();
  appendStaffAuditLog(
    adminUser,
    'SETTINGS_UPDATE',
    `تحديث سياسة الأمان (الدفع الصارم: ${securityPolicy.strictAutoPayments ? 'نعم' : 'لا'}، إيقاف طارئ: ${securityPolicy.autoPaymentsPanicStop ? 'مفعّل' : 'لا'}، فلترة البريد: ${securityPolicy.enforceEmailWhitelist ? 'مفعّلة' : 'لا'})`
  );
  res.json({ ok: true, policy: securityPolicy });
});

app.post('/api/admin/security/users/:userId/action', requireAdmin, (req, res) => {
  const adminUser: AuthRecord = (req as any).authUser;
  const target = Array.from(authUsers.values()).find((u) => u.id === String(req.params.userId));
  if (!target) return res.status(404).json({ error: 'المستخدم غير موجود.' });
  if (target.role === 'ADMIN' || target.isProtectedAdmin || target.email === OWNER_ADMIN_EMAIL) {
    return res.status(403).json({ error: 'حساب المدير العام محمي أمنياً ولا يمكن تقييده.' });
  }

  const action = String(req.body?.action || '').toUpperCase();
  if (action === 'UNBAN_RESET') {
    target.fraudScore = 0;
    target.strikesCount = 0;
    target.isSuspended = false;
    target.restrictedUntil = null;
    target.restrictionReason = null;
    appendStaffAuditLog(adminUser, 'STAFF_UPDATE', `فك التقييد وتصفير نقاط المخاطر لـ ${target.nameAr}`);
  } else if (action === 'RESTRICT_24H') {
    target.restrictedUntil = Date.now() + 24 * 3600_000;
    target.restrictionReason = String(req.body?.reason || 'تقييد إداري لمدة 24 ساعة').slice(0, 180);
    appendStaffAuditLog(adminUser, 'STAFF_UPDATE', `تقييد 24 ساعة للحساب ${target.nameAr}`);
  } else if (action === 'PERMA_BAN') {
    target.isSuspended = true;
    target.restrictionReason = String(req.body?.reason || 'حظر دائم بسبب محاولات احتيال').slice(0, 180);
    appendStaffAuditLog(adminUser, 'STAFF_UPDATE', `حظر دائم للحساب ${target.nameAr}`);
  } else {
    return res.status(400).json({ error: 'إجراء أمني غير صالح.' });
  }

  res.json({ ok: true, user: sanitizeUser(target) });
});

// ============================================================================
// 8. SYRIA TODAY (SP-TODAY) LIVE CURRENCY RATES API
// ============================================================================

let lastSyriaTodaySync: {
  source: string;
  lastUpdatedAt: number | null;
  error: string | null;
} = {
  source: 'DEFAULT_CONFIG',
  lastUpdatedAt: null,
  error: null,
};

function normalizeSpTodaySypRate(rawVal: number): number | null {
  if (!Number.isFinite(rawVal) || rawVal <= 0) return null;
  // Support both old SYP (~10,000 - 30,000) and redenominated new SYP (~100 - 300 -> x100)
  if (rawVal >= 500 && rawVal <= 500000) return Math.round(rawVal);
  if (rawVal >= 20 && rawVal < 500) return Math.round(rawVal * 100);
  return null;
}

function extractSpTodayHtmlCurrencyRates(html: string): { buyOld: number | null; sellOld: number | null } {
  const cleanNum = (s?: string) => {
    if (!s) return null;
    const n = Number(String(s).replace(/,/g, '').trim());
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  // Pattern 1: Arabic Schema.org FAQ / live card: "(15,350 قديمة) للشراء و 154.50 ليرة جديدة (15,450 قديمة) للبيع"
  const oldArMatches = Array.from(html.matchAll(/\(\s*([\d,]+(?:\.\d+)?)\s*قديمة\s*\)/g)).map((m) => cleanNum(m[1]));
  if (oldArMatches.length >= 2 && oldArMatches[0] && oldArMatches[1]) {
    return { buyOld: oldArMatches[0], sellOld: oldArMatches[1] };
  }
  // Pattern 2: English Schema.org FAQ: "(15,350 old) for buying and ... (15,450 old) for selling"
  const oldEnMatches = Array.from(html.matchAll(/\(\s*([\d,]+(?:\.\d+)?)\s*old\s*\)/gi)).map((m) => cleanNum(m[1]));
  if (oldEnMatches.length >= 2 && oldEnMatches[0] && oldEnMatches[1]) {
    return { buyOld: oldEnMatches[0], sellOld: oldEnMatches[1] };
  }
  // Pattern 3: Redenominated new SYP only: "153.50 ليرة جديدة ... 154.50 ليرة جديدة"
  const newArMatches = Array.from(html.matchAll(/([\d,]+(?:\.\d+)?)\s*ليرة\s*جديدة/g)).map((m) => cleanNum(m[1]));
  if (newArMatches.length >= 2 && newArMatches[0] && newArMatches[1]) {
    return { buyOld: Math.round(newArMatches[0] * 100), sellOld: Math.round(newArMatches[1] * 100) };
  }
  return { buyOld: null, sellOld: null };
}

async function fetchSyriaTodayLiveRates() {
  const apiKey = serverConfig.syriaTodayApiKey.trim();
  let fetchedSyp: number | null = null;
  let fetchedTry: number | null = null;
  let fetchedRubToUsd: number | null = null;
  let sourceLabel = 'CACHED_RATE';
  let errorMsg: string | null = null;

  // 1) Official SP-Today v2 API (/api/v1/currencies) when a valid key is configured
  if (apiKey) {
    const candidateEndpoints = [
      `https://api-v2.sp-today.com/api/v1/currencies?key=${encodeURIComponent(apiKey)}`,
      `https://api-v2.sp-today.com/v1/currencies?api_key=${encodeURIComponent(apiKey)}`,
    ];

    for (const url of candidateEndpoints) {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 6000);
      try {
        const resp = await fetch(url, {
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${apiKey}`,
            'X-API-Key': apiKey,
          },
          signal: controller.signal,
        });
        clearTimeout(t);
        if (!resp.ok) continue;
        const json: any = await resp.json();

        const list = Array.isArray(json?.data?.currencies)
          ? json.data.currencies
          : Array.isArray(json?.currencies)
          ? json.currencies
          : Array.isArray(json?.data)
          ? json.data
          : Array.isArray(json)
          ? json
          : [];

        if (list.length > 0) {
          const usdItem = list.find(
            (i: any) => String(i?.code || i?.symbol || i?.name || '').toUpperCase() === 'USD'
          );
          const tryItem = list.find(
            (i: any) => String(i?.code || i?.symbol || i?.name || '').toUpperCase() === 'TRY'
          );
          const usdDamascus = usdItem?.cities?.damascus || usdItem?.cities?.aleppo || usdItem;
          const tryDamascus = tryItem?.cities?.damascus || tryItem?.cities?.aleppo || tryItem;

          const askUsdRaw = Number(
            usdDamascus?.sell || usdDamascus?.ask || usdDamascus?.buy || usdDamascus?.rate || usdDamascus?.price
          );
          const normSyp = normalizeSpTodaySypRate(askUsdRaw);
          if (normSyp) {
            fetchedSyp = normSyp;
            sourceLabel = 'SYRIA_TODAY_LIVE_API';
          }
          const askTryRaw = Number(
            tryDamascus?.sell || tryDamascus?.ask || tryDamascus?.buy || tryDamascus?.rate
          );
          const tryOld = askTryRaw > 0 && askTryRaw < 20 ? askTryRaw * 100 : askTryRaw;
          if (fetchedSyp && Number.isFinite(tryOld) && tryOld > 10) {
            fetchedTry = Number((fetchedSyp / tryOld).toFixed(2));
          }
          if (fetchedSyp) break;
        }
      } catch {
        clearTimeout(t);
      }
    }
  }

  // 2) Live SP-Today Damascus market feed (sp-today.com/currency/us_dollar + turkish_lira)
  if (!fetchedSyp) {
    try {
      const spHeaders = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'ar,en;q=0.9',
      };
      const [usdRes, tryRes] = await Promise.all([
        fetch('https://sp-today.com/currency/us_dollar', {
          headers: spHeaders,
          signal: AbortSignal.timeout(7000),
        }),
        fetch('https://sp-today.com/currency/turkish_lira', {
          headers: spHeaders,
          signal: AbortSignal.timeout(7000),
        }).catch(() => null),
      ]);
      if (usdRes.ok) {
        const usdHtml = await usdRes.text();
        const usdParsed = extractSpTodayHtmlCurrencyRates(usdHtml);
        const liveSell = normalizeSpTodaySypRate(usdParsed.sellOld || usdParsed.buyOld || 0);
        if (liveSell) {
          fetchedSyp = liveSell;
          sourceLabel = 'SYRIA_TODAY_LIVE_MARKET';
        }
      }
      if (fetchedSyp && tryRes && tryRes.ok) {
        const tryHtml = await tryRes.text();
        const tryParsed = extractSpTodayHtmlCurrencyRates(tryHtml);
        const trySyp = tryParsed.sellOld || tryParsed.buyOld || 0;
        if (trySyp > 10) {
          fetchedTry = Number((fetchedSyp / trySyp).toFixed(2));
        }
      }
    } catch {}
  }

  // 3) Live global USD -> TRY & RUB reference via Open Exchange Rate API (only fallback for SYP if SP-Today unreachable)
  try {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 5000);
    const fxResp = await fetch('https://open.er-api.com/v6/latest/USD', {
      signal: controller.signal,
    });
    clearTimeout(t);
    if (fxResp.ok) {
      const fxJson: any = await fxResp.json();
      const tryRate = Number(fxJson?.rates?.TRY);
      if (!fetchedTry && Number.isFinite(tryRate) && tryRate > 5) {
        fetchedTry = Number(tryRate.toFixed(2));
      }
      const rubPerUsd = Number(fxJson?.rates?.RUB);
      if (Number.isFinite(rubPerUsd) && rubPerUsd > 10) {
        fetchedRubToUsd = Number((1 / rubPerUsd).toFixed(6));
      }
      const sypRate = Number(fxJson?.rates?.SYP);
      if (!fetchedSyp && Number.isFinite(sypRate) && sypRate > 1000) {
        fetchedSyp = Math.round(sypRate);
        sourceLabel = 'OPEN_FX_FALLBACK';
      }
    }
  } catch {
    if (!fetchedSyp) {
      errorMsg = 'تعذر الوصول لمزود الأسعار اللحظي، تم الإبقاء على آخر سعر محفوظ.';
    }
  }

  if (fetchedSyp) {
    serverConfig.usdToSypRate = fetchedSyp;
    pricesCache.clear();
    esimLiveCache.clear();
  }
  if (fetchedTry) {
    serverConfig.usdToTryRate = fetchedTry;
  }
  if (fetchedRubToUsd) {
    serverConfig.rubToUsdRate = fetchedRubToUsd;
  }

  // Persist freshly synced rates to Supabase app_settings so all endpoints & reloads match immediately
  if (fetchedSyp || fetchedTry) {
    supabasePatch('app_settings', 'id=eq.global_config', {
      usd_to_syp_rate: serverConfig.usdToSypRate,
      usd_to_try_rate: serverConfig.usdToTryRate,
      rub_to_usd_rate: serverConfig.rubToUsdRate,
      updated_at: new Date().toISOString(),
    }).catch(() => {});
  }

  lastSyriaTodaySync = {
    source: sourceLabel,
    lastUpdatedAt: Date.now(),
    error: errorMsg,
  };

  return {
    hasKey: Boolean(apiKey),
    maskedKey: maskKey(apiKey),
    source: lastSyriaTodaySync.source,
    usdToSypRate: serverConfig.usdToSypRate,
    usdToTryRate: serverConfig.usdToTryRate,
    lastUpdatedAt: lastSyriaTodaySync.lastUpdatedAt,
    error: lastSyriaTodaySync.error,
  };
}

app.get('/api/rates/syria-today', async (_req, res) => {
  const result = await fetchSyriaTodayLiveRates();
  res.json(result);
});

// ============================================================================
// 9. OFFICIAL GRIZZLYSMS EDUCATIONAL GUIDES & LEGAL DISCLAIMER
// ============================================================================

const OFFICIAL_GRIZZLY_GUIDES = [
  {
    id: 'guide-sms-activation',
    category: 'sms',
    titleAr: 'دليل تفعيل الأرقام الافتراضية (SMS OTP)',
    summaryAr:
      'الخطوات المعتمدة لاستلام كود التفعيل بنجاح وتفادي قيود التطبيقات دون الكشف عن أي منصات وسيطة.',
    stepsAr: [
      'اختر الدولة المناسبة والتطبيق المطلوب بدقة، ثم اختر الفئة السعرية المناسبة.',
      'انسخ الرقم المخصص فور ظهوره في نافذة التفعيل وأدخله في التطبيق المستهدف مع رمز الدولة الصحيح.',
      'يصل الكود عادة خلال ثوانٍ، وتبقى نافذة استقبال الرسائل فعّالة لمدة 20 دقيقة.',
      'يتفعّل زر «إلغاء واسترداد» تلقائياً بعد مرور دقيقتين على الأقل من وقت شراء الرقم لضمان استقرار الشبكة، وفي حال الإلغاء قبل وصول أي كود يُعاد كامل المبلغ لمحفظتك فوراً.',
      'يُفضل استخدام شبكة اتصال مطابقة لدولة الرقم المشتَرى عند التسجيل في التطبيقات الحساسة لرفع نسبة وصول الرسالة.',
      'إذا كنت بحاجة لرسالة تحقق ثانية على نفس الرقم خلال نافذة الـ 20 دقيقة، استخدم زر «طلب كود إضافي» وسيتم حفظ جميع الأكواد المستلمة دون حذف الكود السابق.',
    ],
    warningAr:
      'تنبيه هام: الأرقام الافتراضية مخصصة لإنشاء وتفعيل حسابات جديدة فقط. في حال إلغاء الرقم بعد انتهاء مدة الانتظار دون وصول أي كود لا يتم خصم أي مبلغ من رصيدك.',
  },
  {
    id: 'guide-esim-setup',
    category: 'esim',
    titleAr: 'دليل تثبيت وتفعيل شرائح الإنترنت (eSIM)',
    summaryAr:
      'إرشادات تشغيل باقات البيانات الدولية (Data-Only eSIM) على أجهزة iOS وAndroid.',
    stepsAr: [
      'تأكد قبل الشراء أن هاتفك غير مقفل على شبكة معينة (Unlocked) ويدعم تقنية eSIM عبر طلب الرمز *#06# والتأكد من ظهور معرف EID.',
      'بعد الشراء، امسح رمز الـ QR الظاهر في نافذة التفعيل، أو انسخ عنوان SM-DP+ وكود التفعيل لإدخالهما يدوياً من إعدادات الشبكة الخلوية.',
      'على أجهزة iPhone: الإعدادات ← خلوي (Cellular) ← إضافة eSIM ← استخدام رمز QR أو إدخال التفاصيل يدوياً.',
      'على أجهزة Android: الإعدادات ← الاتصالات ← مدير بطاقة SIM ← إضافة eSIM ← مسح رمز QR.',
      'عند الوصول للوجهة، تأكد من تفعيل خيار «تجوال البيانات (Data Roaming)» لخط الـ eSIM وإعادة تشغيل الهاتف إذا لم يتصل بالإنترنت خلال دقيقتين.',
    ],
    warningAr:
      'شرائح eSIM مخصصة لبيانات الإنترنت فقط (Data-Only 5G/LTE) ولا تدعم المكالمات الصوتية التقليدية أو رسائل SMS الشبكية، ولكن يمكنك استخدام تطبيقات الاتصال عبر الإنترنت بحرية.',
  },
  {
    id: 'guide-legal-disclaimer',
    category: 'disclaimer',
    titleAr: 'سياسة الاستخدام وإخلاء المسؤولية القانونية',
    summaryAr:
      'سياسة الخدمة المعتمدة في منصة alisim لتفعيل الأرقام وشرائح eSIM.',
    stepsAr: [
      'الأرقام المؤقتة صالحة لفترة التفعيل المحددة (20 دقيقة) ولا يمكن إعادة استئجار نفس الرقم لاحقاً بعد انتهاء الجلسة؛ لذا تجنب ربطها بحسابات بنكية أو أصول مالية حرجة دون تفعيل التحقق بخطوتين عبر بريدك.',
      'منصة alisim منصة رقمية مؤتمتة لتوفير أرقام التحقق وباقات eSIM، وتخلي مسؤوليتها الكاملة عن أي استخدام غير قانوني أو مخالف لشروط التطبيقات.',
      'عند استلام كود الـ SMS بنجاح تُعتبر الخدمة مُنفّذة ومكتملة ولا يمكن استرداد قيمة الرقم بعدها.',
      'في حال عدم استلام أي رسالة خلال صلاحية الرقم أو عند الإلغاء بعد مرور دقيقتين على الأقل، يتم إعادة كامل تكلفة الرقم إلى محفظتك داخل المنصة تلقائياً.',
      'شرائح eSIM لا يمكن استردادها بعد إصدار ملف الـ LPA / QR Code وتفعيله على الجهاز.',
    ],
    warningAr:
      'باستخدامك للمنصة وشراء أي رقم أو شريحة eSIM فإنك تقرّ بقراءة والموافقة على شروط الاستخدام وإخلاء المسؤولية المذكورة أعلاه.',
  },
];

app.get('/api/grizzly/guides', (_req, res) => {
  res.json({
    source: 'دليل alisim الرسمي',
    grizzlyConnected: Boolean(serverConfig.grizzlyApiKey.trim()),
    guides: OFFICIAL_GRIZZLY_GUIDES,
  });
});

// ============================================================================
// 10. AUTOMATED HIGH-SECURITY PAYMENTS (Binance Pay Exact-Amount Invoice & On-Chain TRC20/BEP20)
// ============================================================================

type AutomatedInvoiceGateway = 'binance' | 'usdt_trc20' | 'usdt_bep20';

interface ServerPaymentInvoice {
  id: string;
  userId: string;
  userNameAr: string;
  gateway: AutomatedInvoiceGateway;
  gatewayLabelAr: string;
  requestedAmountUsd: number;
  exactAmountUsd: number;
  currency: 'USDT';
  recipientAddress: string;
  recipientLabelAr: string;
  networkLabel: string;
  status: 'PENDING' | 'PAID' | 'EXPIRED' | 'CANCELLED';
  referenceId?: string;
  createdAt: number;
  expiresAt: number;
  paidAt?: number;
  verificationMode?: string;
}

const INVOICE_TTL_MS = 20 * 60 * 1000; // 20 minutes
const USDT_TRC20_CONTRACT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const USDT_BEP20_CONTRACT = '0x55d398326f99059ff775485246999027b3197955';
const ERC20_TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const BSC_RPC_ENDPOINTS = [
  'https://bsc-dataseed.binance.org/',
  'https://bsc-dataseed1.defibit.io/',
];

let paymentInvoices: ServerPaymentInvoice[] = readJsonFileSafe<ServerPaymentInvoice[]>(
  PAYMENT_INVOICES_PATH,
  []
);
const verifyingInvoiceIds = new Set<string>();

function persistPaymentInvoices() {
  writeJsonFileSafe(PAYMENT_INVOICES_PATH, paymentInvoices.slice(0, 500));
}

function cleanupExpiredInvoices() {
  const now = Date.now();
  let changed = false;
  for (const inv of paymentInvoices) {
    if (inv.status === 'PENDING' && now > inv.expiresAt) {
      inv.status = 'EXPIRED';
      changed = true;
    }
  }
  if (changed) persistPaymentInvoices();
}

function allocateUniqueExactAmount(
  gateway: AutomatedInvoiceGateway,
  baseAmountUsd: number
): number {
  cleanupExpiredInvoices();
  const baseRounded = Number(baseAmountUsd.toFixed(2));
  const activeAmounts = new Set(
    paymentInvoices
      .filter((inv) => inv.gateway === gateway && inv.status === 'PENDING')
      .map((inv) => inv.exactAmountUsd.toFixed(2))
  );

  // Pick a unique random cent offset (.01 to .99) added to the base amount
  // so no two active invoices collide and the customer receives the full exact amount credited
  const startOffset = crypto.randomInt(1, 100);
  for (let i = 0; i < 99; i++) {
    const cents = ((startOffset + i - 1) % 99) + 1;
    const candidate = Number((baseRounded + cents / 100).toFixed(2));
    if (!activeAmounts.has(candidate.toFixed(2))) {
      return candidate;
    }
  }
  // Extremely rare fallback (>99 concurrent pending invoices for same gateway): add 1.xx
  return Number((baseRounded + 1 + crypto.randomInt(1, 99) / 100).toFixed(2));
}

function getInvoiceRecipientMeta(gateway: AutomatedInvoiceGateway): {
  address: string;
  labelAr: string;
  gatewayLabelAr: string;
  networkLabel: string;
} {
  if (gateway === 'binance') {
    return {
      address: serverConfig.binancePayId,
      labelAr: 'معرّف Binance Pay ID',
      gatewayLabelAr: 'باينانس باي (Binance Pay)',
      networkLabel: 'Binance Pay (صفر عمولة)',
    };
  }
  if (gateway === 'usdt_trc20') {
    return {
      address: serverConfig.binanceUsdtTrc20,
      labelAr: 'عنوان محفظة USDT (TRC20)',
      gatewayLabelAr: 'USDT (TRC20 — شبكة ترون)',
      networkLabel: 'TRON (TRC20)',
    };
  }
  return {
    address: serverConfig.binanceUsdtBep20,
    labelAr: 'عنوان محفظة USDT (BEP20)',
    gatewayLabelAr: 'USDT (BEP20 — شبكة بينانس)',
    networkLabel: 'BNB Smart Chain (BEP20)',
  };
}

function getInvoiceOwnerKey(req: express.Request, authUser: AuthRecord | null): string {
  if (authUser?.id) return authUser.id;
  return `guest:${req.ip || 'unknown'}`;
}

const paymentVerifyRateMap = new Map<string, { count: number; resetAt: number }>();

function normalizeArabicDigits(input: string): string {
  const stripped = input.replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '');
  const ar = '٠١٢٣٤٥٦٧٨٩';
  const fa = '۰۱۲۳۴۵۶۷۸۹';
  let out = '';
  for (const ch of stripped) {
    const idxAr = ar.indexOf(ch);
    if (idxAr !== -1) {
      out += String(idxAr);
      continue;
    }
    const idxFa = fa.indexOf(ch);
    if (idxFa !== -1) {
      out += String(idxFa);
      continue;
    }
    if (ch === '٫') out += '.';
    else if (ch === '٬') out += ',';
    else out += ch;
  }
  return out.replace(/(\d)،(\d)/g, '$1,$2');
}

function parseTransferAmountValue(rawNum: string): number | null {
  const cleaned = rawNum.trim().replace(/\s+/g, '');
  if (!cleaned) return null;
  let normalized = cleaned;
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
    normalized = cleaned.replace(/,/g, '');
  } else if (/^\d+,\d{1,2}$/.test(cleaned)) {
    normalized = cleaned.replace(',', '.');
  } else {
    normalized = cleaned.replace(/,/g, '');
  }
  const val = Number(normalized);
  if (!Number.isFinite(val) || val <= 0 || val > 100_000_000) return null;
  return val;
}

function detectTransferCurrency(raw: string): 'USD' | 'SYP' | 'TRY' {
  if (/SYP|ل\.?\s*س\.?|ليرة\s*سوري|ليره\s*سوري|سوري/i.test(raw)) return 'SYP';
  if (/TRY|TL|₺|ل\.?\s*ت\.?|ليرة\s*تركي|ليره\s*تركي|تركي/i.test(raw)) return 'TRY';
  return 'USD';
}

function parseTransferNotificationPayload(body: Record<string, any>):
  | {
      ok: true;
      transactionId: string;
      normalizedTxId: string;
      amount: number;
      currency: 'USD' | 'SYP' | 'TRY';
      rawText: string;
      sourceApp: string;
    }
  | { ok: false; code: string; error: string } {
  const firstStr = (keys: string[]) => {
    for (const k of keys) {
      if (typeof body[k] === 'string' && body[k].trim()) return body[k].trim();
    }
    return '';
  };
  const title = firstStr(['title', 'not_title', 'subject', 'header']);
  const rawInput = firstStr(['raw_text', 'text', 'message', 'body', 'notification', 'not_text', 'content']);
  const sourceApp = firstStr(['app_name', 'sourceApp', 'source_app', 'app']).slice(0, 120) || 'MacroDroid';
  const combinedRaw = [title, rawInput].filter(Boolean).join(' | ').slice(0, 2000);
  const normText = normalizeArabicDigits(combinedRaw);

  let txId = normalizeArabicDigits(
    firstStr(['transaction_id', 'reference_id', 'referenceId', 'tx_id', 'txId'])
  ).trim();

  let amount: number | null = null;
  if (typeof body.amount === 'number' && Number.isFinite(body.amount) && body.amount > 0) {
    amount = body.amount;
  } else if (typeof body.amount === 'string' && body.amount.trim()) {
    amount = parseTransferAmountValue(normalizeArabicDigits(body.amount));
  }

  let currency: 'USD' | 'SYP' | 'TRY' =
    typeof body.currency === 'string' && body.currency.trim()
      ? detectTransferCurrency(body.currency)
      : detectTransferCurrency(normText);

  const looksIncoming = /(تم\s+استلام|استلمت|حوالة\s+واردة|حواله\s+وارده|وصلتك|تم\s+إيداع|تم\s+ايداع|received\s+)/i.test(normText);
  if (
    !txId &&
    amount === null &&
    normText &&
    !looksIncoming &&
    /(تم\s+إرسال\s+حوالة|تم\s+ارسال\s+حوالة|قمت\s+بتحويل|رمز\s+التحقق|كود\s+التحقق|OTP\s+code|you\s+sent\s+)/i.test(
      normText
    )
  ) {
    return {
      ok: false,
      code: 'IGNORED_NON_CREDIT_NOTIFICATION',
      error: 'إشعار صادر أو رمز تحقق غير متعلق باستلام حوالة.',
    };
  }

  if (!txId && normText) {
    const labeledTxPatterns: RegExp[] = [
      /(?:رقم\s*(?:العملية|العمليه|الحوالة|الحواله|التحويل|المرجع|الحركة|الحركه|الاشعار|الإشعار|المعاملة|المعامله|السند|الطلب)|(?:العملية|العمليه|الحوالة|الحواله)\s*رقم|الرقم\s*المرجعي|معرّ?ف\s*(?:الحوالة|الحواله|العملية|العمليه)|كود\s*(?:الحوالة|الحواله|العملية|العمليه)|المرجع|العملية)\s*[:：#\-]?\s*([A-Z0-9][A-Z0-9_-]{3,40})/i,
      /(?:transaction\s*(?:id|no|number|#)?|tx\s*(?:id|#)?|transfer\s*(?:id|no|#)?|ref(?:erence)?\s*(?:id|no|#)?|order\s*(?:id|#)?)\s*[:：#\-]?\s*([A-Z0-9][A-Z0-9_-]{3,40})/i,
      /#([A-Z0-9][A-Z0-9_-]{4,40})/i,
    ];
    for (const pattern of labeledTxPatterns) {
      const m = normText.match(pattern);
      if (m?.[1]) {
        txId = m[1].trim();
        break;
      }
    }
  }

  if (amount === null && normText) {
    const amountPatterns: RegExp[] = [
      /(\d[\d,]*(?:\.\d{1,4})?)\s*(USD|USDT|\$|دولار(?:\s*أمريكي|\s*امريكي)?|د\.?\s*أ|SYP|ل\.?\s*س\.?|ليرة\s*سوري(?:ة|ه)?|ليره\s*سوري(?:ة|ه)?|TRY|TL|₺|ل\.?\s*ت\.?|ليرة\s*تركي(?:ة|ه)?)/i,
      /(USD|USDT|\$|SYP|TRY|TL|₺)\s*(\d[\d,]*(?:\.\d{1,4})?)/i,
      /(?:المبلغ|بمبلغ|بقيمة|مبلغ|قيمة|amount|received|استلام|استلمت|تحويل)\s*[:：]?\s*(?:USD|USDT|\$|SYP|TRY|TL|₺)?\s*(\d[\d,]*(?:\.\d{1,4})?)/i,
    ];
    for (const pattern of amountPatterns) {
      const m = normText.match(pattern);
      if (!m) continue;
      const numCandidate = /^\d/.test(m[1]) ? m[1] : m[2];
      const currCandidate = /^\d/.test(m[1]) ? m[2] : m[1];
      const parsed = numCandidate ? parseTransferAmountValue(numCandidate) : null;
      if (parsed !== null) {
        if (txId && numCandidate.replace(/,/g, '') === txId.replace(/[^0-9]/g, '')) {
          continue;
        }
        amount = parsed;
        if (currCandidate) currency = detectTransferCurrency(currCandidate);
        break;
      }
    }
  }

  if (!txId && normText) {
    const amountDigits = amount !== null ? String(Math.trunc(amount)) : '';
    const candidates = normText.match(/\b[A-Z]{0,4}\d{6,20}\b/gi) || [];
    for (const c of candidates) {
      const clean = c.trim();
      if (clean !== amountDigits && !/^09\d{8}$/.test(clean) && !/^9639\d{8}$/.test(clean)) {
        txId = clean;
        break;
      }
    }
  }

  if (amount === null || !Number.isFinite(amount) || amount <= 0) {
    return {
      ok: false,
      code: 'MISSING_AMOUNT',
      error: 'تعذر استخراج قيمة المبلغ (amount) من نص الإشعار.',
    };
  }

  let normalizedTxId = txId.toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const looksLikeIncomingCredit =
    /(وصلتك\s*حوالة|وصلتك\s*حواله|حوالة\s*جديدة|حواله\s*جديده|تم\s*استلام|استلمت|حوالة\s*واردة|حواله\s*وارده|تم\s*إيداع|تم\s*ايداع|received\s+)/i.test(normText);

  if (!normalizedTxId || normalizedTxId.length < 4 || normalizedTxId.length > 64) {
    if (looksLikeIncomingCredit) {
      const amtTag = String(amount).replace(/[^0-9]/g, '') || '0';
      const epochSec = Math.floor(Date.now() / 1000);
      const randHex = crypto.randomBytes(2).toString('hex').toUpperCase();
      normalizedTxId = `AMT${currency}${amtTag}T${epochSec}${randHex}`.slice(0, 60);
      txId = normalizedTxId;
    } else {
      return {
        ok: false,
        code: 'MISSING_TRANSACTION_ID',
        error: 'تعذر استخراج رقم العملية (transaction_id) من نص الإشعار.',
      };
    }
  }

  return {
    ok: true,
    transactionId: txId.trim(),
    normalizedTxId,
    amount,
    currency,
    rawText: combinedRaw,
    sourceApp,
  };
}

function checkPaymentRateLimit(key: string): boolean {
  const now = Date.now();
  const entry = paymentVerifyRateMap.get(key);
  if (!entry || now > entry.resetAt) {
    paymentVerifyRateMap.set(key, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 8) return false;
  entry.count += 1;
  return true;
}

async function verifyBinancePayExactTransaction(
  orderRef: string,
  exactAmountUsd: number,
  minTimestampMs: number
): Promise<{
  verified: boolean;
  mode: 'LIVE_BINANCE_API' | 'NO_API_KEYS';
  confirmedAmountUsd?: number;
  matchedRef?: string;
  reason?: string;
}> {
  const apiKey = process.env.BINANCE_API_KEY?.trim();
  const apiSecret = process.env.BINANCE_API_SECRET?.trim();
  if (!apiKey || !apiSecret) {
    return {
      verified: false,
      mode: 'NO_API_KEYS',
      reason: 'مفاتيح Binance API غير مضبوطة في إعدادات الخادم (Secrets) حالياً.',
    };
  }

  try {
    const baseUrl = String(process.env.BINANCE_API_BASE_URL || 'https://api.binance.com')
      .trim()
      .replace(/\/+$/, '');
    const timestamp = Date.now();
    const query = `timestamp=${timestamp}&limit=50`;
    const signature = crypto.createHmac('sha256', apiSecret).update(query).digest('hex');
    const resp = await fetch(
      `${baseUrl}/sapi/v1/pay/transactions?${query}&signature=${signature}`,
      {
        headers: { 'X-MBX-APIKEY': apiKey },
        signal: AbortSignal.timeout(12000),
      }
    );
    if (resp.status === 451) {
      return {
        verified: false,
        mode: 'LIVE_BINANCE_API',
        reason:
          'خوادم Binance تحظر الطلبات القادمة من خادم أمريكي (HTTP 451). عند استضافة المنصة على خادم أوروبي/تركي أو ضبط BINANCE_API_BASE_URL عبر وسيط غير أمريكي، سيعمل التحقق التلقائي فوراً.',
      };
    }
    if (!resp.ok) {
      return {
        verified: false,
        mode: 'LIVE_BINANCE_API',
        reason: `تعذر الاستعلام من Binance API (رمز ${resp.status}). تأكد من تفعيل صلاحية القراءة فقط (Enable Reading).`,
      };
    }
    const json: any = await resp.json();
    const list: any[] = Array.isArray(json?.data) ? json.data : [];
    const targetRefUpper = orderRef.trim().toUpperCase();

    const matchedByRef = list.find((tx) => {
      const oid = String(tx?.orderId || '').trim().toUpperCase();
      const tid = String(tx?.transactionId || '').trim().toUpperCase();
      return (oid && oid === targetRefUpper) || (tid && tid === targetRefUpper);
    });

    if (!matchedByRef) {
      return {
        verified: false,
        mode: 'LIVE_BINANCE_API',
        reason: 'لم يتم العثور على حوالة واردة في Binance Pay بهذا الرمز. تأكد من إتمام التحويل وانتظر بضع ثوانٍ ثم أعد المحاولة.',
      };
    }

    const currency = String(matchedByRef?.currency || '').toUpperCase();
    if (!['USDT', 'USDC', 'USD', 'BUSD'].includes(currency)) {
      return {
        verified: false,
        mode: 'LIVE_BINANCE_API',
        reason: `العملة المستلمة (${currency}) غير مدعومة، يرجى التحويل بعملة USDT فقط.`,
      };
    }

    const actualAmount = Number(matchedByRef?.amount || 0);
    if (!Number.isFinite(actualAmount) || actualAmount <= 0) {
      return {
        verified: false,
        mode: 'LIVE_BINANCE_API',
        reason: 'هذه العملية ليست حوالة واردة صالحة لحسابنا في Binance Pay.',
      };
    }

    const txTime = Number(matchedByRef?.transactionTime || 0);
    if (txTime > 0 && txTime < minTimestampMs) {
      return {
        verified: false,
        mode: 'LIVE_BINANCE_API',
        reason: 'توقيت هذه الحوالة أقدم من وقت إنشاء الإشعار المؤقت. لا يمكن استخدام حوالات قديمة.',
      };
    }

    if (Math.abs(actualAmount - exactAmountUsd) > 0.005) {
      return {
        verified: false,
        mode: 'LIVE_BINANCE_API',
        reason: `المبلغ المحوّل (${actualAmount.toFixed(2)} ${currency}) لا يطابق المبلغ الدقيق المطلوب في الإشعار (${exactAmountUsd.toFixed(2)} USDT). يرجى التواصل مع الدعم الفني.`,
      };
    }

    return {
      verified: true,
      mode: 'LIVE_BINANCE_API',
      confirmedAmountUsd: Number(actualAmount.toFixed(2)),
      matchedRef: String(matchedByRef.orderId || matchedByRef.transactionId || orderRef).trim(),
    };
  } catch {
    return {
      verified: false,
      mode: 'LIVE_BINANCE_API',
      reason: 'تعذر الاتصال بخوادم Binance API حالياً. أعد المحاولة بعد لحظات.',
    };
  }
}

async function verifyTronTrc20OnChain(
  walletAddress: string,
  exactAmountUsd: number,
  minTimestampMs: number,
  txHash?: string
): Promise<{
  verified: boolean;
  mode: 'LIVE_TRONGRID_TRC20';
  confirmedAmountUsd?: number;
  matchedRef?: string;
  reason?: string;
}> {
  const cleanWallet = walletAddress.trim();
  if (!/^T[a-zA-Z0-9]{33}$/.test(cleanWallet)) {
    return {
      verified: false,
      mode: 'LIVE_TRONGRID_TRC20',
      reason: 'عنوان محفظة USDT-TRC20 المضبوط على المنصة غير صالح.',
    };
  }

  const cleanHash = txHash ? txHash.trim() : '';
  if (cleanHash && !/^[a-fA-F0-9]{64}$/.test(cleanHash)) {
    return {
      verified: false,
      mode: 'LIVE_TRONGRID_TRC20',
      reason: 'صيغة TxHash لشبكة TRC20 غير صحيحة (يجب أن تكون 64 محرفاً سداسياً بدون 0x).',
    };
  }

  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    const tronKey = process.env.TRONGRID_API_KEY?.trim();
    if (tronKey) headers['TRON-PRO-API-KEY'] = tronKey;

    const url = `https://api.trongrid.io/v1/accounts/${encodeURIComponent(
      cleanWallet
    )}/transactions/trc20?only_confirmed=true&only_to=true&limit=30&contract_address=${USDT_TRC20_CONTRACT}`;

    const resp = await fetch(url, { headers, signal: AbortSignal.timeout(12000) });
    if (!resp.ok) {
      return {
        verified: false,
        mode: 'LIVE_TRONGRID_TRC20',
        reason: `تعذر الاستعلام من شبكة TRON (رمز ${resp.status}). حاول مجدداً بعد ثوانٍ.`,
      };
    }

    const json: any = await resp.json();
    const list: any[] = Array.isArray(json?.data) ? json.data : [];

    for (const tx of list) {
      const txId = String(tx?.transaction_id || '').trim();
      const contractAddr = String(tx?.token_info?.address || '').trim();
      const toAddr = String(tx?.to || '').trim();
      const blockTs = Number(tx?.block_timestamp || 0);
      const decimals = Number(tx?.token_info?.decimals ?? 6);
      const rawVal = Number(tx?.value || 0);
      const actualUsdt = rawVal / Math.pow(10, decimals);

      if (contractAddr !== USDT_TRC20_CONTRACT || toAddr !== cleanWallet) continue;

      if (cleanHash) {
        if (txId.toLowerCase() !== cleanHash.toLowerCase()) continue;
        if (blockTs > 0 && blockTs < minTimestampMs) {
          return {
            verified: false,
            mode: 'LIVE_TRONGRID_TRC20',
            reason: 'هذه المعاملة قديمة (قبل إنشاء الإشعار المؤقت).',
          };
        }
        if (Math.abs(actualUsdt - exactAmountUsd) > 0.005) {
          return {
            verified: false,
            mode: 'LIVE_TRONGRID_TRC20',
            reason: `المبلغ الواصل فعلياً (${actualUsdt.toFixed(2)} USDT) لا يطابق المبلغ الدقيق المطلوب (${exactAmountUsd.toFixed(2)} USDT).`,
          };
        }
        return {
          verified: true,
          mode: 'LIVE_TRONGRID_TRC20',
          confirmedAmountUsd: Number(actualUsdt.toFixed(2)),
          matchedRef: txId,
        };
      } else {
        // Auto-scan by unique exact decimal amount + fresh timestamp + unused TxHash
        const normTx = normalizePaymentRef(txId);
        if (
          txId &&
          !usedPaymentReferences.has(txId) &&
          !usedReferenceRegistry.has(normTx) &&
          blockTs >= minTimestampMs &&
          Math.abs(actualUsdt - exactAmountUsd) <= 0.005
        ) {
          return {
            verified: true,
            mode: 'LIVE_TRONGRID_TRC20',
            confirmedAmountUsd: Number(actualUsdt.toFixed(2)),
            matchedRef: txId,
          };
        }
      }
    }

    return {
      verified: false,
      mode: 'LIVE_TRONGRID_TRC20',
      reason: cleanHash
        ? 'لم يتم تأكيد هذه المعاملة على شبكة TRON بعد أو أنها لا تطابق عنوان محفظتنا. انتظر دقيقة بعد التحويل وأعد المحاولة.'
        : `لم تصل بعد حوالة مؤكدة بمبلغ ${exactAmountUsd.toFixed(2)} USDT إلى محفظة TRC20. تأكد من وصول صافي المبلغ بدقة أو الصق رمز المعاملة (TxHash).`,
    };
  } catch {
    return {
      verified: false,
      mode: 'LIVE_TRONGRID_TRC20',
      reason: 'تعذر الاتصال بعقدة شبكة TRON حالياً. أعد المحاولة بعد لحظات.',
    };
  }
}

async function callBscJsonRpc(method: string, params: unknown[]): Promise<any> {
  let lastErr: unknown = null;
  for (const rpcUrl of BSC_RPC_ENDPOINTS) {
    try {
      const resp = await fetch(rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) continue;
      const json: any = await resp.json();
      if (json && !json.error) return json.result;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('BSC_RPC_FAILED');
}

async function verifyBscBep20OnChain(
  walletAddress: string,
  exactAmountUsd: number,
  minTimestampMs: number,
  txHash: string
): Promise<{
  verified: boolean;
  mode: 'LIVE_BSC_BEP20_RPC';
  confirmedAmountUsd?: number;
  matchedRef?: string;
  reason?: string;
}> {
  const cleanWallet = walletAddress.trim().toLowerCase();
  if (!/^0x[a-f0-9]{40}$/.test(cleanWallet)) {
    return {
      verified: false,
      mode: 'LIVE_BSC_BEP20_RPC',
      reason: 'عنوان محفظة USDT-BEP20 المضبوط على المنصة غير صالح.',
    };
  }

  const cleanHash = txHash.trim();
  if (!/^0x[a-fA-F0-9]{64}$/.test(cleanHash)) {
    return {
      verified: false,
      mode: 'LIVE_BSC_BEP20_RPC',
      reason: 'يرجى إدخال رمز المعاملة (TxHash) الصحيح لشبكة BEP20 (يبدأ بـ 0x وطوله 66 محرفاً).',
    };
  }

  try {
    const receipt = await callBscJsonRpc('eth_getTransactionReceipt', [cleanHash]);
    if (!receipt) {
      return {
        verified: false,
        mode: 'LIVE_BSC_BEP20_RPC',
        reason: 'لم يتم العثور على المعاملة على شبكة BNB Smart Chain بعد. انتظر تأكيد البلوك ثم أعد المحاولة.',
      };
    }

    if (String(receipt.status || '').toLowerCase() !== '0x1') {
      return {
        verified: false,
        mode: 'LIVE_BSC_BEP20_RPC',
        reason: 'هذه المعاملة فاشلة (Failed) على شبكة BNB Smart Chain ولا يمكن اعتمادها.',
      };
    }

    const expectedToTopic = `0x${cleanWallet.replace(/^0x/, '').padStart(64, '0')}`;
    const logs: any[] = Array.isArray(receipt.logs) ? receipt.logs : [];
    const transferLog = logs.find((log) => {
      const contract = String(log?.address || '').toLowerCase();
      const topics: string[] = Array.isArray(log?.topics) ? log.topics : [];
      return (
        contract === USDT_BEP20_CONTRACT &&
        topics.length >= 3 &&
        String(topics[0]).toLowerCase() === ERC20_TRANSFER_TOPIC &&
        String(topics[2]).toLowerCase() === expectedToTopic
      );
    });

    if (!transferLog) {
      return {
        verified: false,
        mode: 'LIVE_BSC_BEP20_RPC',
        reason: 'المعاملة لا تحتوي على تحويل USDT (BEP20) وارد إلى عنوان محفظتنا الرسمي.',
      };
    }

    // Verify block timestamp freshness
    if (receipt.blockNumber) {
      const block = await callBscJsonRpc('eth_getBlockByNumber', [receipt.blockNumber, false]);
      if (block?.timestamp) {
        const blockTsMs = parseInt(String(block.timestamp), 16) * 1000;
        if (blockTsMs < minTimestampMs) {
          return {
            verified: false,
            mode: 'LIVE_BSC_BEP20_RPC',
            reason: 'توقيت هذه المعاملة أقدم من وقت إنشاء الإشعار المؤقت. لا يمكن استخدام معاملات قديمة.',
          };
        }
      }
    }

    const rawWei = BigInt(String(transferLog.data || '0x0'));
    // BSC USDT has 18 decimals; scale safely via BigInt -> 6 decimals precision
    const microUsdt = Number(rawWei / BigInt(10 ** 12));
    const actualUsdt = microUsdt / 1_000_000;

    if (Math.abs(actualUsdt - exactAmountUsd) > 0.005) {
      return {
        verified: false,
        mode: 'LIVE_BSC_BEP20_RPC',
        reason: `المبلغ الواصل على الشبكة (${actualUsdt.toFixed(2)} USDT) لا يطابق المبلغ الدقيق المطلوب (${exactAmountUsd.toFixed(2)} USDT).`,
      };
    }

    return {
      verified: true,
      mode: 'LIVE_BSC_BEP20_RPC',
      confirmedAmountUsd: Number(actualUsdt.toFixed(2)),
      matchedRef: cleanHash,
    };
  } catch {
    return {
      verified: false,
      mode: 'LIVE_BSC_BEP20_RPC',
      reason: 'تعذر الاتصال بعقدة شبكة BNB Smart Chain حالياً. أعد المحاولة بعد لحظات.',
    };
  }
}

// GET /api/payments/invoice/active — Return user's current active temporary invoice (if any)
app.get('/api/payments/invoice/active', async (req, res) => {
  cleanupExpiredInvoices();
  const authUser = await resolveAuthUserFromRequest(req);
  const ownerKey = getInvoiceOwnerKey(req, authUser);
  const gatewayFilter = String(req.query.gateway || '').trim();

  const active = paymentInvoices.find(
    (inv) =>
      inv.userId === ownerKey &&
      inv.status === 'PENDING' &&
      (!gatewayFilter || inv.gateway === gatewayFilter)
  );

  res.json({
    invoice: active || null,
    hasBinanceApiKeys: Boolean(
      process.env.BINANCE_API_KEY?.trim() && process.env.BINANCE_API_SECRET?.trim()
    ),
  });
});

// POST /api/payments/invoice/create — Generate a 20-minute unique exact-amount temporary invoice
app.post('/api/payments/invoice/create', async (req, res) => {
  cleanupExpiredInvoices();
  const clientIp = req.ip || 'unknown';
  const authUser = await resolveAuthUserFromRequest(req);

  if (authUser) {
    const restriction = checkUserRestriction(authUser);
    if (restriction.blocked) {
      return res.status(403).json({ error: restriction.error, code: 'ACCOUNT_RESTRICTED' });
    }
  }

  if (securityPolicy.autoPaymentsPanicStop) {
    return res.status(503).json({
      code: 'PANIC_STOP',
      error: 'الشحن التلقائي متوقف مؤقتاً من قِبل الإدارة للصيانة والأمان.',
    });
  }

  if (!checkPaymentRateLimit(`inv_create_${clientIp}`)) {
    return res.status(429).json({
      error: 'تجاوزت الحد المسموح لإنشاء الإشعارات المؤقتة. يرجى الانتظار دقيقة واحدة.',
    });
  }

  const gateway = String(req.body?.gateway || '').trim() as AutomatedInvoiceGateway;
  if (!['binance', 'usdt_trc20', 'usdt_bep20'].includes(gateway)) {
    return res.status(400).json({
      error: 'هذه البوابة لا تدعم الإشعار المؤقت التلقائي. استخدم التحويل اليدوي مع رفع الإشعار.',
    });
  }

  const baseAmountUsd = Number(req.body?.amountUsd);
  if (!Number.isFinite(baseAmountUsd) || baseAmountUsd < 1 || baseAmountUsd > 10000) {
    return res.status(400).json({
      error: 'يرجى إدخال مبلغ شحن صحيح بين 1 و 10,000 USDT.',
    });
  }

  const ownerKey = getInvoiceOwnerKey(req, authUser);
  // Cancel any older pending invoice for same user & gateway so they always have one clean active invoice
  for (const inv of paymentInvoices) {
    if (inv.userId === ownerKey && inv.gateway === gateway && inv.status === 'PENDING') {
      inv.status = 'CANCELLED';
    }
  }

  const gwRows = await supabaseSelect<any>(
    'payment_gateways',
    `?code=eq.${encodeURIComponent(gateway)}&limit=1`
  );
  const dbAddress = String(gwRows[0]?.account_address || '').trim();
  const recipient = getInvoiceRecipientMeta(gateway);
  const effectiveRecipientAddress = gwRows.length > 0 ? dbAddress : recipient.address.trim();
  if (!effectiveRecipientAddress) {
    return res.status(400).json({
      error: 'عنوان محفظة الاستلام غير مضبوط لهذه البوابة في لوحة الإدارة.',
    });
  }
  if (gateway === 'binance') serverConfig.binancePayId = effectiveRecipientAddress;
  if (gateway === 'usdt_trc20') serverConfig.binanceUsdtTrc20 = effectiveRecipientAddress;
  if (gateway === 'usdt_bep20') serverConfig.binanceUsdtBep20 = effectiveRecipientAddress;

  const exactAmountUsd = allocateUniqueExactAmount(gateway, baseAmountUsd);
  const now = Date.now();

  const invoice: ServerPaymentInvoice = {
    id: `INV-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    userId: ownerKey,
    userNameAr: authUser?.nameAr || 'عميل المنصة',
    gateway,
    gatewayLabelAr: recipient.gatewayLabelAr,
    requestedAmountUsd: Number(baseAmountUsd.toFixed(2)),
    exactAmountUsd,
    currency: 'USDT',
    recipientAddress: effectiveRecipientAddress,
    recipientLabelAr: recipient.labelAr,
    networkLabel: recipient.networkLabel,
    status: 'PENDING',
    createdAt: now,
    expiresAt: now + INVOICE_TTL_MS,
  };

  paymentInvoices.unshift(invoice);
  persistPaymentInvoices();

  res.status(201).json({
    invoice,
    hasBinanceApiKeys: Boolean(
      process.env.BINANCE_API_KEY?.trim() && process.env.BINANCE_API_SECRET?.trim()
    ),
  });
});

// POST /api/payments/invoice/:id/cancel — Cancel a user's pending temporary invoice
app.post('/api/payments/invoice/:id/cancel', async (req, res) => {
  cleanupExpiredInvoices();
  const authUser = await resolveAuthUserFromRequest(req);
  const ownerKey = getInvoiceOwnerKey(req, authUser);
  const invoice = paymentInvoices.find((inv) => inv.id === req.params.id);

  if (!invoice) {
    return res.status(404).json({ error: 'الإشعار المؤقت غير موجود.' });
  }
  if (invoice.userId !== ownerKey && authUser?.role !== 'ADMIN') {
    return res.status(403).json({ error: 'غير مصرح لك بإلغاء هذا الإشعار.' });
  }
  if (invoice.status === 'PENDING') {
    invoice.status = 'CANCELLED';
    persistPaymentInvoices();
  }
  res.json({ ok: true, invoice });
});

// POST /api/payments/invoice/:id/verify — Live verification against Binance API / TRON TRC20 / BSC BEP20
app.post('/api/payments/invoice/:id/verify', async (req, res) => {
  cleanupExpiredInvoices();
  const clientIp = req.ip || 'unknown';
  const authUser = await resolveAuthUserFromRequest(req);
  const ownerKey = getInvoiceOwnerKey(req, authUser);

  if (authUser) {
    const restriction = checkUserRestriction(authUser);
    if (restriction.blocked) {
      return res.status(403).json({ error: restriction.error, code: 'ACCOUNT_RESTRICTED' });
    }
  }

  if (securityPolicy.autoPaymentsPanicStop) {
    return res.status(503).json({
      code: 'PANIC_STOP',
      error: 'الشحن التلقائي متوقف مؤقتاً بوضع الأمان.',
    });
  }

  if (!checkPaymentRateLimit(`inv_verify_${clientIp}`)) {
    return res.status(429).json({
      error: 'تجاوزت الحد المسموح من محاولات التحقق في الدقيقة. يرجى الانتظار قليلاً.',
    });
  }

  const invoice = paymentInvoices.find((inv) => inv.id === req.params.id);
  if (!invoice) {
    return res.status(404).json({ error: 'الإشعار المؤقت غير موجود.' });
  }
  if (invoice.userId !== ownerKey && authUser?.role !== 'ADMIN') {
    return res.status(403).json({ error: 'لا تملك صلاحية التحقق من هذا الإشعار.' });
  }
  if (invoice.status === 'PAID') {
    return res.status(409).json({ error: 'تم شحن هذا الإشعار المؤقت مسبقاً بالفعل.' });
  }
  if (invoice.status === 'EXPIRED' || Date.now() > invoice.expiresAt) {
    invoice.status = 'EXPIRED';
    persistPaymentInvoices();
    return res.status(410).json({
      code: 'INVOICE_EXPIRED',
      error: 'انتهت مهلة الإشعار المؤقت (20 دقيقة). يرجى إنشاء إشعار جديد.',
    });
  }
  if (invoice.status !== 'PENDING') {
    return res.status(400).json({ error: 'هذا الإشعار لم يعد نشطاً.' });
  }

  if (verifyingInvoiceIds.has(invoice.id)) {
    return res.status(429).json({ error: 'جاري التحقق من هذا الإشعار بالفعل، يرجى الانتظار لحظة...' });
  }

  const rawRef = String(req.body?.referenceId || req.body?.txHash || '').trim();
  if (invoice.gateway === 'binance' && rawRef.length < 6) {
    return res.status(400).json({
      error: 'يرجى لصق رقم العملية (Order ID / Transaction ID) من تطبيق Binance Pay بشكل صحيح.',
    });
  }
  if (invoice.gateway === 'usdt_bep20' && !/^0x[a-fA-F0-9]{64}$/.test(rawRef)) {
    return res.status(400).json({
      error: 'يرجى لصق رمز المعاملة (TxHash) الصحيح لشبكة BEP20 (يبدأ بـ 0x وطوله 66 محرفاً).',
    });
  }
  if (invoice.gateway === 'usdt_trc20' && rawRef && !/^[a-fA-F0-9]{64}$/.test(rawRef)) {
    return res.status(400).json({
      error: 'صيغة TxHash لشبكة TRC20 غير صحيحة (64 محرفاً سداسياً بدون 0x، أو اتركه فارغاً للفحص التلقائي).',
    });
  }

  // Pre-check duplicate reference before calling upstream APIs
  if (rawRef) {
    const normPre = normalizePaymentRef(rawRef);
    if (usedPaymentReferences.has(rawRef) || usedReferenceRegistry.has(normPre)) {
      recordFraudStrike({
        user: authUser,
        ipAddress: clientIp,
        eventType: 'DUPLICATE_REF_ATTEMPT',
        points: 35,
        details: `محاولة تكرار رمز عملية #${rawRef} على الإشعار ${invoice.id} (${invoice.gateway})`,
      });
      return res.status(409).json({
        code: 'DUPLICATE_REFERENCE_ID',
        error: 'رمز العملية / TxHash هذا تم استخدامه وشحنه مسبقاً! تم تسجيل المحاولة في سجل الأمان.',
      });
    }
  }

  verifyingInvoiceIds.add(invoice.id);
  try {
    // Allow 3-minute clock skew window before invoice creation
    const minTimestampMs = invoice.createdAt - 180_000;
    let checkResult: {
      verified: boolean;
      mode: string;
      confirmedAmountUsd?: number;
      matchedRef?: string;
      reason?: string;
    };

    if (invoice.gateway === 'binance') {
      checkResult = await verifyBinancePayExactTransaction(
        rawRef,
        invoice.exactAmountUsd,
        minTimestampMs
      );
      if (checkResult.mode === 'NO_API_KEYS') {
        return res.status(503).json({
          code: 'BINANCE_KEYS_NOT_CONFIGURED',
          error:
            'مفاتيح Binance API غير مفعّلة في خادم المنصة بعد. يرجى من المدير العام إضافتها في إعدادات البيئة (Secrets) أو مراجعة الطلب يدوياً.',
        });
      }
    } else if (invoice.gateway === 'usdt_trc20') {
      checkResult = await verifyTronTrc20OnChain(
        invoice.recipientAddress,
        invoice.exactAmountUsd,
        minTimestampMs,
        rawRef || undefined
      );
    } else {
      checkResult = await verifyBscBep20OnChain(
        invoice.recipientAddress,
        invoice.exactAmountUsd,
        minTimestampMs,
        rawRef
      );
    }

    if (!checkResult.verified || !checkResult.confirmedAmountUsd) {
      return res.status(400).json({
        error: checkResult.reason || 'لم يتم التحقق من الحوالة بعد، يرجى التأكد والمحاولة مرة أخرى.',
      });
    }

    const finalRef = String(checkResult.matchedRef || rawRef || invoice.id).trim();
    const finalNormRef = normalizePaymentRef(finalRef);
    if (usedPaymentReferences.has(finalRef) || usedReferenceRegistry.has(finalNormRef)) {
      return res.status(409).json({
        code: 'DUPLICATE_REFERENCE_ID',
        error: 'هذه الحوالة تم اعتمادها وشحنها مسبقاً بالفعل.',
      });
    }

    // Atomic state update: mark invoice PAID, lock reference, credit exact verified amount
    const creditedUsd = Number(checkResult.confirmedAmountUsd.toFixed(2));
    const creditedSyp = Math.round(creditedUsd * serverConfig.usdToSypRate);

    invoice.status = 'PAID';
    invoice.paidAt = Date.now();
    invoice.referenceId = finalRef;
    invoice.verificationMode = checkResult.mode;
    persistPaymentInvoices();

    usedPaymentReferences.add(finalRef);
    usedReferenceRegistry.set(finalNormRef, {
      userId: authUser?.id || ownerKey,
      userNameAr: authUser?.nameAr || 'عميل المنصة',
      gatewayId: invoice.gateway,
      status: 'VERIFIED',
      createdAt: Date.now(),
    });
    persistUsedReferences();

    userWalletUsd = Number((userWalletUsd + creditedUsd).toFixed(2));
    if (authUser) {
      authUser.balanceUsd = Number((authUser.balanceUsd + creditedUsd).toFixed(2));
    }

    const gatewayLabelAr =
      invoice.gateway === 'binance'
        ? `Binance Pay (ID: ${invoice.recipientAddress})`
        : invoice.gateway === 'usdt_trc20'
        ? 'USDT (TRC20 — تحقق فوري)'
        : 'USDT (BEP20 — تحقق فوري)';

    const tx = {
      id: `PAY-${Date.now().toString().slice(-5)}`,
      gateway: invoice.gateway,
      gatewayLabelAr,
      referenceId: finalRef,
      amountOriginal: creditedUsd,
      currencyOriginal: 'USDT',
      creditedUsd,
      creditedSyp,
      status: 'VERIFIED',
      verificationMode: checkResult.mode,
      createdAt: Date.now(),
      note: `شحن فوري مؤكد عبر الإشعار المؤقت ${invoice.id} (${checkResult.mode})`,
    };

    paymentHistory.unshift(tx);
    persistOrdersAndPayments();

    const newBalanceUsd = authUser ? authUser.balanceUsd : userWalletUsd;
    await Promise.all([
      supabaseUpsert(
        'topup_requests',
        [
          {
            id: tx.id,
            user_id: authUser?.id || ownerKey,
            user_name_ar: authUser?.nameAr || 'عميل المنصة',
            gateway_id: invoice.gateway,
            gateway_name_ar: gatewayLabelAr,
            reference_id: finalRef,
            amount_original: creditedUsd,
            currency_original: 'USDT',
            equivalent_usd: creditedUsd,
            equivalent_syp: creditedSyp,
            status: 'APPROVED',
            created_at: new Date(tx.createdAt).toISOString(),
            processed_at: new Date().toISOString(),
          },
        ],
        'id'
      ),
      authUser
        ? supabaseSyncWallet(authUser.id, authUser.nameAr, authUser.email, authUser.balanceUsd, authUser.role)
        : Promise.resolve(),
      supabaseInsertActivityLog(
        'TOPUP_APPROVE',
        `شحن آلي مؤكد عبر ${gatewayLabelAr}`,
        `عملية #${finalRef} بقيمة $${creditedUsd.toFixed(2)} (${checkResult.mode})`,
        creditedUsd,
        0
      ),
    ]);

    res.json({
      ok: true,
      invoice,
      transaction: tx,
      walletUsd: newBalanceUsd,
      walletSyp: Math.round(newBalanceUsd * serverConfig.usdToSypRate),
      message: `تم التحقق بنجاح وإضافة $${creditedUsd.toFixed(2)} إلى رصيد محفظتك فوراً!`,
    });
  } finally {
    verifyingInvoiceIds.delete(invoice.id);
  }
});


interface PaymentApiCredentialsConfig {
  binanceApiKey: string;
  binanceApiSecret: string;
  binanceApiBaseUrl: string;
  trongridApiKey: string;
  bscscanApiKey: string;
  syriatelWebhookSecret: string;
}

async function getEffectivePaymentApiCredentials(): Promise<PaymentApiCredentialsConfig> {
  const stored = await getKvValue<Partial<PaymentApiCredentialsConfig>>('payment_api_credentials', {});
  const obj = stored && typeof stored === 'object' ? stored : {};
  const rawBaseUrl = String(obj.binanceApiBaseUrl || process.env.BINANCE_API_BASE_URL || '').trim().replace(/\/+$/, '');
  const safeBaseUrl = rawBaseUrl && isSafeExternalHttpsUrl(rawBaseUrl) ? rawBaseUrl : '';
  return {
    binanceApiKey: String(obj.binanceApiKey || process.env.BINANCE_API_KEY || '').trim(),
    binanceApiSecret: String(obj.binanceApiSecret || process.env.BINANCE_API_SECRET || '').trim(),
    binanceApiBaseUrl: safeBaseUrl,
    trongridApiKey: String(obj.trongridApiKey || process.env.TRONGRID_API_KEY || '').trim(),
    bscscanApiKey: String(obj.bscscanApiKey || process.env.BSCSCAN_API_KEY || '').trim(),
    syriatelWebhookSecret: String(obj.syriatelWebhookSecret || process.env.SYRIATEL_WEBHOOK_SECRET || '').trim(),
  };
}

// Authenticated MacroDroid Webhook for Syriatel Cash automated SMS/notification relay (x-webhook-secret)
app.post('/api/webhooks/syriatel', async (req, res) => {
  const creds = await getEffectivePaymentApiCredentials();
  const secret = creds.syriatelWebhookSecret;
  if (!secret) {
    return res.status(503).json({
      ok: false,
      error: 'مفتاح أمان Webhook لسيرياتيل كاش (SYRIATEL_WEBHOOK_SECRET) غير مضبوط بعد.',
    });
  }
  const headerSecret = String(req.headers['x-webhook-secret'] || req.query.secret || '').trim();
  const expectedBuf = Buffer.from(secret);
  const providedBuf = Buffer.from(headerSecret);
  if (
    !headerSecret ||
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return res.status(401).json({ ok: false, error: 'هيدر x-webhook-secret غير صالح.' });
  }

  const parsed = parseTransferNotificationPayload({
    ...(req.body || {}),
    currency: (req.body as any)?.currency || 'SYP',
    sourceApp: (req.body as any)?.sourceApp || 'SyriatelCash',
  });
  if (!parsed.ok) {
    const status = parsed.code === 'IGNORED_NON_CREDIT_NOTIFICATION' ? 202 : 422;
    return res.status(status).json({ ok: false, code: parsed.code, error: parsed.error });
  }

  const pool = await getKvValue<Record<string, any>>('syriatel_incoming_transfers', {});
  const map = pool && typeof pool === 'object' ? { ...pool } : {};
  if (map[parsed.normalizedTxId]) {
    return res.status(409).json({
      ok: false,
      outcome: 'DUPLICATE',
      transaction_id: parsed.normalizedTxId,
      error: 'رقم عملية سيرياتيل كاش مسجل مسبقاً ولا يمكن تكراره.',
    });
  }

  const currency = parsed.currency || 'SYP';
  const equivalentUsd = Number(
    (currency === 'SYP'
      ? parsed.amount / (serverConfig.usdToSypRate || 15175)
      : currency === 'TRY'
      ? parsed.amount / (serverConfig.usdToTryRate || 50.5)
      : parsed.amount
    ).toFixed(2)
  );

  const entry: Record<string, any> = {
    id: `sy-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    transactionId: parsed.transactionId,
    normalizedTxId: parsed.normalizedTxId,
    amount: parsed.amount,
    currency,
    equivalentUsd,
    rawText: parsed.rawText,
    sourceApp: parsed.sourceApp || 'SyriatelCash',
    status: 'UNCLAIMED',
    receivedAt: Date.now(),
  };

  // Look for a matching PENDING Syriatel Cash top-up in Supabase or local memory
  const dbPending = await supabaseSelect<any>(
    'topup_requests',
    `?status=eq.PENDING&reference_id=ilike.${encodeURIComponent(parsed.transactionId)}&limit=5`
  );
  const matchedDb = dbPending.find(
    (row) =>
      /syriatel|سيرياتيل/i.test(String(row.gateway_id || '')) ||
      /syriatel|سيرياتيل/i.test(String(row.gateway_name_ar || ''))
  );

  if (matchedDb) {
    const reqUsd = Number(matchedDb.equivalent_usd || 0);
    const sameCurrencyMatch =
      String(matchedDb.currency_original || '').toUpperCase() === currency &&
      Math.abs(Number(matchedDb.amount_original || 0) - parsed.amount) <= Math.max(100, parsed.amount * 0.02);
    if (sameCurrencyMatch || Math.abs(reqUsd - equivalentUsd) <= Math.max(0.08, equivalentUsd * 0.025)) {
      entry.status = 'CLAIMED';
      entry.matchedTopUpId = matchedDb.id;
      entry.claimedByUserId = matchedDb.user_id;
      entry.claimedAt = Date.now();
      map[parsed.normalizedTxId] = entry;
      await setKvValue('syriatel_incoming_transfers', map);

      const wRows = await supabaseSelect<any>('user_wallets', `?user_id=eq.${encodeURIComponent(matchedDb.user_id)}&limit=1`);
      const prevBal = Number(wRows[0]?.balance_usd ?? 0);
      const nextBal = Number((prevBal + equivalentUsd).toFixed(2));

      const owner = Array.from(authUsers.values()).find((u) => u.id === String(matchedDb.user_id));
      if (owner) owner.balanceUsd = nextBal;
      const localTopup = serverTopUpRequests.find((t) => t.id === matchedDb.id);
      if (localTopup) {
        localTopup.status = 'APPROVED';
        localTopup.equivalentUsd = equivalentUsd;
        localTopup.processedAt = Date.now();
        localTopup.reviewedBy = 'Syriatel Cash Auto-Match';
      }

      await Promise.all([
        supabasePatch('topup_requests', `id=eq.${encodeURIComponent(matchedDb.id)}`, {
          status: 'APPROVED',
          equivalent_usd: equivalentUsd,
          processed_at: new Date().toISOString(),
        }),
        supabasePatch('user_wallets', `user_id=eq.${encodeURIComponent(matchedDb.user_id)}`, {
          balance_usd: nextBal,
          updated_at: new Date().toISOString(),
        }),
        supabasePatch('auth_users', `id=eq.${encodeURIComponent(matchedDb.user_id)}`, {
          balance_usd: nextBal,
        }),
        pushAccountNotificationToDb(
          String(matchedDb.user_id),
          'wallet',
          `تم شحن رصيدك تلقائياً عبر سيرياتيل كاش (+$${equivalentUsd.toFixed(2)})`,
          `تمت مطابقة الحوالة #${parsed.normalizedTxId} تلقائياً وإضافة الرصيد لمحفظتك بنجاح.`
        ),
      ]);

      return res.json({
        ok: true,
        outcome: 'MATCHED_AND_CREDITED',
        transaction_id: parsed.normalizedTxId,
        amount: parsed.amount,
        currency,
        equivalent_usd: equivalentUsd,
        topup_id: matchedDb.id,
        user_id: matchedDb.user_id,
      });
    }
  }

  // Keep latest 100 entries in KV
  map[parsed.normalizedTxId] = entry;
  const keys = Object.keys(map);
  if (keys.length > 100) {
    keys
      .sort((a, b) => Number(map[a]?.receivedAt || 0) - Number(map[b]?.receivedAt || 0))
      .slice(0, keys.length - 100)
      .forEach((k) => delete map[k]);
  }
  await setKvValue('syriatel_incoming_transfers', map);

  return res.json({
    ok: true,
    outcome: 'SAVED_UNCLAIMED',
    transaction_id: parsed.normalizedTxId,
    amount: parsed.amount,
    currency,
    equivalent_usd: equivalentUsd,
  });
});

app.get('/api/admin/payment-api-credentials', requireAdmin, async (_req, res) => {
  const creds = await getEffectivePaymentApiCredentials();
  return res.json({
    hasBinanceKey: Boolean(creds.binanceApiKey),
    maskedBinanceKey: creds.binanceApiKey ? maskKey(creds.binanceApiKey) : '',
    hasBinanceSecret: Boolean(creds.binanceApiSecret),
    binanceApiBaseUrl: creds.binanceApiBaseUrl,
    hasTrongridKey: Boolean(creds.trongridApiKey),
    maskedTrongridKey: creds.trongridApiKey ? maskKey(creds.trongridApiKey) : '',
    hasBscscanKey: Boolean(creds.bscscanApiKey),
    maskedBscscanKey: creds.bscscanApiKey ? maskKey(creds.bscscanApiKey) : '',
    hasSyriatelSecret: Boolean(creds.syriatelWebhookSecret),
  });
});

app.post('/api/admin/payment-api-credentials', requireAdmin, async (req, res) => {
  const existing = await getKvValue<Partial<PaymentApiCredentialsConfig>>('payment_api_credentials', {});
  const next: Partial<PaymentApiCredentialsConfig> = existing && typeof existing === 'object' ? { ...existing } : {};

  if (typeof req.body?.binanceApiKey === 'string' && req.body.binanceApiKey.trim()) {
    next.binanceApiKey = req.body.binanceApiKey.trim();
  }
  if (typeof req.body?.binanceApiSecret === 'string' && req.body.binanceApiSecret.trim()) {
    next.binanceApiSecret = req.body.binanceApiSecret.trim();
  }
  if (typeof req.body?.binanceApiBaseUrl === 'string') {
    const cleanUrl = req.body.binanceApiBaseUrl.trim().replace(/\/+$/, '');
    if (cleanUrl && !isSafeExternalHttpsUrl(cleanUrl)) {
      return res.status(400).json({ error: 'رابط وسيط Binance (Proxy Relay) يجب أن يبدأ بـ https:// وعنوان عام آمن.' });
    }
    next.binanceApiBaseUrl = cleanUrl;
  }
  if (typeof req.body?.trongridApiKey === 'string' && req.body.trongridApiKey.trim()) {
    next.trongridApiKey = req.body.trongridApiKey.trim();
  }
  if (typeof req.body?.bscscanApiKey === 'string' && req.body.bscscanApiKey.trim()) {
    next.bscscanApiKey = req.body.bscscanApiKey.trim();
  }
  if (typeof req.body?.syriatelWebhookSecret === 'string' && req.body.syriatelWebhookSecret.trim()) {
    if (req.body.syriatelWebhookSecret.trim().length < 12) {
      return res.status(400).json({ error: 'مفتاح أمان سيرياتيل كاش يجب أن يكون 12 محرفاً على الأقل.' });
    }
    next.syriatelWebhookSecret = req.body.syriatelWebhookSecret.trim();
  }

  await setKvValue('payment_api_credentials', next);
  const creds = await getEffectivePaymentApiCredentials();
  return res.json({
    ok: true,
    hasBinanceKey: Boolean(creds.binanceApiKey),
    maskedBinanceKey: creds.binanceApiKey ? maskKey(creds.binanceApiKey) : '',
    hasBinanceSecret: Boolean(creds.binanceApiSecret),
    binanceApiBaseUrl: creds.binanceApiBaseUrl,
    hasTrongridKey: Boolean(creds.trongridApiKey),
    maskedTrongridKey: creds.trongridApiKey ? maskKey(creds.trongridApiKey) : '',
    hasBscscanKey: Boolean(creds.bscscanApiKey),
    maskedBscscanKey: creds.bscscanApiKey ? maskKey(creds.bscscanApiKey) : '',
    hasSyriatelSecret: Boolean(creds.syriatelWebhookSecret),
  });
});

app.post('/api/admin/payments/test-connections', requireAdmin, async (req, res) => {
  const [creds, gwRows] = await Promise.all([
    getEffectivePaymentApiCredentials(),
    supabaseSelect<any>('payment_gateways', '?select=code,account_address,is_enabled'),
  ]);
  const gwMap = new Map<string, any>();
  for (const r of gwRows) gwMap.set(String(r.code || '').toLowerCase(), r);

  const results: Record<string, { ok: boolean; status: string; details: string; code?: string }> = {};

  // 1. USDT TRC20 Live Probe (TronGrid + TronScan)
  const trcWallet = String(gwMap.get('usdt_trc20')?.account_address || serverConfig.binanceUsdtTrc20 || '').trim();
  if (!trcWallet) {
    results.usdt_trc20 = { ok: false, status: 'غير مضبوط', details: 'عنوان محفظة TRC20 غير محفوظ في بوابات الدفع.' };
  } else {
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (creds.trongridApiKey) headers['TRON-PRO-API-KEY'] = creds.trongridApiKey;
      const r = await fetch(
        `https://api.trongrid.io/v1/accounts/${encodeURIComponent(trcWallet)}/transactions/trc20?only_confirmed=true&limit=3&contract_address=${USDT_TRC20_CONTRACT}`,
        { headers, signal: AbortSignal.timeout(8000) }
      );
      if (r.ok) {
        const j: any = await r.json().catch(() => ({}));
        results.usdt_trc20 = {
          ok: true,
          status: 'متصل وتلقائي 100% ✓',
          details: `TronGrid + TronScan يعملان مباشرة (${Array.isArray(j?.data) ? j.data.length : 0} حركات حديثة) ${creds.trongridApiKey ? '· مفتاح Pro نشط' : '· وضع مجاني عام'}`,
        };
      } else {
        results.usdt_trc20 = {
          ok: false,
          status: `خطأ شبكة (${r.status})`,
          details: 'TronGrid أعاد حالة غير متوقعة. إضافة TRON-PRO-API-KEY ترفع حد الطلبات.',
        };
      }
    } catch {
      results.usdt_trc20 = { ok: false, status: 'تعذر الوصول', details: 'تعذر الوصول إلى عقدة TRON حالياً.' };
    }
  }

  // 2. USDT BEP20 Live Probe (BSC RPC)
  const bepWallet = String(gwMap.get('usdt_bep20')?.account_address || serverConfig.binanceUsdtBep20 || '').trim();
  if (!bepWallet) {
    results.usdt_bep20 = { ok: false, status: 'غير مضبوط', details: 'عنوان محفظة BEP20 غير محفوظ في بوابات الدفع.' };
  } else {
    try {
      const blockHex = await callBscJsonRpc('eth_blockNumber', []);
      const blockNum = typeof blockHex === 'string' ? parseInt(blockHex, 16) : 0;
      results.usdt_bep20 = {
        ok: blockNum > 0,
        status: blockNum > 0 ? 'متصل وتلقائي 100% ✓' : 'استجابة غير مكتملة',
        details: blockNum > 0
          ? `BSC RPC متصل مباشرة (أحدث بلوك #${blockNum.toLocaleString('en-US')})${creds.bscscanApiKey ? ' · Etherscan V2 احتياطي نشط' : ''}`
          : 'تعذر قراءة رقم البلوك الحالي.',
      };
    } catch {
      results.usdt_bep20 = { ok: false, status: 'تعذر الوصول', details: 'تعذر الاتصال بعقد BNB Smart Chain.' };
    }
  }

  // 3. Binance Pay Live Probe (detect HTTP 451 US geo-block clearly!)
  if (!creds.binanceApiKey || !creds.binanceApiSecret) {
    results.binance = {
      ok: false,
      status: 'مفاتيح غير مضبوطة',
      code: 'MISSING_KEYS',
      details: 'أدخل BINANCE_API_KEY و BINANCE_API_SECRET (بصلاحية القراءة فقط) لتفعيل التحقق الفوري.',
    };
  } else {
    const candidateHosts = Array.from(
      new Set(
        [
          creds.binanceApiBaseUrl,
          'https://api.binance.com',
          'https://api-gcp.binance.com',
          'https://api1.binance.com',
        ].filter(Boolean)
      )
    );
    const keyPairs: Array<[string, string, boolean]> = [
      [creds.binanceApiKey, creds.binanceApiSecret, false],
      [creds.binanceApiSecret, creds.binanceApiKey, true],
    ];
    let binanceOk = false;
    let saw451 = false;
    let lastStatus = 0;
    let lastCode = 0;
    let lastErrMsg = '';
    outerServerBinanceProbe: for (const host of candidateHosts) {
      for (const [kId, kSec, isSwapped] of keyPairs) {
        try {
          const query = `timestamp=${Date.now()}&recvWindow=10000&limit=5`;
          const sig = crypto.createHmac('sha256', kSec).update(query).digest('hex');
          const r = await fetch(`${host}/sapi/v1/pay/transactions?${query}&signature=${sig}`, {
            headers: { 'X-MBX-APIKEY': kId },
            signal: AbortSignal.timeout(8000),
          });
          lastStatus = r.status;
          if (r.ok) {
            binanceOk = true;
            results.binance = {
              ok: true,
              status: 'متصل وتلقائي 100% ✓',
              details: `تم الاتصال المباشر بنجاح عبر ${new URL(host).hostname}${isSwapped ? ' (تم تصحيح ترتيب Key/Secret تلقائياً)' : ''}.`,
            };
            break outerServerBinanceProbe;
          }
          const errBody: any = await r.json().catch(() => ({}));
          lastCode = Number(errBody?.code || 0);
          lastErrMsg = String(errBody?.msg || r.statusText || '');
          if (r.status === 451) {
            saw451 = true;
            break;
          }
          if (lastCode === -2008 && !isSwapped) {
            continue;
          }
          break outerServerBinanceProbe;
        } catch (e: any) {
          lastErrMsg = String(e?.message || 'Network error');
          break;
        }
      }
    }
    if (!binanceOk && saw451) {
      const sbCfg = getSupabaseServerConfig();
      const authHeader = String(req.headers.authorization || '').trim();
      const cookieHeader = String(req.headers.cookie || '').trim();
      if (sbCfg && (authHeader || cookieHeader)) {
        try {
          const relayHeaders: Record<string, string> = {
            'x-region': 'eu-central-1',
            'x-alisim-relay': '1',
          };
          if (authHeader) relayHeaders.Authorization = authHeader;
          if (cookieHeader) relayHeaders.Cookie = cookieHeader;
          const relayResp = await fetch(`${sbCfg.url}/functions/v1/api/admin/payments/test-connections`, {
            method: 'POST',
            headers: relayHeaders,
            signal: AbortSignal.timeout(15000),
          });
          if (relayResp.ok) {
            const relayJson: any = await relayResp.json().catch(() => null);
            if (relayJson?.results?.binance) {
              results.binance = relayJson.results.binance;
              binanceOk = true;
            }
          }
        } catch {
          // keep local result
        }
      }
    }
    if (!binanceOk) {
      if (saw451) {
        results.binance = {
          ok: false,
          status: 'حظر جغرافي (HTTP 451)',
          code: 'GEO_BLOCKED_451',
          details:
            'خادم الاستضافة في أمريكا محظور جغرافياً من Binance (HTTP 451). أضف رابط Cloudflare Worker relay في خانة "رابط وسيط Binance" أعلاه.',
        };
      } else if (lastCode === -2008) {
        results.binance = {
          ok: false,
          status: 'مفتاح API غير صالح (-2008)',
          code: 'INVALID_API_KEY',
          details:
            'رفضت Binance المفتاح برسالة (Invalid Api-Key ID). المفتاح المحفوظ محذوف أو منتهي الصلاحية على حسابك في Binance — يرجى إنشاء مفتاح جديد (Enable Reading فقط) وحفظه أدناه.',
        };
      } else {
        results.binance = {
          ok: false,
          status: `رفض من Binance (${lastStatus || 'ERR'})`,
          code: 'AUTH_OR_IP_ERROR',
          details: lastErrMsg || 'تأكد من تفعيل صلاحية Enable Reading وعدم تقييد IP على مفتاح Binance API.',
        };
      }
    }
  }

  // 4. ShamCash (Manual Verification) & 5. Syriatel Cash Webhook Readiness
  const shamAddr = String(gwMap.get('shamcash')?.account_address || '').trim();
  results.shamcash = {
    ok: Boolean(shamAddr),
    status: shamAddr ? 'دفع يدوي جاهز ✓' : 'أضف عنوان المحفظة',
    details: 'التحقق وقبول طلبات الشحن يتم يدوياً من لوحة الإدارة بعد مراجعة إشعار التحويل.',
  };

  const syAddr = String(gwMap.get('syriatel')?.account_address || '').trim();
  results.syriatel = {
    ok: Boolean(creds.syriatelWebhookSecret && syAddr),
    status: creds.syriatelWebhookSecret && syAddr ? 'جاهز للمطابقة التلقائية ✓' : 'بانتظار مفتاح Webhook',
    details: creds.syriatelWebhookSecret
      ? 'رابط /api/webhooks/syriatel ومفتاح الأمان مفعلان — رسائل سيرياتيل كاش تُطابق تلقائياً عبر MacroDroid.'
      : 'أدخل مفتاح أمان سيرياتيل كاش أعلاه واربطه بـ MacroDroid على هاتف التاجر للتفعيل التلقائي.',
  };

  return res.json({ ok: true, results, testedAt: Date.now() });
});

// Direct Real Verification Endpoint for Binance Pay, USDT-TRC20, and USDT-BEP20 (No fake temporary invoice)
app.post('/api/payments/direct-verify', async (req, res) => {
  const clientIp = req.ip || 'unknown';
  const authUser = await resolveAuthUserFromRequest(req);
  if (!authUser) {
    return res.status(401).json({ error: 'يرجى تسجيل الدخول إلى حسابك أولاً لإتمام عملية الشحن.' });
  }
  const restriction = checkUserRestriction(authUser);
  if (restriction.blocked) {
    return res.status(403).json({ error: restriction.error, code: 'ACCOUNT_RESTRICTED' });
  }
  if (securityPolicy.autoPaymentsPanicStop) {
    return res.status(503).json({
      code: 'PANIC_STOP',
      error: 'الشحن التلقائي متوقف مؤقتاً من قِبل الإدارة للصيانة والأمان.',
    });
  }
  if (!checkPaymentRateLimit(`direct_verify_${clientIp}`)) {
    return res.status(429).json({
      error: 'تجاوزت الحد المسموح من محاولات التحقق في الدقيقة. يرجى الانتظار قليلاً.',
    });
  }

  const gateway = String(req.body?.gateway || '').trim().toLowerCase();
  const cleanRef = String(req.body?.referenceId || req.body?.txHash || '').trim();
  const requestedAmount = Number(req.body?.amountUsd || req.body?.amount || 0);
  const receiptImageUrl = req.body?.receiptImageUrl ? String(req.body.receiptImageUrl).trim() : undefined;

  if (!['binance', 'usdt_trc20', 'usdt_bep20'].includes(gateway)) {
    return res.status(400).json({ error: 'هذه البوابة لا تدعم التحقق المباشر عبر الشبكات الرقمية أو Binance.' });
  }
  if (!cleanRef || cleanRef.length < 6) {
    return res.status(400).json({ error: 'يرجى إدخال رمز العملية (Order ID / TxHash) الصحيح.' });
  }

  const normRef = normalizePaymentRef(cleanRef);
  const existingDbRef = await supabaseSelect<any>(
    'topup_requests',
    `?reference_id=ilike.${encodeURIComponent(cleanRef)}&status=in.(PENDING,APPROVED)&limit=1`
  );
  if (existingDbRef.length > 0 || usedPaymentReferences.has(cleanRef) || usedReferenceRegistry.has(normRef)) {
    return res.status(409).json({
      code: 'DUPLICATE_REFERENCE_ID',
      error: 'رمز العملية / TxHash هذا مستخدم مسبقاً في عملية أخرى ولا يمكن تكراره.',
    });
  }

  // Load real destination wallet from Supabase payment_gateways + payment API credentials
  const [gwRows, payCreds] = await Promise.all([
    supabaseSelect<any>('payment_gateways', `?code=eq.${encodeURIComponent(gateway)}&limit=1`),
    getEffectivePaymentApiCredentials(),
  ]);
  const gwRow = gwRows[0] || null;
  const walletAddress =
    String(gwRow?.account_address || '').trim() ||
    (gateway === 'binance'
      ? serverConfig.binancePayId
      : gateway === 'usdt_trc20'
      ? serverConfig.binanceUsdtTrc20
      : serverConfig.binanceUsdtBep20);
  const minTopUp = Math.max(0.1, Number(gwRow?.min_topup_amount || 1));

  if (!walletAddress) {
    return res.status(400).json({ error: 'عنوان محفظة الاستلام غير مضبوط لهذه البوابة في لوحة الإدارة.' });
  }
  if (Number.isFinite(requestedAmount) && requestedAmount > 0 && requestedAmount < minTopUp * 0.999) {
    return res.status(400).json({
      error: `الحد الأدنى للشحن عبر هذه الطريقة هو ${minTopUp} ${String(gwRow?.currency || 'USDT')}.`,
    });
  }

  const lookbackMs = Date.now() - 48 * 3600_000;
  let verifiedUsd: number | null = null;
  let verificationMode = '';

  if (gateway === 'usdt_trc20') {
    if (!/^[a-fA-F0-9]{64}$/.test(cleanRef)) {
      return res.status(400).json({
        error: 'صيغة TxHash لشبكة TRON TRC20 يجب أن تكون 64 محرفاً سداسياً بدون 0x.',
      });
    }
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (payCreds.trongridApiKey) headers['TRON-PRO-API-KEY'] = payCreds.trongridApiKey;

    let actualUsdt: number | null = null;
    let blockTs = 0;

    // Layer 1: TronScan Direct TxHash Lookup (works even if tx is older than last 100 account txs)
    try {
      const scanResp = await fetch(
        `https://apilist.tronscanapi.com/api/transaction-info?hash=${encodeURIComponent(cleanRef)}`,
        { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10000) }
      );
      if (scanResp.ok) {
        const scanJson: any = await scanResp.json().catch(() => ({}));
        const confirmed = Boolean(scanJson?.confirmed);
        const contractRet = String(scanJson?.contractRet || '').toUpperCase();
        const transfers: any[] = Array.isArray(scanJson?.trc20TransferInfo) ? scanJson.trc20TransferInfo : [];
        const trc20Match = transfers.find(
          (t) =>
            String(t?.contract_address || '').trim() === USDT_TRC20_CONTRACT &&
            String(t?.to_address || '').trim() === walletAddress
        );
        if (confirmed && contractRet === 'SUCCESS' && trc20Match) {
          const decimals = Number(trc20Match?.decimals ?? 6);
          actualUsdt = Number(trc20Match?.amount_str || 0) / Math.pow(10, decimals);
          blockTs = Number(scanJson?.timestamp || 0);
          verificationMode = 'LIVE_TRONSCAN_TRC20';
        }
      }
    } catch {
      // Proceed to Layer 2 (TronGrid)
    }

    // Layer 2: TronGrid Account TRC20 API (limit 100)
    if (actualUsdt === null) {
      const resp = await fetch(
        `https://api.trongrid.io/v1/accounts/${encodeURIComponent(walletAddress)}/transactions/trc20?only_confirmed=true&only_to=true&limit=100&contract_address=${USDT_TRC20_CONTRACT}`,
        { headers, signal: AbortSignal.timeout(12000) }
      ).catch(() => null);
      if (resp && resp.ok) {
        const json: any = await resp.json().catch(() => ({}));
        const list: any[] = Array.isArray(json?.data) ? json.data : [];
        const matched = list.find(
          (tx) =>
            String(tx?.transaction_id || '').trim().toLowerCase() === cleanRef.toLowerCase() &&
            String(tx?.to || '').trim() === walletAddress &&
            String(tx?.token_info?.address || '').trim() === USDT_TRC20_CONTRACT
        );
        if (matched) {
          const decimals = Number(matched?.token_info?.decimals ?? 6);
          actualUsdt = Number(matched?.value || 0) / Math.pow(10, decimals);
          blockTs = Number(matched?.block_timestamp || 0);
          verificationMode = 'LIVE_TRONGRID_TRC20';
        }
      }
    }

    // Layer 3: TronGrid Transaction Events API
    if (actualUsdt === null) {
      const evResp = await fetch(
        `https://api.trongrid.io/v1/transactions/${encodeURIComponent(cleanRef)}/events`,
        { headers, signal: AbortSignal.timeout(10000) }
      ).catch(() => null);
      if (evResp && evResp.ok) {
        const evJson: any = await evResp.json().catch(() => ({}));
        const events: any[] = Array.isArray(evJson?.data) ? evJson.data : [];
        const evMatch = events.find(
          (ev) =>
            String(ev?.event_name || '') === 'Transfer' &&
            String(ev?.contract_address || '').trim() === USDT_TRC20_CONTRACT &&
            String(ev?.result?.to || '').trim() === walletAddress
        );
        if (evMatch) {
          actualUsdt = Number(evMatch?.result?.value || 0) / 1_000_000;
          blockTs = Number(evMatch?.block_timestamp || 0);
          verificationMode = 'LIVE_TRONGRID_EVENTS_TRC20';
        }
      }
    }

    if (actualUsdt === null) {
      return res.status(400).json({
        error: 'لم يتم تأكيد هذه المعاملة الواردة إلى محفظة TRC20 بعد. انتظر دقيقة بعد الإرسال وحاول مجدداً.',
      });
    }
    if (blockTs > 0 && blockTs < lookbackMs) {
      return res.status(400).json({ error: 'هذه المعاملة قديمة جداً (أكثر من 48 ساعة) ولا يمكن استخدامها.' });
    }
    if (actualUsdt < minTopUp) {
      return res.status(400).json({
        error: `المبلغ الواصل (${actualUsdt.toFixed(2)} USDT) أقل من الحد الأدنى (${minTopUp} USDT).`,
      });
    }
    verifiedUsd = Number(actualUsdt.toFixed(2));
  } else if (gateway === 'usdt_bep20') {
    if (!/^0x[a-fA-F0-9]{64}$/.test(cleanRef)) {
      return res.status(400).json({
        error: 'صيغة TxHash لشبكة BSC BEP20 يجب أن تبدأ بـ 0x وطولها 66 محرفاً.',
      });
    }
    let receipt = await callBscJsonRpc('eth_getTransactionReceipt', [cleanRef]).catch(() => null);
    if (!receipt && payCreds.bscscanApiKey) {
      try {
        const esResp = await fetch(
          `https://api.etherscan.io/v2/api?chainid=56&module=proxy&action=eth_getTransactionReceipt&txhash=${encodeURIComponent(cleanRef)}&apikey=${encodeURIComponent(payCreds.bscscanApiKey)}`,
          { signal: AbortSignal.timeout(10000) }
        );
        if (esResp.ok) {
          const esJson: any = await esResp.json().catch(() => ({}));
          if (esJson?.result && typeof esJson.result === 'object') {
            receipt = esJson.result;
          }
        }
      } catch {
        // ignore fallback error
      }
    }
    if (!receipt) {
      return res.status(400).json({
        error: 'لم يتم العثور على المعاملة على شبكة BNB Smart Chain بعد. انتظر تأكيد البلوك ثم أعد المحاولة.',
      });
    }
    if (String(receipt.status || '').toLowerCase() !== '0x1') {
      return res.status(400).json({ error: 'هذه المعاملة فاشلة (Failed) على شبكة BEP20.' });
    }
    const cleanWallet = walletAddress.toLowerCase();
    const expectedToTopic = `0x${cleanWallet.replace(/^0x/, '').padStart(64, '0')}`;
    const logs: any[] = Array.isArray(receipt.logs) ? receipt.logs : [];
    const transferLog = logs.find((log) => {
      const contract = String(log?.address || '').toLowerCase();
      const topics: string[] = Array.isArray(log?.topics) ? log.topics : [];
      return (
        contract === USDT_BEP20_CONTRACT &&
        topics.length >= 3 &&
        String(topics[0]).toLowerCase() === ERC20_TRANSFER_TOPIC &&
        String(topics[2]).toLowerCase() === expectedToTopic
      );
    });
    if (!transferLog) {
      return res.status(400).json({
        error: 'المعاملة لا تحتوي على تحويل USDT (BEP20) وارد إلى عنوان محفظة المنصة.',
      });
    }
    if (receipt.blockNumber) {
      const block = await callBscJsonRpc('eth_getBlockByNumber', [receipt.blockNumber, false]).catch(() => null);
      if (block?.timestamp) {
        const blockTsMs = parseInt(String(block.timestamp), 16) * 1000;
        if (blockTsMs < lookbackMs) {
          return res.status(400).json({ error: 'هذه المعاملة قديمة جداً (أكثر من 48 ساعة) ولا يمكن استخدامها.' });
        }
      }
    }
    const rawWei = BigInt(String(transferLog.data || '0x0'));
    const actualUsdt = Number(rawWei / BigInt(10 ** 12)) / 1_000_000;
    if (actualUsdt < minTopUp) {
      return res.status(400).json({
        error: `المبلغ الواصل (${actualUsdt.toFixed(2)} USDT) أقل من الحد الأدنى (${minTopUp} USDT).`,
      });
    }
    verifiedUsd = Number(actualUsdt.toFixed(2));
    verificationMode = 'LIVE_BSC_BEP20_RPC';
  } else if (gateway === 'binance') {
    const apiKey = payCreds.binanceApiKey;
    const apiSecret = payCreds.binanceApiSecret;
    if (!apiKey || !apiSecret) {
      return res.status(503).json({
        code: 'BINANCE_KEYS_MISSING',
        error: 'مفاتيح التحقق التلقائي لـ Binance API غير مضبوطة في لوحة الإدارة بعد.',
      });
    }

    const candidateHosts = Array.from(
      new Set(
        [
          payCreds.binanceApiBaseUrl,
          'https://api.binance.com',
          'https://api-gcp.binance.com',
          'https://api1.binance.com',
          'https://api3.binance.com',
          'https://api4.binance.com',
        ].filter(Boolean)
      )
    );
    const keyPairs: Array<[string, string, boolean]> = [
      [apiKey, apiSecret, false],
      [apiSecret, apiKey, true],
    ];
    let connectedHost: string | null = null;
    let geoBlocked451 = false;
    let lastBinanceCode = 0;
    let lastBinanceMsg = '';
    let binanceMatchedUsd: number | null = null;
    const targetUpper = cleanRef.toUpperCase();

    outerServerBinanceVerify: for (const host of candidateHosts) {
      for (const [kId, kSec, isSwapped] of keyPairs) {
        try {
          const timestamp = Date.now();
          const payQuery = `timestamp=${timestamp}&recvWindow=10000&limit=100`;
          const paySig = crypto.createHmac('sha256', kSec).update(payQuery).digest('hex');
          const resp = await fetch(`${host}/sapi/v1/pay/transactions?${payQuery}&signature=${paySig}`, {
            headers: { 'X-MBX-APIKEY': kId },
            signal: AbortSignal.timeout(10000),
          });
          if (resp.status === 451) {
            geoBlocked451 = true;
            break;
          }
          if (resp.status >= 500) break;
          if (!resp.ok) {
            const errJson: any = await resp.json().catch(() => ({}));
            lastBinanceCode = Number(errJson?.code || resp.status);
            lastBinanceMsg = String(errJson?.msg || resp.statusText || '');
            if (lastBinanceCode === -2008 && !isSwapped) {
              continue;
            }
            break outerServerBinanceVerify;
          }
          connectedHost = host;
          const json: any = await resp.json().catch(() => ({}));
          const list: any[] = Array.isArray(json?.data) ? json.data : [];
          const matched = list.find((tx) => {
            const oid = String(tx?.orderId || '').trim().toUpperCase();
            const tid = String(tx?.transactionId || '').trim().toUpperCase();
            const amt = Number(tx?.amount || 0);
            return amt > 0 && ((oid && oid === targetUpper) || (tid && tid === targetUpper));
          });
          if (matched) {
            const currency = String(matched?.currency || 'USDT').toUpperCase();
            if (!['USDT', 'USDC', 'FDUSD', 'BUSD'].includes(currency)) {
              return res.status(400).json({ error: `العملة المستلمة (${currency}) غير مدعومة، يرجى التحويل بعملة USDT.` });
            }
            const amt = Number(matched?.amount || 0);
            if (!Number.isFinite(amt) || amt < minTopUp) {
              return res.status(400).json({ error: `المبلغ الواصل (${amt} USDT) أقل من الحد الأدنى (${minTopUp} USDT).` });
            }
            binanceMatchedUsd = Number(amt.toFixed(2));
            break outerServerBinanceVerify;
          }

          // Secondary check: Binance Capital Deposit History (Internal/Off-chain Transfers)
          const depQuery = `coin=USDT&status=1&limit=100&timestamp=${Date.now()}&recvWindow=10000`;
          const depSig = crypto.createHmac('sha256', kSec).update(depQuery).digest('hex');
          const depResp = await fetch(`${host}/sapi/v1/capital/deposit/hisrec?${depQuery}&signature=${depSig}`, {
            headers: { 'X-MBX-APIKEY': kId },
            signal: AbortSignal.timeout(10000),
          }).catch(() => null);
          if (depResp && depResp.ok) {
            const depList: any[] = await depResp.json().catch(() => []);
            const depMatch = Array.isArray(depList)
              ? depList.find((d) => {
                  const txId = String(d?.txId || '').trim().toUpperCase();
                  const cleanTx = txId.replace(/^OFF-CHAIN\s+TRANSFER\s+/i, '').trim();
                  return txId === targetUpper || cleanTx === targetUpper;
                })
              : null;
            if (depMatch) {
              const amt = Number(depMatch?.amount || 0);
              if (!Number.isFinite(amt) || amt < minTopUp) {
                return res.status(400).json({ error: `المبلغ الواصل (${amt} USDT) أقل من الحد الأدنى (${minTopUp} USDT).` });
              }
              binanceMatchedUsd = Number(amt.toFixed(2));
              break outerServerBinanceVerify;
            }
          }
          break outerServerBinanceVerify;
        } catch {
          break;
        }
      }
    }

    // Automatically relay Binance verification via our Frankfurt (eu-central-1) Supabase Edge Function when US server gets HTTP 451
    if (!connectedHost && geoBlocked451) {
      const sbCfg = getSupabaseServerConfig();
      const authHeader = String(req.headers.authorization || '').trim();
      const cookieHeader = String(req.headers.cookie || '').trim();
      if (sbCfg && (authHeader || cookieHeader)) {
        try {
          const relayHeaders: Record<string, string> = {
            'Content-Type': 'application/json',
            'x-region': 'eu-central-1',
            'x-alisim-relay': '1',
          };
          if (authHeader) relayHeaders.Authorization = authHeader;
          if (cookieHeader) relayHeaders.Cookie = cookieHeader;
          const relayResp = await fetch(`${sbCfg.url}/functions/v1/api/payments/direct-verify`, {
            method: 'POST',
            headers: relayHeaders,
            body: JSON.stringify(req.body || {}),
            signal: AbortSignal.timeout(15000),
          });
          const relayJson: any = await relayResp.json().catch(() => ({ error: 'تعذر الاتصال بخادم التحقق الأوروبي.' }));
          if (relayResp.ok && typeof relayJson?.walletUsd === 'number') {
            authUser.balanceUsd = Number(relayJson.walletUsd);
            userWalletUsd = authUser.balanceUsd;
          }
          return res.status(relayResp.status).json(relayJson);
        } catch {
          // Fall through to honest error below
        }
      }
    }

    if (connectedHost && binanceMatchedUsd === null) {
      return res.status(400).json({
        code: 'BINANCE_TX_NOT_FOUND',
        error: 'لم يتم العثور على حوالة USDT واردة في حساب Binance Pay بهذا الرمز (Order ID). تأكد من إتمام التحويل وصحة الرمز وأعد المحاولة بعد ثوانٍ.',
      });
    }

    if (!connectedHost && binanceMatchedUsd === null) {
      if (lastBinanceCode === -2008) {
        return res.status(503).json({
          code: 'BINANCE_INVALID_API_KEY',
          error: 'فشل التحقق التلقائي: مفتاح Binance API المحفوظ غير صالح أو منتهي الصلاحية لدى Binance (Invalid Api-Key ID). يرجى تحديثه في لوحة الإدارة (بصلاحية Enable Reading فقط).',
        });
      }
      if (lastBinanceCode === -2015) {
        return res.status(503).json({
          code: 'BINANCE_PERMISSION_DENIED',
          error: 'فشل التحقق التلقائي: مفتاح Binance API مقيّد بالـ IP أو ينقصه صلاحية القراءة (Enable Reading). يرجى تعديل صلاحيات المفتاح في Binance.',
        });
      }
      return res.status(503).json({
        code: geoBlocked451 ? 'BINANCE_GEO_BLOCKED' : 'BINANCE_API_UNAVAILABLE',
        error: geoBlocked451
          ? 'تعذر الوصول التلقائي إلى خادم Binance بسبب الحظر الجغرافي (HTTP 451). يرجى ضبط رابط وسيط Binance في لوحة الإدارة.'
          : `تعذر التحقق التلقائي من Binance حالياً (${lastBinanceMsg || 'خطأ اتصال'}). يرجى المحاولة بعد قليل.`,
      });
    }

    verifiedUsd = binanceMatchedUsd;
    verificationMode = 'LIVE_BINANCE_API';
  }

  if (!verifiedUsd || verifiedUsd <= 0) {
    return res.status(400).json({ error: 'تعذر التحقق من قيمة الحوالة.' });
  }

  // Credit exact verified on-chain / Binance amount atomically
  const creditedUsd = Number(verifiedUsd.toFixed(2));
  const creditedSyp = Math.round(creditedUsd * serverConfig.usdToSypRate);

  const wRows = await supabaseSelect<any>('user_wallets', `?user_id=eq.${encodeURIComponent(authUser.id)}&limit=1`);
  const prevBal = wRows[0] ? Number(wRows[0].balance_usd ?? authUser.balanceUsd ?? 0) : Number(authUser.balanceUsd || 0);
  const newBalanceUsd = Number((prevBal + creditedUsd).toFixed(2));
  authUser.balanceUsd = newBalanceUsd;
  userWalletUsd = newBalanceUsd;

  usedPaymentReferences.add(cleanRef);
  usedReferenceRegistry.set(normRef, {
    userId: authUser.id,
    userNameAr: authUser.nameAr,
    gatewayId: gateway,
    status: 'VERIFIED',
    createdAt: Date.now(),
  });
  persistUsedReferences();

  const gatewayLabelAr = gwRow?.name_ar || gateway;
  const tx = {
    id: `PAY-${Date.now().toString().slice(-5)}-${crypto.randomBytes(2).toString('hex')}`,
    gateway,
    gatewayLabelAr,
    referenceId: cleanRef,
    amountOriginal: creditedUsd,
    currencyOriginal: 'USDT',
    creditedUsd,
    creditedSyp,
    status: 'VERIFIED',
    verificationMode,
    createdAt: Date.now(),
    note: `تحقق مباشر من الشبكة (${verificationMode})`,
  };
  paymentHistory.unshift(tx);
  persistOrdersAndPayments();

  await Promise.all([
    supabaseUpsert(
      'topup_requests',
      [
        {
          id: tx.id,
          user_id: authUser.id,
          user_name_ar: authUser.nameAr,
          gateway_id: gwRow?.id || gateway,
          gateway_name_ar: gatewayLabelAr,
          reference_id: cleanRef,
          amount_original: creditedUsd,
          currency_original: 'USDT',
          equivalent_usd: creditedUsd,
          equivalent_syp: creditedSyp,
          status: 'APPROVED',
          created_at: new Date(tx.createdAt).toISOString(),
          processed_at: new Date().toISOString(),
        },
      ],
      'id'
    ),
    supabaseSyncWallet(authUser.id, authUser.nameAr, authUser.email, newBalanceUsd, authUser.role),
    supabasePatch('auth_users', `id=eq.${encodeURIComponent(authUser.id)}`, { balance_usd: newBalanceUsd }),
    supabaseInsertActivityLog(
      'TOPUP_APPROVE',
      `شحن آلي مؤكد عبر ${gatewayLabelAr}`,
      `عملية #${cleanRef} بقيمة $${creditedUsd.toFixed(2)} (${verificationMode})`,
      creditedUsd,
      0
    ),
    pushAccountNotificationToDb(
      authUser.id,
      'wallet',
      `تم شحن رصيدك فوراً (+$${creditedUsd.toFixed(2)})`,
      `تم تأكيد الحوالة #${cleanRef} عبر ${gatewayLabelAr} وإضافتها لمحفظتك.`
    ),
  ]);

  res.json({
    ok: true,
    transaction: tx,
    walletUsd: newBalanceUsd,
    walletSyp: Math.round(newBalanceUsd * serverConfig.usdToSypRate),
    verificationMode,
    message: `تم التحقق الفوري من الشبكة وإضافة $${creditedUsd.toFixed(2)} إلى رصيد محفظتك بنجاح!`,
  });
});

// Legacy direct verify endpoint (ShamCash & Syriatel strictly routed cleanly)
app.post('/api/payments/verify', async (req, res) => {
  const clientIp = req.ip || 'unknown';
  const authUser = await resolveAuthUserFromRequest(req);
  if (authUser) {
    const restriction = checkUserRestriction(authUser);
    if (restriction.blocked) {
      return res.status(403).json({ error: restriction.error, code: 'ACCOUNT_RESTRICTED' });
    }
  }

  const { gateway, referenceId, amount, currency } = req.body;

  if (gateway === 'shamcash' || gateway === 'syriatel') {
    return res.status(422).json({
      code: 'MANUAL_REVIEW_REQUIRED',
      error: 'استخدم نموذج التحويل الخاص بهذه البوابة لإتمام الشحن.',
    });
  }

  if (securityPolicy.autoPaymentsPanicStop) {
    return res.status(422).json({
      code: 'MANUAL_REVIEW_REQUIRED',
      error: 'الشحن التلقائي متوقف مؤقتاً بوضع الأمان (Panic Stop). تم تحويل الطلب للمراجعة اليدوية.',
    });
  }

  if (!checkPaymentRateLimit(clientIp)) {
    return res.status(429).json({
      error: 'تجاوزت الحد المسموح من محاولات التحقق. يرجى الانتظار قليلاً.',
    });
  }

  const cleanRef = String(referenceId || '').trim();
  const numAmount = Number(amount);

  if (!cleanRef || cleanRef.length < 6) {
    return res.status(400).json({
      error: 'يرجى إدخال رقم عملية التحويل / Order ID بشكل صحيح (6 محارف على الأقل).',
    });
  }

  if (isNaN(numAmount) || numAmount <= 0) {
    return res.status(400).json({
      error: 'يرجى إدخال المبلغ المحول بشكل صحيح.',
    });
  }

  const normRef = normalizePaymentRef(cleanRef);
  if (usedPaymentReferences.has(cleanRef) || usedReferenceRegistry.has(normRef)) {
    recordFraudStrike({
      user: authUser,
      ipAddress: clientIp,
      eventType: 'DUPLICATE_REF_ATTEMPT',
      points: 35,
      details: `محاولة تكرار رقم عملية دفع تلقائي #${cleanRef} (${gateway})`,
    });
    return res.status(409).json({
      code: 'DUPLICATE_REFERENCE_ID',
      error: 'رقم عملية التحويل هذا تم استخدامه وشحنه مسبقاً (عبر هذا الحساب أو حساب آخر)! تم تسجيل المحاولة في سجل الأمان.',
    });
  }

  let creditedUsd = 0;
  let creditedSyp = 0;
  if (currency === 'SYP') {
    creditedSyp = Math.round(numAmount);
    creditedUsd = Number((numAmount / serverConfig.usdToSypRate).toFixed(2));
  } else if (currency === 'TRY') {
    creditedUsd = Number((numAmount / (serverConfig.usdToTryRate || 34.5)).toFixed(2));
    creditedSyp = Math.round(creditedUsd * serverConfig.usdToSypRate);
  } else {
    creditedUsd = Number(numAmount.toFixed(2));
    creditedSyp = Math.round(creditedUsd * serverConfig.usdToSypRate);
  }

  if (creditedUsd < 0.5) {
    return res.status(400).json({
      error: 'الحد الأدنى للشحن التلقائي يعادل 0.50 دولار أمريكي.',
    });
  }

  if (gateway === 'binance') {
    const binanceCheck = await verifyBinancePayExactTransaction(
      cleanRef,
      creditedUsd,
      Date.now() - 24 * 3600_000
    );
    if (binanceCheck.mode === 'LIVE_BINANCE_API' && binanceCheck.verified) {
      if (binanceCheck.confirmedAmountUsd) {
        creditedUsd = binanceCheck.confirmedAmountUsd;
        creditedSyp = Math.round(creditedUsd * serverConfig.usdToSypRate);
      }
    } else {
      return res.status(422).json({
        code: 'MANUAL_REVIEW_REQUIRED',
        error: 'تم تحويل طلب Binance Pay للمراجعة والاعتماد السريع من الإدارة.',
      });
    }
  } else {
    return res.status(422).json({
      code: 'MANUAL_REVIEW_REQUIRED',
      error: 'يرجى استخدام التحقق المباشر أو إرسال الطلب للمراجعة.',
    });
  }

  usedPaymentReferences.add(cleanRef);
  usedReferenceRegistry.set(normRef, {
    userId: authUser?.id || 'guest',
    userNameAr: authUser?.nameAr || 'عميل المنصة',
    gatewayId: String(gateway),
    status: 'VERIFIED',
    createdAt: Date.now(),
  });
  persistUsedReferences();
  userWalletUsd = Number((userWalletUsd + creditedUsd).toFixed(2));

  if (authUser) {
    authUser.balanceUsd = Number((authUser.balanceUsd + creditedUsd).toFixed(2));
  }

  const tx = {
    id: `PAY-${Date.now().toString().slice(-5)}`,
    gateway,
    gatewayLabelAr: `Binance Pay (ID: ${serverConfig.binancePayId})`,
    referenceId: cleanRef,
    amountOriginal: numAmount,
    currencyOriginal: currency || 'USD',
    creditedUsd,
    creditedSyp,
    status: 'VERIFIED',
    verificationMode: 'LIVE_BINANCE_API_VERIFIED',
    createdAt: Date.now(),
    note: `تم التحقق المباشر عبر Binance API للعملية #${cleanRef}`,
  };

  paymentHistory.unshift(tx);
  persistOrdersAndPayments();

  res.json({
    transaction: tx,
    walletUsd: authUser ? authUser.balanceUsd : userWalletUsd,
    walletSyp: Math.round((authUser ? authUser.balanceUsd : userWalletUsd) * serverConfig.usdToSypRate),
    verificationMode: 'LIVE_BINANCE_API_VERIFIED',
  });
});

// ============================================================================
// SERVER-SIDE SUPABASE STATUS & SYNC ENDPOINTS (Never exposes keys to browser)
// ============================================================================
app.get('/api/supabase/status', async (_req, res) => {
  const state = await checkSupabaseHealth();
  res.json(state);
});

app.post('/api/supabase/sync', requireAdmin, async (req, res) => {
  const cfg = getSupabaseServerConfig();
  if (!cfg) {
    return res.status(503).json({
      ok: false,
      syncedTables: 0,
      message: 'متغيرات SUPABASE_URL و SUPABASE_ANON_KEY غير مضبوطة على الخادم.',
    });
  }

  const health = await checkSupabaseHealth();
  if (!health.tablesReady) {
    return res.status(412).json({
      ok: false,
      syncedTables: 0,
      tablesReady: false,
      message: health.message,
    });
  }

  const headers = buildSupabaseHeaders(cfg.key, {
    Prefer: 'resolution=merge-duplicates,return=minimal',
  });

  const body = req.body || {};
  let syncedTables = 0;

  try {
    // 1. app_settings (preserve existing stored Base64 logo if incoming URL is our own /brand-icon.png proxy)
    let cmsToPersist = body.cmsConfig && typeof body.cmsConfig === 'object' ? { ...body.cmsConfig } : {};
    if (typeof cmsToPersist.siteLogoUrl === 'string' && cmsToPersist.siteLogoUrl.includes('/brand-icon.png')) {
      const existingBrand = await loadLatestBrandCmsForManifest();
      if (existingBrand.siteLogoUrl && existingBrand.siteLogoUrl.startsWith('data:image/')) {
        cmsToPersist.siteLogoUrl = existingBrand.siteLogoUrl;
      }
    }
    const rSettings = await fetch(`${cfg.url}/rest/v1/app_settings`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        id: 'global_config',
        platform_name: String(cmsToPersist?.platformName || 'alisim'),
        sms_markup_percent: serverConfig.smsMarkupPercent,
        esim_markup_percent: serverConfig.esimMarkupPercent,
        usd_to_syp_rate: serverConfig.usdToSypRate,
        usd_to_try_rate: serverConfig.usdToTryRate,
        usd_to_usdt_rate: 1,
        rub_to_usd_rate: serverConfig.rubToUsdRate,
        cms_payload: cmsToPersist,
      }),
    });
    if (rSettings.ok || rSettings.status === 201 || rSettings.status === 204) syncedTables++;

    // 2. user_wallets (merge real server authUsers)
    const usersList = Array.from(authUsers.values()).map((u) => ({
      user_id: u.id,
      user_name_ar: u.nameAr,
      email_or_phone: u.email,
      balance_usd: u.balanceUsd,
      total_spent_usd: u.totalSpentUsd,
      orders_count: u.ordersCount,
      role: u.role,
      vip_discount_percent: u.resellerDiscountPercent || 0,
    }));
    if (usersList.length > 0) {
      const rUsers = await fetch(`${cfg.url}/rest/v1/user_wallets`, {
        method: 'POST',
        headers,
        body: JSON.stringify(usersList),
      });
      if (rUsers.ok) syncedTables++;
    }

    // 3. pricing_overrides
    if (Array.isArray(body.pricingOverrides) && body.pricingOverrides.length > 0) {
      const ovrPayload = body.pricingOverrides.map((o: any) => ({
        id: o.id,
        target_type: o.targetType,
        target_code: o.targetCode,
        target_name_ar: o.targetNameAr,
        custom_markup_percent: o.customMarkupPercent,
        fixed_price_usd: o.fixedPriceUsd,
        is_hidden: Boolean(o.isHidden),
      }));
      const rOvr = await fetch(`${cfg.url}/rest/v1/pricing_overrides`, {
        method: 'POST',
        headers,
        body: JSON.stringify(ovrPayload),
      });
      if (rOvr.ok) syncedTables++;
    }

    // 4. payment_gateways + extended metadata (badges, icons, QR images, custom fields)
    if (Array.isArray(body.paymentGateways) && body.paymentGateways.length > 0) {
      const nowIso = new Date().toISOString();
      const existingGwMeta = await getKvValue<Record<string, PaymentGatewayMetaEntry>>('payment_gateways_meta', {});
      const metaMap: Record<string, PaymentGatewayMetaEntry> = {};
      const incomingIds = new Set<string>();
      const gwPayload = body.paymentGateways.map((g: any) => {
        const cleanId = String(g.id || '').trim();
        const cleanAddr = String(g.accountAddress || '').trim();
        const code = String(g.code || '').toLowerCase();
        incomingIds.add(cleanId);
        if (code === 'binance') serverConfig.binancePayId = cleanAddr;
        if (code === 'usdt_trc20') serverConfig.binanceUsdtTrc20 = cleanAddr;
        if (code === 'usdt_bep20') serverConfig.binanceUsdtBep20 = cleanAddr;
        if (code === 'shamcash') {
          serverConfig.shamcashWalletAddress = cleanAddr;
          serverConfig.shamcashAccountHolder = String(g.accountHolder || '').trim();
        }
        if (code === 'syriatel') {
          serverConfig.syriatelMerchantCode = cleanAddr;
          serverConfig.syriatelMerchantName = String(g.accountHolder || '').trim();
        }
        const prevMeta = existingGwMeta?.[cleanId] || existingGwMeta?.[code] || {};
        const incomingIcon = typeof g.iconUrl === 'string' ? g.iconUrl.trim() : '';
        const incomingQr = typeof g.qrImageUrl === 'string' ? g.qrImageUrl.trim() : '';
        const resolvedIcon = incomingIcon.includes('/gateway-asset/')
          ? prevMeta.iconUrl
          : sanitizeGatewayMediaUrl(g.iconUrl, 900_000);
        const resolvedQr = incomingQr.includes('/gateway-asset/')
          ? prevMeta.qrImageUrl
          : sanitizeGatewayMediaUrl(g.qrImageUrl, 2_200_000);
        const safeFields = Array.isArray(g.customFields)
          ? g.customFields.slice(0, 15).map((f: any) => ({
              id: String(f?.id || `cf-${Date.now()}`),
              labelAr: String(f?.labelAr || '').trim().slice(0, 80),
              placeholder: typeof f?.placeholder === 'string' ? f.placeholder.trim().slice(0, 100) : undefined,
              type: (['text', 'number', 'tel'].includes(String(f?.type)) ? String(f.type) : 'text') as
                | 'text'
                | 'number'
                | 'tel',
              required: Boolean(f?.required),
            }))
          : undefined;
        metaMap[cleanId] = {
          showInstantBadge: typeof g.showInstantBadge === 'boolean' ? g.showInstantBadge : undefined,
          showVerificationBadge:
            typeof g.showVerificationBadge === 'boolean' ? g.showVerificationBadge : undefined,
          isAutomated: typeof g.isAutomated === 'boolean' ? g.isAutomated : undefined,
          allowReceiptUpload:
            typeof g.allowReceiptUpload === 'boolean' ? g.allowReceiptUpload : undefined,
          requireReceiptUpload:
            typeof g.requireReceiptUpload === 'boolean' ? g.requireReceiptUpload : undefined,
          iconUrl: resolvedIcon,
          qrImageUrl: resolvedQr,
          customFields: safeFields,
        };
        return {
          id: cleanId,
          code: g.code,
          name_ar: String(g.nameAr || g.code || '').trim().slice(0, 120),
          account_address: cleanAddr,
          account_holder: String(g.accountHolder || '').trim().slice(0, 120),
          qr_code_text:
            code === 'binance'
              ? cleanAddr
                ? `BINANCEPAY:${cleanAddr}`
                : ''
              : String(g.qrCodeText || '').trim() || cleanAddr,
          min_topup_amount:
            Number.isFinite(Number(g.minTopUpAmount)) && Number(g.minTopUpAmount) > 0
              ? Number(g.minTopUpAmount)
              : 1,
          currency: g.currency || 'USD',
          is_enabled: Boolean(g.isEnabled),
          instructions_ar: g.instructionsAr || '',
          updated_at: nowIso,
        };
      });
      const existingGwRows = await supabaseSelect<any>('payment_gateways', '?select=id');
      const rGw = await fetch(`${cfg.url}/rest/v1/payment_gateways`, {
        method: 'POST',
        headers,
        body: JSON.stringify(gwPayload),
      });
      await setKvValue('payment_gateways_meta', metaMap);
      cachedGatewayMetaServer = { timestamp: Date.now(), data: metaMap };
      for (const row of existingGwRows) {
        const oldId = String(row.id);
        if (!incomingIds.has(oldId)) {
          await supabaseDelete('payment_gateways', `id=eq.${encodeURIComponent(oldId)}`);
        }
      }
      if (rGw.ok) syncedTables++;
    }

    // 5. topup_requests (from server real queue)
    const serverTopups = serverTopUpRequests.map((r) => ({
      id: r.id,
      user_id: r.userId,
      user_name_ar: r.userNameAr,
      gateway_id: r.gatewayId,
      gateway_name_ar: r.gatewayNameAr,
      reference_id: r.referenceId,
      amount_original: r.amountOriginal,
      currency_original: r.currencyOriginal,
      equivalent_usd: r.equivalentUsd,
      equivalent_syp: r.equivalentSyp,
      status: r.status,
      rejection_reason: r.rejectionReason || null,
    }));
    if (serverTopups.length > 0) {
      const rTop = await fetch(`${cfg.url}/rest/v1/topup_requests`, {
        method: 'POST',
        headers,
        body: JSON.stringify(serverTopups),
      });
      if (rTop.ok) syncedTables++;
    }

    // 6. sms_activations_history
    if (activeSmsOrders.length > 0) {
      const smsPayload = activeSmsOrders.slice(0, 100).map((s) => ({
        id: s.id,
        activation_id: s.activationId || s.id,
        service_code: s.serviceCode,
        service_name_ar: s.serviceNameAr,
        country_id: String(s.countryId),
        country_name_ar: s.countryNameAr,
        iso2: s.iso2 || 'un',
        phone_number: s.phoneNumber,
        base_cost_usd: Number(s.baseCostUsd || 0),
        price_usd: Number(s.priceUsd || 0),
        price_syp: Number(s.priceSyp || 0),
        status: s.status || 'WAITING_SMS',
        sms_code: s.smsCode || null,
        full_sms_text: s.fullSmsText || null,
        expires_at: new Date(s.expiresAt || Date.now() + 1200_000).toISOString(),
      }));
      const rSms = await fetch(`${cfg.url}/rest/v1/sms_activations_history`, {
        method: 'POST',
        headers,
        body: JSON.stringify(smsPayload),
      });
      if (rSms.ok) syncedTables++;
    }

    // 7. esim_custom_catalog
    if (Array.isArray(body.customESimPlans) && body.customESimPlans.length > 0) {
      const catalogPayload = body.customESimPlans.map((p: any) => ({
        id: String(p.id),
        country_name_ar: String(p.countryNameAr || ''),
        iso2: String(p.iso2 || 'GL').toUpperCase(),
        region: String(p.region || 'local'),
        data_label_ar: String(p.dataLabelAr || ''),
        validity_days: Number(p.validityDays || 30),
        network_type: String(p.networkType || '5G'),
        base_cost_usd: Number(p.baseCostUsd || 0),
        is_available: p.isAvailable !== false,
        payload: p,
        updated_at: new Date().toISOString(),
      }));
      const rCat = await fetch(`${cfg.url}/rest/v1/esim_custom_catalog`, {
        method: 'POST',
        headers,
        body: JSON.stringify(catalogPayload),
      });
      if (rCat.ok) syncedTables++;
    }

    // 8. esim_lpa_inventory
    if (Array.isArray(body.lpaInventory) && body.lpaInventory.length > 0) {
      const lpaPayload = body.lpaInventory.map((l: any) => ({
        id: String(l.id),
        plan_id: String(l.planId || 'ANY'),
        country_name_ar: String(l.countryNameAr || ''),
        iso2: String(l.iso2 || 'ANY').toUpperCase(),
        data_label_ar: String(l.dataLabelAr || ''),
        smdp_address: String(l.smdpAddress || ''),
        activation_code: String(l.activationCode || ''),
        lpa_string: String(l.lpaString || `LPA:1$${String(l.smdpAddress || '')}$${String(l.activationCode || '')}`),
        iccid: String(l.iccid || 'N/A'),
        is_used: Boolean(l.isUsed),
        assigned_order_id: l.assignedOrderId || null,
      }));
      const rLpa = await fetch(`${cfg.url}/rest/v1/esim_lpa_inventory`, {
        method: 'POST',
        headers,
        body: JSON.stringify(lpaPayload),
      });
      if (rLpa.ok) syncedTables++;
    }

    supabaseHealthState.lastSyncedAt = Date.now();
    res.json({
      ok: true,
      syncedTables,
      tablesReady: true,
      message: `تمت المزامنة السحابية الآمنة عبر الخادم بنجاح (${syncedTables} جداول محدثة).`,
    });
  } catch (err: unknown) {
    res.status(502).json({
      ok: false,
      syncedTables,
      message: `تعذر إكمال المزامنة السحابية: ${err instanceof Error ? err.message : 'خطأ شبكة'}`,
    });
  }
});

// ============================================================================
// ADMIN eSIM CATALOG, LPA INVENTORY & ORDER FULFILLMENT ENDPOINTS
// ============================================================================

app.post('/api/admin/esim/custom-plans', requireAdmin, async (req, res) => {
  const { plan } = req.body || {};
  if (!plan || !String(plan.countryNameAr || '').trim()) {
    return res.status(400).json({ error: 'يرجى إدخال اسم الدولة أو المنطقة للباقة.' });
  }
  const baseCostUsd = Number(plan.baseCostUsd || 0);
  if (!Number.isFinite(baseCostUsd) || baseCostUsd <= 0) {
    return res.status(400).json({ error: 'يرجى إدخال تكلفة أساسية صالحة للباقة.' });
  }
  const cleanId = String(plan.id || `custom-esim-${Date.now()}`).trim();
  const iso2 = String(plan.iso2 || 'GL').trim().toUpperCase().slice(0, 6);
  const validityDays = Math.max(1, Number(plan.validityDays || 30));
  const dataLabelAr = String(plan.dataLabelAr || `${Number(plan.dataAmountGb || 10)} جيجابايت`).trim();
  const normalizedPlan = {
    ...plan,
    id: cleanId,
    countryNameAr: String(plan.countryNameAr).trim(),
    iso2,
    region: (['local', 'regional', 'global'].includes(String(plan.region)) ? String(plan.region) : 'local') as
      | 'local'
      | 'regional'
      | 'global',
    dataLabelAr,
    validityDays,
    networkType: String(plan.networkType || '5G').trim(),
    baseCostUsd,
    isAvailable: plan.isAvailable !== false,
    isCustomAdminPlan: true,
  };
  await supabaseUpsert(
    'esim_custom_catalog',
    [
      {
        id: cleanId,
        country_name_ar: normalizedPlan.countryNameAr,
        iso2,
        region: normalizedPlan.region,
        data_label_ar: dataLabelAr,
        validity_days: validityDays,
        network_type: normalizedPlan.networkType,
        base_cost_usd: baseCostUsd,
        is_available: normalizedPlan.isAvailable,
        payload: normalizedPlan,
        updated_at: new Date().toISOString(),
      },
    ],
    'id'
  );
  esimLiveCache.clear();
  res.json({ plan: normalizedPlan });
});

app.delete('/api/admin/esim/custom-plans/:id', requireAdmin, async (req, res) => {
  const planId = String(req.params.id || '').trim();
  if (!planId) return res.status(400).json({ error: 'معرف الباقة مطلوب.' });
  await supabaseDelete('esim_custom_catalog', `id=eq.${encodeURIComponent(planId)}`);
  esimLiveCache.clear();
  res.json({ ok: true, id: planId });
});

app.post('/api/admin/esim/lpa', requireAdmin, async (req, res) => {
  const { item } = req.body || {};
  const smdpAddress = String(item?.smdpAddress || '').trim();
  const activationCode = String(item?.activationCode || '').trim();
  if (!smdpAddress || !activationCode) {
    return res.status(400).json({ error: 'يرجى إدخال عنوان SM-DP+ ورمز التفعيل (Activation Code).' });
  }
  const cleanId = String(item?.id || `lpa-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`).trim();
  const iso2 = String(item?.iso2 || 'ANY').trim().toUpperCase().slice(0, 6);
  const planId = String(item?.planId || (iso2 === 'ANY' ? 'ANY' : `esim-${iso2.toLowerCase()}`)).trim();
  const countryNameAr = String(item?.countryNameAr || (iso2 === 'ANY' ? 'عام' : iso2)).trim();
  const dataLabelAr = String(item?.dataLabelAr || '').trim();
  const iccid = String(item?.iccid || '').trim() || 'N/A';
  const lpaString = `LPA:1$${smdpAddress}$${activationCode}`;

  const savedItem = {
    id: cleanId,
    planId,
    countryNameAr,
    iso2,
    dataLabelAr,
    smdpAddress,
    activationCode,
    lpaString,
    iccid,
    isUsed: false,
    addedAt: Date.now(),
  };

  await supabaseUpsert(
    'esim_lpa_inventory',
    [
      {
        id: cleanId,
        plan_id: planId,
        country_name_ar: countryNameAr,
        iso2,
        data_label_ar: dataLabelAr,
        smdp_address: smdpAddress,
        activation_code: activationCode,
        lpa_string: lpaString,
        iccid,
        is_used: false,
        assigned_order_id: null,
        added_at: new Date(savedItem.addedAt).toISOString(),
      },
    ],
    'id'
  );
  esimLiveCache.clear();
  res.json({ item: savedItem });
});

app.delete('/api/admin/esim/lpa/:id', requireAdmin, async (req, res) => {
  const itemId = String(req.params.id || '').trim();
  if (!itemId) return res.status(400).json({ error: 'معرف الشريحة مطلوب.' });
  await supabaseDelete('esim_lpa_inventory', `id=eq.${encodeURIComponent(itemId)}`);
  esimLiveCache.clear();
  res.json({ ok: true, id: itemId });
});

app.post('/api/admin/esim/orders/fulfill', requireStaff, async (req, res) => {
  const { orderId, smdpAddress, activationCode, iccid, lpaString } = req.body || {};
  const cleanId = String(orderId || '').trim();
  const cleanSmdp = String(smdpAddress || '').trim();
  const cleanCode = String(activationCode || '').trim();
  if (!cleanId || !cleanSmdp || !cleanCode) {
    return res.status(400).json({ error: 'يرجى إدخال معرف الطلب وعنوان SM-DP+ ورمز التفعيل.' });
  }
  const cleanLpa =
    typeof lpaString === 'string' && lpaString.trim().toUpperCase().startsWith('LPA:')
      ? lpaString.trim()
      : `LPA:1$${cleanSmdp}$${cleanCode}`;

  const rows = await supabaseSelect<any>('esim_orders', `?id=eq.${encodeURIComponent(cleanId)}&limit=1`);
  const dbOrder = rows[0];
  const localOrder = activeESimOrders.find((e) => e.id === cleanId);
  if (!dbOrder && !localOrder) {
    return res.status(404).json({ error: 'طلب eSIM غير موجود.' });
  }
  if ((dbOrder?.status || localOrder?.status) === 'CANCELLED') {
    return res.status(400).json({ error: 'لا يمكن تسليم طلب ملغى.' });
  }

  const currentIccid = String(dbOrder?.iccid || localOrder?.iccid || '').trim();
  const finalIccid =
    String(iccid || '').trim() ||
    (currentIccid && currentIccid !== 'قيد التجهيز' ? currentIccid : 'VERIFIED-ESIM');

  await supabasePatch('esim_orders', `id=eq.${encodeURIComponent(cleanId)}`, {
    iccid: finalIccid,
    smdp_address: cleanSmdp,
    activation_code: cleanCode,
    lpa_string: cleanLpa,
    status: 'READY_TO_INSTALL',
  });

  if (localOrder) {
    localOrder.iccid = finalIccid;
    localOrder.smdpAddress = cleanSmdp;
    localOrder.activationCode = cleanCode;
    localOrder.lpaString = cleanLpa;
    localOrder.status = 'READY_TO_INSTALL';
    persistOrdersAndPayments();
  }

  const esimOwners = await getKvValue<Record<string, string>>('esim_order_owners', {});
  const ownerId = esimOwners[cleanId] || localOrder?.userId;
  const countryAr = String(dbOrder?.country_name_ar || localOrder?.countryNameAr || '');
  const dataLabelAr = String(dbOrder?.data_label_ar || localOrder?.dataLabelAr || '');
  const updatedOrder = {
    id: cleanId,
    userId: ownerId,
    iccid: finalIccid,
    planId: String(dbOrder?.plan_id || localOrder?.planId || ''),
    countryNameAr: countryAr,
    iso2: String(dbOrder?.iso2 || localOrder?.iso2 || 'gl'),
    dataLabelAr,
    validityDays: Number(dbOrder?.validity_days || localOrder?.validityDays || 7),
    networkType: String(dbOrder?.network_type || localOrder?.networkType || '5G'),
    smdpAddress: cleanSmdp,
    activationCode: cleanCode,
    lpaString: cleanLpa,
    status: 'READY_TO_INSTALL',
    priceUsd: Number(dbOrder?.price_usd || localOrder?.priceUsd || 0),
    priceSyp: Number(dbOrder?.price_syp || localOrder?.priceSyp || 0),
    purchasedAt: dbOrder?.purchased_at
      ? new Date(dbOrder.purchased_at).getTime()
      : localOrder?.purchasedAt || Date.now(),
    expiresAt:
      (dbOrder?.purchased_at
        ? new Date(dbOrder.purchased_at).getTime()
        : localOrder?.purchasedAt || Date.now()) +
      Number(dbOrder?.validity_days || localOrder?.validityDays || 7) * 86400 * 1000,
  };

  if (ownerId) {
    await pushAccountNotificationToDb(
      ownerId,
      'order',
      `تم تفعيل شريحة eSIM (${countryAr})!`,
      `باقة ${dataLabelAr} جاهزة الآن — افتح قسم شرائح eSIM لمسح رمز QR أو نسخ بيانات SM-DP+.`,
      { tag: `esim-ready-${cleanId}` }
    );
  }
  await supabaseInsertActivityLog(
    'ESIM_FULFILL',
    `تسليم بيانات eSIM للطلب ${cleanId}`,
    `الدولة: ${countryAr} (${dataLabelAr})`,
    updatedOrder.priceUsd,
    0
  );

  res.json({ esimOrder: updatedOrder });
});

app.post('/api/admin/esim/orders/cancel', requireStaff, async (req, res) => {
  const { orderId, refundCustomer = true } = req.body || {};
  const cleanId = String(orderId || '').trim();
  if (!cleanId) return res.status(400).json({ error: 'معرف الطلب مطلوب.' });

  const rows = await supabaseSelect<any>('esim_orders', `?id=eq.${encodeURIComponent(cleanId)}&limit=1`);
  const dbOrder = rows[0];
  const localOrder = activeESimOrders.find((e) => e.id === cleanId);
  if (!dbOrder && !localOrder) {
    return res.status(404).json({ error: 'طلب eSIM غير موجود.' });
  }
  const prevStatus = String(dbOrder?.status || localOrder?.status || '');
  if (prevStatus === 'CANCELLED') {
    return res.status(400).json({ error: 'الطلب ملغى مسبقاً.' });
  }

  await supabasePatch('esim_orders', `id=eq.${encodeURIComponent(cleanId)}`, {
    status: 'CANCELLED',
  });
  if (localOrder) {
    localOrder.status = 'CANCELLED';
    persistOrdersAndPayments();
  }

  const priceUsd = Number(dbOrder?.price_usd ?? localOrder?.priceUsd ?? 0);
  const countryAr = String(dbOrder?.country_name_ar || localOrder?.countryNameAr || '');
  const esimOwners = await getKvValue<Record<string, string>>('esim_order_owners', {});
  const ownerId = esimOwners[cleanId] || localOrder?.userId;

  let refundedUsd = 0;
  if (refundCustomer !== false && ownerId && priceUsd > 0) {
    const targetUser = Array.from(authUsers.values()).find((u) => u.id === ownerId);
    const walletRows = await supabaseSelect<any>(
      'user_wallets',
      `?user_id=eq.${encodeURIComponent(ownerId)}&select=balance_usd,user_name_ar,email_or_phone,role&limit=1`
    );
    const currentBal = walletRows[0]
      ? Number(walletRows[0].balance_usd || 0)
      : Number(targetUser?.balanceUsd || 0);
    const nextBal = Number((currentBal + priceUsd).toFixed(2));
    refundedUsd = priceUsd;
    if (targetUser) targetUser.balanceUsd = nextBal;
    await Promise.all([
      supabaseSyncWallet(
        ownerId,
        targetUser?.nameAr || walletRows[0]?.user_name_ar || 'عميل المنصة',
        targetUser?.email || walletRows[0]?.email_or_phone || ownerId,
        nextBal,
        targetUser?.role || walletRows[0]?.role || 'USER'
      ),
      supabasePatch('auth_users', `id=eq.${encodeURIComponent(ownerId)}`, { balance_usd: nextBal }),
    ]);
    await pushAccountNotificationToDb(
      ownerId,
      'wallet',
      `تم إلغاء طلب eSIM (${countryAr}) واسترداد الرصيد`,
      `تم إعادة مبلغ $${priceUsd.toFixed(2)} إلى محفظتك فوراً.`,
      { tag: `esim-cancel-${cleanId}` }
    );
  }

  await supabaseInsertActivityLog(
    'ORDER_CANCEL',
    `إلغاء شريحة eSIM (${countryAr})`,
    `الطلب ${cleanId}${refundedUsd > 0 ? ` — تم استرداد $${refundedUsd.toFixed(2)}` : ''}`,
    refundedUsd,
    0
  );

  res.json({
    ok: true,
    orderId: cleanId,
    status: 'CANCELLED',
    refundedUsd,
  });
});

app.post('/api/admin/esim/grizzly-session', requireAdmin, async (req, res) => {
  const parsed = parseGrizzlySessionInputServer(
    req.body?.rawSession,
    req.body?.accessToken,
    req.body?.refreshToken
  );
  if (!parsed.accessToken && !parsed.refreshToken) {
    return res.status(400).json({
      error: 'يرجى لصق نص الجلسة (Cookie/JSON) أو إدخال Access Token / Refresh Token على الأقل.',
    });
  }

  let candidate: GrizzlyEsimSessionRecord = {
    accessToken: parsed.accessToken,
    refreshToken: parsed.refreshToken,
    sessionToken: parsed.sessionToken || undefined,
    accessExpiresAt: parseJwtExpServer(parsed.accessToken),
    lastError: null,
    updatedAt: Date.now(),
  };
  await setKvValue('grizzly_esim_session', candidate);

  if ((!candidate.accessToken && candidate.refreshToken) || (!candidate.refreshToken && candidate.accessToken)) {
    const ref = await refreshGrizzlyEsimSession(candidate);
    if (ref.ok) candidate = ref.session;
  }

  const [ordersTest, meTest, balTest] = await Promise.all([
    grizzlyWebRequest('/esim/orders?limit=1'),
    grizzlyWebRequest('/sms-users/me'),
    grizzlyWebRequest('/sms-users/balance'),
  ]);

  const reloaded = (await loadGrizzlyEsimSession()) || candidate;
  const accountLabel =
    String(meTest.data?.email || meTest.data?.user?.email || meTest.data?.username || reloaded.accountLabel || '').trim() ||
    null;
  const balCandidate =
    typeof balTest.data === 'number' || typeof balTest.data === 'string'
      ? balTest.data
      : balTest.data?.balance ?? meTest.data?.balance ?? meTest.data?.user?.balance ?? NaN;
  const balanceRaw = Number(balCandidate);
  const finalSession: GrizzlyEsimSessionRecord = {
    ...reloaded,
    accountLabel,
    balanceUsd: Number.isFinite(balanceRaw) ? Number(balanceRaw.toFixed(2)) : reloaded.balanceUsd ?? null,
    lastSyncAt: Date.now(),
    lastError: ordersTest.ok
      ? null
      : `VERIFY_FAILED: ${String(ordersTest.data?.message || ordersTest.error || `HTTP_${ordersTest.status}`)}`,
    updatedAt: Date.now(),
  };
  await setKvValue('grizzly_esim_session', finalSession);

  if (!ordersTest.ok) {
    return res.status(400).json({
      error: `تعذر التحقق من الجلسة لدى غرزلي (${finalSession.lastError}). تأكد من نسخ authToken و refreshToken بشكل صحيح.`,
      hasGrizzlyEsimSession: Boolean(finalSession.accessToken || finalSession.refreshToken),
      grizzlyEsimSessionMode: finalSession.refreshToken ? 'AUTO_REFRESH' : 'TOKEN_ONLY',
      grizzlyEsimLastError: finalSession.lastError,
    });
  }

  const [esimOwners, pendingRows] = await Promise.all([
    getKvValue<Record<string, string>>('esim_order_owners', {}),
    supabaseSelect<any>('esim_orders', '?status=eq.PENDING_PROVISIONING&limit=30'),
  ]);
  const syncSummary = await syncPendingEsimOrdersWithGrizzly(pendingRows, esimOwners);

  res.json({
    ok: true,
    hasGrizzlyEsimSession: true,
    grizzlyEsimSessionMode: finalSession.refreshToken ? 'AUTO_REFRESH' : 'TOKEN_ONLY',
    grizzlyEsimLastError: null,
    grizzlyEsimLastSyncAt: finalSession.lastSyncAt,
    grizzlyEsimAccountLabel: finalSession.accountLabel,
    grizzlyEsimBalanceUsd: finalSession.balanceUsd,
    syncSummary,
  });
});

app.delete('/api/admin/esim/grizzly-session', requireAdmin, async (_req, res) => {
  await setKvValue('grizzly_esim_session', null);
  res.json({ ok: true });
});

app.post('/api/admin/esim/sync-now', requireStaff, async (_req, res) => {
  const [esimOwners, pendingRows, balTest] = await Promise.all([
    getKvValue<Record<string, string>>('esim_order_owners', {}),
    supabaseSelect<any>('esim_orders', '?status=eq.PENDING_PROVISIONING&limit=30'),
    grizzlyWebRequest('/sms-users/balance'),
  ]);
  const sessNow = await loadGrizzlyEsimSession();
  if (sessNow && balTest.ok) {
    const balNum = Number(
      typeof balTest.data === 'number' || typeof balTest.data === 'string'
        ? balTest.data
        : balTest.data?.balance ?? NaN
    );
    if (Number.isFinite(balNum)) {
      await setKvValue('grizzly_esim_session', {
        ...sessNow,
        balanceUsd: Number(balNum.toFixed(2)),
        lastSyncAt: Date.now(),
        lastError: null,
      });
    }
  }
  const syncSummary = await syncPendingEsimOrdersWithGrizzly(pendingRows, esimOwners);
  res.json({ ok: true, syncSummary });
});

// ============================================================================
// DIGITAL ACCOUNTS & SUBSCRIPTIONS STORE ROUTES (CANBOSO MULTI-BOT)
// ============================================================================

app.get('/api/digital/catalog', async (req, res) => {
  const [authUser, providers, storeCfg, customSections, manualProducts] = await Promise.all([
    resolveAuthUserFromRequest(req),
    loadDigitalProviders(),
    loadDigitalStoreConfig(),
    loadDigitalCustomSectionsServer(),
    loadDigitalManualProductsServer(),
  ]);
  const isStaff = Boolean(authUser && (authUser.role === 'ADMIN' || authUser.role === 'MODERATOR'));
  if (!storeCfg.enabled && !isStaff) {
    return res.json({ products: [], customSections: [], storeConfig: storeCfg, disabled: true });
  }
  const forceRefresh = req.query.force === '1';
  const includeOutOfStock = req.query.includeOutOfStock === '1';
  const providerIdFilter = isStaff ? String(req.query.providerId || '').trim() : '';
  const resellerPct =
    authUser && authUser.role === 'RESELLER'
      ? Math.max(0, Math.min(40, Number(authUser.resellerDiscountPercent || 10)))
      : 0;
  const apiProducts =
    providerIdFilter === 'manual_store'
      ? []
      : await buildMergedDigitalCatalogServer(providers, storeCfg, serverConfig.usdToSypRate, {
          isStaff,
          resellerDiscountPct: resellerPct,
          forceRefresh,
          providerIdFilter,
          includeOutOfStock,
        });
  const manualItems =
    !providerIdFilter || providerIdFilter === 'all' || providerIdFilter === 'manual_store'
      ? buildManualCatalogItemsServer(customSections, manualProducts, resellerPct, serverConfig.usdToSypRate)
      : [];
  const visibleManual = includeOutOfStock || isStaff ? manualItems : manualItems.filter((m) => m.available > 0);
  const products = [...visibleManual, ...apiProducts].sort((a, b) => {
    if ((a.available > 0) !== (b.available > 0)) return a.available > 0 ? -1 : 1;
    const wa = typeof a.warrantyHours === 'number' ? a.warrantyHours : -1;
    const wb = typeof b.warrantyHours === 'number' ? b.warrantyHours : -1;
    if (wb !== wa) return wb - wa;
    if (b.sold !== a.sold) return b.sold - a.sold;
    return a.finalPriceUsd - b.finalPriceUsd;
  });
  const enabledSections = customSections.filter((s) => s.isEnabled !== false);
  res.json({
    products,
    customSections: isStaff ? customSections : enabledSections,
    storeConfig: storeCfg,
    total: products.length,
    ...(isStaff ? { providers: providers.map(toDigitalProviderView) } : {}),
  });
});

app.post('/api/digital/buy', async (req, res) => {
  const buyer = await resolveAuthUserFromRequest(req);
  if (!buyer) {
    return res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً للشراء من متجر المنتجات الرقمية.' });
  }
  const restriction = checkUserRestriction(buyer);
  if (restriction.blocked) {
    return res.status(403).json({ error: restriction.error, code: 'ACCOUNT_RESTRICTED' });
  }

  const productId = String(req.body?.productId || '').trim();
  const requestedProviderId = String(req.body?.providerId || '').trim();
  const rawQty = Math.floor(Number(req.body?.quantity ?? 1));
  const customerEmail = typeof req.body?.customerEmail === 'string' ? req.body.customerEmail.trim() : '';
  const customerAccounts = Array.isArray(req.body?.customerAccounts)
    ? req.body.customerAccounts.map((x: any) => String(x || '').trim()).filter(Boolean)
    : [];
  const slotMonths = Number(req.body?.slotMonths || 0);

  if (!productId) {
    return res.status(400).json({ error: 'معرف المنتج مطلوب.' });
  }
  if (!Number.isFinite(rawQty) || rawQty < 1 || rawQty > 20) {
    return res.status(400).json({ error: 'الكمية المطلوبة غير صالحة (1 - 20).' });
  }

  const [providers, storeCfg, customSections, manualProducts] = await Promise.all([
    loadDigitalProviders(),
    loadDigitalStoreConfig(),
    loadDigitalCustomSectionsServer(),
    loadDigitalManualProductsServer(),
  ]);
  const isStaff = buyer.role === 'ADMIN' || buyer.role === 'MODERATOR';
  if (!storeCfg.enabled && !isStaff) {
    return res.status(503).json({ error: 'متجر المنتجات الرقمية متوقف مؤقتاً للصيانة.' });
  }

  const resellerPct =
    buyer.role === 'RESELLER'
      ? Math.max(0, Math.min(40, Number(buyer.resellerDiscountPercent || 10)))
      : 0;

  const matchedManual = manualProducts.find((m) => m.id === productId);
  if (matchedManual || requestedProviderId === 'manual_store') {
    if (!matchedManual || matchedManual.isEnabled === false) {
      return res.status(404).json({ error: 'المنتج اليدوي غير متاح حالياً.' });
    }
    const sec = customSections.find((s) => s.id === matchedManual.sectionId);
    if (!sec || sec.isEnabled === false) {
      return res.status(404).json({ error: 'هذا القسم غير متاح حالياً.' });
    }
    if (matchedManual.stockCount < rawQty) {
      return res.status(409).json({
        error: `الكمية المتاحة حالياً (${matchedManual.stockCount}) غير كافية للطلب (${rawQty}).`,
      });
    }
    const manualInputVal = customerEmail || customerAccounts[0] || '';
    if (matchedManual.requireCustomerInput && !manualInputVal) {
      return res.status(400).json({
        error: `يرجى إدخال: ${matchedManual.customerInputLabelAr || 'البريد أو معرف الحساب المطلوب للتنفيذ'}.`,
      });
    }

    const factor = resellerPct > 0 ? 1 - Math.min(40, resellerPct) / 100 : 1;
    const unitPriceUsd = Number(Math.max(0.01, matchedManual.priceUsd * factor).toFixed(2));
    const totalPriceUsd = Number((unitPriceUsd * rawQty).toFixed(2));
    const totalPriceSyp = Math.ceil((totalPriceUsd * serverConfig.usdToSypRate) / 500) * 500;

    const walletRows = await supabaseSelect<any>(
      'user_wallets',
      `?user_id=eq.${encodeURIComponent(buyer.id)}&limit=1`
    );
    const liveBalanceUsd = walletRows[0] ? Number(walletRows[0].balance_usd || 0) : buyer.balanceUsd;
    if (liveBalanceUsd < totalPriceUsd) {
      return res.status(400).json({
        error: `رصيد المحفظة غير كافٍ ($${liveBalanceUsd.toFixed(2)}). المطلوب: $${totalPriceUsd.toFixed(2)}.`,
      });
    }

    const debitedBalanceUsd = Number((liveBalanceUsd - totalPriceUsd).toFixed(2));
    buyer.balanceUsd = debitedBalanceUsd;
    userWalletUsd = debitedBalanceUsd;

    const nowMs = Date.now();
    const newOrder = {
      id: `MAN-${nowMs.toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
      userId: String(buyer.id),
      providerId: 'manual_store',
      providerName: 'تسليم يدوي (إدارة المتجر)',
      upstreamOrderCode: `MANUAL-${nowMs.toString(36).toUpperCase()}`,
      productId: matchedManual.id,
      productName: matchedManual.nameAr,
      productType: 'manual' as const,
      deliveryMode: 'manual' as const,
      productDescription: matchedManual.descriptionAr || undefined,
      usageInstructions: matchedManual.descriptionAr || undefined,
      customerInput: manualInputVal || undefined,
      customerEmail: manualInputVal || undefined,
      quantity: rawQty,
      bonusQuantity: 0,
      finalQuantity: rawQty,
      baseCostUsd: totalPriceUsd,
      priceUsd: totalPriceUsd,
      priceSyp: totalPriceSyp,
      status: 'PENDING_DELIVERY' as const,
      upstreamStatus: 'manual_pending',
      fulfillmentStatus: 'waiting_admin',
      accounts: [],
      createdAt: nowMs,
      updatedAt: nowMs,
    };

    const updatedManualProducts = manualProducts.map((m) =>
      m.id === matchedManual.id
        ? {
            ...m,
            stockCount: Math.max(0, m.stockCount - rawQty),
            soldCount: (m.soldCount || 0) + rawQty,
            updatedAt: nowMs,
          }
        : m
    );
    const existingOrders = await loadDigitalOrders();
    existingOrders.unshift(newOrder);

    await Promise.all([
      supabaseSyncWallet(buyer.id, buyer.nameAr, buyer.email, debitedBalanceUsd, buyer.role),
      supabasePatch('auth_users', `id=eq.${encodeURIComponent(buyer.id)}`, { balance_usd: debitedBalanceUsd }),
      saveDigitalManualProductsServer(updatedManualProducts),
      saveDigitalOrders(existingOrders),
      supabaseInsertActivityLog(
        'DIGITAL_BUY',
        `طلب منتج رقمي يدوي (${matchedManual.nameAr})`,
        `القسم: ${sec.nameAr} · الكمية: ${rawQty}${manualInputVal ? ` · بيانات العميل: ${manualInputVal}` : ''}`,
        totalPriceUsd,
        totalPriceUsd
      ),
      pushAccountNotificationToDb(
        String(buyer.id),
        'order',
        `تم استلام طلبك (${matchedManual.nameAr}) بنجاح`,
        `طلبك قيد التنفيذ والتسليم اليدوي من الإدارة (${matchedManual.deliveryEtaAr || 'خلال دقائق'})، وسيصلك إشعار فور اكتماله.`,
        { tag: `manual-buy-${newOrder.id}` }
      ),
    ]);

    const clientOrder = isStaff
      ? newOrder
      : (() => {
          const { providerName: _omit, ...rest } = newOrder;
          return rest;
        })();

    return res.json({
      order: clientOrder,
      isDeliveredNow: false,
      walletUsd: debitedBalanceUsd,
      walletSyp: Math.round(debitedBalanceUsd * serverConfig.usdToSypRate),
    });
  }

  const allLiveOffers: ReturnType<typeof normalizeDigitalProductOfferServer>[] = [];
  const enabledProviders = providers.filter((p) => p.isEnabled !== false && p.apiKey);
  const prodResults = await Promise.all(
    enabledProviders.map(async (p) => ({ provider: p, res: await fetchCanbosoProductsServer(p, false) }))
  );
  for (const { provider, res: pRes } of prodResults) {
    if (!pRes.ok) continue;
    for (const item of pRes.products) {
      const offer = normalizeDigitalProductOfferServer(
        provider,
        item,
        storeCfg,
        resellerPct,
        serverConfig.usdToSypRate
      );
      if (offer.productId === productId) allLiveOffers.push(offer);
    }
  }

  let chosenOffer = requestedProviderId
    ? allLiveOffers.find((o) => o.providerId === requestedProviderId) || null
    : null;
  if (!chosenOffer || (chosenOffer.available <= 0 && storeCfg.smartCheapestRouting)) {
    const sorted = [...allLiveOffers].sort((a, b) => {
      const aAvail = a.available > 0 ? 1 : 0;
      const bAvail = b.available > 0 ? 1 : 0;
      if (aAvail !== bAvail) return bAvail - aAvail;
      if (a.baseCostUsd !== b.baseCostUsd) return a.baseCostUsd - b.baseCostUsd;
      return a.providerPriority - b.providerPriority;
    });
    chosenOffer = sorted[0] || null;
  }

  if (!chosenOffer) {
    return res.status(404).json({ error: 'هذا المنتج غير متوفر حالياً. يرجى تحديث القائمة والمحاولة مجدداً.' });
  }

  const effectiveQty =
    chosenOffer.productType === 'slot' || chosenOffer.purchaseRequirements?.quantityFixed === 1
      ? 1
      : rawQty;

  if (chosenOffer.available < effectiveQty) {
    return res.status(409).json({
      error: `الكمية المتاحة حالياً (${chosenOffer.available}) غير كافية للطلب (${effectiveQty}).`,
    });
  }

  const reqs = chosenOffer.purchaseRequirements;
  if (reqs?.slotMonths || chosenOffer.productId === 'slot_chatgpt_business') {
    const allowed = reqs?.allowedMonths && reqs.allowedMonths.length > 0 ? reqs.allowedMonths : [1, 2, 3, 6, 12];
    if (!slotMonths || !allowed.includes(slotMonths)) {
      return res.status(400).json({ error: `يرجى تحديد مدة الاشتراك بالأشهر (${allowed.join(' / ')}).` });
    }
  }
  if (reqs?.customerAccounts || chosenOffer.productType === 'upgrade_account') {
    if (effectiveQty > 1) {
      if (customerAccounts.length !== effectiveQty) {
        return res.status(400).json({
          error: `يرجى إدخال ${effectiveQty} بريد/حساب ليتم ترقيتها (بريد لكل كمية).`,
        });
      }
    } else if (!customerEmail && customerAccounts.length === 0) {
      return res.status(400).json({ error: 'يرجى إدخال البريد الإلكتروني أو الحساب المراد ترقيته.' });
    }
  } else if (reqs?.customerEmail && !customerEmail) {
    return res.status(400).json({ error: 'يرجى إدخال البريد الإلكتروني للعميل لإتمام التسليم.' });
  }

  const totalPriceUsd = Number((chosenOffer.finalPriceUsd * effectiveQty).toFixed(2));
  const totalPriceSyp = Math.ceil((totalPriceUsd * serverConfig.usdToSypRate) / 500) * 500;
  const totalBaseCostUsd = Number((chosenOffer.baseCostUsd * effectiveQty).toFixed(2));

  const walletRows = await supabaseSelect<any>(
    'user_wallets',
    `?user_id=eq.${encodeURIComponent(buyer.id)}&limit=1`
  );
  const liveBalanceUsd = walletRows[0] ? Number(walletRows[0].balance_usd || 0) : buyer.balanceUsd;
  if (liveBalanceUsd < totalPriceUsd) {
    return res.status(400).json({
      error: `رصيد المحفظة غير كافٍ ($${liveBalanceUsd.toFixed(2)}). المطلوب: $${totalPriceUsd.toFixed(2)}.`,
    });
  }

  const chosenProvider = providers.find((p) => p.id === chosenOffer!.providerId);
  if (!chosenProvider || !chosenProvider.apiKey) {
    return res.status(503).json({ error: 'هذه الخدمة غير متاحة مؤقتاً، يرجى المحاولة بعد لحظات.' });
  }

  const debitedBalanceUsd = Number((liveBalanceUsd - totalPriceUsd).toFixed(2));
  buyer.balanceUsd = debitedBalanceUsd;
  userWalletUsd = debitedBalanceUsd;
  await Promise.all([
    supabaseSyncWallet(buyer.id, buyer.nameAr, buyer.email, debitedBalanceUsd, buyer.role),
    supabasePatch('auth_users', `id=eq.${encodeURIComponent(buyer.id)}`, { balance_usd: debitedBalanceUsd }),
  ]);

  const purchasePayload: Record<string, unknown> = {
    key: chosenProvider.apiKey,
    product_id: chosenOffer.productId,
  };
  if (chosenOffer.productType !== 'slot' && chosenOffer.productId !== 'slot_chatgpt_business') {
    purchasePayload.quantity = effectiveQty;
  }
  if (customerEmail) purchasePayload.customer_email = customerEmail;
  if (customerAccounts.length > 0) {
    purchasePayload.customer_accounts = customerAccounts;
    if (!customerEmail) purchasePayload.customer_email = customerAccounts[0];
  }
  if (slotMonths > 0 && (reqs?.slotMonths || chosenOffer.productId === 'slot_chatgpt_business')) {
    purchasePayload.slot_months = slotMonths;
  }

  const idempotencyKey = `dig_${Date.now()}_${crypto.randomBytes(10).toString('hex')}`;
  const upResp = await canbosoRequest(chosenProvider, '/api/v2/telegram-buyer/purchase', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(purchasePayload),
    timeoutMs: 14000,
  });

  if (!upResp.ok || !upResp.data?.order) {
    buyer.balanceUsd = liveBalanceUsd;
    userWalletUsd = liveBalanceUsd;
    await Promise.all([
      supabaseSyncWallet(buyer.id, buyer.nameAr, buyer.email, liveBalanceUsd, buyer.role),
      supabasePatch('auth_users', `id=eq.${encodeURIComponent(buyer.id)}`, { balance_usd: liveBalanceUsd }),
    ]);
    const upErrMsg = String(upResp.data?.message || upResp.data?.error || upResp.error || '');
    const lowerErr = upErrMsg.toLowerCase();
    if (lowerErr.includes('balance') || lowerErr.includes('wallet') || upResp.status === 402) {
      return res.status(503).json({
        error: 'هذه الخدمة غير متاحة مؤقتاً، يرجى المحاولة بعد قليل أو اختيار منتج آخر. لم يتم خصم أي مبلغ من محفظتك.',
        code: 'UPSTREAM_LOW_BALANCE',
      });
    }
    return res.status(502).json({
      error: 'تعذر إتمام الطلب حالياً، يرجى المحاولة بعد لحظات أو التواصل مع الدعم. لم يتم خصم أي مبلغ من محفظتك.',
    });
  }

  const upOrd = upResp.data.order;
  const deliveredAccounts = normalizeDeliveredAccountsServer(upResp.data?.delivery?.accounts);
  const upStatus = String(upOrd.status || '').toLowerCase();
  const upFulfill = String(upOrd.fulfillmentStatus || '').toLowerCase();
  const isDeliveredNow =
    deliveredAccounts.length > 0 ||
    upOrd.autoCompleted === true ||
    upStatus === 'completed' ||
    upStatus === 'delivered' ||
    upFulfill === 'completed' ||
    upFulfill === 'delivered';

  const upUsageText = String(
    upResp.data?.delivery?.instructions ||
      upResp.data?.delivery?.guide ||
      upResp.data?.delivery?.note ||
      upResp.data?.delivery?.message ||
      upResp.data?.instructions ||
      upOrd.instructions ||
      upOrd.note ||
      ''
  ).trim();
  const combinedUsage =
    upUsageText && chosenOffer.description && !chosenOffer.description.includes(upUsageText)
      ? `${upUsageText}\n${chosenOffer.description}`
      : upUsageText || chosenOffer.description || '';

  const nowMs = Date.now();
  const newOrder = {
    id: `DIG-${nowMs.toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    userId: String(buyer.id),
    providerId: chosenProvider.id,
    providerName: chosenProvider.name,
    upstreamOrderCode: String(upOrd.orderCode || ''),
    productId: String(upOrd.productId || chosenOffer.productId),
    productName: String(upOrd.productName || chosenOffer.name),
    productType: chosenOffer.productType,
    productDescription: chosenOffer.description || undefined,
    usageInstructions: combinedUsage || undefined,
    quantity: Number(upOrd.quantity || effectiveQty),
    bonusQuantity: Number(upOrd.bonusQuantity || 0),
    finalQuantity: Number(upOrd.finalQuantity || effectiveQty),
    slotMonths: Number(upOrd.slotMonths || slotMonths || 0) || undefined,
    customerEmail: upOrd.customerEmail ? String(upOrd.customerEmail) : customerEmail || undefined,
    customerAccounts: customerAccounts.length > 0 ? customerAccounts : undefined,
    baseCostUsd: totalBaseCostUsd,
    priceUsd: totalPriceUsd,
    priceSyp: totalPriceSyp,
    status: isDeliveredNow ? 'DELIVERED' : 'PENDING_DELIVERY',
    upstreamStatus: upStatus || (isDeliveredNow ? 'completed' : 'pending'),
    fulfillmentStatus: upFulfill || (isDeliveredNow ? 'completed' : 'waiting_seller'),
    accounts: deliveredAccounts,
    createdAt: nowMs,
    updatedAt: nowMs,
    ...(isDeliveredNow ? { deliveredAt: nowMs } : {}),
  };

  const existingOrders = await loadDigitalOrders();
  existingOrders.unshift(newOrder);

  const nextProvBal = Number(upResp.data?.payment?.balance ?? NaN);
  const updatedProviders = Number.isFinite(nextProvBal)
    ? providers.map((p) =>
        p.id === chosenProvider.id
          ? { ...p, cachedBalance: Number(nextProvBal.toFixed(2)), lastSyncAt: nowMs, updatedAt: nowMs }
          : p
      )
    : providers;

  await Promise.all([
    saveDigitalOrders(existingOrders),
    Number.isFinite(nextProvBal) ? saveDigitalProviders(updatedProviders) : Promise.resolve(),
    supabaseInsertActivityLog(
      'DIGITAL_BUY',
      isDeliveredNow
        ? `شراء وتسليم فوري (${newOrder.productName})`
        : `طلب حساب/ترقية قيد التسليم الآلي (${newOrder.productName})`,
      `الكمية: ${newOrder.finalQuantity} · كود المصدر: ${newOrder.upstreamOrderCode} · المزود: ${chosenProvider.name}`,
      totalPriceUsd,
      Math.max(0, Number((totalPriceUsd - totalBaseCostUsd).toFixed(2)))
    ),
    pushAccountNotificationToDb(
      String(buyer.id),
      'order',
      isDeliveredNow
        ? `تم تسليم طلبك (${newOrder.productName}) فوراً!`
        : `تم إرسال طلبك (${newOrder.productName}) للتجهيز الآلي`,
      isDeliveredNow
        ? 'بيانات الحساب جاهزة الآن للنسخ الفوري داخل سجل الطلبات.'
        : 'الطلب قيد التجهيز الآن، وسيتم إشعارك تلقائياً فور تسليمه.',
      { tag: `digital-buy-${newOrder.id}` }
    ),
  ]);

  cachedCanbosoProductsByProvider.delete(chosenProvider.id);

  const clientOrder = isStaff
    ? newOrder
    : (() => {
        const { providerName: _omit, ...rest } = newOrder;
        return rest;
      })();

  res.json({
    order: clientOrder,
    isDeliveredNow,
    walletUsd: debitedBalanceUsd,
    walletSyp: Math.round(debitedBalanceUsd * serverConfig.usdToSypRate),
  });
});

app.get('/api/digital/poll', async (req, res) => {
  const authUser = await resolveAuthUserFromRequest(req);
  if (!authUser) {
    return res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً.' });
  }
  const isStaff = authUser.role === 'ADMIN' || authUser.role === 'MODERATOR';
  const syncSummary = await syncPendingDigitalOrdersServer({
    targetUserId: isStaff ? undefined : authUser.id,
  });
  const [allOrders, walletRows] = await Promise.all([
    loadDigitalOrders(),
    supabaseSelect<any>('user_wallets', `?user_id=eq.${encodeURIComponent(authUser.id)}&limit=1`),
  ]);
  const liveWalletUsd = Number((walletRows[0]?.balance_usd ?? authUser.balanceUsd ?? 0).toFixed(2));
  const scopedOrders = allOrders
    .filter((o: any) => isStaff || String(o?.userId || '') === String(authUser.id))
    .map((o: any) => {
      if (isStaff) return o;
      const { providerName: _omit, ...safeOrder } = o;
      return safeOrder;
    });
  res.json({
    activeDigitalOrders: scopedOrders,
    walletUsd: liveWalletUsd,
    walletSyp: Math.round(liveWalletUsd * serverConfig.usdToSypRate),
    syncSummary,
  });
});

app.get('/api/admin/digital/overview', requireStaff, async (req, res) => {
  const [providers, storeCfg, orders, customSections, manualProducts] = await Promise.all([
    loadDigitalProviders(),
    loadDigitalStoreConfig(),
    loadDigitalOrders(),
    loadDigitalCustomSectionsServer(),
    loadDigitalManualProductsServer(),
  ]);
  const filterPid = String(req.query.providerId || '').trim();
  const forceRefresh = req.query.force === '1';
  const catalog = await buildMergedDigitalCatalogServer(providers, storeCfg, serverConfig.usdToSypRate, {
    isStaff: true,
    resellerDiscountPct: 0,
    forceRefresh,
    providerIdFilter: filterPid,
  });
  res.json({
    providers: providers.map(toDigitalProviderView),
    storeConfig: storeCfg,
    orders: orders.slice(0, 150),
    catalog,
    customSections,
    manualProducts,
  });
});

app.post('/api/admin/digital/providers', requireAdmin, async (req, res) => {
  const editId = String(req.body?.id || '').trim();
  const name = String(req.body?.name || '').trim().slice(0, 80);
  const baseUrl = normalizeDigitalBaseUrl(req.body?.baseUrl);
  const rawKey = String(req.body?.apiKey || '').trim();
  const isEnabled = req.body?.isEnabled !== false;
  const priority = Number.isFinite(Number(req.body?.priority))
    ? Math.max(1, Math.floor(Number(req.body.priority)))
    : 1;
  const markupPercent =
    req.body?.markupPercent !== undefined && req.body?.markupPercent !== null && req.body?.markupPercent !== ''
      ? Math.max(0, Math.min(200, Number(req.body.markupPercent)))
      : undefined;

  if (!name) {
    return res.status(400).json({ error: 'اسم البوت / المصدر مطلوب.' });
  }
  const providers = await loadDigitalProviders();
  const existing = editId ? providers.find((p) => p.id === editId) : null;
  const effectiveKey = rawKey || existing?.apiKey || '';
  if (!effectiveKey || effectiveKey.length < 8) {
    return res.status(400).json({ error: 'مفتاح API صالح (tgb_...) مطلوب.' });
  }

  const now = Date.now();
  let candidate: StoredDigitalBotProvider = {
    id: existing ? existing.id : `bot-${now.toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    name,
    baseUrl,
    apiKey: effectiveKey,
    isEnabled,
    priority,
    markupPercent,
    cachedBalance: existing?.cachedBalance ?? null,
    cachedCurrency: existing?.cachedCurrency || 'USD',
    productsCount: existing?.productsCount || 0,
    lastSyncAt: existing?.lastSyncAt ?? null,
    lastError: null,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  if (!existing || rawKey || req.body?.testNow !== false) {
    cachedCanbosoProductsByProvider.delete(candidate.id);
    candidate = await syncSingleDigitalProviderServer(candidate, true);
  }

  const nextList = existing
    ? providers.map((p) => (p.id === existing.id ? candidate : p))
    : [...providers, candidate];
  await saveDigitalProviders(nextList);

  res.json({
    ok: true,
    provider: toDigitalProviderView(candidate),
    providers: nextList.map(toDigitalProviderView),
  });
});

app.delete('/api/admin/digital/providers/:id', requireAdmin, async (req, res) => {
  const targetId = String(req.params.id || '').trim();
  const providers = await loadDigitalProviders();
  const nextList = providers.filter((p) => p.id !== targetId);
  cachedCanbosoProductsByProvider.delete(targetId);
  await saveDigitalProviders(nextList);
  res.json({ ok: true, providers: nextList.map(toDigitalProviderView) });
});

app.post('/api/admin/digital/providers/:id/sync', requireStaff, async (req, res) => {
  const targetId = String(req.params.id || '').trim();
  const providers = await loadDigitalProviders();
  const nextList = await Promise.all(
    providers.map(async (p) => {
      if (targetId !== 'all' && p.id !== targetId) return p;
      cachedCanbosoProductsByProvider.delete(p.id);
      return await syncSingleDigitalProviderServer(p, true);
    })
  );
  await saveDigitalProviders(nextList);
  void startDigitalCatalogPrewarmAllLangs({ reason: 'provider_sync' });
  res.json({ ok: true, providers: nextList.map(toDigitalProviderView) });
});

app.post('/api/admin/digital/config', requireAdmin, async (req, res) => {
  const current = await loadDigitalStoreConfig();
  const nextCfg: StoredDigitalStoreConfig = {
    enabled: typeof req.body?.enabled === 'boolean' ? req.body.enabled : current.enabled,
    smartCheapestRouting:
      typeof req.body?.smartCheapestRouting === 'boolean'
        ? req.body.smartCheapestRouting
        : current.smartCheapestRouting,
    defaultMarkupPercent:
      typeof req.body?.defaultMarkupPercent === 'number' && Number.isFinite(req.body.defaultMarkupPercent)
        ? Math.max(0, Math.min(200, req.body.defaultMarkupPercent))
        : current.defaultMarkupPercent,
    vndToUsdRate:
      typeof req.body?.vndToUsdRate === 'number' && req.body.vndToUsdRate >= 1000
        ? Math.round(req.body.vndToUsdRate)
        : current.vndToUsdRate,
  };
  await setKvValue('digital_store_config', nextCfg);
  res.json({ ok: true, storeConfig: nextCfg });
});

app.post('/api/admin/digital/sync-orders', requireStaff, async (_req, res) => {
  const syncSummary = await syncPendingDigitalOrdersServer();
  const orders = await loadDigitalOrders();
  res.json({ ok: true, syncSummary, orders: orders.slice(0, 150) });
});

app.post('/api/admin/digital/sections', requireAdmin, async (req, res) => {
  const editId = String(req.body?.id || '').trim();
  const nameAr = String(req.body?.nameAr || '').trim().slice(0, 80);
  if (!nameAr) {
    return res.status(400).json({ error: 'اسم القسم مطلوب.' });
  }
  const sections = await loadDigitalCustomSectionsServer();
  const existing = editId ? sections.find((s) => s.id === editId) : null;
  const now = Date.now();
  const nextItem: StoredDigitalCustomSectionServer = {
    id: existing ? existing.id : `sec-${now.toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    nameAr,
    nameEn: req.body?.nameEn ? String(req.body.nameEn).trim().slice(0, 80) : existing?.nameEn,
    nameTr: req.body?.nameTr ? String(req.body.nameTr).trim().slice(0, 80) : existing?.nameTr,
    descriptionAr: req.body?.descriptionAr
      ? String(req.body.descriptionAr).trim().slice(0, 240)
      : existing?.descriptionAr,
    iconUrl:
      typeof req.body?.iconUrl === 'string'
        ? req.body.iconUrl.trim().slice(0, 600_000) || undefined
        : existing?.iconUrl,
    sortOrder: Number.isFinite(Number(req.body?.sortOrder))
      ? Math.max(1, Math.floor(Number(req.body.sortOrder)))
      : existing?.sortOrder || sections.length + 1,
    isEnabled: typeof req.body?.isEnabled === 'boolean' ? req.body.isEnabled : existing?.isEnabled !== false,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  const nextList = existing ? sections.map((s) => (s.id === existing.id ? nextItem : s)) : [...sections, nextItem];
  await saveDigitalCustomSectionsServer(nextList);
  res.json({
    ok: true,
    section: nextItem,
    customSections: nextList.sort((a, b) => a.sortOrder - b.sortOrder),
  });
});

app.delete('/api/admin/digital/sections/:id', requireAdmin, async (req, res) => {
  const targetId = String(req.params.id || '').trim();
  const [sections, manualProducts] = await Promise.all([
    loadDigitalCustomSectionsServer(),
    loadDigitalManualProductsServer(),
  ]);
  const nextSections = sections.filter((s) => s.id !== targetId);
  const nextProducts = manualProducts.filter((p) => p.sectionId !== targetId);
  await Promise.all([
    saveDigitalCustomSectionsServer(nextSections),
    saveDigitalManualProductsServer(nextProducts),
  ]);
  res.json({ ok: true, customSections: nextSections, manualProducts: nextProducts });
});

app.post('/api/admin/digital/manual-products', requireAdmin, async (req, res) => {
  const editId = String(req.body?.id || '').trim();
  const sectionId = String(req.body?.sectionId || '').trim();
  const nameAr = String(req.body?.nameAr || '').trim().slice(0, 120);
  const priceUsd = Number(req.body?.priceUsd ?? 0);
  if (!sectionId || !nameAr || !Number.isFinite(priceUsd) || priceUsd <= 0) {
    return res.status(400).json({ error: 'القسم واسم المنتج والسعر بالدولار حقول مطلوبة.' });
  }
  const [sections, manualProducts] = await Promise.all([
    loadDigitalCustomSectionsServer(),
    loadDigitalManualProductsServer(),
  ]);
  if (!sections.some((s) => s.id === sectionId)) {
    return res.status(404).json({ error: 'القسم المحدد غير موجود.' });
  }
  const existing = editId ? manualProducts.find((p) => p.id === editId) : null;
  const now = Date.now();
  const nextProd: StoredDigitalManualProductServer = {
    id: existing ? existing.id : `man-${now.toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    sectionId,
    nameAr,
    nameEn: req.body?.nameEn ? String(req.body.nameEn).trim().slice(0, 120) : existing?.nameEn,
    nameTr: req.body?.nameTr ? String(req.body.nameTr).trim().slice(0, 120) : existing?.nameTr,
    descriptionAr: String(req.body?.descriptionAr || '').trim().slice(0, 2000),
    descriptionEn: req.body?.descriptionEn
      ? String(req.body.descriptionEn).trim().slice(0, 2000)
      : existing?.descriptionEn,
    descriptionTr: req.body?.descriptionTr
      ? String(req.body.descriptionTr).trim().slice(0, 2000)
      : existing?.descriptionTr,
    iconUrl:
      typeof req.body?.iconUrl === 'string'
        ? req.body.iconUrl.trim().slice(0, 600_000) || undefined
        : existing?.iconUrl,
    priceUsd: Number(Math.max(0.01, priceUsd).toFixed(2)),
    stockCount: Number.isFinite(Number(req.body?.stockCount))
      ? Math.max(0, Math.floor(Number(req.body.stockCount)))
      : existing?.stockCount ?? 100,
    soldCount: existing?.soldCount || 0,
    requireCustomerInput:
      typeof req.body?.requireCustomerInput === 'boolean'
        ? req.body.requireCustomerInput
        : existing?.requireCustomerInput || false,
    customerInputLabelAr:
      typeof req.body?.customerInputLabelAr === 'string'
        ? req.body.customerInputLabelAr.trim().slice(0, 160) || undefined
        : existing?.customerInputLabelAr,
    deliveryEtaAr:
      typeof req.body?.deliveryEtaAr === 'string'
        ? req.body.deliveryEtaAr.trim().slice(0, 120) || undefined
        : existing?.deliveryEtaAr,
    isEnabled: typeof req.body?.isEnabled === 'boolean' ? req.body.isEnabled : existing?.isEnabled !== false,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  const nextList = existing
    ? manualProducts.map((p) => (p.id === existing.id ? nextProd : p))
    : [nextProd, ...manualProducts];
  await saveDigitalManualProductsServer(nextList);
  void startDigitalCatalogPrewarmAllLangs({ reason: 'manual_product' });
  res.json({ ok: true, product: nextProd, manualProducts: nextList });
});

app.delete('/api/admin/digital/manual-products/:id', requireAdmin, async (req, res) => {
  const targetId = String(req.params.id || '').trim();
  const manualProducts = await loadDigitalManualProductsServer();
  const nextList = manualProducts.filter((p) => p.id !== targetId);
  await saveDigitalManualProductsServer(nextList);
  res.json({ ok: true, manualProducts: nextList });
});

app.post('/api/admin/digital/orders/:id/fulfill', requireStaff, async (req, res) => {
  const orderId = String(req.params.id || '').trim();
  const action = req.body?.action === 'refund' ? 'refund' : 'deliver';
  const orders = await loadDigitalOrders();
  const idx = orders.findIndex((o: any) => String(o?.id) === orderId);
  if (idx === -1) {
    return res.status(404).json({ error: 'الطلب غير موجود.' });
  }
  const targetOrder = orders[idx];
  if (targetOrder.status !== 'PENDING_DELIVERY') {
    return res.status(400).json({ error: 'تمت معالجة هذا الطلب مسبقاً.' });
  }

  const now = Date.now();
  if (action === 'deliver') {
    const accountUser = String(req.body?.accountUser || '').trim();
    const accountPassword = String(req.body?.accountPassword || '').trim();
    const deliveryNote = String(req.body?.deliveryNote || '').trim();
    const accounts =
      accountUser || accountPassword || deliveryNote
        ? [
            {
              ...(accountUser ? { user: accountUser } : {}),
              ...(accountPassword ? { password: accountPassword } : {}),
              ...(deliveryNote ? { otherInfo: deliveryNote } : {}),
            },
          ]
        : [];
    orders[idx] = {
      ...targetOrder,
      status: 'DELIVERED',
      upstreamStatus: 'completed',
      fulfillmentStatus: 'completed',
      manualDeliveryNote: deliveryNote || undefined,
      accounts,
      deliveredAt: now,
      updatedAt: now,
    };
    await Promise.all([
      saveDigitalOrders(orders),
      targetOrder.userId
        ? pushAccountNotificationToDb(
            String(targetOrder.userId),
            'order',
            `تم تسليم طلبك (${targetOrder.productName}) ✓`,
            deliveryNote || 'تم تنفيذ طلبك اليدوي بنجاح ويمكنك مراجعة التفاصيل من سجل الطلبات.',
            { tag: `manual-del-${targetOrder.id}` }
          )
        : Promise.resolve(),
    ]);
    return res.json({ ok: true, order: orders[idx], orders: orders.slice(0, 150) });
  } else {
    const refundReason = String(req.body?.refundReason || 'تم إلغاء الطلب من الإدارة واسترداد المبلغ.').trim();
    const refundUsd = Number(targetOrder.priceUsd || 0);
    orders[idx] = {
      ...targetOrder,
      status: 'CANCELLED',
      upstreamStatus: 'cancelled',
      fulfillmentStatus: 'cancelled',
      manualDeliveryNote: refundReason,
      refundedAt: now,
      updatedAt: now,
    };
    const sideTasks: Promise<unknown>[] = [saveDigitalOrders(orders)];
    if (targetOrder.userId && refundUsd > 0) {
      const [walletRows, userRows] = await Promise.all([
        supabaseSelect<any>('user_wallets', `?user_id=eq.${encodeURIComponent(targetOrder.userId)}&limit=1`),
        supabaseSelect<any>('auth_users', `?id=eq.${encodeURIComponent(targetOrder.userId)}&limit=1`),
      ]);
      const curBal = Number(walletRows[0]?.balance_usd ?? userRows[0]?.balance_usd ?? 0);
      const nextBal = Number((curBal + refundUsd).toFixed(2));
      sideTasks.push(
        supabaseSyncWallet(
          targetOrder.userId,
          userRows[0]?.name_ar || walletRows[0]?.user_name_ar || 'عميل المنصة',
          userRows[0]?.email || walletRows[0]?.email_or_phone || targetOrder.userId,
          nextBal,
          userRows[0]?.role || walletRows[0]?.role || 'USER'
        ),
        supabasePatch('auth_users', `id=eq.${encodeURIComponent(targetOrder.userId)}`, { balance_usd: nextBal }),
        pushAccountNotificationToDb(
          String(targetOrder.userId),
          'wallet',
          `تم إلغاء الطلب (${targetOrder.productName}) واسترداد الرصيد`,
          `${refundReason} — تم إعادة $${refundUsd.toFixed(2)} إلى محفظتك.`,
          { tag: `manual-ref-${targetOrder.id}` }
        )
      );
    }
    if (targetOrder.deliveryMode === 'manual' || targetOrder.providerId === 'manual_store') {
      const manualProducts = await loadDigitalManualProductsServer();
      const restored = manualProducts.map((m) =>
        m.id === targetOrder.productId
          ? {
              ...m,
              stockCount: m.stockCount + Number(targetOrder.quantity || 1),
              soldCount: Math.max(0, (m.soldCount || 0) - Number(targetOrder.quantity || 1)),
              updatedAt: now,
            }
          : m
      );
      sideTasks.push(saveDigitalManualProductsServer(restored));
    }
    await Promise.all(sideTasks);
    return res.json({ ok: true, order: orders[idx], orders: orders.slice(0, 150) });
  }
});

// ============================================================================
// DIGITAL WARRANTY CLAIMS & SELF-SERVICE COMPENSATION ROUTES
// ============================================================================

async function loadDigitalWarrantyClaims(): Promise<any[]> {
  const list = await getKvValue<any[]>('digital_warranty_claims_list', []);
  return Array.isArray(list) ? list : [];
}

async function saveDigitalWarrantyClaims(claims: any[]) {
  await setKvValue('digital_warranty_claims_list', claims.slice(0, 1000));
}

function evaluateDigitalOrderWarrantyServer(order: any, nowMs = Date.now()) {
  const parsed = parseDigitalWarrantyServer(
    `${String(order?.productName || '')} ${String(order?.productDescription || '')}`
  );
  const purchasedAt = Number(order?.deliveredAt || order?.createdAt || nowMs);
  if (parsed.warrantyBucket === 'none' || parsed.warrantyHours === -2) {
    return {
      ...parsed,
      purchasedAt,
      warrantyExpiresAt: null as number | null,
      eligibility: 'no_warranty' as const,
    };
  }
  if (parsed.warrantyBucket === 'login') {
    const loginWindowMs = 24 * 60 * 60 * 1000;
    const expiresAt = purchasedAt + loginWindowMs;
    return {
      ...parsed,
      purchasedAt,
      warrantyExpiresAt: expiresAt,
      eligibility: nowMs <= expiresAt ? ('login_only' as const) : ('expired' as const),
    };
  }
  if (parsed.warrantyHours > 0) {
    const expiresAt =
      parsed.warrantyHours >= 87600
        ? null
        : purchasedAt + Math.round(parsed.warrantyHours * 60 * 60 * 1000);
    return {
      ...parsed,
      purchasedAt,
      warrantyExpiresAt: expiresAt,
      eligibility:
        expiresAt === null || nowMs <= expiresAt ? ('covered' as const) : ('expired' as const),
    };
  }
  return {
    ...parsed,
    purchasedAt,
    warrantyExpiresAt: null as number | null,
    eligibility: 'unspecified' as const,
  };
}

app.get('/api/digital/warranty-claims/mine', requireAuth, async (req, res) => {
  const user = (req as any).authUser;
  const claims = await loadDigitalWarrantyClaims();
  const mine = claims
    .filter((c) => String(c?.userId || '') === String(user.id))
    .sort((a, b) => Number(b?.createdAt || 0) - Number(a?.createdAt || 0));
  res.json({ ok: true, claims: mine });
});

app.post('/api/digital/warranty-claims', requireAuth, async (req, res) => {
  const user = (req as any).authUser;
  const orderId = String(req.body?.orderId || '').trim();
  const allowedIssues = new Set([
    'not_working',
    'wrong_credentials',
    'stopped_early',
    'missing_features',
    'other',
  ]);
  const issueType = allowedIssues.has(String(req.body?.issueType || ''))
    ? String(req.body.issueType)
    : 'not_working';
  const description = String(req.body?.description || '').trim().slice(0, 1500);
  const rawEvidence =
    typeof req.body?.evidenceImage === 'string' ? req.body.evidenceImage.trim() : '';
  const evidenceImage =
    rawEvidence &&
    (rawEvidence.startsWith('data:image/') || /^https?:\/\//i.test(rawEvidence)) &&
    rawEvidence.length <= 750_000
      ? rawEvidence
      : undefined;

  if (!orderId) {
    return res
      .status(400)
      .json({ ok: false, error: 'يرجى اختيار الطلب المطلوب تقديم طلب التعويض له.' });
  }
  if (description.length < 10) {
    return res.status(400).json({
      ok: false,
      error: 'يرجى كتابة وصف واضح للمشكلة (10 أحرف على الأقل) ليتم مراجعة طلبك بسرعة.',
    });
  }

  const [orders, claims] = await Promise.all([loadDigitalOrders(), loadDigitalWarrantyClaims()]);
  const order = orders.find(
    (o: any) => String(o?.id || '') === orderId && String(o?.userId || '') === String(user.id)
  );
  if (!order) {
    return res.status(404).json({ ok: false, error: 'لم يتم العثور على هذا الطلب ضمن حسابك.' });
  }
  if (order.status === 'CANCELLED' || order.status === 'FAILED') {
    return res
      .status(400)
      .json({ ok: false, error: 'هذا الطلب ملغى أو مسترد بالفعل ولا يحتاج لطلب تعويض.' });
  }

  const existingOpen = claims.find(
    (c) =>
      String(c?.orderId || '') === orderId &&
      String(c?.userId || '') === String(user.id) &&
      (c?.status === 'pending' || c?.status === 'under_review')
  );
  if (existingOpen) {
    return res.status(409).json({
      ok: false,
      error: `يوجد طلب تعويض مفتوح بالفعل لهذا الطلب برقم #${existingOpen.id}.`,
      claim: existingOpen,
    });
  }

  const evalInfo = evaluateDigitalOrderWarrantyServer(order);
  if (evalInfo.eligibility === 'no_warranty') {
    return res.status(400).json({
      ok: false,
      error: 'هذا المنتج مصنّف (بدون ضمان) وفق سياسة المنتج، لذا لا يشمله التعويض.',
    });
  }
  if (evalInfo.eligibility === 'expired') {
    return res.status(400).json({
      ok: false,
      error: 'انتهت مدة الضمان المحددة لهذا الطلب، لذا لا يمكن رفع طلب تعويض جديد.',
    });
  }

  const now = Date.now();
  const claimId = `CLM-${now.toString(36).toUpperCase().slice(-5)}-${crypto
    .randomBytes(2)
    .toString('hex')
    .toUpperCase()}`;

  const reqLangRaw = String(req.body?.lang || 'ar').toLowerCase();
  const reqLang: 'ar' | 'en' | 'tr' =
    reqLangRaw === 'en' || reqLangRaw === 'tr' ? reqLangRaw : 'ar';
  const rawOrdTitle = normalizeAiGuideSource(String(order.productName || '')).slice(0, 400);
  const rawOrdDesc = normalizeAiGuideSource(String(order.productDescription || '')).slice(0, 6000);
  const rawOrdUsage = normalizeAiGuideSource(String(order.usageInstructions || '')).slice(0, 6000);
  const cachedByDesc = digitalAiGuidesCache.get(
    computeDigitalGuideCacheKey(reqLang, 'product', rawOrdTitle, rawOrdDesc)
  );
  const cachedByUsage =
    !cachedByDesc && rawOrdUsage
      ? digitalAiGuidesCache.get(
          computeDigitalGuideCacheKey(reqLang, 'product', rawOrdTitle, rawOrdUsage)
        )
      : undefined;
  const displayHint =
    typeof req.body?.displayProductName === 'string'
      ? req.body.displayProductName.trim().slice(0, 200)
      : '';
  const cleanClaimProductName =
    cachedByDesc?.title?.trim() ||
    cachedByUsage?.title?.trim() ||
    displayHint ||
    String(order.productName || '');

  const claim = {
    id: claimId,
    orderId: String(order.id),
    userId: String(user.id),
    userName: String(user.nameAr || user.email || 'عميل'),
    userEmail: String(user.email || ''),
    productId: String(order.productId || ''),
    productName: cleanClaimProductName,
    priceUsd: Number(order.priceUsd || 0),
    purchasedAt: evalInfo.purchasedAt,
    warrantyLabelAr: evalInfo.warrantyLabelAr,
    warrantyLabelEn: evalInfo.warrantyLabelEn,
    warrantyLabelTr: evalInfo.warrantyLabelTr,
    warrantyHours: evalInfo.warrantyHours,
    warrantyExpiresAt: evalInfo.warrantyExpiresAt,
    eligibility: evalInfo.eligibility,
    issueType,
    description,
    evidenceImage,
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  };

  claims.unshift(claim);
  await Promise.all([
    saveDigitalWarrantyClaims(claims),
    pushAccountNotificationToDb(
      String(user.id),
      'order',
      `تم استلام طلب التعويض #${claimId}`,
      `تم تسجيل طلب الضمان للمنتج (${claim.productName}) وسيتم الرد عليك عبر قسم الضمان والتعويض.`,
      { tag: `claim-new-${claimId}` }
    ),
  ]);

  res.status(201).json({ ok: true, claim });
});

app.get('/api/admin/digital/warranty-claims', requireStaff, async (_req, res) => {
  const [claims, orders] = await Promise.all([loadDigitalWarrantyClaims(), loadDigitalOrders()]);
  const orderMap = new Map(orders.map((o: any) => [String(o?.id || ''), o]));
  const enriched = claims
    .sort((a, b) => Number(b?.createdAt || 0) - Number(a?.createdAt || 0))
    .slice(0, 200)
    .map((c) => {
      const ord = orderMap.get(String(c?.orderId || ''));
      return {
        ...c,
        orderAccounts: Array.isArray(ord?.accounts) ? ord.accounts : [],
      };
    });
  res.json({ ok: true, claims: enriched });
});

app.post('/api/admin/digital/warranty-claims/:id/resolve', requireStaff, async (req, res) => {
  const claimId = String(req.params.id || '').trim();
  const action = String(req.body?.action || '').trim();
  const allowed = new Set(['under_review', 'replaced', 'refunded', 'rejected']);
  if (!allowed.has(action)) {
    return res.status(400).json({ ok: false, error: 'إجراء غير صالح.' });
  }
  const adminNote = String(req.body?.adminNote || '').trim().slice(0, 800);
  const replacementData = String(req.body?.replacementData || '').trim().slice(0, 2000);

  const claims = await loadDigitalWarrantyClaims();
  const idx = claims.findIndex((c) => String(c?.id || '') === claimId);
  if (idx === -1) {
    return res.status(404).json({ ok: false, error: 'طلب التعويض غير موجود.' });
  }
  const target = claims[idx];
  const now = Date.now();
  const alreadyRefunded = target.status === 'refunded';

  const updated = {
    ...target,
    status: action,
    adminNote: adminNote || target.adminNote,
    ...(replacementData ? { replacementData } : {}),
    updatedAt: now,
    ...(action !== 'under_review' ? { resolvedAt: now } : {}),
  };

  const sideTasks: Promise<unknown>[] = [];
  if (action === 'refunded' && !alreadyRefunded && target.userId) {
    const reqRefund = Number(req.body?.refundUsd ?? target.priceUsd ?? 0);
    const maxRefund = Math.max(0, Number(target.priceUsd || 0));
    const refundUsd = Number(Math.max(0, Math.min(maxRefund || reqRefund, reqRefund)).toFixed(2));
    if (refundUsd > 0) {
      updated.refundedUsd = refundUsd;
      const [walletRows, userRows] = await Promise.all([
        supabaseSelect<any>(
          'user_wallets',
          `?user_id=eq.${encodeURIComponent(target.userId)}&limit=1`
        ),
        supabaseSelect<any>('auth_users', `?id=eq.${encodeURIComponent(target.userId)}&limit=1`),
      ]);
      const curBal = Number(walletRows[0]?.balance_usd ?? userRows[0]?.balance_usd ?? 0);
      const nextBal = Number((curBal + refundUsd).toFixed(2));
      sideTasks.push(
        supabaseSyncWallet(
          target.userId,
          userRows[0]?.name_ar || walletRows[0]?.user_name_ar || target.userName || 'عميل المنصة',
          userRows[0]?.email || walletRows[0]?.email_or_phone || target.userEmail || target.userId,
          nextBal,
          userRows[0]?.role || walletRows[0]?.role || 'USER'
        ),
        supabasePatch('auth_users', `id=eq.${encodeURIComponent(target.userId)}`, {
          balance_usd: nextBal,
        }),
        pushAccountNotificationToDb(
          String(target.userId),
          'wallet',
          `تم تعويض طلبك #${target.id} بمبلغ $${refundUsd.toFixed(2)}`,
          adminNote || `تم قبول طلب الضمان للمنتج (${target.productName}) وإضافة المبلغ إلى محفظتك.`,
          { tag: `claim-res-${target.id}` }
        )
      );
    }
  } else if (action === 'replaced' && target.userId) {
    sideTasks.push(
      pushAccountNotificationToDb(
        String(target.userId),
        'order',
        `تم تسليم البديل لطلب التعويض #${target.id}`,
        adminNote || `يمكنك نسخ بيانات البديل الآن من قسم الضمان والتعويض في متجر المنتجات الرقمية.`,
        { tag: `claim-res-${target.id}` }
      )
    );
  } else if (action === 'rejected' && target.userId) {
    sideTasks.push(
      pushAccountNotificationToDb(
        String(target.userId),
        'order',
        `تحديث بخصوص طلب التعويض #${target.id}`,
        adminNote || 'لم يتم قبول طلب التعويض وفق شروط الضمان الخاصة بالمنتج.',
        { tag: `claim-res-${target.id}` }
      )
    );
  }

  claims[idx] = updated;
  sideTasks.push(saveDigitalWarrantyClaims(claims));
  await Promise.all(sideTasks);
  res.json({ ok: true, claim: updated });
});

app.post('/api/admin/settings', requireAdmin, async (req, res) => {
  const {
    smsMarkupPercent,
    esimMarkupPercent,
    usdToSypRate,
    usdToTryRate,
    rubToUsdRate,
    syriatelMerchantCode,
    syriatelMerchantName,
    shamcashWalletAddress,
    shamcashAccountHolder,
    binancePayId,
    binanceUsdtTrc20,
    binanceUsdtBep20,
    lowProviderBalanceThresholdUsd,
  } = req.body;

  if (typeof smsMarkupPercent === 'number' && smsMarkupPercent >= 0) {
    serverConfig.smsMarkupPercent = smsMarkupPercent;
    pricesCache.clear();
  }
  if (typeof esimMarkupPercent === 'number' && esimMarkupPercent >= 0) {
    serverConfig.esimMarkupPercent = esimMarkupPercent;
    esimLiveCache.clear();
  }
  if (typeof usdToSypRate === 'number' && usdToSypRate > 0) {
    serverConfig.usdToSypRate = usdToSypRate;
    pricesCache.clear();
    esimLiveCache.clear();
  }
  if (typeof usdToTryRate === 'number' && usdToTryRate > 0) {
    serverConfig.usdToTryRate = usdToTryRate;
  }
  if (typeof rubToUsdRate === 'number' && rubToUsdRate > 0) {
    serverConfig.rubToUsdRate = rubToUsdRate;
    pricesCache.clear();
  }
  if (typeof syriatelMerchantCode === 'string') {
    serverConfig.syriatelMerchantCode = syriatelMerchantCode.trim();
  }
  if (typeof syriatelMerchantName === 'string') {
    serverConfig.syriatelMerchantName = syriatelMerchantName.trim();
  }
  if (typeof shamcashWalletAddress === 'string') {
    serverConfig.shamcashWalletAddress = shamcashWalletAddress.trim();
  }
  if (typeof shamcashAccountHolder === 'string') {
    serverConfig.shamcashAccountHolder = shamcashAccountHolder.trim();
  }
  if (typeof binanceUsdtTrc20 === 'string') {
    const clean = binanceUsdtTrc20.trim();
    if (clean && !/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(clean)) {
      return res.status(400).json({
        error: 'عنوان محفظة USDT TRC20 غير صالح (يجب أن يبدأ بحرف T ويتكون من 34 محرفاً).',
      });
    }
    serverConfig.binanceUsdtTrc20 = clean;
  }
  if (typeof binanceUsdtBep20 === 'string') {
    const clean = binanceUsdtBep20.trim();
    if (clean && !/^0x[a-fA-F0-9]{40}$/.test(clean)) {
      return res.status(400).json({
        error: 'عنوان محفظة USDT BEP20 غير صالح (يجب أن يبدأ بـ 0x ويتكون من 42 محرفاً سداسياً).',
      });
    }
    serverConfig.binanceUsdtBep20 = clean;
  }
  if (typeof binancePayId === 'string') {
    serverConfig.binancePayId = binancePayId.trim();
  }
  if (
    typeof lowProviderBalanceThresholdUsd === 'number' &&
    Number.isFinite(lowProviderBalanceThresholdUsd) &&
    lowProviderBalanceThresholdUsd >= 0 &&
    lowProviderBalanceThresholdUsd <= 100000
  ) {
    serverConfig.lowProviderBalanceThresholdUsd = Number(lowProviderBalanceThresholdUsd.toFixed(2));
  }

  const nowIso = new Date().toISOString();
  await supabaseUpsert(
    'app_settings',
    [
      {
        id: 'global_config',
        sms_markup_percent: serverConfig.smsMarkupPercent,
        esim_markup_percent: serverConfig.esimMarkupPercent,
        usd_to_syp_rate: serverConfig.usdToSypRate,
        usd_to_try_rate: serverConfig.usdToTryRate,
        rub_to_usd_rate: serverConfig.rubToUsdRate,
        updated_at: nowIso,
      },
    ],
    'id'
  );

  // Persist receiving wallet/gateway addresses directly into Supabase payment_gateways
  const persistGatewayAddress = async (
    code: string,
    address: string,
    qrCodeText: string,
    holder?: string,
    fallbackMeta?: { id: string; nameAr: string; minTopUp: number; currency: string; instructionsAr: string; defaultHolder: string }
  ) => {
    const existingRows = await supabaseSelect<any>(
      'payment_gateways',
      `?code=eq.${encodeURIComponent(code)}&select=id,code`
    );
    if (existingRows.length > 0) {
      const patchPayload: Record<string, any> = {
        account_address: address,
        qr_code_text: qrCodeText,
        updated_at: nowIso,
      };
      if (holder !== undefined) {
        patchPayload.account_holder = holder;
      }
      await supabasePatch('payment_gateways', `code=eq.${encodeURIComponent(code)}`, patchPayload);
    } else if (fallbackMeta) {
      await supabaseUpsert(
        'payment_gateways',
        [
          {
            id: fallbackMeta.id,
            code,
            name_ar: fallbackMeta.nameAr,
            account_address: address,
            account_holder: holder ?? fallbackMeta.defaultHolder,
            qr_code_text: qrCodeText,
            min_topup_amount: fallbackMeta.minTopUp,
            currency: fallbackMeta.currency,
            is_enabled: true,
            instructions_ar: fallbackMeta.instructionsAr,
            updated_at: nowIso,
          },
        ],
        'id'
      );
    }
  };

  const gwUpdates: Promise<void>[] = [];
  if (typeof binancePayId === 'string') {
    const addr = serverConfig.binancePayId;
    gwUpdates.push(
      persistGatewayAddress(
        'binance',
        addr,
        addr ? `BINANCEPAY:${addr}` : '',
        undefined,
        {
          id: 'gw-binance',
          nameAr: 'باينانس باي (Binance Pay)',
          minTopUp: 2,
          currency: 'USDT',
          instructionsAr: 'أرسل USDT عبر Binance Pay ID بدون عمولة ثم ضع رقم الطلب (Order ID).',
          defaultHolder: 'AliSMS Official Pay',
        }
      )
    );
  }
  if (typeof binanceUsdtTrc20 === 'string') {
    const addr = serverConfig.binanceUsdtTrc20;
    gwUpdates.push(
      persistGatewayAddress('usdt_trc20', addr, addr, undefined, {
        id: 'gw-usdt-trc20',
        nameAr: 'شبكة ترون (USDT TRC20)',
        minTopUp: 5,
        currency: 'USDT',
        instructionsAr: 'أرسل USDT على شبكة TRC20 حصراً ثم أدخل رمز المعاملة (TxID).',
        defaultHolder: 'USDT Treasury TRC20',
      })
    );
  }
  if (typeof binanceUsdtBep20 === 'string') {
    const addr = serverConfig.binanceUsdtBep20;
    gwUpdates.push(
      persistGatewayAddress('usdt_bep20', addr, addr, undefined, {
        id: 'gw-usdt-bep20',
        nameAr: 'USDT (شبكة BEP20 — تحقق تلقائي فوري)',
        minTopUp: 1,
        currency: 'USDT',
        instructionsAr: 'أدخل المبلغ لتوليد فاتورة مؤقتة بمبلغ دقيق على شبكة BSC (BEP20)، حوّل المبلغ تماماً ثم الصق رمز المعاملة (TxHash) للتحقق المباشر التلقائي.',
        defaultHolder: 'BNB Smart Chain (BEP20)',
      })
    );
  }
  if (typeof shamcashWalletAddress === 'string' || typeof shamcashAccountHolder === 'string') {
    gwUpdates.push(
      persistGatewayAddress(
        'shamcash',
        serverConfig.shamcashWalletAddress,
        serverConfig.shamcashWalletAddress,
        typeof shamcashAccountHolder === 'string' ? serverConfig.shamcashAccountHolder : undefined
      )
    );
  }
  if (typeof syriatelMerchantCode === 'string' || typeof syriatelMerchantName === 'string') {
    gwUpdates.push(
      persistGatewayAddress(
        'syriatel',
        serverConfig.syriatelMerchantCode,
        serverConfig.syriatelMerchantCode,
        typeof syriatelMerchantName === 'string' ? serverConfig.syriatelMerchantName : undefined
      )
    );
  }
  if (gwUpdates.length > 0) {
    await Promise.all(gwUpdates);
  }

  appendStaffAuditLog(
    (req as any).authUser,
    'SETTINGS_UPDATE',
    `تحديث إعدادات المنصة (هامش SMS ${serverConfig.smsMarkupPercent}%، حد تنبيه المزود $${serverConfig.lowProviderBalanceThresholdUsd})`
  );

  const [syncStatus, grizzlyEsimSession] = await Promise.all([
    syncProviderBalance(),
    loadGrizzlyEsimSession(),
  ]);
  const balanceUsd =
    syncStatus.balanceRub !== null
      ? Number(syncStatus.balanceRub.toFixed(2))
      : null;

  res.json({
    settings: {
      hasApiKey: Boolean(serverConfig.grizzlyApiKey.trim()),
      maskedApiKey: maskKey(serverConfig.grizzlyApiKey.trim()),
      hasSyriaTodayKey: Boolean(serverConfig.syriaTodayApiKey.trim()),
      maskedSyriaTodayKey: maskKey(serverConfig.syriaTodayApiKey.trim()),
      hasBinanceApiKeys: Boolean(
        process.env.BINANCE_API_KEY?.trim() && process.env.BINANCE_API_SECRET?.trim()
      ),
      hasSupabaseConfig: supabaseHealthState.configured,
      supabaseTablesReady: supabaseHealthState.tablesReady,
      supabaseStatusMessage: supabaseHealthState.message,
      isLiveMode: syncStatus.isLive,
      apiStatusError: syncStatus.error || null,
      providerBalanceRub: syncStatus.balanceRub,
      providerBalanceUsd: balanceUsd,
      staticCryptoWalletTrx: cachedStaticWalletTrx,
      lastSyncAt: Date.now(),
      smsMarkupPercent: serverConfig.smsMarkupPercent,
      esimMarkupPercent: serverConfig.esimMarkupPercent,
      usdToSypRate: serverConfig.usdToSypRate,
      usdToTryRate: serverConfig.usdToTryRate,
      rubToUsdRate: serverConfig.rubToUsdRate,
      syriatelMerchantCode: serverConfig.syriatelMerchantCode,
      syriatelMerchantName: serverConfig.syriatelMerchantName,
      shamcashWalletAddress: serverConfig.shamcashWalletAddress,
      shamcashAccountHolder: serverConfig.shamcashAccountHolder,
      binancePayId: serverConfig.binancePayId,
      binanceUsdtTrc20: serverConfig.binanceUsdtTrc20,
      binanceUsdtBep20: serverConfig.binanceUsdtBep20,
      autoVerifyPayments: serverConfig.autoVerifyPayments,
      lowProviderBalanceThresholdUsd: serverConfig.lowProviderBalanceThresholdUsd,
      isProviderBalanceLow:
        balanceUsd !== null && balanceUsd < serverConfig.lowProviderBalanceThresholdUsd,
      hasGrizzlyEsimSession: Boolean(grizzlyEsimSession && (grizzlyEsimSession.accessToken || grizzlyEsimSession.refreshToken)),
      grizzlyEsimSessionMode:
        grizzlyEsimSession && grizzlyEsimSession.refreshToken
          ? 'AUTO_REFRESH'
          : grizzlyEsimSession && grizzlyEsimSession.accessToken
          ? 'TOKEN_ONLY'
          : 'DISCONNECTED',
      grizzlyEsimLastError: grizzlyEsimSession?.lastError || null,
      grizzlyEsimLastSyncAt: grizzlyEsimSession?.lastSyncAt || null,
      grizzlyEsimAccountLabel: grizzlyEsimSession?.accountLabel || null,
      grizzlyEsimBalanceUsd: grizzlyEsimSession?.balanceUsd ?? null,
    },
  });
});

// ============================================================================
// 11. REAL-TIME INTERNAL SUPPORT CHAT (REST + WebSockets, Voice/Emoji/Image)
// ============================================================================

interface ServerChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  senderRole: 'ADMIN' | 'MODERATOR' | 'RESELLER' | 'USER';
  senderAvatarUrl?: string;
  type: 'text' | 'image' | 'audio';
  text?: string;
  mediaDataUrl?: string;
  audioDurationSec?: number;
  createdAt: number;
}

interface ServerConversation {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  userAvatarUrl?: string;
  status: 'OPEN' | 'RESOLVED';
  chatBanned?: boolean;
  chatBanReason?: string;
  unreadForAdmin: number;
  unreadForUser: number;
  updatedAt: number;
  messages: ServerChatMessage[];
}

const supportConversations = new Map<string, ServerConversation>();
const supportWsClients = new Map<WebSocket, { userId: string; role: 'ADMIN' | 'MODERATOR' | 'RESELLER' | 'USER' }>();

function broadcastSupportEvent(targetUserId: string, event: Record<string, unknown>) {
  const payload = JSON.stringify(event);
  for (const [ws, meta] of supportWsClients.entries()) {
    if (ws.readyState !== WebSocket.OPEN) continue;
    if (meta.role === 'ADMIN' || meta.role === 'MODERATOR' || meta.userId === targetUserId) {
      ws.send(payload);
    }
  }
}

interface ChatBanRecord {
  banned: boolean;
  reason?: string;
  bannedAt: number;
  bannedBy?: string;
}

const supportChatBansMemory = new Map<string, ChatBanRecord>();

function mergeSupportMessages(
  baseList: ServerChatMessage[] | undefined,
  incomingList: ServerChatMessage[] | undefined
): ServerChatMessage[] {
  const byId = new Map<string, ServerChatMessage>();
  for (const m of baseList || []) {
    if (m && m.id) byId.set(m.id, m);
  }
  for (const m of incomingList || []) {
    if (m && m.id) byId.set(m.id, m);
  }
  return Array.from(byId.values()).sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
}

async function getSupportChatBansMap(): Promise<Record<string, ChatBanRecord>> {
  const remote = isSupabaseConfigured()
    ? (await getKvValue<Record<string, ChatBanRecord>>('support_chat_banned_users', {})) || {}
    : {};
  const merged: Record<string, ChatBanRecord> = { ...remote };
  for (const [uid, rec] of supportChatBansMemory.entries()) {
    if (!merged[uid] || Number(rec.bannedAt || 0) >= Number(merged[uid].bannedAt || 0)) {
      merged[uid] = rec;
    }
  }
  return merged;
}

async function setSupportChatBan(
  userId: string,
  banned: boolean,
  reason: string | undefined,
  bannedBy: string
): Promise<ChatBanRecord> {
  const rec: ChatBanRecord = {
    banned,
    reason: banned ? (reason || '').trim().slice(0, 240) || undefined : undefined,
    bannedAt: Date.now(),
    bannedBy,
  };
  supportChatBansMemory.set(userId, rec);
  if (isSupabaseConfigured()) {
    try {
      const current =
        (await getKvValue<Record<string, ChatBanRecord>>('support_chat_banned_users', {})) || {};
      current[userId] = rec;
      await setKvValue('support_chat_banned_users', current);
    } catch {
      // Non-blocking
    }
  }
  return rec;
}

async function persistSupportConversationToSupabase(conv: ServerConversation): Promise<void> {
  if (!isSupabaseConfigured()) return;
  try {
    await supabaseUpsert(
      'support_conversations',
      [
        {
          user_id: conv.userId,
          user_name_ar: conv.userName,
          user_email: conv.userEmail,
          unread_admin: conv.unreadForAdmin,
          unread_user: conv.unreadForUser,
          updated_at: conv.updatedAt,
          messages: conv.messages,
        },
      ],
      'user_id'
    );
    const statuses =
      (await getKvValue<Record<string, 'OPEN' | 'RESOLVED'>>('support_conversation_statuses', {})) ||
      {};
    statuses[conv.userId] = conv.status;
    await setKvValue('support_conversation_statuses', statuses);
  } catch {
    // Non-blocking sync fallback
  }
}

async function syncSingleConversationFromSupabase(userId: string): Promise<ServerConversation | undefined> {
  const convId = `conv-${userId}`;
  const existingMem = supportConversations.get(convId);
  if (!isSupabaseConfigured()) {
    if (existingMem) {
      const ban = supportChatBansMemory.get(userId);
      existingMem.chatBanned = Boolean(ban?.banned);
      existingMem.chatBanReason = ban?.reason;
    }
    return existingMem;
  }
  try {
    const [rows, statuses, bans] = await Promise.all([
      supabaseSelect<any>(
        'support_conversations',
        `?user_id=eq.${encodeURIComponent(userId)}&limit=1`
      ),
      getKvValue<Record<string, 'OPEN' | 'RESOLVED'>>('support_conversation_statuses', {}),
      getSupportChatBansMap(),
    ]);
    const row = rows?.[0];
    const banRec = bans[userId];
    if (!row) {
      if (existingMem) {
        existingMem.chatBanned = Boolean(banRec?.banned);
        existingMem.chatBanReason = banRec?.reason;
      }
      return existingMem;
    }
    const uRecord = Array.from(authUsers.values()).find((u) => u.id === userId);
    const dbMessages: ServerChatMessage[] = Array.isArray(row.messages) ? row.messages : [];
    const mergedMessages = mergeSupportMessages(existingMem?.messages, dbMessages);
    const dbUpdatedAt = Number(row.updated_at || 0);
    const memUpdatedAt = Number(existingMem?.updatedAt || 0);
    const useDbCounters = dbUpdatedAt >= memUpdatedAt;

    const synced: ServerConversation = {
      id: convId,
      userId,
      userName: String(row.user_name_ar || existingMem?.userName || uRecord?.nameAr || 'مستخدم'),
      userEmail: String(row.user_email || existingMem?.userEmail || uRecord?.email || ''),
      userAvatarUrl: existingMem?.userAvatarUrl || uRecord?.avatarUrl,
      status: statuses?.[userId] === 'RESOLVED' ? 'RESOLVED' : 'OPEN',
      chatBanned: Boolean(banRec?.banned),
      chatBanReason: banRec?.reason,
      unreadForAdmin: useDbCounters
        ? Number(row.unread_admin || 0)
        : Number(existingMem?.unreadForAdmin || 0),
      unreadForUser: useDbCounters
        ? Number(row.unread_user || 0)
        : Number(existingMem?.unreadForUser || 0),
      updatedAt: Math.max(dbUpdatedAt, memUpdatedAt, Date.now()),
      messages: mergedMessages,
    };
    supportConversations.set(convId, synced);
    return synced;
  } catch {
    return existingMem;
  }
}

async function syncAllConversationsFromSupabase(): Promise<void> {
  if (!isSupabaseConfigured()) {
    for (const conv of supportConversations.values()) {
      const ban = supportChatBansMemory.get(conv.userId);
      conv.chatBanned = Boolean(ban?.banned);
      conv.chatBanReason = ban?.reason;
    }
    return;
  }
  try {
    const [rows, statuses, bans] = await Promise.all([
      supabaseSelect<any>('support_conversations', '?order=updated_at.desc&limit=200'),
      getKvValue<Record<string, 'OPEN' | 'RESOLVED'>>('support_conversation_statuses', {}),
      getSupportChatBansMap(),
    ]);
    const statusMap = statuses || {};
    const dbUserIds = new Set<string>();
    for (const r of rows || []) {
      const uid = String(r.user_id || '');
      if (!uid) continue;
      dbUserIds.add(uid);
      const convId = `conv-${uid}`;
      const existingMem = supportConversations.get(convId);
      const uRecord = Array.from(authUsers.values()).find((u) => u.id === uid);
      const dbMessages: ServerChatMessage[] = Array.isArray(r.messages) ? r.messages : [];
      const mergedMessages = mergeSupportMessages(existingMem?.messages, dbMessages);
      const dbUpdatedAt = Number(r.updated_at || 0);
      const memUpdatedAt = Number(existingMem?.updatedAt || 0);
      const useDbCounters = dbUpdatedAt >= memUpdatedAt;
      const banRec = bans[uid];

      supportConversations.set(convId, {
        id: convId,
        userId: uid,
        userName: String(r.user_name_ar || existingMem?.userName || uRecord?.nameAr || 'مستخدم'),
        userEmail: String(r.user_email || existingMem?.userEmail || uRecord?.email || ''),
        userAvatarUrl: existingMem?.userAvatarUrl || uRecord?.avatarUrl,
        status: statusMap[uid] === 'RESOLVED' ? 'RESOLVED' : 'OPEN',
        chatBanned: Boolean(banRec?.banned),
        chatBanReason: banRec?.reason,
        unreadForAdmin: useDbCounters
          ? Number(r.unread_admin || 0)
          : Number(existingMem?.unreadForAdmin || 0),
        unreadForUser: useDbCounters
          ? Number(r.unread_user || 0)
          : Number(existingMem?.unreadForUser || 0),
        updatedAt: Math.max(dbUpdatedAt, memUpdatedAt, Date.now()),
        messages: mergedMessages,
      });
    }
    // Also attach fresh ban status to any memory-only conversations
    for (const conv of supportConversations.values()) {
      if (!dbUserIds.has(conv.userId)) {
        const banRec = bans[conv.userId];
        conv.chatBanned = Boolean(banRec?.banned);
        conv.chatBanReason = banRec?.reason;
      }
    }
  } catch {
    // Fallback to in-memory conversations
  }
}

function getOrCreateUserConversation(user: AuthRecord): ServerConversation {
  const convId = `conv-${user.id}`;
  let conv = supportConversations.get(convId);
  if (!conv) {
    const ban = supportChatBansMemory.get(user.id);
    conv = {
      id: convId,
      userId: user.id,
      userName: user.nameAr,
      userEmail: user.email,
      userAvatarUrl: user.avatarUrl,
      status: 'OPEN',
      chatBanned: Boolean(ban?.banned),
      chatBanReason: ban?.reason,
      unreadForAdmin: 0,
      unreadForUser: 0,
      updatedAt: Date.now(),
      messages: [
        {
          id: `msg-welcome-${user.id}`,
          conversationId: convId,
          senderId: 'usr-admin-1',
          senderName: 'الإدارة العليا — AliSMS',
          senderRole: 'ADMIN',
          type: 'text',
          text: 'مرحباً بك في الدعم الفني المباشر! يمكنك إرسال استفسارك كنص أو صورة أو رسالة صوتية وسيتم الرد عليك فوراً.',
          createdAt: Date.now(),
        },
      ],
    };
    supportConversations.set(convId, conv);
  } else {
    conv.userName = user.nameAr || conv.userName;
    conv.userEmail = user.email || conv.userEmail;
    if (user.avatarUrl) conv.userAvatarUrl = user.avatarUrl;
  }
  return conv;
}

app.get('/api/support/my-conversation', requireAuth, async (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  await syncSingleConversationFromSupabase(user.id);
  const conv = getOrCreateUserConversation(user);
  const bans = await getSupportChatBansMap();
  const banRec = bans[user.id];
  conv.chatBanned = Boolean(banRec?.banned);
  conv.chatBanReason = banRec?.reason;

  const markRead = String(req.query.markRead || '') === '1';
  if (markRead && conv.unreadForUser > 0) {
    conv.unreadForUser = 0;
    await persistSupportConversationToSupabase(conv);
    broadcastSupportEvent(conv.userId, {
      type: 'chat:read',
      conversationId: conv.id,
      readerRole: user.role,
      unreadForUser: 0,
      unreadForAdmin: conv.unreadForAdmin,
    });
  }
  res.json({ conversation: conv });
});

app.post('/api/support/read', requireAuth, async (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  await syncSingleConversationFromSupabase(user.id);
  const conv = getOrCreateUserConversation(user);
  conv.unreadForUser = 0;
  await persistSupportConversationToSupabase(conv);
  broadcastSupportEvent(conv.userId, {
    type: 'chat:read',
    conversationId: conv.id,
    readerRole: user.role,
    unreadForUser: 0,
    unreadForAdmin: conv.unreadForAdmin,
  });
  res.json({ ok: true, conversation: conv });
});

app.get('/api/support/admin/conversations', requireStaff, async (_req, res) => {
  await syncAllConversationsFromSupabase();
  const list = Array.from(supportConversations.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  const totalUnreadForAdmin = list.reduce((sum, c) => sum + Number(c.unreadForAdmin || 0), 0);
  res.json({ conversations: list, totalUnreadForAdmin });
});

app.post('/api/support/admin/read', requireStaff, async (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  const targetConvId = String(req.body?.conversationId || '');
  const targetUserId = targetConvId.replace(/^conv-/, '');
  if (targetUserId) {
    await syncSingleConversationFromSupabase(targetUserId);
  }
  const conv = supportConversations.get(targetConvId);
  if (!conv) return res.status(404).json({ error: 'المحادثة غير موجودة.' });
  conv.unreadForAdmin = 0;
  await persistSupportConversationToSupabase(conv);
  broadcastSupportEvent(conv.userId, {
    type: 'chat:read',
    conversationId: conv.id,
    readerRole: user.role,
    unreadForAdmin: 0,
    unreadForUser: conv.unreadForUser,
  });
  res.json({ ok: true, conversation: conv });
});

app.post('/api/support/admin/ban', requireAdmin, async (req, res) => {
  const admin: AuthRecord = (req as any).authUser;
  const targetConvId = String(req.body?.conversationId || '');
  const targetUserId = String(req.body?.userId || targetConvId.replace(/^conv-/, '')).trim();
  if (!targetUserId) return res.status(400).json({ error: 'معرّف المستخدم مطلوب.' });

  const banned = Boolean(req.body?.banned);
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 240) : undefined;

  await syncSingleConversationFromSupabase(targetUserId);
  const rec = await setSupportChatBan(targetUserId, banned, reason, admin.nameAr);
  const convId = `conv-${targetUserId}`;
  const conv = supportConversations.get(convId);
  if (conv) {
    conv.chatBanned = rec.banned;
    conv.chatBanReason = rec.reason;
    conv.unreadForAdmin = 0;
    conv.updatedAt = Date.now();
  }

  broadcastSupportEvent(targetUserId, {
    type: 'chat:ban',
    conversationId: convId,
    userId: targetUserId,
    chatBanned: rec.banned,
    chatBanReason: rec.reason,
    conversation: conv,
  });

  void pushAccountNotificationToDb(
    targetUserId,
    'support',
    rec.banned ? 'تم حظرك من محادثة الدعم الفني' : 'تم رفع الحظر عن محادثة الدعم الفني',
    rec.banned
      ? rec.reason
        ? `تم تقييد إرسال الرسائل في الدعم الفني. السبب: ${rec.reason}`
        : 'تم تقييد إرسال الرسائل في الدعم الفني من قِبل الإدارة.'
      : 'يمكنك الآن التواصل مع فريق الدعم الفني المباشر مجدداً.',
    { tag: `support-ban-${targetUserId}-${Date.now()}` }
  );

  res.json({ ok: true, chatBanned: rec.banned, chatBanReason: rec.reason, conversation: conv });
});

app.post('/api/support/messages', requireAuth, async (req, res) => {
  const user: AuthRecord = (req as any).authUser;
  const isStaff = user.role === 'ADMIN' || user.role === 'MODERATOR';
  const { conversationId, type, text, mediaDataUrl, audioDurationSec, adminDisplayName } = req.body;

  // Enforce chat ban for non-staff users
  if (!isStaff) {
    const bans = await getSupportChatBansMap();
    const banRec = bans[user.id];
    if (banRec?.banned) {
      return res.status(403).json({
        error: banRec.reason
          ? `تم حظرك من المحادثة في الدعم الفني. السبب: ${banRec.reason}`
          : 'تم حظرك من المحادثة في الدعم الفني من قِبل الإدارة.',
        chatBanned: true,
        chatBanReason: banRec.reason,
      });
    }
  }

  // ALWAYS sync the latest conversation from Supabase BEFORE appending so no message is ever overwritten!
  let conv: ServerConversation | undefined;
  if (isStaff && conversationId) {
    const targetUid = String(conversationId).replace(/^conv-/, '');
    await syncSingleConversationFromSupabase(targetUid);
    conv = supportConversations.get(String(conversationId));
    if (!conv) return res.status(404).json({ error: 'المحادثة غير موجودة.' });
  } else {
    await syncSingleConversationFromSupabase(user.id);
    conv = getOrCreateUserConversation(user);
  }

  const msgType = type === 'image' || type === 'audio' ? type : 'text';
  const cleanText = typeof text === 'string' ? text.trim().slice(0, 2000) : '';
  let cleanMedia: string | undefined;

  if (msgType === 'image') {
    const raw = String(mediaDataUrl || '');
    if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,/.test(raw) || raw.length > 3_000_000) {
      return res.status(400).json({ error: 'صيغة الصورة غير مدعومة أو حجمها يتجاوز 2 ميغابايت.' });
    }
    cleanMedia = raw;
  } else if (msgType === 'audio') {
    const raw = String(mediaDataUrl || '');
    if (!/^data:audio\/(webm|ogg|mp4|mpeg|wav|aac)(;codecs=[^;]+)?;base64,/.test(raw) || raw.length > 4_000_000) {
      return res.status(400).json({ error: 'صيغة الصوت غير مدعومة أو حجم التسجيل كبير جداً.' });
    }
    cleanMedia = raw;
  } else if (!cleanText) {
    return res.status(400).json({ error: 'يرجى كتابة رسالة قبل الإرسال.' });
  }

  const msg: ServerChatMessage = {
    id: `msg-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    conversationId: conv.id,
    senderId: user.id,
    senderName:
      user.role === 'ADMIN' && typeof adminDisplayName === 'string' && adminDisplayName.trim()
        ? adminDisplayName.trim()
        : user.role === 'MODERATOR'
        ? `${user.nameAr} — مشرف`
        : user.nameAr,
    senderRole: user.role,
    senderAvatarUrl: user.avatarUrl,
    type: msgType,
    text: cleanText || undefined,
    mediaDataUrl: cleanMedia,
    audioDurationSec: typeof audioDurationSec === 'number' ? audioDurationSec : undefined,
    createdAt: Date.now(),
  };

  conv.messages = mergeSupportMessages(conv.messages, [msg]);
  conv.updatedAt = Date.now();
  const isStaffReplyingToCustomer = isStaff && conv.userId !== user.id;
  if (isStaffReplyingToCustomer) {
    conv.unreadForUser += 1;
    conv.unreadForAdmin = 0;
  } else if (isStaff) {
    conv.unreadForAdmin = 0;
  } else {
    conv.unreadForAdmin += 1;
    conv.status = 'OPEN';
  }

  // AWAIT persistence to Supabase so concurrent polls or cross-origin replies never read stale state
  await persistSupportConversationToSupabase(conv);

  broadcastSupportEvent(conv.userId, {
    type: 'chat:message',
    conversationId: conv.id,
    message: msg,
    conversation: conv,
  });

  // Real-time background notification + Web Push so replies alert even when drawer/tab is closed
  const previewText =
    cleanText || (msgType === 'audio' ? 'رسالة صوتية جديدة' : 'مرفق صورة جديد');
  if (isStaffReplyingToCustomer) {
    void pushAccountNotificationToDb(
      conv.userId,
      'support',
      `رد جديد من الدعم الفني (${msg.senderName})`,
      previewText.slice(0, 140),
      { tag: `support-reply-${msg.id}`, skipWebPush: false }
    );
  } else if (!isStaff) {
    const staffIds = Array.from(authUsers.values())
      .filter((u) => u.role === 'ADMIN' || u.role === 'MODERATOR')
      .map((u) => u.id);
    if (staffIds.length > 0) {
      void sendWebPushToUserIds(staffIds, {
        title: `رسالة دعم فني من ${conv.userName}`,
        body: previewText.slice(0, 140),
        tag: `support-user-${msg.id}`,
      });
    }
  }

  res.json({ message: msg, conversation: conv });
});

app.post('/api/support/admin/status', requireStaff, async (req, res) => {
  const { conversationId, status } = req.body;
  const targetUid = String(conversationId || '').replace(/^conv-/, '');
  if (targetUid) {
    await syncSingleConversationFromSupabase(targetUid);
  }
  const conv = supportConversations.get(String(conversationId));
  if (!conv) return res.status(404).json({ error: 'المحادثة غير موجودة.' });
  conv.status = status === 'RESOLVED' || status === 'CLOSED' ? 'RESOLVED' : 'OPEN';
  conv.unreadForAdmin = 0;
  conv.updatedAt = Date.now();
  await persistSupportConversationToSupabase(conv);
  broadcastSupportEvent(conv.userId, {
    type: 'chat:status',
    conversationId: conv.id,
    status: conv.status,
    conversation: conv,
  });
  res.json({ conversation: conv });
});

app.delete('/api/support/admin/:conversationId', requireAdmin, async (req, res) => {
  const id = String(req.params.conversationId);
  const targetUid = id.replace(/^conv-/, '');
  if (targetUid) {
    await syncSingleConversationFromSupabase(targetUid);
  }
  const conv = supportConversations.get(id);
  const uidToDelete = conv?.userId || targetUid;
  supportConversations.delete(id);
  if (uidToDelete && isSupabaseConfigured()) {
    await supabaseDelete('support_conversations', `?user_id=eq.${encodeURIComponent(uidToDelete)}`);
  }
  if (uidToDelete) {
    broadcastSupportEvent(uidToDelete, { type: 'chat:deleted', conversationId: id });
  }
  res.json({ ok: true });
});

// ============================================================================
// 11B. DYNAMIC CMS AUTO-TRANSLATION ENGINE (Arabic Source -> TR / EN, Cached)
// ============================================================================
const TRANSLATION_CACHE_PATH = path.resolve(process.cwd(), 'data', 'translations-cache.json');
const translationCache = new Map<string, string>();

try {
  if (fs.existsSync(TRANSLATION_CACHE_PATH)) {
    const raw = JSON.parse(fs.readFileSync(TRANSLATION_CACHE_PATH, 'utf8'));
    if (raw && typeof raw === 'object') {
      for (const [k, v] of Object.entries(raw)) {
        if (typeof v === 'string') translationCache.set(k, v);
      }
    }
  }
} catch {
  // Ignore malformed cache file
}

let flushTranslationTimer: NodeJS.Timeout | null = null;
function scheduleTranslationCacheFlush() {
  if (flushTranslationTimer) return;
  flushTranslationTimer = setTimeout(() => {
    flushTranslationTimer = null;
    try {
      const dir = path.dirname(TRANSLATION_CACHE_PATH);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const obj: Record<string, string> = {};
      for (const [k, v] of translationCache.entries()) {
        obj[k] = v;
      }
      fs.writeFileSync(TRANSLATION_CACHE_PATH, JSON.stringify(obj, null, 2), 'utf8');
    } catch {
      // Ignore write error
    }
  }, 1500);
}

async function translateSingleUniversalText(
  text: string,
  targetLang: 'ar' | 'tr' | 'en',
  sourceLang: 'auto' | 'ar' | 'tr' | 'en' = 'auto'
): Promise<string> {
  const clean = text.trim();
  if (!clean) return text;
  if (targetLang === 'ar' && /[\u0600-\u06FF]/.test(clean) && !/[A-Za-z]{3,}/.test(clean)) {
    return clean;
  }
  if (
    targetLang === 'en' &&
    !/[\u0600-\u06FF\u011E\u011F\u0130\u0131\u015E\u015F\u00C7\u00E7\u00D6\u00F6\u00DC\u00FC\u00C0-\u024F\u1E00-\u1EFF]/.test(
      clean
    )
  ) {
    return clean;
  }

  const cacheKey = `${targetLang}::${sourceLang}::${clean}`;
  const hit = translationCache.get(cacheKey);
  if (hit) return hit;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
      sourceLang
    )}&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(clean)}`;
    const resp = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (resp.ok) {
      const data: any = await resp.json();
      if (Array.isArray(data?.[0])) {
        const translated = data[0]
          .map((chunk: any) => (Array.isArray(chunk) ? String(chunk[0] || '') : ''))
          .join('')
          .trim();
        if (translated) {
          translationCache.set(cacheKey, translated);
          scheduleTranslationCacheFlush();
          return translated;
        }
      }
    }
  } catch {
    // Fallback below
  }

  const fallbackSl =
    sourceLang !== 'auto'
      ? sourceLang
      : /[\u0600-\u06FF]/.test(clean)
      ? 'ar'
      : /[ğĞşŞıİöÖüÜçÇ]/.test(clean)
      ? 'tr'
      : 'en';
  if (fallbackSl !== targetLang) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
        clean.slice(0, 480)
      )}&langpair=${encodeURIComponent(fallbackSl)}|${encodeURIComponent(targetLang)}`;
      const resp = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      if (resp.ok) {
        const data: any = await resp.json();
        const translated = String(data?.responseData?.translatedText || '').trim();
        if (translated && translated.toLowerCase() !== clean.toLowerCase()) {
          translationCache.set(cacheKey, translated);
          scheduleTranslationCacheFlush();
          return translated;
        }
      }
    } catch {
      // Ignore network failure
    }
  }

  return clean;
}

app.post('/api/translate', async (req, res) => {
  const targetLang =
    req.body?.targetLang === 'tr' ? 'tr' : req.body?.targetLang === 'ar' ? 'ar' : req.body?.targetLang === 'en' ? 'en' : null;
  const rawSource = String(req.body?.sourceLang || 'auto').toLowerCase();
  const sourceLang: 'auto' | 'ar' | 'tr' | 'en' =
    rawSource === 'ar' || rawSource === 'tr' || rawSource === 'en' ? rawSource : 'auto';
  const texts: unknown = req.body?.texts;
  if (!targetLang || !Array.isArray(texts)) {
    return res.status(400).json({ error: 'Invalid translation request' });
  }

  const uniqueTexts = Array.from(
    new Set(
      texts
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((s) => s.trim())
        .slice(0, 40)
    )
  );

  const translations: Record<string, string> = {};
  await Promise.all(
    uniqueTexts.map(async (src) => {
      translations[src] = await translateSingleUniversalText(src, targetLang, sourceLang);
    })
  );

  res.json({ targetLang, translations });
});

// ============================================================================
// 11B. SMART AI DIGITAL GUIDE LISTENER (Gemini Interactions API + Persistent Cache)
// ============================================================================

type DigitalAiGuideSpecKey = 'format' | 'duration' | 'warranty' | 'devices' | 'type' | 'region';
interface StoredDigitalAiGuideSpec {
  key: DigitalAiGuideSpecKey;
  label: string;
  value: string;
  isLtr?: boolean;
}
interface StoredDigitalAiGuide {
  cacheKey: string;
  targetLang: 'ar' | 'en' | 'tr';
  detectedSourceLang?: string;
  title?: string;
  summary?: string;
  specs: StoredDigitalAiGuideSpec[];
  steps: string[];
  warnings: string[];
  updatedAt: number;
}

const DIGITAL_AI_GUIDES_PATH = path.resolve(process.cwd(), 'data', 'digital-ai-guides.json');
const digitalAiGuidesCache = new Map<string, StoredDigitalAiGuide>();
const inFlightDigitalAiGuides = new Map<string, Promise<StoredDigitalAiGuide>>();

try {
  if (fs.existsSync(DIGITAL_AI_GUIDES_PATH)) {
    const raw = JSON.parse(fs.readFileSync(DIGITAL_AI_GUIDES_PATH, 'utf8'));
    if (raw && typeof raw === 'object') {
      for (const [k, v] of Object.entries(raw)) {
        const item = v as any;
        if (item && typeof item === 'object' && Array.isArray(item.steps) && Array.isArray(item.specs)) {
          digitalAiGuidesCache.set(k, item as StoredDigitalAiGuide);
        }
      }
    }
  }
} catch {
  // Ignore malformed guide cache
}

let flushAiGuidesTimer: NodeJS.Timeout | null = null;
function scheduleDigitalAiGuidesFlush() {
  if (flushAiGuidesTimer) return;
  flushAiGuidesTimer = setTimeout(() => {
    flushAiGuidesTimer = null;
    try {
      const dir = path.dirname(DIGITAL_AI_GUIDES_PATH);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const entries = Array.from(digitalAiGuidesCache.entries()).slice(-6000);
      const obj: Record<string, StoredDigitalAiGuide> = {};
      for (const [k, v] of entries) obj[k] = v;
      fs.writeFileSync(DIGITAL_AI_GUIDES_PATH, JSON.stringify(obj, null, 2), 'utf8');
    } catch {
      // Ignore write failure
    }
  }, 800);
}

const AI_SPEC_LABELS: Record<'ar' | 'en' | 'tr', Record<DigitalAiGuideSpecKey, string>> = {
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

const VALID_AI_SPEC_KEYS = new Set<DigitalAiGuideSpecKey>([
  'format',
  'duration',
  'warranty',
  'devices',
  'type',
  'region',
]);

function normalizeAiGuideSource(raw: string): string {
  return String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

async function callGeminiRewriteDigitalGuide(params: {
  cacheKey: string;
  targetLang: 'ar' | 'en' | 'tr';
  kind: 'product' | 'instructions';
  title: string;
  text: string;
}): Promise<StoredDigitalAiGuide> {
  const ai = getGeminiClient();
  if (!ai) {
    const err = new Error('GEMINI_API_KEY is not configured on the server.');
    (err as any).statusCode = 503;
    (err as any).code = 'AI_NOT_CONFIGURED';
    throw err;
  }

  const targetLangName =
    params.targetLang === 'ar'
      ? 'Arabic (Modern, clear, natural customer-friendly Arabic)'
      : params.targetLang === 'tr'
      ? 'Turkish (Natural, clear, customer-friendly Turkish)'
      : 'English (Natural, clear, customer-friendly English)';

  const systemInstruction = [
    'You are an expert e-commerce localization editor for a digital products & subscriptions store.',
    `Read the raw source product ${params.kind === 'instructions' ? 'post-purchase usage instructions and description' : 'details and description'} in its ORIGINAL native language (which may be English, Vietnamese, Arabic, Turkish, Russian, or mixed supplier slang).`,
    `Rewrite and clarify everything cleanly into ${targetLangName}.`,
    'Rules:',
    '1. Do NOT produce awkward literal translation. Understand the meaning and write natural, crisp, easy-to-understand sentences.',
    '2. Decode supplier abbreviations accurately: e.g., BH / Bảo hành = warranty, KBH = no warranty, BHF = full warranty, acc riêng = private account, dùng chung = shared account, slot = invited seat/slot, fake IP / proxy = VPN/proxy needed, mail|pass|2fa = credential format.',
    '3. NEVER alter URLs, emails, delivery credential formats (like email|pass|2fa), codes, or exact numbers/durations. For spec key "format", keep the raw exact pattern verbatim and set isLtr=true.',
    '4. Never invent promises or remove restrictions/warnings. Preserve every real condition, duration, device limit, region requirement, and warranty limit faithfully.',
    '5. Deduplicate repeated lines and keep bullets short and scannable.',
    '6. Output valid JSON strictly matching the schema.',
    '7. Populate "specs" only when present in the source (allowed keys: format, duration, warranty, devices, type, region).',
    '8. Put activation/usage instructions or helpful service details in "steps" as clear ordered items.',
    '9. Put restrictions, "do not change email/password/2FA", IP/VPN requirements, and no-warranty notes in "warnings".',
  ].join('\n');

  const prompt = [
    params.title ? `Product Title (original): ${params.title}` : '',
    `Source Text (original):\n${params.text || params.title}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const responseSchema = {
    type: 'object',
    properties: {
      detectedSourceLang: { type: 'string', description: 'Short ISO code like en, vi, ar, tr, ru, or mixed.' },
      title: { type: 'string', description: 'Clean localized product title without spammy emojis.' },
      summary: { type: 'string', description: 'One concise clear sentence summarizing what the customer gets.' },
      specs: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            key: { type: 'string', enum: ['format', 'duration', 'warranty', 'devices', 'type', 'region'] },
            value: { type: 'string' },
            isLtr: { type: 'boolean' },
          },
          required: ['key', 'value'],
        },
      },
      steps: {
        type: 'array',
        items: { type: 'string' },
        description: 'Clear ordered usage/activation instructions or service details.',
      },
      warnings: {
        type: 'array',
        items: { type: 'string' },
        description: 'Important restrictions, warranty limits, or rules.',
      },
    },
    required: ['summary', 'specs', 'steps', 'warnings'],
  };

  let lastErr: any = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        input: prompt,
        system_instruction: systemInstruction,
        generation_config: { thinking_level: 'minimal' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: responseSchema,
        },
        store: false,
      });

      const rawJson = String(interaction.output_text || '').trim();
      if (!rawJson) {
        throw new Error('Empty response from Gemini.');
      }

      let parsed: any;
      try {
        parsed = JSON.parse(rawJson);
      } catch {
        const cleaned = rawJson.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
        parsed = JSON.parse(cleaned);
      }

      const labels = AI_SPEC_LABELS[params.targetLang];
      const seenKeys = new Set<DigitalAiGuideSpecKey>();
      const specs: StoredDigitalAiGuideSpec[] = [];
      for (const s of Array.isArray(parsed?.specs) ? parsed.specs : []) {
        const k = String(s?.key || '').trim() as DigitalAiGuideSpecKey;
        const val = String(s?.value || '').trim();
        if (!VALID_AI_SPEC_KEYS.has(k) || !val || seenKeys.has(k)) continue;
        seenKeys.add(k);
        specs.push({
          key: k,
          label: labels[k],
          value: val,
          isLtr: k === 'format' ? true : Boolean(s?.isLtr),
        });
      }

      const steps = Array.from(
        new Set(
          (Array.isArray(parsed?.steps) ? parsed.steps : [])
            .map((x: any) => String(x || '').trim())
            .filter((x: string) => x.length >= 2)
        )
      ).slice(0, 20) as string[];

      const warnings = Array.from(
        new Set(
          (Array.isArray(parsed?.warnings) ? parsed.warnings : [])
            .map((x: any) => String(x || '').trim())
            .filter((x: string) => x.length >= 2)
        )
      ).slice(0, 15) as string[];

      const guide: StoredDigitalAiGuide = {
        cacheKey: params.cacheKey,
        targetLang: params.targetLang,
        detectedSourceLang: String(parsed?.detectedSourceLang || '').trim() || undefined,
        title: String(parsed?.title || '').trim() || undefined,
        summary: String(parsed?.summary || '').trim() || undefined,
        specs,
        steps,
        warnings,
        updatedAt: Date.now(),
      };

      digitalAiGuidesCache.set(params.cacheKey, guide);
      scheduleDigitalAiGuidesFlush();
      return guide;
    } catch (err: any) {
      lastErr = err;
      const status = Number(err?.status || err?.statusCode || 0);
      const retryable = status === 429 || status === 500 || status === 503 || status === 504;
      if (!retryable || attempt === 2) break;
      await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt)));
    }
  }
  throw lastErr || new Error('Failed to rewrite digital guide.');
}

app.post('/api/digital/ai-guide', async (req, res) => {
  try {
    const rawTarget = String(req.body?.targetLang || '').toLowerCase();
    const targetLang: 'ar' | 'en' | 'tr' | null =
      rawTarget === 'ar' || rawTarget === 'en' || rawTarget === 'tr' ? rawTarget : null;
    if (!targetLang) {
      return res.status(400).json({ ok: false, error: 'Invalid targetLang.' });
    }

    const kind: 'product' | 'instructions' =
      req.body?.kind === 'instructions' ? 'instructions' : 'product';
    const title = normalizeAiGuideSource(String(req.body?.title || '')).slice(0, 400);
    const text = normalizeAiGuideSource(String(req.body?.text || '')).slice(0, 6000);
    const force = Boolean(req.body?.force);

    if (!title && !text) {
      return res.status(400).json({ ok: false, error: 'Missing source text or title.' });
    }

    const cacheKey = crypto
      .createHash('sha256')
      .update(`${targetLang}::${kind}::${title.toLowerCase()}::${text}`)
      .digest('hex')
      .slice(0, 32);

    if (!force) {
      const existing = digitalAiGuidesCache.get(cacheKey);
      if (existing) {
        return res.json({ ok: true, guide: { ...existing, cached: true } });
      }
    }

    let pending = inFlightDigitalAiGuides.get(cacheKey);
    if (!pending) {
      pending = callGeminiRewriteDigitalGuide({ cacheKey, targetLang, kind, title, text }).finally(() => {
        inFlightDigitalAiGuides.delete(cacheKey);
      });
      inFlightDigitalAiGuides.set(cacheKey, pending);
    }

    const guide = await pending;
    return res.json({ ok: true, guide: { ...guide, cached: false } });
  } catch (err: any) {
    const status = Number(err?.statusCode || err?.status || 502);
    const safeStatus = status >= 400 && status <= 599 ? status : 502;
    return res.status(safeStatus).json({
      ok: false,
      code: err?.code || 'AI_REWRITE_FAILED',
      error: err?.message || 'تعذّر تحميل تفاصيل المنتج حالياً.',
    });
  }
});

function computeDigitalGuideCacheKey(
  targetLang: 'ar' | 'en' | 'tr',
  kind: 'product' | 'instructions',
  title: string,
  text: string
): string {
  return crypto
    .createHash('sha256')
    .update(`${targetLang}::${kind}::${title.toLowerCase()}::${text}`)
    .digest('hex')
    .slice(0, 32);
}

interface BatchCatalogRewriteInput {
  idx: number;
  productId: string;
  cacheKey: string;
  title: string;
  text: string;
}

async function callGeminiRewriteDigitalBatch(params: {
  targetLang: 'ar' | 'en' | 'tr';
  items: BatchCatalogRewriteInput[];
}): Promise<Map<string, StoredDigitalAiGuide>> {
  const ai = getGeminiClient();
  if (!ai) {
    const err = new Error('AI service is not configured on the server.');
    (err as any).statusCode = 503;
    (err as any).code = 'AI_NOT_CONFIGURED';
    throw err;
  }

  const targetLangName =
    params.targetLang === 'ar'
      ? 'Arabic (Modern, crisp, natural customer-friendly Arabic)'
      : params.targetLang === 'tr'
      ? 'Turkish (Natural, crisp, customer-friendly Turkish)'
      : 'English (Natural, crisp, customer-friendly English)';

  const systemInstruction = [
    'You are an expert e-commerce catalog editor for a digital products & subscriptions store.',
    `For EVERY item in the input array, read its ORIGINAL raw title and description (may contain English, Vietnamese, Arabic, Turkish, emojis, or supplier slang).`,
    `Rewrite both its TITLE and DETAILS cleanly into ${targetLangName}.`,
    'Rules:',
    '1. Every item must get a CRYSTAL-CLEAR, attractive, self-explanatory "title" (no spam emojis, no [VIP]/[KING] tags, keep official brand name like ChatGPT, Canva, Netflix, Telegram, NordVPN, plus clear plan/duration/account type in target language).',
    '2. Decode supplier jargon accurately: BH/Bảo hành=warranty, KBH=no warranty, BHF=full warranty, acc riêng=private account, dùng chung=shared account, slot=invited seat/slot, fake IP/proxy=VPN/proxy required, mail|pass|2fa=credential format.',
    '3. Keep "summary" to one clear concise sentence summarizing what the customer gets.',
    '4. NEVER alter URLs, emails, credential formats (like email|pass|2fa), codes, or exact numbers/durations. For spec key "format", preserve verbatim and set isLtr=true.',
    '5. Never invent promises or drop restrictions/warnings. Keep specs/steps/warnings concise and deduplicated.',
    '6. Return a JSON array with ONE entry per input item, preserving the exact integer "idx" field.',
    '7. Allowed spec keys: format, duration, warranty, devices, type, region.',
  ].join('\n');

  const compactInput = params.items.map((it) => ({
    idx: it.idx,
    title: it.title.slice(0, 260),
    desc: it.text.slice(0, 900),
  }));

  const responseSchema = {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        idx: { type: 'integer' },
        title: { type: 'string' },
        summary: { type: 'string' },
        specs: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              key: { type: 'string', enum: ['format', 'duration', 'warranty', 'devices', 'type', 'region'] },
              value: { type: 'string' },
              isLtr: { type: 'boolean' },
            },
            required: ['key', 'value'],
          },
        },
        steps: { type: 'array', items: { type: 'string' } },
        warnings: { type: 'array', items: { type: 'string' } },
      },
      required: ['idx', 'title', 'summary', 'specs', 'steps', 'warnings'],
    },
  };

  let lastErr: any = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        input: JSON.stringify(compactInput),
        system_instruction: systemInstruction,
        generation_config: { thinking_level: 'minimal' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: responseSchema,
        },
        store: false,
      });

      const rawJson = String(interaction.output_text || '').trim();
      if (!rawJson) throw new Error('Empty batch response.');

      let parsed: any;
      try {
        parsed = JSON.parse(rawJson);
      } catch {
        const cleaned = rawJson.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
        parsed = JSON.parse(cleaned);
      }

      if (!Array.isArray(parsed)) {
        throw new Error('Batch response was not an array.');
      }

      const byIdx = new Map<number, BatchCatalogRewriteInput>();
      for (const it of params.items) byIdx.set(it.idx, it);

      const labels = AI_SPEC_LABELS[params.targetLang];
      const outMap = new Map<string, StoredDigitalAiGuide>();
      const nowMs = Date.now();

      for (const row of parsed) {
        const idxNum = Number(row?.idx);
        const orig = byIdx.get(idxNum);
        if (!orig) continue;

        const seenKeys = new Set<DigitalAiGuideSpecKey>();
        const specs: StoredDigitalAiGuideSpec[] = [];
        for (const s of Array.isArray(row?.specs) ? row.specs : []) {
          const k = String(s?.key || '').trim() as DigitalAiGuideSpecKey;
          const val = String(s?.value || '').trim();
          if (!VALID_AI_SPEC_KEYS.has(k) || !val || seenKeys.has(k)) continue;
          seenKeys.add(k);
          specs.push({
            key: k,
            label: labels[k],
            value: val,
            isLtr: k === 'format' ? true : Boolean(s?.isLtr),
          });
        }

        const steps = Array.from(
          new Set(
            (Array.isArray(row?.steps) ? row.steps : [])
              .map((x: any) => String(x || '').trim())
              .filter((x: string) => x.length >= 2)
          )
        ).slice(0, 12) as string[];

        const warnings = Array.from(
          new Set(
            (Array.isArray(row?.warnings) ? row.warnings : [])
              .map((x: any) => String(x || '').trim())
              .filter((x: string) => x.length >= 2)
          )
        ).slice(0, 10) as string[];

        const cleanTitle = String(row?.title || '').trim() || orig.title;
        const cleanSummary = String(row?.summary || '').trim() || '';

        const entry: StoredDigitalAiGuide = {
          cacheKey: orig.cacheKey,
          targetLang: params.targetLang,
          title: cleanTitle,
          summary: cleanSummary,
          specs,
          steps,
          warnings,
          updatedAt: nowMs,
        };

        digitalAiGuidesCache.set(orig.cacheKey, entry);
        outMap.set(orig.productId, entry);
      }

      if (outMap.size > 0) {
        scheduleDigitalAiGuidesFlush();
      }
      return outMap;
    } catch (err: any) {
      lastErr = err;
      const status = Number(err?.status || err?.statusCode || 0);
      const retryable = status === 429 || status === 500 || status === 503 || status === 504;
      if (!retryable || attempt === 2) break;
      await new Promise((r) => setTimeout(r, 450 * Math.pow(2, attempt)));
    }
  }
  throw lastErr || new Error('Failed to rewrite catalog batch.');
}

app.post('/api/digital/ai-catalog/status', (req, res) => {
  const rawTarget = String(req.body?.targetLang || '').toLowerCase();
  const targetLang: 'ar' | 'en' | 'tr' | null =
    rawTarget === 'ar' || rawTarget === 'en' || rawTarget === 'tr' ? rawTarget : null;
  const items: unknown = req.body?.items;
  if (!targetLang || !Array.isArray(items)) {
    return res.status(400).json({ ok: false, error: 'Invalid status request.' });
  }

  const cachedMap: Record<string, StoredDigitalAiGuide> = {};
  const missingIds: string[] = [];
  let count = 0;

  for (const raw of items.slice(0, 2000)) {
    const productId = String((raw as any)?.productId || '').trim();
    if (!productId) continue;
    const title = normalizeAiGuideSource(String((raw as any)?.title || '')).slice(0, 400);
    const text = normalizeAiGuideSource(String((raw as any)?.text || '')).slice(0, 6000);
    const cacheKey = computeDigitalGuideCacheKey(targetLang, 'product', title, text);
    count += 1;

    const hit = digitalAiGuidesCache.get(cacheKey);
    if (hit && hit.title) {
      cachedMap[productId] = hit;
    } else {
      missingIds.push(productId);
    }
  }

  return res.json({
    ok: true,
    targetLang,
    total: count,
    cachedCount: Object.keys(cachedMap).length,
    missingCount: missingIds.length,
    cachedMap,
    missingIds,
  });
});

app.post('/api/digital/ai-catalog/prepare', async (req, res) => {
  try {
    const rawTarget = String(req.body?.targetLang || '').toLowerCase();
    const targetLang: 'ar' | 'en' | 'tr' | null =
      rawTarget === 'ar' || rawTarget === 'en' || rawTarget === 'tr' ? rawTarget : null;
    const rawItems: unknown = req.body?.items;
    const force = Boolean(req.body?.force);

    if (!targetLang || !Array.isArray(rawItems)) {
      return res.status(400).json({ ok: false, error: 'Invalid prepare request.' });
    }

    const results: Record<string, StoredDigitalAiGuide> = {};
    const toProcess: BatchCatalogRewriteInput[] = [];
    const seenKeys = new Set<string>();

    for (const raw of rawItems.slice(0, 24)) {
      const productId = String((raw as any)?.productId || '').trim();
      if (!productId) continue;
      const title = normalizeAiGuideSource(String((raw as any)?.title || '')).slice(0, 400);
      const text = normalizeAiGuideSource(String((raw as any)?.text || '')).slice(0, 6000);
      if (!title && !text) continue;

      const cacheKey = computeDigitalGuideCacheKey(targetLang, 'product', title, text);
      if (!force) {
        const hit = digitalAiGuidesCache.get(cacheKey);
        if (hit && hit.title) {
          results[productId] = hit;
          continue;
        }
      }
      if (seenKeys.has(cacheKey)) continue;
      seenKeys.add(cacheKey);
      toProcess.push({
        idx: toProcess.length,
        productId,
        cacheKey,
        title,
        text,
      });
    }

    if (toProcess.length > 0) {
      const batchMap = await callGeminiRewriteDigitalBatch({ targetLang, items: toProcess });
      for (const item of toProcess) {
        const entry = batchMap.get(item.productId) || digitalAiGuidesCache.get(item.cacheKey);
        if (entry) {
          results[item.productId] = entry;
        } else {
          // Ensure a clean minimal fallback is NOT saved silently; report missing id for retry
        }
      }
    }

    // Re-check any requested duplicate productIds that shared a cacheKey with processed items
    const missingIds: string[] = [];
    for (const raw of rawItems.slice(0, 24)) {
      const productId = String((raw as any)?.productId || '').trim();
      if (!productId || results[productId]) continue;
      const title = normalizeAiGuideSource(String((raw as any)?.title || '')).slice(0, 400);
      const text = normalizeAiGuideSource(String((raw as any)?.text || '')).slice(0, 6000);
      const cacheKey = computeDigitalGuideCacheKey(targetLang, 'product', title, text);
      const hit = digitalAiGuidesCache.get(cacheKey);
      if (hit && hit.title) {
        results[productId] = hit;
      } else {
        missingIds.push(productId);
      }
    }

    return res.json({
      ok: true,
      targetLang,
      results,
      missingIds,
    });
  } catch (err: any) {
    const status = Number(err?.statusCode || err?.status || 502);
    const safeStatus = status >= 400 && status <= 599 ? status : 502;
    return res.status(safeStatus).json({
      ok: false,
      code: err?.code || 'AI_BATCH_FAILED',
      error: err?.message || 'تعذّر تحميل المنتجات حالياً.',
    });
  }
});

// ============================================================================
// Background Multi-Language Digital Catalog Pre-Warmer (AR / TR / EN)
// Ensures every customer in every language loads prepared products immediately.
// ============================================================================

const PREWARM_LANGS: Array<'ar' | 'tr' | 'en'> = ['ar', 'tr', 'en'];
const PREWARM_BATCH_SIZE = 10;
const PREWARM_CONCURRENCY = 3;

interface PrewarmLangStatus {
  total: number;
  cached: number;
  missing: number;
  state: 'idle' | 'ready' | 'warming' | 'error';
}

const digitalCatalogWarmState: {
  running: boolean;
  lastStartedAt: number | null;
  lastFinishedAt: number | null;
  lastError: string | null;
  activeLang: 'ar' | 'tr' | 'en' | null;
  langs: Record<'ar' | 'tr' | 'en', PrewarmLangStatus>;
} = {
  running: false,
  lastStartedAt: null,
  lastFinishedAt: null,
  lastError: null,
  activeLang: null,
  langs: {
    ar: { total: 0, cached: 0, missing: 0, state: 'idle' },
    tr: { total: 0, cached: 0, missing: 0, state: 'idle' },
    en: { total: 0, cached: 0, missing: 0, state: 'idle' },
  },
};

let digitalCatalogWarmPromise: Promise<void> | null = null;
let digitalCatalogWarmRescanNeeded = false;
let digitalCatalogWarmInterval: NodeJS.Timeout | null = null;

async function collectPublicDigitalCatalogSourceItems(): Promise<
  Array<{ productId: string; title: string; text: string }>
> {
  const [providers, storeCfg, customSections, manualProducts] = await Promise.all([
    loadDigitalProviders(),
    loadDigitalStoreConfig(),
    loadDigitalCustomSectionsServer(),
    loadDigitalManualProductsServer(),
  ]);
  const apiProducts = await buildMergedDigitalCatalogServer(
    providers,
    storeCfg,
    serverConfig.usdToSypRate,
    {
      isStaff: false,
      resellerDiscountPct: 0,
      forceRefresh: false,
      providerIdFilter: '',
      includeOutOfStock: false,
    }
  );
  const manualItems = buildManualCatalogItemsServer(
    customSections,
    manualProducts,
    0,
    serverConfig.usdToSypRate
  ).filter((m) => m.available > 0);
  const all = [...manualItems, ...apiProducts];
  return all
    .map((p: any) => {
      const productId = String(p.productId || p.key || '').trim();
      const title = normalizeAiGuideSource(
        p.deliveryMode === 'manual' ? p.nameAr || p.name || '' : p.name || ''
      ).slice(0, 400);
      const text = normalizeAiGuideSource(
        p.deliveryMode === 'manual'
          ? p.descriptionAr || p.description || ''
          : p.description || ''
      ).slice(0, 6000);
      return { productId, title, text };
    })
    .filter((it) => Boolean(it.productId && (it.title || it.text)));
}

function updateWarmCountsFromItems(
  items: Array<{ productId: string; title: string; text: string }>
) {
  for (const lang of PREWARM_LANGS) {
    let cached = 0;
    for (const it of items) {
      const key = computeDigitalGuideCacheKey(lang, 'product', it.title, it.text);
      const hit = digitalAiGuidesCache.get(key);
      if (hit && hit.title) cached += 1;
    }
    const missing = Math.max(0, items.length - cached);
    const prevState = digitalCatalogWarmState.langs[lang].state;
    digitalCatalogWarmState.langs[lang] = {
      total: items.length,
      cached,
      missing,
      state:
        missing === 0
          ? 'ready'
          : digitalCatalogWarmState.running && digitalCatalogWarmState.activeLang === lang
          ? 'warming'
          : prevState === 'error'
          ? 'error'
          : 'idle',
    };
  }
}

async function refreshDigitalCatalogWarmCounts() {
  try {
    const items = await collectPublicDigitalCatalogSourceItems();
    updateWarmCountsFromItems(items);
  } catch {
    // keep existing snapshot
  }
  return digitalCatalogWarmState;
}

async function startDigitalCatalogPrewarmAllLangs(options?: {
  reason?: string;
  langs?: Array<'ar' | 'tr' | 'en'>;
}) {
  if (!getGeminiClient()) {
    return;
  }
  if (digitalCatalogWarmPromise) {
    digitalCatalogWarmRescanNeeded = true;
    return;
  }
  const targetLangs =
    Array.isArray(options?.langs) && options.langs.length > 0
      ? options.langs.filter((l): l is 'ar' | 'tr' | 'en' => l === 'ar' || l === 'tr' || l === 'en')
      : PREWARM_LANGS;

  digitalCatalogWarmPromise = (async () => {
    digitalCatalogWarmState.running = true;
    digitalCatalogWarmState.lastStartedAt = Date.now();
    digitalCatalogWarmState.lastError = null;
    try {
      do {
        digitalCatalogWarmRescanNeeded = false;
        const items = await collectPublicDigitalCatalogSourceItems();
        if (items.length === 0) break;
        updateWarmCountsFromItems(items);

        for (const lang of targetLangs) {
          digitalCatalogWarmState.activeLang = lang;
          const seenKeys = new Set<string>();
          const missingBatchInputs: BatchCatalogRewriteInput[] = [];
          for (const it of items) {
            const cacheKey = computeDigitalGuideCacheKey(lang, 'product', it.title, it.text);
            const hit = digitalAiGuidesCache.get(cacheKey);
            if (hit && hit.title) continue;
            if (seenKeys.has(cacheKey)) continue;
            seenKeys.add(cacheKey);
            missingBatchInputs.push({
              idx: 0,
              productId: it.productId,
              cacheKey,
              title: it.title,
              text: it.text,
            });
          }

          if (missingBatchInputs.length === 0) {
            digitalCatalogWarmState.langs[lang].state = 'ready';
            continue;
          }

          digitalCatalogWarmState.langs[lang].state = 'warming';
          console.log(
            `[Digital Prewarm] Preparing ${missingBatchInputs.length} items for '${lang}' (${options?.reason || 'auto'})...`
          );

          const chunks: BatchCatalogRewriteInput[][] = [];
          for (let i = 0; i < missingBatchInputs.length; i += PREWARM_BATCH_SIZE) {
            chunks.push(
              missingBatchInputs
                .slice(i, i + PREWARM_BATCH_SIZE)
                .map((x, idx) => ({ ...x, idx }))
            );
          }

          let cursor = 0;
          let failedChunks = 0;
          const worker = async () => {
            while (cursor < chunks.length) {
              const myIdx = cursor++;
              const chunk = chunks[myIdx];
              try {
                await callGeminiRewriteDigitalBatch({ targetLang: lang, items: chunk });
              } catch (err: any) {
                failedChunks += 1;
                digitalCatalogWarmState.lastError =
                  err?.message || `Prewarm failed for ${lang} batch ${myIdx + 1}`;
              }
              updateWarmCountsFromItems(items);
            }
          };

          await Promise.all(
            Array.from({ length: Math.min(PREWARM_CONCURRENCY, Math.max(1, chunks.length)) }, () =>
              worker()
            )
          );

          updateWarmCountsFromItems(items);
          if (digitalCatalogWarmState.langs[lang].missing > 0 && failedChunks > 0) {
            digitalCatalogWarmState.langs[lang].state = 'error';
          }
        }
        digitalCatalogWarmState.activeLang = null;
      } while (digitalCatalogWarmRescanNeeded);
    } catch (err: any) {
      digitalCatalogWarmState.lastError = err?.message || 'Prewarm error';
    } finally {
      digitalCatalogWarmState.running = false;
      digitalCatalogWarmState.activeLang = null;
      digitalCatalogWarmState.lastFinishedAt = Date.now();
      digitalCatalogWarmPromise = null;
      scheduleDigitalAiGuidesFlush();
    }
  })();
}

function startBackgroundDigitalCatalogPrewarmer() {
  setTimeout(() => {
    void startDigitalCatalogPrewarmAllLangs({ reason: 'boot' });
  }, 4000);
  if (!digitalCatalogWarmInterval) {
    digitalCatalogWarmInterval = setInterval(() => {
      void startDigitalCatalogPrewarmAllLangs({ reason: 'scheduled' });
    }, 15 * 60 * 1000);
  }
}

app.get('/api/admin/digital/ai-catalog/warm-status', requireStaff, async (_req, res) => {
  const status = await refreshDigitalCatalogWarmCounts();
  return res.json({ ok: true, ...status });
});

app.post('/api/admin/digital/ai-catalog/warm', requireStaff, async (req, res) => {
  const rawLangs = Array.isArray(req.body?.langs) ? req.body.langs : undefined;
  void startDigitalCatalogPrewarmAllLangs({ reason: 'admin_manual', langs: rawLangs });
  const status = await refreshDigitalCatalogWarmCounts();
  return res.json({ ok: true, started: true, ...status });
});


// ============================================================================
// 12. HTTP + WEBSOCKET SERVER & VITE MIDDLEWARE
// ============================================================================

async function startServer() {
  const distPath = path.resolve(process.cwd(), 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distPath);

  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (result?.code) {
          res.setHeader('Content-Type', 'application/javascript');
          return res.send(
            result.code.replace(
              'transport.connect(createHMRHandler(handleMessage));',
              '/* hmr disabled: no websocket */'
            )
          );
        }
      } catch {
        // fallback to default vite middleware
      }
      next();
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: '/ws/support' });

  wss.on('connection', async (ws, req) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const cookies = parseCookies(req.headers.cookie);
      const token = url.searchParams.get('token') || cookies[SESSION_COOKIE_NAME] || '';
      if (!token) {
        ws.close(4001, 'Unauthorized');
        return;
      }
      let sess = activeSessions.get(token);
      if (!sess) {
        const rows = await supabaseSelect<any>(
          'auth_sessions',
          `?token=eq.${encodeURIComponent(token)}&limit=1`
        );
        if (rows[0]) {
          sess = {
            userId: String(rows[0].user_id),
            role: String(rows[0].role || 'USER'),
            expiresAt: Number(rows[0].expires_at || 0),
          };
          activeSessions.set(token, sess);
        }
      }
      if (!sess || Date.now() > sess.expiresAt) {
        ws.close(4001, 'Unauthorized');
        return;
      }
      let user = Array.from(authUsers.values()).find((u) => u.id === sess!.userId);
      if (!user) {
        const uRows = await supabaseSelect<any>(
          'auth_users',
          `?id=eq.${encodeURIComponent(sess.userId)}&limit=1`
        );
        if (uRows[0]?.email) {
          user = await syncAuthUserFromSupabase(String(uRows[0].email));
        }
      }
      if (!user) {
        ws.close(4001, 'Unauthorized');
        return;
      }
      supportWsClients.set(ws, { userId: user.id, role: user.role });
      try {
        ws.send(JSON.stringify({ type: 'ws:ready', userId: user.id, role: user.role, ts: Date.now() }));
      } catch {
        // Ignore send errors on closing socket
      }
      ws.on('message', (rawData) => {
        try {
          const parsed = JSON.parse(String(rawData || '{}'));
          if (parsed?.type === 'ping') {
            ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
          }
        } catch {
          // Ignore malformed client frames
        }
      });
      ws.on('close', () => {
        supportWsClients.delete(ws);
      });
    } catch {
      ws.close(4000, 'Bad Request');
    }
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`AliSMS Server + Live Support WS running on http://0.0.0.0:${PORT}`);
    // Initialize live external services on boot (non-blocking)
    checkSupabaseHealth().catch(() => {});
    fetchSyriaTodayLiveRates().catch(() => {});
    syncProviderBalance().catch(() => {});
    ensureVapidKeys().catch(() => {});
    startBackgroundOtpWatcher();
    startBackgroundEsimWatcher();
    startBackgroundDigitalWatcher();
    startBackgroundDigitalCatalogPrewarmer();
  });
}

startServer();
