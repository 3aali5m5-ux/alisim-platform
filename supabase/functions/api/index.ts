import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import * as webpushModule from "npm:web-push@3.6.7";
const webpush: any = (webpushModule as any).default || webpushModule;

const MAX_SESSION_TTL_SEC = 400 * 24 * 60 * 60; // 400 days browser cap
const SESSION_COOKIE_NAME = "alisim_session";

function buildCorsHeaders(req?: Request): Record<string, string> {
  const origin = req?.headers.get("origin")?.trim();
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-webhook-secret, x-requested-with, x-region",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, PUT, DELETE, OPTIONS",
  };
  if (
    origin &&
    (origin.startsWith("https://") ||
      origin.startsWith("http://localhost") ||
      origin.startsWith("http://127.0.0.1"))
  ) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Credentials"] = "true";
    headers["Vary"] = "Origin";
  }
  return headers;
}

function parseCookiesEdge(cookieHeader: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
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

function buildSessionSetCookie(token: string): string {
  const exp = new Date(Date.now() + MAX_SESSION_TTL_SEC * 1000).toUTCString();
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${MAX_SESSION_TTL_SEC}; Expires=${exp}; HttpOnly; SameSite=None; Secure; Partitioned`;
}

function buildSessionClearCookie(): string {
  return `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=None; Secure; Partitioned`;
}

const OWNER_ADMIN_EMAIL = "3lishops@gmail.com";

const DEFAULT_ALLOWED_EMAIL_DOMAINS = [
  "gmail.com",
  "googlemail.com",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "yahoo.com",
  "proton.me",
  "protonmail.com",
];

interface LiveGrizzlyCountryItem {
  id: string;
  nameAr: string;
  nameEn: string;
  nameTr: string;
  iso2: string;
  dialCode: string;
  iconUrl?: string;
  region: "arab" | "europe" | "asia" | "americas";
}

interface LiveGrizzlyServiceMeta {
  code: string;
  grizzlyInternalId?: number;
  nameAr: string;
  nameEn: string;
  nameTr: string;
  iconUrl?: string;
  category: "social" | "messaging" | "finance" | "shopping" | "tech" | "other";
  rank: number;
}

interface GrizzlyCountryDeliveryEntry {
  countryDelivery: number | null;
  tiers: { providerId: string; priceUsd: number; quantity: number; delivery: number | null }[];
  bestDelivery: number | null;
}

let cachedDynamicCountries: { timestamp: number; list: LiveGrizzlyCountryItem[] } | null = null;
let cachedDynamicServices: { timestamp: number; map: Map<string, LiveGrizzlyServiceMeta> } | null = null;
let cachedProviderBalance: { timestamp: number; value: { isLive: boolean; balanceRub: number | null; error?: string } } | null = null;
let cachedGatewayMeta: { timestamp: number; data: Record<string, any> } | null = null;
let cachedBrandLogo: { timestamp: number; logo: string } | null = null;
let cachedActiveActivations: { timestamp: number; list: any[] } | null = null;
const recentEdgeOtpPushKeys = new Map<string, number>();
const cachedPricesV3ByCountry = new Map<
  string,
  { timestamp: number; data: Record<string, { cost: number; count: number; rawTiers?: { providerId: string; count: number; priceRub: number }[] }> }
>();
const cachedGrizzlyDeliveryByServiceId = new Map<
  number,
  { timestamp: number; byCountry: Map<string, GrizzlyCountryDeliveryEntry> }
>();

function runInEdgeBackground(promise: Promise<unknown>): void {
  try {
    const rt = (globalThis as any).EdgeRuntime;
    if (rt && typeof rt.waitUntil === "function") {
      rt.waitUntil(promise.catch(() => {}));
      return;
    }
  } catch {}
  promise.catch(() => {});
}

async function computeInternalWatcherToken(secret: string): Promise<string> {
  if (!secret) return "";
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("alisim-sms-otp-watcher-v1"));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function parseGrizzlyDeliveryNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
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
        headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
        signal: AbortSignal.timeout(4500),
      }
    );
    if (resp.ok) {
      const rows = await resp.json();
      if (Array.isArray(rows)) {
        for (const row of rows) {
          const cid = String(row?.country_external_id ?? "").trim();
          if (!cid) continue;
          const countryDelivery = parseGrizzlyDeliveryNumber(row?.delivery);
          const rawPrices = Array.isArray(row?.prices) ? row.prices : [];
          const tiers: GrizzlyCountryDeliveryEntry["tiers"] = [];
          let bestDelivery: number | null = countryDelivery;
          for (const p of rawPrices) {
            const d = parseGrizzlyDeliveryNumber(p?.delivery);
            const priceUsd = Number(p?.value);
            const quantity = Number(p?.quantity || 0);
            const providerId = String(p?.providerId ?? "").trim();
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
    String(providerId || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  );
  // 1. Exact provider ID overlap + closest price match
  for (const t of entry.tiers) {
    if (t.delivery === null) continue;
    const tProvs = t.providerId.split(",").map((s) => s.trim()).filter(Boolean);
    const sharesProvider = tProvs.some((id) => provSet.has(id));
    if (sharesProvider && Math.abs(t.priceUsd - baseCostUsd) <= 0.02) {
      return t.delivery;
    }
  }
  // 2. Exact base USD price match from GrizzlySMS tiers
  for (const t of entry.tiers) {
    if (t.delivery === null) continue;
    if (Math.abs(t.priceUsd - baseCostUsd) <= 0.006) {
      return t.delivery;
    }
  }
  // 3. Fallback to any provider ID match
  for (const t of entry.tiers) {
    if (t.delivery === null) continue;
    const tProvs = t.providerId.split(",").map((s) => s.trim()).filter(Boolean);
    if (tProvs.some((id) => provSet.has(id))) {
      return t.delivery;
    }
  }
  return entry.countryDelivery;
}

function fastAssetHash(val: string): string {
  let h = 2166136261;
  const sample = `${val.length}|${val.slice(0, 96)}|${val.slice(-48)}`;
  for (let i = 0; i < sample.length; i += 1) {
    h ^= sample.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function isSelfProxyAssetUrl(urlStr: string, marker: "/gateway-asset/" | "/brand-icon.png"): boolean {
  const s = urlStr.trim();
  return s.includes(marker);
}

async function fetchLiveCountriesFromGrizzly(): Promise<LiveGrizzlyCountryItem[]> {
  const list: LiveGrizzlyCountryItem[] = [];
  const seenIds = new Set<string>();
  const handlerCountriesMap = new Map<string, any>();

  const [webRes, handlerRaw] = await Promise.all([
    fetch(
      "https://grizzlysms.com/api/country?per-page=500&fields=external_id,name,phone_code,popular,sort,sort_list,status,slug,icon_id,name_intl",
      { signal: AbortSignal.timeout(4500) }
    ).catch(() => null),
    Deno.env.get("GRIZZLY_API_KEY")?.trim()
      ? callGrizzlyApi({ action: "getCountries" }).catch(() => "")
      : Promise.resolve(""),
  ]);

  if (handlerRaw && (handlerRaw.trim().startsWith("{") || handlerRaw.trim().startsWith("["))) {
    try {
      const parsed = JSON.parse(handlerRaw);
      const entries = Array.isArray(parsed)
        ? parsed.map((item: any) => [String(item?.id ?? ""), item])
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
            const extId = c.external_id !== null && c.external_id !== undefined ? String(c.external_id).trim() : "";
            if (!extId) return false;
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
            return String(a.name || "").localeCompare(String(b.name || ""));
          });

        for (const c of active) {
          const id = String(c.external_id).trim();
          if (!id || seenIds.has(id)) continue;
          seenIds.add(id);
          const nameEn = String(c.name_intl?.en || c.name || `Country #${id}`).trim();
          const nameAr = String(c.name_intl?.ar || nameEn).trim();
          const nameTr = String(c.name_intl?.tr || nameEn).trim();
          const dial = c.phone_code ? `+${String(c.phone_code).replace(/^\+/, "")}` : "";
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
            region: "europe",
          });
        }
      }
    } catch {}
  }

  if (handlerCountriesMap.size > 0) {
    for (const [id, v] of handlerCountriesMap.entries()) {
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);
      const eng = String(v?.eng || v?.name || v?.title || `Country #${id}`).trim();
      const dial = v?.phone_code ? `+${String(v?.phone_code).replace(/^\+/, "")}` : "";
      list.push({
        id,
        nameAr: eng,
        nameEn: eng,
        nameTr: eng,
        iso2: String(v?.iso || v?.iso2 || id).toLowerCase(),
        dialCode: dial,
        region: "europe",
      });
    }
  }

  if (list.length > 0) {
    cachedDynamicCountries = { timestamp: Date.now(), list };
  }
  return list;
}

async function fetchDynamicCountries(supabase?: any): Promise<LiveGrizzlyCountryItem[]> {
  if (
    cachedDynamicCountries &&
    cachedDynamicCountries.list.length > 0 &&
    Date.now() - cachedDynamicCountries.timestamp < 30 * 60_000
  ) {
    return cachedDynamicCountries.list;
  }

  // Fast cold-start fallback: read persisted snapshot from platform_kv_store (<40ms instead of waiting up to 8s on GrizzlySMS)
  if (supabase) {
    try {
      const snap = await getKvValue<{ updatedAt?: number; list?: LiveGrizzlyCountryItem[] } | null>(
        supabase,
        "cached_countries_list",
        null
      );
      if (snap && Array.isArray(snap.list) && snap.list.length > 10) {
        cachedDynamicCountries = { timestamp: Date.now(), list: snap.list };
        const ageMs = Date.now() - Number(snap.updatedAt || 0);
        if (ageMs > 6 * 60 * 60_000) {
          // Stale-while-revalidate in background without blocking caller
          fetchLiveCountriesFromGrizzly()
            .then((fresh) => {
              if (fresh.length > 10) {
                return setKvValue(supabase, "cached_countries_list", { updatedAt: Date.now(), list: fresh });
              }
            })
            .catch(() => {});
        }
        return snap.list;
      }
    } catch {}
  }

  const live = await fetchLiveCountriesFromGrizzly();
  if (supabase && live.length > 10) {
    setKvValue(supabase, "cached_countries_list", { updatedAt: Date.now(), list: live }).catch(() => {});
  }
  return live;
}

async function fetchLiveServicesFromGrizzly(): Promise<Map<string, LiveGrizzlyServiceMeta>> {
  const map = new Map<string, LiveGrizzlyServiceMeta>();

  const [webRes, handlerRaw] = await Promise.all([
    fetch(
      "https://grizzlysms.com/api/service?per-page=5000&fields=id,external_id,name,icon,category",
      { signal: AbortSignal.timeout(7000) }
    ).catch(() => null),
    Deno.env.get("GRIZZLY_API_KEY")?.trim()
      ? callGrizzlyApi({ action: "getServicesList" }, 5000).catch(() => "")
      : Promise.resolve(""),
  ]);

  if (webRes && webRes.ok) {
    try {
      const rawList = await webRes.json();
      if (Array.isArray(rawList)) {
        rawList.forEach((s: any, idx: number) => {
          const code = String(s?.external_id || "").trim();
          if (!code || map.has(code)) return;
          const grizzlyInternalId = Number(s?.id);
          const name = String(s?.name || code.toUpperCase()).trim();
          const catCode = String(s?.category?.code || "");
          const category: LiveGrizzlyServiceMeta["category"] =
            catCode === "messengers"
              ? "messaging"
              : catCode === "social_media" || catCode === "dating"
              ? "social"
              : catCode === "payment_systems"
              ? "finance"
              : catCode === "marketplaces" || catCode === "shops" || catCode === "food" || catCode === "taxi"
              ? "shopping"
              : catCode === "ecosystems" || catCode === "games"
              ? "tech"
              : "other";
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
    } catch {}
  }

  if (handlerRaw && (handlerRaw.startsWith("{") || handlerRaw.startsWith("["))) {
    try {
      const parsed = JSON.parse(handlerRaw);
      const list = Array.isArray(parsed?.services) ? parsed.services : Array.isArray(parsed) ? parsed : [];
      list.forEach((s: any, idx: number) => {
        const code = String(s?.code || s?.external_id || "").trim();
        if (!code || map.has(code)) return;
        const name = String(s?.name || code.toUpperCase()).trim();
        map.set(code, {
          code,
          nameAr: name,
          nameEn: name,
          nameTr: name,
          category: "other",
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

async function fetchLiveGrizzlyServicesMap(supabase?: any): Promise<Map<string, LiveGrizzlyServiceMeta>> {
  if (
    cachedDynamicServices &&
    cachedDynamicServices.map.size > 0 &&
    Date.now() - cachedDynamicServices.timestamp < 30 * 60_000
  ) {
    return cachedDynamicServices.map;
  }

  if (supabase) {
    try {
      const snap = await getKvValue<{ updatedAt?: number; list?: LiveGrizzlyServiceMeta[] } | null>(
        supabase,
        "cached_services_map",
        null
      );
      if (snap && Array.isArray(snap.list) && snap.list.length > 20) {
        const map = new Map<string, LiveGrizzlyServiceMeta>();
        for (const item of snap.list) {
          if (item?.code) map.set(item.code, item);
        }
        cachedDynamicServices = { timestamp: Date.now(), map };
        const ageMs = Date.now() - Number(snap.updatedAt || 0);
        if (ageMs > 6 * 60 * 60_000) {
          runInEdgeBackground(
            fetchLiveServicesFromGrizzly().then((fresh) => {
              if (fresh.size > 20) {
                return setKvValue(supabase, "cached_services_map", {
                  updatedAt: Date.now(),
                  list: Array.from(fresh.values()),
                });
              }
            })
          );
        }
        return map;
      }
    } catch {}
  }

  const live = await fetchLiveServicesFromGrizzly();
  if (supabase && live.size > 20) {
    runInEdgeBackground(
      setKvValue(supabase, "cached_services_map", {
        updatedAt: Date.now(),
        list: Array.from(live.values()),
      })
    );
  }
  return live;
}

const OFFICIAL_GRIZZLY_GUIDES = [
  {
    id: "guide-sms-activation",
    category: "sms",
    titleAr: "دليل تفعيل الأرقام الافتراضية (SMS OTP)",
    summaryAr: "الخطوات المعتمدة لاستلام كود التفعيل بنجاح وتفادي قيود التطبيقات دون الكشف عن أي منصات وسيطة.",
    stepsAr: [
      "اختر الدولة المناسبة والتطبيق المطلوب بدقة ثم اختر الفئة السعرية المناسبة.",
      "انسخ الرقم المخصص فور ظهوره في نافذة التفعيل وأدخله في التطبيق المستهدف مع رمز الدولة الصحيح.",
      "يصل الكود عادة خلال ثوانٍ، وتبقى نافذة استقبال الرسائل فعّالة لمدة 20 دقيقة.",
      "يتفعّل زر «إلغاء واسترداد» تلقائياً بعد مرور دقيقتين على الأقل من وقت شراء الرقم لضمان استقرار الشبكة، وفي حال الإلغاء قبل وصول أي كود يُعاد كامل المبلغ لمحفظتك فوراً.",
      "يُفضل استخدام شبكة اتصال مطابقة لدولة الرقم المشتَرى عند التسجيل في التطبيقات الحساسة لرفع نسبة وصول الرسالة.",
      "إذا كنت بحاجة لرسالة تحقق ثانية على نفس الرقم خلال نافذة الـ 20 دقيقة، استخدم زر «طلب كود إضافي» وسيتم حفظ جميع الأكواد المستلمة دون حذف الكود السابق.",
    ],
    warningAr:
      "تنبيه هام: الأرقام الافتراضية مخصصة لإنشاء وتفعيل حسابات جديدة فقط. في حال إلغاء الرقم بعد انتهاء مدة الانتظار دون وصول أي كود لا يتم خصم أي مبلغ من رصيدك.",
  },
  {
    id: "guide-esim-setup",
    category: "esim",
    titleAr: "دليل تثبيت وتفعيل شرائح الإنترنت (eSIM)",
    summaryAr: "إرشادات تشغيل باقات البيانات الدولية (Data-Only eSIM) على أجهزة iOS وAndroid.",
    stepsAr: [
      "تأكد قبل الشراء أن هاتفك غير مقفل على شبكة معينة (Unlocked) ويدعم تقنية eSIM عبر طلب الرمز *#06# والتأكد من ظهور معرف EID.",
      "بعد الشراء، امسح رمز الـ QR الظاهر في نافذة التفعيل، أو انسخ عنوان SM-DP+ وكود التفعيل لإدخالهما يدوياً من إعدادات الشبكة الخلوية.",
      "على أجهزة iPhone: الإعدادات ← خلوي (Cellular) ← إضافة eSIM ← استخدام رمز QR أو إدخال التفاصيل يدوياً.",
      "على أجهزة Android: الإعدادات ← الاتصالات ← مدير بطاقة SIM ← إضافة eSIM ← مسح رمز QR.",
      "عند الوصول للوجهة، تأكد من تفعيل خيار «تجوال البيانات (Data Roaming)» لخط الـ eSIM وإعادة تشغيل الهاتف إذا لم يتصل بالإنترنت خلال دقيقتين.",
    ],
    warningAr:
      "شرائح eSIM مخصصة لبيانات الإنترنت فقط (Data-Only 5G/LTE) ولا تدعم المكالمات الصوتية التقليدية أو رسائل SMS الشبكية، ولكن يمكنك استخدام تطبيقات الاتصال عبر الإنترنت بحرية.",
  },
  {
    id: "guide-legal-disclaimer",
    category: "disclaimer",
    titleAr: "سياسة الاستخدام وإخلاء المسؤولية القانونية",
    summaryAr: "سياسة الخدمة المعتمدة في منصة alisim لتفعيل الأرقام وشرائح eSIM.",
    stepsAr: [
      "الأرقام المؤقتة صالحة لفترة التفعيل المحددة (20 دقيقة) ولا يمكن إعادة استئجار نفس الرقم لاحقاً بعد انتهاء الجلسة؛ لذا تجنب ربطها بحسابات بنكية أو أصول مالية حرجة دون تفعيل التحقق بخطوتين عبر بريدك.",
      "منصة alisim منصة رقمية مؤتمتة لتوفير أرقام التحقق وباقات eSIM، وتخلي مسؤوليتها الكاملة عن أي استخدام غير قانوني أو مخالف لشروط التطبيقات.",
      "عند استلام كود الـ SMS بنجاح تُعتبر الخدمة مُنفّذة ومكتملة ولا يمكن استرداد قيمة الرقم بعدها.",
      "في حال عدم استلام أي رسالة خلال صلاحية الرقم أو عند الإلغاء بعد مرور دقيقتين على الأقل، يتم إعادة كامل تكلفة الرقم إلى محفظتك داخل المنصة تلقائياً.",
      "شرائح eSIM لا يمكن استردادها بعد إصدار ملف الـ LPA / QR Code وتفعيله على الجهاز.",
    ],
    warningAr: "باستخدامك للمنصة وشراء أي رقم أو شريحة eSIM فإنك تقرّ بقراءة والموافقة على شروط الاستخدام وإخلاء المسؤولية المذكورة أعلاه.",
  },
];

function randomHex(bytes = 4): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hashPassword(password: string, salt?: string): Promise<{ salt: string; hash: string }> {
  const s = salt || randomHex(16);
  const hash = await sha256Hex(`alisim_v1::${s}::${password}`);
  return { salt: s, hash };
}

function generateTransferMemoTag(seedId: string): string {
  let h = 2166136261;
  for (let i = 0; i < seedId.length; i++) {
    h ^= seedId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `ALI-${(h >>> 0).toString(16).toUpperCase().padStart(5, "0").slice(0, 5)}`;
}

function normalizeCanonicalEmail(rawEmail: string): string {
  const clean = String(rawEmail || "").trim().toLowerCase();
  const atIdx = clean.indexOf("@");
  if (atIdx <= 0) return clean;
  let local = clean.slice(0, atIdx);
  let domain = clean.slice(atIdx + 1);
  if (domain === "googlemail.com") domain = "gmail.com";
  const plusIdx = local.indexOf("+");
  if (plusIdx > 0) local = local.slice(0, plusIdx);
  if (domain === "gmail.com") local = local.replace(/\./g, "");
  return `${local}@${domain}`;
}

function maskKey(k: string | undefined): string {
  return k && k.trim() ? "••••••••••••••••" : "";
}

const MIN_SMS_CANCEL_LOCK_SEC = 120;

function parseGrizzlyTimestampMs(val: unknown, refNowMs: number = Date.now()): number | null {
  if (val === null || val === undefined || val === "") return null;
  if (typeof val === "number" && Number.isFinite(val)) {
    return val > 1e12 ? val : val > 1e9 ? val * 1000 : null;
  }
  const s = String(val).trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return n > 1e12 ? n : n > 1e9 ? n * 1000 : null;
  }
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) {
    const baseIso = s.replace(" ", "T");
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
): { cancelLockSec: number; cancelAvailableAt: number; canBeCancelled: boolean } {
  const nowMs = Date.now();
  const safeCreatedAt = Number.isFinite(createdAtMs) && createdAtMs > 0 ? createdAtMs : nowMs;
  const obj = rawObj && typeof rawObj === "object" ? rawObj : {};
  const parsedActTime = parseGrizzlyTimestampMs(obj.activationTime, safeCreatedAt);
  const activationTimeMs =
    parsedActTime && Math.abs(parsedActTime - safeCreatedAt) <= 10 * 60 * 1000
      ? parsedActTime
      : safeCreatedAt;

  const GRIZZLY_SYNC_BUFFER_MS = 3_000;
  const baseMinAllowedAt = activationTimeMs + MIN_SMS_CANCEL_LOCK_SEC * 1000 + GRIZZLY_SYNC_BUFFER_MS;
  let candidateAt =
    typeof existingCancelAvailableAt === "number" && existingCancelAvailableAt > 0
      ? Math.max(existingCancelAvailableAt, baseMinAllowedAt)
      : baseMinAllowedAt;

  const explicitCancelAt = parseGrizzlyTimestampMs(obj.cancelTime ?? obj.canCancelAt, activationTimeMs + 120_000);
  if (explicitCancelAt && Math.abs(explicitCancelAt - activationTimeMs) <= 20 * 60 * 1000) {
    candidateAt = Math.max(candidateAt, explicitCancelAt + 2_000);
  }

  const rawSec = Number(obj.cancelAfter ?? obj.minCancelSec ?? obj.cancelTimeout ?? 0);
  if (Number.isFinite(rawSec) && rawSec > 0) {
    const secClamped = Math.max(30, Math.min(900, Math.round(rawSec)));
    candidateAt = Math.max(candidateAt, activationTimeMs + secClamped * 1000 + 2_000);
  }

  const deniedFloor = typeof upstreamDeniedUntil === "number" && upstreamDeniedUntil > 0 ? upstreamDeniedUntil : 0;
  if (deniedFloor > candidateAt) {
    candidateAt = deniedFloor;
  }

  const hasFlag = obj.canBeCancelled !== undefined || obj.canCancel !== undefined;
  const rawFlag = obj.canBeCancelled ?? obj.canCancel;
  const upstreamSaysBlocked =
    hasFlag &&
    (rawFlag === false ||
      rawFlag === 0 ||
      String(rawFlag).toLowerCase() === "false" ||
      String(rawFlag) === "0");
  const upstreamSaysAllowed =
    hasFlag &&
    (rawFlag === true ||
      rawFlag === 1 ||
      String(rawFlag).toLowerCase() === "true" ||
      String(rawFlag) === "1");

  if (upstreamSaysBlocked) {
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

  if (actItem) {
    const win = resolveGrizzlyCancelWindow(actItem, activationTimeMs);
    if (win.cancelAvailableAt > nowMs + 2_000) {
      return {
        lockedUntil: win.cancelAvailableAt,
        remainingSec: Math.max(1, Math.ceil((win.cancelAvailableAt - nowMs) / 1000)),
      };
    }
  }

  const colonIdx = cancelResp.indexOf(":");
  const suffix = colonIdx >= 0 ? cancelResp.slice(colonIdx + 1).trim() : "";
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

type EdgeSmsHistoryItem = { code: string; text: string; receivedAt: number };

function appendUniqueSmsHistoryEdge(
  existing: EdgeSmsHistoryItem[] | undefined,
  code: string,
  text: string,
  receivedAt = Date.now()
): { history: EdgeSmsHistoryItem[]; addedNewCode: boolean } {
  const cleanCode = String(code || "").trim();
  const cleanText = String(text || "").trim();
  const list: EdgeSmsHistoryItem[] = Array.isArray(existing)
    ? existing
        .filter((x) => x && String(x.code || "").trim())
        .map((x) => ({
          code: String(x.code).trim(),
          text: String(x.text || `كود التفعيل: ${x.code}`),
          receivedAt: Number(x.receivedAt || receivedAt),
        }))
    : [];
  if (!cleanCode) return { history: list, addedNewCode: false };
  const idx = list.findIndex((x) => x.code === cleanCode);
  if (idx >= 0) {
    if (cleanText && cleanText.length > list[idx].text.length) {
      list[idx] = { ...list[idx], text: cleanText };
    }
    return { history: list, addedNewCode: false };
  }
  list.push({
    code: cleanCode,
    text: cleanText || `كود التفعيل الخاص بك هو: ${cleanCode}`,
    receivedAt,
  });
  return { history: list, addedNewCode: true };
}

async function fetchGrizzlyActiveActivations(forceFresh = false): Promise<any[]> {
  if (!(Deno.env.get("GRIZZLY_API_KEY") || "").trim()) return [];
  if (!forceFresh && cachedActiveActivations && Date.now() - cachedActiveActivations.timestamp < 12_000) {
    return cachedActiveActivations.list;
  }
  try {
    const raw = await callGrizzlyApi({ action: "getActiveActivations" }, 4500);
    if (raw.startsWith("{") || raw.startsWith("[")) {
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.activeActivations)
        ? parsed.activeActivations
        : Array.isArray(parsed.data)
        ? parsed.data
        : [];
      cachedActiveActivations = { timestamp: Date.now(), list };
      return list;
    }
  } catch {}
  return cachedActiveActivations?.list || [];
}

async function callGrizzlyApi(params: Record<string, string>, timeoutMs = 8000): Promise<string> {
  const apiKey = (Deno.env.get("GRIZZLY_API_KEY") || "").trim();
  if (!apiKey) throw new Error("NO_API_KEY");
  const url = new URL("https://api.grizzlysms.com/stubs/handler_api.php");
  url.searchParams.set("api_key", apiKey);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") url.searchParams.set(k, v);
  }
  const resp = await fetch(url.toString(), { signal: AbortSignal.timeout(timeoutMs) });
  return (await resp.text()).trim();
}

function isRowWaitingForOtpEdge(r: any, savedMeta: any, nowMs: number): boolean {
  const expMs = r?.expires_at ? new Date(r.expires_at).getTime() : 0;
  if (expMs <= nowMs) return false;
  const st = String(r?.status || "");
  return (
    ["WAITING_SMS", "READY_SENT", "WAIT_RETRY", "WAIT_RESEND"].includes(st) ||
    (st === "SMS_RECEIVED" && savedMeta?.canGetAnotherSms === true)
  );
}

async function pollWaitingSmsRowsInParallel(
  supabase: any,
  rows: any[],
  smsOwners: Record<string, string>,
  smsMetaMap: Record<string, any>,
  options: { awaitNotificationDispatch?: boolean } = {}
): Promise<{ smsMetaDirty: boolean; waitingRemainingCount: number; receivedNewCount: number }> {
  const nowMs = Date.now();
  const eligible = rows.filter((r) => isRowWaitingForOtpEdge(r, smsMetaMap[String(r.id)] || {}, nowMs));
  if (eligible.length === 0) {
    return { smsMetaDirty: false, waitingRemainingCount: 0, receivedNewCount: 0 };
  }

  let smsMetaDirty = false;
  let receivedNewCount = 0;
  const pushTasks: Promise<unknown>[] = [];

  await Promise.allSettled(
    eligible.map(async (r) => {
      const sid = String(r.id);
      const savedMeta = smsMetaMap[sid] || {};
      try {
        const statusText = await callGrizzlyApi({ action: "getStatus", id: String(r.activation_id) }, 3500);
        if (statusText.startsWith("STATUS_OK:")) {
          let code = statusText.replace("STATUS_OK:", "").trim();
          let fullText = `كود التفعيل الخاص بك لخدمة ${r.service_name_ar} هو: ${code}`;
          try {
            const v2Raw = await callGrizzlyApi({ action: "getStatusV2", id: String(r.activation_id) }, 1500);
            if (v2Raw.startsWith("{")) {
              const v2Json = JSON.parse(v2Raw);
              if (v2Json.sms) {
                code = v2Json.sms.code || code;
                fullText = v2Json.sms.text || fullText;
              }
            }
          } catch {}

          const seeded = appendUniqueSmsHistoryEdge(
            savedMeta.smsHistory,
            String(r.sms_code || ""),
            String(r.full_sms_text || ""),
            r.created_at ? new Date(r.created_at).getTime() : nowMs
          );
          const merged = appendUniqueSmsHistoryEdge(seeded.history, code, fullText, Date.now());
          const cleanSafeCode = code.replace(/[^A-Za-z0-9_-]/g, "");

          r.status = "SMS_RECEIVED";
          r.sms_code = code;
          r.full_sms_text = fullText;
          smsMetaMap[sid] = {
            ...savedMeta,
            smsHistory: merged.history,
          };
          smsMetaDirty = true;

          // Atomic conditional update so concurrent pollers/watchers never fire duplicate notifications
          const { data: claimedRows } = await supabase
            .from("sms_activations_history")
            .update({ status: "SMS_RECEIVED", sms_code: code, full_sms_text: fullText })
            .eq("id", r.id)
            .or(cleanSafeCode ? `sms_code.is.null,sms_code.neq.${cleanSafeCode}` : "sms_code.is.null")
            .select("id");

          const pushDedupeKey = `${sid}:${code}`;
          const alreadyMemPushed = recentEdgeOtpPushKeys.has(pushDedupeKey);
          const claimedInDb = Array.isArray(claimedRows) && claimedRows.length > 0;
          if ((claimedInDb || merged.addedNewCode) && !alreadyMemPushed) {
            recentEdgeOtpPushKeys.set(pushDedupeKey, Date.now());
            for (const [k, ts] of recentEdgeOtpPushKeys.entries()) {
              if (Date.now() - ts > 180_000) recentEdgeOtpPushKeys.delete(k);
            }
            receivedNewCount += 1;
            const ownerId = smsOwners[sid] || String(r.user_id || "");
            if (ownerId) {
              const title = `وصل كود التفعيل (${code}) لخدمة ${r.service_name_ar}`;
              const bodyText = `الرقم ${r.phone_number} — ${fullText || "جاهز للنسخ الفوري"}`;
              const dispatchPromise = Promise.allSettled([
                sendEdgeWebPushToUser(supabase, ownerId, {
                  title,
                  body: bodyText,
                  tag: `alisim-otp-${r.id}-${code}`,
                  otpCode: code,
                  url: "./?open_otp=1",
                }),
                pushAccountNotificationToDb(supabase, ownerId, "otp", title, bodyText, {
                  skipWebPush: true,
                  tag: `alisim-otp-${r.id}-${code}`,
                  otpCode: code,
                  url: "./?open_otp=1",
                }),
              ]);
              pushTasks.push(dispatchPromise);
            }
          }
        } else if (statusText.startsWith("STATUS_WAIT_RETRY:")) {
          const prevCode = statusText.replace("STATUS_WAIT_RETRY:", "").trim();
          if (prevCode) {
            const merged = appendUniqueSmsHistoryEdge(
              savedMeta.smsHistory,
              prevCode,
              `كود التفعيل المستلم: ${prevCode}`,
              Date.now()
            );
            smsMetaMap[sid] = {
              ...savedMeta,
              smsHistory: merged.history,
            };
            smsMetaDirty = true;
          }
          if (r.status !== "WAIT_RETRY") {
            r.status = "WAIT_RETRY";
            await supabase.from("sms_activations_history").update({ status: "WAIT_RETRY" }).eq("id", r.id);
          }
        } else if (statusText === "STATUS_WAIT_RESEND") {
          if (r.status !== "WAIT_RESEND") {
            r.status = "WAIT_RESEND";
            await supabase.from("sms_activations_history").update({ status: "WAIT_RESEND" }).eq("id", r.id);
          }
        } else if (statusText === "STATUS_CANCEL") {
          r.status = "CANCELLED";
          await supabase.from("sms_activations_history").update({ status: "CANCELLED" }).eq("id", r.id);
        }
      } catch {}
    })
  );

  if (pushTasks.length > 0) {
    if (options.awaitNotificationDispatch) {
      await Promise.allSettled(pushTasks);
    } else {
      runInEdgeBackground(Promise.allSettled(pushTasks));
    }
  }

  const waitingRemainingCount = rows.filter((r) =>
    isRowWaitingForOtpEdge(r, smsMetaMap[String(r.id)] || {}, Date.now())
  ).length;

  return { smsMetaDirty, waitingRemainingCount, receivedNewCount };
}

let activeIsolateOtpWatchRunning = false;

async function runEdgeBackgroundOtpWatchLoop(
  supabase: any,
  supabaseUrl: string,
  serviceRoleKey: string
): Promise<void> {
  if (activeIsolateOtpWatchRunning || !(Deno.env.get("GRIZZLY_API_KEY") || "").trim()) return;
  activeIsolateOtpWatchRunning = true;
  const holderId = `w-${Date.now()}-${randomHex(3)}`;
  const maxDurationMs = 95_000;
  const startMs = Date.now();
  let lastLeaseRenewMs = 0;

  try {
    const existingLease = await getKvValue<{ holderId?: string; expiresAt?: number } | null>(
      supabase,
      "otp_watcher_lease",
      null
    );
    if (
      existingLease &&
      existingLease.holderId !== holderId &&
      Number(existingLease.expiresAt || 0) > Date.now()
    ) {
      return;
    }

    await setKvValue(supabase, "otp_watcher_lease", {
      holderId,
      expiresAt: Date.now() + 25_000,
    });
    lastLeaseRenewMs = Date.now();

    while (Date.now() - startMs < maxDurationMs) {
      if (Date.now() - lastLeaseRenewMs >= 10_000) {
        await setKvValue(supabase, "otp_watcher_lease", {
          holderId,
          expiresAt: Date.now() + 25_000,
        });
        lastLeaseRenewMs = Date.now();
      }

      const [smsOwners, smsMetaMapRaw, rowsRes] = await Promise.all([
        getKvValue<Record<string, string>>(supabase, "sms_order_owners", {}),
        getKvValue<Record<string, any>>(supabase, "sms_order_meta", {}),
        supabase
          .from("sms_activations_history")
          .select("*")
          .in("status", ["WAITING_SMS", "READY_SENT", "WAIT_RETRY", "WAIT_RESEND", "SMS_RECEIVED"])
          .gt("expires_at", new Date().toISOString())
          .order("created_at", { ascending: false })
          .limit(30),
      ]);

      const rows = rowsRes.data || [];
      const smsMetaMap = smsMetaMapRaw && typeof smsMetaMapRaw === "object" ? { ...smsMetaMapRaw } : {};
      const res = await pollWaitingSmsRowsInParallel(supabase, rows, smsOwners, smsMetaMap, {
        awaitNotificationDispatch: true,
      });

      if (res.smsMetaDirty) {
        await setKvValue(supabase, "sms_order_meta", smsMetaMap);
      }

      if (res.waitingRemainingCount === 0) {
        await setKvValue(supabase, "otp_watcher_lease", { holderId: "", expiresAt: 0 });
        return;
      }

      await new Promise((resolve) => setTimeout(resolve, 1500));
    }

    // Handoff to a fresh Edge isolate if waiting SMS activations still exist
    await setKvValue(supabase, "otp_watcher_lease", { holderId: "", expiresAt: 0 });
    const watcherToken = await computeInternalWatcherToken(serviceRoleKey);
    if (supabaseUrl && watcherToken) {
      try {
        await fetch(`${supabaseUrl}/functions/v1/api/internal/sms-otp-watcher`, {
          method: "POST",
          headers: { "x-internal-watcher": watcherToken },
          signal: AbortSignal.timeout(4000),
        });
      } catch {}
    }
  } catch {
    try {
      await setKvValue(supabase, "otp_watcher_lease", { holderId: "", expiresAt: 0 });
    } catch {}
  } finally {
    activeIsolateOtpWatchRunning = false;
  }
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

interface EdgeEsimOrderMeta {
  upstreamOrderId?: string;
  rawPlanId?: number;
  iso2?: string;
  dataLabelAr?: string;
  provisioningSource?: "LPA_INVENTORY" | "GRIZZLY_AUTO";
  createdAt?: number;
  lastCheckedAt?: number;
  lastStep?: string;
}

function parseJwtExpEdge(token: string): number | null {
  try {
    const parts = String(token || "").split(".");
    if (parts.length < 2) return null;
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const pad = b64.padEnd(4 * Math.ceil(b64.length / 4), "=");
    const jsonStr = atob(pad);
    const parsed = JSON.parse(jsonStr);
    const exp = Number(parsed?.exp);
    return Number.isFinite(exp) && exp > 0 ? exp : null;
  } catch {
    return null;
  }
}

function parseGrizzlySessionInput(
  rawSessionText?: string,
  explicitAccessToken?: string,
  explicitRefreshToken?: string
): { accessToken: string; refreshToken: string; sessionToken?: string } {
  let accessToken = String(explicitAccessToken || "").trim().replace(/^Bearer\s+/i, "");
  let refreshToken = String(explicitRefreshToken || "").trim();
  let sessionToken = "";

  const raw = String(rawSessionText || "").trim();
  if (raw) {
    if (raw.startsWith("{")) {
      try {
        const obj = JSON.parse(raw);
        if (!accessToken) {
          accessToken = String(
            obj?.accessToken || obj?.access_token || obj?.authToken || obj?.token || ""
          )
            .trim()
            .replace(/^Bearer\s+/i, "");
        }
        if (!refreshToken) {
          refreshToken = String(obj?.refreshToken || obj?.refresh_token || "").trim();
        }
        if (!sessionToken && obj?.sessionToken) {
          sessionToken = String(obj.sessionToken).trim();
        }
        if (obj?.cookie && (!accessToken || !refreshToken)) {
          const parsedCookie = parseCookiesEdge(String(obj.cookie));
          if (!accessToken && parsedCookie.authToken) accessToken = parsedCookie.authToken.trim();
          if (!refreshToken && parsedCookie.refreshToken) refreshToken = parsedCookie.refreshToken.trim();
          if (!sessionToken && parsedCookie.sessionToken) sessionToken = parsedCookie.sessionToken.trim();
        }
      } catch {}
    } else if (raw.includes("=") && (raw.includes("authToken") || raw.includes("refreshToken") || raw.includes(";"))) {
      const parsedCookie = parseCookiesEdge(raw);
      if (!accessToken && parsedCookie.authToken) accessToken = parsedCookie.authToken.trim();
      if (!refreshToken && parsedCookie.refreshToken) refreshToken = parsedCookie.refreshToken.trim();
      if (!sessionToken && parsedCookie.sessionToken) sessionToken = parsedCookie.sessionToken.trim();
    } else if (!accessToken) {
      accessToken = raw.replace(/^Bearer\s+/i, "").trim();
    }
  }

  return { accessToken, refreshToken, sessionToken };
}

async function loadGrizzlyEsimSession(supabase: any): Promise<GrizzlyEsimSessionRecord | null> {
  const stored = await getKvValue<GrizzlyEsimSessionRecord | null>(supabase, "grizzly_esim_session", null);
  const envAccess = (Deno.env.get("GRIZZLY_ESIM_ACCESS_TOKEN") || "").trim();
  const envRefresh = (Deno.env.get("GRIZZLY_ESIM_REFRESH_TOKEN") || "").trim();

  if (stored && (stored.accessToken || stored.refreshToken)) {
    return {
      accessToken: String(stored.accessToken || envAccess || "").trim(),
      refreshToken: String(stored.refreshToken || envRefresh || "").trim(),
      sessionToken: stored.sessionToken ? String(stored.sessionToken).trim() : undefined,
      accessExpiresAt:
        Number(stored.accessExpiresAt || 0) ||
        parseJwtExpEdge(String(stored.accessToken || envAccess || "")),
      accountLabel: stored.accountLabel || null,
      balanceUsd: typeof stored.balanceUsd === "number" ? stored.balanceUsd : null,
      lastSyncAt: typeof stored.lastSyncAt === "number" ? stored.lastSyncAt : null,
      lastError: stored.lastError || null,
      updatedAt: stored.updatedAt || Date.now(),
    };
  }
  if (envAccess || envRefresh) {
    return {
      accessToken: envAccess,
      refreshToken: envRefresh,
      accessExpiresAt: parseJwtExpEdge(envAccess),
      updatedAt: Date.now(),
    };
  }
  return null;
}

async function refreshGrizzlyEsimSession(
  supabase: any,
  session: GrizzlyEsimSessionRecord
): Promise<{ ok: boolean; session: GrizzlyEsimSessionRecord; error?: string }> {
  const nowSec = Math.floor(Date.now() / 1000);
  try {
    const canRefresh = Boolean(session.refreshToken);
    const canMigrate = !canRefresh && Boolean(session.accessToken);
    if (!canRefresh && !canMigrate) {
      return { ok: false, session, error: "MISSING_REFRESH_OR_ACCESS_TOKEN" };
    }

    const endpoint = canRefresh
      ? "https://grizzlysms.com/api/auth/refresh"
      : "https://grizzlysms.com/api/auth/migrate";
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent": "Mozilla/5.0",
    };
    if (canMigrate) {
      headers.Authorization = `Bearer ${session.accessToken}`;
    }
    const resp = await fetch(endpoint, {
      method: "POST",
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
      await setKvValue(supabase, "grizzly_esim_session", nextSession);
      return { ok: false, session: nextSession, error: msg };
    }

    const nextAccess = String(data?.access_token || data?.token || "").trim();
    const nextRefresh = String(data?.refresh_token || session.refreshToken || "").trim();
    if (!nextAccess) {
      return { ok: false, session, error: "INCOMPLETE_REFRESH_RESPONSE" };
    }
    const expSec =
      Number(data?.access_token_expires_at) ||
      (data?.expires_in ? nowSec + Number(data.expires_in) : null) ||
      parseJwtExpEdge(nextAccess) ||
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
    await setKvValue(supabase, "grizzly_esim_session", updatedSession);
    return { ok: true, session: updatedSession };
  } catch (e: any) {
    return { ok: false, session, error: e?.message || "NETWORK_ERROR" };
  }
}

async function grizzlyWebRequest(
  supabase: any,
  apiPath: string,
  init: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number } = {}
): Promise<{ ok: boolean; status: number; data: any; session: GrizzlyEsimSessionRecord | null; error?: string }> {
  let session = await loadGrizzlyEsimSession(supabase);
  if (!session || (!session.accessToken && !session.refreshToken)) {
    return { ok: false, status: 401, data: null, session: null, error: "NO_GRIZZLY_ESIM_SESSION" };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expiresSoon = Boolean(session.accessExpiresAt && session.accessExpiresAt - 60 <= nowSec);
  if ((!session.accessToken || expiresSoon) && session.refreshToken) {
    const refreshed = await refreshGrizzlyEsimSession(supabase, session);
    session = refreshed.session;
  }

  const runOnce = async (tok: string) => {
    const reqHeaders: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": "Mozilla/5.0",
      Authorization: `Bearer ${tok}`,
      ...(init.headers || {}),
    };
    if (init.body && !reqHeaders["Content-Type"]) {
      reqHeaders["Content-Type"] = "application/json";
    }
    const resp = await fetch(`https://grizzlysms.com/api${apiPath}`, {
      method: init.method || "GET",
      headers: reqHeaders,
      body: init.body,
      signal: AbortSignal.timeout(init.timeoutMs || 10000),
    });
    const data = await resp.json().catch(() => ({}));
    return { resp, data };
  };

  let res = await runOnce(session.accessToken);
  if (res.resp.status === 401 && (session.refreshToken || session.accessToken)) {
    const refreshed = await refreshGrizzlyEsimSession(supabase, session);
    if (refreshed.ok && refreshed.session.accessToken) {
      session = refreshed.session;
      res = await runOnce(session.accessToken);
    }
  }

  if (res.resp.status === 401 || res.resp.status === 403) {
    const errMsg = String(res.data?.message || res.data?.error || `HTTP_${res.resp.status}`);
    await setKvValue(supabase, "grizzly_esim_session", {
      ...session,
      lastError: `SESSION_EXPIRED: ${errMsg}`,
      updatedAt: Date.now(),
    });
    return { ok: false, status: res.resp.status, data: res.data, session, error: errMsg };
  }

  return { ok: res.resp.ok, status: res.resp.status, data: res.data, session };
}

function normalizeGrizzlyInstallation(inst: any, fallbackIccid?: string) {
  let lpaString = String(inst?.lpa_code || inst?.lpa || inst?.lpaString || "").trim();
  let smdpAddress = String(inst?.smdp_address || inst?.smdp || inst?.smdpAddress || "").trim();
  let activationCode = String(inst?.activation_code || inst?.code || inst?.activationCode || "").trim();
  if (lpaString && lpaString.toUpperCase().startsWith("LPA:") && (!smdpAddress || !activationCode)) {
    const parts = lpaString.split("$");
    if (!smdpAddress && parts[1]) smdpAddress = parts[1].trim();
    if (!activationCode && parts[2]) activationCode = parts[2].trim();
  }
  if (!lpaString && smdpAddress && activationCode) {
    lpaString = `LPA:1$${smdpAddress}$${activationCode}`;
  }
  const iccid = String(fallbackIccid || inst?.iccid || "").trim() || "VERIFIED-ESIM";
  return { lpaString, smdpAddress, activationCode, iccid };
}

async function resolveFreshGrizzlyPlanVersion(
  rawPlanId: number,
  countryIso?: string
): Promise<{ id: number; version: string; salePriceUsd?: number } | null> {
  const tryFetch = async (countryParam?: string, page = 1) => {
    const u = new URL("https://grizzlysms.com/api/esim/plans");
    u.searchParams.set("page", String(page));
    u.searchParams.set("limit", "100");
    if (countryParam && countryParam !== "GL" && countryParam !== "ALL" && countryParam !== "UN") {
      u.searchParams.set("country", countryParam.toUpperCase());
    }
    const resp = await fetch(u.toString(), {
      headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" },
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

async function deliverGrizzlyEsimRowToDb(
  supabase: any,
  row: any,
  ownerId: string | undefined,
  upstreamOrderId: string,
  instData: { lpaString: string; smdpAddress: string; activationCode: string; iccid: string },
  esimMetaMap: Record<string, EdgeEsimOrderMeta>,
  claimedMap: Record<string, string>,
  awaitNotificationDispatch = false
): Promise<boolean> {
  const cleanId = String(row.id);
  const { data: updatedRows } = await supabase
    .from("esim_orders")
    .update({
      iccid: instData.iccid,
      smdp_address: instData.smdpAddress,
      activation_code: instData.activationCode,
      lpa_string: instData.lpaString,
      status: "READY_TO_INSTALL",
    })
    .eq("id", cleanId)
    .eq("status", "PENDING_PROVISIONING")
    .select("id");

  if (!Array.isArray(updatedRows) || updatedRows.length === 0) {
    return false;
  }

  claimedMap[upstreamOrderId] = cleanId;
  esimMetaMap[cleanId] = {
    ...(esimMetaMap[cleanId] || {}),
    upstreamOrderId,
    provisioningSource: "GRIZZLY_AUTO",
    lastCheckedAt: Date.now(),
    lastStep: "done",
  };

  const countryAr = String(row.country_name_ar || "");
  const dataLabelAr = String(row.data_label_ar || "");
  const notifPromise = Promise.allSettled([
    ownerId
      ? pushAccountNotificationToDb(
          supabase,
          ownerId,
          "order",
          `تم تفعيل شريحة eSIM تلقائياً (${countryAr})!`,
          `باقة ${dataLabelAr} جاهزة الآن — افتح قسم شرائح eSIM لمسح رمز QR أو نسخ بيانات SM-DP+.`,
          { tag: `esim-ready-${cleanId}` }
        )
      : Promise.resolve(),
    supabase.from("activity_logs").insert({
      id: `log-esim-auto-${Date.now()}-${randomHex(2)}`,
      event_type: "ESIM_BUY",
      title_ar: `تسليم تلقائي لـ eSIM من غرزلي (${countryAr})`,
      details_ar: `الطلب ${cleanId} ← Upstream #${upstreamOrderId} · ICCID: ${instData.iccid}`,
      amount_usd: Number(row.price_usd || 0),
      net_profit_usd: Math.max(
        0,
        Number((Number(row.price_usd || 0) - Number(row.base_cost_usd || 0)).toFixed(2))
      ),
    }),
  ]);
  if (awaitNotificationDispatch) {
    await notifPromise;
  } else {
    runInEdgeBackground(notifPromise);
  }
  return true;
}

async function refundFailedUpstreamEsimRow(
  supabase: any,
  row: any,
  ownerId: string | undefined,
  upstreamOrderId: string,
  reasonStep: string,
  awaitNotificationDispatch = false
): Promise<boolean> {
  const cleanId = String(row.id);
  const { data: cancelledRows } = await supabase
    .from("esim_orders")
    .update({ status: "CANCELLED" })
    .eq("id", cleanId)
    .eq("status", "PENDING_PROVISIONING")
    .select("id");

  if (!Array.isArray(cancelledRows) || cancelledRows.length === 0) {
    return false;
  }

  const priceUsd = Number(row.price_usd || 0);
  const countryAr = String(row.country_name_ar || "");
  let refundedUsd = 0;

  if (ownerId && priceUsd > 0) {
    const [{ data: walletRow }, { data: ownerRow }] = await Promise.all([
      supabase.from("user_wallets").select("*").eq("user_id", ownerId).maybeSingle(),
      supabase.from("auth_users").select("id,name_ar,email,role,balance_usd").eq("id", ownerId).maybeSingle(),
    ]);
    const curBal = Number(walletRow?.balance_usd ?? ownerRow?.balance_usd ?? 0);
    const nextBal = Number((curBal + priceUsd).toFixed(2));
    refundedUsd = priceUsd;
    await Promise.all([
      supabase.from("user_wallets").upsert(
        {
          user_id: ownerId,
          user_name_ar: ownerRow?.name_ar || walletRow?.user_name_ar || "عميل المنصة",
          email_or_phone: ownerRow?.email || walletRow?.email_or_phone || ownerId,
          balance_usd: nextBal,
          role: ownerRow?.role || walletRow?.role || "USER",
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" }
      ),
      supabase.from("auth_users").update({ balance_usd: nextBal }).eq("id", ownerId),
    ]);
  }

  const sideTasks = Promise.allSettled([
    ownerId && refundedUsd > 0
      ? pushAccountNotificationToDb(
          supabase,
          ownerId,
          "wallet",
          `تعذر إصدار شريحة eSIM (${countryAr}) وتم استرداد الرصيد`,
          `تم إلغاء الطلب تلقائياً وإعادة مبلغ $${refundedUsd.toFixed(2)} إلى محفظتك فوراً.`,
          { tag: `esim-refund-${cleanId}` }
        )
      : Promise.resolve(),
    supabase.from("activity_logs").insert({
      id: `log-esim-upfail-${Date.now()}-${randomHex(2)}`,
      event_type: "ESIM_CANCEL",
      title_ar: `فشل/استرداد eSIM تلقائياً من غرزلي (${countryAr})`,
      details_ar: `الطلب ${cleanId} · Upstream #${upstreamOrderId} (${reasonStep}) — استرداد $${refundedUsd.toFixed(2)}`,
      amount_usd: refundedUsd,
      net_profit_usd: 0,
    }),
  ]);
  if (awaitNotificationDispatch) {
    await sideTasks;
  } else {
    runInEdgeBackground(sideTasks);
  }
  return true;
}

async function syncPendingEsimOrdersWithGrizzly(
  supabase: any,
  pendingRows: any[],
  esimOwners: Record<string, string>,
  options: { awaitNotificationDispatch?: boolean } = {}
): Promise<{
  fulfilledCount: number;
  refundedCount: number;
  remainingPendingCount: number;
}> {
  if (!pendingRows.length) {
    return { fulfilledCount: 0, refundedCount: 0, remainingPendingCount: 0 };
  }

  const session = await loadGrizzlyEsimSession(supabase);
  if (!session || (!session.accessToken && !session.refreshToken)) {
    return { fulfilledCount: 0, refundedCount: 0, remainingPendingCount: pendingRows.length };
  }

  const [esimMetaMapRaw, claimedMapRaw] = await Promise.all([
    getKvValue<Record<string, EdgeEsimOrderMeta>>(supabase, "esim_order_meta", {}),
    getKvValue<Record<string, string>>(supabase, "esim_claimed_upstream_ids", {}),
  ]);
  const esimMetaMap: Record<string, EdgeEsimOrderMeta> =
    esimMetaMapRaw && typeof esimMetaMapRaw === "object" ? { ...esimMetaMapRaw } : {};
  const claimedMap: Record<string, string> =
    claimedMapRaw && typeof claimedMapRaw === "object" ? { ...claimedMapRaw } : {};

  let metaDirty = false;
  let fulfilledCount = 0;
  let refundedCount = 0;
  let cachedUpstreamList: { orders: any[]; profiles: any[] } | null = null;

  const ensureUpstreamList = async () => {
    if (cachedUpstreamList) return cachedUpstreamList;
    const [ordRes, profRes] = await Promise.all([
      grizzlyWebRequest(supabase, "/esim/orders?limit=60"),
      grizzlyWebRequest(supabase, "/esim/profiles?limit=60"),
    ]);
    const orders = Array.isArray(ordRes.data?.items) ? ordRes.data.items : [];
    const profiles = Array.isArray(profRes.data?.items) ? profRes.data.items : [];
    cachedUpstreamList = { orders, profiles };
    return cachedUpstreamList;
  };

  for (const row of pendingRows) {
    const cleanId = String(row.id);
    const meta = esimMetaMap[cleanId] || {};
    const ownerId = esimOwners[cleanId] || row.user_id || undefined;
    let upstreamId = meta.upstreamOrderId ? String(meta.upstreamOrderId) : "";

    // Smart matching fallback if an order was placed directly in Grizzly without saved upstreamOrderId
    if (!upstreamId) {
      const list = await ensureUpstreamList();
      const rawPlanId =
        Number(meta.rawPlanId || 0) ||
        Number(String(row.plan_id || "").replace(/^grz-esim-/, "")) ||
        0;
      const purchasedMs = row.purchased_at ? new Date(row.purchased_at).getTime() : 0;
      const rowIso2 = String(row.iso2 || "").toUpperCase();
      const rowDays = Number(row.validity_days || 0);

      const matchedUpstream = list.orders.find((uOrd: any) => {
        const uid = String(uOrd?.id || "");
        if (!uid || claimedMap[uid]) return false;
        if (String(uOrd?.status || "") !== "completed" && String(uOrd?.step || "") !== "done") {
          return false;
        }
        const uPlanId = Number(uOrd?.plan_id || uOrd?.plan?.id || 0);
        const rawCreated = uOrd?.created_at;
        let uCreatedMs = Date.now();
        if (typeof rawCreated === "number" || (typeof rawCreated === "string" && /^\d+$/.test(rawCreated.trim()))) {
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
            ""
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

    const ordResp = await grizzlyWebRequest(supabase, `/esim/orders/${encodeURIComponent(upstreamId)}`);
    if (!ordResp.ok && ordResp.status === 401) {
      break; // Session expired/revoked — wait for admin reconnect
    }
    const upstreamOrder = ordResp.data?.order || ordResp.data || null;
    if (!upstreamOrder || typeof upstreamOrder !== "object") continue;

    const uStatus = String(upstreamOrder.status || "").toLowerCase();
    const uStep = String(upstreamOrder.step || "").toLowerCase();
    esimMetaMap[cleanId] = {
      ...(esimMetaMap[cleanId] || {}),
      upstreamOrderId: upstreamId,
      lastCheckedAt: Date.now(),
      lastStep: uStep || uStatus,
    };
    metaDirty = true;

    if (uStatus === "failed" || uStep === "failed" || uStep === "refunded") {
      const refunded = await refundFailedUpstreamEsimRow(
        supabase,
        row,
        ownerId,
        upstreamId,
        uStep || uStatus,
        Boolean(options.awaitNotificationDispatch)
      );
      if (refunded) refundedCount++;
      continue;
    }

    if (uStatus === "completed" || uStep === "done") {
      const instResp = await grizzlyWebRequest(
        supabase,
        `/esim/orders/${encodeURIComponent(upstreamId)}/installation`
      );
      if (!instResp.ok) {
        // Still ESIM_INSTALLATION_PENDING
        continue;
      }
      let resolvedIccid = String(
        upstreamOrder.iccid || upstreamOrder.profile?.iccid || ""
      ).trim();
      if (!resolvedIccid && (upstreamOrder.profile_id || upstreamOrder.profile?.id)) {
        const list = await ensureUpstreamList();
        const prof = list.profiles.find(
          (p: any) => String(p?.id) === String(upstreamOrder.profile_id || upstreamOrder.profile?.id)
        );
        if (prof?.iccid) resolvedIccid = String(prof.iccid).trim();
      }
      const norm = normalizeGrizzlyInstallation(instResp.data, resolvedIccid);
      if (norm.smdpAddress && norm.activationCode && norm.lpaString) {
        const ok = await deliverGrizzlyEsimRowToDb(
          supabase,
          row,
          ownerId,
          upstreamId,
          norm,
          esimMetaMap,
          claimedMap,
          Boolean(options.awaitNotificationDispatch)
        );
        if (ok) {
          fulfilledCount++;
          metaDirty = true;
        }
      }
    }
  }

  if (metaDirty) {
    await Promise.all([
      setKvValue(supabase, "esim_order_meta", esimMetaMap),
      setKvValue(supabase, "esim_claimed_upstream_ids", claimedMap),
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

let activeIsolateEsimWatchRunning = false;

async function runEdgeBackgroundEsimWatchLoop(
  supabase: any,
  supabaseUrl: string,
  serviceRoleKey: string
): Promise<void> {
  if (activeIsolateEsimWatchRunning) return;
  const session = await loadGrizzlyEsimSession(supabase);
  if (!session || (!session.accessToken && !session.refreshToken)) return;

  activeIsolateEsimWatchRunning = true;
  const holderId = `esim-w-${Date.now()}-${randomHex(3)}`;
  const maxDurationMs = 95_000;
  const startMs = Date.now();
  let lastLeaseRenewMs = 0;

  try {
    const existingLease = await getKvValue<{ holderId?: string; expiresAt?: number } | null>(
      supabase,
      "esim_watcher_lease",
      null
    );
    if (
      existingLease &&
      existingLease.holderId !== holderId &&
      Number(existingLease.expiresAt || 0) > Date.now()
    ) {
      return;
    }

    await setKvValue(supabase, "esim_watcher_lease", {
      holderId,
      expiresAt: Date.now() + 25_000,
    });
    lastLeaseRenewMs = Date.now();

    while (Date.now() - startMs < maxDurationMs) {
      if (Date.now() - lastLeaseRenewMs >= 10_000) {
        await setKvValue(supabase, "esim_watcher_lease", {
          holderId,
          expiresAt: Date.now() + 25_000,
        });
        lastLeaseRenewMs = Date.now();
      }

      const [esimOwners, pendingRes] = await Promise.all([
        getKvValue<Record<string, string>>(supabase, "esim_order_owners", {}),
        supabase
          .from("esim_orders")
          .select("*")
          .eq("status", "PENDING_PROVISIONING")
          .order("purchased_at", { ascending: false })
          .limit(30),
      ]);

      const pendingRows = pendingRes.data || [];
      if (pendingRows.length === 0) {
        await setKvValue(supabase, "esim_watcher_lease", { holderId: "", expiresAt: 0 });
        return;
      }

      const syncRes = await syncPendingEsimOrdersWithGrizzly(supabase, pendingRows, esimOwners, {
        awaitNotificationDispatch: true,
      });

      if (syncRes.remainingPendingCount === 0) {
        await setKvValue(supabase, "esim_watcher_lease", { holderId: "", expiresAt: 0 });
        return;
      }

      await new Promise((resolve) => setTimeout(resolve, 3000));
    }

    await setKvValue(supabase, "esim_watcher_lease", { holderId: "", expiresAt: 0 });
    const watcherToken = await computeInternalWatcherToken(serviceRoleKey);
    if (supabaseUrl && watcherToken) {
      try {
        await fetch(`${supabaseUrl}/functions/v1/api/internal/esim-watcher`, {
          method: "POST",
          headers: { "x-internal-watcher": watcherToken },
          signal: AbortSignal.timeout(4000),
        });
      } catch {}
    }
  } catch {
    try {
      await setKvValue(supabase, "esim_watcher_lease", { holderId: "", expiresAt: 0 });
    } catch {}
  } finally {
    activeIsolateEsimWatchRunning = false;
  }
}

async function getProviderBalance(forceFresh = false): Promise<{ isLive: boolean; balanceRub: number | null; error?: string }> {
  const apiKey = (Deno.env.get("GRIZZLY_API_KEY") || "").trim();
  if (!apiKey) return { isLive: false, balanceRub: null };
  if (!forceFresh && cachedProviderBalance && Date.now() - cachedProviderBalance.timestamp < 60_000) {
    return cachedProviderBalance.value;
  }
  try {
    const url = new URL("https://api.grizzlysms.com/stubs/handler_api.php");
    url.searchParams.set("api_key", apiKey);
    url.searchParams.set("action", "getBalance");
    const resp = await fetch(url.toString(), { signal: AbortSignal.timeout(3500) });
    const text = (await resp.text()).trim();
    if (text.startsWith("ACCESS_BALANCE:")) {
      const rub = parseFloat(text.split(":")[1] || "0");
      const val = { isLive: true, balanceRub: Number.isNaN(rub) ? 0 : rub };
      cachedProviderBalance = { timestamp: Date.now(), value: val };
      return val;
    }
    return { isLive: false, balanceRub: null, error: text };
  } catch (e: any) {
    if (cachedProviderBalance) return cachedProviderBalance.value;
    return { isLive: false, balanceRub: null, error: e?.message || "NETWORK_ERROR" };
  }
}

async function getAppSettings(supabase: any) {
  const { data } = await supabase
    .from("app_settings")
    .select("*")
    .eq("id", "global_config")
    .maybeSingle();
  return {
    smsMarkupPercent: Number(data?.sms_markup_percent ?? 25),
    esimMarkupPercent: Number(data?.esim_markup_percent ?? 22),
    usdToSypRate: Number(data?.usd_to_syp_rate ?? 14800),
    usdToTryRate: Number(data?.usd_to_try_rate ?? 35.8),
    usdToUsdtRate: Number(data?.usd_to_usdt_rate ?? 1.0),
    rubToUsdRate: 1,
    syriatelMerchantCode: String(data?.syriatel_merchant_code || ""),
    syriatelMerchantName: String(data?.syriatel_merchant_name || ""),
    shamcashWalletAddress: String(data?.shamcash_wallet_address || ""),
    shamcashAccountHolder: String(data?.shamcash_account_holder || ""),
    cmsConfig: data?.cms_payload && typeof data.cms_payload === "object" ? data.cms_payload : null,
  };
}

async function getKvValue<T>(supabase: any, key: string, fallback: T): Promise<T> {
  const { data } = await supabase
    .from("platform_kv_store")
    .select("value")
    .eq("key", key)
    .maybeSingle();
  if (data && data.value !== undefined && data.value !== null) {
    return data.value as T;
  }
  return fallback;
}

async function setKvValue(supabase: any, key: string, value: unknown) {
  await supabase
    .from("platform_kv_store")
    .upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: "key" });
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
  const k = String(rawKey || "").trim();
  if (!k) return "";
  if (k.length <= 10) return `${k.slice(0, 4)}••••`;
  return `${k.slice(0, 8)}••••••••${k.slice(-4)}`;
}

function normalizeDigitalBaseUrl(rawUrl?: string): string {
  const raw = String(rawUrl || "").trim() || "https://canboso.com";
  try {
    const parsed = new URL(raw.startsWith("http") ? raw : `https://${raw}`);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return "https://canboso.com";
  }
}

const CANONICAL_NOISE_WORDS = new Set([
  "vip",
  "king",
  "queen",
  "sale",
  "hot",
  "new",
  "cdk",
  "nxapi",
  "vibi",
  "vibipro",
  "kvapi",
  "teamsoclo",
  "zapi",
  "loveh",
  "lovev",
  "no1",
  "astra",
  "cover",
  "covered",
  "coverage",
  "fully",
  "full",
  "limit",
  "unlimited",
  "with",
  "without",
  "for",
  "the",
  "and",
  "or",
  "of",
  "to",
  "in",
  "on",
  "by",
  "from",
  "a",
  "an",
  "is",
  "are",
  "does",
  "not",
  "come",
  "comes",
  "get",
  "random",
  "receive",
  "duration",
  "available",
  "warranty",
  "guarantee",
  "warr",
  "bh",
  "kbh",
  "nobh",
  "nowarranty",
  "fullwarranty",
  "promo",
  "deal",
  "best",
  "seller",
  "bestseller",
  "top",
  "fresh",
  "ready",
  "fast",
  "instant",
  "auto",
  "direct",
  "legit",
  "stable",
  "super",
  "mega",
  "ultra",
  "edition",
  "ver",
  "version",
  "mode",
  "official",
  "officially",
  "owned",
  "owner",
  "bonus",
  "via",
  "package",
  "tier",
  "level",
  "has",
  "can",
  "use",
  "ggpay",
  "applepay",
  "gopay",
  "pay",
  "apple",
  "personal",
  "private",
  "shared",
]);

interface ParsedDigitalWarrantyEdge {
  warrantyHours: number;
  warrantyBucket: string;
  warrantyIsFull: boolean;
  warrantyLabelAr: string;
  warrantyLabelEn: string;
  warrantyLabelTr: string;
}

function cleanDigitalTextForMatchingEdge(name: string): string {
  return String(name || "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\u20E3]/gu, "")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{25A0}-\u{25FF}]/gu, " ")
    .toLowerCase()
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

function digitalUnitToHoursEdge(num: number, rawUnit: string): number {
  const u = rawUnit.toLowerCase();
  if (u.startsWith("y")) return num * 8760;
  if (u === "mo" || u === "mos" || u.startsWith("month")) return num === 12 ? 8760 : num * 720;
  if (u.startsWith("w")) return num * 168;
  if (u.startsWith("d")) return num * 24;
  if (u.startsWith("h")) return num;
  if (u.startsWith("min") || u === "m") return Math.max(0.25, num / 60);
  return 0;
}

function formatDigitalWarrantyLabelsEdge(
  hours: number,
  isFull: boolean,
  isUnspecified: boolean,
  isNone: boolean,
  isLogin: boolean,
  isLifetime: boolean
): { warrantyLabelAr: string; warrantyLabelEn: string; warrantyLabelTr: string } {
  if (isNone) {
    return { warrantyLabelAr: "بدون ضمان", warrantyLabelEn: "No Warranty", warrantyLabelTr: "Garantisiz" };
  }
  if (isLogin) {
    return {
      warrantyLabelAr: "ضمان الدخول فقط",
      warrantyLabelEn: "Login Warranty",
      warrantyLabelTr: "Giriş Garantili",
    };
  }
  if (isLifetime) {
    return {
      warrantyLabelAr: "ضمان مدى الحياة",
      warrantyLabelEn: "Lifetime Warranty",
      warrantyLabelTr: "Ömür Boyu Garanti",
    };
  }
  if (isUnspecified) {
    return {
      warrantyLabelAr: "غير محدد الضمان",
      warrantyLabelEn: "Unspecified",
      warrantyLabelTr: "Belirtilmemiş",
    };
  }
  if (hours <= 0) {
    return isFull
      ? { warrantyLabelAr: "ضمان كامل المدة", warrantyLabelEn: "Full Warranty", warrantyLabelTr: "Tam Garanti" }
      : { warrantyLabelAr: "غير محدد الضمان", warrantyLabelEn: "Unspecified", warrantyLabelTr: "Belirtilmemiş" };
  }

  let durAr = "";
  let durEn = "";
  let durTr = "";
  if (hours >= 8760) {
    const yrs = Math.round((hours / 8760) * 10) / 10;
    durAr = yrs === 1 ? "سنة" : yrs === 2 ? "سنتين" : `${yrs} سنوات`;
    durEn = yrs === 1 ? "1 Year" : `${yrs} Years`;
    durTr = `${yrs} Yıl`;
  } else if (hours >= 720 && hours % 720 === 0) {
    const mo = hours / 720;
    durAr = mo === 1 ? "شهر" : mo === 2 ? "شهرين" : `${mo} أشهر`;
    durEn = mo === 1 ? "1 Month" : `${mo} Months`;
    durTr = `${mo} Ay`;
  } else if (hours >= 24) {
    const days = Math.round((hours / 24) * 10) / 10;
    durAr =
      days === 1
        ? "يوم"
        : days === 2
        ? "يومين"
        : days >= 3 && days <= 10
        ? `${days} أيام`
        : `${days} يوم`;
    durEn = days === 1 ? "1 Day" : `${days} Days`;
    durTr = `${days} Gün`;
  } else {
    const hrs = Math.round(hours * 10) / 10;
    durAr =
      hrs === 1
        ? "ساعة"
        : hrs === 2
        ? "ساعتين"
        : hrs >= 3 && hrs <= 10
        ? `${hrs} ساعات`
        : `${hrs} ساعة`;
    durEn = hrs === 1 ? "1 Hour" : `${hrs} Hours`;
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

function extractProductDurationHoursEdge(s: string): number {
  if (/\b(?:lifetime|permanent|forever)\b/.test(s)) return 87600;
  const rangeM = s.match(
    /(\d+(?:\.\d+)?)\s*-\s*\d+(?:\.\d+)?\s*(years?|yrs?|months?|mos?|weeks?|wks?|days?|d|hours?|hrs?|h)\b/
  );
  if (rangeM) return digitalUnitToHoursEdge(Number(rangeM[1]), rangeM[2]);
  const units = Array.from(
    s.matchAll(/\b(\d+(?:\.\d+)?)\s*(years?|yrs?|y|months?|mos?|mo|weeks?|wks?|w|days?|d|hours?|hrs?|h)\b/g)
  );
  let maxH = 0;
  for (const m of units) {
    const h = digitalUnitToHoursEdge(Number(m[1]), m[2]);
    if (h > 0 && h <= 87600 && h > maxH) maxH = h;
  }
  return maxH;
}

function parseDigitalWarrantyEdge(name: string): ParsedDigitalWarrantyEdge {
  const s = cleanDigitalTextForMatchingEdge(name);

  if (
    /(?:does\s+not\s+(?:come\s+with\s+(?:a\s+)?)?(?:warranty|guarantee)|\bno[\s-]*(?:warranty|guarantee|bh)\b|\bwithout\s+(?:a\s+)?(?:warranty|guarantee)\b|\bkbh\b|\bnot\s+covered\b|\bnon[\s-]*warranty\b|بدون\s*ضمان)/.test(
      s
    )
  ) {
    return {
      warrantyHours: -2,
      warrantyBucket: "none",
      warrantyIsFull: false,
      ...formatDigitalWarrantyLabelsEdge(-2, false, false, true, false, false),
    };
  }

  if (
    /(?:\blogin\s*(?:only\s*)?(?:warranty|guarantee|cover|covered|bh)\b|\bwarranty\s*[:-]?\s*login\b|ضمان\s*الدخول)/.test(
      s
    )
  ) {
    return {
      warrantyHours: 0.1,
      warrantyBucket: "login",
      warrantyIsFull: false,
      ...formatDigitalWarrantyLabelsEdge(0.1, false, false, false, true, false),
    };
  }

  if (
    /(?:\b(?:lifetime|permanent|forever)\s*(?:full\s*)?(?:warranty|guarantee|covered|coverage|bh)\b|\b(?:warranty|guarantee|bh)\s*[:-]?\s*(?:lifetime|permanent|forever)\b|ضمان\s*مدى\s*الحياة)/.test(
      s
    )
  ) {
    return {
      warrantyHours: 87600,
      warrantyBucket: "lifetime",
      warrantyIsFull: true,
      ...formatDigitalWarrantyLabelsEdge(87600, true, false, false, false, true),
    };
  }

  // POST-keyword warranty MUST run before PRE-keyword so "3 Years warranty 1 Year" -> 1 Year
  const postMatch = s.match(
    /(?:\b(?:warranty|guarantee|bh|covered)\s*[:-]?\s*(?:for\s+)?(\d+(?:\.\d+)?)\s*(years?|yrs?|y|months?|mos?|mo|weeks?|wks?|w|days?|d|hours?|hrs?|h|mins?|minutes?)\b|\bbh\s*(\d+)\s*(h|d|mo|y)\b)/
  );
  if (postMatch) {
    const num = Number(postMatch[1] || postMatch[3]);
    const unit = postMatch[2] || postMatch[4];
    const h = digitalUnitToHoursEdge(num, unit);
    if (h > 0) {
      return {
        warrantyHours: h,
        warrantyBucket: `h_${Math.round(h)}`,
        warrantyIsFull: false,
        ...formatDigitalWarrantyLabelsEdge(h, false, false, false, false, false),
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
      " "
    );
    const durH = extractProductDurationHoursEdge(stripped);
    if (durH >= 87600) {
      return {
        warrantyHours: 87600,
        warrantyBucket: "lifetime",
        warrantyIsFull: true,
        ...formatDigitalWarrantyLabelsEdge(87600, true, false, false, false, true),
      };
    }
    if (durH > 0) {
      return {
        warrantyHours: durH,
        warrantyBucket: `h_${Math.round(durH)}`,
        warrantyIsFull: true,
        ...formatDigitalWarrantyLabelsEdge(durH, true, false, false, false, false),
      };
    }
    return {
      warrantyHours: 720,
      warrantyBucket: "full",
      warrantyIsFull: true,
      ...formatDigitalWarrantyLabelsEdge(0, true, false, false, false, false),
    };
  }

  const preRangeMatch = s.match(
    /(\d+(?:\.\d+)?)\s*-\s*\d+(?:\.\d+)?\s*(years?|yrs?|y|months?|mos?|mo|weeks?|wks?|w|days?|d|hours?|hrs?|h)\s*-?\s*(?:full\s*)?(?:warranty|guarantee|coverage|covered|bh)\b/
  );
  if (preRangeMatch) {
    const h = digitalUnitToHoursEdge(Number(preRangeMatch[1]), preRangeMatch[2]);
    if (h > 0) {
      return {
        warrantyHours: h,
        warrantyBucket: `h_${Math.round(h)}`,
        warrantyIsFull: false,
        ...formatDigitalWarrantyLabelsEdge(h, false, false, false, false, false),
      };
    }
  }

  const preMatch = s.match(
    /\b(\d+(?:\.\d+)?)\s*-?\s*(years?|yrs?|y|months?|mos?|mo|weeks?|wks?|w|days?|d|hours?|hrs?|h|mins?|minutes?)\s*-?\s*(?:full\s*)?(?:warranty|guarantee|coverage|covered|bh)\b/
  );
  if (preMatch) {
    const h = digitalUnitToHoursEdge(Number(preMatch[1]), preMatch[2]);
    if (h > 0) {
      return {
        warrantyHours: h,
        warrantyBucket: `h_${Math.round(h)}`,
        warrantyIsFull: false,
        ...formatDigitalWarrantyLabelsEdge(h, false, false, false, false, false),
      };
    }
  }

  return {
    warrantyHours: -1,
    warrantyBucket: "unspecified",
    warrantyIsFull: false,
    ...formatDigitalWarrantyLabelsEdge(-1, false, true, false, false, false),
  };
}

function normalizeDigitalProductName(name: string): string {
  const s = cleanDigitalTextForMatchingEdge(name)
    .replace(/\[\s*(?:vip|king|queen|sale|hot|new|promo|best|top|loveh|lovev|no1|astra)\s*(?:pro)?\s*\d*\s*\]/gi, " ")
    .replace(/\(\s*(?:vip|king|queen|sale|hot|new|promo|best\s*seller|top|loveh|lovev|no1|astra)\s*(?:pro)?\s*\d*\s*\)/gi, " ")
    .replace(/\bvip\s+pro\b/gi, " ")
    .replace(/\bvibi\.?pro\b|\bnxapi\b|\bkvapi\b|\bteamsoclo\b|\bzapi\b/gi, " ")
    .replace(/\bdoes\s+not\s+(?:come\s+with\s+(?:a\s+)?)?(?:warranty|guarantee)\b/gi, " ")
    .replace(/\b(?:no|without|not)\s+(?:a\s+)?(?:warranty|guarantee|bh|covered)\b/gi, " ")
    .replace(/\bis\s+fully\s+covered\b/gi, " ")
    .replace(/\bwith\s+full\s+coverage\b/gi, " ")
    .replace(/\b(?:lifetime|permanent|forever)\s*(?:full\s*)?(?:warranty|guarantee|covered|coverage|bh)\b/gi, " ")
    .replace(/\b(?:full|all[\s-]*time|fully)\s*-?\s*(?:duration\s*|time\s*)?(?:warranty|guarantee|covered|coverage)\b/gi, " ")
    .replace(/\blogin\s*(?:only\s*)?(?:warranty|guarantee|cover|covered|bh)\b/gi, " ")
    .replace(/\b(?:warranty|guarantee|bh|covered)\s*[:-]?\s*(?:for\s+)?\d+(?:\.\d+)?\s*(?:years?|yrs?|y|months?|mos?|mo|weeks?|wks?|w|days?|d|hours?|hrs?|h|mins?|minutes?)\b/gi, " ")
    .replace(/\bbh\s*\d+\s*(?:h|d|mo|y)\b/gi, " ")
    .replace(/\b\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?\s*(?:years?|yrs?|y|months?|mos?|mo|weeks?|wks?|w|days?|d|hours?|hrs?|h)\s*-?\s*(?:warranty|guarantee|coverage|covered|bh)\b/gi, " ")
    .replace(/\b\d+(?:\.\d+)?\s*-?\s*(?:years?|yrs?|y|months?|mos?|mo|weeks?|wks?|w|days?|d|hours?|hrs?|h|mins?|minutes?)\s*-?\s*(?:warranty|guarantee|coverage|covered|bh)\b/gi, " ")
    .replace(/\(\s*\d+\s*d\s*package\s*\)/gi, " ")
    .replace(/[-_/\\()[\]{}|+,.:;!?"'`~*·•…]+/g, " ")
    // Never eat duration numbers like "VIP 12 Months" or "VIP 30 Days"
    .replace(/\bvip\s*\d+(?!\s*(?:m|mo|mos|month|months|d|day|days|y|yr|yrs|year|years|h|hr|hrs|hour|hours|k|b|credit|credits|token|tokens|device|devices)\b)\b/gi, " ")
    .replace(/\bapple\s+pay\b/gi, "applepay")
    .replace(/\bgg\s+pay\b/gi, "ggpay")
    .replace(/\bgoogle\s+pay\b/gi, "ggpay")
    .replace(/(\d+(?:\.\d+)?)\s*billion\b/gi, "$1b")
    .replace(/(\d+(?:\.\d+)?)\s*million\b/gi, "$1m")
    .replace(/\b(?:1\s*months?|1\s*mo|30\s*days?|30\s*d)\b/gi, "30d")
    .replace(/\b(?:12\s*months?|12\s*mo|1\s*years?|1\s*yr|1\s*y|365\s*d(?:ays?)?)\b/gi, "1y")
    .replace(/\b(\d+)\s*(?:months?|mos?|mo)\b/gi, "$1mo")
    .replace(/\b(\d+)\s*(?:days?|d)\b/gi, "$1d")
    .replace(/\b(?:24\s*hours?|24\s*h|1\s*days?|1\s*d)\b/gi, "24h")
    .replace(/\b(\d+)\s*(?:hours?|hrs?|h)\b/gi, "$1h")
    .replace(/\b(\d+)\s*(?:years?|yrs?|y)\b/gi, "$1y")
    .replace(/(\d+)\s*credits?\b/gi, "$1credit")
    .replace(/\bcredits?\b/gi, "credit")
    .replace(/(\d+)\s*tokens?\b/gi, "$1token")
    .replace(/\btokens?\b/gi, "token")
    .replace(/(\d+)\s*videos?\b/gi, "$1video")
    .replace(/\bvideos?\b/gi, "video")
    .replace(/(\d+)\s*devices?\b/gi, "$1device")
    .replace(/\bdevices?\b/gi, "device")
    .replace(/\s+/g, " ")
    .trim();

  const tokens = Array.from(
    new Set(
      s
        .split(" ")
        .map((t) => t.trim())
        .filter((t) => t.length > 0 && !CANONICAL_NOISE_WORDS.has(t))
    )
  ).sort();

  return tokens.join(" ");
}

function categorizeDigitalProduct(name: string, productType: string): string {
  const s = `${name} ${productType}`.toLowerCase();
  if (/(chatgpt|gpt|openai|codex|claude|anthropic|gemini|veo3|\bveo\b|antigravity|perplexity|midjourney|cursor|copilot|grok|poe|elevenlabs|runway|suno|kling|higgsfield|deepseek|minimax|hailuo|muse|seedance|gamma|sora|lovable|windsurf|manus|\bai\b)/.test(s)) {
    return "ai";
  }
  if (/(canva|adobe|photoshop|figma|capcut|envato|freepik|illustrator|premiere|corel|lightroom|wink|meitu|autodesk|topaz)/.test(s)) {
    return "design";
  }
  if (/(netflix|spotify|youtube|disney|shahid|osn|hbo|prime video|amazon prime|apple tv|apple music|crunchyroll|iptv|hulu|tidal|deezer)/.test(s)) {
    return "streaming";
  }
  if (/(steam|xbox|playstation|psn|roblox|discord|nitro|epic|twitch|pubg|valorant|ea play|minecraft|fortnite)/.test(s)) {
    return "gaming";
  }
  if (/(vpn|nord|expressvpn|surfshark|proton|mullvad|cyberghost|windscribe|tunnelbear|hma|kaspersky|adguard|purevpn|ipvanish|norton|\bpia\b)/.test(s)) {
    return "vpn";
  }
  if (/(telegram|instagram|tiktok|facebook|twitter|snapchat|linkedin|whatsapp)/.test(s)) {
    return "social";
  }
  return "other";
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
    markupPercent: typeof p.markupPercent === "number" ? p.markupPercent : undefined,
    cachedBalance: typeof p.cachedBalance === "number" ? p.cachedBalance : null,
    cachedCurrency: String(p.cachedCurrency || "USD"),
    productsCount: Number(p.productsCount || 0),
    lastSyncAt: typeof p.lastSyncAt === "number" ? p.lastSyncAt : null,
    lastError: p.lastError || null,
  };
}

async function loadDigitalProviders(supabase: any): Promise<StoredDigitalBotProvider[]> {
  const list = await getKvValue<StoredDigitalBotProvider[]>(supabase, "digital_bot_providers", []);
  if (!Array.isArray(list)) return [];
  return list
    .filter((p) => p && typeof p === "object" && p.id && p.name)
    .map((p, idx) => ({
      id: String(p.id),
      name: String(p.name),
      baseUrl: normalizeDigitalBaseUrl(p.baseUrl),
      apiKey: String(p.apiKey || "").trim(),
      isEnabled: p.isEnabled !== false,
      priority: Number.isFinite(Number(p.priority)) ? Number(p.priority) : idx + 1,
      markupPercent: typeof p.markupPercent === "number" && Number.isFinite(p.markupPercent) ? p.markupPercent : undefined,
      cachedBalance: typeof p.cachedBalance === "number" && Number.isFinite(p.cachedBalance) ? p.cachedBalance : null,
      cachedCurrency: String(p.cachedCurrency || "USD"),
      productsCount: Number(p.productsCount || 0),
      lastSyncAt: typeof p.lastSyncAt === "number" ? p.lastSyncAt : null,
      lastError: p.lastError ? String(p.lastError) : null,
      createdAt: Number(p.createdAt || Date.now()),
      updatedAt: Number(p.updatedAt || Date.now()),
    }));
}

async function saveDigitalProviders(supabase: any, list: StoredDigitalBotProvider[]) {
  await setKvValue(supabase, "digital_bot_providers", list);
}

async function loadDigitalStoreConfig(supabase: any): Promise<StoredDigitalStoreConfig> {
  const stored = await getKvValue<Partial<StoredDigitalStoreConfig> | null>(
    supabase,
    "digital_store_config",
    null
  );
  return {
    enabled: stored?.enabled !== false,
    smartCheapestRouting: stored?.smartCheapestRouting !== false,
    defaultMarkupPercent:
      typeof stored?.defaultMarkupPercent === "number" && Number.isFinite(stored.defaultMarkupPercent)
        ? Math.max(0, Math.min(200, stored.defaultMarkupPercent))
        : DEFAULT_DIGITAL_STORE_CONFIG.defaultMarkupPercent,
    vndToUsdRate:
      typeof stored?.vndToUsdRate === "number" && stored.vndToUsdRate >= 1000
        ? stored.vndToUsdRate
        : DEFAULT_DIGITAL_STORE_CONFIG.vndToUsdRate,
  };
}

async function loadDigitalOrders(supabase: any): Promise<any[]> {
  const list = await getKvValue<any[]>(supabase, "digital_orders_list", []);
  return Array.isArray(list) ? list : [];
}

async function saveDigitalOrders(supabase: any, orders: any[]) {
  await setKvValue(supabase, "digital_orders_list", orders.slice(0, 600));
}

interface StoredDigitalCustomSection {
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

interface StoredDigitalManualProduct {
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

async function loadDigitalCustomSections(supabase: any): Promise<StoredDigitalCustomSection[]> {
  const list = await getKvValue<StoredDigitalCustomSection[]>(supabase, "digital_custom_sections", []);
  if (!Array.isArray(list)) return [];
  return list
    .filter((s) => s && typeof s === "object" && s.id && s.nameAr)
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

async function saveDigitalCustomSections(supabase: any, list: StoredDigitalCustomSection[]) {
  await setKvValue(supabase, "digital_custom_sections", list);
}

async function loadDigitalManualProducts(supabase: any): Promise<StoredDigitalManualProduct[]> {
  const list = await getKvValue<StoredDigitalManualProduct[]>(supabase, "digital_manual_products", []);
  if (!Array.isArray(list)) return [];
  return list
    .filter((p) => p && typeof p === "object" && p.id && p.nameAr && p.sectionId)
    .map((p) => ({
      id: String(p.id),
      sectionId: String(p.sectionId),
      nameAr: String(p.nameAr).trim(),
      nameEn: p.nameEn ? String(p.nameEn).trim() : undefined,
      nameTr: p.nameTr ? String(p.nameTr).trim() : undefined,
      descriptionAr: String(p.descriptionAr || "").trim(),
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

async function saveDigitalManualProducts(supabase: any, list: StoredDigitalManualProduct[]) {
  await setKvValue(supabase, "digital_manual_products", list);
}

function buildManualCatalogItemsEdge(
  sections: StoredDigitalCustomSection[],
  manualProducts: StoredDigitalManualProduct[],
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
    const wMeta = parseDigitalWarrantyEdge(`${prod.nameAr} ${prod.nameEn || ""} ${prod.descriptionAr}`);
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
      productType: "manual",
      deliveryMode: "manual",
      iconUrl: prod.iconUrl || sec.iconUrl || undefined,
      manualDeliveryEta: prod.deliveryEtaAr || "تسليم يدوي عبر الإدارة",
      customerInputLabel: prod.customerInputLabelAr || undefined,
      baseCostUsd: prod.priceUsd,
      finalPriceUsd,
      finalPriceSyp,
      available: prod.stockCount,
      sold: prod.soldCount,
      purchaseRequirements: prod.requireCustomerInput ? { customerEmail: true } : undefined,
      providerId: "manual_store",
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
  const apiKey = String(provider.apiKey || "").trim();
  if (!apiKey) {
    return { ok: false, status: 400, data: null, error: "MISSING_API_KEY" };
  }
  const targetUrl = new URL(`${baseUrl}${endpointPath.startsWith("/") ? endpointPath : `/${endpointPath}`}`);
  targetUrl.searchParams.set("key", apiKey);

  try {
    const resp = await fetch(targetUrl.toString(), {
      method: options.method || "GET",
      headers: {
        Accept: "application/json",
        ...(options.body ? { "Content-Type": "application/json" } : {}),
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
      error: err?.message || "NETWORK_ERROR",
    };
  }
}

async function fetchCanbosoBalanceEdge(provider: StoredDigitalBotProvider) {
  const res = await canbosoRequest(provider, "/api/v2/telegram-buyer/balance", { timeoutMs: 7000 });
  if (!res.ok) {
    return { ok: false, balance: null as number | null, currency: provider.cachedCurrency || "USD", error: res.error || "BALANCE_ERROR" };
  }
  const bal = Number(res.data?.balance ?? NaN);
  const currency = String(res.data?.currency || "USD").toUpperCase();
  return {
    ok: true,
    balance: Number.isFinite(bal) ? Number(bal.toFixed(currency === "VND" ? 0 : 2)) : null,
    currency,
    error: null as string | null,
  };
}

async function fetchCanbosoProductsEdge(provider: StoredDigitalBotProvider, forceRefresh = false) {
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
  const res = await canbosoRequest(provider, "/api/v2/telegram-buyer/products", { timeoutMs: 9500 });
  if (!res.ok || !Array.isArray(res.data?.products)) {
    if (cached && Array.isArray(cached.products)) {
      return {
        ok: true,
        walletCurrency: cached.walletCurrency,
        products: cached.products,
        fromCache: true,
        error: res.error || "RATE_LIMITED_CACHED",
      };
    }
    return {
      ok: false,
      walletCurrency: provider.cachedCurrency || "USD",
      products: [] as any[],
      fromCache: false,
      error: res.error || "PRODUCTS_FETCH_FAILED",
    };
  }
  const walletCurrency = String(res.data?.walletCurrency || provider.cachedCurrency || "USD").toUpperCase();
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

function computeDigitalPriceDetails(
  rawAmount: number,
  rawCurrency: string,
  vndToUsdRate: number,
  markupPercent: number,
  resellerDiscountPct: number,
  usdToSypRate: number
) {
  const curr = String(rawCurrency || "USD").toUpperCase();
  const rawUsd =
    curr === "VND"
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

function normalizeDigitalProductOffer(
  provider: StoredDigitalBotProvider,
  rawItem: any,
  storeCfg: StoredDigitalStoreConfig,
  resellerDiscountPct: number,
  usdToSypRate: number
) {
  const productId = String(rawItem?.productId || rawItem?.id || "").trim();
  const name = String(rawItem?.name || productId).trim();
  const productTypeRaw = String(rawItem?.productType || "account");
  const productType: "account" | "slot" | "upgrade_account" =
    productTypeRaw === "slot" || productTypeRaw === "upgrade_account" ? productTypeRaw : "account";
  const rawAmount = Number(rawItem?.price?.amount ?? rawItem?.price ?? 0);
  const rawCurrency = String(rawItem?.price?.currency || provider.cachedCurrency || "USD").toUpperCase();
  const markupPct =
    typeof provider.markupPercent === "number" && Number.isFinite(provider.markupPercent)
      ? provider.markupPercent
      : storeCfg.defaultMarkupPercent;
  const pricing = computeDigitalPriceDetails(
    rawAmount,
    rawCurrency,
    storeCfg.vndToUsdRate,
    markupPct,
    resellerDiscountPct,
    usdToSypRate
  );
  const available = Math.max(0, Number(rawItem?.availability?.available ?? 0));
  const sold = Math.max(0, Number(rawItem?.availability?.sold ?? 0));
  const reqRaw = rawItem?.purchaseRequirements && typeof rawItem.purchaseRequirements === "object"
    ? rawItem.purchaseRequirements
    : undefined;
  const purchaseRequirements = reqRaw
    ? {
        customerEmail: Boolean(reqRaw.customerEmail),
        customerAccounts: Boolean(reqRaw.customerAccounts),
        slotMonths: Boolean(reqRaw.slotMonths),
        quantityFixed: typeof reqRaw.quantityFixed === "number" ? reqRaw.quantityFixed : undefined,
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
    description: String(rawItem?.description || "").trim(),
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

async function buildMergedDigitalCatalogEdge(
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
  const filterPid = String(options.providerIdFilter || "").trim();
  const includeOutOfStock = Boolean(options.includeOutOfStock || isStaff);

  const targetProviders = providers.filter((p) => {
    if (!p.apiKey) return false;
    if (filterPid && filterPid !== "all") return p.id === filterPid;
    return p.isEnabled !== false;
  });

  const fetchedResults = await Promise.all(
    targetProviders.map(async (p) => {
      const prodRes = await fetchCanbosoProductsEdge(p, forceRefresh);
      return { provider: p, prodRes };
    })
  );

  const rawOffers: ReturnType<typeof normalizeDigitalProductOffer>[] = [];
  for (const { provider, prodRes } of fetchedResults) {
    if (!prodRes.ok || !Array.isArray(prodRes.products)) continue;
    for (const item of prodRes.products) {
      const offer = normalizeDigitalProductOffer(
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

  const useGrouping = storeCfg.smartCheapestRouting && (!filterPid || filterPid === "all");

  if (!useGrouping) {
    const filteredRaw = includeOutOfStock ? rawOffers : rawOffers.filter((o) => o.available > 0);
    const enriched = filteredRaw.map((o) => ({
      offer: o,
      wMeta: parseDigitalWarrantyEdge(o.name),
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
      offer: ReturnType<typeof normalizeDigitalProductOffer>;
      wMeta: ParsedDigitalWarrantyEdge;
    }>
  >();
  for (const o of rawOffers) {
    if (!includeOutOfStock && o.available <= 0) continue;
    const wMeta = parseDigitalWarrantyEdge(o.name);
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
    const wa = typeof a.warrantyHours === "number" ? a.warrantyHours : -1;
    const wb = typeof b.warrantyHours === "number" ? b.warrantyHours : -1;
    if (wb !== wa) return wb - wa;
    if (b.sold !== a.sold) return b.sold - a.sold;
    return a.finalPriceUsd - b.finalPriceUsd;
  });
}

function normalizeDeliveredAccounts(rawAccounts: any): Array<{
  user?: string;
  password?: string;
  verifyEmail?: string;
  expiryText?: string;
  otherInfo?: string;
}> {
  if (!Array.isArray(rawAccounts)) return [];
  return rawAccounts
    .filter((acc) => acc && typeof acc === "object")
    .map((acc) => ({
      user: acc.user ? String(acc.user) : acc.email ? String(acc.email) : acc.username ? String(acc.username) : undefined,
      password: acc.password ? String(acc.password) : acc.pass ? String(acc.pass) : undefined,
      verifyEmail: acc.verifyEmail ? String(acc.verifyEmail) : undefined,
      expiryText: acc.expiryText ? String(acc.expiryText) : undefined,
      otherInfo: acc.otherInfo ? String(acc.otherInfo) : acc.note ? String(acc.note) : undefined,
    }));
}

async function syncSingleDigitalProviderEdge(
  provider: StoredDigitalBotProvider,
  forceRefresh = true
): Promise<StoredDigitalBotProvider> {
  const [balRes, prodRes] = await Promise.all([
    fetchCanbosoBalanceEdge(provider),
    fetchCanbosoProductsEdge(provider, forceRefresh),
  ]);
  const lastError = !balRes.ok
    ? balRes.error
    : !prodRes.ok
    ? prodRes.error
    : prodRes.error === "RATE_LIMITED_CACHED"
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

async function syncPendingDigitalOrdersEdge(
  supabase: any,
  options: { targetUserId?: string; awaitNotificationDispatch?: boolean } = {}
): Promise<{ delivered: number; refunded: number; pending: number }> {
  const [ordersRaw, providers] = await Promise.all([
    loadDigitalOrders(supabase),
    loadDigitalProviders(supabase),
  ]);
  if (!ordersRaw.length) return { delivered: 0, refunded: 0, pending: 0 };

  const providerById = new Map<string, StoredDigitalBotProvider>(
    providers.map((p) => [p.id, p])
  );

  let dirty = false;
  let delivered = 0;
  let refunded = 0;
  let pending = 0;
  const sidePromises: Promise<unknown>[] = [];

  for (let i = 0; i < ordersRaw.length; i += 1) {
    const order = ordersRaw[i];
    if (!order || order.status !== "PENDING_DELIVERY") continue;
    if (order.deliveryMode === "manual" || order.providerId === "manual_store") {
      continue;
    }
    if (options.targetUserId && String(order.userId) !== String(options.targetUserId)) {
      continue;
    }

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
    const upOrd = ordersArr.find((o: any) => String(o?.orderCode) === String(order.upstreamOrderCode)) || ordersArr[0];
    if (!upOrd) {
      pending += 1;
      continue;
    }

    const upStatus = String(upOrd.status || "").toLowerCase();
    const upFulfill = String(upOrd.fulfillmentStatus || "").toLowerCase();
    const accounts = normalizeDeliveredAccounts(upOrd.delivery?.accounts);

    if (
      accounts.length > 0 ||
      upStatus === "completed" ||
      upStatus === "delivered" ||
      upStatus === "done" ||
      upFulfill === "completed" ||
      upFulfill === "delivered"
    ) {
      ordersRaw[i] = {
        ...order,
        status: "DELIVERED",
        upstreamStatus: upStatus || "completed",
        fulfillmentStatus: upFulfill || "completed",
        accounts,
        deliveredAt: Date.now(),
        updatedAt: Date.now(),
      };
      dirty = true;
      delivered += 1;

      sidePromises.push(
        pushAccountNotificationToDb(
          supabase,
          String(order.userId),
          "order",
          `تم تسليم طلب الحساب (${order.productName}) ✓`,
          accounts.length > 0
            ? `تم تسليم بيانات الحساب تلقائياً (${accounts.length}). افتح متجر الحسابات أو سجل الطلبات للنسخ الفوري.`
            : `اكتمل تنفيذ طلبك (${order.productName}) تلقائياً بنجاح.`,
          { tag: `digital-delivered-${order.id}` }
        ),
        supabase.from("activity_logs").insert({
          id: `log-dig-del-${Date.now()}-${randomHex(2)}`,
          event_type: "DIGITAL_BUY",
          title_ar: `تسليم تلقائي لحساب/اشتراك (${order.productName})`,
          details_ar: `الطلب ${order.id} · كود المصدر: ${order.upstreamOrderCode}`,
          amount_usd: Number(order.priceUsd || 0),
          net_profit_usd: Math.max(
            0,
            Number((Number(order.priceUsd || 0) - Number(order.baseCostUsd || 0)).toFixed(2))
          ),
        })
      );
    } else if (
      upStatus === "cancelled" ||
      upStatus === "canceled" ||
      upStatus === "failed" ||
      upStatus === "refunded" ||
      upStatus === "expired" ||
      upFulfill === "cancelled" ||
      upFulfill === "failed"
    ) {
      ordersRaw[i] = {
        ...order,
        status: upStatus === "failed" || upFulfill === "failed" ? "FAILED" : "CANCELLED",
        upstreamStatus: upStatus || "cancelled",
        fulfillmentStatus: upFulfill || "cancelled",
        refundedAt: Date.now(),
        updatedAt: Date.now(),
      };
      dirty = true;
      refunded += 1;

      const refundUsd = Number(order.priceUsd || 0);
      if (order.userId && refundUsd > 0) {
        const [{ data: walletRow }, { data: ownerRow }] = await Promise.all([
          supabase.from("user_wallets").select("*").eq("user_id", order.userId).maybeSingle(),
          supabase.from("auth_users").select("id,name_ar,email,role,balance_usd").eq("id", order.userId).maybeSingle(),
        ]);
        const curBal = Number(walletRow?.balance_usd ?? ownerRow?.balance_usd ?? 0);
        const nextBal = Number((curBal + refundUsd).toFixed(2));
        sidePromises.push(
          supabase.from("user_wallets").upsert(
            {
              user_id: order.userId,
              user_name_ar: ownerRow?.name_ar || walletRow?.user_name_ar || "عميل المنصة",
              email_or_phone: ownerRow?.email || walletRow?.email_or_phone || order.userId,
              balance_usd: nextBal,
              role: ownerRow?.role || walletRow?.role || "USER",
              updated_at: new Date().toISOString(),
            },
            { onConflict: "user_id" }
          ),
          supabase.from("auth_users").update({ balance_usd: nextBal }).eq("id", order.userId),
          pushAccountNotificationToDb(
            supabase,
            String(order.userId),
            "wallet",
            `تم إلغاء طلب الحساب (${order.productName}) واسترداد الرصيد`,
            `تعذر إكمال الطلب حالياً، وتمت إعادة مبلغ $${refundUsd.toFixed(2)} إلى محفظتك فوراً.`,
            { tag: `digital-refund-${order.id}` }
          ),
          supabase.from("activity_logs").insert({
            id: `log-dig-ref-${Date.now()}-${randomHex(2)}`,
            event_type: "DIGITAL_CANCEL",
            title_ar: `إلغاء واسترداد طلب حساب (${order.productName})`,
            details_ar: `الطلب ${order.id} · كود المصدر: ${order.upstreamOrderCode} — استرداد $${refundUsd.toFixed(2)}`,
            amount_usd: refundUsd,
            net_profit_usd: 0,
          })
        );
      }
    } else {
      pending += 1;
    }
  }

  if (dirty) {
    await saveDigitalOrders(supabase, ordersRaw);
  }
  if (sidePromises.length > 0) {
    const settled = Promise.allSettled(sidePromises);
    if (options.awaitNotificationDispatch) await settled;
    else runInEdgeBackground(settled);
  }
  return { delivered, refunded, pending };
}

let activeIsolateDigitalWatchRunning = false;

async function runEdgeBackgroundDigitalWatchLoop(
  supabase: any,
  supabaseUrl: string,
  serviceRoleKey: string
): Promise<void> {
  if (activeIsolateDigitalWatchRunning) return;
  activeIsolateDigitalWatchRunning = true;
  const holderId = `dig-w-${Date.now()}-${randomHex(3)}`;
  const maxDurationMs = 90_000;
  const startMs = Date.now();
  let lastLeaseRenewMs = 0;

  try {
    const existingLease = await getKvValue<{ holderId?: string; expiresAt?: number } | null>(
      supabase,
      "digital_watcher_lease",
      null
    );
    if (
      existingLease &&
      existingLease.holderId !== holderId &&
      Number(existingLease.expiresAt || 0) > Date.now()
    ) {
      return;
    }

    await setKvValue(supabase, "digital_watcher_lease", {
      holderId,
      expiresAt: Date.now() + 25_000,
    });
    lastLeaseRenewMs = Date.now();

    while (Date.now() - startMs < maxDurationMs) {
      if (Date.now() - lastLeaseRenewMs >= 10_000) {
        await setKvValue(supabase, "digital_watcher_lease", {
          holderId,
          expiresAt: Date.now() + 25_000,
        });
        lastLeaseRenewMs = Date.now();
      }

      const syncRes = await syncPendingDigitalOrdersEdge(supabase, {
        awaitNotificationDispatch: true,
      });
      if (syncRes.pending === 0) {
        await setKvValue(supabase, "digital_watcher_lease", { holderId: "", expiresAt: 0 });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 6000));
    }

    await setKvValue(supabase, "digital_watcher_lease", { holderId: "", expiresAt: 0 });
    const watcherToken = await computeInternalWatcherToken(serviceRoleKey);
    if (supabaseUrl && watcherToken) {
      try {
        await fetch(`${supabaseUrl}/functions/v1/api/internal/digital-watcher`, {
          method: "POST",
          headers: { "x-internal-watcher": watcherToken },
          signal: AbortSignal.timeout(4000),
        });
      } catch {}
    }
  } catch {
    try {
      await setKvValue(supabase, "digital_watcher_lease", { holderId: "", expiresAt: 0 });
    } catch {}
  } finally {
    activeIsolateDigitalWatchRunning = false;
  }
}

async function ensureAdminSeeded(supabase: any) {
  const { data: existing } = await supabase
    .from("auth_users")
    .select("*")
    .eq("email", OWNER_ADMIN_EMAIL)
    .maybeSingle();
  if (!existing) {
    const { data: wallet } = await supabase
      .from("user_wallets")
      .select("balance_usd")
      .eq("user_id", "usr-admin-1")
      .maybeSingle();
    const bal = Number(wallet?.balance_usd || 0);
    await supabase.from("auth_users").upsert(
      {
        id: "usr-admin-1",
        name_ar: "علي — المدير العام",
        email: OWNER_ADMIN_EMAIL,
        canonical_email: normalizeCanonicalEmail(OWNER_ADMIN_EMAIL),
        role: "ADMIN",
        is_protected_admin: true,
        transfer_memo_tag: generateTransferMemoTag("usr-admin-1"),
        auth_provider: "email",
        balance_usd: bal,
        total_spent_usd: 0,
        orders_count: 0,
        last_active_at: Date.now(),
      },
      { onConflict: "id" }
    );
  }
}

const USDT_TRC20_CONTRACT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const USDT_BEP20_CONTRACT = "0x55d398326f99059ff775485246999027b3197955";
const ERC20_TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const BSC_RPC_ENDPOINTS = [
  "https://bsc-dataseed.binance.org",
  "https://bsc-dataseed1.binance.org",
  "https://bsc-rpc.publicnode.com",
];

function isSafeHttpUrl(val: string): boolean {
  try {
    const u = new URL(val);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

function isSafeUploadedImageDataUrl(val: string): boolean {
  return (
    /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(val) &&
    val.length <= 2_500_000
  );
}

function normalizePaymentRef(ref: string): string {
  return String(ref || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "");
}

function timingSafeEqualString(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const max = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < max; i++) diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(input: string): string {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function signOAuthStateEdge(secret: string, redirectUri: string): Promise<string> {
  const json = JSON.stringify({
    nonce: randomHex(12),
    exp: Date.now() + 10 * 60_000,
    redirectUri,
  });
  const payload = toBase64Url(new TextEncoder().encode(json));
  const sig = await hmacSha256Hex(secret, payload);
  return `${payload}.${sig}`;
}

async function verifyOAuthStateEdge(
  secret: string,
  stateRaw: string
): Promise<{ valid: boolean; redirectUri?: string }> {
  const parts = String(stateRaw || "").split(".");
  if (parts.length !== 2) return { valid: false };
  const [payload, sig] = parts;
  const expected = await hmacSha256Hex(secret, payload);
  if (!timingSafeEqualString(sig, expected)) return { valid: false };
  try {
    const parsed = JSON.parse(fromBase64Url(payload));
    if (!parsed?.exp || Date.now() > Number(parsed.exp)) return { valid: false };
    return { valid: true, redirectUri: String(parsed.redirectUri || "") };
  } catch {
    return { valid: false };
  }
}

async function loadKycMap(supabase: any): Promise<Record<string, any>> {
  const mapObj = await getKvValue<Record<string, any>>(supabase, "kyc_verifications_map", {});
  return mapObj && typeof mapObj === "object" ? mapObj : {};
}

async function saveKycRecord(supabase: any, rec: any) {
  const mapObj = await loadKycMap(supabase);
  mapObj[String(rec.userId)] = rec;
  await setKvValue(supabase, "kyc_verifications_map", mapObj);
}

function getKycForUser(kycMap: Record<string, any>, userId: string): {
  kycStatus: "NOT_SUBMITTED" | "PENDING" | "APPROVED" | "REJECTED";
  kycRejectionReason: string | null;
} {
  const rec = kycMap[userId];
  if (!rec) return { kycStatus: "NOT_SUBMITTED", kycRejectionReason: null };
  return {
    kycStatus: rec.status || "PENDING",
    kycRejectionReason: rec.rejectionReason || null,
  };
}

function sanitizeGatewayMediaUrl(raw: unknown, maxLen = 2_200_000): string | undefined {
  if (typeof raw !== "string") return undefined;
  const val = raw.trim();
  if (!val || val.length > maxLen) return undefined;
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(val)) return val;
  if (isSafeHttpUrl(val)) return val;
  return undefined;
}

function matchesBroadcastAudience(audience: string, role?: string): boolean {
  const r = String(role || "USER").toUpperCase();
  if (audience === "ALL") return true;
  if (audience === "STAFF") return r === "ADMIN" || r === "MODERATOR";
  if (audience === "RESELLERS") return r === "RESELLER";
  return r === "USER";
}

async function loadGlobalBroadcasts(supabase: any): Promise<any[]> {
  const rows = await getKvValue<any[]>(supabase, "global_broadcast_notifications", []);
  return Array.isArray(rows) ? rows.slice(0, 40) : [];
}

async function saveGlobalBroadcasts(supabase: any, list: any[]) {
  await setKvValue(supabase, "global_broadcast_notifications", list.slice(0, 40));
}

async function loadUserBroadcastState(supabase: any, userId: string): Promise<{ readIds: string[]; clearedBefore: number }> {
  const st = await getKvValue<any>(supabase, `user_broadcast_state::${userId}`, { readIds: [], clearedBefore: 0 });
  return {
    readIds: Array.isArray(st?.readIds) ? st.readIds.slice(-120) : [],
    clearedBefore: Number(st?.clearedBefore || 0),
  };
}

async function saveUserBroadcastState(supabase: any, userId: string, state: { readIds: string[]; clearedBefore: number }) {
  await setKvValue(supabase, `user_broadcast_state::${userId}`, {
    readIds: Array.from(new Set(state.readIds)).slice(-120),
    clearedBefore: Number(state.clearedBefore || 0),
  });
}

async function loadUserNotifications(supabase: any, userId: string, userRole?: string): Promise<any[]> {
  if (!userId) return [];
  const [personalRows, broadcasts, bState] = await Promise.all([
    getKvValue<any[]>(supabase, `user_notifications::${userId}`, []),
    loadGlobalBroadcasts(supabase),
    loadUserBroadcastState(supabase, userId),
  ]);
  const personal = Array.isArray(personalRows) ? personalRows : [];
  const readSet = new Set(bState.readIds);
  const broadcastItems = broadcasts
    .filter((b: any) => Number(b.createdAt || 0) > bState.clearedBefore && matchesBroadcastAudience(String(b.audience || "ALL"), userRole))
    .map((b: any) => ({
      id: String(b.id),
      category: String(b.category || "announcement"),
      titleAr: String(b.titleAr || ""),
      bodyAr: String(b.bodyAr || ""),
      imageUrl: typeof b.imageUrl === "string" && b.imageUrl.trim() ? b.imageUrl.trim() : undefined,
      createdAt: Number(b.createdAt || Date.now()),
      isRead: readSet.has(String(b.id)),
    }));
  return [...personal, ...broadcastItems]
    .sort((a: any, b: any) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
    .slice(0, 80);
}

async function saveUserNotifications(supabase: any, userId: string, list: any[]) {
  if (!userId) return;
  const personalOnly = list.filter((n: any) => !String(n?.id || "").startsWith("bcast-")).slice(0, 80);
  await setKvValue(supabase, `user_notifications::${userId}`, personalOnly);
}

interface EdgeWebPushSubscription {
  endpoint: string;
  expirationTime?: number | null;
  keys: { p256dh: string; auth: string };
  userAgent?: string;
  updatedAt: number;
}

const EDGE_ALLOWED_PUSH_HOSTS = [
  ".googleapis.com",
  "fcm.googleapis.com",
  ".mozilla.com",
  "updates.push.services.mozilla.com",
  ".push.apple.com",
  "web.push.apple.com",
  ".notify.windows.com",
  ".opera.com",
  ".samsung.com",
];

function isValidWebPushEndpointEdge(rawEndpoint: string): boolean {
  try {
    const u = new URL(rawEndpoint);
    if (u.protocol !== "https:") return false;
    if (u.username || u.password) return false;
    const host = u.hostname.toLowerCase();
    if (host === "localhost" || /^(\d{1,3}\.){3}\d{1,3}$/.test(host) || host.includes(":")) {
      return false;
    }
    return EDGE_ALLOWED_PUSH_HOSTS.some((suffix) =>
      suffix.startsWith(".") ? host.endsWith(suffix) : host === suffix
    );
  } catch {
    return false;
  }
}

let cachedEdgeVapidKeys: { publicKey: string; privateKey: string } | null = null;

async function ensureEdgeVapidKeys(supabase: any): Promise<{ publicKey: string; privateKey: string } | null> {
  if (cachedEdgeVapidKeys) return cachedEdgeVapidKeys;
  try {
    const envPub = (Deno.env.get("VAPID_PUBLIC_KEY") || "").trim();
    const envPriv = (Deno.env.get("VAPID_PRIVATE_KEY") || "").trim();
    if (envPub && envPriv) {
      cachedEdgeVapidKeys = { publicKey: envPub, privateKey: envPriv };
    } else {
      const stored = await getKvValue<{ publicKey?: string; privateKey?: string } | null>(
        supabase,
        "web_push_vapid_keys",
        null
      );
      if (stored?.publicKey && stored?.privateKey) {
        cachedEdgeVapidKeys = { publicKey: stored.publicKey, privateKey: stored.privateKey };
      } else {
        const generated = webpush.generateVAPIDKeys();
        cachedEdgeVapidKeys = { publicKey: generated.publicKey, privateKey: generated.privateKey };
        await setKvValue(supabase, "web_push_vapid_keys", cachedEdgeVapidKeys);
      }
    }
    webpush.setVapidDetails(
      "mailto:support@alisim.app",
      cachedEdgeVapidKeys.publicKey,
      cachedEdgeVapidKeys.privateKey
    );
    return cachedEdgeVapidKeys;
  } catch {
    return null;
  }
}

async function sendEdgeWebPushToUser(
  supabase: any,
  userId: string,
  payload: { title: string; body: string; tag?: string; otpCode?: string; url?: string; image?: string }
): Promise<number> {
  if (!userId || userId === "guest") return 0;
  const keys = await ensureEdgeVapidKeys(supabase);
  if (!keys) return 0;
  const allSubs = await getKvValue<Record<string, EdgeWebPushSubscription[]>>(
    supabase,
    "web_push_subscriptions",
    {}
  );
  const userSubs = Array.isArray(allSubs?.[userId]) ? allSubs[userId] : [];
  if (userSubs.length === 0) return 0;

  const messageJson = JSON.stringify({
    title: String(payload.title || "alisim").slice(0, 140),
    body: String(payload.body || "").slice(0, 400),
    tag: payload.tag || `alisim-push-${Date.now()}`,
    otpCode: payload.otpCode ? String(payload.otpCode).trim().slice(0, 32) : undefined,
    url: payload.url || "./",
    icon: "./pwa-192x192.png?v=8",
    image: payload.image ? String(payload.image).trim().slice(0, 2048) : undefined,
  });

  const stale = new Set<string>();
  let sent = 0;

  await Promise.all(
    userSubs.map(async (sub) => {
      if (!sub?.endpoint || !isValidWebPushEndpointEdge(sub.endpoint)) {
        if (sub?.endpoint) stale.add(sub.endpoint);
        return;
      }
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } },
          messageJson,
          { TTL: 3600, urgency: payload.otpCode ? "high" : "normal" }
        );
        sent += 1;
      } catch (err: any) {
        const sc = Number(err?.statusCode || 0);
        if (sc === 404 || sc === 410 || sc === 401) stale.add(sub.endpoint);
      }
    })
  );

  if (stale.size > 0) {
    const remaining = userSubs.filter((s) => !stale.has(s.endpoint));
    if (remaining.length > 0) allSubs[userId] = remaining;
    else delete allSubs[userId];
    await setKvValue(supabase, "web_push_subscriptions", allSubs);
  }
  return sent;
}

async function sendEdgeWebPushToUserIds(
  supabase: any,
  userIds: string[],
  payload: { title: string; body: string; tag?: string; otpCode?: string; url?: string; image?: string }
): Promise<number> {
  const unique = Array.from(new Set(userIds.filter(Boolean)));
  let total = 0;
  for (let i = 0; i < unique.length; i += 10) {
    const batch = unique.slice(i, i + 10);
    const counts = await Promise.all(batch.map((uid) => sendEdgeWebPushToUser(supabase, uid, payload)));
    total += counts.reduce((acc, n) => acc + n, 0);
  }
  return total;
}

async function pushAccountNotificationToDb(
  supabase: any,
  userId: string,
  category: string,
  titleAr: string,
  bodyAr: string,
  pushOpts?: { skipWebPush?: boolean; otpCode?: string; tag?: string; url?: string }
) {
  if (!userId) return null;
  const current = await getKvValue<any[]>(supabase, `user_notifications::${userId}`, []);
  const item = {
    id: `ntf-${Date.now().toString(36)}-${randomHex(2)}`,
    category: category || "system",
    titleAr,
    bodyAr,
    createdAt: Date.now(),
    isRead: false,
  };
  await saveUserNotifications(supabase, userId, [item, ...(Array.isArray(current) ? current : [])].slice(0, 80));
  if (!pushOpts?.skipWebPush) {
    try {
      await sendEdgeWebPushToUser(supabase, userId, {
        title: item.titleAr,
        body: item.bodyAr,
        tag: pushOpts?.tag || `alisim-srv-${item.id}`,
        otpCode: pushOpts?.otpCode,
        url: pushOpts?.url || "./",
      });
    } catch {
      // Non-blocking push delivery
    }
  }
  return item;
}

function isSafeExternalHttpsUrlEdge(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host === "::1" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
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

interface PaymentApiCredentialsEdge {
  binanceApiKey: string;
  binanceApiSecret: string;
  binanceApiBaseUrl: string;
  trongridApiKey: string;
  bscscanApiKey: string;
  syriatelWebhookSecret: string;
}

async function getEffectivePaymentApiCredentialsEdge(supabase: any): Promise<PaymentApiCredentialsEdge> {
  const stored = await getKvValue<Partial<PaymentApiCredentialsEdge>>(supabase, "payment_api_credentials", {});
  const obj = stored && typeof stored === "object" ? stored : {};
  const rawBaseUrl = String(obj.binanceApiBaseUrl || Deno.env.get("BINANCE_API_BASE_URL") || "").trim().replace(/\/+$/, "");
  const safeBaseUrl = rawBaseUrl && isSafeExternalHttpsUrlEdge(rawBaseUrl) ? rawBaseUrl : "";
  return {
    binanceApiKey: String(obj.binanceApiKey || Deno.env.get("BINANCE_API_KEY") || "").trim(),
    binanceApiSecret: String(obj.binanceApiSecret || Deno.env.get("BINANCE_API_SECRET") || "").trim(),
    binanceApiBaseUrl: safeBaseUrl,
    trongridApiKey: String(obj.trongridApiKey || Deno.env.get("TRONGRID_API_KEY") || "").trim(),
    bscscanApiKey: String(obj.bscscanApiKey || Deno.env.get("BSCSCAN_API_KEY") || "").trim(),
    syriatelWebhookSecret: String(obj.syriatelWebhookSecret || Deno.env.get("SYRIATEL_WEBHOOK_SECRET") || "").trim(),
  };
}

async function callBscJsonRpc(method: string, params: unknown[]): Promise<any> {
  let lastErr: unknown = null;
  for (const rpcUrl of BSC_RPC_ENDPOINTS) {
    try {
      const resp = await fetch(rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) continue;
      const json: any = await resp.json();
      if (json && !json.error) return json.result;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("BSC_RPC_FAILED");
}

function normalizeDigitsEdge(input: string): string {
  const stripped = input.replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, "");
  const ar = "٠١٢٣٤٥٦٧٨٩";
  const fa = "۰۱۲۳۴۵۶۷۸۹";
  let out = "";
  for (const ch of stripped) {
    const ia = ar.indexOf(ch);
    if (ia !== -1) { out += String(ia); continue; }
    const ifa = fa.indexOf(ch);
    if (ifa !== -1) { out += String(ifa); continue; }
    if (ch === "٫") { out += "."; continue; }
    if (ch === "٬") { out += ","; continue; }
    out += ch;
  }
  return out.replace(/(\d)،(\d)/g, "$1,$2");
}

function parseNumericAmountEdge(rawNum: string): number | null {
  const cleaned = rawNum.trim().replace(/\s+/g, "");
  if (!cleaned) return null;
  let normalized = cleaned;
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
    normalized = cleaned.replace(/,/g, "");
  } else if (/^\d+,\d{1,2}$/.test(cleaned)) {
    normalized = cleaned.replace(",", ".");
  } else {
    normalized = cleaned.replace(/,/g, "");
  }
  const val = Number(normalized);
  if (!Number.isFinite(val) || val <= 0 || val > 100_000_000) return null;
  return val;
}

function detectCurrencyEdge(raw: string): "USD" | "SYP" | "TRY" {
  const upper = raw.toUpperCase();
  if (/SYP|ل\.?\s*س\.?|ليرة\s*سوري|ليره\s*سوري|سوري/i.test(raw) || upper.includes("SYP")) return "SYP";
  if (/TRY|TL|₺|ل\.?\s*ت\.?|ليرة\s*تركي|ليره\s*تركي|تركي/i.test(raw) || upper.includes("TRY")) return "TRY";
  return "USD";
}

function parseMacroDroidBodyEdge(bodyText: string, contentType: string): Record<string, unknown> {
  const trimmed = bodyText.trim();
  if (!trimmed) return {};
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // fallback below
  }
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const sanitized = trimmed
        .replace(/\r\n/g, "\\n")
        .replace(/\n/g, "\\n")
        .replace(/\r/g, "\\n")
        .replace(/\t/g, "\\t");
      const parsed = JSON.parse(sanitized);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // fallback below
    }
  }
  if (
    contentType.toLowerCase().includes("application/x-www-form-urlencoded") ||
    (!trimmed.startsWith("{") && /(?:^|&)(?:raw_text|text|title|message|body|notification|transaction_id|reference_id|amount)=/i.test(trimmed))
  ) {
    try {
      const params = new URLSearchParams(trimmed);
      const obj: Record<string, unknown> = {};
      for (const [k, v] of params.entries()) {
        if (k) obj[k] = v;
      }
      if (Object.keys(obj).length > 0) return obj;
    } catch {
      // fallback below
    }
  }
  return { raw_text: trimmed };
}

function firstNonEmptyStringEdge(payload: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const v = payload[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "";
}

async function appendWebhookDebugLogEdge(
  supabase: any,
  entry: {
    endpoint: string;
    status: number;
    outcome: string;
    contentType?: string;
    rawPreview?: string;
    parsedTxId?: string;
    parsedAmount?: number | null;
    parsedCurrency?: string;
    detail?: string;
  }
): Promise<void> {
  try {
    const existing = await getKvValue<any[]>(supabase, "webhook_debug_log", []);
    const list = Array.isArray(existing) ? existing : [];
    const nextEntry = {
      id: `wh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      at: Date.now(),
      endpoint: entry.endpoint,
      status: entry.status,
      outcome: entry.outcome,
      contentType: (entry.contentType || "").slice(0, 80),
      rawPreview: (entry.rawPreview || "").replace(/\s+/g, " ").trim().slice(0, 260),
      parsedTxId: entry.parsedTxId || undefined,
      parsedAmount: entry.parsedAmount ?? undefined,
      parsedCurrency: entry.parsedCurrency || undefined,
      detail: (entry.detail || "").slice(0, 200),
    };
    await setKvValue(supabase, "webhook_debug_log", [nextEntry, ...list].slice(0, 25));
  } catch {
    // non-fatal
  }
}

function parseTransferPayloadEdge(payload: Record<string, unknown>) {
  const title = firstNonEmptyStringEdge(payload, ["title", "not_title", "subject", "header"]);
  const rawInput = firstNonEmptyStringEdge(payload, [
    "raw_text",
    "text",
    "message",
    "body",
    "notification",
    "not_text",
    "content",
  ]);
  const sourceApp =
    firstNonEmptyStringEdge(payload, ["app_name", "sourceApp", "source_app", "app"]).slice(0, 120) ||
    "MacroDroid";
  const combinedRaw = [title, rawInput].filter(Boolean).join(" | ").slice(0, 2000);
  const normText = normalizeDigitsEdge(combinedRaw);

  let txId = normalizeDigitsEdge(
    firstNonEmptyStringEdge(payload, ["transaction_id", "reference_id", "referenceId", "tx_id", "txId"])
  ).trim();

  let amount: number | null = null;
  if (typeof payload.amount === "number" && Number.isFinite(payload.amount) && payload.amount > 0) {
    amount = payload.amount;
  } else if (typeof payload.amount === "string" && payload.amount.trim()) {
    amount = parseNumericAmountEdge(normalizeDigitsEdge(payload.amount));
  }

  let currency: "USD" | "SYP" | "TRY" =
    typeof payload.currency === "string" && payload.currency.trim()
      ? detectCurrencyEdge(payload.currency)
      : detectCurrencyEdge(normText);

  const looksIncoming = /(تم\s+استلام|استلمت|حوالة\s+واردة|حواله\s+وارده|وصلتك|تم\s+إيداع|تم\s+ايداع|received\s+)/i.test(normText);
  if (
    !txId &&
    amount === null &&
    normText &&
    !looksIncoming &&
    /(تم\s+إرسال\s+حوالة|تم\s+ارسال\s+حوالة|قمت\s+بتحويل|رمز\s+التحقق|كود\s+التحقق|OTP\s+code|you\s+sent\s+)/i.test(normText)
  ) {
    return {
      ok: false as const,
      code: "IGNORED_NON_CREDIT_NOTIFICATION",
      error: "Notification is outgoing or OTP; ignored.",
      rawText: combinedRaw,
    };
  }

  if (!txId && normText) {
    const patterns = [
      /(?:رقم\s*(?:العملية|العمليه|الحوالة|الحواله|التحويل|المرجع|الحركة|الحركه|الاشعار|الإشعار|المعاملة|المعامله|السند|الطلب)|(?:العملية|العمليه|الحوالة|الحواله)\s*رقم|الرقم\s*المرجعي|معرّ?ف\s*(?:الحوالة|الحواله|العملية|العمليه)|كود\s*(?:الحوالة|الحواله|العملية|العمليه)|المرجع|العملية)\s*[:：#\-]?\s*([A-Z0-9][A-Z0-9_-]{3,40})/i,
      /(?:transaction\s*(?:id|no|number|#)?|tx\s*(?:id|#)?|transfer\s*(?:id|no|#)?|ref(?:erence)?\s*(?:id|no|#)?|order\s*(?:id|#)?)\s*[:：#\-]?\s*([A-Z0-9][A-Z0-9_-]{3,40})/i,
      /#([A-Z0-9][A-Z0-9_-]{4,40})/i,
    ];
    for (const p of patterns) {
      const m = normText.match(p);
      if (m?.[1]) { txId = m[1].trim(); break; }
    }
  }

  if (amount === null && normText) {
    const amountPatterns = [
      /(\d[\d,]*(?:\.\d{1,4})?)\s*(USD|USDT|\$|دولار(?:\s*أمريكي|\s*امريكي)?|د\.?\s*أ|SYP|ل\.?\s*س\.?|ليرة\s*سوري(?:ة|ه)?|ليره\s*سوري(?:ة|ه)?|TRY|TL|₺|ل\.?\s*ت\.?|ليرة\s*تركي(?:ة|ه)?)/i,
      /(USD|USDT|\$|SYP|TRY|TL|₺)\s*(\d[\d,]*(?:\.\d{1,4})?)/i,
      /(?:المبلغ|بمبلغ|بقيمة|مبلغ|قيمة|amount|received|استلام|استلمت|تحويل)\s*[:：]?\s*(?:USD|USDT|\$|SYP|TRY|TL|₺)?\s*(\d[\d,]*(?:\.\d{1,4})?)/i,
    ];
    for (const p of amountPatterns) {
      const m = normText.match(p);
      if (!m) continue;
      const numCandidate = /^\d/.test(m[1]) ? m[1] : m[2];
      const currCandidate = /^\d/.test(m[1]) ? m[2] : m[1];
      const parsed = numCandidate ? parseNumericAmountEdge(numCandidate) : null;
      if (parsed !== null) {
        if (txId && numCandidate.replace(/,/g, "") === txId.replace(/[^0-9]/g, "")) {
          continue;
        }
        amount = parsed;
        if (currCandidate) currency = detectCurrencyEdge(currCandidate);
        break;
      }
    }
  }

  if (!txId && normText) {
    const amtDigits = amount !== null ? String(Math.trunc(amount)) : "";
    const candidates = normText.match(/\b[A-Z]{0,4}\d{6,20}\b/gi) || [];
    for (const c of candidates) {
      const clean = c.trim();
      if (clean !== amtDigits && !/^09\d{8}$/.test(clean) && !/^9639\d{8}$/.test(clean)) {
        txId = clean;
        break;
      }
    }
  }

  if (amount === null || !Number.isFinite(amount) || amount <= 0) {
    return { ok: false as const, code: "MISSING_AMOUNT", error: "Could not extract a valid amount.", rawText: combinedRaw };
  }

  let normalizedTxId = normalizePaymentRef(txId);
  let matchMode: "TX_ID" | "AMOUNT_ONLY" = "TX_ID";
  const looksLikeIncomingCredit =
    /(وصلتك\s*حوالة|وصلتك\s*حواله|حوالة\s*جديدة|حواله\s*جديده|تم\s*استلام|استلمت|حوالة\s*واردة|حواله\s*وارده|تم\s*إيداع|تم\s*ايداع|received\s+)/i.test(normText);

  if (!normalizedTxId || normalizedTxId.length < 4 || normalizedTxId.length > 64) {
    if (looksLikeIncomingCredit) {
      const amtTag = String(amount).replace(/[^0-9]/g, "") || "0";
      const epochSec = Math.floor(Date.now() / 1000);
      const randHex = Math.random().toString(16).slice(2, 6).toUpperCase();
      normalizedTxId = `AMT${currency}${amtTag}T${epochSec}${randHex}`.slice(0, 60);
      txId = normalizedTxId;
      matchMode = "AMOUNT_ONLY";
    } else {
      return { ok: false as const, code: "MISSING_TRANSACTION_ID", error: "Could not extract a valid transaction_id.", rawText: combinedRaw };
    }
  }

  return {
    ok: true as const,
    data: {
      transactionId: txId.trim(),
      normalizedTxId,
      amount,
      currency,
      rawText: combinedRaw,
      sourceApp: matchMode === "AMOUNT_ONLY" ? `${sourceApp} (Amount-Only)` : sourceApp,
      matchMode,
    },
  };
}

function sanitizeDbUser(
  u: any,
  kycMeta?: { kycStatus: "NOT_SUBMITTED" | "PENDING" | "APPROVED" | "REJECTED"; kycRejectionReason: string | null }
) {
  const memo = u.transfer_memo_tag || generateTransferMemoTag(String(u.id));
  return {
    id: String(u.id),
    nameAr: String(u.name_ar || "عميل المنصة"),
    emailOrPhone: String(u.email),
    avatarUrl: u.avatar_url || undefined,
    role: String(u.role || "USER") as "ADMIN" | "MODERATOR" | "RESELLER" | "USER",
    isProtectedAdmin: Boolean(u.is_protected_admin || u.email === OWNER_ADMIN_EMAIL || u.role === "ADMIN"),
    resellerTier: u.reseller_tier || undefined,
    resellerDiscountPercent: Number(u.reseller_discount_percent || 0) || undefined,
    resellerApprovedAt: u.reseller_approved_at ? Number(u.reseller_approved_at) : undefined,
    transferMemoTag: memo,
    fraudScore: Number(u.fraud_score || 0),
    restrictedUntil: u.restricted_until ? Number(u.restricted_until) : null,
    restrictionReason: u.restriction_reason || null,
    authProvider: (u.auth_provider || "email") as "email" | "google",
    balanceUsd: Number(Number(u.balance_usd || 0).toFixed(2)),
    totalSpentUsd: Number(Number(u.total_spent_usd || 0).toFixed(2)),
    ordersCount: Number(u.orders_count || 0),
    isSuspended: Boolean(u.is_suspended),
    lastActiveAt: Number(u.last_active_at || Date.now()),
    kycStatus: kycMeta?.kycStatus || "NOT_SUBMITTED",
    kycRejectionReason: kycMeta?.kycRejectionReason ?? null,
  };
}

async function getAuthUserWithToken(
  req: Request,
  supabase: any
): Promise<{ user: any; token: string } | null> {
  const header = req.headers.get("authorization") || "";
  let token = "";
  let viaCookie = false;
  if (header.startsWith("Bearer ")) {
    const t = header.slice(7).trim();
    if (t && !t.startsWith("sb_publishable_") && !t.startsWith("eyJ")) {
      token = t;
    }
  }
  if (!token) {
    const cookies = parseCookiesEdge(req.headers.get("cookie"));
    const ct = cookies[SESSION_COOKIE_NAME];
    if (ct) {
      token = ct;
      viaCookie = true;
    }
  }
  if (!token) return null;

  const method = req.method.toUpperCase();
  if (viaCookie && !["GET", "HEAD", "OPTIONS"].includes(method)) {
    const hasCustomHeader = (req.headers.get("x-requested-with") || "").trim() === "alisim";
    const origin = (req.headers.get("origin") || "").trim();
    const isTrustedOrigin =
      origin.startsWith("https://") ||
      origin.startsWith("http://localhost") ||
      origin.startsWith("http://127.0.0.1");
    if (!hasCustomHeader && !isTrustedOrigin) return null;
  }

  const { data: sess } = await supabase
    .from("auth_sessions")
    .select("*")
    .eq("token", token)
    .maybeSingle();
  if (!sess) return null;
  if (Date.now() > Number(sess.expires_at)) {
    await supabase.from("auth_sessions").delete().eq("token", token);
    return null;
  }
  const { data: usr } = await supabase
    .from("auth_users")
    .select("*")
    .eq("id", sess.user_id)
    .maybeSingle();
  if (!usr) return null;
  const { data: w } = await supabase
    .from("user_wallets")
    .select("balance_usd")
    .eq("user_id", usr.id)
    .maybeSingle();
  if (w && w.balance_usd !== undefined) {
    usr.balance_usd = Number(w.balance_usd || 0);
  }
  return { user: usr, token };
}

async function getAuthUser(req: Request, supabase: any): Promise<any | null> {
  const res = await getAuthUserWithToken(req, supabase);
  return res?.user || null;
}

async function createSession(supabase: any, userId: string, role: string): Promise<string> {
  const token = randomHex(32);
  await supabase.from("auth_sessions").insert({
    token,
    user_id: userId,
    role,
    expires_at: Date.now() + MAX_SESSION_TTL_SEC * 1000,
  });
  return token;
}

async function insertActivityLog(
  supabase: any,
  eventType: string,
  titleAr: string,
  detailsAr: string,
  amountUsd = 0,
  netProfitUsd = 0
) {
  await supabase.from("activity_logs").insert({
    id: `act-${Date.now().toString(36)}-${randomHex(3)}`,
    event_type: eventType,
    title_ar: titleAr,
    details_ar: detailsAr,
    amount_usd: Number(amountUsd || 0),
    net_profit_usd: Number(netProfitUsd || 0),
    created_at: new Date().toISOString(),
  });
}

Deno.serve(async (req: Request) => {
  const reqCorsHeaders = buildCorsHeaders(req);
  const jsonResponse = (body: unknown, status = 200, extraHeaders?: Record<string, string>) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...reqCorsHeaders, "Content-Type": "application/json; charset=utf-8", ...extraHeaders },
    });

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: reqCorsHeaders });
  }

  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").trim();
  const serviceRoleKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const url = new URL(req.url);
  // Normalize path whether called as /functions/v1/api/bootstrap or /api/bootstrap
  let path = url.pathname
    .replace(/^\/functions\/v1\/api/, "/api")
    .replace(/^\/api\/api\//, "/api/")
    .replace(/\/+$/, "") || "/";
  if (!path.startsWith("/api")) {
    path = `/api${path.startsWith("/") ? "" : "/"}${path}`;
  }
  const method = req.method.toUpperCase();
  const stateSigningSecret = (Deno.env.get("OAUTH_STATE_SECRET") || serviceRoleKey).trim();

  let body: any = {};
  let rawBodyText = "";
  const reqContentType = req.headers.get("content-type") || "";
  if (["POST", "PATCH", "PUT"].includes(method)) {
    try {
      rawBodyText = await req.text();
      if (path === "/api/webhooks/syriatel") {
        body = parseMacroDroidBodyEdge(rawBodyText, reqContentType);
      } else if (rawBodyText.trim()) {
        body = JSON.parse(rawBodyText);
      }
    } catch {
      body = {};
    }
  }

  try {
    // ------------------------------------------------------------------------
    // 0. Dynamic PWA Brand Icon, Gateway Assets & Web App Manifest
    // ------------------------------------------------------------------------
    const publicAssetCorsHeaders: Record<string, string> = {
      "Access-Control-Allow-Origin": "*",
      "Cross-Origin-Resource-Policy": "cross-origin",
      "X-Content-Type-Options": "nosniff",
    };

    const gwAssetMatch = method === "GET" ? /^\/api\/gateway-asset\/([A-Za-z0-9._-]{1,80})\/(icon|qr)$/.exec(path) : null;
    if (gwAssetMatch) {
      const gwId = decodeURIComponent(gwAssetMatch[1]);
      const kind = gwAssetMatch[2] as "icon" | "qr";
      let gwMeta: Record<string, any>;
      if (cachedGatewayMeta && Date.now() - cachedGatewayMeta.timestamp < 5 * 60_000) {
        gwMeta = cachedGatewayMeta.data;
      } else {
        gwMeta = await getKvValue<Record<string, any>>(supabase, "payment_gateways_meta", {});
        cachedGatewayMeta = { timestamp: Date.now(), data: gwMeta && typeof gwMeta === "object" ? gwMeta : {} };
      }
      const entry = gwMeta[gwId] || gwMeta[gwId.toLowerCase()];
      const rawMedia = typeof (kind === "icon" ? entry?.iconUrl : entry?.qrImageUrl) === "string"
        ? String(kind === "icon" ? entry.iconUrl : entry.qrImageUrl).trim()
        : "";
      const dataUrlMatch = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(rawMedia);
      if (dataUrlMatch) {
        try {
          const mime = dataUrlMatch[1].toLowerCase() === "image/jpg" ? "image/jpeg" : dataUrlMatch[1].toLowerCase();
          const binaryStr = atob(dataUrlMatch[2].replace(/\s+/g, ""));
          const bytes = new Uint8Array(binaryStr.length);
          for (let i = 0; i < binaryStr.length; i += 1) bytes[i] = binaryStr.charCodeAt(i);
          if (bytes.length > 0 && bytes.length <= 4 * 1024 * 1024) {
            const hasVersion = Boolean(url.searchParams.get("v"));
            return new Response(bytes, {
              status: 200,
              headers: {
                ...publicAssetCorsHeaders,
                "Content-Type": mime,
                "Cache-Control": hasVersion ? "public, max-age=86400, immutable" : "public, max-age=600",
              },
            });
          }
        } catch {}
      }
      if (rawMedia.startsWith("https://") && isSafeExternalHttpsUrlEdge(rawMedia)) {
        return new Response(null, {
          status: 302,
          headers: { ...publicAssetCorsHeaders, Location: rawMedia, "Cache-Control": "public, max-age=600" },
        });
      }
      return new Response("Not Found", { status: 404, headers: publicAssetCorsHeaders });
    }

    // Hosted compressed Big-Picture images for Web Push notifications
    if (method === "GET" && path.startsWith("/api/push/image/")) {
      const rawId = path.slice("/api/push/image/".length).trim();
      if (!/^[a-z0-9_-]{8,48}$/.test(rawId)) {
        return new Response("Bad Request", { status: 400, headers: publicAssetCorsHeaders });
      }
      const media = await getKvValue<{ mime?: string; base64?: string } | null>(
        supabase,
        `push_media::${rawId}`,
        null
      );
      const allowedMimes = new Set(["image/webp", "image/jpeg", "image/png"]);
      if (!media || !media.base64 || !media.mime || !allowedMimes.has(media.mime)) {
        return new Response("Not Found", { status: 404, headers: publicAssetCorsHeaders });
      }
      try {
        const binaryStr = atob(media.base64.replace(/\s+/g, ""));
        const bytes = new Uint8Array(binaryStr.length);
        for (let i = 0; i < binaryStr.length; i += 1) bytes[i] = binaryStr.charCodeAt(i);
        if (bytes.length === 0 || bytes.length > 420 * 1024) {
          return new Response("Not Found", { status: 404, headers: publicAssetCorsHeaders });
        }
        return new Response(bytes, {
          status: 200,
          headers: {
            ...publicAssetCorsHeaders,
            "Content-Type": media.mime,
            "Cache-Control": "public, max-age=604800, immutable",
            "X-Content-Type-Options": "nosniff",
          },
        });
      } catch {
        return new Response("Not Found", { status: 404, headers: publicAssetCorsHeaders });
      }
    }

    if (method === "GET" && path === "/api/brand-icon.png") {
      const sizeParam = url.searchParams.get("size") || "512";
      let logo = "";
      if (cachedBrandLogo && Date.now() - cachedBrandLogo.timestamp < 60_000) {
        logo = cachedBrandLogo.logo;
      } else {
        const cfg = await getAppSettings(supabase);
        const cms = (cfg.cmsConfig && typeof cfg.cmsConfig === "object" ? cfg.cmsConfig : {}) as Record<string, any>;
        logo = typeof cms.siteLogoUrl === "string" ? cms.siteLogoUrl.trim() : "";
        cachedBrandLogo = { timestamp: Date.now(), logo };
      }

      const dataUrlMatch = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(logo);
      if (dataUrlMatch) {
        try {
          const mime = dataUrlMatch[1].toLowerCase() === "image/jpg" ? "image/jpeg" : dataUrlMatch[1].toLowerCase();
          const binaryStr = atob(dataUrlMatch[2].replace(/\s+/g, ""));
          const bytes = new Uint8Array(binaryStr.length);
          for (let i = 0; i < binaryStr.length; i += 1) bytes[i] = binaryStr.charCodeAt(i);
          if (bytes.length > 0 && bytes.length <= 4 * 1024 * 1024) {
            const hasVersion = Boolean(url.searchParams.get("v"));
            return new Response(bytes, {
              status: 200,
              headers: {
                ...publicAssetCorsHeaders,
                "Content-Type": mime,
                "Cache-Control": hasVersion ? "public, max-age=86400, immutable" : "public, max-age=300",
              },
            });
          }
        } catch {}
      }

      if (logo.startsWith("https://") && isSafeExternalHttpsUrlEdge(logo)) {
        return new Response(null, {
          status: 302,
          headers: { ...publicAssetCorsHeaders, Location: logo, "Cache-Control": "public, max-age=300" },
        });
      }

      const fallbackOrigin = url.searchParams.get("origin") || "https://3aali5m5-ux.github.io";
      const fallbackBase = url.searchParams.get("base") || "/alisim-platform/";
      const safeOrig = isSafeExternalHttpsUrlEdge(fallbackOrigin) ? new URL(fallbackOrigin).origin : "https://3aali5m5-ux.github.io";
      const safeBase = /^\/[A-Za-z0-9._\-/]*\/$/.test(fallbackBase) ? fallbackBase : "/";
      const fileName = sizeParam === "192" ? "pwa-192x192.png?v=6" : "pwa-512x512.png?v=6";
      return new Response(null, {
        status: 302,
        headers: { ...publicAssetCorsHeaders, Location: `${safeOrig}${safeBase}${fileName}`, "Cache-Control": "public, max-age=300" },
      });
    }

    if (method === "GET" && path === "/api/manifest.webmanifest") {
      const cfg = await getAppSettings(supabase);
      const cms = (cfg.cmsConfig && typeof cfg.cmsConfig === "object" ? cfg.cmsConfig : {}) as Record<string, any>;
      const platformName = (typeof cms.platformName === "string" && cms.platformName.trim() ? cms.platformName.trim() : "alisim").slice(0, 80);
      const appShortName = (typeof cms.appShortName === "string" && cms.appShortName.trim() ? cms.appShortName.trim() : platformName).slice(0, 32);
      const siteLogoUrl = typeof cms.siteLogoUrl === "string" ? cms.siteLogoUrl.trim() : "";

      const rawOrigin = String(url.searchParams.get("origin") || "").trim();
      const rawBase = String(url.searchParams.get("base") || "/").trim();
      let safeOrigin = "https://3aali5m5-ux.github.io";
      try {
        if (rawOrigin) {
          const parsed = new URL(rawOrigin);
          if (parsed.protocol === "https:" || parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") {
            safeOrigin = parsed.origin;
          }
        }
      } catch {}
      const safeBase = /^\/[A-Za-z0-9._\-/]*\/$/.test(rawBase) ? rawBase : "/";
      const startUrl = `${safeOrigin}${safeBase}`;
      const hasCustomLogo =
        siteLogoUrl.startsWith("data:image/") ||
        (siteLogoUrl.startsWith("https://") && isSafeExternalHttpsUrlEdge(siteLogoUrl));

      let logoHash = 0;
      const sig = `${platformName}|${appShortName}|${siteLogoUrl.slice(0, 80)}|${siteLogoUrl.length}`;
      for (let i = 0; i < sig.length; i += 1) {
        logoHash = (logoHash * 31 + sig.charCodeAt(i)) >>> 0;
      }
      const v = logoHash.toString(36);
      const selfApiBase = `${supabaseUrl}/functions/v1/api`;

      const icon192 = hasCustomLogo
        ? `${selfApiBase}/brand-icon.png?size=192&v=${v}`
        : `${startUrl}pwa-192x192.png?v=6`;
      const iconMaskable192 = hasCustomLogo
        ? `${selfApiBase}/brand-icon.png?size=192&maskable=1&v=${v}`
        : `${startUrl}pwa-maskable-192x192.png?v=6`;
      const icon512 = hasCustomLogo
        ? `${selfApiBase}/brand-icon.png?size=512&v=${v}`
        : `${startUrl}pwa-512x512.png?v=6`;
      const iconMaskable512 = hasCustomLogo
        ? `${selfApiBase}/brand-icon.png?size=512&maskable=1&v=${v}`
        : `${startUrl}pwa-maskable-512x512.png?v=6`;

      const manifest = {
        id: startUrl,
        name: `${platformName} — منصة الأرقام الافتراضية وشرائح eSIM`,
        short_name: appShortName || platformName || "alisim",
        description: `منصة ${platformName} الاحترافية لشرائح البيانات الإلكترونية eSIM وأرقام التفعيل الفورية SMS.`,
        theme_color: "#0A2458",
        background_color: "#0A2458",
        display: "standalone",
        orientation: "portrait",
        dir: "rtl",
        lang: "ar",
        start_url: startUrl,
        scope: startUrl,
        icons: [
          { src: icon192, sizes: "192x192", type: "image/png", purpose: "any" },
          { src: iconMaskable192, sizes: "192x192", type: "image/png", purpose: "maskable" },
          { src: icon512, sizes: "512x512", type: "image/png", purpose: "any" },
          { src: iconMaskable512, sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      };

      return new Response(JSON.stringify(manifest), {
        status: 200,
        headers: {
          ...reqCorsHeaders,
          "Content-Type": "application/manifest+json; charset=utf-8",
          "Cache-Control": "no-cache, max-age=0",
        },
      });
    }

    await ensureAdminSeeded(supabase);

    // ------------------------------------------------------------------------
    // 1. GET /api/bootstrap
    // ------------------------------------------------------------------------
    if (method === "GET" && path === "/api/bootstrap") {
      const authUser = await getAuthUser(req, supabase);
      const isStaff = Boolean(authUser && (authUser.role === "ADMIN" || authUser.role === "MODERATOR"));
      const selfApiBase = `${supabaseUrl}/functions/v1/api`;

      const [
        cfg,
        syncStatus,
        dynamicCountries,
        gwRes,
        ovrRes,
        customEsimRes,
        walletsRes,
        smsRes,
        esimRes,
        topupRes,
        actRes,
        lpaRes,
        favRes,
        authUsersRes,
        kycMap,
        userNotifications,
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
        getAppSettings(supabase),
        isStaff
          ? getProviderBalance()
          : Promise.resolve({ isLive: Boolean(Deno.env.get("GRIZZLY_API_KEY")?.trim()), balanceRub: null }),
        fetchDynamicCountries(supabase),
        supabase.from("payment_gateways").select("*").order("id", { ascending: true }),
        supabase.from("pricing_overrides").select("*").order("updated_at", { ascending: false }),
        supabase.from("esim_custom_catalog").select("*").order("updated_at", { ascending: false }),
        authUser
          ? supabase.from("user_wallets").select("*").order("updated_at", { ascending: false })
          : Promise.resolve({ data: [] }),
        authUser
          ? supabase.from("sms_activations_history").select("*").order("created_at", { ascending: false }).limit(100)
          : Promise.resolve({ data: [] }),
        authUser
          ? supabase.from("esim_orders").select("*").order("purchased_at", { ascending: false }).limit(100)
          : Promise.resolve({ data: [] }),
        authUser
          ? supabase.from("topup_requests").select("*").order("created_at", { ascending: false }).limit(200)
          : Promise.resolve({ data: [] }),
        isStaff
          ? supabase.from("activity_logs").select("*").order("created_at", { ascending: false }).limit(150)
          : Promise.resolve({ data: [] }),
        isStaff
          ? supabase.from("esim_lpa_inventory").select("*").order("added_at", { ascending: false }).limit(200)
          : Promise.resolve({ data: [] }),
        supabase.from("user_favorites").select("*").limit(1),
        isStaff
          ? supabase.from("auth_users").select("*").order("last_active_at", { ascending: false })
          : Promise.resolve({ data: [] }),
        isStaff ? loadKycMap(supabase) : Promise.resolve({}),
        authUser ? loadUserNotifications(supabase, String(authUser.id), String(authUser.role || "USER")) : Promise.resolve([]),
        cachedGatewayMeta && Date.now() - cachedGatewayMeta.timestamp < 5 * 60_000
          ? Promise.resolve(cachedGatewayMeta.data)
          : getKvValue<Record<string, any>>(supabase, "payment_gateways_meta", {}).then((m) => {
              const obj = m && typeof m === "object" ? m : {};
              cachedGatewayMeta = { timestamp: Date.now(), data: obj };
              return obj;
            }),
        authUser ? getKvValue<Record<string, string>>(supabase, "sms_order_owners", {}) : Promise.resolve({}),
        authUser ? getKvValue<Record<string, string>>(supabase, "esim_order_owners", {}) : Promise.resolve({}),
        authUser
          ? getKvValue<Record<string, { canGetAnotherSms?: boolean; cancelAvailableAt?: number; cancelLockSec?: number }>>(
              supabase,
              "sms_order_meta",
              {}
            )
          : Promise.resolve({}),
        authUser ? getKvValue<Record<string, EdgeEsimOrderMeta>>(supabase, "esim_order_meta", {}) : Promise.resolve({}),
        loadGrizzlyEsimSession(supabase),
        loadDigitalProviders(supabase),
        loadDigitalStoreConfig(supabase),
        authUser ? loadDigitalOrders(supabase) : Promise.resolve([]),
        loadDigitalCustomSections(supabase),
      ]);

      const gatewayRows = gwRes.data || [];
      const gwMetaObj = gatewayMetaMap && typeof gatewayMetaMap === "object" ? gatewayMetaMap : {};
      let binancePayId = "";
      let binanceUsdtTrc20 = "";
      let binanceUsdtBep20 = "";
      let shamcashWalletAddress = cfg.shamcashWalletAddress;
      let shamcashAccountHolder = cfg.shamcashAccountHolder;
      let syriatelMerchantCode = cfg.syriatelMerchantCode;
      let syriatelMerchantName = cfg.syriatelMerchantName;

      const paymentGateways = gatewayRows.map((g: any) => {
        const code = String(g.code || "").toLowerCase();
        const isAuto = code === "binance" || code === "usdt_trc20" || code === "usdt_bep20";
        const meta = gwMetaObj[String(g.id)] || gwMetaObj[code] || {};
        const addr = String(g.account_address || "").trim();
        if (code === "binance") binancePayId = addr;
        if (code === "usdt_trc20") binanceUsdtTrc20 = addr;
        if (code === "usdt_bep20") binanceUsdtBep20 = addr;
        if (code === "shamcash") {
          shamcashWalletAddress = addr;
          if (g.account_holder !== undefined) shamcashAccountHolder = String(g.account_holder || "");
        }
        if (code === "syriatel") {
          syriatelMerchantCode = addr;
          if (g.account_holder !== undefined) syriatelMerchantName = String(g.account_holder || "");
        }
        const rawIcon = typeof meta.iconUrl === "string" ? meta.iconUrl.trim() : "";
        const rawQr = typeof meta.qrImageUrl === "string" ? meta.qrImageUrl.trim() : "";
        const servedIconUrl = rawIcon.startsWith("data:image/")
          ? `${selfApiBase}/gateway-asset/${encodeURIComponent(String(g.id))}/icon?v=${fastAssetHash(rawIcon)}`
          : rawIcon || undefined;
        const servedQrUrl = rawQr.startsWith("data:image/")
          ? `${selfApiBase}/gateway-asset/${encodeURIComponent(String(g.id))}/qr?v=${fastAssetHash(rawQr)}`
          : rawQr || undefined;

        return {
          id: String(g.id),
          code: String(g.code),
          nameAr: String(g.name_ar || g.code),
          accountAddress: String(g.account_address || ""),
          accountHolder: String(g.account_holder || ""),
          qrCodeText: String(g.qr_code_text || g.account_address || ""),
          iconUrl: servedIconUrl,
          qrImageUrl: servedQrUrl,
          minTopUpAmount: Number(g.min_topup_amount || 1),
          currency: (g.currency || "USD") as "USD" | "USDT" | "SYP" | "TRY",
          isEnabled: g.is_enabled !== false,
          isAutomated: typeof meta.isAutomated === "boolean" ? meta.isAutomated : isAuto,
          showInstantBadge: typeof meta.showInstantBadge === "boolean" ? meta.showInstantBadge : isAuto,
          showVerificationBadge:
            typeof meta.showVerificationBadge === "boolean" ? meta.showVerificationBadge : false,
          allowReceiptUpload:
            typeof meta.allowReceiptUpload === "boolean" ? meta.allowReceiptUpload : !isAuto,
          requireReceiptUpload:
            typeof meta.requireReceiptUpload === "boolean" ? meta.requireReceiptUpload : !isAuto,
          customFields: Array.isArray(meta.customFields) ? meta.customFields : undefined,
          instructionsAr: String(g.instructions_ar || ""),
        };
      });

      const pricingOverrides = (ovrRes.data || []).map((r: any) => ({
        id: String(r.id),
        targetType: r.target_type === "country" ? "country" : "service",
        targetCode: String(r.target_code),
        targetNameAr: String(r.target_name_ar || r.target_code),
        customMarkupPercent: r.custom_markup_percent != null ? Number(r.custom_markup_percent) : undefined,
        fixedPriceUsd: r.fixed_price_usd != null ? Number(r.fixed_price_usd) : undefined,
        isHidden: Boolean(r.is_hidden),
      }));

      const customESimPlans = (customEsimRes.data || [])
        .filter((r: any) => r.is_available !== false)
        .map((r: any) => {
          const baseCostUsd = Number(r.base_cost_usd || 0);
          const finalPriceUsd = Number((baseCostUsd * (1 + cfg.esimMarkupPercent / 100)).toFixed(2));
          const payload = (r.payload && typeof r.payload === "object" ? r.payload : {}) as Record<string, any>;
          return {
            ...payload,
            id: String(r.id),
            countryNameAr: String(r.country_name_ar || ""),
            countryNameEn: String(payload.countryNameEn || r.country_name_ar || ""),
            iso2: String(r.iso2 || "un").toLowerCase(),
            region: (r.region || "local") as "local" | "regional" | "global",
            dataLabelAr: String(r.data_label_ar || ""),
            dataAmountGb: payload.dataAmountGb ?? 1,
            validityDays: Number(r.validity_days || 30),
            networkType: String(r.network_type || "5G"),
            baseCostUsd,
            finalPriceUsd,
            finalPriceSyp: Math.ceil((finalPriceUsd * cfg.usdToSypRate) / 500) * 500,
            isLiveGrizzlyCatalog: false,
          };
        });

      const walletRows = walletsRes.data || [];
      const authUserRows = authUsersRes.data || [];
      let liveWalletUsd = 0;
      if (authUser) {
        const matched = walletRows.find(
          (w: any) =>
            String(w.user_id) === String(authUser.id) ||
            (w.email_or_phone && String(w.email_or_phone).toLowerCase() === String(authUser.email).toLowerCase())
        );
        liveWalletUsd = matched
          ? Number(Number(matched.balance_usd ?? authUser.balance_usd ?? 0).toFixed(2))
          : Number(Number(authUser.balance_usd || 0).toFixed(2));
      }

      const managedUsersMap = new Map<string, any>();
      if (isStaff) {
        for (const u of authUserRows) {
          const w = walletRows.find(
            (wr: any) =>
              String(wr.user_id) === String(u.id) ||
              (wr.email_or_phone && String(wr.email_or_phone).toLowerCase() === String(u.email).toLowerCase())
          );
          const bal = w && w.balance_usd !== undefined ? Number(w.balance_usd) : Number(u.balance_usd || 0);
          const sanitized = sanitizeDbUser({ ...u, balance_usd: bal }, getKycForUser(kycMap, String(u.id)));
          managedUsersMap.set(String(u.id), {
            ...sanitized,
            isCurrentSession: Boolean(authUser && String(u.id) === String(authUser.id)),
          });
        }
        for (const w of walletRows) {
          const uid = String(w.user_id);
          if (!managedUsersMap.has(uid)) {
            const kycMeta = getKycForUser(kycMap, uid);
            managedUsersMap.set(uid, {
              id: uid,
              nameAr: String(w.user_name_ar || "عميل المنصة"),
              emailOrPhone: String(w.email_or_phone || uid),
              balanceUsd: Number(Number(w.balance_usd || 0).toFixed(2)),
              totalSpentUsd: Number(Number(w.total_spent_usd || 0).toFixed(2)),
              ordersCount: Number(w.orders_count || 0),
              role: ["ADMIN", "MODERATOR", "RESELLER", "USER"].includes(String(w.role).toUpperCase())
                ? String(w.role).toUpperCase()
                : "USER",
              isProtectedAdmin: String(w.role).toUpperCase() === "ADMIN" || String(w.email_or_phone).toLowerCase() === OWNER_ADMIN_EMAIL,
              vipDiscountPercent: Number(w.vip_discount_percent || 0),
              isCurrentSession: Boolean(authUser && uid === String(authUser.id)),
              lastActiveAt: w.updated_at ? new Date(w.updated_at).getTime() : Date.now(),
              kycStatus: kycMeta.kycStatus,
              kycRejectionReason: kycMeta.kycRejectionReason,
            });
          }
        }
      }
      const managedUsers = Array.from(managedUsersMap.values());

      const smsOwners = smsOrderOwnersMap && typeof smsOrderOwnersMap === "object" ? smsOrderOwnersMap : {};
      const esimOwners = esimOrderOwnersMap && typeof esimOrderOwnersMap === "object" ? esimOrderOwnersMap : {};
      const smsMetaObj: Record<
        string,
        {
          canGetAnotherSms?: boolean;
          cancelAvailableAt?: number;
          upstreamDeniedUntil?: number;
          cancelLockedByParent?: boolean;
          cancelLockSec?: number;
          smsHistory?: EdgeSmsHistoryItem[];
        }
      > = smsOrderMetaMap && typeof smsOrderMetaMap === "object" ? smsOrderMetaMap : {};

      const activeSmsOrders = !authUser
        ? []
        : (smsRes.data || [])
            .filter((s: any) => {
              if (isStaff) return true;
              const ownerId = smsOwners[String(s.id)] || s.user_id || "";
              return Boolean(ownerId && String(ownerId) === String(authUser.id));
            })
            .map((s: any) => {
              const sid = String(s.id);
              const createdAtMs = s.created_at ? new Date(s.created_at).getTime() : Date.now();
              const minCancelAt = createdAtMs + MIN_SMS_CANCEL_LOCK_SEC * 1000 + 3_000;
              const savedMeta = smsMetaObj[sid];
              const cancelAvailableAt = Math.max(
                Number(savedMeta?.cancelAvailableAt || 0),
                Number(savedMeta?.upstreamDeniedUntil || 0),
                minCancelAt
              );
              const merged = appendUniqueSmsHistoryEdge(
                savedMeta?.smsHistory,
                String(s.sms_code || ""),
                String(s.full_sms_text || ""),
                createdAtMs
              );
              return {
                id: sid,
                userId: smsOwners[sid] || undefined,
                activationId: String(s.activation_id),
                serviceCode: String(s.service_code),
                serviceNameAr: String(s.service_name_ar),
                countryId: String(s.country_id),
                countryNameAr: String(s.country_name_ar),
                iso2: String(s.iso2 || "un"),
                phoneNumber: String(s.phone_number),
                priceUsd: Number(s.price_usd || 0),
                priceSyp: Number(s.price_syp || 0),
                canGetAnotherSms: savedMeta?.canGetAnotherSms === true,
                status: String(s.status || "WAITING_SMS"),
                smsCode: s.sms_code || null,
                fullSmsText: s.full_sms_text || null,
                smsHistory: merged.history,
                createdAt: createdAtMs,
                expiresAt: s.expires_at ? new Date(s.expires_at).getTime() : Date.now(),
                cancelLockSec: Math.max(
                  MIN_SMS_CANCEL_LOCK_SEC,
                  Number(savedMeta?.cancelLockSec || 0) || Math.round((cancelAvailableAt - createdAtMs) / 1000)
                ),
                cancelAvailableAt,
                cancelLockedByParent: Boolean(savedMeta?.cancelLockedByParent),
                isLiveApi: true,
              };
            });

      const esimMetaObj: Record<string, EdgeEsimOrderMeta> =
        esimOrderMetaMap && typeof esimOrderMetaMap === "object" ? esimOrderMetaMap : {};
      const activeESimOrders = !authUser
        ? []
        : (esimRes.data || [])
            .filter((e: any) => {
              if (isStaff) return true;
              const ownerId = esimOwners[String(e.id)] || e.user_id || "";
              return Boolean(ownerId && String(ownerId) === String(authUser.id));
            })
            .map((e: any) => {
              const meta = esimMetaObj[String(e.id)];
              return {
                id: String(e.id),
                userId: esimOwners[String(e.id)] || undefined,
                iccid: String(e.iccid),
                planId: String(e.plan_id),
                countryNameAr: String(e.country_name_ar),
                iso2: String(e.iso2 || "un"),
                dataLabelAr: String(e.data_label_ar),
                validityDays: Number(e.validity_days || 7),
                networkType: String(e.network_type || "5G"),
                smdpAddress: String(e.smdp_address),
                activationCode: String(e.activation_code),
                lpaString: String(e.lpa_string),
                status: String(e.status || "READY_TO_INSTALL"),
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

      if (activeESimOrders.some((o: any) => o.status === "PENDING_PROVISIONING") && grizzlyEsimSession) {
        runInEdgeBackground(runEdgeBackgroundEsimWatchLoop(supabase, supabaseUrl, serviceRoleKey));
      }
      if (
        (digitalOrdersRaw || []).some(
          (o: any) =>
            o?.status === "PENDING_DELIVERY" &&
            o?.deliveryMode !== "manual" &&
            o?.providerId !== "manual_store"
        )
      ) {
        runInEdgeBackground(runEdgeBackgroundDigitalWatchLoop(supabase, supabaseUrl, serviceRoleKey));
      }

      const topUpRequests = (topupRes.data || [])
        .filter((t: any) => isStaff || (authUser && String(t.user_id) === String(authUser.id)))
        .map((t: any) => ({
          id: String(t.id),
          userId: String(t.user_id),
          userNameAr: String(t.user_name_ar || "عميل المنصة"),
          gatewayId: String(t.gateway_id),
          gatewayNameAr: String(t.gateway_name_ar || t.gateway_id),
          referenceId: String(t.reference_id),
          amountOriginal: Number(t.amount_original || 0),
          currencyOriginal: (t.currency_original || "USD") as "USD" | "USDT" | "SYP" | "TRY",
          equivalentUsd: Number(t.equivalent_usd || 0),
          equivalentSyp: Number(t.equivalent_syp || 0),
          status: (t.status || "PENDING") as "PENDING" | "APPROVED" | "REJECTED",
          rejectionReason: t.rejection_reason || undefined,
          createdAt: t.created_at ? new Date(t.created_at).getTime() : Date.now(),
          processedAt: t.processed_at ? new Date(t.processed_at).getTime() : undefined,
        }));

      const paymentHistory = topUpRequests
        .filter((t: any) => t.status === "APPROVED")
        .map((t: any) => ({
          id: t.id,
          gateway: t.gatewayId,
          gatewayLabelAr: t.gatewayNameAr,
          referenceId: t.referenceId,
          amountOriginal: t.amountOriginal,
          currencyOriginal: t.currencyOriginal,
          creditedUsd: t.equivalentUsd,
          creditedSyp: t.equivalentSyp,
          status: "VERIFIED",
          createdAt: t.processedAt || t.createdAt,
        }));

      const activityLogs = (actRes.data || []).map((a: any) => ({
        id: String(a.id),
        type: String(a.event_type || "ADMIN_UPDATE"),
        titleAr: String(a.title_ar || ""),
        detailsAr: String(a.details_ar || ""),
        amountUsd: Number(a.amount_usd || 0),
        netProfitUsd: Number(a.net_profit_usd || 0),
        createdAt: a.created_at ? new Date(a.created_at).getTime() : Date.now(),
      }));

      const lpaInventory = (lpaRes.data || []).map((l: any) => ({
        id: String(l.id),
        planId: String(l.plan_id),
        countryNameAr: String(l.country_name_ar),
        iso2: String(l.iso2 || "un"),
        dataLabelAr: String(l.data_label_ar),
        smdpAddress: String(l.smdp_address),
        activationCode: String(l.activation_code),
        lpaString: String(l.lpa_string),
        iccid: String(l.iccid),
        isUsed: Boolean(l.is_used),
        assignedOrderId: l.assigned_order_id || undefined,
        addedAt: l.added_at ? new Date(l.added_at).getTime() : Date.now(),
      }));

      const fav = (favRes.data || [])[0] || null;
      const balanceUsd =
        syncStatus.balanceRub !== null
          ? Number(syncStatus.balanceRub.toFixed(2))
          : null;

      const servedCmsConfig =
        cfg.cmsConfig && typeof cfg.cmsConfig === "object"
          ? {
              ...cfg.cmsConfig,
              siteLogoUrl:
                typeof cfg.cmsConfig.siteLogoUrl === "string" &&
                cfg.cmsConfig.siteLogoUrl.trim().startsWith("data:image/")
                  ? `${selfApiBase}/brand-icon.png?size=512&v=${fastAssetHash(cfg.cmsConfig.siteLogoUrl.trim())}`
                  : cfg.cmsConfig.siteLogoUrl,
            }
          : cfg.cmsConfig;

      return jsonResponse({
        walletUsd: liveWalletUsd,
        walletSyp: Math.round(liveWalletUsd * cfg.usdToSypRate),
        countries: dynamicCountries,
        cmsConfig: servedCmsConfig,
        paymentGateways,
        pricingOverrides,
        customESimPlans,
        topUpRequests,
        managedUsers,
        activityLogs,
        lpaInventory,
        pinnedCountries: Array.isArray(fav?.pinned_countries) ? fav.pinned_countries : [],
        pinnedServices: Array.isArray(fav?.pinned_services) ? fav.pinned_services : [],
        settings: {
          hasApiKey: Boolean(Deno.env.get("GRIZZLY_API_KEY")),
          maskedApiKey: maskKey(Deno.env.get("GRIZZLY_API_KEY")),
          hasSyriaTodayKey: Boolean(Deno.env.get("SYRIA_TODAY_API_KEY")),
          isLiveMode: syncStatus.isLive,
          apiStatusError: syncStatus.error || null,
          providerBalanceRub: syncStatus.balanceRub,
          providerBalanceUsd: balanceUsd,
          staticCryptoWalletTrx: null,
          lastSyncAt: Date.now(),
          smsMarkupPercent: cfg.smsMarkupPercent,
          esimMarkupPercent: cfg.esimMarkupPercent,
          usdToSypRate: cfg.usdToSypRate,
          usdToTryRate: cfg.usdToTryRate,
          rubToUsdRate: cfg.rubToUsdRate,
          syriatelMerchantCode,
          syriatelMerchantName,
          shamcashWalletAddress,
          shamcashAccountHolder,
          binancePayId,
          binanceUsdtTrc20,
          binanceUsdtBep20,
          hasBinanceApiKeys: Boolean(Deno.env.get("BINANCE_API_KEY") && Deno.env.get("BINANCE_API_SECRET")),
          hasGoogleOAuth: Boolean(Deno.env.get("GOOGLE_CLIENT_ID") && Deno.env.get("GOOGLE_CLIENT_SECRET")),
          hasSupabaseConfig: true,
          supabaseTablesReady: true,
          supabaseStatusMessage: "متصل بقاعدة البيانات السحابية وجميع الجداول جاهزة ✓",
          autoVerifyPayments: true,
          lowProviderBalanceThresholdUsd: 10,
          isProviderBalanceLow: balanceUsd !== null && balanceUsd < 10,
          hasGrizzlyEsimSession: Boolean(grizzlyEsimSession && (grizzlyEsimSession.accessToken || grizzlyEsimSession.refreshToken)),
          grizzlyEsimSessionMode:
            grizzlyEsimSession && grizzlyEsimSession.refreshToken
              ? "AUTO_REFRESH"
              : grizzlyEsimSession && grizzlyEsimSession.accessToken
              ? "TOKEN_ONLY"
              : "DISCONNECTED",
          grizzlyEsimLastError: isStaff ? grizzlyEsimSession?.lastError || null : null,
          grizzlyEsimLastSyncAt: isStaff ? grizzlyEsimSession?.lastSyncAt || null : null,
          grizzlyEsimAccountLabel: isStaff ? grizzlyEsimSession?.accountLabel || null : null,
          grizzlyEsimBalanceUsd: isStaff ? grizzlyEsimSession?.balanceUsd ?? null : null,
        },
        activeSmsOrders,
        activeESimOrders,
        activeDigitalOrders: !authUser
          ? []
          : (digitalOrdersRaw || [])
              .filter((o: any) => isStaff || String(o?.userId || "") === String(authUser.id))
              .map((o: any) => {
                if (isStaff) return o;
                const { providerName: _omit, ...safeOrder } = o;
                return safeOrder;
              }),
        digitalStoreConfig,
        digitalCustomSections: (digitalCustomSectionsRaw || []).filter((s) => s.isEnabled !== false),
        ...(isStaff
          ? { digitalProviders: (digitalProvidersRaw || []).map(toDigitalProviderView) }
          : {}),
        paymentHistory,
        notifications: userNotifications,
        serverNowMs: Date.now(),
      });
    }

    // ------------------------------------------------------------------------
    // 2. SMS CATALOG, BUY, POLL, SET-STATUS, SYNC-ACTIVE, GUIDES, DOCS-TESTER
    // ------------------------------------------------------------------------
    if (method === "GET" && path === "/api/grizzly/sms/countries") {
      const list = await fetchDynamicCountries(supabase);
      return jsonResponse({ countries: list, total: list.length });
    }

    if (method === "GET" && path === "/api/grizzly/sms/catalog") {
      const countryId = String(url.searchParams.get("country") || "16");
      const queryCountry = countryId === "any" ? "0" : countryId;

      const fetchCountryPricesFast = async (): Promise<Record<
        string,
        { cost: number; count: number; rawTiers?: { providerId: string; count: number; priceRub: number }[] }
      > | null> => {
        const cachedPrices = cachedPricesV3ByCountry.get(queryCountry);
        if (cachedPrices && Date.now() - cachedPrices.timestamp < 25_000) {
          return cachedPrices.data;
        }
        try {
          const raw = await callGrizzlyApi({ action: "getPricesV3", country: queryCountry }, 6500);
          const parsed = JSON.parse(raw);
          const countryMap = parsed[queryCountry] || parsed;
          if (countryMap && typeof countryMap === "object") {
            const out: Record<
              string,
              { cost: number; count: number; rawTiers?: { providerId: string; count: number; priceRub: number }[] }
            > = {};
            for (const [serviceCode, val] of Object.entries(countryMap)) {
              if (val && typeof val === "object") {
                const vObj = val as any;
                const cost = Number(vObj.price ?? vObj.cost ?? 0);
                const count = Number(vObj.count ?? 0);
                const byPrice = new Map<number, { providerIds: string[]; count: number; priceRub: number }>();
                const basePriceKey = Number(cost.toFixed(4));
                if (basePriceKey > 0) {
                  byPrice.set(basePriceKey, {
                    providerIds: ["direct"],
                    count,
                    priceRub: basePriceKey,
                  });
                }
                if (vObj.providers && typeof vObj.providers === "object") {
                  for (const [, pData] of Object.entries(vObj.providers)) {
                    const pd = pData as any;
                    const pPrices = Array.isArray(pd.price) ? pd.price.map(Number) : [Number(pd.price || cost)];
                    const pCount = Number(pd.count || 0);
                    if (pCount <= 0) continue;
                    for (const pr of pPrices) {
                      if (pr > 0 && (cost <= 0 || pr >= cost * 0.995)) {
                        const priceKey = Number(pr.toFixed(4));
                        const existing = byPrice.get(priceKey);
                        if (!existing) {
                          byPrice.set(priceKey, {
                            providerIds: ["direct"],
                            count: pCount,
                            priceRub: priceKey,
                          });
                        } else if (existing.providerIds[0] !== "direct") {
                          existing.count += pCount;
                        }
                      }
                    }
                  }
                }
                const rawTiers = Array.from(byPrice.values())
                  .sort((a, b) => a.priceRub - b.priceRub)
                  .map((item) => ({
                    providerId: "direct",
                    count: item.count > 0 ? item.count : count,
                    priceRub: item.priceRub,
                  }));
                if (cost > 0 && count > 0) {
                  out[serviceCode] = { cost, count, rawTiers };
                }
              }
            }
            if (Object.keys(out).length > 0) {
              cachedPricesV3ByCountry.set(queryCountry, { timestamp: Date.now(), data: out });
              return out;
            }
          }
        } catch {
          try {
            const raw = await callGrizzlyApi({ action: "getPrices", country: queryCountry }, 5500);
            const parsed = JSON.parse(raw);
            const countryMap = parsed[queryCountry] || parsed;
            if (countryMap && typeof countryMap === "object") {
              const out: Record<
                string,
                { cost: number; count: number; rawTiers?: { providerId: string; count: number; priceRub: number }[] }
              > = {};
              for (const [serviceCode, val] of Object.entries(countryMap)) {
                if (val && typeof val === "object") {
                  const vObj = val as any;
                  const cost = Number(vObj.cost ?? 0);
                  const count = Number(vObj.count ?? 0);
                  if (cost > 0 && count > 0) out[serviceCode] = { cost, count };
                }
              }
              if (Object.keys(out).length > 0) {
                cachedPricesV3ByCountry.set(queryCountry, { timestamp: Date.now(), data: out });
                return out;
              }
            }
          } catch {}
        }
        return cachedPricesV3ByCountry.get(queryCountry)?.data || null;
      };

      const [cfg, authUser, liveServicesMap, pricingRowsRes, livePricesObj] = await Promise.all([
        getAppSettings(supabase),
        getAuthUser(req, supabase),
        fetchLiveGrizzlyServicesMap(supabase),
        supabase.from("pricing_overrides").select("*"),
        fetchCountryPricesFast(),
      ]);
      const resellerPct =
        authUser && authUser.role === "RESELLER"
          ? Math.max(0, Math.min(40, Number(authUser.reseller_discount_percent || 10)))
          : 0;

      if (!livePricesObj || Object.keys(livePricesObj).length === 0) {
        return jsonResponse({
          countryId,
          sourceMode: "LIVE_GRIZZLY_API",
          services: [],
          error: "لا تتوفر أرقام حية لهذه الدولة في الوقت الحالي.",
        });
      }

      const pricingRows = Array.isArray(pricingRowsRes.data) ? pricingRowsRes.data : [];
      const countryRule = pricingRows.find(
        (r: any) => r.target_type === "country" && String(r.target_code) === String(countryId)
      );
      const resellerFactor = 1 - resellerPct / 100;

      const allCodes = Object.keys(livePricesObj)
        .filter((code) => {
          const svcRule = pricingRows.find(
            (r: any) => r.target_type === "service" && String(r.target_code).toLowerCase() === code.toLowerCase()
          );
          return !svcRule?.is_hidden && !countryRule?.is_hidden;
        })
        .sort((a, b) => {
          const rankA = liveServicesMap.get(a)?.rank ?? 999999;
          const rankB = liveServicesMap.get(b)?.rank ?? 999999;
          return rankA - rankB;
        });

      // Read already-cached real GrizzlySMS delivery rates synchronously (0ms) and warm missing ones in background without blocking!
      const priorityForDelivery = allCodes
        .filter((code) => {
          const m = liveServicesMap.get(code);
          return Boolean(m?.grizzlyInternalId && livePricesObj[code]?.count > 0);
        })
        .slice(0, 15);

      const deliveryByServiceCode = new Map<string, GrizzlyCountryDeliveryEntry | undefined>();
      const missingInternalIds: number[] = [];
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
          missingInternalIds.push(internalId);
        }
      }
      if (missingInternalIds.length > 0) {
        runInEdgeBackground(
          Promise.allSettled(missingInternalIds.map((id) => fetchGrizzlyDeliveryByServiceId(id)))
        );
      }

      const services = allCodes.map((code) => {
        const meta = liveServicesMap.get(code) || {
          code,
          grizzlyInternalId: undefined,
          nameAr: code.toUpperCase(),
          nameEn: code.toUpperCase(),
          nameTr: code.toUpperCase(),
          iconUrl: undefined,
          category: "other" as const,
          rank: 999999,
        };
        const svcRule = pricingRows.find(
          (r: any) => r.target_type === "service" && String(r.target_code).toLowerCase() === code.toLowerCase()
        );
        const liveItem = livePricesObj![code];
        const realDeliveryEntry = deliveryByServiceCode.get(code);

        const calcTier = (
          rawCostUsd: number,
          providerId: string,
          labelAr: string,
          deliveryRate: number | null,
          tierCount: number
        ) => {
          const bUsd = Number(rawCostUsd.toFixed(4));
          let rawFinalUsd = bUsd * (1 + cfg.smsMarkupPercent / 100);
          if (svcRule && svcRule.fixed_price_usd != null && Number(svcRule.fixed_price_usd) > 0) {
            rawFinalUsd = Number(svcRule.fixed_price_usd);
          } else if (svcRule && svcRule.custom_markup_percent != null) {
            rawFinalUsd = bUsd * (1 + Number(svcRule.custom_markup_percent) / 100);
          } else if (countryRule && countryRule.fixed_price_usd != null && Number(countryRule.fixed_price_usd) > 0) {
            rawFinalUsd = Number(countryRule.fixed_price_usd);
          } else if (countryRule && countryRule.custom_markup_percent != null) {
            rawFinalUsd = bUsd * (1 + Number(countryRule.custom_markup_percent) / 100);
          }
          rawFinalUsd = rawFinalUsd * resellerFactor;
          const fUsd = Number(Math.max(0.01, rawFinalUsd).toFixed(rawFinalUsd > 0 && rawFinalUsd < 0.1 ? 3 : 2));
          const fSyp = Math.ceil((fUsd * cfg.usdToSypRate) / 100) * 100;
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
          const byFinalUsd = new Map<number, ReturnType<typeof calcTier>>();
          for (const t of sorted) {
            const matchedRate = matchRealGrizzlyTierDelivery(realDeliveryEntry, t.providerId, t.priceRub);
            const c = calcTier(t.priceRub, t.providerId, "", matchedRate, t.count || liveItem.count);
            const existing = byFinalUsd.get(c.finalPriceUsd);
            if (existing) {
              existing.count += c.count;
              if (c.providerId !== "direct" && !existing.providerId.split(",").includes(c.providerId)) {
                existing.providerId = existing.providerId === "direct" ? c.providerId : `${existing.providerId},${c.providerId}`;
              }
              if (c.deliveryRate !== null && (existing.deliveryRate === null || c.deliveryRate > existing.deliveryRate)) {
                existing.deliveryRate = c.deliveryRate;
              }
            } else {
              byFinalUsd.set(c.finalPriceUsd, c);
            }
          }
          const deduped = Array.from(byFinalUsd.values()).sort((a, b) => a.finalPriceUsd - b.finalPriceUsd);
          priceTiers = deduped.map((t, idx) => {
            const label =
              idx === 0
                ? "الفئة السعرية 1 (السعر الأدنى)"
                : idx === deduped.length - 1 && deduped.length >= 2
                ? `الفئة السعرية ${idx + 1} (أعلى أولوية ووصول فوري)`
                : `الفئة السعرية ${idx + 1}`;
            return {
              ...t,
              providerLabelAr: label,
            };
          });
        } else {
          const singleRate = matchRealGrizzlyTierDelivery(realDeliveryEntry, "direct", liveItem.cost);
          priceTiers = [calcTier(liveItem.cost, "direct", "الفئة السعرية 1 (السعر المباشر)", singleRate, liveItem.count)];
        }

        const lowest = priceTiers[0];
        const tierRealRates = priceTiers
          .map((t) => t.deliveryRate)
          .filter((r): r is number => typeof r === "number" && r > 0);
        const authenticRate =
          tierRealRates.length > 0
            ? Math.max(...tierRealRates)
            : realDeliveryEntry?.bestDelivery ?? null;
        const authenticBadge: "excellent" | "good" | "moderate" | undefined =
          authenticRate === null
            ? undefined
            : authenticRate >= 40
            ? "excellent"
            : authenticRate >= 15
            ? "good"
            : "moderate";

        return {
          code,
          nameAr: meta.nameAr,
          nameEn: meta.nameEn,
          nameTr: meta.nameTr,
          iconUrl: meta.iconUrl,
          category: meta.category,
          count: liveItem.count,
          baseCostRub: lowest.baseCostRub,
          baseCostUsd: lowest.baseCostUsd,
          finalPriceUsd: lowest.finalPriceUsd,
          finalPriceSyp: lowest.finalPriceSyp,
          priceTiers,
          successRate: authenticRate,
          successBadge: authenticBadge,
          successSampleCount: 0,
          deliverySource: "LIVE_GRIZZLY_API" as const,
        };
      });

      return jsonResponse({
        countryId,
        sourceMode: "LIVE_GRIZZLY_API",
        resellerDiscountPercent: resellerPct || undefined,
        services,
      });
    }

    if (method === "GET" && path === "/api/grizzly/service-delivery") {
      const countryId = String(url.searchParams.get("countryId") || "").trim();
      const serviceCode = String(url.searchParams.get("serviceCode") || "").trim();
      if (!countryId || !serviceCode) {
        return jsonResponse({ error: "countryId and serviceCode are required" }, 400);
      }
      const liveServicesMap = await fetchLiveGrizzlyServicesMap();
      const meta = liveServicesMap.get(serviceCode);
      if (!meta?.grizzlyInternalId) {
        return jsonResponse({ countryId, serviceCode, successRate: null, tiers: [] });
      }
      const byCountry = await fetchGrizzlyDeliveryByServiceId(meta.grizzlyInternalId);
      const entry = byCountry.get(countryId);
      return jsonResponse({
        countryId,
        serviceCode,
        successRate: entry?.bestDelivery ?? null,
        countryDelivery: entry?.countryDelivery ?? null,
        tiers: entry?.tiers || [],
      });
    }

    if (method === "POST" && path === "/api/grizzly/sms/buy") {
      const buyer = await getAuthUser(req, supabase);
      if (!buyer) {
        return jsonResponse({ error: "يرجى تسجيل الدخول أولاً لشراء رقم تفعيل حي.", code: "AUTH_REQUIRED" }, 401);
      }
      if (buyer.is_suspended) {
        return jsonResponse({ error: "هذا الحساب مقيّد حالياً.", code: "ACCOUNT_RESTRICTED" }, 403);
      }
      const cfg = await getAppSettings(supabase);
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
      } = body;

      const [liveCountries, liveServicesMap] = await Promise.all([
        fetchDynamicCountries(supabase),
        fetchLiveGrizzlyServicesMap(),
      ]);
      const country = liveCountries.find((c) => c.id === String(countryId)) || liveCountries[0] || {
        id: String(countryId || "16"),
        nameAr: String(countryId || "16"),
        nameEn: String(countryId || "16"),
        nameTr: String(countryId || "16"),
        iso2: "un",
        dialCode: "",
        region: "europe" as const,
      };
      const serviceMeta = liveServicesMap.get(String(serviceCode)) || {
        code: String(serviceCode),
        nameAr: String(serviceCode).toUpperCase(),
        nameEn: String(serviceCode).toUpperCase(),
        nameTr: String(serviceCode).toUpperCase(),
        category: "other" as const,
        rank: 999999,
      };
      const baseCostRub = Number(selectedTierPriceRub || 0);
      const baseCostUsd = baseCostRub;
      const markupFactor = 1 + cfg.smsMarkupPercent / 100;
      const rawPriceUsd = selectedTierPriceUsd
        ? Number(selectedTierPriceUsd)
        : Math.max(0.01, baseCostUsd * markupFactor);
      let finalPriceUsd = Number(rawPriceUsd.toFixed(rawPriceUsd > 0 && rawPriceUsd < 0.1 ? 3 : 2));
      if (buyer.role === "RESELLER" && buyer.reseller_discount_percent && !selectedTierPriceUsd) {
        const disc = Math.max(baseCostUsd * 1.03, finalPriceUsd * (1 - Number(buyer.reseller_discount_percent) / 100));
        finalPriceUsd = Number(disc.toFixed(disc > 0 && disc < 0.1 ? 3 : 2));
      }
      const finalPriceSyp = Math.ceil((finalPriceUsd * cfg.usdToSypRate) / 100) * 100;

      const liveBal = Number(buyer.balance_usd || 0);
      if (liveBal < finalPriceUsd) {
        return jsonResponse(
          {
            error: `رصيد المحفظة غير كافٍ لإتمام الشراء (رصيدك الحالي $${liveBal.toFixed(2)}). يرجى شحن الرصيد أولاً.`,
            code: "NO_WALLET_BALANCE",
          },
          400
        );
      }

      const apiParams: Record<string, string> = {
        action: useV2 ? "getNumberV2" : "getNumber",
        service: String(serviceCode).trim(),
        country: country.id === "any" ? "any" : String(country.id).trim(),
      };
      const numericMax = Number(maxPrice || 0);
      const numericTierBase = Number(selectedTierPriceRub || 0);
      const effectiveMaxPrice =
        numericMax > 0
          ? numericMax
          : numericTierBase > 0
          ? Number((numericTierBase * 1.08).toFixed(4))
          : 0;
      if (effectiveMaxPrice > 0) apiParams.maxPrice = String(effectiveMaxPrice);
      if (minPrice) apiParams.minPrice = String(minPrice);
      const cleanProviderId =
        providerIds && /^\d+$/.test(String(providerIds).trim()) ? String(providerIds).trim() : "";
      if (cleanProviderId) apiParams.providerIds = cleanProviderId;
      if (exceptProviderIds) apiParams.exceptProviderIds = String(exceptProviderIds);
      if (phoneException) apiParams.phoneException = String(phoneException);

      let apiResp = (await callGrizzlyApi(apiParams)).trim();
      if (apiResp === "NO_NUMBERS" && apiParams.providerIds) {
        const openParams = { ...apiParams };
        delete openParams.providerIds;
        apiResp = (await callGrizzlyApi(openParams)).trim();
      }
      if (useV2 && (apiResp.startsWith("WRONG_MAX_PRICE") || apiResp === "BAD_ACTION")) {
        const fbParams: Record<string, string> = {
          action: "getNumber",
          service: apiParams.service,
          country: apiParams.country,
        };
        if (effectiveMaxPrice > 0) {
          fbParams.maxPrice = String(Number((effectiveMaxPrice * 1.05).toFixed(4)));
        }
        apiResp = (await callGrizzlyApi(fbParams)).trim();
      }

      let activationId = "";
      let phoneNumber = "";
      let canGetAnotherSms = false;
      const purchaseTimeMs = Date.now();
      let orderCreatedAtMs = purchaseTimeMs;
      let cancelLockSec = MIN_SMS_CANCEL_LOCK_SEC;
      let cancelAvailableAtMs = purchaseTimeMs + cancelLockSec * 1000;

      if (apiResp.startsWith("{")) {
        const parsed = JSON.parse(apiResp);
        if (parsed.activationId && parsed.phoneNumber) {
          activationId = String(parsed.activationId);
          phoneNumber = String(parsed.phoneNumber).startsWith("+") ? String(parsed.phoneNumber) : `+${parsed.phoneNumber}`;
          canGetAnotherSms =
            parsed.canGetAnotherSms === true ||
            parsed.canGetAnotherSms === 1 ||
            String(parsed.canGetAnotherSms) === "1" ||
            String(parsed.canGetAnotherSms).toLowerCase() === "true";
          const parsedCreatedAt = parseGrizzlyTimestampMs(parsed.activationTime, purchaseTimeMs) ?? purchaseTimeMs;
          orderCreatedAtMs =
            Math.abs(parsedCreatedAt - purchaseTimeMs) <= 5 * 60 * 1000
              ? parsedCreatedAt
              : purchaseTimeMs;
          const win = resolveGrizzlyCancelWindow(parsed, orderCreatedAtMs);
          cancelLockSec = win.cancelLockSec;
          cancelAvailableAtMs = win.cancelAvailableAt;
        }
      } else if (apiResp.startsWith("ACCESS_NUMBER:")) {
        const parts = apiResp.split(":");
        activationId = parts[1];
        phoneNumber = parts[2].startsWith("+") ? parts[2] : `+${parts[2]}`;
        cancelLockSec = MIN_SMS_CANCEL_LOCK_SEC;
        cancelAvailableAtMs = purchaseTimeMs + cancelLockSec * 1000;
      } else if (apiResp === "NO_NUMBERS" || apiResp.startsWith("NO_NUMBERS")) {
        return jsonResponse({ error: "لم يتم العثور على رقم متاح بهذا السعر حالياً. اختر فئة سعرية أعلى وحاول مجدداً.", code: "NO_NUMBERS" }, 400);
      } else if (apiResp === "NO_BALANCE" || apiResp.startsWith("NO_BALANCE")) {
        return jsonResponse({ error: "الخدمة غير متاحة مؤقتاً لتنفيذ الطلب، يرجى المحاولة بعد قليل أو التواصل مع الدعم.", code: "NO_BALANCE" }, 400);
      } else if (apiResp === "BAD_SERVICE" || apiResp === "BAD_COUNTRY") {
        return jsonResponse({ error: "هذا التطبيق أو الدولة غير مدعومين حالياً على الخادم الأساسي. يرجى اختيار دولة أخرى.", code: apiResp }, 400);
      } else if (apiResp === "BAD_KEY") {
        return jsonResponse({ error: "تعذر إتمام الطلب مؤقتاً، يرجى التواصل مع الدعم.", code: "BAD_KEY" }, 400);
      } else if (apiResp) {
        return jsonResponse({ error: "تعذر إصدار الرقم حالياً. يرجى اختيار فئة سعرية أخرى أو دولة أخرى.", code: "UPSTREAM_ERROR" }, 400);
      }

      if (!activationId || !phoneNumber) {
        return jsonResponse({ error: "تعذر إصدار رقم جديد حالياً، يرجى اختيار دولة أو فئة سعرية أخرى والمحاولة مجدداً.", code: "UPSTREAM_ACTIVATION_FAILED" }, 400);
      }

      const nextBal = Number(Math.max(0, liveBal - finalPriceUsd).toFixed(2));
      const nowMs = Date.now();
      const newOrder = {
        id: `SMS-${nowMs.toString().slice(-5)}-${randomHex(2)}`,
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
        canGetAnotherSms,
        status: "WAITING_SMS",
        smsCode: null,
        fullSmsText: null,
        smsHistory: [] as EdgeSmsHistoryItem[],
        createdAt: orderCreatedAtMs,
        expiresAt: nowMs + 20 * 60 * 1000,
        cancelLockSec,
        cancelAvailableAt: cancelAvailableAtMs,
        isLiveApi: true,
      };

      const [smsOwnersAfterBuy, smsMetaAfterBuy] = await Promise.all([
        getKvValue<Record<string, string>>(supabase, "sms_order_owners", {}),
        getKvValue<
          Record<
            string,
            {
              canGetAnotherSms?: boolean;
              cancelAvailableAt?: number;
              cancelLockSec?: number;
              smsHistory?: EdgeSmsHistoryItem[];
            }
          >
        >(supabase, "sms_order_meta", {}),
      ]);
      smsOwnersAfterBuy[newOrder.id] = String(buyer.id);
      smsMetaAfterBuy[newOrder.id] = {
        canGetAnotherSms: newOrder.canGetAnotherSms,
        cancelAvailableAt: newOrder.cancelAvailableAt,
        cancelLockSec: newOrder.cancelLockSec,
        smsHistory: [],
      };

      await Promise.all([
        setKvValue(supabase, "sms_order_owners", smsOwnersAfterBuy),
        setKvValue(supabase, "sms_order_meta", smsMetaAfterBuy),
        supabase.from("sms_activations_history").upsert({
          id: newOrder.id,
          activation_id: newOrder.activationId,
          service_code: newOrder.serviceCode,
          service_name_ar: newOrder.serviceNameAr,
          country_id: newOrder.countryId,
          country_name_ar: newOrder.countryNameAr,
          iso2: newOrder.iso2,
          phone_number: newOrder.phoneNumber,
          base_cost_usd: Number(baseCostUsd.toFixed(3)),
          price_usd: finalPriceUsd,
          price_syp: finalPriceSyp,
          status: "WAITING_SMS",
          created_at: new Date(orderCreatedAtMs).toISOString(),
          expires_at: new Date(newOrder.expiresAt).toISOString(),
        }),
        supabase.from("user_wallets").upsert({
          user_id: buyer.id,
          user_name_ar: buyer.name_ar,
          email_or_phone: buyer.email,
          balance_usd: nextBal,
          role: buyer.role,
          updated_at: new Date().toISOString(),
        }),
        supabase.from("auth_users").update({ balance_usd: nextBal }).eq("id", buyer.id),
        insertActivityLog(supabase, "SMS_BUY", `شراء رقم تفعيل حي (${serviceMeta.nameAr})`, `رقم ${phoneNumber} بقيمة $${finalPriceUsd.toFixed(2)}`, finalPriceUsd, 0),
      ]);

      runInEdgeBackground(runEdgeBackgroundOtpWatchLoop(supabase, supabaseUrl, serviceRoleKey));

      return jsonResponse({
        order: newOrder,
        walletUsd: nextBal,
        walletSyp: Math.round(nextBal * cfg.usdToSypRate),
        serverNowMs: Date.now(),
      });
    }

    if (method === "POST" && path === "/api/internal/sms-otp-watcher") {
      const providedToken = String(req.headers.get("x-internal-watcher") || "").trim();
      const expectedToken = await computeInternalWatcherToken(serviceRoleKey);
      if (!providedToken || !expectedToken || !timingSafeEqualString(providedToken, expectedToken)) {
        return jsonResponse({ error: "Unauthorized" }, 401);
      }
      runInEdgeBackground(runEdgeBackgroundOtpWatchLoop(supabase, supabaseUrl, serviceRoleKey));
      return jsonResponse({ ok: true, started: true }, 202);
    }

    if (method === "POST" && path === "/api/internal/esim-watcher") {
      const providedToken = String(req.headers.get("x-internal-watcher") || "").trim();
      const expectedToken = await computeInternalWatcherToken(serviceRoleKey);
      if (!providedToken || !expectedToken || !timingSafeEqualString(providedToken, expectedToken)) {
        return jsonResponse({ error: "Unauthorized" }, 401);
      }
      runInEdgeBackground(runEdgeBackgroundEsimWatchLoop(supabase, supabaseUrl, serviceRoleKey));
      return jsonResponse({ ok: true, started: true }, 202);
    }

    if (method === "GET" && path === "/api/grizzly/esim/poll") {
      const authUser = await getAuthUser(req, supabase);
      if (!authUser) {
        return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      }
      const isStaffCaller = authUser.role === "ADMIN" || authUser.role === "MODERATOR";
      const [cfg, esimOwners, pendingRes] = await Promise.all([
        getAppSettings(supabase),
        getKvValue<Record<string, string>>(supabase, "esim_order_owners", {}),
        supabase
          .from("esim_orders")
          .select("*")
          .eq("status", "PENDING_PROVISIONING")
          .order("purchased_at", { ascending: false })
          .limit(30),
      ]);

      const pendingRows = (pendingRes.data || []).filter((e: any) => {
        if (isStaffCaller) return true;
        const ownerId = esimOwners[String(e.id)] || e.user_id || "";
        return Boolean(ownerId && String(ownerId) === String(authUser.id));
      });

      const syncSummary = await syncPendingEsimOrdersWithGrizzly(supabase, pendingRows, esimOwners, {
        awaitNotificationDispatch: false,
      });

      const [{ data: updatedEsimRows }, { data: walletRow }, esimMetaMap] = await Promise.all([
        supabase.from("esim_orders").select("*").order("purchased_at", { ascending: false }).limit(100),
        supabase.from("user_wallets").select("balance_usd").eq("user_id", authUser.id).maybeSingle(),
        getKvValue<Record<string, EdgeEsimOrderMeta>>(supabase, "esim_order_meta", {}),
      ]);

      const activeESimOrders = (updatedEsimRows || [])
        .filter((e: any) => {
          if (isStaffCaller) return true;
          const ownerId = esimOwners[String(e.id)] || e.user_id || "";
          return Boolean(ownerId && String(ownerId) === String(authUser.id));
        })
        .map((e: any) => {
          const meta = esimMetaMap?.[String(e.id)];
          return {
            id: String(e.id),
            userId: esimOwners[String(e.id)] || undefined,
            iccid: String(e.iccid),
            planId: String(e.plan_id),
            countryNameAr: String(e.country_name_ar),
            iso2: String(e.iso2 || "un"),
            dataLabelAr: String(e.data_label_ar),
            validityDays: Number(e.validity_days || 7),
            networkType: String(e.network_type || "5G"),
            smdpAddress: String(e.smdp_address),
            activationCode: String(e.activation_code),
            lpaString: String(e.lpa_string),
            status: String(e.status || "READY_TO_INSTALL"),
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

      const liveWalletUsd = Number((walletRow?.balance_usd ?? authUser.balance_usd ?? 0).toFixed(2));
      return jsonResponse({
        activeESimOrders,
        walletUsd: liveWalletUsd,
        walletSyp: Math.round(liveWalletUsd * cfg.usdToSypRate),
        syncSummary,
      });
    }

    if (method === "GET" && path === "/api/grizzly/sms/poll") {
      const authUser = await getAuthUser(req, supabase);
      if (!authUser) {
        return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      }
      const isStaffCaller = authUser.role === "ADMIN" || authUser.role === "MODERATOR";
      const [cfg, smsOwners, smsMetaMapRaw, rowsRes] = await Promise.all([
        getAppSettings(supabase),
        getKvValue<Record<string, string>>(supabase, "sms_order_owners", {}),
        getKvValue<
          Record<
            string,
            {
              canGetAnotherSms?: boolean;
              cancelAvailableAt?: number;
              cancelLockSec?: number;
              smsHistory?: EdgeSmsHistoryItem[];
            }
          >
        >(supabase, "sms_order_meta", {}),
        supabase
          .from("sms_activations_history")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(50),
      ]);
      const smsMetaMap: Record<
        string,
        {
          canGetAnotherSms?: boolean;
          cancelAvailableAt?: number;
          cancelLockSec?: number;
          smsHistory?: EdgeSmsHistoryItem[];
        }
      > = smsMetaMapRaw && typeof smsMetaMapRaw === "object" ? { ...smsMetaMapRaw } : {};

      const rows = rowsRes.data || [];
      const list = isStaffCaller
        ? rows
        : rows.filter((r: any) => {
            const ownerId = smsOwners[String(r.id)] || r.user_id || "";
            return Boolean(ownerId && String(ownerId) === String(authUser.id));
          });
      const nowMs = Date.now();
      const hasWaiting = list.some((r: any) => isRowWaitingForOtpEdge(r, smsMetaMap[String(r.id)] || {}, nowMs));

      const forceCancelSync = url.searchParams.get("syncCancel") === "1";
      const [pollRes, liveActs] = await Promise.all([
        pollWaitingSmsRowsInParallel(supabase, list, smsOwners, smsMetaMap, {
          awaitNotificationDispatch: false,
        }),
        hasWaiting ? fetchGrizzlyActiveActivations(forceCancelSync) : Promise.resolve([]),
      ]);
      let smsMetaDirty = pollRes.smsMetaDirty;

      if (hasWaiting && !activeIsolateOtpWatchRunning) {
        runInEdgeBackground(runEdgeBackgroundOtpWatchLoop(supabase, supabaseUrl, serviceRoleKey));
      }

      const actById = new Map<string, any>();
      for (const item of liveActs) {
        const idStr = String(item?.activationId || item?.id || "");
        if (idStr) actById.set(idStr, item);
      }

      const mapped = list.map((s: any) => {
        const sid = String(s.id);
        const createdAtMs = s.created_at ? new Date(s.created_at).getTime() : Date.now();
        const actItem = actById.get(String(s.activation_id || ""));
        const savedMeta: any = smsMetaMap[sid] || {};
        const win = resolveGrizzlyCancelWindow(
          actItem,
          createdAtMs,
          savedMeta.cancelAvailableAt,
          savedMeta.upstreamDeniedUntil
        );
        const resolvedCanGetAnotherSms =
          actItem && actItem.canGetAnotherSms !== undefined
            ? actItem.canGetAnotherSms === true ||
              actItem.canGetAnotherSms === 1 ||
              String(actItem.canGetAnotherSms) === "1" ||
              String(actItem.canGetAnotherSms).toLowerCase() === "true"
            : savedMeta.canGetAnotherSms === true;
        if (Math.abs(win.cancelAvailableAt - Number(savedMeta.cancelAvailableAt || 0)) >= 1000) {
          smsMetaMap[sid] = {
            ...savedMeta,
            canGetAnotherSms: resolvedCanGetAnotherSms,
            cancelAvailableAt: win.cancelAvailableAt,
            cancelLockSec: win.cancelLockSec,
          };
          smsMetaDirty = true;
        }
        const mergedHist = appendUniqueSmsHistoryEdge(
          smsMetaMap[sid]?.smsHistory,
          String(s.sms_code || ""),
          String(s.full_sms_text || ""),
          createdAtMs
        );
        return {
          id: sid,
          activationId: String(s.activation_id),
          serviceCode: String(s.service_code),
          serviceNameAr: String(s.service_name_ar),
          countryId: String(s.country_id),
          countryNameAr: String(s.country_name_ar),
          iso2: String(s.iso2 || "un"),
          phoneNumber: String(s.phone_number),
          priceUsd: Number(s.price_usd || 0),
          priceSyp: Number(s.price_syp || 0),
          canGetAnotherSms: resolvedCanGetAnotherSms,
          status: String(s.status || "WAITING_SMS"),
          smsCode: s.sms_code || null,
          fullSmsText: s.full_sms_text || null,
          smsHistory: mergedHist.history,
          createdAt: createdAtMs,
          expiresAt: s.expires_at ? new Date(s.expires_at).getTime() : Date.now(),
          cancelLockSec: win.cancelLockSec,
          cancelAvailableAt: win.cancelAvailableAt,
          cancelLockedByParent: Boolean(savedMeta.cancelLockedByParent),
          isLiveApi: true,
        };
      });

      if (smsMetaDirty) {
        await setKvValue(supabase, "sms_order_meta", smsMetaMap);
      }

      const walletUsd = authUser ? Number(authUser.balance_usd || 0) : 0;
      return jsonResponse({
        activeSmsOrders: mapped,
        walletUsd,
        walletSyp: Math.round(walletUsd * cfg.usdToSypRate),
        serverNowMs: Date.now(),
      });
    }

    if (method === "POST" && path === "/api/grizzly/sms/set-status") {
      const authUser = await getAuthUser(req, supabase);
      if (!authUser) {
        return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      }
      const isStaffCaller = authUser.role === "ADMIN" || authUser.role === "MODERATOR";
      const { orderId, action } = body;
      if (action === "SIMULATE_SMS") {
        return jsonResponse({ error: "وضع المحاكاة ملغى بالكامل في وضع الإنتاج الحقيقي." }, 400);
      }
      const { data: r } = await supabase.from("sms_activations_history").select("*").eq("id", String(orderId)).maybeSingle();
      if (!r) return jsonResponse({ error: "الطلب غير موجود" }, 404);
      const [cfg, smsOwners, smsMetaMapRaw] = await Promise.all([
        getAppSettings(supabase),
        getKvValue<Record<string, string>>(supabase, "sms_order_owners", {}),
        getKvValue<
          Record<
            string,
            {
              canGetAnotherSms?: boolean;
              cancelAvailableAt?: number;
              cancelLockSec?: number;
              smsHistory?: EdgeSmsHistoryItem[];
            }
          >
        >(supabase, "sms_order_meta", {}),
      ]);
      if (!isStaffCaller) {
        const ownerId = smsOwners[String(r.id)] || r.user_id || "";
        if (!ownerId || String(ownerId) !== String(authUser.id)) {
          return jsonResponse({ error: "غير مصرح لك بتعديل هذا الطلب." }, 403);
        }
      }

      const sid = String(r.id);
      const smsMetaMap = smsMetaMapRaw && typeof smsMetaMapRaw === "object" ? { ...smsMetaMapRaw } : {};
      const savedMeta = smsMetaMap[sid] || {};
      const createdAtMs = r.created_at ? new Date(r.created_at).getTime() : Date.now();
      let cancelWin = resolveGrizzlyCancelWindow(null, createdAtMs, savedMeta.cancelAvailableAt);
      let currentHistory: EdgeSmsHistoryItem[] = appendUniqueSmsHistoryEdge(
        savedMeta.smsHistory,
        String(r.sms_code || ""),
        String(r.full_sms_text || ""),
        createdAtMs
      ).history;

      let nextStatus = String(r.status);
      let nextSmsCode: string | null = r.sms_code || null;
      let nextFullSmsText: string | null = r.full_sms_text || null;

      if (action === "READY_1") {
        try { await callGrizzlyApi({ action: "setStatus", status: "1", id: String(r.activation_id) }); } catch {}
        nextStatus = "READY_SENT";
      } else if (action === "RETRY_3") {
        try { await callGrizzlyApi({ action: "setStatus", status: "3", id: String(r.activation_id) }); } catch {}
        // Preserve ALL previous codes in sms_order_meta BEFORE clearing sms_code for the next SMS!
        if (r.sms_code) {
          currentHistory = appendUniqueSmsHistoryEdge(
            currentHistory,
            String(r.sms_code),
            String(r.full_sms_text || `كود التفعيل: ${r.sms_code}`),
            Date.now()
          ).history;
        }
        smsMetaMap[sid] = {
          ...savedMeta,
          smsHistory: currentHistory,
        };
        await setKvValue(supabase, "sms_order_meta", smsMetaMap);
        nextStatus = "WAIT_RETRY";
        nextSmsCode = null;
        nextFullSmsText = null;
      } else if (action === "COMPLETE_6" || action === "COMPLETE") {
        try { await callGrizzlyApi({ action: "setStatus", status: "6", id: String(r.activation_id) }); } catch {}
        nextStatus = "COMPLETED";
      } else if (action === "CANCEL_8" || action === "CANCEL") {
        if (r.status === "SMS_RECEIVED" || r.status === "COMPLETED" || r.status === "CANCELLED") {
          return jsonResponse(
            {
              error:
                r.status === "CANCELLED"
                  ? "تم إلغاء هذا الرقم واسترداد رصيده مسبقاً."
                  : "لا يمكن إلغاء الرقم بعد استلام كود التفعيل.",
            },
            400
          );
        }

        const nowMs = Date.now();
        const minBaselineAt = createdAtMs + MIN_SMS_CANCEL_LOCK_SEC * 1000 + 3_000;
        const explicitDeniedUntil = Number((savedMeta as any)?.upstreamDeniedUntil || 0);
        const hardMinCancelAt = Math.max(minBaselineAt, explicitDeniedUntil);

        if (nowMs < hardMinCancelAt) {
          const remainingSec = Math.max(1, Math.ceil((hardMinCancelAt - nowMs) / 1000));
          return jsonResponse(
            {
              code: "EARLY_CANCEL_DENIED",
              cancelAvailableAt: hardMinCancelAt,
              remainingSec,
              serverNowMs: nowMs,
              error: `لا يمكن إلغاء الرقم واسترداد الرصيد قبل انتهاء مدة التقييد المطابقة للوحة الأم (${remainingSec} ثانية متبقية).`,
            },
            400
          );
        }

        let cancelResp = "";
        try {
          // Send cancel directly to GrizzlySMS parent API once initial lock elapsed
          cancelResp = (await callGrizzlyApi({ action: "setStatus", status: "8", id: String(r.activation_id) })).trim();
        } catch {
          return jsonResponse(
            {
              code: "UPSTREAM_UNREACHABLE",
              serverNowMs: Date.now(),
              error: "تعذر تنفيذ الإلغاء حالياً، يرجى المحاولة بعد لحظات.",
            },
            502
          );
        }

        if (cancelResp.includes("EARLY_CANCEL_DENIED") || cancelResp.includes("WAIT_CANCEL")) {
          const liveActs = await fetchGrizzlyActiveActivations().catch(() => []);
          const actItem = liveActs.find(
            (x: any) => String(x?.activationId || x?.id || "") === String(r.activation_id)
          );
          const denial = parseEarlyCancelDenial(cancelResp, createdAtMs, actItem, Date.now());
          const lockSec = Math.max(
            MIN_SMS_CANCEL_LOCK_SEC,
            Math.round((denial.lockedUntil - createdAtMs) / 1000)
          );
          smsMetaMap[sid] = {
            ...savedMeta,
            cancelAvailableAt: denial.lockedUntil,
            upstreamDeniedUntil: denial.lockedUntil,
            cancelLockSec: lockSec,
            smsHistory: currentHistory,
          } as any;
          await setKvValue(supabase, "sms_order_meta", smsMetaMap);
          return jsonResponse(
            {
              code: "EARLY_CANCEL_DENIED",
              cancelAvailableAt: denial.lockedUntil,
              remainingSec: denial.remainingSec,
              serverNowMs: Date.now(),
              error: `يتطلب النظام انتظار ${denial.remainingSec} ثانية إضافية قبل إتاحة إلغاء هذا الرقم. تم ضبط العداد ليطابقها.`,
            },
            400
          );
        }

        if (
          cancelResp.includes("CANT_CANCEL") ||
          cancelResp.includes("NO_ACTIVATION") ||
          cancelResp.includes("BAD_STATUS") ||
          cancelResp.includes("ALREADY_CANCEL")
        ) {
          let liveStatus = "";
          try {
            liveStatus = (await callGrizzlyApi({ action: "getStatus", id: String(r.activation_id) })).trim();
          } catch {}

          if (liveStatus.startsWith("STATUS_OK:")) {
            const code = liveStatus.replace("STATUS_OK:", "").trim();
            const fullText = `كود التفعيل الخاص بك لخدمة ${r.service_name_ar} هو: ${code}`;
            const merged = appendUniqueSmsHistoryEdge(currentHistory, code, fullText, Date.now());
            smsMetaMap[sid] = {
              ...savedMeta,
              smsHistory: merged.history,
            };
            await Promise.all([
              setKvValue(supabase, "sms_order_meta", smsMetaMap),
              supabase
                .from("sms_activations_history")
                .update({ status: "SMS_RECEIVED", sms_code: code, full_sms_text: fullText })
                .eq("id", r.id),
            ]);
            const walletNow = authUser ? Number(authUser.balance_usd || 0) : 0;
            return jsonResponse({
              order: {
                id: sid,
                activationId: String(r.activation_id),
                serviceCode: String(r.service_code),
                serviceNameAr: String(r.service_name_ar),
                countryId: String(r.country_id),
                countryNameAr: String(r.country_name_ar),
                iso2: String(r.iso2 || "un"),
                phoneNumber: String(r.phone_number),
                priceUsd: Number(r.price_usd || 0),
                priceSyp: Number(r.price_syp || 0),
                canGetAnotherSms: savedMeta.canGetAnotherSms === true,
                status: "SMS_RECEIVED",
                smsCode: code,
                fullSmsText: fullText,
                smsHistory: merged.history,
                createdAt: createdAtMs,
                expiresAt: r.expires_at ? new Date(r.expires_at).getTime() : Date.now(),
                cancelLockSec: cancelWin.cancelLockSec,
                cancelAvailableAt: cancelWin.cancelAvailableAt,
                isLiveApi: true,
              },
              smsJustArrived: true,
              walletUsd: walletNow,
              walletSyp: Math.round(walletNow * cfg.usdToSypRate),
              serverNowMs: Date.now(),
            });
          }

          const isAlreadyClosedOrCancelled =
            liveStatus === "STATUS_CANCEL" ||
            cancelResp.includes("NO_ACTIVATION") ||
            cancelResp.includes("ALREADY_CANCEL");

          if (!isAlreadyClosedOrCancelled && cancelResp.includes("CANT_CANCEL")) {
            const elapsedSec = Math.max(0, (Date.now() - createdAtMs) / 1000);
            if (elapsedSec < 178) {
              const denial = parseEarlyCancelDenial("EARLY_CANCEL_DENIED", createdAtMs, null, Date.now());
              smsMetaMap[sid] = {
                ...savedMeta,
                cancelAvailableAt: denial.lockedUntil,
                upstreamDeniedUntil: denial.lockedUntil,
                cancelLockSec: Math.round((denial.lockedUntil - createdAtMs) / 1000),
                smsHistory: currentHistory,
              } as any;
              await setKvValue(supabase, "sms_order_meta", smsMetaMap);
              return jsonResponse(
                {
                  code: "EARLY_CANCEL_DENIED",
                  cancelAvailableAt: denial.lockedUntil,
                  remainingSec: denial.remainingSec,
                  serverNowMs: Date.now(),
                  error: `يتطلب النظام انتظار ${denial.remainingSec} ثانية إضافية قبل إتاحة إلغاء هذا الرقم.`,
                },
                400
              );
            }
            smsMetaMap[sid] = {
              ...savedMeta,
              cancelLockedByParent: true,
              smsHistory: currentHistory,
            } as any;
            await setKvValue(supabase, "sms_order_meta", smsMetaMap);
            return jsonResponse(
              {
                code: "CANT_CANCEL",
                serverNowMs: Date.now(),
                error:
                  "لا يمكن إلغاء هذا الرقم في الوقت الحالي. في حال عدم وصول كود التفعيل، سيُسترد الرصيد تلقائياً عند انتهاء مدة الجلسة.",
              },
              400
            );
          }
        }

        nextStatus = "CANCELLED";
        const targetOwnerId = smsOwners[String(r.id)] || r.user_id || authUser.id;
        if (targetOwnerId) {
          const { data: walletRow } = await supabase
            .from("user_wallets")
            .select("balance_usd")
            .eq("user_id", targetOwnerId)
            .maybeSingle();
          const currentBal = walletRow ? Number(walletRow.balance_usd || 0) : Number(authUser.balance_usd || 0);
          const refunded = Number((currentBal + Number(r.price_usd || 0)).toFixed(2));
          if (String(targetOwnerId) === String(authUser.id)) {
            authUser.balance_usd = refunded;
          }
          await Promise.all([
            supabase.from("user_wallets").update({ balance_usd: refunded }).eq("user_id", targetOwnerId),
            supabase.from("auth_users").update({ balance_usd: refunded }).eq("id", targetOwnerId),
          ]);
        }
      }

      await supabase
        .from("sms_activations_history")
        .update({ status: nextStatus, sms_code: nextSmsCode, full_sms_text: nextFullSmsText })
        .eq("id", r.id);
      if (nextStatus === "READY_SENT" || nextStatus === "WAIT_RETRY") {
        runInEdgeBackground(runEdgeBackgroundOtpWatchLoop(supabase, supabaseUrl, serviceRoleKey));
      }
      const walletUsd = authUser ? Number(authUser.balance_usd || 0) : 0;
      return jsonResponse({
        order: {
          id: sid,
          activationId: String(r.activation_id),
          serviceCode: String(r.service_code),
          serviceNameAr: String(r.service_name_ar),
          countryId: String(r.country_id),
          countryNameAr: String(r.country_name_ar),
          iso2: String(r.iso2 || "un"),
          phoneNumber: String(r.phone_number),
          priceUsd: Number(r.price_usd || 0),
          priceSyp: Number(r.price_syp || 0),
          canGetAnotherSms: savedMeta.canGetAnotherSms === true,
          status: nextStatus,
          smsCode: nextSmsCode,
          fullSmsText: nextFullSmsText,
          smsHistory: currentHistory,
          createdAt: createdAtMs,
          expiresAt: r.expires_at ? new Date(r.expires_at).getTime() : Date.now(),
          cancelLockSec: cancelWin.cancelLockSec,
          cancelAvailableAt: cancelWin.cancelAvailableAt,
          cancelLockedByParent: Boolean((smsMetaMap[sid] as any)?.cancelLockedByParent),
          isLiveApi: true,
        },
        walletUsd,
        walletSyp: Math.round(walletUsd * cfg.usdToSypRate),
        serverNowMs: Date.now(),
      });
    }

    if (method === "POST" && path === "/api/grizzly/sms/sync-active") {
      const authUser = await getAuthUser(req, supabase);
      if (!authUser) {
        return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      }
      const isStaffCaller = authUser.role === "ADMIN" || authUser.role === "MODERATOR";
      const [raw, smsOwners, smsMetaMapRaw, rowsRes] = await Promise.all([
        callGrizzlyApi({ action: "getActiveActivations" }),
        getKvValue<Record<string, string>>(supabase, "sms_order_owners", {}),
        getKvValue<
          Record<
            string,
            {
              canGetAnotherSms?: boolean;
              cancelAvailableAt?: number;
              upstreamDeniedUntil?: number;
              cancelLockedByParent?: boolean;
              cancelLockSec?: number;
              smsHistory?: EdgeSmsHistoryItem[];
            }
          >
        >(supabase, "sms_order_meta", {}),
        supabase.from("sms_activations_history").select("*").order("created_at", { ascending: false }).limit(50),
      ]);
      let liveActs: any[] = [];
      try {
        if (raw.startsWith("{") || raw.startsWith("[")) {
          const parsed = JSON.parse(raw);
          liveActs = Array.isArray(parsed)
            ? parsed
            : Array.isArray(parsed.activeActivations)
            ? parsed.activeActivations
            : Array.isArray(parsed.data)
            ? parsed.data
            : [];
        }
      } catch {}
      const actById = new Map<string, any>();
      for (const item of liveActs) {
        const idStr = String(item?.activationId || item?.id || "");
        if (idStr) actById.set(idStr, item);
      }
      const smsMetaMap = smsMetaMapRaw && typeof smsMetaMapRaw === "object" ? smsMetaMapRaw : {};
      const visibleRows = (rowsRes.data || [])
        .filter((r: any) => {
          if (isStaffCaller) return true;
          const ownerId = smsOwners[String(r.id)] || r.user_id || "";
          return Boolean(ownerId && String(ownerId) === String(authUser.id));
        })
        .map((s: any) => {
          const sid = String(s.id);
          const createdAtMs = s.created_at ? new Date(s.created_at).getTime() : Date.now();
          const savedMeta: any = smsMetaMap[sid] || {};
          const actItem = actById.get(String(s.activation_id || ""));
          const win = resolveGrizzlyCancelWindow(
            actItem,
            createdAtMs,
            savedMeta.cancelAvailableAt,
            savedMeta.upstreamDeniedUntil
          );
          const mergedHist = appendUniqueSmsHistoryEdge(
            savedMeta.smsHistory,
            String(s.sms_code || ""),
            String(s.full_sms_text || ""),
            createdAtMs
          );
          return {
            id: sid,
            activationId: String(s.activation_id),
            serviceCode: String(s.service_code),
            serviceNameAr: String(s.service_name_ar),
            countryId: String(s.country_id),
            countryNameAr: String(s.country_name_ar),
            iso2: String(s.iso2 || "un"),
            phoneNumber: String(s.phone_number),
            priceUsd: Number(s.price_usd || 0),
            priceSyp: Number(s.price_syp || 0),
            canGetAnotherSms: savedMeta.canGetAnotherSms === true,
            status: String(s.status || "WAITING_SMS"),
            smsCode: s.sms_code || null,
            fullSmsText: s.full_sms_text || null,
            smsHistory: mergedHist.history,
            createdAt: createdAtMs,
            expiresAt: s.expires_at ? new Date(s.expires_at).getTime() : Date.now(),
            cancelLockSec: win.cancelLockSec,
            cancelAvailableAt: win.cancelAvailableAt,
            cancelLockedByParent: Boolean(savedMeta.cancelLockedByParent),
            isLiveApi: true,
          };
        });
      return jsonResponse({
        activeSmsOrders: visibleRows,
        importedCount: 0,
        serverNowMs: Date.now(),
        rawResponse: isStaffCaller ? raw : undefined,
      });
    }

    if (method === "GET" && path === "/api/grizzly/guides") {
      return jsonResponse({
        source: "دليل alisim الرسمي",
        grizzlyConnected: Boolean(Deno.env.get("GRIZZLY_API_KEY")),
        guides: OFFICIAL_GRIZZLY_GUIDES,
      });
    }

    if (method === "POST" && path === "/api/grizzly/docs-tester") {
      const { methodKey, params = {} } = body;
      const start = Date.now();
      const rawText = await callGrizzlyApi({ action: String(methodKey || "getBalance"), ...params });
      let parsedJson: any = null;
      try { parsedJson = JSON.parse(rawText); } catch {}
      return jsonResponse({
        methodKey,
        maskedUrl: `https://api.grizzlysms.com/stubs/handler_api.php?api_key=••••••••&action=${methodKey}`,
        status: 200,
        latencyMs: Date.now() - start,
        rawResponse: rawText.slice(0, 15000),
        isJson: Boolean(parsedJson),
        parsedJson,
      });
    }

    // ------------------------------------------------------------------------
    // 3. eSIM CATALOG & BUY
    // ------------------------------------------------------------------------
    const matchEdgeLpaRowsForPlan = (unusedRows: any[], plan: any): any[] => {
      const planId = String(plan?.id || "").trim();
      const planIso2 = String(plan?.iso2 || "").trim().toUpperCase();
      const planDataNorm = String(plan?.dataLabelAr || "")
        .toLowerCase()
        .replace(/\s+/g, "")
        .replace(/جيجابايت|غيغابايت/g, "gb")
        .replace(/ميجابايت|ميغابايت/g, "mb");
      const coveredSet = new Set<string>(
        Array.isArray(plan?.coveredCountries)
          ? plan.coveredCountries
              .map((c: any) => String(c?.iso2 || "").trim().toUpperCase())
              .filter(Boolean)
          : []
      );
      const t1: any[] = [];
      const t2: any[] = [];
      const t3: any[] = [];
      const t4: any[] = [];
      const t5: any[] = [];
      for (const row of unusedRows) {
        if (!row || row.is_used) continue;
        const rPlanId = String(row.plan_id || "").trim();
        const rIso2 = String(row.iso2 || "").trim().toUpperCase();
        const rDataNorm = String(row.data_label_ar || "")
          .toLowerCase()
          .replace(/\s+/g, "")
          .replace(/جيجابايت|غيغابايت/g, "gb")
          .replace(/ميجابايت|ميغابايت/g, "mb");
        if (rPlanId && rPlanId === planId) {
          t1.push(row);
        } else if (
          planIso2 &&
          planIso2 !== "GL" &&
          rIso2 === planIso2 &&
          ((planDataNorm && rDataNorm && (rDataNorm.includes(planDataNorm) || planDataNorm.includes(rDataNorm))) ||
            rPlanId.toUpperCase() === "ANY")
        ) {
          t2.push(row);
        } else if (planIso2 && planIso2 !== "GL" && rIso2 === planIso2) {
          t3.push(row);
        } else if (coveredSet.size > 0 && coveredSet.has(rIso2)) {
          t4.push(row);
        } else if (rIso2 === "ANY" || rPlanId.toUpperCase() === "ANY") {
          t5.push(row);
        }
      }
      return [...t1, ...t2, ...t3, ...t4, ...t5];
    };

    if (method === "GET" && path === "/api/grizzly/esim/catalog") {
      const countryIso = String(url.searchParams.get("country") || "").trim().toUpperCase();
      const minDays = String(url.searchParams.get("validity") || "").trim();
      const minGb = String(url.searchParams.get("data") || "").trim();
      const sort = String(url.searchParams.get("sort") || "price").trim();
      const page = Number(url.searchParams.get("page") || 1);
      const limit = Number(url.searchParams.get("limit") || 24);
      const [cfg, authUser, lpaStockRes] = await Promise.all([
        getAppSettings(supabase),
        getAuthUser(req, supabase),
        supabase.from("esim_lpa_inventory").select("id,plan_id,iso2,data_label_ar,is_used").eq("is_used", false).limit(300),
      ]);
      const unusedLpas = Array.isArray(lpaStockRes.data) ? lpaStockRes.data : [];
      const resellerPct =
        authUser && authUser.role === "RESELLER"
          ? Math.max(0, Math.min(40, Number(authUser.reseller_discount_percent || 10)))
          : 0;
      const markupFactor = (1 + cfg.esimMarkupPercent / 100) * (1 - resellerPct / 100);

      try {
        const esimUrl = new URL("https://grizzlysms.com/api/esim/plans");
        esimUrl.searchParams.set("page", String(page));
        esimUrl.searchParams.set("limit", String(limit));
        if (countryIso && countryIso !== "ALL") esimUrl.searchParams.set("country", countryIso);
        if (minDays) esimUrl.searchParams.set("validity", minDays);
        if (minGb) esimUrl.searchParams.set("data", minGb);
        if (sort) esimUrl.searchParams.set("sort", sort);

        const resp = await fetch(esimUrl.toString(), {
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(7500),
        });
        if (resp.ok) {
          const data = await resp.json();
          const rawItems = Array.isArray(data.items) ? data.items : [];
          const plans = rawItems.map((item: any) => {
            const countriesArr = Array.isArray(item.countries) ? item.countries : [];
            const primaryCountry = countriesArr[0] || {};
            const nameAr = primaryCountry?.name_intl?.ar || primaryCountry?.name || item.name;
            const nameEn = primaryCountry?.name_intl?.en || primaryCountry?.name || item.name;
            const iso2 = String(primaryCountry?.iso2 || item.coverage?.[0] || "GL").toLowerCase();
            const gbNum = parseFloat(item.data_gb || "1");
            const isUnlim = Number(item.is_unlimited) === 1;
            const dataLabelAr = isUnlim
              ? "بيانات غير محدودة (Unlimited)"
              : gbNum < 1
              ? `${Math.round(gbNum * 1024)} ميجابايت`
              : `${Math.round(gbNum * 10) / 10} جيجابايت`;
            const baseCostUsd = Math.max(0.3, parseFloat(item.sale_price_usd || "1.0"));
            const finalPriceUsd = Number((baseCostUsd * markupFactor).toFixed(2));
            const finalPriceSyp = Math.ceil((finalPriceUsd * cfg.usdToSypRate) / 500) * 500;
            const countriesCount = Number(item.countries_count || countriesArr.length || 1);
            const coveredCountries = countriesArr.slice(0, 12).map((c: any) => ({
              iso2: String(c.iso2 || "").toLowerCase(),
              nameAr: c.name_intl?.ar || c.name,
              nameEn: c.name_intl?.en || c.name,
              iconUrl: c.icon,
            }));
            const planId = `grz-esim-${item.id}`;
            const stockCount = matchEdgeLpaRowsForPlan(unusedLpas, {
              id: planId,
              iso2,
              dataLabelAr,
              coveredCountries,
            }).length;
            return {
              id: planId,
              rawPlanId: Number(item.id),
              version: item.version ? String(item.version) : undefined,
              nameEn: String(item.name || ""),
              countryId: String(primaryCountry?.external_id || primaryCountry?.id || "0"),
              countryNameAr: countriesCount > 1 ? `${nameAr} (+${countriesCount - 1} دولة)` : nameAr,
              countryNameEn: nameEn,
              iso2,
              iconUrl: primaryCountry?.icon || undefined,
              region: countriesCount > 25 ? "global" : countriesCount > 1 ? "regional" : "local",
              countriesCount,
              coveredCountries,
              dataAmountGb: isUnlim ? "unlimited" : Number(gbNum.toFixed(2)),
              dataLabelAr,
              validityDays: Number(item.duration_days || 7),
              networkType: "5G / LTE",
              tetheringAllowed: true,
              providerName: "AliSMS Official eSIM",
              baseCostUsd,
              finalPriceUsd,
              finalPriceSyp,
              stockCount,
              isLiveGrizzlyCatalog: true,
            };
          });
          return jsonResponse({
            plans,
            total: Number(data.total || plans.length),
            page: Number(data.page || page),
            source: "LIVE_GRIZZLYSMS_ESIM_API",
          });
        }
      } catch {}

      const { data: customRows } = await supabase.from("esim_custom_catalog").select("*").eq("is_available", true);
      const mappedCustom = (customRows || []).map((r: any) => {
        const baseCostUsd = Number(r.base_cost_usd || 0);
        const finalPriceUsd = Number((baseCostUsd * markupFactor).toFixed(2));
        const finalPriceSyp = Math.ceil((finalPriceUsd * cfg.usdToSypRate) / 500) * 500;
        const payload = (r.payload && typeof r.payload === "object" ? r.payload : {}) as Record<string, any>;
        const planId = String(r.id);
        const iso2 = String(r.iso2 || "un").toLowerCase();
        const dataLabelAr = String(r.data_label_ar || "");
        const stockCount = matchEdgeLpaRowsForPlan(unusedLpas, {
          id: planId,
          iso2,
          dataLabelAr,
          coveredCountries: payload.coveredCountries,
        }).length;
        return {
          ...payload,
          id: planId,
          countryNameAr: String(r.country_name_ar || ""),
          countryNameEn: String(payload.countryNameEn || r.country_name_ar || ""),
          iso2,
          region: (r.region || "local") as "local" | "regional" | "global",
          dataLabelAr,
          dataAmountGb: payload.dataAmountGb ?? 1,
          validityDays: Number(r.validity_days || 30),
          networkType: String(r.network_type || "5G"),
          baseCostUsd,
          finalPriceUsd,
          finalPriceSyp,
          stockCount,
          isCustomAdminPlan: true,
          isLiveGrizzlyCatalog: false,
        };
      });
      return jsonResponse({
        plans: mappedCustom,
        total: mappedCustom.length,
        page: 1,
        source: "SUPABASE_ESIM_CATALOG",
      });
    }

    if (method === "POST" && path === "/api/grizzly/esim/buy") {
      const buyer = await getAuthUser(req, supabase);
      if (!buyer) return jsonResponse({ error: "يرجى تسجيل الدخول أولاً لشراء شريحة eSIM." }, 401);
      if (buyer.is_suspended) {
        return jsonResponse({ error: "تم تقييد هذا الحساب. يرجى التواصل مع الدعم الفني.", code: "ACCOUNT_RESTRICTED" }, 403);
      }
      const { plan } = body;
      if (!plan || !plan.id) return jsonResponse({ error: "بيانات الباقة غير صالحة." }, 400);
      const cfg = await getAppSettings(supabase);

      const { data: walletRow } = await supabase
        .from("user_wallets")
        .select("balance_usd")
        .eq("user_id", buyer.id)
        .maybeSingle();
      const liveBalanceUsd = Number(walletRow?.balance_usd ?? buyer.balance_usd ?? 0);

      let finalPriceUsd = Number(plan.finalPriceUsd || 0);
      if (!Number.isFinite(finalPriceUsd) || finalPriceUsd <= 0) {
        return jsonResponse({ error: "سعر الباقة غير صالح." }, 400);
      }
      if (buyer.role === "RESELLER" && Number(buyer.reseller_discount_percent || 0) > 0) {
        const baseUsd = Number(plan.baseCostUsd || finalPriceUsd * 0.75);
        finalPriceUsd = Number(
          Math.max(baseUsd * 1.03, finalPriceUsd * (1 - Number(buyer.reseller_discount_percent) / 100)).toFixed(2)
        );
      }
      if (liveBalanceUsd < finalPriceUsd) {
        return jsonResponse({ error: "رصيد المحفظة غير كافٍ لشراء شريحة الـ eSIM. يرجى شحن الرصيد أولاً." }, 400);
      }

      const orderId = `ESIM-${Date.now().toString(36)}-${randomHex(2)}`;
      const { data: unusedLpas } = await supabase
        .from("esim_lpa_inventory")
        .select("*")
        .eq("is_used", false)
        .order("added_at", { ascending: true })
        .limit(200);
      const candidateLpas = matchEdgeLpaRowsForPlan(unusedLpas || [], plan);
      let claimedLpa: any = null;
      for (const cand of candidateLpas) {
        const { data: claimedRows } = await supabase
          .from("esim_lpa_inventory")
          .update({ is_used: true, assigned_order_id: orderId })
          .eq("id", cand.id)
          .eq("is_used", false)
          .select("*");
        if (Array.isArray(claimedRows) && claimedRows.length > 0) {
          claimedLpa = claimedRows[0];
          break;
        }
      }

      let upstreamOrderId = "";
      let instantGrizzlyInst: { lpaString: string; smdpAddress: string; activationCode: string; iccid: string } | null = null;
      const rawPlanId =
        Number(plan.rawPlanId || 0) ||
        Number(String(plan.id || "").replace(/^grz-esim-/, "")) ||
        0;

      if (!claimedLpa) {
        const grizzlySession = await loadGrizzlyEsimSession(supabase);
        if (!grizzlySession || (!grizzlySession.accessToken && !grizzlySession.refreshToken)) {
          return jsonResponse(
            {
              error: "التسليم التلقائي لباقات eSIM غير متاح حالياً، يرجى المحاولة لاحقاً.",
              code: "GRIZZLY_ESIM_SESSION_REQUIRED",
            },
            400
          );
        }
        if (!rawPlanId || !Number.isFinite(rawPlanId)) {
          return jsonResponse(
            { error: "هذه الباقة غير متوفرة حالياً للتفعيل الفوري." },
            400
          );
        }

        let planVersion = String(plan.version || "").trim();
        if (!planVersion) {
          const freshMeta = await resolveFreshGrizzlyPlanVersion(rawPlanId, String(plan.iso2 || ""));
          if (freshMeta?.version) {
            planVersion = freshMeta.version;
          }
        }
        if (!planVersion) {
          return jsonResponse(
            { error: "تعذر تحديث بيانات الباقة حالياً. يرجى تحديث القائمة والمحاولة مجدداً." },
            400
          );
        }

        const idempotencyKey = randomHex(24);
        const createOrderResp = await grizzlyWebRequest(supabase, "/esim/orders", {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey },
          body: JSON.stringify({
            plan_id: Number(rawPlanId),
            version: planVersion,
            operation_type: "new_esim",
          }),
          timeoutMs: 12000,
        });

        if (!createOrderResp.ok) {
          const upMsg = String(createOrderResp.data?.message || createOrderResp.data?.error || createOrderResp.error || "");
          if (upMsg === "ESIM_PRICE_CHANGED") {
            return jsonResponse(
              { error: "تم تحديث سعر الباقة للتو — يرجى تحديث الباقات والمحاولة مجدداً.", code: "ESIM_PRICE_CHANGED" },
              409
            );
          }
          if (createOrderResp.status === 401 || createOrderResp.status === 403) {
            return jsonResponse(
              { error: "الخدمة غير متاحة مؤقتاً، يرجى المحاولة بعد قليل.", code: "GRIZZLY_SESSION_EXPIRED" },
              503
            );
          }
          if (upMsg.toLowerCase().includes("balance") || createOrderResp.status === 402) {
            return jsonResponse(
              { error: "هذه الباقة غير متاحة مؤقتاً، يرجى المحاولة بعد قليل. لم يتم خصم أي مبلغ من محفظتك.", code: "PROVIDER_BALANCE_LOW" },
              503
            );
          }
          return jsonResponse(
            { error: "تعذر إصدار الشريحة حالياً. لم يتم خصم أي مبلغ من محفظتك." },
            502
          );
        }

        const createdOrder = createOrderResp.data?.order || createOrderResp.data || {};
        upstreamOrderId = String(createdOrder?.id || "").trim();
        if (!upstreamOrderId) {
          return jsonResponse(
            { error: "تعذر تأكيد إصدار الشريحة حالياً. لم يتم خصم أي مبلغ من محفظتك." },
            502
          );
        }

        // Brief 900ms wait in case Grizzly delivers the QR immediately
        await new Promise((r) => setTimeout(r, 900));
        const quickOrdResp = await grizzlyWebRequest(
          supabase,
          `/esim/orders/${encodeURIComponent(upstreamOrderId)}`
        );
        const qOrd = quickOrdResp.data?.order || quickOrdResp.data || {};
        if (String(qOrd?.status || "") === "completed" || String(qOrd?.step || "") === "done") {
          const quickInstResp = await grizzlyWebRequest(
            supabase,
            `/esim/orders/${encodeURIComponent(upstreamOrderId)}/installation`
          );
          if (quickInstResp.ok) {
            const norm = normalizeGrizzlyInstallation(
              quickInstResp.data,
              String(qOrd?.iccid || qOrd?.profile?.iccid || "")
            );
            if (norm.smdpAddress && norm.activationCode && norm.lpaString) {
              instantGrizzlyInst = norm;
            }
          }
        }
      }

      const nextBal = Number((liveBalanceUsd - finalPriceUsd).toFixed(2));
      const finalPriceSyp = Math.ceil((finalPriceUsd * cfg.usdToSypRate) / 500) * 500;
      const isInstantReady = Boolean(claimedLpa || instantGrizzlyInst);
      const totalDataMb =
        plan.dataAmountGb === "unlimited"
          ? 102400
          : Math.max(100, Math.round(Number(plan.dataAmountGb || 1) * 1024));

      const newESim = {
        id: orderId,
        iccid: claimedLpa
          ? String(claimedLpa.iccid || "VERIFIED-ESIM")
          : instantGrizzlyInst
          ? instantGrizzlyInst.iccid
          : "قيد التجهيز",
        planId: String(plan.id),
        countryNameAr: String(claimedLpa?.country_name_ar || plan.countryNameAr || plan.countryNameEn || "Global"),
        iso2: String(claimedLpa?.iso2 || plan.iso2 || "gl").toLowerCase(),
        dataLabelAr: String(claimedLpa?.data_label_ar || plan.dataLabelAr || ""),
        totalDataMb,
        usedDataMb: 0,
        validityDays: Number(plan.validityDays || 7),
        networkType: String(plan.networkType || "5G / LTE"),
        smdpAddress: claimedLpa
          ? String(claimedLpa.smdp_address || "")
          : instantGrizzlyInst
          ? instantGrizzlyInst.smdpAddress
          : "",
        activationCode: claimedLpa
          ? String(claimedLpa.activation_code || "")
          : instantGrizzlyInst
          ? instantGrizzlyInst.activationCode
          : "",
        lpaString: claimedLpa
          ? String(claimedLpa.lpa_string || "")
          : instantGrizzlyInst
          ? instantGrizzlyInst.lpaString
          : "",
        status: isInstantReady ? "READY_TO_INSTALL" : "PENDING_PROVISIONING",
        upstreamOrderId: upstreamOrderId || undefined,
        provisioningSource: claimedLpa ? "LPA_INVENTORY" : "GRIZZLY_AUTO",
        baseCostUsd: Number(plan.baseCostUsd || 0),
        priceUsd: finalPriceUsd,
        priceSyp: finalPriceSyp,
        purchasedAt: Date.now(),
        expiresAt: Date.now() + Number(plan.validityDays || 7) * 86400 * 1000,
      };

      const [esimOwnersAfterBuy, esimMetaAfterBuy, claimedAfterBuy] = await Promise.all([
        getKvValue<Record<string, string>>(supabase, "esim_order_owners", {}),
        getKvValue<Record<string, EdgeEsimOrderMeta>>(supabase, "esim_order_meta", {}),
        upstreamOrderId && instantGrizzlyInst
          ? getKvValue<Record<string, string>>(supabase, "esim_claimed_upstream_ids", {})
          : Promise.resolve(null),
      ]);
      esimOwnersAfterBuy[newESim.id] = String(buyer.id);
      if (upstreamOrderId) {
        esimMetaAfterBuy[newESim.id] = {
          upstreamOrderId,
          rawPlanId: rawPlanId || undefined,
          iso2: newESim.iso2,
          dataLabelAr: newESim.dataLabelAr,
          provisioningSource: "GRIZZLY_AUTO",
          createdAt: Date.now(),
          lastStep: instantGrizzlyInst ? "done" : "pending",
        };
      }
      if (claimedAfterBuy && upstreamOrderId) {
        claimedAfterBuy[upstreamOrderId] = newESim.id;
      }

      await Promise.all([
        setKvValue(supabase, "esim_order_owners", esimOwnersAfterBuy),
        upstreamOrderId ? setKvValue(supabase, "esim_order_meta", esimMetaAfterBuy) : Promise.resolve(),
        claimedAfterBuy ? setKvValue(supabase, "esim_claimed_upstream_ids", claimedAfterBuy) : Promise.resolve(),
        supabase.from("esim_orders").insert({
          id: newESim.id,
          iccid: newESim.iccid,
          plan_id: newESim.planId,
          country_name_ar: newESim.countryNameAr,
          iso2: newESim.iso2,
          data_label_ar: newESim.dataLabelAr,
          validity_days: newESim.validityDays,
          network_type: newESim.networkType,
          smdp_address: newESim.smdpAddress,
          activation_code: newESim.activationCode,
          lpa_string: newESim.lpaString,
          status: newESim.status,
          base_cost_usd: newESim.baseCostUsd,
          price_usd: newESim.priceUsd,
          price_syp: newESim.priceSyp,
          purchased_at: new Date().toISOString(),
        }),
        supabase.from("user_wallets").upsert(
          {
            user_id: buyer.id,
            user_name_ar: buyer.name_ar || "عميل المنصة",
            email_or_phone: buyer.email || buyer.id,
            balance_usd: nextBal,
            role: buyer.role || "USER",
            updated_at: new Date().toISOString(),
          },
          { onConflict: "user_id" }
        ),
        supabase.from("auth_users").update({ balance_usd: nextBal }).eq("id", buyer.id),
        supabase.from("activity_logs").insert({
          id: `log-esim-${Date.now()}-${randomHex(2)}`,
          event_type: isInstantReady ? "ESIM_BUY" : "ESIM_BUY_PENDING",
          title_ar: isInstantReady
            ? `شراء وإصدار شريحة eSIM (${newESim.countryNameAr})`
            : `إرسال طلب eSIM للتفعيل التلقائي من غرزلي (${newESim.countryNameAr})`,
          details_ar: `باقة ${newESim.dataLabelAr} — المعرف: ${newESim.id}${upstreamOrderId ? ` · Grizzly #${upstreamOrderId}` : ""}`,
          amount_usd: finalPriceUsd,
          net_profit_usd: Math.max(0, Number((finalPriceUsd - Number(plan.baseCostUsd || 0)).toFixed(2))),
        }),
      ]);

      if (!isInstantReady) {
        await pushAccountNotificationToDb(
          supabase,
          String(buyer.id),
          "order",
          `تم إرسال طلب eSIM للتفعيل التلقائي (${newESim.countryNameAr})`,
          `باقة ${newESim.dataLabelAr} قيد التجهيز الآلي الآن، وستصلك بيانات التثبيت ورمز QR تلقائياً فور جهوزيتها.`,
          { tag: `esim-pending-${newESim.id}` }
        );
        runInEdgeBackground(runEdgeBackgroundEsimWatchLoop(supabase, supabaseUrl, serviceRoleKey));
      }

      return jsonResponse({
        esimOrder: newESim,
        isPendingProvisioning: !isInstantReady,
        walletUsd: nextBal,
        walletSyp: Math.round(nextBal * cfg.usdToSypRate),
      });
    }

    // ------------------------------------------------------------------------
    // 4. AUTHENTICATION & PROFILE ROUTES
    // ------------------------------------------------------------------------
    if (method === "GET" && path === "/api/auth/status") {
      const { data: adminRow } = await supabase.from("auth_users").select("password_hash").eq("email", OWNER_ADMIN_EMAIL).maybeSingle();
      const policy = await getKvValue(supabase, "security_policy", {
        strictAutoPayments: true,
        autoPaymentsPanicStop: false,
        enforceEmailWhitelist: true,
        allowedEmailDomains: DEFAULT_ALLOWED_EMAIL_DOMAINS,
        autoRestrictScoreThreshold: 60,
        autoSuspendScoreThreshold: 100,
      });
      return jsonResponse({
        adminClaimed: Boolean(adminRow?.password_hash),
        hasEnvAdminPasscode: false,
        enforceEmailWhitelist: policy.enforceEmailWhitelist,
        allowedEmailDomains: policy.allowedEmailDomains,
      });
    }

    // --- Helper block: RFC 6238 TOTP 2FA & Branded Email OTP (Deno WebCrypto) ---
    const EDGE_BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    const escapeHtmlEdge = (s: string) =>
      String(s || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");

    const sha256HexEdge = async (input: string): Promise<string> => {
      const data = new TextEncoder().encode(String(input || ""));
      const digest = await crypto.subtle.digest("SHA-256", data);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    };

    const timingSafeStrEqEdge = (a: string, b: string): boolean => {
      if (!a || a.length !== b.length) return false;
      let diff = 0;
      for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
      return diff === 0;
    };

    const generateBase32SecretEdge = (len = 20): string => {
      const bytes = new Uint8Array(len);
      crypto.getRandomValues(bytes);
      let bits = 0;
      let value = 0;
      let out = "";
      for (const byte of bytes) {
        value = (value << 8) | byte;
        bits += 8;
        while (bits >= 5) {
          out += EDGE_BASE32[(value >>> (bits - 5)) & 31];
          bits -= 5;
        }
      }
      if (bits > 0) out += EDGE_BASE32[(value << (5 - bits)) & 31];
      return out;
    };

    const decodeBase32Edge = (raw: string): Uint8Array => {
      const clean = String(raw || "").toUpperCase().replace(/[^A-Z2-7]/g, "");
      let bits = 0;
      let value = 0;
      const out: number[] = [];
      for (const ch of clean) {
        const idx = EDGE_BASE32.indexOf(ch);
        if (idx === -1) continue;
        value = (value << 5) | idx;
        bits += 5;
        if (bits >= 8) {
          out.push((value >>> (bits - 8)) & 0xff);
          bits -= 8;
        }
      }
      return new Uint8Array(out);
    };

    const generateTotpCounterEdge = async (secretBase32: string, counter: number): Promise<string> => {
      const keyBytes = decodeBase32Edge(secretBase32);
      const cryptoKey = await crypto.subtle.importKey(
        "raw",
        keyBytes,
        { name: "HMAC", hash: "SHA-1" },
        false,
        ["sign"]
      );
      const buf = new ArrayBuffer(8);
      const view = new DataView(buf);
      view.setUint32(0, Math.floor(counter / 0x100000000), false);
      view.setUint32(4, counter >>> 0, false);
      const sig = new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, buf));
      const offset = sig[sig.length - 1] & 0x0f;
      const bin =
        ((sig[offset] & 0x7f) << 24) |
        ((sig[offset + 1] & 0xff) << 16) |
        ((sig[offset + 2] & 0xff) << 8) |
        (sig[offset + 3] & 0xff);
      return String(bin % 1_000_000).padStart(6, "0");
    };

    const verifyTotpEdge = async (
      secretBase32: string,
      code: string,
      windowSteps = 1,
      lastUsedStep?: number
    ): Promise<{ valid: boolean; matchedStep?: number }> => {
      const clean = String(code || "").replace(/\s+/g, "");
      if (!/^\d{6}$/.test(clean)) return { valid: false };
      const currentStep = Math.floor(Date.now() / 30000);
      for (let off = -windowSteps; off <= windowSteps; off++) {
        const step = currentStep + off;
        if (typeof lastUsedStep === "number" && step <= lastUsedStep) continue;
        const expected = await generateTotpCounterEdge(secretBase32, step);
        if (timingSafeStrEqEdge(clean, expected)) return { valid: true, matchedStep: step };
      }
      return { valid: false };
    };

    const hashRecoveryEdge = async (code: string) => {
      const norm = String(code || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
      return sha256HexEdge(norm);
    };

    const getEdgeEmailConfig = async (sb: any) => {
      const kvCfg = await getKvValue<any>(sb, "email_delivery_config", {});
      const envResend = (Deno.env.get("RESEND_API_KEY") || "").trim();
      const envBrevo = (Deno.env.get("BREVO_API_KEY") || "").trim();
      const envFrom = (Deno.env.get("MAIL_FROM") || "").trim();
      const envName = (Deno.env.get("MAIL_FROM_NAME") || "alisim").trim();
      if (kvCfg && kvCfg.provider && kvCfg.provider !== "none" && kvCfg.apiKey) {
        return {
          provider: kvCfg.provider === "brevo" ? "brevo" : "resend",
          apiKey: String(kvCfg.apiKey).trim(),
          fromEmail: String(kvCfg.fromEmail || envFrom || "").trim(),
          fromName: String(kvCfg.fromName || envName || "alisim").trim(),
        };
      }
      if (envResend) return { provider: "resend", apiKey: envResend, fromEmail: envFrom, fromName: envName };
      if (envBrevo) return { provider: "brevo", apiKey: envBrevo, fromEmail: envFrom, fromName: envName };
      return { provider: "none", apiKey: "", fromEmail: envFrom, fromName: envName };
    };

    const buildEdgeVerificationHtml = (brand: string, recipient: string, code: string, purpose: string) => {
      const safeBrand = escapeHtmlEdge(brand || "alisim");
      const safeName = escapeHtmlEdge(recipient || "عميلنا العزيز");
      const safeCode = escapeHtmlEdge(code);
      const safePurpose = escapeHtmlEdge(purpose || "تأكيد البريد الإلكتروني لحسابك");
      const year = new Date().getFullYear();
      return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width,initial-scale=1.0" /><title>${safePurpose} — ${safeBrand}</title></head><body style="margin:0;padding:0;background-color:#060A14;font-family:'Segoe UI',Tahoma,Arial,sans-serif;color:#E2E8F0;direction:rtl;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#060A14;padding:28px 14px;"><tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#0D1322;border-radius:20px;border:1px solid #1E293B;overflow:hidden;"><tr><td style="height:5px;background:linear-gradient(90deg,#22D3EE 0%,#6366F1 55%,#0EA5E9 100%);">&nbsp;</td></tr><tr><td style="padding:28px 28px 20px;background:linear-gradient(180deg,#111A2E 0%,#0D1322 100%);border-bottom:1px solid rgba(148,163,184,0.12);"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td align="right" valign="middle"><table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td style="width:48px;height:48px;border-radius:14px;background:linear-gradient(135deg,#0891B2 0%,#4F46E5 100%);text-align:center;vertical-align:middle;"><span style="display:inline-block;font-size:22px;font-weight:900;color:#FFFFFF;line-height:48px;font-family:monospace;">A</span></td><td style="padding-right:14px;"><div style="font-size:20px;font-weight:900;color:#FFFFFF;">${safeBrand}</div><div style="font-size:12px;color:#38BDF8;font-weight:600;margin-top:3px;">الأرقام الافتراضية الفورية وشرائح eSIM العالمية</div></td></tr></table></td><td align="left" valign="middle" style="text-align:left;"><span style="display:inline-block;padding:5px 11px;border-radius:999px;background-color:rgba(34,211,238,0.12);border:1px solid rgba(34,211,238,0.35);color:#67E8F9;font-size:11px;font-weight:700;">تحقق آمن</span></td></tr></table><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:18px;background-color:rgba(15,23,42,0.7);border:1px solid rgba(56,189,248,0.2);border-radius:12px;"><tr><td style="padding:10px 14px;text-align:center;font-size:11px;color:#94A3B8;"><span style="color:#38BDF8;font-weight:700;">●</span> تفعيل فوري لـ +200 دولة &nbsp;|&nbsp; <span style="color:#818CF8;font-weight:700;">●</span> شرائح eSIM 5G &nbsp;|&nbsp; <span style="color:#34D399;font-weight:700;">●</span> حماية متقدمة للحساب</td></tr></table></td></tr><tr><td style="padding:28px;"><h1 style="margin:0 0 10px;font-size:19px;font-weight:800;color:#FFFFFF;">مرحباً ${safeName} 👋</h1><p style="margin:0 0 22px;font-size:14px;line-height:1.8;color:#CBD5E1;">شكراً لانضمامك إلى <strong style="color:#FFFFFF;">${safeBrand}</strong>. لإتمام <strong style="color:#67E8F9;">${safePurpose}</strong> وتأمين حسابك، يرجى إدخال رمز التحقق المكوّن من 6 أرقام أدناه:</p><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 22px;"><tr><td align="center" style="padding:22px 16px;background:linear-gradient(135deg,rgba(8,145,178,0.16) 0%,rgba(79,70,229,0.16) 100%);border:1.5px solid rgba(34,211,238,0.45);border-radius:16px;"><div style="font-size:11px;font-weight:700;color:#94A3B8;margin-bottom:8px;">رمز التحقق الخاص بك</div><div dir="ltr" style="font-family:'JetBrains Mono','Courier New',monospace;font-size:34px;font-weight:900;letter-spacing:10px;color:#FFFFFF;padding-left:10px;">${safeCode}</div><div style="font-size:11px;color:#38BDF8;margin-top:10px;font-weight:600;">صالح للاستخدام لمرة واحدة خلال 15 دقيقة</div></td></tr></table><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:rgba(245,158,11,0.08);border:1px solid rgba(245,158,11,0.28);border-radius:12px;"><tr><td style="padding:12px 16px;font-size:12px;line-height:1.7;color:#FDE68A;"><strong>ملاحظة أمنية:</strong> لا تشارك هذا الرمز مع أي شخص تحت أي ظرف. إذا لم تقم أنت بهذا الطلب، يمكنك تجاهل هذه الرسالة بأمان.</td></tr></table></td></tr><tr><td style="padding:18px 28px;background-color:#080C17;border-top:1px solid rgba(148,163,184,0.1);text-align:center;"><div style="font-size:12px;font-weight:700;color:#94A3B8;margin-bottom:4px;">${safeBrand} — منصة الأرقام الافتراضية وشرائح eSIM</div><div style="font-size:11px;color:#64748B;">© ${year} ${safeBrand}. جميع الحقوق محفوظة.</div></td></tr></table></td></tr></table></body></html>`;
    };

    const sendEdgeEmail = async (cfg: any, to: string, recipientName: string, subject: string, html: string) => {
      if (!cfg.apiKey || cfg.provider === "none") {
        return { sent: false, provider: "none", error: "لم يتم ربط مزود إرسال البريد الإلكتروني (Resend أو Brevo) في لوحة التحكم بعد." };
      }
      try {
        if (cfg.provider === "resend") {
          const sender = cfg.fromEmail ? `${cfg.fromName} <${cfg.fromEmail}>` : `${cfg.fromName} <onboarding@resend.dev>`;
          const r = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { Authorization: `Bearer ${cfg.apiKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({ from: sender, to: [to], subject, html }),
            signal: AbortSignal.timeout(10000),
          });
          if (!r.ok) return { sent: false, provider: "resend", error: `Resend (${r.status}): ${(await r.text()).slice(0, 140)}` };
          return { sent: true, provider: "resend" };
        }
        if (cfg.provider === "brevo") {
          if (!cfg.fromEmail) return { sent: false, provider: "brevo", error: "يرجى تحديد بريد المرسل المعتمد في Brevo." };
          const r = await fetch("https://api.brevo.com/v3/smtp/email", {
            method: "POST",
            headers: { "api-key": cfg.apiKey, "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
              sender: { name: cfg.fromName, email: cfg.fromEmail },
              to: [{ email: to, name: recipientName || to }],
              subject,
              htmlContent: html,
            }),
            signal: AbortSignal.timeout(10000),
          });
          if (!r.ok) return { sent: false, provider: "brevo", error: `Brevo (${r.status}): ${(await r.text()).slice(0, 140)}` };
          return { sent: true, provider: "brevo" };
        }
        return { sent: false, provider: "none", error: "مزود غير مدعوم." };
      } catch (e: any) {
        return { sent: false, provider: cfg.provider, error: e?.message || "تعذر الاتصال بمزود البريد." };
      }
    };

    const getEdgeSecurityFlags = async (sb: any, userId: string, authProvider?: string) => {
      const [twoFaMap, emailMap] = await Promise.all([
        getKvValue<Record<string, any>>(sb, "user_2fa_configs", {}),
        getKvValue<Record<string, any>>(sb, "user_email_verifications", {}),
      ]);
      const rec2fa = twoFaMap?.[userId];
      const recEmail = emailMap?.[userId];
      return {
        twoFactorEnabled: Boolean(rec2fa?.enabled && rec2fa?.secret),
        emailVerified: Boolean(recEmail?.verified || authProvider === "google"),
        backupCodesRemaining: Array.isArray(rec2fa?.backupCodeHashes) ? rec2fa.backupCodeHashes.length : 0,
      };
    };

    async function issueEdgeEmailOtp(sb: any, user: { id: string; email: string; name_ar?: string }) {
      const otpMap = await getKvValue<Record<string, any>>(sb, "email_verification_codes", {});
      const now = Date.now();
      const existing = otpMap?.[user.id];
      if (existing && now - Number(existing.lastSentAt || 0) < 60_000) {
        const retryAfterSec = Math.ceil((60_000 - (now - Number(existing.lastSentAt))) / 1000);
        return { ok: false, sent: false, retryAfterSec, error: `يرجى الانتظار ${retryAfterSec} ثانية قبل طلب رمز جديد.`, message: "" };
      }
      const withinHour = existing && now - Number(existing.hourlyWindowStart || 0) < 3600_000;
      const hourlyCount = withinHour ? Number(existing.hourlyCount || 0) : 0;
      if (hourlyCount >= 5) {
        return { ok: false, sent: false, retryAfterSec: 600, error: "تجاوزت الحد المسموح لطلبات الرمز هذه الساعة.", message: "" };
      }
      const rand = new Uint32Array(1);
      crypto.getRandomValues(rand);
      const code = String(100000 + (rand[0] % 900000));
      const salt = randomHex(12);
      const codeHash = await sha256HexEdge(`${salt}::${code}`);
      const nextMap = { ...(otpMap || {}) };
      nextMap[user.id] = {
        email: user.email,
        codeHash,
        salt,
        expiresAt: now + 15 * 60_000,
        attempts: 0,
        lastSentAt: now,
        hourlyCount: hourlyCount + 1,
        hourlyWindowStart: withinHour ? existing.hourlyWindowStart : now,
      };
      await setKvValue(sb, "email_verification_codes", nextMap);
      const cfg = await getEdgeEmailConfig(sb);
      const brand = cfg.fromName || "alisim";
      const html = buildEdgeVerificationHtml(brand, user.name_ar || user.email.split("@")[0], code, "تأكيد البريد الإلكتروني لحسابك");
      const res = await sendEdgeEmail(cfg, user.email, user.name_ar || "", `رمز تأكيد البريد الإلكتروني (${code}) — ${brand}`, html);
      return {
        ok: true,
        sent: res.sent,
        message: res.sent
          ? `تم إرسال رمز التأكيد (6 أرقام) إلى ${user.email} بنجاح! صالح لمدة 15 دقيقة.`
          : res.error || "تعذر إرسال البريد الإلكتروني حالياً.",
      };
    }

    if (method === "POST" && path === "/api/auth/register") {
      const nameAr = String(body?.nameAr || "").trim();
      const email = String(body?.email || "").trim().toLowerCase();
      const password = String(body?.password || "");
      if (!nameAr || nameAr.length < 2) return jsonResponse({ error: "يرجى إدخال الاسم الكامل (حرفين على الأقل)." }, 400);
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonResponse({ error: "يرجى إدخال بريد إلكتروني صحيح." }, 400);
      if (password.length < 6) return jsonResponse({ error: "كلمة المرور يجب أن تكون 6 محارف على الأقل." }, 400);

      const domain = email.split("@")[1] || "";
      if (email !== OWNER_ADMIN_EMAIL && !DEFAULT_ALLOWED_EMAIL_DOMAINS.includes(domain)) {
        return jsonResponse(
          {
            code: "EMAIL_DOMAIN_NOT_ALLOWED",
            error: `التسجيل مسموح فقط عبر مزودي البريد الموثوقين (Gmail, Hotmail, Outlook, iCloud, Yahoo, Proton). النطاق @${domain} غير مدعوم.`,
          },
          400
        );
      }

      const { data: existing } = await supabase.from("auth_users").select("*").eq("email", email).maybeSingle();
      if (existing) {
        return jsonResponse({ error: "هذا البريد الإلكتروني مسجل مسبقاً. يرجى تسجيل الدخول." }, 409);
      }

      const { salt, hash } = await hashPassword(password);
      const newUserId = `usr-${Date.now().toString(36)}-${randomHex(2)}`;
      const newRow = {
        id: newUserId,
        name_ar: nameAr,
        email,
        canonical_email: normalizeCanonicalEmail(email),
        role: email === OWNER_ADMIN_EMAIL ? "ADMIN" : "USER",
        is_protected_admin: email === OWNER_ADMIN_EMAIL,
        transfer_memo_tag: generateTransferMemoTag(newUserId),
        auth_provider: "email",
        password_salt: salt,
        password_hash: hash,
        balance_usd: 0,
        total_spent_usd: 0,
        orders_count: 0,
        last_active_at: Date.now(),
      };
      await Promise.all([
        supabase.from("auth_users").insert(newRow),
        supabase.from("user_wallets").upsert({
          user_id: newUserId,
          user_name_ar: nameAr,
          email_or_phone: email,
          balance_usd: 0,
          total_spent_usd: 0,
          orders_count: 0,
          role: newRow.role,
          vip_discount_percent: 0,
          updated_at: new Date().toISOString(),
        }, { onConflict: "user_id" }),
      ]);
      const token = await createSession(supabase, newUserId, newRow.role);
      let emailVerificationSent = false;
      try {
        const emRes = await issueEdgeEmailOtp(supabase, {
          id: newUserId,
          email,
          name_ar: nameAr,
        });
        emailVerificationSent = emRes.sent;
      } catch {}
      return jsonResponse(
        {
          token,
          user: { ...sanitizeDbUser(newRow), emailVerified: false, twoFactorEnabled: false },
          emailVerificationSent,
        },
        200,
        { "Set-Cookie": buildSessionSetCookie(token) }
      );
    }

    if (method === "POST" && path === "/api/auth/login") {
      const email = String(body?.email || "").trim().toLowerCase();
      const password = String(body?.password || "");
      if (!email || !password) return jsonResponse({ error: "يرجى إدخال البريد الإلكتروني وكلمة المرور." }, 400);

      const { data: user } = await supabase.from("auth_users").select("*").eq("email", email).maybeSingle();
      if (!user) return jsonResponse({ error: "بيانات الدخول غير صحيحة." }, 401);
      if (user.is_suspended) return jsonResponse({ error: "هذا الحساب موقوف حالياً من الإدارة." }, 403);

      const { hash } = await hashPassword(password, user.password_salt || "");
      if (!user.password_hash || hash !== user.password_hash) {
        return jsonResponse({ error: "البريد الإلكتروني أو كلمة المرور غير صحيحة." }, 401);
      }

      const secFlags = await getEdgeSecurityFlags(supabase, String(user.id), user.auth_provider);
      if (secFlags.twoFactorEnabled) {
        const pending2faToken = randomHex(24);
        const tokenHash = await sha256HexEdge(pending2faToken);
        const pendingMap = await getKvValue<Record<string, any>>(supabase, "pending_2fa_logins", {});
        const now = Date.now();
        const cleaned: Record<string, any> = {};
        for (const [k, v] of Object.entries(pendingMap || {})) {
          if (v && Number((v as any).expiresAt) > now) cleaned[k] = v;
        }
        cleaned[tokenHash] = { userId: String(user.id), email: String(user.email), expiresAt: now + 5 * 60_000, attempts: 0 };
        await setKvValue(supabase, "pending_2fa_logins", cleaned);
        return jsonResponse({
          requires2FA: true,
          pending2faToken,
          email: user.email,
          message: "يرجى إدخال رمز المصادقة الثنائية (6 أرقام) من تطبيق Authenticator لإتمام الدخول.",
        });
      }

      const { data: w } = await supabase.from("user_wallets").select("balance_usd").eq("user_id", user.id).maybeSingle();
      if (w && w.balance_usd !== undefined) {
        user.balance_usd = Number(w.balance_usd || 0);
      }

      const kycMap = await loadKycMap(supabase);
      await supabase.from("auth_users").update({ last_active_at: Date.now() }).eq("id", user.id);
      const token = await createSession(supabase, user.id, user.role);
      return jsonResponse(
        {
          token,
          user: {
            ...sanitizeDbUser(user, getKycForUser(kycMap, String(user.id))),
            emailVerified: secFlags.emailVerified,
            twoFactorEnabled: secFlags.twoFactorEnabled,
          },
        },
        200,
        { "Set-Cookie": buildSessionSetCookie(token) }
      );
    }

    if (method === "POST" && path === "/api/auth/login/verify-2fa") {
      const pendingToken = String(body?.pending2faToken || "").trim();
      const code = String(body?.code || "").trim();
      if (!pendingToken || !code) return jsonResponse({ error: "يرجى إدخال رمز المصادقة الثنائية." }, 400);
      const tokenHash = await sha256HexEdge(pendingToken);
      const pendingMap = await getKvValue<Record<string, any>>(supabase, "pending_2fa_logins", {});
      const entry = pendingMap?.[tokenHash];
      if (!entry || Date.now() > Number(entry.expiresAt || 0)) {
        return jsonResponse({ error: "انتهت صلاحية جلسة التحقق بخطوتين. يرجى تسجيل الدخول مجدداً." }, 401);
      }
      if (Number(entry.attempts || 0) >= 5) {
        const nextP = { ...(pendingMap || {}) };
        delete nextP[tokenHash];
        await setKvValue(supabase, "pending_2fa_logins", nextP);
        return jsonResponse({ error: "تم تجاوز عدد المحاولات المسموح بها." }, 429);
      }
      const twoFaMap = await getKvValue<Record<string, any>>(supabase, "user_2fa_configs", {});
      const rec = twoFaMap?.[entry.userId];
      if (!rec?.enabled || !rec?.secret) return jsonResponse({ error: "تعذر التحقق من إعدادات المصادقة الثنائية." }, 400);
      const totpCheck = await verifyTotpEdge(rec.secret, code, 1, rec.lastUsedStep);
      const normHash = await hashRecoveryEdge(code);
      const backupIdx = (rec.backupCodeHashes || []).findIndex((h: string) => timingSafeStrEqEdge(h, normHash));
      if (!totpCheck.valid && backupIdx === -1) {
        await setKvValue(supabase, "pending_2fa_logins", {
          ...(pendingMap || {}),
          [tokenHash]: { ...entry, attempts: Number(entry.attempts || 0) + 1 },
        });
        return jsonResponse({ error: "رمز المصادقة الثنائية غير صحيح." }, 401);
      }
      const nextP = { ...(pendingMap || {}) };
      delete nextP[tokenHash];
      const updated2fa = {
        ...rec,
        lastUsedStep: totpCheck.valid ? totpCheck.matchedStep : rec.lastUsedStep,
        backupCodeHashes:
          backupIdx !== -1 ? rec.backupCodeHashes.filter((_: string, idx: number) => idx !== backupIdx) : rec.backupCodeHashes,
      };
      await Promise.all([
        setKvValue(supabase, "pending_2fa_logins", nextP),
        setKvValue(supabase, "user_2fa_configs", { ...(twoFaMap || {}), [entry.userId]: updated2fa }),
      ]);
      const { data: user } = await supabase.from("auth_users").select("*").eq("id", entry.userId).maybeSingle();
      if (!user) return jsonResponse({ error: "الحساب غير موجود." }, 404);
      const { data: w } = await supabase.from("user_wallets").select("balance_usd").eq("user_id", user.id).maybeSingle();
      if (w && w.balance_usd !== undefined) user.balance_usd = Number(w.balance_usd || 0);
      const [kycMap, flags] = await Promise.all([
        loadKycMap(supabase),
        getEdgeSecurityFlags(supabase, String(user.id), user.auth_provider),
      ]);
      const token = await createSession(supabase, user.id, user.role);
      return jsonResponse(
        {
          token,
          user: {
            ...sanitizeDbUser(user, getKycForUser(kycMap, String(user.id))),
            emailVerified: flags.emailVerified,
            twoFactorEnabled: flags.twoFactorEnabled,
          },
        },
        200,
        { "Set-Cookie": buildSessionSetCookie(token) }
      );
    }

    if (method === "GET" && path === "/api/auth/security/status") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "غير مسجل الدخول." }, 401);
      const [flags, cfg] = await Promise.all([
        getEdgeSecurityFlags(supabase, String(user.id), user.auth_provider),
        getEdgeEmailConfig(supabase),
      ]);
      return jsonResponse({
        ...flags,
        email: user.email,
        emailProviderConfigured: cfg.provider !== "none" && Boolean(cfg.apiKey),
      });
    }

    if (method === "POST" && path === "/api/auth/2fa/setup") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "غير مسجل الدخول." }, 401);
      const twoFaMap = await getKvValue<Record<string, any>>(supabase, "user_2fa_configs", {});
      if (twoFaMap?.[user.id]?.enabled && twoFaMap?.[user.id]?.secret) {
        return jsonResponse({ error: "المصادقة الثنائية مفعّلة بالفعل." }, 400);
      }
      const secret = generateBase32SecretEdge(20);
      await setKvValue(supabase, "user_2fa_configs", {
        ...(twoFaMap || {}),
        [user.id]: { enabled: false, pendingSecret: secret, backupCodeHashes: [] },
      });
      const issuer = (Deno.env.get("MAIL_FROM_NAME") || "alisim").trim() || "alisim";
      const otpauthUrl = `otpauth://totp/${encodeURIComponent(`${issuer}:${user.email}`)}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
      return jsonResponse({ secret, otpauthUrl, issuer });
    }

    if (method === "POST" && path === "/api/auth/2fa/enable") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "غير مسجل الدخول." }, 401);
      const code = String(body?.code || "").trim();
      const twoFaMap = await getKvValue<Record<string, any>>(supabase, "user_2fa_configs", {});
      const rec = twoFaMap?.[user.id];
      if (!rec?.pendingSecret) return jsonResponse({ error: "يرجى بدء إعداد المصادقة الثنائية أولاً." }, 400);
      const check = await verifyTotpEdge(rec.pendingSecret, code, 1);
      if (!check.valid) return jsonResponse({ error: "رمز التحقق غير صحيح. تأكد من وقت جهازك وأدخل الرمز الحالي." }, 400);
      const plain: string[] = [];
      const hashes: string[] = [];
      for (let i = 0; i < 8; i++) {
        const c = `${randomHex(2).toUpperCase()}-${randomHex(2).toUpperCase()}`;
        plain.push(c);
        hashes.push(await hashRecoveryEdge(c));
      }
      await setKvValue(supabase, "user_2fa_configs", {
        ...(twoFaMap || {}),
        [user.id]: {
          enabled: true,
          secret: rec.pendingSecret,
          backupCodeHashes: hashes,
          enabledAt: Date.now(),
          lastUsedStep: check.matchedStep,
        },
      });
      return jsonResponse({ ok: true, enabled: true, backupCodes: plain });
    }

    if (method === "POST" && path === "/api/auth/2fa/disable") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "غير مسجل الدخول." }, 401);
      const code = String(body?.code || "").trim();
      const twoFaMap = await getKvValue<Record<string, any>>(supabase, "user_2fa_configs", {});
      const rec = twoFaMap?.[user.id];
      if (!rec?.enabled || !rec?.secret) return jsonResponse({ error: "المصادقة الثنائية غير مفعّلة." }, 400);
      const check = await verifyTotpEdge(rec.secret, code, 1, rec.lastUsedStep);
      const normHash = await hashRecoveryEdge(code);
      const bIdx = (rec.backupCodeHashes || []).findIndex((h: string) => timingSafeStrEqEdge(h, normHash));
      if (!check.valid && bIdx === -1) return jsonResponse({ error: "رمز المصادقة أو رمز الاسترداد غير صحيح." }, 400);
      const nextMap = { ...(twoFaMap || {}) };
      delete nextMap[user.id];
      await setKvValue(supabase, "user_2fa_configs", nextMap);
      return jsonResponse({ ok: true, enabled: false });
    }

    if (method === "POST" && path === "/api/auth/email/send-code") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "غير مسجل الدخول." }, 401);
      const flags = await getEdgeSecurityFlags(supabase, String(user.id), user.auth_provider);
      if (flags.emailVerified) {
        return jsonResponse({ ok: true, sent: false, alreadyVerified: true, message: "بريدك الإلكتروني مؤكد بالفعل ✓" });
      }
      const result = await issueEdgeEmailOtp(supabase, user);
      if (!result.ok) return jsonResponse({ error: result.error, retryAfterSec: result.retryAfterSec }, 429);
      return jsonResponse({ ok: true, sent: result.sent, email: user.email, expiresInSec: 900, message: result.message });
    }

    if (method === "POST" && path === "/api/auth/email/verify-code") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "غير مسجل الدخول." }, 401);
      const code = String(body?.code || "").trim();
      if (!/^\d{6}$/.test(code)) return jsonResponse({ error: "يرجى إدخال رمز التأكيد المكوّن من 6 أرقام." }, 400);
      const otpMap = await getKvValue<Record<string, any>>(supabase, "email_verification_codes", {});
      const rec = otpMap?.[user.id];
      if (!rec || Date.now() > Number(rec.expiresAt || 0)) {
        return jsonResponse({ error: "انتهت صلاحية الرمز أو لم يتم طلبه بعد." }, 400);
      }
      if (Number(rec.attempts || 0) >= 5) {
        const nextM = { ...(otpMap || {}) };
        delete nextM[user.id];
        await setKvValue(supabase, "email_verification_codes", nextM);
        return jsonResponse({ error: "تم تجاوز المحاولات المسموح بها." }, 429);
      }
      const cand = await sha256HexEdge(`${rec.salt}::${code}`);
      if (!timingSafeStrEqEdge(cand, rec.codeHash)) {
        await setKvValue(supabase, "email_verification_codes", {
          ...(otpMap || {}),
          [user.id]: { ...rec, attempts: Number(rec.attempts || 0) + 1 },
        });
        return jsonResponse({ error: "رمز تأكيد البريد غير صحيح." }, 400);
      }
      const nextOtp = { ...(otpMap || {}) };
      delete nextOtp[user.id];
      const verMap = await getKvValue<Record<string, any>>(supabase, "user_email_verifications", {});
      await Promise.all([
        setKvValue(supabase, "email_verification_codes", nextOtp),
        setKvValue(supabase, "user_email_verifications", { ...(verMap || {}), [user.id]: { verified: true, verifiedAt: Date.now() } }),
      ]);
      return jsonResponse({ ok: true, emailVerified: true, message: "تم تأكيد بريدك الإلكتروني بنجاح ✓" });
    }

    if (method === "GET" && path === "/api/admin/email-settings") {
      const admin = await getAuthUser(req, supabase);
      if (!admin || admin.role !== "ADMIN") return jsonResponse({ error: "صلاحيات المدير العام مطلوبة." }, 403);
      const cfg = await getEdgeEmailConfig(supabase);
      return jsonResponse({
        provider: cfg.provider,
        fromEmail: cfg.fromEmail,
        fromName: cfg.fromName,
        hasApiKey: Boolean(cfg.apiKey),
        maskedApiKey: maskKey(cfg.apiKey),
      });
    }

    if (method === "POST" && path === "/api/admin/email-settings") {
      const admin = await getAuthUser(req, supabase);
      if (!admin || admin.role !== "ADMIN") return jsonResponse({ error: "صلاحيات المدير العام مطلوبة." }, 403);
      const pRaw = String(body?.provider || "resend").toLowerCase();
      const provider = pRaw === "brevo" ? "brevo" : pRaw === "none" ? "none" : "resend";
      const existing = await getEdgeEmailConfig(supabase);
      const nextCfg = {
        provider,
        apiKey: String(body?.apiKey || "").trim() || existing.apiKey || "",
        fromEmail: String(body?.fromEmail || "").trim().slice(0, 160) || existing.fromEmail || "",
        fromName: String(body?.fromName || "alisim").trim().slice(0, 80) || "alisim",
      };
      await setKvValue(supabase, "email_delivery_config", nextCfg);
      return jsonResponse({
        ok: true,
        provider: nextCfg.provider,
        fromEmail: nextCfg.fromEmail,
        fromName: nextCfg.fromName,
        hasApiKey: Boolean(nextCfg.apiKey),
        maskedApiKey: maskKey(nextCfg.apiKey),
      });
    }

    if (method === "POST" && path === "/api/admin/email-settings/test") {
      const admin = await getAuthUser(req, supabase);
      if (!admin || admin.role !== "ADMIN") return jsonResponse({ error: "صلاحيات المدير العام مطلوبة." }, 403);
      const toEmail = String(body?.toEmail || admin.email || "").trim();
      if (!toEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) {
        return jsonResponse({ error: "يرجى إدخال بريد إلكتروني صحيح." }, 400);
      }
      const cfg = await getEdgeEmailConfig(supabase);
      const brand = cfg.fromName || "alisim";
      const html = buildEdgeVerificationHtml(brand, admin.name_ar || "المدير العام", "482916", "اختبار قالب البريد الرسمي للمنصة");
      const res = await sendEdgeEmail(cfg, toEmail, admin.name_ar || "", `اختبار قالب رسائل التحقق — ${brand}`, html);
      if (!res.sent) return jsonResponse({ error: res.error || "تعذر إرسال البريد التجريبي." }, 400);
      return jsonResponse({ ok: true, message: `تم إرسال بريد تجريبي بنجاح إلى ${toEmail} عبر ${res.provider.toUpperCase()}!` });
    }

    if (method === "GET" && path === "/api/auth/me") {
      const resolved = await getAuthUserWithToken(req, supabase);
      if (!resolved) return jsonResponse({ error: "غير مسجل الدخول." }, 401);
      const { user, token } = resolved;
      const newExp = Date.now() + MAX_SESSION_TTL_SEC * 1000;
      const [kycMap, secFlags] = await Promise.all([
        loadKycMap(supabase),
        getEdgeSecurityFlags(supabase, String(user.id), user.auth_provider),
        supabase.from("auth_sessions").update({ expires_at: newExp }).eq("token", token),
      ]);
      return jsonResponse(
        {
          user: {
            ...sanitizeDbUser(user, getKycForUser(kycMap, String(user.id))),
            emailVerified: secFlags.emailVerified,
            twoFactorEnabled: secFlags.twoFactorEnabled,
          },
          token,
        },
        200,
        { "Set-Cookie": buildSessionSetCookie(token) }
      );
    }

    const upsertGoogleVerifiedUserEdge = async (profile: { email: string; name: string; picture?: string }) => {
      const email = profile.email.trim().toLowerCase();
      const nameAr = profile.name.trim() || email.split("@")[0] || "مستخدم Google";
      const avatarUrl = profile.picture && isSafeHttpUrl(profile.picture) ? profile.picture : null;

      let { data: user } = await supabase.from("auth_users").select("*").eq("email", email).maybeSingle();
      if (user && (user.role === "ADMIN" || user.role === "MODERATOR" || user.password_hash)) {
        return {
          ok: false as const,
          status: 403,
          error: "هذا الحساب محمي بكلمة مرور في قاعدة البيانات. يرجى تسجيل الدخول بالبريد الإلكتروني وكلمة المرور.",
        };
      }

      if (!user) {
        const newId = `usr-g-${Date.now().toString(36)}-${randomHex(2)}`;
        user = {
          id: newId,
          name_ar: nameAr,
          email,
          canonical_email: normalizeCanonicalEmail(email),
          avatar_url: avatarUrl,
          role: "USER",
          is_protected_admin: false,
          transfer_memo_tag: generateTransferMemoTag(newId),
          auth_provider: "google",
          balance_usd: 0,
          total_spent_usd: 0,
          orders_count: 0,
          last_active_at: Date.now(),
        };
        await Promise.all([
          supabase.from("auth_users").insert(user),
          supabase.from("user_wallets").upsert({
            user_id: newId,
            user_name_ar: nameAr,
            email_or_phone: email,
            balance_usd: 0,
            total_spent_usd: 0,
            orders_count: 0,
            role: "USER",
            vip_discount_percent: 0,
            updated_at: new Date().toISOString(),
          }, { onConflict: "user_id" }),
        ]);
      } else {
        if (user.is_suspended) {
          return { ok: false as const, status: 403, error: "تم إيقاف هذا الحساب من قبل الإدارة." };
        }
        await supabase.from("auth_users").update({
          last_active_at: Date.now(),
          ...(avatarUrl ? { avatar_url: avatarUrl } : {}),
        }).eq("id", user.id);
        if (avatarUrl) user.avatar_url = avatarUrl;
      }

      const [kycMap, token] = await Promise.all([
        loadKycMap(supabase),
        createSession(supabase, user.id, user.role || "USER"),
      ]);
      return { ok: true as const, token, user: sanitizeDbUser(user, getKycForUser(kycMap, String(user.id))) };
    };

    if (method === "GET" && path === "/api/auth/google/url") {
      const clientId = (Deno.env.get("GOOGLE_CLIENT_ID") || "").trim();
      const clientSecret = (Deno.env.get("GOOGLE_CLIENT_SECRET") || "").trim();
      if (!clientId || !clientSecret) {
        return jsonResponse({
          code: "GOOGLE_OAUTH_NOT_CONFIGURED",
          error: "تسجيل الدخول بحساب Google غير مفعّل بعد: يرجى إضافة GOOGLE_CLIENT_ID و GOOGLE_CLIENT_SECRET في Supabase Edge Secrets.",
        }, 503);
      }

      let redirectUri = `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/api/auth/google/callback`;
      const reqRedirect = String(url.searchParams.get("redirectUri") || "").trim();
      if (reqRedirect) {
        try {
          const parsed = new URL(reqRedirect);
          if (parsed.protocol === "https:" && parsed.pathname.endsWith("/api/auth/google/callback")) {
            redirectUri = parsed.toString();
          }
        } catch {}
      }

      const state = await signOAuthStateEdge(stateSigningSecret, redirectUri);
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: "openid email profile",
        access_type: "online",
        prompt: "select_account",
        state,
      });

      return jsonResponse({
        url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
        redirectUri,
      });
    }

    if (method === "GET" && path === "/api/auth/google/callback") {
      const renderPopupHtml = (payload: Record<string, unknown>, fallbackMsg: string, setCookie?: string) => {
        const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");
        const headers: Record<string, string> = { "Content-Type": "text/html; charset=utf-8" };
        if (setCookie) headers["Set-Cookie"] = setCookie;
        return new Response(
          `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>تسجيل الدخول عبر Google</title></head><body style="background:#06080E;color:#f8fafc;font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;text-align:center;padding:20px;"><div><p>${fallbackMsg}</p></div><script>try{if(window.opener){window.opener.postMessage(${safeJson},'*');setTimeout(function(){window.close();},120);}}catch(e){}</script></body></html>`,
          { status: 200, headers }
        );
      };

      if (url.searchParams.get("error")) {
        return renderPopupHtml({ type: "GOOGLE_OAUTH_ERROR", error: "تم إلغاء تسجيل الدخول عبر حساب Google." }, "تم إلغاء عملية الدخول.");
      }

      const code = String(url.searchParams.get("code") || "").trim();
      const state = String(url.searchParams.get("state") || "").trim();
      const stateCheck = await verifyOAuthStateEdge(stateSigningSecret, state);
      if (!code || !stateCheck.valid) {
        return renderPopupHtml({ type: "GOOGLE_OAUTH_ERROR", error: "انتهت صلاحية جلسة التحقق من Google." }, "انتهت صلاحية الجلسة.");
      }

      const clientId = (Deno.env.get("GOOGLE_CLIENT_ID") || "").trim();
      const clientSecret = (Deno.env.get("GOOGLE_CLIENT_SECRET") || "").trim();
      if (!clientId || !clientSecret) {
        return renderPopupHtml({ type: "GOOGLE_OAUTH_ERROR", error: "إعدادات Google OAuth غير مكتملة." }, "إعدادات Google OAuth غير مكتملة.");
      }

      const redirectUri = stateCheck.redirectUri || `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/api/auth/google/callback`;
      const tokenResp = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          grant_type: "authorization_code",
        }).toString(),
        signal: AbortSignal.timeout(10000),
      });
      const tokenJson: any = await tokenResp.json().catch(() => ({}));
      if (!tokenResp.ok || !tokenJson?.access_token) {
        return renderPopupHtml({ type: "GOOGLE_OAUTH_ERROR", error: "فشل استبدال رمز الدخول مع خوادم Google." }, "فشل التحقق من Google.");
      }

      const infoResp = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
        signal: AbortSignal.timeout(10000),
      });
      const info: any = await infoResp.json().catch(() => ({}));
      if (!infoResp.ok || !info?.email || info?.email_verified !== true) {
        return renderPopupHtml({ type: "GOOGLE_OAUTH_ERROR", error: "يجب أن يكون البريد موثقاً في Google." }, "تعذر التحقق من بريد Google.");
      }

      const authRes = await upsertGoogleVerifiedUserEdge({
        email: String(info.email),
        name: String(info.name || info.given_name || ""),
        picture: info.picture ? String(info.picture) : undefined,
      });
      if (!authRes.ok) {
        return renderPopupHtml({ type: "GOOGLE_OAUTH_ERROR", error: authRes.error }, authRes.error);
      }
      return renderPopupHtml(
        { type: "GOOGLE_OAUTH_SUCCESS", token: authRes.token, user: authRes.user },
        "تم تسجيل الدخول بنجاح!",
        buildSessionSetCookie(authRes.token)
      );
    }

    if (method === "POST" && path === "/api/auth/google") {
      const credential = String(body?.credential || body?.idToken || "").trim();
      const accessToken = String(body?.accessToken || "").trim();
      if (!credential && !accessToken) {
        return jsonResponse({ error: "مطلوب رمز تحقق رسمي من Google (OAuth Token)." }, 400);
      }
      let email = "";
      let name = "";
      let picture = "";
      if (credential) {
        const r = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`, {
          signal: AbortSignal.timeout(8000),
        });
        const data: any = await r.json().catch(() => ({}));
        const expectedCid = (Deno.env.get("GOOGLE_CLIENT_ID") || "").trim();
        if (!r.ok || !data?.email || String(data.email_verified) !== "true") {
          return jsonResponse({ error: "تعذر التحقق من توكن Google." }, 401);
        }
        if (expectedCid && String(data.aud || "") !== expectedCid) {
          return jsonResponse({ error: "تطبيق Google OAuth غير مطابق." }, 401);
        }
        email = String(data.email);
        name = String(data.name || "");
        picture = String(data.picture || "");
      } else {
        const r = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(8000),
        });
        const data: any = await r.json().catch(() => ({}));
        if (!r.ok || !data?.email || data?.email_verified !== true) {
          return jsonResponse({ error: "تعذر التحقق من جلسة Google." }, 401);
        }
        email = String(data.email);
        name = String(data.name || "");
        picture = String(data.picture || "");
      }

      const authRes = await upsertGoogleVerifiedUserEdge({ email, name, picture });
      if (!authRes.ok) return jsonResponse({ error: authRes.error }, authRes.status);
      return jsonResponse({ token: authRes.token, user: authRes.user }, 200, {
        "Set-Cookie": buildSessionSetCookie(authRes.token),
      });
    }

    // Account-bound Notifications Routes (Database-backed, strictly authenticated)
    if (method === "GET" && path === "/api/notifications") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      const list = await loadUserNotifications(supabase, String(user.id), String(user.role || "USER"));
      return jsonResponse({ notifications: list });
    }

    if (method === "POST" && path === "/api/notifications") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      const category = String(body?.category || "system");
      const titleAr = String(body?.titleAr || "").trim();
      const bodyAr = String(body?.bodyAr || "").trim();
      if (!titleAr || !bodyAr) return jsonResponse({ error: "عنوان ونص الإشعار مطلوبان." }, 400);
      const item = await pushAccountNotificationToDb(supabase, String(user.id), category, titleAr, bodyAr, {
        skipWebPush: true,
      });
      return jsonResponse({ notification: item }, 201);
    }

    if (method === "PATCH" && path === "/api/notifications/read") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      const [personalRows, broadcasts, bState] = await Promise.all([
        getKvValue<any[]>(supabase, `user_notifications::${user.id}`, []),
        loadGlobalBroadcasts(supabase),
        loadUserBroadcastState(supabase, String(user.id)),
      ]);
      const markAll = Boolean(body?.all);
      const targetId = String(body?.id || "").trim();
      const updatedPersonal = (Array.isArray(personalRows) ? personalRows : []).map((n: any) =>
        markAll || (targetId && n.id === targetId) ? { ...n, isRead: true } : n
      );
      const nextReadIds = new Set(bState.readIds);
      if (markAll) {
        for (const b of broadcasts) nextReadIds.add(String(b.id));
      } else if (targetId.startsWith("bcast-")) {
        nextReadIds.add(targetId);
      }
      await Promise.all([
        saveUserNotifications(supabase, String(user.id), updatedPersonal),
        saveUserBroadcastState(supabase, String(user.id), {
          readIds: Array.from(nextReadIds),
          clearedBefore: bState.clearedBefore,
        }),
      ]);
      const merged = await loadUserNotifications(supabase, String(user.id), String(user.role || "USER"));
      return jsonResponse({ notifications: merged });
    }

    if (method === "DELETE" && path === "/api/notifications") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      await Promise.all([
        saveUserNotifications(supabase, String(user.id), []),
        saveUserBroadcastState(supabase, String(user.id), { readIds: [], clearedBefore: Date.now() }),
      ]);
      return jsonResponse({ ok: true, notifications: [] });
    }

    // Admin Broadcast Push Notifications (Super Admin Only)
    if (method === "GET" && path === "/api/admin/notifications/broadcasts") {
      const admin = await getAuthUser(req, supabase);
      if (!admin || admin.role !== "ADMIN") return jsonResponse({ error: "صلاحيات المدير العام مطلوبة." }, 403);
      const [broadcasts, usersRes, walletsRes, allPushSubs] = await Promise.all([
        loadGlobalBroadcasts(supabase),
        supabase.from("auth_users").select("id,role"),
        supabase.from("user_wallets").select("user_id,role"),
        getKvValue<Record<string, EdgeWebPushSubscription[]>>(supabase, "web_push_subscriptions", {}),
      ]);
      const subscriberMap = new Map<string, string>();
      for (const u of usersRes.data || []) subscriberMap.set(String(u.id), String(u.role || "USER").toUpperCase());
      for (const w of walletsRes.data || []) {
        const uid = String(w.user_id);
        if (!subscriberMap.has(uid)) subscriberMap.set(uid, String(w.role || "USER").toUpperCase());
      }
      const counts = {
        ALL: subscriberMap.size,
        USERS: Array.from(subscriberMap.values()).filter((r) => r === "USER").length,
        RESELLERS: Array.from(subscriberMap.values()).filter((r) => r === "RESELLER").length,
        STAFF: Array.from(subscriberMap.values()).filter((r) => r === "ADMIN" || r === "MODERATOR").length,
      };
      const pushEnabledCount =
        allPushSubs && typeof allPushSubs === "object" ? Object.keys(allPushSubs).length : 0;
      return jsonResponse({ broadcasts, counts, pushEnabledCount });
    }

    if (method === "POST" && path === "/api/admin/notifications/broadcast") {
      const admin = await getAuthUser(req, supabase);
      if (!admin || admin.role !== "ADMIN") return jsonResponse({ error: "صلاحيات المدير العام مطلوبة." }, 403);
      const titleAr = String(body?.titleAr || "").trim().slice(0, 140);
      const bodyAr = String(body?.bodyAr || "").trim().slice(0, 500);
      const rawCat = String(body?.category || "announcement").trim();
      const category = ["announcement", "system", "wallet", "order"].includes(rawCat) ? rawCat : "announcement";
      const rawAud = String(body?.audience || "ALL").trim().toUpperCase();
      const audience = ["ALL", "USERS", "RESELLERS", "STAFF"].includes(rawAud) ? rawAud : "ALL";
      if (titleAr.length < 2 || bodyAr.length < 2) {
        return jsonResponse({ error: "يرجى إدخال عنوان ونص واضحين للإشعار الدفعي." }, 400);
      }
      let resolvedImageUrl: string | undefined;
      const rawImageDataUrl = typeof body?.imageDataUrl === "string" ? body.imageDataUrl.trim() : "";
      const rawImageUrl = typeof body?.imageUrl === "string" ? body.imageUrl.trim() : "";
      if (rawImageDataUrl) {
        const imgMatch = /^data:(image\/(?:webp|jpeg|jpg|png));base64,([A-Za-z0-9+/=\s]+)$/i.exec(rawImageDataUrl);
        if (!imgMatch) {
          return jsonResponse({ error: "صيغة صورة الإشعار غير مدعومة (يرجى استخدام WebP أو JPG أو PNG)." }, 400);
        }
        const mime = imgMatch[1].toLowerCase() === "image/jpg" ? "image/jpeg" : imgMatch[1].toLowerCase();
        const base64Clean = imgMatch[2].replace(/\s+/g, "");
        const estimatedBytes = Math.floor((base64Clean.length * 3) / 4);
        if (estimatedBytes <= 0 || estimatedBytes > 380 * 1024) {
          return jsonResponse({ error: "حجم الصورة بعد الضغط يتجاوز الحد المسموح (380KB)." }, 400);
        }
        const mediaId = `pm_${Date.now().toString(36)}_${randomHex(4)}`;
        await setKvValue(supabase, `push_media::${mediaId}`, {
          mime,
          base64: base64Clean,
          createdAt: Date.now(),
        });
        const idx = await getKvValue<string[]>(supabase, "push_media_index", []);
        const nextIdx = [mediaId, ...(Array.isArray(idx) ? idx.filter((x) => x !== mediaId) : [])];
        if (nextIdx.length > 25) {
          const staleIds = nextIdx.slice(25);
          await Promise.all(staleIds.map((oldId) => setKvValue(supabase, `push_media::${oldId}`, null).catch(() => {})));
        }
        await setKvValue(supabase, "push_media_index", nextIdx.slice(0, 25));
        const supabaseBase = (Deno.env.get("SUPABASE_URL") || "https://kfraikkxjixyybvlzuce.supabase.co").replace(/\/+$/, "");
        resolvedImageUrl = `${supabaseBase}/functions/v1/api/push/image/${mediaId}`;
      } else if (rawImageUrl && rawImageUrl.startsWith("https://") && isSafeExternalHttpsUrlEdge(rawImageUrl)) {
        resolvedImageUrl = rawImageUrl;
      }

      const [existing, usersRes, walletsRes] = await Promise.all([
        loadGlobalBroadcasts(supabase),
        supabase.from("auth_users").select("id,role"),
        supabase.from("user_wallets").select("user_id,role"),
      ]);
      const subscriberMap = new Map<string, string>();
      for (const u of usersRes.data || []) subscriberMap.set(String(u.id), String(u.role || "USER").toUpperCase());
      for (const w of walletsRes.data || []) {
        const uid = String(w.user_id);
        if (!subscriberMap.has(uid)) subscriberMap.set(uid, String(w.role || "USER").toUpperCase());
      }
      let recipientsCount = 0;
      const targetUserIds: string[] = [];
      for (const [uid, role] of subscriberMap.entries()) {
        if (matchesBroadcastAudience(audience, role)) {
          recipientsCount++;
          targetUserIds.push(uid);
        }
      }
      const record = {
        id: `bcast-${Date.now().toString(36)}-${randomHex(3)}`,
        titleAr,
        bodyAr,
        imageUrl: resolvedImageUrl,
        category,
        audience,
        recipientsCount,
        sentByName: String(admin.name_ar || admin.email || "المدير العام"),
        createdAt: Date.now(),
      };
      await saveGlobalBroadcasts(supabase, [record, ...existing]);
      try {
        await sendEdgeWebPushToUserIds(supabase, targetUserIds, {
          title: titleAr,
          body: bodyAr,
          image: resolvedImageUrl,
          tag: `alisim-bcast-${record.id}`,
          url: "./",
        });
      } catch {
        // Non-blocking background push delivery
      }
      await insertActivityLog(
        supabase,
        "ADMIN_UPDATE",
        `إشعار دفعي للمشتركين: ${titleAr}`,
        `الفئة المستهدفة: ${audience} · عدد المستلمين: ${recipientsCount}`,
        0,
        0
      );
      return jsonResponse(
        { ok: true, broadcast: record, recipientsCount, message: `تم إرسال الإشعار الدفعي بنجاح إلى ${recipientsCount} مشترك!` },
        201
      );
    }

    // KYC Verification Routes (Required before ShamCash top-ups)
    if (method === "GET" && path === "/api/kyc/me") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      const kycMap = await loadKycMap(supabase);
      const rec = kycMap[String(user.id)] || null;
      const kycStatus = rec ? rec.status : "NOT_SUBMITTED";
      return jsonResponse({
        status: kycStatus,
        kycStatus,
        rejectionReason: rec?.rejectionReason || null,
        kycRejectionReason: rec?.rejectionReason || null,
        record: rec,
      });
    }

    if (method === "POST" && path === "/api/kyc/submit") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      const fullName = String(body?.fullName || "").trim();
      const documentNumber = String(body?.documentNumber || "").trim();
      const idFrontImageUrl = String(body?.idFrontImageUrl || "").trim();
      const idBackImageUrl = String(body?.idBackImageUrl || "").trim();
      const selfieWithIdImageUrl = String(body?.selfieWithIdImageUrl || "").trim();

      if (fullName.length < 3 || documentNumber.length < 4) {
        return jsonResponse({ error: "يرجى إدخال الاسم الكامل ورقم الهوية/الجواز بشكل صحيح." }, 400);
      }
      if (
        !isSafeUploadedImageDataUrl(idFrontImageUrl) ||
        !isSafeUploadedImageDataUrl(idBackImageUrl) ||
        !isSafeUploadedImageDataUrl(selfieWithIdImageUrl)
      ) {
        return jsonResponse({ error: "يرجى رفع الصور الثلاث المطلوبة (الهوية من الأمام، من الخلف، وسيلفي مع الهوية) بصيغة صالحة." }, 400);
      }

      const rec = {
        id: `kyc-${user.id}`,
        userId: String(user.id),
        userNameAr: String(user.name_ar),
        userEmail: String(user.email),
        fullName: fullName.slice(0, 120),
        documentNumber: documentNumber.slice(0, 60),
        idFrontImageUrl,
        idBackImageUrl,
        selfieWithIdImageUrl,
        status: "PENDING",
        submittedAt: Date.now(),
      };
      await saveKycRecord(supabase, rec);
      await Promise.all([
        insertActivityLog(supabase, "KYC_SUBMIT", `طلب توثيق هوية جديد — ${user.name_ar}`, `الاسم: ${rec.fullName} · الوثيقة: ${rec.documentNumber}`),
        pushAccountNotificationToDb(supabase, String(user.id), "system", "تم استلام طلب توثيق الهوية بنجاح", "ملفك قيد المراجعة الآن، وسيتم تفعيل الشحن عبر شام كاش فور اعتماد الإدارة."),
      ]);
      return jsonResponse({ ok: true, status: "PENDING", record: rec, user: sanitizeDbUser(user, { kycStatus: "PENDING", kycRejectionReason: null }) }, 201);
    }

    if (method === "GET" && path === "/api/admin/kyc") {
      const reviewer = await getAuthUser(req, supabase);
      if (!reviewer || (reviewer.role !== "ADMIN" && reviewer.role !== "MODERATOR")) {
        return jsonResponse({ error: "صلاحيات الإدارة مطلوبة." }, 403);
      }
      const kycMap = await loadKycMap(supabase);
      const records = Object.values(kycMap).sort((a: any, b: any) => Number(b.submittedAt || 0) - Number(a.submittedAt || 0));
      return jsonResponse({ records });
    }

    if (method === "POST" && path.startsWith("/api/admin/kyc/") && path.endsWith("/review")) {
      const reviewer = await getAuthUser(req, supabase);
      if (!reviewer || (reviewer.role !== "ADMIN" && reviewer.role !== "MODERATOR")) {
        return jsonResponse({ error: "صلاحيات الإدارة مطلوبة." }, 403);
      }
      const targetUserId = decodeURIComponent(path.split("/")[4] || "");
      const action = String(body?.action || "").toUpperCase();
      const reason = String(body?.reason || "").trim().slice(0, 240);
      const kycMap = await loadKycMap(supabase);
      const rec = kycMap[targetUserId];
      if (!rec) return jsonResponse({ error: "طلب توثيق الهوية غير موجود." }, 404);

      if (action === "APPROVE") {
        rec.status = "APPROVED";
        rec.rejectionReason = undefined;
        rec.reviewedAt = Date.now();
        rec.reviewedBy = `${reviewer.name_ar} (${reviewer.role})`;
        await saveKycRecord(supabase, rec);
        await Promise.all([
          insertActivityLog(supabase, "KYC_APPROVE", `اعتماد توثيق الهوية — ${rec.userNameAr}`, `المراجع: ${reviewer.name_ar}`),
          pushAccountNotificationToDb(supabase, targetUserId, "system", "تم توثيق هويتك بنجاح ✓", "أصبح بإمكانك الآن استخدام الشحن التلقائي عبر شام كاش."),
        ]);
      } else {
        rec.status = "REJECTED";
        rec.rejectionReason = reason || "الصور غير واضحة أو البيانات غير متطابقة.";
        rec.reviewedAt = Date.now();
        rec.reviewedBy = `${reviewer.name_ar} (${reviewer.role})`;
        await saveKycRecord(supabase, rec);
        await Promise.all([
          insertActivityLog(supabase, "KYC_REJECT", `رفض توثيق الهوية — ${rec.userNameAr}`, `السبب: ${rec.rejectionReason}`),
          pushAccountNotificationToDb(supabase, targetUserId, "system", "تم رفض طلب توثيق الهوية", `السبب: ${rec.rejectionReason}`),
        ]);
      }
      return jsonResponse({ ok: true, record: rec });
    }

    if (method === "POST" && path === "/api/auth/forgot-password") {
      const email = String(body?.email || "").trim().toLowerCase();
      if (!email.includes("@")) return jsonResponse({ error: "يرجى إدخال بريد إلكتروني صحيح." }, 400);
      const code = String(Math.floor(100000 + Math.random() * 900000));
      await setKvValue(supabase, `pwd_reset::${email}`, { code, expiresAt: Date.now() + 10 * 60_000 });
      return jsonResponse({
        success: true,
        message: "تم إنشاء رمز الاستعادة (صالح لمدة 10 دقائق).",
        previewResetCode: code,
      });
    }

    if (method === "POST" && path === "/api/auth/reset-password") {
      const email = String(body?.email || "").trim().toLowerCase();
      const code = String(body?.code || "").trim();
      const newPassword = String(body?.newPassword || "");
      const saved = await getKvValue<{ code: string; expiresAt: number } | null>(supabase, `pwd_reset::${email}`, null);
      if (!saved || Date.now() > saved.expiresAt || saved.code !== code) {
        return jsonResponse({ error: "رمز الاستعادة غير صحيح أو منتهي الصلاحية." }, 400);
      }
      const { salt, hash } = await hashPassword(newPassword);
      await supabase.from("auth_users").update({ password_salt: salt, password_hash: hash }).eq("email", email);
      return jsonResponse({ success: true, message: "تم تحديث كلمة المرور بنجاح! يمكنك تسجيل الدخول الآن." });
    }

    if (method === "POST" && path === "/api/auth/profile") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      const nameAr = String(body?.nameAr || user.name_ar).trim();
      const avatarUrl = body?.avatarUrl ? String(body.avatarUrl).trim() : null;
      await supabase.from("auth_users").update({ name_ar: nameAr, avatar_url: avatarUrl }).eq("id", user.id);
      user.name_ar = nameAr;
      user.avatar_url = avatarUrl;
      const kycMap = await loadKycMap(supabase);
      return jsonResponse({ user: sanitizeDbUser(user, getKycForUser(kycMap, String(user.id))) });
    }

    if (method === "POST" && path === "/api/auth/logout") {
      const header = req.headers.get("authorization") || "";
      const cookies = parseCookiesEdge(req.headers.get("cookie"));
      const tokens = new Set<string>();
      if (header.startsWith("Bearer ")) {
        const t = header.slice(7).trim();
        if (t) tokens.add(t);
      }
      if (cookies[SESSION_COOKIE_NAME]) {
        tokens.add(cookies[SESSION_COOKIE_NAME]);
      }
      for (const t of tokens) {
        await supabase.from("auth_sessions").delete().eq("token", t);
      }
      return jsonResponse({ success: true }, 200, {
        "Set-Cookie": buildSessionClearCookie(),
      });
    }

    // ------------------------------------------------------------------------
    // 5. TOP-UPS, SHAMCASH MACRODROID & DIRECT REAL VERIFICATION
    // ------------------------------------------------------------------------
    if (method === "GET" && path === "/api/topups") {
      const { data: rows } = await supabase.from("topup_requests").select("*").order("created_at", { ascending: false }).limit(200);
      const mapped = (rows || []).map((t: any) => ({
        id: String(t.id),
        userId: String(t.user_id),
        userNameAr: String(t.user_name_ar || "عميل المنصة"),
        gatewayId: String(t.gateway_id),
        gatewayNameAr: String(t.gateway_name_ar || t.gateway_id),
        referenceId: String(t.reference_id),
        amountOriginal: Number(t.amount_original || 0),
        currencyOriginal: (t.currency_original || "USD") as "USD" | "USDT" | "SYP" | "TRY",
        equivalentUsd: Number(t.equivalent_usd || 0),
        equivalentSyp: Number(t.equivalent_syp || 0),
        status: (t.status || "PENDING") as "PENDING" | "APPROVED" | "REJECTED",
        rejectionReason: t.rejection_reason || undefined,
        createdAt: t.created_at ? new Date(t.created_at).getTime() : Date.now(),
        processedAt: t.processed_at ? new Date(t.processed_at).getTime() : undefined,
      }));
      return jsonResponse({ requests: mapped, topUps: mapped });
    }

    if (method === "POST" && path === "/api/topups") {
      const authUser = await getAuthUser(req, supabase);
      const cfg = await getAppSettings(supabase);
      const { gatewayId, gatewayNameAr, referenceId, amountOriginal, currencyOriginal } = body;
      const cleanRef = String(referenceId || "").trim();
      const numAmount = Number(amountOriginal);
      const rawCur = String(currencyOriginal || "USD").trim().toUpperCase();
      const normCurrency = ["USD", "USDT", "SYP", "TRY"].includes(rawCur) ? rawCur : "USD";
      const sypRate = Math.max(100, Number(cfg.usdToSypRate || 14800));
      const tryRate = Math.max(1, Number(cfg.usdToTryRate || 42));
      const computedEqUsd =
        normCurrency === "SYP"
          ? numAmount / sypRate
          : normCurrency === "TRY"
          ? numAmount / tryRate
          : numAmount;
      const eqUsd = Number(computedEqUsd.toFixed(4));
      const eqSyp = normCurrency === "SYP" ? Math.round(numAmount) : Math.round(eqUsd * sypRate);
      if (!gatewayId || !cleanRef || !Number.isFinite(numAmount) || numAmount <= 0 || !Number.isFinite(eqUsd) || eqUsd <= 0) {
        return jsonResponse({ error: "بيانات طلب الشحن غير مكتملة." }, 400);
      }

      const gwLookupKey = String(gatewayId).trim();
      const safeGwLookup = /^[A-Za-z0-9._-]{1,80}$/.test(gwLookupKey) ? gwLookupKey : "";
      const { data: gwRows } = safeGwLookup
        ? await supabase
            .from("payment_gateways")
            .select("id,code,name_ar,currency,min_topup_amount")
            .or(`id.eq.${safeGwLookup},code.eq.${safeGwLookup.toLowerCase()}`)
            .limit(1)
        : { data: [] };
      const matchedGw = Array.isArray(gwRows) && gwRows.length > 0 ? gwRows[0] : null;
      if (matchedGw) {
        const baseMin = Math.max(0.1, Number(matchedGw.min_topup_amount || 1));
        const gwCur = String(matchedGw.currency || "USD").toUpperCase();
        let requiredMinInSubmittedCur = baseMin;
        if (normCurrency === "SYP" && gwCur !== "SYP") {
          requiredMinInSubmittedCur = Math.max(1000, Math.round(baseMin * sypRate));
        } else if (normCurrency !== "SYP" && gwCur === "SYP") {
          requiredMinInSubmittedCur = Math.max(0.1, Number((baseMin / sypRate).toFixed(2)));
        }
        if (numAmount < requiredMinInSubmittedCur * 0.999) {
          const unitLabel = normCurrency === "SYP" ? "ل.س" : normCurrency;
          return jsonResponse(
            {
              error: `الحد الأدنى للشحن عبر ${String(matchedGw.name_ar || gatewayNameAr || gatewayId)} هو ${requiredMinInSubmittedCur.toLocaleString("en-US")} ${unitLabel}.`,
            },
            400
          );
        }
      }

      const { data: dup } = await supabase
        .from("topup_requests")
        .select("id")
        .ilike("reference_id", cleanRef)
        .in("status", ["PENDING", "APPROVED"])
        .limit(1);
      if (dup && dup.length > 0) {
        return jsonResponse({ code: "DUPLICATE_REFERENCE_ID", error: "رقم عملية التحويل هذا تم استخدامه مسبقاً في طلب آخر!" }, 409);
      }

      const topUpId = `topup-${Date.now().toString(36)}-${randomHex(2)}`;
      const nowIso = new Date().toISOString();
      await supabase.from("topup_requests").insert({
        id: topUpId,
        user_id: authUser?.id || "guest",
        user_name_ar: authUser?.name_ar || "عميل المنصة",
        gateway_id: String(gatewayId),
        gateway_name_ar: String(gatewayNameAr || gatewayId),
        reference_id: cleanRef,
        amount_original: numAmount,
        currency_original: normCurrency,
        equivalent_usd: Number(eqUsd.toFixed(2)),
        equivalent_syp: eqSyp,
        status: "PENDING",
        created_at: nowIso,
      });

      // Fetch newly inserted row (ShamCash remains PENDING for manual admin verification)
      let { data: checkRow } = await supabase.from("topup_requests").select("*").eq("id", topUpId).maybeSingle();

      const isSyriatel = /syriatel|سيرياتيل/i.test(String(gatewayId)) || /syriatel|سيرياتيل/i.test(String(gatewayNameAr || ""));
      if (checkRow && checkRow.status === "PENDING" && isSyriatel && authUser) {
        const normRef = cleanRef.toUpperCase().replace(/[^A-Z0-9]/g, "");
        const syPool = await getKvValue<Record<string, any>>(supabase, "syriatel_incoming_transfers", {});
        const incomingSy = syPool && typeof syPool === "object" ? syPool[normRef] : null;
        if (incomingSy && incomingSy.status === "UNCLAIMED") {
          const syEqUsd = Number(Number(incomingSy.equivalentUsd || 0).toFixed(2));
          if (syEqUsd > 0 && Math.abs(eqUsd - syEqUsd) <= Math.max(0.08, syEqUsd * 0.025)) {
            syPool[normRef] = { ...incomingSy, status: "CLAIMED", matchedTopUpId: topUpId, claimedByUserId: authUser.id, claimedAt: Date.now() };
            await setKvValue(supabase, "syriatel_incoming_transfers", syPool);
            const { data: w0 } = await supabase.from("user_wallets").select("balance_usd").eq("user_id", authUser.id).maybeSingle();
            const nextBal = Number((Number(w0?.balance_usd ?? authUser.balance_usd ?? 0) + syEqUsd).toFixed(2));
            await Promise.all([
              supabase.from("topup_requests").update({ status: "APPROVED", equivalent_usd: syEqUsd, processed_at: new Date().toISOString() }).eq("id", topUpId),
              supabase.from("user_wallets").upsert({ user_id: authUser.id, balance_usd: nextBal, updated_at: new Date().toISOString() }, { onConflict: "user_id" }),
              supabase.from("auth_users").update({ balance_usd: nextBal }).eq("id", authUser.id),
            ]);
            checkRow = { ...checkRow, status: "APPROVED", equivalent_usd: syEqUsd };
          }
        }
      }

      const autoApproved = checkRow?.status === "APPROVED";
      let newBalanceUsd: number | undefined;
      if (autoApproved && authUser) {
        const { data: w } = await supabase.from("user_wallets").select("balance_usd").eq("user_id", authUser.id).maybeSingle();
        if (w) {
          newBalanceUsd = Number(w.balance_usd || 0);
          await Promise.all([
            supabase.from("auth_users").update({ balance_usd: newBalanceUsd }).eq("id", authUser.id),
            pushAccountNotificationToDb(
              supabase,
              String(authUser.id),
              "wallet",
              `تم شحن رصيدك فوراً عبر سيرياتيل كاش (+$${Number(checkRow?.equivalent_usd ?? eqUsd).toFixed(2)})`,
              `تمت مطابقة الحوالة #${cleanRef} تلقائياً وإضافة الرصيد لمحفظتك فوراً.`
            ),
          ]);
        }
      }

      return jsonResponse({
        topUp: {
          id: topUpId,
          userId: authUser?.id || "guest",
          userNameAr: authUser?.name_ar || "عميل المنصة",
          gatewayId: String(gatewayId),
          gatewayNameAr: String(gatewayNameAr || gatewayId),
          referenceId: cleanRef,
          amountOriginal: numAmount,
          currencyOriginal: normCurrency,
          equivalentUsd: Number((checkRow?.equivalent_usd ?? eqUsd).toFixed(2)),
          equivalentSyp: Math.round(Number(checkRow?.equivalent_syp ?? eqSyp)),
          status: checkRow?.status || "PENDING",
          createdAt: Date.now(),
        },
        autoApproved,
        newBalanceUsd,
      });
    }

    if (method === "GET" && path.startsWith("/api/topups/") && path.endsWith("/status")) {
      const authUser = await getAuthUser(req, supabase);
      if (!authUser) return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      const topUpId = decodeURIComponent(path.split("/")[3] || "");
      let { data: row } = await supabase.from("topup_requests").select("*").eq("id", topUpId).maybeSingle();
      if (!row) return jsonResponse({ error: "طلب الشحن غير موجود." }, 404);
      if (String(row.user_id) !== String(authUser.id) && authUser.role !== "ADMIN" && authUser.role !== "MODERATOR") {
        return jsonResponse({ error: "غير مصرح." }, 403);
      }

      if (row.status === "PENDING" && /syriatel|سيرياتيل/i.test(`${row.gateway_id} ${row.gateway_name_ar}`)) {
        const normRef = String(row.reference_id || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
        const syPool = await getKvValue<Record<string, any>>(supabase, "syriatel_incoming_transfers", {});
        const incomingSy = syPool && typeof syPool === "object" ? syPool[normRef] : null;
        if (incomingSy && incomingSy.status === "UNCLAIMED") {
          const syEqUsd = Number(Number(incomingSy.equivalentUsd || 0).toFixed(2));
          const reqUsd = Number(row.equivalent_usd || 0);
          if (syEqUsd > 0 && Math.abs(reqUsd - syEqUsd) <= Math.max(0.08, syEqUsd * 0.025)) {
            syPool[normRef] = { ...incomingSy, status: "CLAIMED", matchedTopUpId: row.id, claimedByUserId: row.user_id, claimedAt: Date.now() };
            await setKvValue(supabase, "syriatel_incoming_transfers", syPool);
            const { data: w0 } = await supabase.from("user_wallets").select("balance_usd").eq("user_id", row.user_id).maybeSingle();
            const nextBal = Number((Number(w0?.balance_usd ?? 0) + syEqUsd).toFixed(2));
            await Promise.all([
              supabase.from("topup_requests").update({ status: "APPROVED", equivalent_usd: syEqUsd, processed_at: new Date().toISOString() }).eq("id", row.id),
              supabase.from("user_wallets").upsert({ user_id: row.user_id, balance_usd: nextBal, updated_at: new Date().toISOString() }, { onConflict: "user_id" }),
              supabase.from("auth_users").update({ balance_usd: nextBal }).eq("id", row.user_id),
              pushAccountNotificationToDb(
                supabase,
                String(row.user_id),
                "wallet",
                `تم شحن رصيدك تلقائياً عبر سيرياتيل كاش (+$${syEqUsd.toFixed(2)})`,
                `تمت مطابقة الحوالة #${row.reference_id} تلقائياً وإضافة الرصيد لمحفظتك بنجاح.`
              ),
            ]);
            row = { ...row, status: "APPROVED", equivalent_usd: syEqUsd };
          }
        }
      }

      let newBalanceUsd: number | undefined;
      if (row.status === "APPROVED") {
        const { data: w } = await supabase.from("user_wallets").select("balance_usd").eq("user_id", row.user_id).maybeSingle();
        if (w) {
          newBalanceUsd = Number(w.balance_usd || 0);
          await supabase.from("auth_users").update({ balance_usd: newBalanceUsd }).eq("id", row.user_id);
        }
      }

      const mappedTopUp = {
        id: String(row.id),
        userId: String(row.user_id),
        userNameAr: String(row.user_name_ar || "عميل المنصة"),
        gatewayId: String(row.gateway_id),
        gatewayNameAr: String(row.gateway_name_ar || row.gateway_id),
        referenceId: String(row.reference_id),
        amountOriginal: Number(row.amount_original || 0),
        currencyOriginal: row.currency_original || "USD",
        equivalentUsd: Number(row.equivalent_usd || 0),
        equivalentSyp: Number(row.equivalent_syp || 0),
        status: row.status,
        rejectionReason: row.rejection_reason || undefined,
        createdAt: row.created_at ? new Date(row.created_at).getTime() : Date.now(),
        processedAt: row.processed_at ? new Date(row.processed_at).getTime() : undefined,
      };

      return jsonResponse({
        status: row.status,
        autoApproved: row.status === "APPROVED",
        newBalanceUsd,
        walletUsd: newBalanceUsd,
        request: mappedTopUp,
        topUp: mappedTopUp,
      });
    }

    if (method === "POST" && path.startsWith("/api/topups/") && path.endsWith("/review")) {
      const reviewer = await getAuthUser(req, supabase);
      if (!reviewer || (reviewer.role !== "ADMIN" && reviewer.role !== "MODERATOR")) {
        return jsonResponse({ error: "صلاحيات الإدارة مطلوبة." }, 403);
      }
      const id = path.split("/")[3];
      const action = String(body?.action || "").toUpperCase();
      const reason = String(body?.reason || "").trim();
      const { data: item } = await supabase.from("topup_requests").select("*").eq("id", id).maybeSingle();
      if (!item) return jsonResponse({ error: "طلب الشحن غير موجود." }, 404);
      if (item.status !== "PENDING") return jsonResponse({ error: "تمت معالجة هذا الطلب مسبقاً." }, 400);

      let nextBal: number | undefined;
      if (action === "APPROVE") {
        const [{ data: w }, { data: uRow }] = await Promise.all([
          supabase.from("user_wallets").select("*").eq("user_id", item.user_id).maybeSingle(),
          supabase.from("auth_users").select("*").eq("id", item.user_id).maybeSingle(),
        ]);
        const currentBal = Number(w?.balance_usd ?? uRow?.balance_usd ?? 0);
        nextBal = Number((currentBal + Number(item.equivalent_usd || 0)).toFixed(2));
        await Promise.all([
          supabase.from("topup_requests").update({ status: "APPROVED", processed_at: new Date().toISOString() }).eq("id", id),
          supabase.from("user_wallets").upsert({
            user_id: item.user_id,
            user_name_ar: uRow?.name_ar || item.user_name_ar || "عميل المنصة",
            email_or_phone: uRow?.email || w?.email_or_phone || item.user_id,
            balance_usd: nextBal,
            total_spent_usd: Number(w?.total_spent_usd ?? uRow?.total_spent_usd ?? 0),
            orders_count: Number(w?.orders_count ?? uRow?.orders_count ?? 0),
            role: uRow?.role || w?.role || "USER",
            vip_discount_percent: Number(w?.vip_discount_percent ?? uRow?.reseller_discount_percent ?? 0),
            updated_at: new Date().toISOString(),
          }, { onConflict: "user_id" }),
          supabase.from("auth_users").update({ balance_usd: nextBal }).eq("id", item.user_id),
          insertActivityLog(supabase, "TOPUP_APPROVE", `اعتماد شحن رصيد #${item.reference_id}`, `اعتماد $${item.equivalent_usd}`, Number(item.equivalent_usd || 0), 0),
          pushAccountNotificationToDb(
            supabase,
            String(item.user_id),
            "wallet",
            `تم اعتماد شحن رصيدك (+$${Number(item.equivalent_usd || 0).toFixed(2)})`,
            `تمت إضافة الرصيد من طلب ${item.gateway_name_ar} (#${item.reference_id}) بنجاح.`
          ),
        ]);
        item.status = "APPROVED";
      } else {
        const finalReason = reason || "تعذر التحقق من الإشعار";
        await Promise.all([
          supabase
            .from("topup_requests")
            .update({ status: "REJECTED", rejection_reason: finalReason, processed_at: new Date().toISOString() })
            .eq("id", id),
          pushAccountNotificationToDb(
            supabase,
            String(item.user_id),
            "wallet",
            `تم رفض طلب الشحن (#${item.reference_id})`,
            `البوابة: ${item.gateway_name_ar} — السبب: ${finalReason}`
          ),
        ]);
        item.status = "REJECTED";
        item.rejection_reason = finalReason;
      }

      return jsonResponse({
        newBalanceUsd: nextBal,
        topUp: {
          id: String(item.id),
          userId: String(item.user_id),
          userNameAr: String(item.user_name_ar),
          gatewayId: String(item.gateway_id),
          gatewayNameAr: String(item.gateway_name_ar),
          referenceId: String(item.reference_id),
          amountOriginal: Number(item.amount_original),
          currencyOriginal: item.currency_original,
          equivalentUsd: Number(item.equivalent_usd),
          equivalentSyp: Number(item.equivalent_syp),
          status: item.status,
          rejectionReason: item.rejection_reason,
          createdAt: new Date(item.created_at).getTime(),
          processedAt: Date.now(),
        },
      });
    }

    if (method === "POST" && path === "/api/webhooks/syriatel") {
      const creds = await getEffectivePaymentApiCredentialsEdge(supabase);
      const secret = creds.syriatelWebhookSecret;
      if (!secret) {
        await appendWebhookDebugLogEdge(supabase, {
          endpoint: "api/webhooks/syriatel",
          status: 503,
          outcome: "SECRET_NOT_CONFIGURED",
          contentType: reqContentType,
          detail: "SYRIATEL_WEBHOOK_SECRET is not configured.",
        });
        return jsonResponse({ ok: false, error: "مفتاح أمان سيرياتيل كاش (SYRIATEL_WEBHOOK_SECRET) غير مضبوط بعد." }, 503);
      }
      const provided = String(req.headers.get("x-webhook-secret") || url.searchParams.get("secret") || "").trim();
      if (!provided || !timingSafeEqualString(provided, secret)) {
        await appendWebhookDebugLogEdge(supabase, {
          endpoint: "api/webhooks/syriatel",
          status: 401,
          outcome: "UNAUTHORIZED",
          contentType: reqContentType,
          detail: "Invalid x-webhook-secret for Syriatel Cash.",
        });
        return jsonResponse({ ok: false, error: "Unauthorized: invalid x-webhook-secret." }, 401);
      }
      const parsed = parseTransferPayloadEdge({
        ...(body || {}),
        currency: body?.currency || "SYP",
        sourceApp: body?.sourceApp || "SyriatelCash",
      });
      if (!parsed.ok) {
        const statusCode = parsed.code === "IGNORED_NON_CREDIT_NOTIFICATION" ? 202 : 422;
        await appendWebhookDebugLogEdge(supabase, {
          endpoint: "api/webhooks/syriatel",
          status: statusCode,
          outcome: parsed.code,
          contentType: reqContentType,
          rawPreview: parsed.rawText || rawBodyText,
          detail: parsed.error,
        });
        return jsonResponse({ ok: false, code: parsed.code, error: parsed.error }, statusCode);
      }

      const [pool, cfg] = await Promise.all([
        getKvValue<Record<string, any>>(supabase, "syriatel_incoming_transfers", {}),
        getAppSettings(supabase),
      ]);
      const map = pool && typeof pool === "object" ? { ...pool } : {};
      if (map[parsed.data.normalizedTxId]) {
        return jsonResponse({ ok: false, outcome: "DUPLICATE", transaction_id: parsed.data.normalizedTxId, error: "رقم العملية مسجل مسبقاً." }, 409);
      }
      const currency = parsed.data.currency || "SYP";
      const equivalentUsd = Number(
        (currency === "SYP"
          ? parsed.data.amount / (cfg.usdToSypRate || 15175)
          : currency === "TRY"
          ? parsed.data.amount / (cfg.usdToTryRate || 50.5)
          : parsed.data.amount
        ).toFixed(2)
      );
      const entry: Record<string, any> = {
        id: `sy-${Date.now().toString(36)}-${randomHex(3)}`,
        transactionId: parsed.data.transactionId,
        normalizedTxId: parsed.data.normalizedTxId,
        amount: parsed.data.amount,
        currency,
        equivalentUsd,
        rawText: parsed.data.rawText,
        sourceApp: parsed.data.sourceApp || "SyriatelCash",
        status: "UNCLAIMED",
        receivedAt: Date.now(),
      };

      const { data: pendingRows } = await supabase
        .from("topup_requests")
        .select("*")
        .eq("status", "PENDING")
        .ilike("reference_id", parsed.data.transactionId)
        .limit(5);
      const matchedDb = (pendingRows || []).find((r: any) => /syriatel|سيرياتيل/i.test(`${r.gateway_id} ${r.gateway_name_ar}`));

      if (matchedDb) {
        const reqUsd = Number(matchedDb.equivalent_usd || 0);
        const sameCur =
          String(matchedDb.currency_original || "").toUpperCase() === currency &&
          Math.abs(Number(matchedDb.amount_original || 0) - parsed.data.amount) <= Math.max(100, parsed.data.amount * 0.02);
        if (sameCur || Math.abs(reqUsd - equivalentUsd) <= Math.max(0.08, equivalentUsd * 0.025)) {
          entry.status = "CLAIMED";
          entry.matchedTopUpId = matchedDb.id;
          entry.claimedByUserId = matchedDb.user_id;
          entry.claimedAt = Date.now();
          map[parsed.data.normalizedTxId] = entry;
          await setKvValue(supabase, "syriatel_incoming_transfers", map);
          const { data: w0 } = await supabase.from("user_wallets").select("balance_usd").eq("user_id", matchedDb.user_id).maybeSingle();
          const nextBal = Number((Number(w0?.balance_usd ?? 0) + equivalentUsd).toFixed(2));
          await Promise.all([
            supabase.from("topup_requests").update({ status: "APPROVED", equivalent_usd: equivalentUsd, processed_at: new Date().toISOString() }).eq("id", matchedDb.id),
            supabase.from("user_wallets").upsert({ user_id: matchedDb.user_id, balance_usd: nextBal, updated_at: new Date().toISOString() }, { onConflict: "user_id" }),
            supabase.from("auth_users").update({ balance_usd: nextBal }).eq("id", matchedDb.user_id),
            pushAccountNotificationToDb(
              supabase,
              String(matchedDb.user_id),
              "wallet",
              `تم شحن رصيدك تلقائياً عبر سيرياتيل كاش (+$${equivalentUsd.toFixed(2)})`,
              `تمت مطابقة الحوالة #${parsed.data.normalizedTxId} تلقائياً وإضافة الرصيد لمحفظتك بنجاح.`
            ),
          ]);
          return jsonResponse({ ok: true, outcome: "MATCHED_AND_CREDITED", transaction_id: parsed.data.normalizedTxId, equivalent_usd: equivalentUsd, topup_id: matchedDb.id });
        }
      }

      map[parsed.data.normalizedTxId] = entry;
      await setKvValue(supabase, "syriatel_incoming_transfers", map);
      return jsonResponse({ ok: true, outcome: "SAVED_UNCLAIMED", transaction_id: parsed.data.normalizedTxId, equivalent_usd: equivalentUsd });
    }

    if (method === "GET" && path === "/api/admin/payment-api-credentials") {
      const admin = await getAuthUser(req, supabase);
      if (!admin || admin.role !== "ADMIN") return jsonResponse({ error: "صلاحيات المدير العام مطلوبة." }, 403);
      const creds = await getEffectivePaymentApiCredentialsEdge(supabase);
      return jsonResponse({
        hasBinanceKey: Boolean(creds.binanceApiKey),
        maskedBinanceKey: creds.binanceApiKey ? maskKey(creds.binanceApiKey) : "",
        hasBinanceSecret: Boolean(creds.binanceApiSecret),
        binanceApiBaseUrl: creds.binanceApiBaseUrl,
        hasTrongridKey: Boolean(creds.trongridApiKey),
        maskedTrongridKey: creds.trongridApiKey ? maskKey(creds.trongridApiKey) : "",
        hasBscscanKey: Boolean(creds.bscscanApiKey),
        maskedBscscanKey: creds.bscscanApiKey ? maskKey(creds.bscscanApiKey) : "",
        hasSyriatelSecret: Boolean(creds.syriatelWebhookSecret),
      });
    }

    if (method === "POST" && path === "/api/admin/payment-api-credentials") {
      const admin = await getAuthUser(req, supabase);
      if (!admin || admin.role !== "ADMIN") return jsonResponse({ error: "صلاحيات المدير العام مطلوبة." }, 403);
      const existing = await getKvValue<Partial<PaymentApiCredentialsEdge>>(supabase, "payment_api_credentials", {});
      const next: Partial<PaymentApiCredentialsEdge> = existing && typeof existing === "object" ? { ...existing } : {};

      if (typeof body?.binanceApiKey === "string" && body.binanceApiKey.trim()) next.binanceApiKey = body.binanceApiKey.trim();
      if (typeof body?.binanceApiSecret === "string" && body.binanceApiSecret.trim()) next.binanceApiSecret = body.binanceApiSecret.trim();
      if (typeof body?.binanceApiBaseUrl === "string") {
        const cleanUrl = body.binanceApiBaseUrl.trim().replace(/\/+$/, "");
        if (cleanUrl && !isSafeExternalHttpsUrlEdge(cleanUrl)) {
          return jsonResponse({ error: "رابط وسيط Binance يجب أن يبدأ بـ https:// وعنوان عام آمن." }, 400);
        }
        next.binanceApiBaseUrl = cleanUrl;
      }
      if (typeof body?.trongridApiKey === "string" && body.trongridApiKey.trim()) next.trongridApiKey = body.trongridApiKey.trim();
      if (typeof body?.bscscanApiKey === "string" && body.bscscanApiKey.trim()) next.bscscanApiKey = body.bscscanApiKey.trim();
      if (typeof body?.syriatelWebhookSecret === "string" && body.syriatelWebhookSecret.trim()) {
        if (body.syriatelWebhookSecret.trim().length < 12) {
          return jsonResponse({ error: "مفتاح أمان سيرياتيل كاش يجب أن يكون 12 محرفاً على الأقل." }, 400);
        }
        next.syriatelWebhookSecret = body.syriatelWebhookSecret.trim();
      }
      await setKvValue(supabase, "payment_api_credentials", next);
      const creds = await getEffectivePaymentApiCredentialsEdge(supabase);
      return jsonResponse({
        ok: true,
        hasBinanceKey: Boolean(creds.binanceApiKey),
        maskedBinanceKey: creds.binanceApiKey ? maskKey(creds.binanceApiKey) : "",
        hasBinanceSecret: Boolean(creds.binanceApiSecret),
        binanceApiBaseUrl: creds.binanceApiBaseUrl,
        hasTrongridKey: Boolean(creds.trongridApiKey),
        maskedTrongridKey: creds.trongridApiKey ? maskKey(creds.trongridApiKey) : "",
        hasBscscanKey: Boolean(creds.bscscanApiKey),
        maskedBscscanKey: creds.bscscanApiKey ? maskKey(creds.bscscanApiKey) : "",
        hasSyriatelSecret: Boolean(creds.syriatelWebhookSecret),
      });
    }

    if (method === "POST" && path === "/api/admin/payments/test-connections") {
      const admin = await getAuthUser(req, supabase);
      if (!admin || admin.role !== "ADMIN") return jsonResponse({ error: "صلاحيات المدير العام مطلوبة." }, 403);
      const [creds, { data: gwRows }] = await Promise.all([
        getEffectivePaymentApiCredentialsEdge(supabase),
        supabase.from("payment_gateways").select("code,account_address,is_enabled"),
      ]);
      const gwMap = new Map<string, any>();
      for (const r of gwRows || []) gwMap.set(String(r.code || "").toLowerCase(), r);
      const results: Record<string, { ok: boolean; status: string; details: string; code?: string }> = {};

      const trcWallet = String(gwMap.get("usdt_trc20")?.account_address || "").trim();
      if (!trcWallet) {
        results.usdt_trc20 = { ok: false, status: "غير مضبوط", details: "عنوان محفظة TRC20 غير محفوظ." };
      } else {
        try {
          const headers: Record<string, string> = { Accept: "application/json" };
          if (creds.trongridApiKey) headers["TRON-PRO-API-KEY"] = creds.trongridApiKey;
          const r = await fetch(
            `https://api.trongrid.io/v1/accounts/${encodeURIComponent(trcWallet)}/transactions/trc20?only_confirmed=true&limit=3&contract_address=${USDT_TRC20_CONTRACT}`,
            { headers, signal: AbortSignal.timeout(8000) }
          );
          if (r.ok) {
            const j: any = await r.json().catch(() => ({}));
            results.usdt_trc20 = {
              ok: true,
              status: "متصل وتلقائي 100% ✓",
              details: `TronGrid + TronScan يعملان مباشرة (${Array.isArray(j?.data) ? j.data.length : 0} حركات حديثة)`,
            };
          } else {
            results.usdt_trc20 = { ok: false, status: `خطأ شبكة (${r.status})`, details: "تعذر الاستعلام من TronGrid." };
          }
        } catch {
          results.usdt_trc20 = { ok: false, status: "تعذر الوصول", details: "تعذر الوصول إلى عقدة TRON." };
        }
      }

      const bepWallet = String(gwMap.get("usdt_bep20")?.account_address || "").trim();
      if (!bepWallet) {
        results.usdt_bep20 = { ok: false, status: "غير مضبوط", details: "عنوان محفظة BEP20 غير محفوظ." };
      } else {
        try {
          const blockHex = await callBscJsonRpc("eth_blockNumber", []);
          const blockNum = typeof blockHex === "string" ? parseInt(blockHex, 16) : 0;
          results.usdt_bep20 = {
            ok: blockNum > 0,
            status: blockNum > 0 ? "متصل وتلقائي 100% ✓" : "استجابة غير مكتملة",
            details: blockNum > 0 ? `BSC RPC متصل مباشرة (بلوك #${blockNum.toLocaleString("en-US")})` : "تعذر قراءة البلوك.",
          };
        } catch {
          results.usdt_bep20 = { ok: false, status: "تعذر الوصول", details: "تعذر الاتصال بعقد BSC." };
        }
      }

      if (!creds.binanceApiKey || !creds.binanceApiSecret) {
        results.binance = { ok: false, status: "مفاتيح غير مضبوطة", code: "MISSING_KEYS", details: "أدخل مفاتيح Binance API بصلاحية القراءة فقط." };
      } else {
        const hosts = Array.from(new Set([creds.binanceApiBaseUrl, "https://api.binance.com", "https://api-gcp.binance.com", "https://api1.binance.com"].filter(Boolean)));
        const keyPairs: Array<[string, string, boolean]> = [
          [creds.binanceApiKey, creds.binanceApiSecret, false],
          [creds.binanceApiSecret, creds.binanceApiKey, true],
        ];
        let ok = false;
        let saw451 = false;
        let lastStatus = 0;
        let lastCode = 0;
        let lastErr = "";

        outerBinanceProbe: for (const host of hosts) {
          for (const [kId, kSec, isSwapped] of keyPairs) {
            try {
              const q = `timestamp=${Date.now()}&recvWindow=10000&limit=5`;
              const sig = await hmacSha256Hex(kSec, q);
              const r = await fetch(`${host}/sapi/v1/pay/transactions?${q}&signature=${sig}`, {
                headers: { "X-MBX-APIKEY": kId },
                signal: AbortSignal.timeout(8000),
              });
              lastStatus = r.status;
              if (r.ok) {
                ok = true;
                results.binance = {
                  ok: true,
                  status: "متصل وتلقائي 100% ✓",
                  details: `تم الاتصال المباشر بنجاح عبر ${new URL(host).hostname}${isSwapped ? " (تم تصحيح ترتيب Key/Secret تلقائياً)" : ""}.`,
                };
                break outerBinanceProbe;
              }
              const eb: any = await r.json().catch(() => ({}));
              lastCode = Number(eb?.code || 0);
              lastErr = String(eb?.msg || r.statusText || "");
              if (r.status === 451) {
                saw451 = true;
                break; // try next host
              }
              if (lastCode === -2008 && !isSwapped) {
                continue; // try swapped pair once
              }
              break outerBinanceProbe;
            } catch (e: any) {
              lastErr = String(e?.message || "Network error");
              break;
            }
          }
        }

        if (!ok && saw451 && req.headers.get("x-alisim-relay") !== "1") {
          try {
            const relayHeaders: Record<string, string> = {
              "x-region": "eu-central-1",
              "x-alisim-relay": "1",
              "Content-Type": "application/json",
            };
            const authHeader = req.headers.get("authorization");
            if (authHeader) relayHeaders["Authorization"] = authHeader;
            const cookieHeader = req.headers.get("cookie");
            if (cookieHeader) relayHeaders["Cookie"] = cookieHeader;
            const relayResp = await fetch(`${supabaseUrl}/functions/v1/api/admin/payments/test-connections`, {
              method: "POST",
              headers: relayHeaders,
              signal: AbortSignal.timeout(15000),
            });
            if (relayResp.ok) {
              const relayJson = await relayResp.json();
              return jsonResponse(relayJson, 200);
            }
          } catch {}
        }

        if (!ok) {
          if (saw451) {
            results.binance = {
              ok: false,
              status: "حظر جغرافي (HTTP 451)",
              code: "GEO_BLOCKED_451",
              details: "خادم الاستضافة محظور جغرافياً من Binance (HTTP 451). أضف رابط وسيط Cloudflare Worker في الخانة أعلاه.",
            };
          } else if (lastCode === -2008) {
            results.binance = {
              ok: false,
              status: "مفتاح API غير صالح (-2008)",
              code: "INVALID_API_KEY",
              details: "رفضت Binance المفتاح برسالة (Invalid Api-Key ID). المفتاح المحفوظ محذوف أو منتهي الصلاحية على حسابك في Binance — يرجى إنشاء مفتاح جديد (Enable Reading فقط) وحفظه أدناه.",
            };
          } else if (lastCode === -2015) {
            results.binance = {
              ok: false,
              status: "صلاحية أو IP مرفوض (-2015)",
              code: "AUTH_OR_IP_ERROR",
              details: "تأكد من تفعيل صلاحية Enable Reading وإلغاء تقييد الـ IP على مفتاح Binance API.",
            };
          } else {
            results.binance = {
              ok: false,
              status: `رفض (${lastStatus || "ERR"})`,
              code: "AUTH_OR_IP_ERROR",
              details: lastErr || "تأكد من تفعيل Enable Reading على مفتاح Binance API.",
            };
          }
        }
      }

      results.shamcash = {
        ok: Boolean(gwMap.get("shamcash")?.account_address),
        status: gwMap.get("shamcash")?.account_address ? "دفع يدوي جاهز ✓" : "أضف عنوان المحفظة",
        details: "التحقق وقبول طلبات الشحن يتم يدوياً من لوحة الإدارة بعد مراجعة إشعار التحويل.",
      };
      results.syriatel = {
        ok: Boolean(creds.syriatelWebhookSecret && gwMap.get("syriatel")?.account_address),
        status: creds.syriatelWebhookSecret ? "جاهز للمطابقة التلقائية ✓" : "بانتظار مفتاح Webhook",
        details: creds.syriatelWebhookSecret ? "Webhook سيرياتيل كاش مفعل وجاهز لاستقبال رسائل MacroDroid." : "اضبط مفتاح أمان سيرياتيل كاش.",
      };

      return jsonResponse({ ok: true, results, testedAt: Date.now() });
    }

    if (method === "POST" && path === "/api/payments/direct-verify") {
      const authUser = await getAuthUser(req, supabase);
      if (!authUser) return jsonResponse({ error: "يرجى تسجيل الدخول إلى حسابك أولاً لإتمام عملية الشحن." }, 401);

      const gateway = String(body?.gateway || "").trim().toLowerCase();
      const cleanRef = String(body?.referenceId || body?.txHash || "").trim();
      const requestedAmount = Number(body?.amountUsd || body?.amount || 0);
      const receiptImageUrl = body?.receiptImageUrl ? String(body.receiptImageUrl).trim() : undefined;

      if (!["binance", "usdt_trc20", "usdt_bep20"].includes(gateway)) {
        return jsonResponse({ error: "هذه البوابة لا تدعم التحقق المباشر عبر الشبكات الرقمية أو Binance." }, 400);
      }
      if (!cleanRef || cleanRef.length < 6) {
        return jsonResponse({ error: "يرجى إدخال رمز العملية (Order ID / TxHash) الصحيح." }, 400);
      }

      const { data: dup } = await supabase
        .from("topup_requests")
        .select("id")
        .ilike("reference_id", cleanRef)
        .in("status", ["PENDING", "APPROVED"])
        .limit(1);
      if (dup && dup.length > 0) {
        return jsonResponse({ code: "DUPLICATE_REFERENCE_ID", error: "رمز العملية / TxHash هذا مستخدم مسبقاً في عملية أخرى ولا يمكن تكراره." }, 409);
      }

      const [{ data: gwRow }, cfg, payCreds] = await Promise.all([
        supabase.from("payment_gateways").select("*").eq("code", gateway).maybeSingle(),
        getAppSettings(supabase),
        getEffectivePaymentApiCredentialsEdge(supabase),
      ]);
      const walletAddress = String(gwRow?.account_address || "").trim();
      const minTopUp = Math.max(0.1, Number(gwRow?.min_topup_amount || 1));
      if (!walletAddress) {
        return jsonResponse({ error: "عنوان محفظة الاستلام غير مضبوط لهذه البوابة في لوحة الإدارة." }, 400);
      }
      if (Number.isFinite(requestedAmount) && requestedAmount > 0 && requestedAmount < minTopUp * 0.999) {
        return jsonResponse(
          { error: `الحد الأدنى للشحن عبر هذه الطريقة هو ${minTopUp} ${String(gwRow?.currency || "USDT")}.` },
          400
        );
      }

      const lookbackMs = Date.now() - 48 * 3600_000;
      let verifiedUsd: number | null = null;
      let verificationMode = "";

      if (gateway === "usdt_trc20") {
        if (!/^[a-fA-F0-9]{64}$/.test(cleanRef)) {
          return jsonResponse({ error: "صيغة TxHash لشبكة TRON TRC20 يجب أن تكون 64 محرفاً سداسياً بدون 0x." }, 400);
        }
        const headers: Record<string, string> = { Accept: "application/json" };
        if (payCreds.trongridApiKey) headers["TRON-PRO-API-KEY"] = payCreds.trongridApiKey;
        let actualUsdt: number | null = null;
        let blockTs = 0;

        // Layer 1: TronScan Direct TxHash API
        try {
          const scanResp = await fetch(
            `https://apilist.tronscanapi.com/api/transaction-info?hash=${encodeURIComponent(cleanRef)}`,
            { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10000) }
          );
          if (scanResp.ok) {
            const scanJson: any = await scanResp.json().catch(() => ({}));
            const confirmed = Boolean(scanJson?.confirmed);
            const contractRet = String(scanJson?.contractRet || "").toUpperCase();
            const transfers: any[] = Array.isArray(scanJson?.trc20TransferInfo) ? scanJson.trc20TransferInfo : [];
            const trc20Match = transfers.find(
              (t) => String(t?.contract_address || "").trim() === USDT_TRC20_CONTRACT && String(t?.to_address || "").trim() === walletAddress
            );
            if (confirmed && contractRet === "SUCCESS" && trc20Match) {
              const decimals = Number(trc20Match?.decimals ?? 6);
              actualUsdt = Number(trc20Match?.amount_str || 0) / Math.pow(10, decimals);
              blockTs = Number(scanJson?.timestamp || 0);
              verificationMode = "LIVE_TRONSCAN_TRC20";
            }
          }
        } catch {}

        // Layer 2: TronGrid Account TRC20 API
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
                String(tx?.transaction_id || "").trim().toLowerCase() === cleanRef.toLowerCase() &&
                String(tx?.to || "").trim() === walletAddress &&
                String(tx?.token_info?.address || "").trim() === USDT_TRC20_CONTRACT
            );
            if (matched) {
              const decimals = Number(matched?.token_info?.decimals ?? 6);
              actualUsdt = Number(matched?.value || 0) / Math.pow(10, decimals);
              blockTs = Number(matched?.block_timestamp || 0);
              verificationMode = "LIVE_TRONGRID_TRC20";
            }
          }
        }

        // Layer 3: TronGrid Events API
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
                String(ev?.event_name || "") === "Transfer" &&
                String(ev?.contract_address || "").trim() === USDT_TRC20_CONTRACT &&
                String(ev?.result?.to || "").trim() === walletAddress
            );
            if (evMatch) {
              actualUsdt = Number(evMatch?.result?.value || 0) / 1_000_000;
              blockTs = Number(evMatch?.block_timestamp || 0);
              verificationMode = "LIVE_TRONGRID_EVENTS_TRC20";
            }
          }
        }

        if (actualUsdt === null) {
          return jsonResponse({ error: "لم يتم تأكيد هذه المعاملة الواردة إلى محفظة TRC20 بعد. انتظر دقيقة بعد الإرسال وحاول مجدداً." }, 400);
        }
        if (blockTs > 0 && blockTs < lookbackMs) {
          return jsonResponse({ error: "هذه المعاملة قديمة جداً (أكثر من 48 ساعة) ولا يمكن استخدامها." }, 400);
        }
        if (actualUsdt < minTopUp) {
          return jsonResponse({ error: `المبلغ الواصل (${actualUsdt.toFixed(2)} USDT) أقل من الحد الأدنى (${minTopUp} USDT).` }, 400);
        }
        verifiedUsd = Number(actualUsdt.toFixed(2));
      } else if (gateway === "usdt_bep20") {
        if (!/^0x[a-fA-F0-9]{64}$/.test(cleanRef)) {
          return jsonResponse({ error: "صيغة TxHash لشبكة BSC BEP20 يجب أن تبدأ بـ 0x وطولها 66 محرفاً." }, 400);
        }
        let receipt = await callBscJsonRpc("eth_getTransactionReceipt", [cleanRef]).catch(() => null);
        if (!receipt && payCreds.bscscanApiKey) {
          try {
            const esResp = await fetch(
              `https://api.etherscan.io/v2/api?chainid=56&module=proxy&action=eth_getTransactionReceipt&txhash=${encodeURIComponent(cleanRef)}&apikey=${encodeURIComponent(payCreds.bscscanApiKey)}`,
              { signal: AbortSignal.timeout(10000) }
            );
            if (esResp.ok) {
              const esJson: any = await esResp.json().catch(() => ({}));
              if (esJson?.result && typeof esJson.result === "object") receipt = esJson.result;
            }
          } catch {}
        }
        if (!receipt) {
          return jsonResponse({ error: "لم يتم العثور على المعاملة على شبكة BNB Smart Chain بعد. انتظر تأكيد البلوك ثم أعد المحاولة." }, 400);
        }
        if (String(receipt.status || "").toLowerCase() !== "0x1") {
          return jsonResponse({ error: "هذه المعاملة فاشلة (Failed) على شبكة BEP20." }, 400);
        }
        const expectedToTopic = `0x${walletAddress.toLowerCase().replace(/^0x/, "").padStart(64, "0")}`;
        const transferLog = (Array.isArray(receipt.logs) ? receipt.logs : []).find((log: any) => {
          const contract = String(log?.address || "").toLowerCase();
          const topics: string[] = Array.isArray(log?.topics) ? log.topics : [];
          return (
            contract === USDT_BEP20_CONTRACT &&
            topics.length >= 3 &&
            String(topics[0]).toLowerCase() === ERC20_TRANSFER_TOPIC &&
            String(topics[2]).toLowerCase() === expectedToTopic
          );
        });
        if (!transferLog) {
          return jsonResponse({ error: "المعاملة لا تحتوي على تحويل USDT (BEP20) وارد إلى عنوان محفظة المنصة." }, 400);
        }
        if (receipt.blockNumber) {
          const block = await callBscJsonRpc("eth_getBlockByNumber", [receipt.blockNumber, false]).catch(() => null);
          if (block?.timestamp && parseInt(String(block.timestamp), 16) * 1000 < lookbackMs) {
            return jsonResponse({ error: "هذه المعاملة قديمة جداً (أكثر من 48 ساعة) ولا يمكن استخدامها." }, 400);
          }
        }
        const actualUsdt = Number(BigInt(String(transferLog.data || "0x0")) / BigInt(10 ** 12)) / 1_000_000;
        if (actualUsdt < minTopUp) {
          return jsonResponse({ error: `المبلغ الواصل (${actualUsdt.toFixed(2)} USDT) أقل من الحد الأدنى (${minTopUp} USDT).` }, 400);
        }
        verifiedUsd = Number(actualUsdt.toFixed(2));
        verificationMode = "LIVE_BSC_BEP20_RPC";
      } else if (gateway === "binance") {
        const apiKey = payCreds.binanceApiKey;
        const apiSecret = payCreds.binanceApiSecret;
        if (!apiKey || !apiSecret) {
          return jsonResponse({
            code: "BINANCE_KEYS_MISSING",
            error: "مفاتيح التحقق التلقائي لـ Binance API غير مضبوطة في لوحة الإدارة بعد.",
          }, 503);
        }

        const candidateHosts = Array.from(
          new Set([payCreds.binanceApiBaseUrl, "https://api.binance.com", "https://api-gcp.binance.com", "https://api1.binance.com", "https://api3.binance.com"].filter(Boolean))
        );
        const keyPairs: Array<[string, string, boolean]> = [
          [apiKey, apiSecret, false],
          [apiSecret, apiKey, true],
        ];
        let connectedHost: string | null = null;
        let geoBlocked451 = false;
        let lastBinanceCode = 0;
        let lastBinanceMsg = "";
        let binanceMatchedUsd: number | null = null;
        const targetUpper = cleanRef.toUpperCase();

        outerBinanceVerify: for (const host of candidateHosts) {
          for (const [kId, kSec, isSwapped] of keyPairs) {
            try {
              const payQuery = `timestamp=${Date.now()}&recvWindow=10000&limit=100`;
              const paySig = await hmacSha256Hex(kSec, payQuery);
              const resp = await fetch(`${host}/sapi/v1/pay/transactions?${payQuery}&signature=${paySig}`, {
                headers: { "X-MBX-APIKEY": kId },
                signal: AbortSignal.timeout(10000),
              });
              if (resp.status === 451) {
                geoBlocked451 = true;
                break; // try next host
              }
              if (resp.status >= 500) break;
              if (!resp.ok) {
                const errJson: any = await resp.json().catch(() => ({}));
                lastBinanceCode = Number(errJson?.code || resp.status);
                lastBinanceMsg = String(errJson?.msg || resp.statusText || "");
                if (lastBinanceCode === -2008 && !isSwapped) {
                  continue; // try swapped pair once
                }
                break outerBinanceVerify;
              }
              connectedHost = host;
              const json: any = await resp.json().catch(() => ({}));
              const list: any[] = Array.isArray(json?.data) ? json.data : [];
              const matched = list.find((tx) => {
                const amt = Number(tx?.amount || 0);
                return amt > 0 && (String(tx?.orderId || "").trim().toUpperCase() === targetUpper || String(tx?.transactionId || "").trim().toUpperCase() === targetUpper);
              });
              if (matched) {
                const currency = String(matched?.currency || "USDT").toUpperCase();
                if (!["USDT", "USDC", "FDUSD", "BUSD"].includes(currency)) {
                  return jsonResponse({ error: `العملة المستلمة (${currency}) غير مدعومة، يرجى التحويل بعملة USDT.` }, 400);
                }
                const amt = Number(matched?.amount || 0);
                if (!Number.isFinite(amt) || amt < minTopUp) {
                  return jsonResponse({ error: `المبلغ الواصل (${amt} USDT) أقل من الحد الأدنى (${minTopUp} USDT).` }, 400);
                }
                binanceMatchedUsd = Number(amt.toFixed(2));
                break outerBinanceVerify;
              }

              // Secondary check: Binance Capital Deposit History (Internal/Off-chain Transfers)
              const depQuery = `coin=USDT&status=1&limit=100&timestamp=${Date.now()}&recvWindow=10000`;
              const depSig = await hmacSha256Hex(kSec, depQuery);
              const depResp = await fetch(`${host}/sapi/v1/capital/deposit/hisrec?${depQuery}&signature=${depSig}`, {
                headers: { "X-MBX-APIKEY": kId },
                signal: AbortSignal.timeout(10000),
              }).catch(() => null);
              if (depResp && depResp.ok) {
                const depList: any[] = await depResp.json().catch(() => []);
                const depMatch = Array.isArray(depList)
                  ? depList.find((d) => {
                      const txId = String(d?.txId || "").trim().toUpperCase();
                      const cleanTx = txId.replace(/^OFF-CHAIN\s+TRANSFER\s+/i, "").trim();
                      return txId === targetUpper || cleanTx === targetUpper;
                    })
                  : null;
                if (depMatch) {
                  const amt = Number(depMatch?.amount || 0);
                  if (!Number.isFinite(amt) || amt < minTopUp) {
                    return jsonResponse({ error: `المبلغ الواصل (${amt} USDT) أقل من الحد الأدنى (${minTopUp} USDT).` }, 400);
                  }
                  binanceMatchedUsd = Number(amt.toFixed(2));
                  break outerBinanceVerify;
                }
              }
              break outerBinanceVerify;
            } catch {
              break;
            }
          }
        }

        // Automatically re-route through Frankfurt (eu-central-1) if this POP hit Binance HTTP 451
        if (!connectedHost && geoBlocked451 && req.headers.get("x-alisim-relay") !== "1") {
          try {
            const relayHeaders: Record<string, string> = {
              "Content-Type": "application/json",
              "x-region": "eu-central-1",
              "x-alisim-relay": "1",
            };
            const authHeader = req.headers.get("authorization");
            if (authHeader) relayHeaders["Authorization"] = authHeader;
            const cookieHeader = req.headers.get("cookie");
            if (cookieHeader) relayHeaders["Cookie"] = cookieHeader;
            const relayResp = await fetch(`${supabaseUrl}/functions/v1/api/payments/direct-verify`, {
              method: "POST",
              headers: relayHeaders,
              body: JSON.stringify(body),
              signal: AbortSignal.timeout(15000),
            });
            const relayData = await relayResp.json().catch(() => ({ error: "تعذر الاتصال بخادم التحقق الأوروبي." }));
            return jsonResponse(relayData, relayResp.status);
          } catch {}
        }

        if (connectedHost && binanceMatchedUsd === null) {
          return jsonResponse({
            code: "BINANCE_TX_NOT_FOUND",
            error: "لم يتم العثور على حوالة USDT واردة في حساب Binance Pay بهذا الرمز (Order ID). تأكد من إتمام التحويل وصحة الرمز وأعد المحاولة بعد ثوانٍ.",
          }, 400);
        }

        if (!connectedHost && binanceMatchedUsd === null) {
          if (lastBinanceCode === -2008) {
            return jsonResponse({
              code: "BINANCE_INVALID_API_KEY",
              error: "فشل التحقق التلقائي: مفتاح Binance API المحفوظ غير صالح أو منتهي الصلاحية لدى Binance (Invalid Api-Key ID). يرجى تحديثه في لوحة الإدارة (بصلاحية Enable Reading فقط).",
            }, 503);
          }
          if (lastBinanceCode === -2015) {
            return jsonResponse({
              code: "BINANCE_PERMISSION_DENIED",
              error: "فشل التحقق التلقائي: مفتاح Binance API مقيّد بالـ IP أو ينقصه صلاحية القراءة (Enable Reading). يرجى تعديل صلاحيات المفتاح في Binance.",
            }, 503);
          }
          return jsonResponse({
            code: geoBlocked451 ? "BINANCE_GEO_BLOCKED" : "BINANCE_API_UNAVAILABLE",
            error: geoBlocked451
              ? "تعذر الوصول التلقائي إلى خادم Binance بسبب الحظر الجغرافي (HTTP 451). يرجى ضبط رابط وسيط Binance في لوحة الإدارة."
              : `تعذر التحقق التلقائي من Binance حالياً (${lastBinanceMsg || "خطأ اتصال"}). يرجى المحاولة بعد قليل.`,
          }, 503);
        }

        verifiedUsd = binanceMatchedUsd;
        verificationMode = "LIVE_BINANCE_API";
      }

      if (!verifiedUsd || verifiedUsd <= 0) {
        return jsonResponse({ error: "تعذر التحقق من قيمة الحوالة." }, 400);
      }

      const creditedUsd = Number(verifiedUsd.toFixed(2));
      const creditedSyp = Math.round(creditedUsd * cfg.usdToSypRate);
      const { data: w } = await supabase.from("user_wallets").select("*").eq("user_id", authUser.id).maybeSingle();
      const prevBal = Number(w?.balance_usd ?? authUser.balance_usd ?? 0);
      const newBalanceUsd = Number((prevBal + creditedUsd).toFixed(2));
      const gatewayLabelAr = gwRow?.name_ar || gateway;
      const txId = `PAY-${Date.now().toString().slice(-5)}-${randomHex(2)}`;
      const nowMs = Date.now();
      const tx = {
        id: txId,
        gateway,
        gatewayLabelAr,
        referenceId: cleanRef,
        amountOriginal: creditedUsd,
        currencyOriginal: "USDT",
        creditedUsd,
        creditedSyp,
        status: "VERIFIED",
        verificationMode,
        createdAt: nowMs,
      };

      await Promise.all([
        supabase.from("topup_requests").insert({
          id: txId,
          user_id: authUser.id,
          user_name_ar: authUser.name_ar,
          gateway_id: gwRow?.id || gateway,
          gateway_name_ar: gatewayLabelAr,
          reference_id: cleanRef,
          amount_original: creditedUsd,
          currency_original: "USDT",
          equivalent_usd: creditedUsd,
          equivalent_syp: creditedSyp,
          status: "APPROVED",
          created_at: new Date(nowMs).toISOString(),
          processed_at: new Date(nowMs).toISOString(),
        }),
        supabase.from("user_wallets").upsert({
          user_id: authUser.id,
          user_name_ar: authUser.name_ar,
          email_or_phone: authUser.email,
          balance_usd: newBalanceUsd,
          total_spent_usd: Number(w?.total_spent_usd ?? authUser.total_spent_usd ?? 0),
          orders_count: Number(w?.orders_count ?? authUser.orders_count ?? 0),
          role: authUser.role || "USER",
          vip_discount_percent: Number(w?.vip_discount_percent ?? authUser.reseller_discount_percent ?? 0),
          updated_at: new Date().toISOString(),
        }, { onConflict: "user_id" }),
        supabase.from("auth_users").update({ balance_usd: newBalanceUsd }).eq("id", authUser.id),
        insertActivityLog(supabase, "TOPUP_APPROVE", `شحن آلي مؤكد عبر ${gatewayLabelAr}`, `عملية #${cleanRef} بقيمة $${creditedUsd.toFixed(2)}`, creditedUsd, 0),
        pushAccountNotificationToDb(
          supabase,
          String(authUser.id),
          "wallet",
          `تم شحن رصيدك عبر ${gatewayLabelAr} (+$${creditedUsd.toFixed(2)})`,
          `تم تأكيد المعاملة #${cleanRef} وإضافة الرصيد لمحفظتك فوراً.`
        ),
      ]);

      return jsonResponse({
        ok: true,
        transaction: tx,
        walletUsd: newBalanceUsd,
        walletSyp: Math.round(newBalanceUsd * cfg.usdToSypRate),
        message: `تم التحقق المباشر بنجاح وإضافة $${creditedUsd.toFixed(2)} إلى رصيد محفظتك فوراً!`,
      });
    }

    if (method === "GET" && path === "/api/payments/invoice/active") {
      const authUser = await getAuthUser(req, supabase);
      const ownerKey = authUser?.id || "guest";
      const gatewayFilter = String(url.searchParams.get("gateway") || "").trim();
      let q = supabase
        .from("payment_invoices")
        .select("*")
        .eq("user_id", ownerKey)
        .eq("status", "PENDING")
        .gt("expires_at", Date.now())
        .order("created_at", { ascending: false })
        .limit(1);
      if (gatewayFilter) q = q.eq("gateway_code", gatewayFilter);
      const { data: rows } = await q;
      const r = (rows || [])[0];
      return jsonResponse({
        invoice: r ? r.payload : null,
        hasBinanceApiKeys: Boolean(Deno.env.get("BINANCE_API_KEY") && Deno.env.get("BINANCE_API_SECRET")),
      });
    }

    if (method === "POST" && path === "/api/payments/invoice/create") {
      const authUser = await getAuthUser(req, supabase);
      const ownerKey = authUser?.id || "guest";
      const gateway = String(body?.gateway || "").trim();
      const baseAmountUsd = Number(body?.amountUsd);
      if (!["binance", "usdt_trc20", "usdt_bep20"].includes(gateway) || !Number.isFinite(baseAmountUsd) || baseAmountUsd < 1) {
        return jsonResponse({ error: "بيانات الإشعار المؤقت غير صالحة." }, 400);
      }

      await supabase.from("payment_invoices").update({ status: "CANCELLED" }).eq("user_id", ownerKey).eq("gateway_code", gateway).eq("status", "PENDING");

      const { data: gwRow } = await supabase.from("payment_gateways").select("*").eq("code", gateway).maybeSingle();
      const recipientAddress = String(gwRow?.account_address || "").trim();
      if (!recipientAddress) {
        return jsonResponse({ error: "عنوان محفظة الاستلام غير مضبوط لهذه البوابة في لوحة الإدارة." }, 400);
      }
      const cents = (Math.floor(Math.random() * 98) + 1) / 100;
      const exactAmountUsd = Number((Number(baseAmountUsd.toFixed(2)) + cents).toFixed(2));
      const now = Date.now();
      const invId = `INV-${randomHex(4).toUpperCase()}`;

      const invoice = {
        id: invId,
        userId: ownerKey,
        userNameAr: authUser?.name_ar || "عميل المنصة",
        gateway,
        gatewayLabelAr: gwRow?.name_ar || gateway,
        requestedAmountUsd: Number(baseAmountUsd.toFixed(2)),
        exactAmountUsd,
        currency: "USDT",
        recipientAddress,
        recipientLabelAr: gateway === "binance" ? "معرّف Binance Pay ID" : `عنوان محفظة ${gateway.toUpperCase()}`,
        networkLabel: gateway === "binance" ? "Binance Pay (صفر عمولة)" : gateway === "usdt_trc20" ? "TRON (TRC20)" : "BNB Smart Chain (BEP20)",
        status: "PENDING",
        createdAt: now,
        expiresAt: now + 20 * 60_000,
      };

      await supabase.from("payment_invoices").insert({
        id: invId,
        user_id: ownerKey,
        user_name_ar: invoice.userNameAr,
        gateway_id: gwRow?.id || gateway,
        gateway_code: gateway,
        gateway_name_ar: invoice.gatewayLabelAr,
        requested_amount: invoice.requestedAmountUsd,
        exact_amount: exactAmountUsd,
        currency: "USDT",
        destination_address: invoice.recipientAddress,
        status: "PENDING",
        created_at: now,
        expires_at: invoice.expiresAt,
        payload: invoice,
      });

      return jsonResponse(
        {
          invoice,
          hasBinanceApiKeys: Boolean(Deno.env.get("BINANCE_API_KEY") && Deno.env.get("BINANCE_API_SECRET")),
        },
        201
      );
    }

    if (method === "POST" && path.startsWith("/api/payments/invoice/") && path.endsWith("/cancel")) {
      const invId = path.split("/")[4];
      await supabase.from("payment_invoices").update({ status: "CANCELLED" }).eq("id", invId);
      return jsonResponse({ ok: true });
    }

    if (method === "POST" && path.startsWith("/api/payments/invoice/") && path.endsWith("/verify")) {
      const invId = path.split("/")[4];
      const authUser = await getAuthUser(req, supabase);
      const cfg = await getAppSettings(supabase);
      const { data: invRow } = await supabase.from("payment_invoices").select("*").eq("id", invId).maybeSingle();
      if (!invRow) return jsonResponse({ error: "الإشعار المؤقت غير موجود." }, 404);
      if (invRow.status === "PAID") return jsonResponse({ error: "تم شحن هذا الإشعار المؤقت مسبقاً." }, 409);

      const invoice = invRow.payload || {};
      const rawRef = String(body?.referenceId || body?.txHash || "").trim();

      if (rawRef) {
        const { data: dup } = await supabase.from("topup_requests").select("id").ilike("reference_id", rawRef).in("status", ["PENDING", "APPROVED"]).limit(1);
        if (dup && dup.length > 0) {
          return jsonResponse({ error: "رمز العملية هذا تم استخدامه مسبقاً في عملية شحن سابقة!" }, 409);
        }
      }

      if (invoice.gateway === "binance") {
        const apiKey = (Deno.env.get("BINANCE_API_KEY") || "").trim();
        const apiSecret = (Deno.env.get("BINANCE_API_SECRET") || "").trim();
        const baseUrl = (Deno.env.get("BINANCE_API_BASE_URL") || "https://api.binance.com").trim().replace(/\/+$/, "");
        const timestamp = Date.now();
        const query = `timestamp=${timestamp}&limit=50`;
        const signature = await hmacSha256Hex(apiSecret, query);
        const resp = await fetch(`${baseUrl}/sapi/v1/pay/transactions?${query}&signature=${signature}`, {
          headers: { "X-MBX-APIKEY": apiKey },
          signal: AbortSignal.timeout(10000),
        });
        if (resp.status === 451) {
          return jsonResponse({ error: "خوادم Binance تحظر الطلبات القادمة من خادم أمريكي (HTTP 451). يرجى ضبط BINANCE_API_BASE_URL أو استخدام التحقق اليدوي." }, 400);
        }
        if (!resp.ok) {
          return jsonResponse({ error: `تعذر الاستعلام من Binance API (رمز ${resp.status}).` }, 400);
        }
        const json: any = await resp.json();
        const list: any[] = Array.isArray(json?.data) ? json.data : [];
        const matched = list.find(
          (tx) =>
            String(tx?.orderId || "").trim().toUpperCase() === rawRef.toUpperCase() ||
            String(tx?.transactionId || "").trim().toUpperCase() === rawRef.toUpperCase()
        );
        if (!matched) {
          return jsonResponse({ error: "لم يتم العثور على حوالة واردة في Binance Pay بهذا الرمز." }, 400);
        }
        const actualAmount = Number(matched?.amount || 0);
        if (Math.abs(actualAmount - Number(invoice.exactAmountUsd)) > 0.005) {
          return jsonResponse({ error: `المبلغ المحوّل (${actualAmount}) لا يطابق المبلغ الدقيق المطلوب (${invoice.exactAmountUsd} USDT).` }, 400);
        }
      } else if (invoice.gateway === "usdt_trc20") {
        const cleanWallet = String(invoice.recipientAddress || "").trim();
        const resp = await fetch(
          `https://api.trongrid.io/v1/accounts/${encodeURIComponent(cleanWallet)}/transactions/trc20?only_confirmed=true&only_to=true&limit=30&contract_address=${USDT_TRC20_CONTRACT}`,
          { signal: AbortSignal.timeout(10000) }
        );
        const json: any = await resp.json().catch(() => ({}));
        const list: any[] = Array.isArray(json?.data) ? json.data : [];
        const matched = list.find((tx) => {
          const txId = String(tx?.transaction_id || "").trim();
          const decimals = Number(tx?.token_info?.decimals ?? 6);
          const actualUsdt = Number(tx?.value || 0) / Math.pow(10, decimals);
          return (
            (!rawRef || txId.toLowerCase() === rawRef.toLowerCase()) &&
            Number(tx?.block_timestamp || 0) >= Number(invoice.createdAt) - 60_000 &&
            Math.abs(actualUsdt - Number(invoice.exactAmountUsd)) <= 0.005
          );
        });
        if (!matched) {
          return jsonResponse({ error: `لم تصل بعد حوالة مؤكدة بمبلغ ${invoice.exactAmountUsd} USDT على شبكة TRC20.` }, 400);
        }
      } else {
        if (!/^0x[a-fA-F0-9]{64}$/.test(rawRef)) {
          return jsonResponse({ error: "يرجى إدخال رمز المعاملة (TxHash) الصحيح لشبكة BEP20." }, 400);
        }
        const receipt = await callBscJsonRpc("eth_getTransactionReceipt", [rawRef]).catch(() => null);
        if (!receipt || String(receipt.status || "").toLowerCase() !== "0x1") {
          return jsonResponse({ error: "لم يتم العثور على المعاملة المؤكدة على شبكة BEP20 بعد." }, 400);
        }
        const cleanWallet = String(invoice.recipientAddress || "").trim().toLowerCase();
        const expectedToTopic = `0x${cleanWallet.replace(/^0x/, "").padStart(64, "0")}`;
        const transferLog = (Array.isArray(receipt.logs) ? receipt.logs : []).find((log: any) => {
          const contract = String(log?.address || "").toLowerCase();
          const topics: string[] = Array.isArray(log?.topics) ? log.topics : [];
          return (
            contract === USDT_BEP20_CONTRACT &&
            topics.length >= 3 &&
            String(topics[0]).toLowerCase() === ERC20_TRANSFER_TOPIC &&
            String(topics[2]).toLowerCase() === expectedToTopic
          );
        });
        if (!transferLog) {
          return jsonResponse({ error: "المعاملة لا تحتوي على تحويل USDT (BEP20) وارد لمحفظة المنصة." }, 400);
        }
        const actualUsdt = Number(BigInt(String(transferLog.data || "0x0")) / BigInt(10 ** 12)) / 1_000_000;
        if (Math.abs(actualUsdt - Number(invoice.exactAmountUsd)) > 0.005) {
          return jsonResponse({ error: `المبلغ الواصل (${actualUsdt.toFixed(2)} USDT) لا يطابق المطلوب (${invoice.exactAmountUsd} USDT).` }, 400);
        }
      }

      const creditedUsd = Number(invoice.exactAmountUsd);
      const creditedSyp = Math.round(creditedUsd * cfg.usdToSypRate);
      let nextBal = creditedUsd;
      if (authUser) {
        nextBal = Number((Number(authUser.balance_usd || 0) + creditedUsd).toFixed(2));
        await Promise.all([
          supabase.from("user_wallets").update({ balance_usd: nextBal }).eq("user_id", authUser.id),
          supabase.from("auth_users").update({ balance_usd: nextBal }).eq("id", authUser.id),
        ]);
      }
      await supabase.from("payment_invoices").update({ status: "PAID", tx_id: rawRef, verified_at: Date.now() }).eq("id", invId);
      await supabase.from("topup_requests").insert({
        id: `topup-auto-${Date.now().toString(36)}`,
        user_id: authUser?.id || "guest",
        user_name_ar: authUser?.name_ar || "عميل المنصة",
        gateway_id: invoice.gateway,
        gateway_name_ar: invoice.gatewayLabelAr,
        reference_id: rawRef || invId,
        amount_original: creditedUsd,
        currency_original: "USDT",
        equivalent_usd: creditedUsd,
        equivalent_syp: creditedSyp,
        status: "APPROVED",
        created_at: new Date().toISOString(),
        processed_at: new Date().toISOString(),
      });

      return jsonResponse({
        ok: true,
        invoice: { ...invoice, status: "PAID", paidAt: Date.now() },
        walletUsd: nextBal,
        walletSyp: Math.round(nextBal * cfg.usdToSypRate),
      });
    }

    // ------------------------------------------------------------------------
    // 6. EXCHANGE RATES (SP-TODAY LIVE)
    // ------------------------------------------------------------------------
    if (method === "GET" && path === "/api/rates/syria-today") {
      const cfg = await getAppSettings(supabase);
      const apiKey = (Deno.env.get("SYRIA_TODAY_API_KEY") || "").trim();
      let fetchedSyp: number | null = null;
      let fetchedTry: number | null = null;
      let sourceLabel = "CACHED_RATE";

      const normalizeSyp = (v: number): number | null => {
        if (!Number.isFinite(v) || v <= 0) return null;
        if (v >= 500 && v <= 500000) return Math.round(v);
        if (v >= 20 && v < 500) return Math.round(v * 100);
        return null;
      };

      const extractSpTodayHtmlRates = (html: string): { buyOld: number | null; sellOld: number | null } => {
        const cleanNum = (s?: string) => {
          if (!s) return null;
          const n = Number(String(s).replace(/,/g, "").trim());
          return Number.isFinite(n) && n > 0 ? n : null;
        };
        const oldAr = Array.from(html.matchAll(/\(\s*([\d,]+(?:\.\d+)?)\s*قديمة\s*\)/g)).map((m) => cleanNum(m[1]));
        if (oldAr.length >= 2 && oldAr[0] && oldAr[1]) return { buyOld: oldAr[0], sellOld: oldAr[1] };
        const oldEn = Array.from(html.matchAll(/\(\s*([\d,]+(?:\.\d+)?)\s*old\s*\)/gi)).map((m) => cleanNum(m[1]));
        if (oldEn.length >= 2 && oldEn[0] && oldEn[1]) return { buyOld: oldEn[0], sellOld: oldEn[1] };
        const newAr = Array.from(html.matchAll(/([\d,]+(?:\.\d+)?)\s*ليرة\s*جديدة/g)).map((m) => cleanNum(m[1]));
        if (newAr.length >= 2 && newAr[0] && newAr[1]) {
          return { buyOld: Math.round(newAr[0] * 100), sellOld: Math.round(newAr[1] * 100) };
        }
        return { buyOld: null, sellOld: null };
      };

      // 1) Official SP-Today v2 API when valid key exists
      if (apiKey) {
        try {
          const resp = await fetch(`https://api-v2.sp-today.com/api/v1/currencies?key=${encodeURIComponent(apiKey)}`, {
            headers: { Accept: "application/json", Authorization: `Bearer ${apiKey}`, "X-API-Key": apiKey },
            signal: AbortSignal.timeout(6000),
          });
          if (resp.ok) {
            const json: any = await resp.json();
            const list = Array.isArray(json?.data?.currencies)
              ? json.data.currencies
              : Array.isArray(json?.currencies)
              ? json.currencies
              : [];
            const usdItem = list.find((i: any) => String(i?.code || "").toUpperCase() === "USD");
            const tryItem = list.find((i: any) => String(i?.code || "").toUpperCase() === "TRY");
            const usdDam = usdItem?.cities?.damascus || usdItem?.cities?.aleppo || usdItem;
            const tryDam = tryItem?.cities?.damascus || tryItem?.cities?.aleppo || tryItem;
            const norm = normalizeSyp(Number(usdDam?.sell || usdDam?.ask || usdDam?.buy || 0));
            if (norm) {
              fetchedSyp = norm;
              sourceLabel = "SYRIA_TODAY_LIVE_API";
            }
            const askTryRaw = Number(tryDam?.sell || tryDam?.ask || tryDam?.buy || 0);
            const tryOld = askTryRaw > 0 && askTryRaw < 20 ? askTryRaw * 100 : askTryRaw;
            if (fetchedSyp && tryOld > 10) {
              fetchedTry = Number((fetchedSyp / tryOld).toFixed(2));
            }
          }
        } catch {}
      }

      // 2) Live SP-Today Damascus market feed (sp-today.com)
      if (!fetchedSyp) {
        try {
          const spHeaders = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
            "Accept-Language": "ar,en;q=0.9",
          };
          const [usdRes, tryRes] = await Promise.all([
            fetch("https://sp-today.com/currency/us_dollar", { headers: spHeaders, signal: AbortSignal.timeout(7000) }),
            fetch("https://sp-today.com/currency/turkish_lira", { headers: spHeaders, signal: AbortSignal.timeout(7000) }).catch(() => null),
          ]);
          if (usdRes.ok) {
            const usdParsed = extractSpTodayHtmlRates(await usdRes.text());
            const liveSell = normalizeSyp(usdParsed.sellOld || usdParsed.buyOld || 0);
            if (liveSell) {
              fetchedSyp = liveSell;
              sourceLabel = "SYRIA_TODAY_LIVE_MARKET";
            }
          }
          if (fetchedSyp && tryRes && tryRes.ok) {
            const tryParsed = extractSpTodayHtmlRates(await tryRes.text());
            const trySyp = tryParsed.sellOld || tryParsed.buyOld || 0;
            if (trySyp > 10) {
              fetchedTry = Number((fetchedSyp / trySyp).toFixed(2));
            }
          }
        } catch {}
      }

      // 3) Global TRY & fallback SYP
      try {
        const fxResp = await fetch("https://open.er-api.com/v6/latest/USD", { signal: AbortSignal.timeout(5000) });
        if (fxResp.ok) {
          const fxJson: any = await fxResp.json();
          if (!fetchedTry && Number(fxJson?.rates?.TRY) > 5) {
            fetchedTry = Number(Number(fxJson.rates.TRY).toFixed(2));
          }
          if (!fetchedSyp && Number(fxJson?.rates?.SYP) > 1000) {
            fetchedSyp = Math.round(Number(fxJson.rates.SYP));
            sourceLabel = "OPEN_FX_FALLBACK";
          }
        }
      } catch {}

      const finalSyp = fetchedSyp || cfg.usdToSypRate;
      const finalTry = fetchedTry || cfg.usdToTryRate;
      if (fetchedSyp || fetchedTry) {
        await supabase
          .from("app_settings")
          .update({ usd_to_syp_rate: finalSyp, usd_to_try_rate: finalTry, updated_at: new Date().toISOString() })
          .eq("id", "global_config");
      }

      return jsonResponse({
        hasKey: Boolean(apiKey),
        maskedKey: maskKey(apiKey),
        source: sourceLabel,
        usdToSypRate: finalSyp,
        usdToTryRate: finalTry,
        lastUpdatedAt: Date.now(),
        error: null,
      });
    }

    // ------------------------------------------------------------------------
    // 7. VOUCHERS, STAFF, RESELLERS, SECURITY, SETTINGS, SUPABASE SYNC
    // ------------------------------------------------------------------------
    const mapDbVoucher = (v: any) => ({
      id: String(v.id),
      code: String(v.code),
      amountUsd: Number(v.amount_usd ?? v.amountUsd ?? 0),
      maxUses: Number(v.max_uses ?? v.maxUses ?? 1),
      usedCount: Number(v.used_count ?? v.usedCount ?? 0),
      isActive: v.is_active !== undefined ? Boolean(v.is_active) : Boolean(v.isActive ?? true),
      note: v.note_ar || v.note || undefined,
      expiresAt: v.expires_at ? Number(v.expires_at) : null,
      createdBy: "المدير العام",
      createdAt: Number(v.created_at ?? v.createdAt ?? Date.now()),
      redemptions: Array.isArray(v.used_by) ? v.used_by : Array.isArray(v.redemptions) ? v.redemptions : [],
    });

    if (method === "GET" && path === "/api/admin/vouchers") {
      const { data: rows } = await supabase.from("vouchers").select("*").order("created_at", { ascending: false });
      const vouchers = (rows || []).map(mapDbVoucher);
      return jsonResponse({ vouchers });
    }

    if (method === "POST" && path === "/api/admin/vouchers") {
      const amountUsd = Number(body?.amountUsd || 0);
      if (!Number.isFinite(amountUsd) || amountUsd <= 0) {
        return jsonResponse({ error: "يرجى إدخال قيمة صحيحة للقسيمة بالدولار." }, 400);
      }
      const quantity = Math.min(50, Math.max(1, Number(body?.quantity || 1)));
      const maxUses = Math.max(1, Number(body?.maxUses || 1));
      const expiryDays = Math.max(0, Number(body?.expiryDays || 0));
      const prefix = String(body?.prefix || "ALIS").toUpperCase().slice(0, 6);
      const customCode = String(body?.customCode || "").trim().toUpperCase();
      const note = String(body?.note || "").trim();
      const created: any[] = [];
      for (let i = 0; i < (customCode ? 1 : quantity); i++) {
        const code = customCode || `${prefix}-${randomHex(2).toUpperCase()}-${randomHex(2).toUpperCase()}`;
        const row = {
          id: `vch-${Date.now().toString(36)}-${randomHex(2)}`,
          code,
          amount_usd: Number(amountUsd.toFixed(2)),
          max_uses: maxUses,
          used_count: 0,
          used_by: [],
          is_active: true,
          note_ar: note || null,
          created_at: Date.now(),
          expires_at: expiryDays > 0 ? Date.now() + expiryDays * 86400_000 : null,
        };
        const { error: insErr } = await supabase.from("vouchers").insert(row);
        if (insErr) {
          return jsonResponse({ error: insErr.message || "تعذر حفظ القسيمة في قاعدة البيانات." }, 400);
        }
        created.push(mapDbVoucher(row));
      }
      const { data: all } = await supabase.from("vouchers").select("*").order("created_at", { ascending: false });
      return jsonResponse({ created, vouchers: (all || []).map(mapDbVoucher) });
    }

    if (method === "PATCH" && path.startsWith("/api/admin/vouchers/")) {
      const id = path.split("/")[4];
      await supabase.from("vouchers").update({ is_active: Boolean(body?.isActive) }).eq("id", id);
      return jsonResponse({ ok: true });
    }

    if (method === "DELETE" && path.startsWith("/api/admin/vouchers/")) {
      const id = path.split("/")[4];
      await supabase.from("vouchers").delete().eq("id", id);
      return jsonResponse({ ok: true });
    }

    if (method === "POST" && path === "/api/vouchers/redeem") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      const rawCode = String(body?.code || "").trim().toUpperCase();
      const { data: v } = await supabase.from("vouchers").select("*").eq("code", rawCode).maybeSingle();
      if (!v || !v.is_active) return jsonResponse({ error: "كود قسيمة الشحن غير صحيح أو غير مفعّل." }, 404);
      if (v.expires_at && Date.now() > Number(v.expires_at)) return jsonResponse({ error: "انتهت صلاحية هذه القسيمة." }, 400);
      if (Number(v.used_count) >= Number(v.max_uses)) return jsonResponse({ error: "تم استخدام هذه القسيمة بالكامل مسبقاً." }, 400);
      const usedBy: any[] = Array.isArray(v.used_by) ? v.used_by : [];
      if (usedBy.some((r) => r.userId === user.id)) return jsonResponse({ error: "لقد قمت باستخدام هذه القسيمة مسبقاً." }, 400);

      usedBy.unshift({ userId: user.id, userNameAr: user.name_ar, redeemedAt: Date.now() });
      const creditedUsd = Number(v.amount_usd);
      const { data: w } = await supabase.from("user_wallets").select("*").eq("user_id", user.id).maybeSingle();
      const currentBal = Number(w?.balance_usd ?? user.balance_usd ?? 0);
      const nextBal = Number((currentBal + creditedUsd).toFixed(2));
      await Promise.all([
        supabase.from("vouchers").update({ used_count: Number(v.used_count) + 1, used_by: usedBy }).eq("id", v.id),
        supabase.from("user_wallets").upsert({
          user_id: user.id,
          user_name_ar: user.name_ar || "عميل المنصة",
          email_or_phone: user.email,
          balance_usd: nextBal,
          total_spent_usd: Number(w?.total_spent_usd ?? user.total_spent_usd ?? 0),
          orders_count: Number(w?.orders_count ?? user.orders_count ?? 0),
          role: user.role || "USER",
          vip_discount_percent: Number(w?.vip_discount_percent ?? user.reseller_discount_percent ?? 0),
          updated_at: new Date().toISOString(),
        }, { onConflict: "user_id" }),
        supabase.from("auth_users").update({ balance_usd: nextBal }).eq("id", user.id),
      ]);
      return jsonResponse({
        ok: true,
        creditedUsd,
        walletUsd: nextBal,
        message: `تم تفعيل القسيمة وإضافة $${creditedUsd.toFixed(2)} إلى محفظتك فوراً!`,
      });
    }

    if (method === "GET" && path === "/api/admin/staff") {
      const [{ data: rows }, { data: wRows }] = await Promise.all([
        supabase.from("auth_users").select("*").order("last_active_at", { ascending: false }),
        supabase.from("user_wallets").select("*"),
      ]);
      const walletMap = new Map<string, any>();
      (wRows || []).forEach((w: any) => walletMap.set(String(w.user_id), w));
      const users = (rows || []).map((u: any) => {
        const w = walletMap.get(String(u.id));
        const bal = w && w.balance_usd !== undefined ? Number(w.balance_usd) : Number(u.balance_usd || 0);
        return sanitizeDbUser({ ...u, balance_usd: bal });
      });
      return jsonResponse({ users, accounts: users });
    }

    if (method === "POST" && path === "/api/admin/staff") {
      const nameAr = String(body?.nameAr || "").trim();
      const email = String(body?.email || "").trim().toLowerCase();
      const password = String(body?.password || "");
      const role = ["ADMIN", "MODERATOR", "RESELLER", "USER"].includes(String(body?.role).toUpperCase())
        ? String(body.role).toUpperCase()
        : "MODERATOR";
      const { salt, hash } = await hashPassword(password);
      const newId = `usr-staff-${Date.now().toString(36)}-${randomHex(2)}`;
      const row = {
        id: newId,
        name_ar: nameAr,
        email,
        canonical_email: normalizeCanonicalEmail(email),
        role,
        is_protected_admin: role === "ADMIN",
        transfer_memo_tag: generateTransferMemoTag(newId),
        auth_provider: "email",
        password_salt: salt,
        password_hash: hash,
        balance_usd: 0,
        total_spent_usd: 0,
        orders_count: 0,
        last_active_at: Date.now(),
      };
      await Promise.all([
        supabase.from("auth_users").insert(row),
        supabase.from("user_wallets").upsert({
          user_id: newId,
          user_name_ar: nameAr,
          email_or_phone: email,
          balance_usd: 0,
          total_spent_usd: 0,
          orders_count: 0,
          role,
          vip_discount_percent: 0,
          updated_at: new Date().toISOString(),
        }, { onConflict: "user_id" }),
      ]);
      return jsonResponse({ user: sanitizeDbUser(row) });
    }

    if (method === "PATCH" && path.startsWith("/api/admin/staff/")) {
      const id = decodeURIComponent(path.split("/")[4] || "");
      const [{ data: target }, { data: wRow }] = await Promise.all([
        supabase.from("auth_users").select("*").eq("id", id).maybeSingle(),
        supabase.from("user_wallets").select("*").eq("user_id", id).maybeSingle(),
      ]);
      if (!target && !wRow) return jsonResponse({ error: "المستخدم غير موجود." }, 404);
      const effectiveRole = target?.role || wRow?.role || "USER";
      if (effectiveRole === "ADMIN" || target?.is_protected_admin) {
        if (body?.role && String(body.role).toUpperCase() !== "ADMIN") {
          return jsonResponse({ error: "دور المدير العام محمي أمنياً وغير قابل للتغيير نهائياً." }, 403);
        }
      }
      const patch: Record<string, any> = {};
      if (body?.role) patch.role = String(body.role).toUpperCase();
      if (typeof body?.isSuspended === "boolean") patch.is_suspended = body.isSuspended;
      if (typeof body?.resellerDiscountPercent === "number") patch.reseller_discount_percent = body.resellerDiscountPercent;
      if (body?.resellerTier) patch.reseller_tier = body.resellerTier;

      const currentBal = Number(wRow?.balance_usd ?? target?.balance_usd ?? 0);
      let nextBal = currentBal;
      let balanceChanged = false;
      if (typeof body?.balanceUsd === "number" && Number.isFinite(body.balanceUsd)) {
        nextBal = Math.max(0, Number(body.balanceUsd.toFixed(2)));
        patch.balance_usd = nextBal;
        balanceChanged = true;
      } else if (typeof body?.deltaUsd === "number" && Number.isFinite(body.deltaUsd)) {
        nextBal = Math.max(0, Number((currentBal + Number(body.deltaUsd)).toFixed(2)));
        patch.balance_usd = nextBal;
        balanceChanged = true;
      }

      if (target && Object.keys(patch).length > 0) {
        await supabase.from("auth_users").update(patch).eq("id", id);
      }
      if (balanceChanged || patch.role || typeof body?.resellerDiscountPercent === "number") {
        await supabase.from("user_wallets").upsert({
          user_id: id,
          user_name_ar: target?.name_ar || wRow?.user_name_ar || "عميل المنصة",
          email_or_phone: target?.email || wRow?.email_or_phone || id,
          balance_usd: nextBal,
          total_spent_usd: Number(wRow?.total_spent_usd ?? target?.total_spent_usd ?? 0),
          orders_count: Number(wRow?.orders_count ?? target?.orders_count ?? 0),
          role: patch.role || effectiveRole,
          vip_discount_percent: Number(patch.reseller_discount_percent ?? wRow?.vip_discount_percent ?? target?.reseller_discount_percent ?? 0),
          updated_at: new Date().toISOString(),
        }, { onConflict: "user_id" });
      }
      if (balanceChanged) {
        const delta = Number((nextBal - currentBal).toFixed(2));
        await insertActivityLog(
          supabase,
          "WALLET_ADJUST",
          delta >= 0 ? "إضافة رصيد إدارية" : "خصم رصيد إداري",
          `${body?.reason || "تعديل رصيد من الإدارة"} (${delta >= 0 ? "+" : ""}$${delta.toFixed(2)})`,
          Math.abs(delta),
          0
        );
      }

      const { data: updated } = await supabase.from("auth_users").select("*").eq("id", id).maybeSingle();
      const baseObj = updated || target || {
        id,
        name_ar: wRow?.user_name_ar || "عميل المنصة",
        email: wRow?.email_or_phone || id,
        role: patch.role || effectiveRole,
      };
      return jsonResponse({
        user: sanitizeDbUser({ ...baseObj, balance_usd: nextBal }),
        balanceUsd: nextBal,
      });
    }

    if (method === "DELETE" && path.startsWith("/api/admin/staff/")) {
      const caller = await getAuthUser(req, supabase);
      if (!caller || caller.role !== "ADMIN") {
        return jsonResponse({ error: "يتطلب هذا الإجراء صلاحية المدير العام." }, 403);
      }
      const id = decodeURIComponent(path.split("/")[4] || "").trim();
      if (!id) return jsonResponse({ error: "معرف المستخدم غير صالح." }, 400);
      const { data: target } = await supabase.from("auth_users").select("*").eq("id", id).maybeSingle();
      const targetEmail = String(target?.email || "").toLowerCase();
      const isOwnerTarget = targetEmail === OWNER_ADMIN_EMAIL || id === "usr-admin-1";
      const isSelf = id === String(caller.id);
      if (isOwnerTarget || isSelf || (target?.is_protected_admin && String(caller.email).toLowerCase() !== OWNER_ADMIN_EMAIL)) {
        return jsonResponse({ error: "حساب المدير العام محمي أمنياً ولا يمكن حذفه." }, 403);
      }
      await Promise.all([
        supabase.from("auth_sessions").delete().eq("user_id", id),
        supabase.from("user_wallets").delete().eq("user_id", id),
        supabase.from("support_conversations").delete().eq("user_id", id),
        supabase.from("user_favorites").delete().eq("user_id", id),
        supabase.from("auth_users").delete().eq("id", id),
      ]);
      return jsonResponse({ ok: true, deletedUserId: id });
    }

    if (path === "/api/admin/audit-logs") {
      if (method === "POST") return jsonResponse({ ok: true });
      return jsonResponse({ logs: [], dailySummary: [] });
    }

    if (method === "GET" && path === "/api/reseller/my-status") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      const rCfg = await getKvValue(supabase, "reseller_config", {
        silverDiscountPercent: 10,
        goldDiscountPercent: 16,
        minDepositUsd: 50,
        minMonthlySpendUsd: 100,
        requireCleanSecurityRecord: true,
      });
      const { data: latestApp } = await supabase
        .from("reseller_applications")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return jsonResponse({
        role: user.role,
        resellerTier: user.reseller_tier || null,
        resellerDiscountPercent: Number(user.reseller_discount_percent || 0),
        fraudScore: Number(user.fraud_score || 0),
        balanceUsd: Number(user.balance_usd || 0),
        totalSpentUsd: Number(user.total_spent_usd || 0),
        config: rCfg,
        latestApplication: latestApp || null,
      });
    }

    if (method === "POST" && path === "/api/reseller/apply") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      const id = `rsl-${Date.now().toString(36)}-${randomHex(2)}`;
      const row = {
        id,
        user_id: user.id,
        user_name_ar: user.name_ar,
        user_email: user.email,
        requested_tier: "SILVER",
        whatsapp_phone: String(body?.contactHandle || ""),
        business_description: String(body?.businessNote || ""),
        expected_monthly_usd: Number(body?.expectedMonthlyVolumeUsd || 100),
        status: "PENDING",
        created_at: Date.now(),
      };
      await supabase.from("reseller_applications").insert(row);
      return jsonResponse({ ok: true, application: row, message: "تم إرسال طلب الانضمام لبرنامج البائعين بنجاح!" });
    }

    if (method === "GET" && path === "/api/admin/resellers") {
      const rCfg = await getKvValue(supabase, "reseller_config", {
        silverDiscountPercent: 10,
        goldDiscountPercent: 16,
        minDepositUsd: 50,
        minMonthlySpendUsd: 100,
        requireCleanSecurityRecord: true,
      });
      const { data: apps } = await supabase.from("reseller_applications").select("*").order("created_at", { ascending: false });
      const { data: resellers } = await supabase.from("auth_users").select("*").eq("role", "RESELLER");
      return jsonResponse({
        config: rCfg,
        applications: (apps || []).map((a: any) => ({
          id: a.id,
          userId: a.user_id,
          userNameAr: a.user_name_ar,
          userEmail: a.user_email,
          contactHandle: a.whatsapp_phone || "",
          expectedMonthlyVolumeUsd: Number(a.expected_monthly_usd || 100),
          businessNote: a.business_description || "",
          currentBalanceUsd: 0,
          totalSpentUsd: 0,
          fraudScore: 0,
          status: a.status,
          createdAt: Number(a.created_at),
        })),
        activeResellers: (resellers || []).map(sanitizeDbUser),
      });
    }

    if (method === "POST" && path === "/api/admin/resellers/config") {
      await setKvValue(supabase, "reseller_config", body);
      return jsonResponse({ ok: true, config: body });
    }

    if (method === "POST" && path.startsWith("/api/admin/resellers/") && path.endsWith("/review")) {
      const id = path.split("/")[4];
      const action = String(body?.action || "").toUpperCase();
      const { data: appItem } = await supabase.from("reseller_applications").select("*").eq("id", id).maybeSingle();
      if (!appItem) return jsonResponse({ error: "الطلب غير موجود." }, 404);
      if (action === "APPROVE") {
        const tier = body?.tier === "GOLD" ? "GOLD" : "SILVER";
        const discount = Number(body?.discountPercent || (tier === "GOLD" ? 16 : 10));
        await Promise.all([
          supabase.from("reseller_applications").update({ status: "APPROVED", reviewed_at: Date.now() }).eq("id", id),
          supabase
            .from("auth_users")
            .update({ role: "RESELLER", reseller_tier: tier, reseller_discount_percent: discount, reseller_approved_at: Date.now() })
            .eq("id", appItem.user_id),
          supabase.from("user_wallets").update({ role: "RESELLER", vip_discount_percent: discount }).eq("user_id", appItem.user_id),
        ]);
      } else {
        await supabase.from("reseller_applications").update({ status: "REJECTED", reviewed_at: Date.now() }).eq("id", id);
      }
      return jsonResponse({ ok: true });
    }

    if (method === "GET" && path === "/api/admin/security/overview") {
      const policy = await getKvValue(supabase, "security_policy", {
        strictAutoPayments: true,
        autoPaymentsPanicStop: false,
        enforceEmailWhitelist: true,
        allowedEmailDomains: DEFAULT_ALLOWED_EMAIL_DOMAINS,
        autoRestrictScoreThreshold: 60,
        autoSuspendScoreThreshold: 100,
      });
      return jsonResponse({ policy, riskProfiles: [], events: [] });
    }

    if (method === "POST" && path === "/api/admin/security/config") {
      await setKvValue(supabase, "security_policy", body);
      return jsonResponse({ ok: true, policy: body });
    }

    if (method === "POST" && path.startsWith("/api/admin/security/users/")) {
      const userId = path.split("/")[5];
      const action = String(body?.action || "").toUpperCase();
      if (action === "UNBAN_RESET") {
        await supabase.from("auth_users").update({ is_suspended: false, fraud_score: 0, restricted_until: null }).eq("id", userId);
      } else if (action === "PERMA_BAN") {
        await supabase.from("auth_users").update({ is_suspended: true }).eq("id", userId);
      }
      return jsonResponse({ ok: true });
    }

    if (method === "POST" && path === "/api/admin/settings") {
      const adminUser = await getAuthUser(req, supabase);
      if (!adminUser || adminUser.role !== "ADMIN") {
        return jsonResponse({ error: "صلاحيات المدير العام مطلوبة." }, 403);
      }

      if (typeof body?.binanceUsdtTrc20 === "string") {
        const cleanTrc20 = body.binanceUsdtTrc20.trim();
        if (cleanTrc20 && !/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(cleanTrc20)) {
          return jsonResponse({ error: "عنوان محفظة USDT TRC20 غير صالح (يجب أن يبدأ بحرف T ويتكون من 34 محرفاً)." }, 400);
        }
      }
      if (typeof body?.binanceUsdtBep20 === "string") {
        const cleanBep20 = body.binanceUsdtBep20.trim();
        if (cleanBep20 && !/^0x[a-fA-F0-9]{40}$/.test(cleanBep20)) {
          return jsonResponse({ error: "عنوان محفظة USDT BEP20 غير صالح (يجب أن يبدأ بـ 0x ويتكون من 42 محرفاً سداسياً)." }, 400);
        }
      }

      const prevCfg = await getAppSettings(supabase);
      const nowIso = new Date().toISOString();

      const nextSmsMarkup =
        body?.smsMarkupPercent !== undefined && Number.isFinite(Number(body.smsMarkupPercent)) && Number(body.smsMarkupPercent) >= 0
          ? Number(body.smsMarkupPercent)
          : prevCfg.smsMarkupPercent;
      const nextEsimMarkup =
        body?.esimMarkupPercent !== undefined && Number.isFinite(Number(body.esimMarkupPercent)) && Number(body.esimMarkupPercent) >= 0
          ? Number(body.esimMarkupPercent)
          : prevCfg.esimMarkupPercent;
      const nextUsdToSyp =
        body?.usdToSypRate !== undefined && Number.isFinite(Number(body.usdToSypRate)) && Number(body.usdToSypRate) > 0
          ? Number(body.usdToSypRate)
          : prevCfg.usdToSypRate;
      const nextUsdToTry =
        body?.usdToTryRate !== undefined && Number.isFinite(Number(body.usdToTryRate)) && Number(body.usdToTryRate) > 0
          ? Number(body.usdToTryRate)
          : prevCfg.usdToTryRate;
      const nextUsdToUsdt =
        body?.usdToUsdtRate !== undefined && Number.isFinite(Number(body.usdToUsdtRate)) && Number(body.usdToUsdtRate) > 0
          ? Number(body.usdToUsdtRate)
          : prevCfg.usdToUsdtRate;
      const nextRubToUsd =
        body?.rubToUsdRate !== undefined && Number.isFinite(Number(body.rubToUsdRate)) && Number(body.rubToUsdRate) > 0
          ? Number(body.rubToUsdRate)
          : prevCfg.rubToUsdRate;

      const { error: settingsUpsertErr } = await supabase.from("app_settings").upsert(
        {
          id: "global_config",
          sms_markup_percent: nextSmsMarkup,
          esim_markup_percent: nextEsimMarkup,
          usd_to_syp_rate: nextUsdToSyp,
          usd_to_try_rate: nextUsdToTry,
          usd_to_usdt_rate: nextUsdToUsdt,
          rub_to_usd_rate: nextRubToUsd,
          updated_at: nowIso,
        },
        { onConflict: "id" }
      );
      if (settingsUpsertErr) {
        return jsonResponse(
          { error: `تعذر حفظ إعدادات التسعير في قاعدة البيانات: ${settingsUpsertErr.message}` },
          500
        );
      }

      const persistGwAddr = async (
        code: string,
        addr: string,
        qr: string,
        holder?: string,
        fallbackMeta?: { id: string; nameAr: string; minTopUp: number; currency: string; instructionsAr: string; defaultHolder: string }
      ) => {
        const { data: existing } = await supabase
          .from("payment_gateways")
          .select("id")
          .eq("code", code)
          .limit(1);
        if (existing && existing.length > 0) {
          const patchPayload: Record<string, unknown> = {
            account_address: addr,
            qr_code_text: qr,
            updated_at: nowIso,
          };
          if (holder !== undefined) patchPayload.account_holder = holder;
          await supabase.from("payment_gateways").update(patchPayload).eq("code", code);
        } else if (fallbackMeta) {
          await supabase.from("payment_gateways").upsert(
            {
              id: fallbackMeta.id,
              code,
              name_ar: fallbackMeta.nameAr,
              account_address: addr,
              account_holder: holder ?? fallbackMeta.defaultHolder,
              qr_code_text: qr,
              min_topup_amount: fallbackMeta.minTopUp,
              currency: fallbackMeta.currency,
              is_enabled: true,
              instructions_ar: fallbackMeta.instructionsAr,
              updated_at: nowIso,
            },
            { onConflict: "id" }
          );
        }
      };

      const gwPromises: Promise<unknown>[] = [];
      if (typeof body?.binancePayId === "string") {
        const addr = body.binancePayId.trim();
        gwPromises.push(
          persistGwAddr("binance", addr, addr ? `BINANCEPAY:${addr}` : "", undefined, {
            id: "gw-binance",
            nameAr: "باينانس باي (Binance Pay)",
            minTopUp: 2,
            currency: "USDT",
            instructionsAr: "أرسل USDT عبر Binance Pay ID بدون عمولة ثم ضع رقم الطلب (Order ID).",
            defaultHolder: "AliSMS Official Pay",
          })
        );
      }
      if (typeof body?.binanceUsdtTrc20 === "string") {
        const addr = body.binanceUsdtTrc20.trim();
        gwPromises.push(
          persistGwAddr("usdt_trc20", addr, addr, undefined, {
            id: "gw-usdt-trc20",
            nameAr: "شبكة ترون (USDT TRC20)",
            minTopUp: 5,
            currency: "USDT",
            instructionsAr: "أرسل USDT على شبكة TRC20 حصراً ثم أدخل رمز المعاملة (TxID).",
            defaultHolder: "USDT Treasury TRC20",
          })
        );
      }
      if (typeof body?.binanceUsdtBep20 === "string") {
        const addr = body.binanceUsdtBep20.trim();
        gwPromises.push(
          persistGwAddr("usdt_bep20", addr, addr, undefined, {
            id: "gw-usdt-bep20",
            nameAr: "USDT (شبكة BEP20 — تحقق تلقائي فوري)",
            minTopUp: 1,
            currency: "USDT",
            instructionsAr: "أدخل المبلغ لتوليد فاتورة مؤقتة بمبلغ دقيق على شبكة BSC (BEP20)، حوّل المبلغ تماماً ثم الصق رمز المعاملة (TxHash) للتحقق المباشر التلقائي.",
            defaultHolder: "BNB Smart Chain (BEP20)",
          })
        );
      }
      if (typeof body?.shamcashWalletAddress === "string" || typeof body?.shamcashAccountHolder === "string") {
        const addr =
          typeof body?.shamcashWalletAddress === "string"
            ? body.shamcashWalletAddress.trim()
            : prevCfg.shamcashWalletAddress;
        gwPromises.push(
          persistGwAddr(
            "shamcash",
            addr,
            addr,
            typeof body?.shamcashAccountHolder === "string" ? body.shamcashAccountHolder.trim() : undefined
          )
        );
      }
      if (typeof body?.syriatelMerchantCode === "string" || typeof body?.syriatelMerchantName === "string") {
        const addr =
          typeof body?.syriatelMerchantCode === "string"
            ? body.syriatelMerchantCode.trim()
            : prevCfg.syriatelMerchantCode;
        gwPromises.push(
          persistGwAddr(
            "syriatel",
            addr,
            addr,
            typeof body?.syriatelMerchantName === "string" ? body.syriatelMerchantName.trim() : undefined
          )
        );
      }
      if (gwPromises.length > 0) {
        await Promise.all(gwPromises);
      }

      const [cfg, gwAllRes, syncStatus, grizzlyEsimSession] = await Promise.all([
        getAppSettings(supabase),
        supabase.from("payment_gateways").select("code,account_address,account_holder"),
        getProviderBalance(),
        loadGrizzlyEsimSession(supabase),
      ]);
      const gwAddrMap = new Map<string, string>();
      const gwHolderMap = new Map<string, string>();
      for (const r of gwAllRes.data || []) {
        const c = String(r.code || "").toLowerCase();
        gwAddrMap.set(c, String(r.account_address || "").trim());
        gwHolderMap.set(c, String(r.account_holder || "").trim());
      }
      return jsonResponse({
        settings: {
          hasApiKey: Boolean(Deno.env.get("GRIZZLY_API_KEY")),
          maskedApiKey: maskKey(Deno.env.get("GRIZZLY_API_KEY")),
          hasSyriaTodayKey: Boolean(Deno.env.get("SYRIA_TODAY_API_KEY")),
          hasBinanceApiKeys: Boolean(Deno.env.get("BINANCE_API_KEY") && Deno.env.get("BINANCE_API_SECRET")),
          hasSupabaseConfig: true,
          supabaseTablesReady: true,
          supabaseStatusMessage: "متصل بقاعدة البيانات السحابية وجميع الجداول جاهزة ✓",
          isLiveMode: syncStatus.isLive,
          providerBalanceRub: syncStatus.balanceRub,
          providerBalanceUsd: syncStatus.balanceRub !== null ? Number(syncStatus.balanceRub.toFixed(2)) : null,
          smsMarkupPercent: cfg.smsMarkupPercent,
          esimMarkupPercent: cfg.esimMarkupPercent,
          usdToSypRate: cfg.usdToSypRate,
          usdToTryRate: cfg.usdToTryRate,
          usdToUsdtRate: cfg.usdToUsdtRate,
          rubToUsdRate: cfg.rubToUsdRate,
          syriatelMerchantCode: gwAddrMap.get("syriatel") ?? cfg.syriatelMerchantCode,
          syriatelMerchantName: gwHolderMap.get("syriatel") ?? cfg.syriatelMerchantName,
          shamcashWalletAddress: gwAddrMap.get("shamcash") ?? cfg.shamcashWalletAddress,
          shamcashAccountHolder: gwHolderMap.get("shamcash") ?? cfg.shamcashAccountHolder,
          binancePayId: gwAddrMap.get("binance") ?? "",
          binanceUsdtTrc20: gwAddrMap.get("usdt_trc20") ?? "",
          binanceUsdtBep20: gwAddrMap.get("usdt_bep20") ?? "",
          hasGrizzlyEsimSession: Boolean(grizzlyEsimSession && (grizzlyEsimSession.accessToken || grizzlyEsimSession.refreshToken)),
          grizzlyEsimSessionMode:
            grizzlyEsimSession && grizzlyEsimSession.refreshToken
              ? "AUTO_REFRESH"
              : grizzlyEsimSession && grizzlyEsimSession.accessToken
              ? "TOKEN_ONLY"
              : "DISCONNECTED",
          grizzlyEsimLastError: grizzlyEsimSession?.lastError || null,
          grizzlyEsimLastSyncAt: grizzlyEsimSession?.lastSyncAt || null,
          grizzlyEsimAccountLabel: grizzlyEsimSession?.accountLabel || null,
          grizzlyEsimBalanceUsd: grizzlyEsimSession?.balanceUsd ?? null,
        },
      });
    }

    if (method === "POST" && path === "/api/supabase/sync") {
      const adminUser = await getAuthUser(req, supabase);
      if (!adminUser || adminUser.role !== "ADMIN") {
        return jsonResponse({ ok: false, syncedTables: 0, message: "صلاحيات المدير العام مطلوبة." }, 403);
      }
      let syncedTables = 0;
      if (body?.cmsConfig && typeof body.cmsConfig === "object") {
        const nextCms = { ...body.cmsConfig };
        if (
          typeof nextCms.siteLogoUrl === "string" &&
          isSelfProxyAssetUrl(nextCms.siteLogoUrl, "/brand-icon.png")
        ) {
          const existingCfg = await getAppSettings(supabase);
          const existingLogo =
            existingCfg.cmsConfig && typeof existingCfg.cmsConfig.siteLogoUrl === "string"
              ? existingCfg.cmsConfig.siteLogoUrl
              : "";
          if (existingLogo) {
            nextCms.siteLogoUrl = existingLogo;
          }
        }
        await supabase.from("app_settings").upsert({ id: "global_config", cms_payload: nextCms }, { onConflict: "id" });
        cachedBrandLogo = null;
        syncedTables++;
      }
      if (Array.isArray(body?.paymentGateways) && body.paymentGateways.length > 0) {
        const nowIso = new Date().toISOString();
        const existingGwMeta = await getKvValue<Record<string, any>>(supabase, "payment_gateways_meta", {});
        const metaMap: Record<string, any> = {};
        const incomingIds = new Set<string>();
        const gwPayload = body.paymentGateways.map((g: any) => {
          const cleanId = String(g.id || "").trim();
          const cleanAddr = String(g.accountAddress || "").trim();
          const code = String(g.code || "").toLowerCase();
          incomingIds.add(cleanId);
          const prevMeta = existingGwMeta?.[cleanId] || existingGwMeta?.[code] || {};
          const incomingIcon = typeof g.iconUrl === "string" ? g.iconUrl.trim() : "";
          const incomingQr = typeof g.qrImageUrl === "string" ? g.qrImageUrl.trim() : "";
          const resolvedIcon = isSelfProxyAssetUrl(incomingIcon, "/gateway-asset/")
            ? prevMeta.iconUrl
            : sanitizeGatewayMediaUrl(g.iconUrl, 900_000);
          const resolvedQr = isSelfProxyAssetUrl(incomingQr, "/gateway-asset/")
            ? prevMeta.qrImageUrl
            : sanitizeGatewayMediaUrl(g.qrImageUrl, 2_200_000);
          const safeFields = Array.isArray(g.customFields)
            ? g.customFields.slice(0, 15).map((f: any) => ({
                id: String(f?.id || `cf-${Date.now()}`),
                labelAr: String(f?.labelAr || "").trim().slice(0, 80),
                placeholder: typeof f?.placeholder === "string" ? f.placeholder.trim().slice(0, 100) : undefined,
                type: ["text", "number", "tel"].includes(String(f?.type)) ? String(f.type) : "text",
                required: Boolean(f?.required),
              }))
            : undefined;
          metaMap[cleanId] = {
            showInstantBadge: typeof g.showInstantBadge === "boolean" ? g.showInstantBadge : undefined,
            showVerificationBadge: typeof g.showVerificationBadge === "boolean" ? g.showVerificationBadge : undefined,
            isAutomated: typeof g.isAutomated === "boolean" ? g.isAutomated : undefined,
            allowReceiptUpload: typeof g.allowReceiptUpload === "boolean" ? g.allowReceiptUpload : undefined,
            requireReceiptUpload: typeof g.requireReceiptUpload === "boolean" ? g.requireReceiptUpload : undefined,
            iconUrl: resolvedIcon,
            qrImageUrl: resolvedQr,
            customFields: safeFields,
          };
          return {
            id: cleanId,
            code: g.code,
            name_ar: String(g.nameAr || g.code || "").trim().slice(0, 120),
            account_address: cleanAddr,
            account_holder: String(g.accountHolder || "").trim().slice(0, 120),
            qr_code_text:
              code === "binance"
                ? cleanAddr
                  ? `BINANCEPAY:${cleanAddr}`
                  : ""
                : String(g.qrCodeText || "").trim() || cleanAddr,
            min_topup_amount:
              Number.isFinite(Number(g.minTopUpAmount)) && Number(g.minTopUpAmount) > 0
                ? Number(g.minTopUpAmount)
                : 1,
            currency: g.currency || "USD",
            is_enabled: Boolean(g.isEnabled),
            instructions_ar: g.instructionsAr || "",
            updated_at: nowIso,
          };
        });
        const { data: existingRows } = await supabase.from("payment_gateways").select("id");
        await supabase.from("payment_gateways").upsert(gwPayload, { onConflict: "id" });
        await setKvValue(supabase, "payment_gateways_meta", metaMap);
        cachedGatewayMeta = { timestamp: Date.now(), data: metaMap };
        for (const row of existingRows || []) {
          const oldId = String(row.id);
          if (!incomingIds.has(oldId)) {
            await supabase.from("payment_gateways").delete().eq("id", oldId);
          }
        }
        syncedTables++;
      }
      if (Array.isArray(body?.pricingOverrides) && body.pricingOverrides.length > 0) {
        const ovrPayload = body.pricingOverrides.map((o: any) => ({
          id: o.id,
          target_type: o.targetType,
          target_code: o.targetCode,
          target_name_ar: o.targetNameAr,
          custom_markup_percent: o.customMarkupPercent,
          fixed_price_usd: o.fixedPriceUsd,
          is_hidden: Boolean(o.isHidden),
        }));
        await supabase.from("pricing_overrides").upsert(ovrPayload, { onConflict: "id" });
        syncedTables++;
      }
      if (Array.isArray(body?.customESimPlans) && body.customESimPlans.length > 0) {
        const catPayload = body.customESimPlans.map((p: any) => ({
          id: String(p.id),
          country_name_ar: String(p.countryNameAr || ""),
          iso2: String(p.iso2 || "GL").toUpperCase(),
          region: String(p.region || "local"),
          data_label_ar: String(p.dataLabelAr || ""),
          validity_days: Number(p.validityDays || 30),
          network_type: String(p.networkType || "5G"),
          base_cost_usd: Number(p.baseCostUsd || 0),
          is_available: p.isAvailable !== false,
          payload: p,
          updated_at: new Date().toISOString(),
        }));
        await supabase.from("esim_custom_catalog").upsert(catPayload, { onConflict: "id" });
        syncedTables++;
      }
      if (Array.isArray(body?.lpaInventory) && body.lpaInventory.length > 0) {
        const lpaPayload = body.lpaInventory.map((l: any) => ({
          id: String(l.id),
          plan_id: String(l.planId || "ANY"),
          country_name_ar: String(l.countryNameAr || ""),
          iso2: String(l.iso2 || "ANY").toUpperCase(),
          data_label_ar: String(l.dataLabelAr || ""),
          smdp_address: String(l.smdpAddress || ""),
          activation_code: String(l.activationCode || ""),
          lpa_string: String(l.lpaString || `LPA:1$${String(l.smdpAddress || "")}$${String(l.activationCode || "")}`),
          iccid: String(l.iccid || "N/A"),
          is_used: Boolean(l.isUsed),
          assigned_order_id: l.assignedOrderId || null,
        }));
        await supabase.from("esim_lpa_inventory").upsert(lpaPayload, { onConflict: "id" });
        syncedTables++;
      }
      return jsonResponse({
        ok: true,
        syncedTables,
        tablesReady: true,
        message: `تمت المزامنة السحابية الآمنة بنجاح (${syncedTables} جداول محدثة).`,
      });
    }

    // ------------------------------------------------------------------------
    // 7B. ADMIN eSIM CATALOG, LPA INVENTORY & FULFILLMENT ROUTES
    // ------------------------------------------------------------------------
    if (method === "POST" && path === "/api/admin/esim/custom-plans") {
      const adminUser = await getAuthUser(req, supabase);
      if (!adminUser || adminUser.role !== "ADMIN") {
        return jsonResponse({ error: "صلاحيات المدير العام مطلوبة." }, 403);
      }
      const plan = body?.plan;
      if (!plan || !String(plan.countryNameAr || "").trim()) {
        return jsonResponse({ error: "يرجى إدخال اسم الدولة أو المنطقة للباقة." }, 400);
      }
      const baseCostUsd = Number(plan.baseCostUsd || 0);
      if (!Number.isFinite(baseCostUsd) || baseCostUsd <= 0) {
        return jsonResponse({ error: "يرجى إدخال تكلفة أساسية صالحة للباقة." }, 400);
      }
      const cleanId = String(plan.id || `custom-esim-${Date.now()}`).trim();
      const iso2 = String(plan.iso2 || "GL").trim().toUpperCase().slice(0, 6);
      const validityDays = Math.max(1, Number(plan.validityDays || 30));
      const dataLabelAr = String(plan.dataLabelAr || `${Number(plan.dataAmountGb || 10)} جيجابايت`).trim();
      const normalizedPlan = {
        ...plan,
        id: cleanId,
        countryNameAr: String(plan.countryNameAr).trim(),
        iso2,
        region: ["local", "regional", "global"].includes(String(plan.region)) ? String(plan.region) : "local",
        dataLabelAr,
        validityDays,
        networkType: String(plan.networkType || "5G").trim(),
        baseCostUsd,
        isAvailable: plan.isAvailable !== false,
        isCustomAdminPlan: true,
      };
      await supabase.from("esim_custom_catalog").upsert(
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
        { onConflict: "id" }
      );
      return jsonResponse({ plan: normalizedPlan });
    }

    if (method === "DELETE" && path.startsWith("/api/admin/esim/custom-plans/")) {
      const adminUser = await getAuthUser(req, supabase);
      if (!adminUser || adminUser.role !== "ADMIN") {
        return jsonResponse({ error: "صلاحيات المدير العام مطلوبة." }, 403);
      }
      const planId = decodeURIComponent(path.replace("/api/admin/esim/custom-plans/", "").split("/")[0] || "").trim();
      if (!planId) return jsonResponse({ error: "معرف الباقة مطلوب." }, 400);
      await supabase.from("esim_custom_catalog").delete().eq("id", planId);
      return jsonResponse({ ok: true, id: planId });
    }

    if (method === "POST" && path === "/api/admin/esim/lpa") {
      const adminUser = await getAuthUser(req, supabase);
      if (!adminUser || adminUser.role !== "ADMIN") {
        return jsonResponse({ error: "صلاحيات المدير العام مطلوبة." }, 403);
      }
      const item = body?.item;
      const smdpAddress = String(item?.smdpAddress || "").trim();
      const activationCode = String(item?.activationCode || "").trim();
      if (!smdpAddress || !activationCode) {
        return jsonResponse({ error: "يرجى إدخال عنوان SM-DP+ ورمز التفعيل (Activation Code)." }, 400);
      }
      const cleanId = String(item?.id || `lpa-${Date.now()}-${randomHex(2)}`).trim();
      const iso2 = String(item?.iso2 || "ANY").trim().toUpperCase().slice(0, 6);
      const planId = String(item?.planId || (iso2 === "ANY" ? "ANY" : `esim-${iso2.toLowerCase()}`)).trim();
      const countryNameAr = String(item?.countryNameAr || (iso2 === "ANY" ? "عام" : iso2)).trim();
      const dataLabelAr = String(item?.dataLabelAr || "").trim();
      const iccid = String(item?.iccid || "").trim() || "N/A";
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
      await supabase.from("esim_lpa_inventory").upsert(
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
        { onConflict: "id" }
      );
      return jsonResponse({ item: savedItem });
    }

    if (method === "DELETE" && path.startsWith("/api/admin/esim/lpa/")) {
      const adminUser = await getAuthUser(req, supabase);
      if (!adminUser || adminUser.role !== "ADMIN") {
        return jsonResponse({ error: "صلاحيات المدير العام مطلوبة." }, 403);
      }
      const itemId = decodeURIComponent(path.replace("/api/admin/esim/lpa/", "").split("/")[0] || "").trim();
      if (!itemId) return jsonResponse({ error: "معرف الشريحة مطلوب." }, 400);
      await supabase.from("esim_lpa_inventory").delete().eq("id", itemId);
      return jsonResponse({ ok: true, id: itemId });
    }

    if (method === "POST" && path === "/api/admin/esim/orders/fulfill") {
      const staff = await getAuthUser(req, supabase);
      if (!staff || (staff.role !== "ADMIN" && staff.role !== "MODERATOR")) {
        return jsonResponse({ error: "صلاحيات الإدارة أو الإشراف مطلوبة." }, 403);
      }
      const cleanId = String(body?.orderId || "").trim();
      const cleanSmdp = String(body?.smdpAddress || "").trim();
      const cleanCode = String(body?.activationCode || "").trim();
      if (!cleanId || !cleanSmdp || !cleanCode) {
        return jsonResponse({ error: "يرجى إدخال معرف الطلب وعنوان SM-DP+ ورمز التفعيل." }, 400);
      }
      const rawLpa = String(body?.lpaString || "").trim();
      const cleanLpa = rawLpa.toUpperCase().startsWith("LPA:") ? rawLpa : `LPA:1$${cleanSmdp}$${cleanCode}`;

      const { data: dbOrder } = await supabase.from("esim_orders").select("*").eq("id", cleanId).maybeSingle();
      if (!dbOrder) return jsonResponse({ error: "طلب eSIM غير موجود." }, 404);
      if (String(dbOrder.status) === "CANCELLED") {
        return jsonResponse({ error: "لا يمكن تسليم طلب ملغى." }, 400);
      }
      const curIccid = String(dbOrder.iccid || "").trim();
      const finalIccid =
        String(body?.iccid || "").trim() ||
        (curIccid && curIccid !== "قيد التجهيز" ? curIccid : "VERIFIED-ESIM");

      await supabase
        .from("esim_orders")
        .update({
          iccid: finalIccid,
          smdp_address: cleanSmdp,
          activation_code: cleanCode,
          lpa_string: cleanLpa,
          status: "READY_TO_INSTALL",
        })
        .eq("id", cleanId);

      const esimOwners = await getKvValue<Record<string, string>>(supabase, "esim_order_owners", {});
      const ownerId = esimOwners[cleanId];
      const countryAr = String(dbOrder.country_name_ar || "");
      const dataLabelAr = String(dbOrder.data_label_ar || "");
      const purchasedMs = dbOrder.purchased_at ? new Date(dbOrder.purchased_at).getTime() : Date.now();
      const updatedOrder = {
        id: cleanId,
        userId: ownerId,
        iccid: finalIccid,
        planId: String(dbOrder.plan_id || ""),
        countryNameAr: countryAr,
        iso2: String(dbOrder.iso2 || "gl"),
        dataLabelAr,
        validityDays: Number(dbOrder.validity_days || 7),
        networkType: String(dbOrder.network_type || "5G"),
        smdpAddress: cleanSmdp,
        activationCode: cleanCode,
        lpaString: cleanLpa,
        status: "READY_TO_INSTALL",
        priceUsd: Number(dbOrder.price_usd || 0),
        priceSyp: Number(dbOrder.price_syp || 0),
        purchasedAt: purchasedMs,
        expiresAt: purchasedMs + Number(dbOrder.validity_days || 7) * 86400 * 1000,
      };
      if (ownerId) {
        await pushAccountNotificationToDb(
          supabase,
          ownerId,
          "order",
          `تم تفعيل شريحة eSIM (${countryAr})!`,
          `باقة ${dataLabelAr} جاهزة الآن — افتح قسم شرائح eSIM لمسح رمز QR أو نسخ بيانات SM-DP+.`,
          { tag: `esim-ready-${cleanId}` }
        );
      }
      await supabase.from("activity_logs").insert({
        id: `log-esim-fulfill-${Date.now()}-${randomHex(2)}`,
        event_type: "ESIM_FULFILL",
        title_ar: `تسليم بيانات eSIM للطلب ${cleanId}`,
        details_ar: `الدولة: ${countryAr} (${dataLabelAr})`,
        amount_usd: updatedOrder.priceUsd,
        net_profit_usd: 0,
      });
      return jsonResponse({ esimOrder: updatedOrder });
    }

    if (method === "POST" && path === "/api/admin/esim/orders/cancel") {
      const staff = await getAuthUser(req, supabase);
      if (!staff || (staff.role !== "ADMIN" && staff.role !== "MODERATOR")) {
        return jsonResponse({ error: "صلاحيات الإدارة أو الإشراف مطلوبة." }, 403);
      }
      const cleanId = String(body?.orderId || "").trim();
      const refundCustomer = body?.refundCustomer !== false;
      if (!cleanId) return jsonResponse({ error: "معرف الطلب مطلوب." }, 400);

      const { data: dbOrder } = await supabase.from("esim_orders").select("*").eq("id", cleanId).maybeSingle();
      if (!dbOrder) return jsonResponse({ error: "طلب eSIM غير موجود." }, 404);
      if (String(dbOrder.status) === "CANCELLED") {
        return jsonResponse({ error: "الطلب ملغى مسبقاً." }, 400);
      }
      await supabase.from("esim_orders").update({ status: "CANCELLED" }).eq("id", cleanId);

      const priceUsd = Number(dbOrder.price_usd || 0);
      const countryAr = String(dbOrder.country_name_ar || "");
      const esimOwners = await getKvValue<Record<string, string>>(supabase, "esim_order_owners", {});
      const ownerId = esimOwners[cleanId];
      let refundedUsd = 0;

      if (refundCustomer && ownerId && priceUsd > 0) {
        const [{ data: walletRow }, { data: ownerRow }] = await Promise.all([
          supabase.from("user_wallets").select("*").eq("user_id", ownerId).maybeSingle(),
          supabase.from("auth_users").select("id,name_ar,email,role,balance_usd").eq("id", ownerId).maybeSingle(),
        ]);
        const curBal = Number(walletRow?.balance_usd ?? ownerRow?.balance_usd ?? 0);
        const nextBal = Number((curBal + priceUsd).toFixed(2));
        refundedUsd = priceUsd;
        await Promise.all([
          supabase.from("user_wallets").upsert(
            {
              user_id: ownerId,
              user_name_ar: ownerRow?.name_ar || walletRow?.user_name_ar || "عميل المنصة",
              email_or_phone: ownerRow?.email || walletRow?.email_or_phone || ownerId,
              balance_usd: nextBal,
              role: ownerRow?.role || walletRow?.role || "USER",
              updated_at: new Date().toISOString(),
            },
            { onConflict: "user_id" }
          ),
          supabase.from("auth_users").update({ balance_usd: nextBal }).eq("id", ownerId),
        ]);
        await pushAccountNotificationToDb(
          supabase,
          ownerId,
          "wallet",
          `تم إلغاء طلب eSIM (${countryAr}) واسترداد الرصيد`,
          `تم إعادة مبلغ $${priceUsd.toFixed(2)} إلى محفظتك فوراً.`,
          { tag: `esim-cancel-${cleanId}` }
        );
      }
      await supabase.from("activity_logs").insert({
        id: `log-esim-cancel-${Date.now()}-${randomHex(2)}`,
        event_type: "ORDER_CANCEL",
        title_ar: `إلغاء شريحة eSIM (${countryAr})`,
        details_ar: `الطلب ${cleanId}${refundedUsd > 0 ? ` — تم استرداد $${refundedUsd.toFixed(2)}` : ""}`,
        amount_usd: refundedUsd,
        net_profit_usd: 0,
      });
      return jsonResponse({ ok: true, orderId: cleanId, status: "CANCELLED", refundedUsd });
    }

    if (method === "POST" && path === "/api/admin/esim/grizzly-session") {
      const adminUser = await getAuthUser(req, supabase);
      if (!adminUser || adminUser.role !== "ADMIN") {
        return jsonResponse({ error: "صلاحيات المدير العام مطلوبة." }, 403);
      }

      const parsed = parseGrizzlySessionInput(
        body?.rawSession,
        body?.accessToken,
        body?.refreshToken
      );
      if (!parsed.accessToken && !parsed.refreshToken) {
        return jsonResponse(
          { error: "يرجى لصق نص الجلسة (Cookie/JSON) أو إدخال Access Token / Refresh Token على الأقل." },
          400
        );
      }

      let candidate: GrizzlyEsimSessionRecord = {
        accessToken: parsed.accessToken,
        refreshToken: parsed.refreshToken,
        sessionToken: parsed.sessionToken || undefined,
        accessExpiresAt: parseJwtExpEdge(parsed.accessToken),
        lastError: null,
        updatedAt: Date.now(),
      };
      await setKvValue(supabase, "grizzly_esim_session", candidate);

      // If only refreshToken or legacy token was provided, try refreshing/migrating immediately
      if ((!candidate.accessToken && candidate.refreshToken) || (!candidate.refreshToken && candidate.accessToken)) {
        const ref = await refreshGrizzlyEsimSession(supabase, candidate);
        if (ref.ok) {
          candidate = ref.session;
        }
      }

      const [ordersTest, meTest, balTest] = await Promise.all([
        grizzlyWebRequest(supabase, "/esim/orders?limit=1"),
        grizzlyWebRequest(supabase, "/sms-users/me"),
        grizzlyWebRequest(supabase, "/sms-users/balance"),
      ]);

      const reloaded = (await loadGrizzlyEsimSession(supabase)) || candidate;
      const accountLabel = String(
        meTest.data?.email || meTest.data?.user?.email || meTest.data?.username || reloaded.accountLabel || ""
      ).trim() || null;
      const balCandidate =
        typeof balTest.data === "number" || typeof balTest.data === "string"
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
      await setKvValue(supabase, "grizzly_esim_session", finalSession);

      if (!ordersTest.ok) {
        return jsonResponse(
          {
            error: `تعذر التحقق من الجلسة لدى غرزلي (${finalSession.lastError}). تأكد من نسخ authToken و refreshToken بشكل صحيح.`,
            hasGrizzlyEsimSession: Boolean(finalSession.accessToken || finalSession.refreshToken),
            grizzlyEsimSessionMode: finalSession.refreshToken ? "AUTO_REFRESH" : "TOKEN_ONLY",
            grizzlyEsimLastError: finalSession.lastError,
          },
          400
        );
      }

      // Immediately sync any pending eSIM orders!
      const [esimOwners, pendingRes] = await Promise.all([
        getKvValue<Record<string, string>>(supabase, "esim_order_owners", {}),
        supabase.from("esim_orders").select("*").eq("status", "PENDING_PROVISIONING").limit(30),
      ]);
      const syncSummary = await syncPendingEsimOrdersWithGrizzly(
        supabase,
        pendingRes.data || [],
        esimOwners,
        { awaitNotificationDispatch: false }
      );
      if (syncSummary.remainingPendingCount > 0) {
        runInEdgeBackground(runEdgeBackgroundEsimWatchLoop(supabase, supabaseUrl, serviceRoleKey));
      }

      return jsonResponse({
        ok: true,
        hasGrizzlyEsimSession: true,
        grizzlyEsimSessionMode: finalSession.refreshToken ? "AUTO_REFRESH" : "TOKEN_ONLY",
        grizzlyEsimLastError: null,
        grizzlyEsimLastSyncAt: finalSession.lastSyncAt,
        grizzlyEsimAccountLabel: finalSession.accountLabel,
        grizzlyEsimBalanceUsd: finalSession.balanceUsd,
        syncSummary,
      });
    }

    if (method === "DELETE" && path === "/api/admin/esim/grizzly-session") {
      const adminUser = await getAuthUser(req, supabase);
      if (!adminUser || adminUser.role !== "ADMIN") {
        return jsonResponse({ error: "صلاحيات المدير العام مطلوبة." }, 403);
      }
      await setKvValue(supabase, "grizzly_esim_session", null);
      return jsonResponse({ ok: true });
    }

    if (method === "POST" && path === "/api/admin/esim/sync-now") {
      const staff = await getAuthUser(req, supabase);
      if (!staff || (staff.role !== "ADMIN" && staff.role !== "MODERATOR")) {
        return jsonResponse({ error: "صلاحيات الإدارة أو الإشراف مطلوبة." }, 403);
      }
      const [esimOwners, pendingRes, balTest] = await Promise.all([
        getKvValue<Record<string, string>>(supabase, "esim_order_owners", {}),
        supabase.from("esim_orders").select("*").eq("status", "PENDING_PROVISIONING").limit(30),
        grizzlyWebRequest(supabase, "/sms-users/balance"),
      ]);
      const sessNow = await loadGrizzlyEsimSession(supabase);
      if (sessNow && balTest.ok) {
        const balNum = Number(
          typeof balTest.data === "number" || typeof balTest.data === "string"
            ? balTest.data
            : balTest.data?.balance ?? NaN
        );
        if (Number.isFinite(balNum)) {
          await setKvValue(supabase, "grizzly_esim_session", {
            ...sessNow,
            balanceUsd: Number(balNum.toFixed(2)),
            lastSyncAt: Date.now(),
            lastError: null,
          });
        }
      }
      const syncSummary = await syncPendingEsimOrdersWithGrizzly(
        supabase,
        pendingRes.data || [],
        esimOwners,
        { awaitNotificationDispatch: true }
      );
      return jsonResponse({ ok: true, syncSummary });
    }

    // ------------------------------------------------------------------------
    // 8. SUPPORT CHAT & TRANSLATE & PUSH
    // ------------------------------------------------------------------------
    const mergeEdgeMessages = (baseList: any[] | undefined, extraList: any[] | undefined) => {
      const byId = new Map<string, any>();
      for (const m of baseList || []) {
        if (m && m.id) byId.set(String(m.id), m);
      }
      for (const m of extraList || []) {
        if (m && m.id) byId.set(String(m.id), m);
      }
      return Array.from(byId.values()).sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
    };

    if (method === "GET" && path === "/api/support/my-conversation") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      const markRead = url.searchParams.get("markRead") === "1";
      const [{ data: conv }, statusMap, banMap] = await Promise.all([
        supabase.from("support_conversations").select("*").eq("user_id", user.id).maybeSingle(),
        getKvValue<Record<string, "OPEN" | "RESOLVED">>(supabase, "support_conversation_statuses", {}),
        getKvValue<Record<string, { banned: boolean; reason?: string; bannedAt?: number }>>(
          supabase,
          "support_chat_banned_users",
          {}
        ),
      ]);
      const currentStatus = statusMap?.[user.id] === "RESOLVED" ? "RESOLVED" : "OPEN";
      const banRec = banMap?.[user.id];
      if (conv && markRead && Number(conv.unread_user || 0) > 0) {
        await supabase.from("support_conversations").update({ unread_user: 0 }).eq("user_id", user.id);
      }
      const convObj = conv
        ? {
            id: `conv-${user.id}`,
            userId: user.id,
            userName: user.name_ar,
            userEmail: user.email,
            userAvatarUrl: user.avatar_url || undefined,
            status: currentStatus,
            chatBanned: Boolean(banRec?.banned),
            chatBanReason: banRec?.reason || undefined,
            unreadForAdmin: Number(conv.unread_admin || 0),
            unreadForUser: markRead ? 0 : Number(conv.unread_user || 0),
            updatedAt: Number(conv.updated_at || Date.now()),
            messages: mergeEdgeMessages(Array.isArray(conv.messages) ? conv.messages : [], []),
          }
        : {
            id: `conv-${user.id}`,
            userId: user.id,
            userName: user.name_ar,
            userEmail: user.email,
            userAvatarUrl: user.avatar_url || undefined,
            status: "OPEN",
            chatBanned: Boolean(banRec?.banned),
            chatBanReason: banRec?.reason || undefined,
            unreadForAdmin: 0,
            unreadForUser: 0,
            updatedAt: Date.now(),
            messages: [
              {
                id: `msg-welcome-${user.id}`,
                conversationId: `conv-${user.id}`,
                senderId: "usr-admin-1",
                senderName: "الإدارة العليا — AliSMS",
                senderRole: "ADMIN",
                type: "text",
                text: "مرحباً بك في الدعم الفني المباشر! يمكنك إرسال استفسارك هنا وسيتم الرد عليك فوراً.",
                createdAt: Date.now(),
              },
            ],
          };
      return jsonResponse({ conversation: convObj });
    }

    if (method === "POST" && path === "/api/support/read") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      await supabase.from("support_conversations").update({ unread_user: 0 }).eq("user_id", user.id);
      return jsonResponse({ ok: true });
    }

    if (method === "GET" && path === "/api/support/admin/conversations") {
      const user = await getAuthUser(req, supabase);
      if (!user || (user.role !== "ADMIN" && user.role !== "MODERATOR")) {
        return jsonResponse({ error: "صلاحيات غير كافية." }, 403);
      }
      const [{ data: rows }, statusMap, banMap] = await Promise.all([
        supabase.from("support_conversations").select("*").order("updated_at", { ascending: false }).limit(200),
        getKvValue<Record<string, "OPEN" | "RESOLVED">>(supabase, "support_conversation_statuses", {}),
        getKvValue<Record<string, { banned: boolean; reason?: string; bannedAt?: number }>>(
          supabase,
          "support_chat_banned_users",
          {}
        ),
      ]);
      const conversations = (rows || []).map((r: any) => {
        const banRec = banMap?.[String(r.user_id)];
        return {
          id: `conv-${r.user_id}`,
          userId: r.user_id,
          userName: r.user_name_ar || "مستخدم",
          userEmail: r.user_email || "",
          status: statusMap?.[String(r.user_id)] === "RESOLVED" ? "RESOLVED" : "OPEN",
          chatBanned: Boolean(banRec?.banned),
          chatBanReason: banRec?.reason || undefined,
          unreadForAdmin: Number(r.unread_admin || 0),
          unreadForUser: Number(r.unread_user || 0),
          updatedAt: Number(r.updated_at || Date.now()),
          messages: mergeEdgeMessages(Array.isArray(r.messages) ? r.messages : [], []),
        };
      });
      const totalUnreadForAdmin = conversations.reduce((sum: number, c: any) => sum + Number(c.unreadForAdmin || 0), 0);
      return jsonResponse({ conversations, totalUnreadForAdmin });
    }

    if (method === "POST" && path === "/api/support/admin/read") {
      const user = await getAuthUser(req, supabase);
      if (!user || (user.role !== "ADMIN" && user.role !== "MODERATOR")) {
        return jsonResponse({ error: "صلاحيات غير كافية." }, 403);
      }
      const targetUserId = String(body?.conversationId || "").replace(/^conv-/, "");
      if (!targetUserId) return jsonResponse({ error: "المحادثة غير موجودة." }, 400);
      await supabase.from("support_conversations").update({ unread_admin: 0 }).eq("user_id", targetUserId);
      return jsonResponse({ ok: true });
    }

    if (method === "POST" && path === "/api/support/admin/ban") {
      const admin = await getAuthUser(req, supabase);
      if (!admin || admin.role !== "ADMIN") {
        return jsonResponse({ error: "يتطلب صلاحية المدير العام." }, 403);
      }
      const targetUserId = String(body?.userId || String(body?.conversationId || "").replace(/^conv-/, "")).trim();
      if (!targetUserId) return jsonResponse({ error: "معرّف المستخدم مطلوب." }, 400);
      const banned = Boolean(body?.banned);
      const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 240) || undefined : undefined;
      const banMap =
        (await getKvValue<Record<string, { banned: boolean; reason?: string; bannedAt: number; bannedBy?: string }>>(
          supabase,
          "support_chat_banned_users",
          {}
        )) || {};
      banMap[targetUserId] = {
        banned,
        reason: banned ? reason : undefined,
        bannedAt: Date.now(),
        bannedBy: admin.name_ar,
      };
      await setKvValue(supabase, "support_chat_banned_users", banMap);
      await supabase.from("support_conversations").update({ unread_admin: 0, updated_at: Date.now() }).eq("user_id", targetUserId);
      await pushAccountNotificationToDb(
        supabase,
        targetUserId,
        "support",
        banned ? "تم حظرك من محادثة الدعم الفني" : "تم رفع الحظر عن محادثة الدعم الفني",
        banned
          ? reason
            ? `تم تقييد إرسال الرسائل في الدعم الفني. السبب: ${reason}`
            : "تم تقييد إرسال الرسائل في الدعم الفني من قِبل الإدارة."
          : "يمكنك الآن التواصل مع فريق الدعم الفني المباشر مجدداً.",
        { tag: `support-ban-${targetUserId}-${Date.now()}` }
      ).catch(() => {});
      return jsonResponse({ ok: true, chatBanned: banned, chatBanReason: banned ? reason : undefined });
    }

    if (method === "POST" && path === "/api/support/admin/status") {
      const user = await getAuthUser(req, supabase);
      if (!user || (user.role !== "ADMIN" && user.role !== "MODERATOR")) {
        return jsonResponse({ error: "صلاحيات غير كافية." }, 403);
      }
      const targetUserId = String(body?.conversationId || "").replace(/^conv-/, "");
      if (!targetUserId) return jsonResponse({ error: "المحادثة غير موجودة." }, 400);
      const nextStatus: "OPEN" | "RESOLVED" =
        body?.status === "RESOLVED" || body?.status === "CLOSED" ? "RESOLVED" : "OPEN";
      const statusMap =
        (await getKvValue<Record<string, "OPEN" | "RESOLVED">>(supabase, "support_conversation_statuses", {})) || {};
      statusMap[targetUserId] = nextStatus;
      await setKvValue(supabase, "support_conversation_statuses", statusMap);
      await supabase
        .from("support_conversations")
        .update({ unread_admin: 0, updated_at: Date.now() })
        .eq("user_id", targetUserId);
      return jsonResponse({ ok: true, status: nextStatus });
    }

    if (method === "DELETE" && path.startsWith("/api/support/admin/")) {
      const user = await getAuthUser(req, supabase);
      if (!user || user.role !== "ADMIN") {
        return jsonResponse({ error: "يتطلب صلاحية المدير العام." }, 403);
      }
      const rawId = decodeURIComponent(path.replace("/api/support/admin/", ""));
      const targetUserId = rawId.replace(/^conv-/, "");
      if (targetUserId) {
        await supabase.from("support_conversations").delete().eq("user_id", targetUserId);
        const statusMap =
          (await getKvValue<Record<string, "OPEN" | "RESOLVED">>(supabase, "support_conversation_statuses", {})) || {};
        if (targetUserId in statusMap) {
          delete statusMap[targetUserId];
          await setKvValue(supabase, "support_conversation_statuses", statusMap);
        }
      }
      return jsonResponse({ ok: true });
    }

    if (method === "POST" && path === "/api/support/messages") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      const isStaff = user.role === "ADMIN" || user.role === "MODERATOR";

      // Enforce chat ban for non-staff users
      if (!isStaff) {
        const banMap =
          (await getKvValue<Record<string, { banned: boolean; reason?: string }>>(
            supabase,
            "support_chat_banned_users",
            {}
          )) || {};
        const banRec = banMap[user.id];
        if (banRec?.banned) {
          return jsonResponse(
            {
              error: banRec.reason
                ? `تم حظرك من المحادثة في الدعم الفني. السبب: ${banRec.reason}`
                : "تم حظرك من المحادثة في الدعم الفني من قِبل الإدارة.",
              chatBanned: true,
              chatBanReason: banRec.reason,
            },
            403
          );
        }
      }

      const targetUserId = isStaff && body?.conversationId ? String(body.conversationId).replace(/^conv-/, "") : user.id;
      const [{ data: existing }, banMap, statusMap] = await Promise.all([
        supabase.from("support_conversations").select("*").eq("user_id", targetUserId).maybeSingle(),
        getKvValue<Record<string, { banned: boolean; reason?: string }>>(
          supabase,
          "support_chat_banned_users",
          {}
        ),
        getKvValue<Record<string, "OPEN" | "RESOLVED">>(supabase, "support_conversation_statuses", {}),
      ]);
      const existingMessages: any[] = Array.isArray(existing?.messages) ? existing.messages : [];
      const cleanText = typeof body?.text === "string" ? body.text.trim().slice(0, 2000) : "";
      const msgType = body?.type === "image" || body?.type === "audio" ? body.type : "text";
      if (msgType === "text" && !cleanText) {
        return jsonResponse({ error: "يرجى كتابة رسالة قبل الإرسال." }, 400);
      }
      const senderDisplayName =
        user.role === "ADMIN" && typeof body?.adminDisplayName === "string" && body.adminDisplayName.trim()
          ? body.adminDisplayName.trim()
          : user.role === "MODERATOR"
          ? `${user.name_ar} — مشرف`
          : user.name_ar;
      const msg = {
        id: `msg-${Date.now()}-${randomHex(2)}`,
        conversationId: `conv-${targetUserId}`,
        senderId: user.id,
        senderName: senderDisplayName,
        senderRole: user.role,
        senderAvatarUrl: user.avatar_url || undefined,
        type: msgType,
        text: cleanText || undefined,
        mediaDataUrl: body?.mediaDataUrl || undefined,
        audioDurationSec: typeof body?.audioDurationSec === "number" ? body.audioDurationSec : undefined,
        createdAt: Date.now(),
      };
      const messages = mergeEdgeMessages(existingMessages, [msg]);
      const now = Date.now();
      const isStaffReplyingToCustomer = isStaff && targetUserId !== user.id;
      const nextUnreadAdmin = isStaffReplyingToCustomer
        ? 0
        : isStaff
        ? 0
        : Number(existing?.unread_admin || 0) + 1;
      const nextUnreadUser = isStaffReplyingToCustomer
        ? Number(existing?.unread_user || 0) + 1
        : Number(existing?.unread_user || 0);
      await supabase.from("support_conversations").upsert(
        {
          user_id: targetUserId,
          user_name_ar: existing?.user_name_ar || user.name_ar,
          user_email: existing?.user_email || user.email,
          unread_admin: nextUnreadAdmin,
          unread_user: nextUnreadUser,
          updated_at: now,
          messages,
        },
        { onConflict: "user_id" }
      );
      let convStatus: "OPEN" | "RESOLVED" = statusMap?.[targetUserId] === "RESOLVED" ? "RESOLVED" : "OPEN";
      if (!isStaff && convStatus === "RESOLVED") {
        convStatus = "OPEN";
        const nextStatusMap = { ...(statusMap || {}), [targetUserId]: "OPEN" as const };
        await setKvValue(supabase, "support_conversation_statuses", nextStatusMap);
      }
      const previewText = cleanText || (msgType === "audio" ? "رسالة صوتية جديدة" : "مرفق صورة جديد");
      if (isStaffReplyingToCustomer) {
        await pushAccountNotificationToDb(
          supabase,
          targetUserId,
          "support",
          `رد جديد من الدعم الفني (${senderDisplayName})`,
          previewText.slice(0, 140),
          { tag: `support-reply-${msg.id}` }
        ).catch(() => {});
      } else if (!isStaff) {
        const { data: staffUsers } = await supabase
          .from("auth_users")
          .select("id")
          .in("role", ["ADMIN", "MODERATOR"]);
        const staffIds = (staffUsers || []).map((u: any) => String(u.id)).filter(Boolean);
        if (staffIds.length > 0) {
          await sendEdgeWebPushToUserIds(supabase, staffIds, {
            title: `رسالة دعم فني من ${existing?.user_name_ar || user.name_ar}`,
            body: previewText.slice(0, 140),
            tag: `support-user-${msg.id}`,
          }).catch(() => {});
        }
      }
      const banRec = banMap?.[targetUserId];
      return jsonResponse({
        message: msg,
        conversation: {
          id: `conv-${targetUserId}`,
          userId: targetUserId,
          userName: existing?.user_name_ar || user.name_ar,
          userEmail: existing?.user_email || user.email,
          status: convStatus,
          chatBanned: Boolean(banRec?.banned),
          chatBanReason: banRec?.reason || undefined,
          unreadForAdmin: nextUnreadAdmin,
          unreadForUser: nextUnreadUser,
          updatedAt: now,
          messages,
        },
      });
    }

    if (path.startsWith("/api/support/admin/")) {
      return jsonResponse({ ok: true });
    }

    if (method === "GET" && path === "/api/push/vapid-public-key") {
      const keys = await ensureEdgeVapidKeys(supabase);
      if (!keys?.publicKey) {
        return jsonResponse({ error: "تعذر تجهيز مفتاح الإشعارات الدفعية حالياً." }, 503);
      }
      return jsonResponse({ publicKey: keys.publicKey });
    }

    if (method === "GET" && path === "/api/push/status") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      const allSubs = await getKvValue<Record<string, EdgeWebPushSubscription[]>>(
        supabase,
        "web_push_subscriptions",
        {}
      );
      const userSubs = Array.isArray(allSubs?.[String(user.id)]) ? allSubs[String(user.id)] : [];
      return jsonResponse({
        enabled: userSubs.length > 0,
        devicesCount: userSubs.length,
        updatedAt: userSubs[0]?.updatedAt || null,
      });
    }

    if (method === "POST" && path === "/api/push/subscribe") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      const rawSub = body?.subscription;
      const userAgent = String(body?.userAgent || "").slice(0, 180);
      if (rawSub && typeof rawSub === "object") {
        const endpoint = String(rawSub.endpoint || "").trim();
        const p256dh = String(rawSub.keys?.p256dh || "").trim();
        const auth = String(rawSub.keys?.auth || "").trim();
        if (!endpoint || !isValidWebPushEndpointEdge(endpoint) || !p256dh || !auth) {
          return jsonResponse({ error: "بيانات اشتراك الإشعارات غير صالحة." }, 400);
        }
        const allSubs = await getKvValue<Record<string, EdgeWebPushSubscription[]>>(
          supabase,
          "web_push_subscriptions",
          {}
        );
        const uid = String(user.id);
        const existing = Array.isArray(allSubs?.[uid]) ? allSubs[uid] : [];
        allSubs[uid] = [
          {
            endpoint,
            expirationTime: rawSub.expirationTime ?? null,
            keys: { p256dh, auth },
            userAgent,
            updatedAt: Date.now(),
          },
          ...existing.filter((item) => item.endpoint !== endpoint),
        ].slice(0, 6);
        await setKvValue(supabase, "web_push_subscriptions", allSubs);
      }
      return jsonResponse({ ok: true, enabled: true });
    }

    if (method === "POST" && path === "/api/push/unsubscribe") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      const endpointToRemove = String(body?.endpoint || "").trim();
      const allSubs = await getKvValue<Record<string, EdgeWebPushSubscription[]>>(
        supabase,
        "web_push_subscriptions",
        {}
      );
      const uid = String(user.id);
      const existing = Array.isArray(allSubs?.[uid]) ? allSubs[uid] : [];
      if (endpointToRemove) {
        const remaining = existing.filter((item) => item.endpoint !== endpointToRemove);
        if (remaining.length > 0) allSubs[uid] = remaining;
        else delete allSubs[uid];
      } else {
        delete allSubs[uid];
      }
      await setKvValue(supabase, "web_push_subscriptions", allSubs);
      return jsonResponse({ ok: true, enabled: false });
    }

    if (method === "POST" && path === "/api/translate") {
      const targetLang = body?.targetLang === "tr" ? "tr" : body?.targetLang === "ar" ? "ar" : "en";
      const sourceLangRaw = String(body?.sourceLang || "auto").toLowerCase();
      const sourceLang = sourceLangRaw === "ar" || sourceLangRaw === "en" || sourceLangRaw === "tr" ? sourceLangRaw : "auto";
      const rawTexts: string[] = Array.isArray(body?.texts)
        ? body.texts.filter((s: any) => typeof s === "string" && s.trim().length > 0).slice(0, 40)
        : [];
      const texts = Array.from(new Set(rawTexts.map((s) => s.trim())));
      const translations: Record<string, string> = {};
      await Promise.all(
        texts.map(async (src) => {
          if (targetLang === "ar" && /[\u0600-\u06FF]/.test(src) && !/[A-Za-z]{3,}/.test(src)) {
            translations[src] = src;
            return;
          }
          if (
            targetLang === "en" &&
            !/[\u0600-\u06FF\u011E\u011F\u0130\u0131\u015E\u015F\u00C7\u00E7\u00D6\u00F6\u00DC\u00FC\u00C0-\u024F\u1E00-\u1EFF]/.test(
              src
            )
          ) {
            translations[src] = src;
            return;
          }

          const detectedSl =
            sourceLang !== "auto"
              ? sourceLang
              : /[\u0600-\u06FF]/.test(src)
              ? "ar"
              : /[ğĞşŞıİöÖüÜçÇ]/.test(src)
              ? "tr"
              : "en";

          // Primary: Google Translate GTX with browser-like headers
          try {
            const u = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
              sourceLang
            )}&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(src)}`;
            const r = await fetch(u, {
              headers: {
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
                Accept: "application/json,text/plain,*/*",
              },
              signal: AbortSignal.timeout(4500),
            });
            if (r.ok) {
              const d: any = await r.json();
              const out = Array.isArray(d?.[0])
                ? d[0].map((c: any) => (Array.isArray(c) ? String(c[0] || "") : "")).join("").trim()
                : "";
              if (out) {
                translations[src] = out;
                return;
              }
            }
          } catch {
            // Try fallback
          }

          // Fallback 1: Google web m.translate
          try {
            const mUrl = `https://translate.google.com/m?sl=${encodeURIComponent(sourceLang)}&tl=${encodeURIComponent(
              targetLang
            )}&q=${encodeURIComponent(src)}`;
            const mr = await fetch(mUrl, {
              headers: { "User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36" },
              signal: AbortSignal.timeout(4500),
            });
            if (mr.ok) {
              const html = await mr.text();
              const match = html.match(/<div class="result-container">([\s\S]*?)<\/div>/i);
              if (match && match[1]) {
                const decoded = match[1]
                  .replace(/&quot;/g, '"')
                  .replace(/&#39;/g, "'")
                  .replace(/&amp;/g, "&")
                  .replace(/&lt;/g, "<")
                  .replace(/&gt;/g, ">")
                  .trim();
                if (decoded) {
                  translations[src] = decoded;
                  return;
                }
              }
            }
          } catch {
            // Try MyMemory
          }

          // Fallback 2: MyMemory
          if (detectedSl !== targetLang) {
            try {
              const mmUrl = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
                src.slice(0, 480)
              )}&langpair=${encodeURIComponent(detectedSl)}|${encodeURIComponent(targetLang)}`;
              const mmRes = await fetch(mmUrl, { signal: AbortSignal.timeout(4500) });
              if (mmRes.ok) {
                const mmData: any = await mmRes.json();
                const out = String(mmData?.responseData?.translatedText || "").trim();
                if (out && out.toLowerCase() !== src.toLowerCase()) {
                  translations[src] = out;
                  return;
                }
              }
            } catch {
              // ignore
            }
          }

          translations[src] = src;
        })
      );
      return jsonResponse({ targetLang, translations });
    }

    if (method === "POST" && path === "/api/digital/ai-guide") {
      try {
        const rawTarget = String(body?.targetLang || "").toLowerCase();
        const targetLang: "ar" | "en" | "tr" | null =
          rawTarget === "ar" || rawTarget === "en" || rawTarget === "tr" ? rawTarget : null;
        if (!targetLang) {
          return jsonResponse({ ok: false, error: "Invalid targetLang." }, 400);
        }

        const kind: "product" | "instructions" = body?.kind === "instructions" ? "instructions" : "product";
        const normalizeSrc = (v: string) =>
          String(v || "")
            .replace(/\r\n/g, "\n")
            .replace(/[ \t]+/g, " ")
            .replace(/\n{3,}/g, "\n\n")
            .trim();
        const title = normalizeSrc(String(body?.title || "")).slice(0, 400);
        const text = normalizeSrc(String(body?.text || "")).slice(0, 6000);
        const force = Boolean(body?.force);

        if (!title && !text) {
          return jsonResponse({ ok: false, error: "Missing source text or title." }, 400);
        }

        const rawKeyBuf = new TextEncoder().encode(`${targetLang}::${kind}::${title.toLowerCase()}::${text}`);
        const digestBuf = await crypto.subtle.digest("SHA-256", rawKeyBuf);
        const cacheKey = Array.from(new Uint8Array(digestBuf))
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("")
          .slice(0, 32);

        const guidesStore = (await getKvValue<Record<string, any>>(supabase, "digital_ai_guides", {})) || {};
        if (!force && guidesStore[cacheKey] && Array.isArray(guidesStore[cacheKey].steps)) {
          return jsonResponse({ ok: true, guide: { ...guidesStore[cacheKey], cached: true } });
        }

        const geminiKey = (Deno.env.get("GEMINI_API_KEY") || "").trim();
        if (!geminiKey) {
          return jsonResponse(
            { ok: false, code: "AI_NOT_CONFIGURED", error: "GEMINI_API_KEY is not configured." },
            503
          );
        }

        const targetLangName =
          targetLang === "ar"
            ? "Arabic (Modern, clear, natural customer-friendly Arabic)"
            : targetLang === "tr"
            ? "Turkish (Natural, clear, customer-friendly Turkish)"
            : "English (Natural, clear, customer-friendly English)";

        const systemInstruction = [
          "You are an expert e-commerce localization editor for a digital products & subscriptions store.",
          `Read the raw source product ${
            kind === "instructions" ? "post-purchase usage instructions and description" : "details and description"
          } in its ORIGINAL native language (English, Vietnamese, Arabic, Turkish, Russian, or mixed supplier slang).`,
          `Rewrite and clarify everything cleanly into ${targetLangName}.`,
          "Rules:",
          "1. Do NOT produce awkward literal translation. Understand the meaning and write natural, crisp, easy-to-understand sentences.",
          "2. Decode supplier abbreviations accurately (BH/Bảo hành=warranty, KBH=no warranty, BHF=full warranty, acc riêng=private account, dùng chung=shared account, slot=invited seat, fake IP/proxy=VPN/proxy required).",
          "3. NEVER alter URLs, emails, delivery credential formats (like email|pass|2fa), codes, or exact numbers/durations. For spec key 'format', keep the raw exact pattern verbatim and set isLtr=true.",
          "4. Never invent promises or remove restrictions/warnings. Preserve every real condition, duration, device limit, region requirement, and warranty limit faithfully.",
          "5. Deduplicate repeated lines and keep bullets short and scannable.",
          "6. Output valid JSON strictly matching the schema.",
        ].join("\n");

        const prompt = [
          title ? `Product Title (original): ${title}` : "",
          `Source Text (original):\n${text || title}`,
        ]
          .filter(Boolean)
          .join("\n\n");

        const specLabels: Record<"ar" | "en" | "tr", Record<string, string>> = {
          ar: {
            format: "صيغة التسليم",
            duration: "مدة الاشتراك",
            warranty: "الضمان",
            devices: "الأجهزة المدعومة",
            type: "النوع / الفئة",
            region: "الدولة / النطاق",
          },
          tr: {
            format: "Teslimat Formatı",
            duration: "Paket Süresi",
            warranty: "Garanti",
            devices: "Cihaz Desteği",
            type: "Hesap Türü",
            region: "Bölge / IP",
          },
          en: {
            format: "Delivery Format",
            duration: "Package Duration",
            warranty: "Warranty",
            devices: "Devices",
            type: "Account Type",
            region: "Region / IP",
          },
        };

        const aiResp = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": geminiKey,
            "User-Agent": "aistudio-build",
          },
          body: JSON.stringify({
            model: "gemini-3.5-flash-lite",
            input: prompt,
            system_instruction: systemInstruction,
            generation_config: { thinking_level: "minimal" },
            store: false,
            response_format: {
              type: "text",
              mime_type: "application/json",
              schema: {
                type: "object",
                properties: {
                  detectedSourceLang: { type: "string" },
                  title: { type: "string" },
                  summary: { type: "string" },
                  specs: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: {
                        key: { type: "string", enum: ["format", "duration", "warranty", "devices", "type", "region"] },
                        value: { type: "string" },
                        isLtr: { type: "boolean" },
                      },
                      required: ["key", "value"],
                    },
                  },
                  steps: { type: "array", items: { type: "string" } },
                  warnings: { type: "array", items: { type: "string" } },
                },
                required: ["summary", "specs", "steps", "warnings"],
              },
            },
          }),
          signal: AbortSignal.timeout(18000),
        });

        if (!aiResp.ok) {
          const errText = await aiResp.text().catch(() => "");
          return jsonResponse(
            { ok: false, code: "AI_REWRITE_FAILED", error: errText.slice(0, 220) || "AI rewrite failed." },
            aiResp.status >= 400 && aiResp.status <= 599 ? aiResp.status : 502
          );
        }

        const aiData: any = await aiResp.json();
        let rawJson = String(aiData?.output_text || "").trim();
        if (!rawJson && Array.isArray(aiData?.steps)) {
          for (let i = aiData.steps.length - 1; i >= 0; i--) {
            const st = aiData.steps[i];
            if (st?.type === "model_output" && Array.isArray(st?.content)) {
              const joined = st.content
                .filter((c: any) => c?.type === "text" && c?.text)
                .map((c: any) => String(c.text))
                .join("")
                .trim();
              if (joined) {
                rawJson = joined;
                break;
              }
            }
          }
        }
        if (!rawJson) {
          return jsonResponse({ ok: false, code: "AI_EMPTY", error: "Empty AI response." }, 502);
        }

        let parsed: any;
        try {
          parsed = JSON.parse(rawJson);
        } catch {
          parsed = JSON.parse(rawJson.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim());
        }

        const allowedKeys = new Set(["format", "duration", "warranty", "devices", "type", "region"]);
        const seenKeys = new Set<string>();
        const labels = specLabels[targetLang];
        const specs: any[] = [];
        for (const s of Array.isArray(parsed?.specs) ? parsed.specs : []) {
          const k = String(s?.key || "").trim();
          const val = String(s?.value || "").trim();
          if (!allowedKeys.has(k) || !val || seenKeys.has(k)) continue;
          seenKeys.add(k);
          specs.push({
            key: k,
            label: labels[k],
            value: val,
            isLtr: k === "format" ? true : Boolean(s?.isLtr),
          });
        }

        const steps = Array.from(
          new Set(
            (Array.isArray(parsed?.steps) ? parsed.steps : [])
              .map((x: any) => String(x || "").trim())
              .filter((x: string) => x.length >= 2)
          )
        ).slice(0, 20);
        const warnings = Array.from(
          new Set(
            (Array.isArray(parsed?.warnings) ? parsed.warnings : [])
              .map((x: any) => String(x || "").trim())
              .filter((x: string) => x.length >= 2)
          )
        ).slice(0, 15);

        const guide = {
          cacheKey,
          targetLang,
          detectedSourceLang: String(parsed?.detectedSourceLang || "").trim() || undefined,
          title: String(parsed?.title || "").trim() || undefined,
          summary: String(parsed?.summary || "").trim() || undefined,
          specs,
          steps,
          warnings,
          updatedAt: Date.now(),
        };

        guidesStore[cacheKey] = guide;
        const allKeys = Object.keys(guidesStore);
        if (allKeys.length > 6000) {
          allKeys
            .sort((a, b) => Number(guidesStore[a]?.updatedAt || 0) - Number(guidesStore[b]?.updatedAt || 0))
            .slice(0, allKeys.length - 6000)
            .forEach((oldK) => delete guidesStore[oldK]);
        }
        await setKvValue(supabase, "digital_ai_guides", guidesStore);

        return jsonResponse({ ok: true, guide: { ...guide, cached: false } });
      } catch (err: any) {
        return jsonResponse(
          { ok: false, code: "AI_REWRITE_FAILED", error: err?.message || "Failed to rewrite digital guide." },
          502
        );
      }
    }

    if (method === "POST" && path === "/api/digital/ai-catalog/status") {
      try {
        const rawTarget = String(body?.targetLang || "").toLowerCase();
        const targetLang: "ar" | "en" | "tr" | null =
          rawTarget === "ar" || rawTarget === "en" || rawTarget === "tr" ? rawTarget : null;
        const items: any[] = Array.isArray(body?.items) ? body.items : [];
        if (!targetLang || !Array.isArray(body?.items)) {
          return jsonResponse({ ok: false, error: "Invalid status request." }, 400);
        }

        const normalizeSrc = (v: string) =>
          String(v || "")
            .replace(/\r\n/g, "\n")
            .replace(/[ \t]+/g, " ")
            .replace(/\n{3,}/g, "\n\n")
            .trim();
        const guidesStore = (await getKvValue<Record<string, any>>(supabase, "digital_ai_guides", {})) || {};
        const cachedMap: Record<string, any> = {};
        const missingIds: string[] = [];
        let count = 0;

        for (const raw of items.slice(0, 2000)) {
          const productId = String(raw?.productId || "").trim();
          if (!productId) continue;
          const title = normalizeSrc(String(raw?.title || "")).slice(0, 400);
          const text = normalizeSrc(String(raw?.text || "")).slice(0, 6000);
          const rawKeyBuf = new TextEncoder().encode(`${targetLang}::product::${title.toLowerCase()}::${text}`);
          const digestBuf = await crypto.subtle.digest("SHA-256", rawKeyBuf);
          const cacheKey = Array.from(new Uint8Array(digestBuf))
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("")
            .slice(0, 32);
          count += 1;

          const hit = guidesStore[cacheKey];
          if (hit && hit.title) {
            cachedMap[productId] = hit;
          } else {
            missingIds.push(productId);
          }
        }

        return jsonResponse({
          ok: true,
          targetLang,
          total: count,
          cachedCount: Object.keys(cachedMap).length,
          missingCount: missingIds.length,
          cachedMap,
          missingIds,
        });
      } catch (err: any) {
        return jsonResponse({ ok: false, error: err?.message || "Failed to check catalog status." }, 500);
      }
    }

    if (method === "POST" && path === "/api/digital/ai-catalog/prepare") {
      try {
        const rawTarget = String(body?.targetLang || "").toLowerCase();
        const targetLang: "ar" | "en" | "tr" | null =
          rawTarget === "ar" || rawTarget === "en" || rawTarget === "tr" ? rawTarget : null;
        const rawItems: any[] = Array.isArray(body?.items) ? body.items : [];
        const force = Boolean(body?.force);

        if (!targetLang || !Array.isArray(body?.items)) {
          return jsonResponse({ ok: false, error: "Invalid prepare request." }, 400);
        }

        const normalizeSrc = (v: string) =>
          String(v || "")
            .replace(/\r\n/g, "\n")
            .replace(/[ \t]+/g, " ")
            .replace(/\n{3,}/g, "\n\n")
            .trim();

        const hashKey = async (title: string, text: string) => {
          const buf = new TextEncoder().encode(`${targetLang}::product::${title.toLowerCase()}::${text}`);
          const d = await crypto.subtle.digest("SHA-256", buf);
          return Array.from(new Uint8Array(d))
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("")
            .slice(0, 32);
        };

        const guidesStore = (await getKvValue<Record<string, any>>(supabase, "digital_ai_guides", {})) || {};
        const results: Record<string, any> = {};
        const toProcess: Array<{ idx: number; productId: string; cacheKey: string; title: string; text: string }> = [];
        const seenKeys = new Set<string>();

        for (const raw of rawItems.slice(0, 24)) {
          const productId = String(raw?.productId || "").trim();
          if (!productId) continue;
          const title = normalizeSrc(String(raw?.title || "")).slice(0, 400);
          const text = normalizeSrc(String(raw?.text || "")).slice(0, 6000);
          if (!title && !text) continue;

          const cacheKey = await hashKey(title, text);
          if (!force && guidesStore[cacheKey]?.title) {
            results[productId] = guidesStore[cacheKey];
            continue;
          }
          if (seenKeys.has(cacheKey)) continue;
          seenKeys.add(cacheKey);
          toProcess.push({ idx: toProcess.length, productId, cacheKey, title, text });
        }

        if (toProcess.length > 0) {
          const geminiKey = (Deno.env.get("GEMINI_API_KEY") || "").trim();
          if (!geminiKey) {
            return jsonResponse(
              { ok: false, code: "AI_NOT_CONFIGURED", error: "AI service is not configured." },
              503
            );
          }

          const targetLangName =
            targetLang === "ar"
              ? "Arabic (Modern, crisp, natural customer-friendly Arabic)"
              : targetLang === "tr"
              ? "Turkish (Natural, crisp, customer-friendly Turkish)"
              : "English (Natural, crisp, customer-friendly English)";

          const systemInstruction = [
            "You are an expert e-commerce catalog editor for a digital products & subscriptions store.",
            "For EVERY item in the input array, read its ORIGINAL raw title and description (may contain English, Vietnamese, Arabic, Turkish, emojis, or supplier slang).",
            `Rewrite both its TITLE and DETAILS cleanly into ${targetLangName}.`,
            "Rules:",
            "1. Give every item a crystal-clear, attractive, self-explanatory title (no spam emojis, no [VIP]/[KING] tags, keep brand name + plan/duration/account type).",
            "2. Decode supplier jargon accurately (BH/Bảo hành=warranty, KBH=no warranty, BHF=full warranty, acc riêng=private account, dùng chung=shared account, slot=invited seat, fake IP/proxy=VPN/proxy required).",
            "3. Keep summary concise (1 sentence). NEVER alter URLs, emails, credential formats (like email|pass|2fa), codes, or numbers. Keep spec key 'format' verbatim with isLtr=true.",
            "4. Never invent promises or drop restrictions/warnings. Deduplicate lines.",
            "5. Return a JSON array with one entry per item, keeping exact integer 'idx'.",
          ].join("\n");

          const specLabels: Record<"ar" | "en" | "tr", Record<string, string>> = {
            ar: {
              format: "صيغة التسليم",
              duration: "مدة الاشتراك",
              warranty: "الضمان",
              devices: "الأجهزة المدعومة",
              type: "النوع / الفئة",
              region: "الدولة / النطاق",
            },
            tr: {
              format: "Teslimat Formatı",
              duration: "Paket Süresi",
              warranty: "Garanti",
              devices: "Cihaz Desteği",
              type: "Hesap Türü",
              region: "Bölge / IP",
            },
            en: {
              format: "Delivery Format",
              duration: "Package Duration",
              warranty: "Warranty",
              devices: "Devices",
              type: "Account Type",
              region: "Region / IP",
            },
          };

          const aiResp = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": geminiKey,
              "User-Agent": "aistudio-build",
            },
            body: JSON.stringify({
              model: "gemini-3.5-flash-lite",
              input: JSON.stringify(
                toProcess.map((it) => ({
                  idx: it.idx,
                  title: it.title.slice(0, 260),
                  desc: it.text.slice(0, 900),
                }))
              ),
              system_instruction: systemInstruction,
              generation_config: { thinking_level: "minimal" },
              store: false,
              response_format: {
                type: "text",
                mime_type: "application/json",
                schema: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      idx: { type: "integer" },
                      title: { type: "string" },
                      summary: { type: "string" },
                      specs: {
                        type: "array",
                        items: {
                          type: "object",
                          properties: {
                            key: {
                              type: "string",
                              enum: ["format", "duration", "warranty", "devices", "type", "region"],
                            },
                            value: { type: "string" },
                            isLtr: { type: "boolean" },
                          },
                          required: ["key", "value"],
                        },
                      },
                      steps: { type: "array", items: { type: "string" } },
                      warnings: { type: "array", items: { type: "string" } },
                    },
                    required: ["idx", "title", "summary", "specs", "steps", "warnings"],
                  },
                },
              },
            }),
            signal: AbortSignal.timeout(25000),
          });

          if (!aiResp.ok) {
            const errText = await aiResp.text().catch(() => "");
            return jsonResponse(
              { ok: false, code: "AI_BATCH_FAILED", error: errText.slice(0, 220) || "Unable to load products right now." },
              aiResp.status >= 400 && aiResp.status <= 599 ? aiResp.status : 502
            );
          }

          const aiData: any = await aiResp.json();
          let rawJson = String(aiData?.output_text || "").trim();
          if (!rawJson && Array.isArray(aiData?.steps)) {
            for (let i = aiData.steps.length - 1; i >= 0; i--) {
              const st = aiData.steps[i];
              if (st?.type === "model_output" && Array.isArray(st?.content)) {
                const joined = st.content
                  .filter((c: any) => c?.type === "text" && c?.text)
                  .map((c: any) => String(c.text))
                  .join("")
                  .trim();
                if (joined) {
                  rawJson = joined;
                  break;
                }
              }
            }
          }
          if (!rawJson) {
            return jsonResponse({ ok: false, code: "AI_EMPTY", error: "Empty batch AI response." }, 502);
          }

          let parsed: any;
          try {
            parsed = JSON.parse(rawJson);
          } catch {
            parsed = JSON.parse(rawJson.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim());
          }
          if (!Array.isArray(parsed)) {
            return jsonResponse({ ok: false, code: "AI_INVALID", error: "Invalid batch response." }, 502);
          }

          const byIdx = new Map(toProcess.map((it) => [it.idx, it]));
          const allowedKeys = new Set(["format", "duration", "warranty", "devices", "type", "region"]);
          const labels = specLabels[targetLang];
          const nowMs = Date.now();
          let savedAny = false;

          for (const row of parsed) {
            const orig = byIdx.get(Number(row?.idx));
            if (!orig) continue;
            const seenSpecKeys = new Set<string>();
            const specs: any[] = [];
            for (const s of Array.isArray(row?.specs) ? row.specs : []) {
              const k = String(s?.key || "").trim();
              const val = String(s?.value || "").trim();
              if (!allowedKeys.has(k) || !val || seenSpecKeys.has(k)) continue;
              seenSpecKeys.add(k);
              specs.push({
                key: k,
                label: labels[k],
                value: val,
                isLtr: k === "format" ? true : Boolean(s?.isLtr),
              });
            }
            const entry = {
              cacheKey: orig.cacheKey,
              targetLang,
              title: String(row?.title || "").trim() || orig.title,
              summary: String(row?.summary || "").trim() || "",
              specs,
              steps: Array.from(
                new Set(
                  (Array.isArray(row?.steps) ? row.steps : [])
                    .map((x: any) => String(x || "").trim())
                    .filter((x: string) => x.length >= 2)
                )
              ).slice(0, 12),
              warnings: Array.from(
                new Set(
                  (Array.isArray(row?.warnings) ? row.warnings : [])
                    .map((x: any) => String(x || "").trim())
                    .filter((x: string) => x.length >= 2)
                )
              ).slice(0, 10),
              updatedAt: nowMs,
            };
            guidesStore[orig.cacheKey] = entry;
            results[orig.productId] = entry;
            savedAny = true;
          }

          if (savedAny) {
            const latestStore =
              (await getKvValue<Record<string, any>>(supabase, "digital_ai_guides", {})) || {};
            const mergedStore: Record<string, any> = { ...latestStore };
            for (const orig of toProcess) {
              if (results[orig.productId]) {
                mergedStore[orig.cacheKey] = results[orig.productId];
              }
            }
            const allKeys = Object.keys(mergedStore);
            if (allKeys.length > 6000) {
              allKeys
                .sort((a, b) => Number(mergedStore[a]?.updatedAt || 0) - Number(mergedStore[b]?.updatedAt || 0))
                .slice(0, allKeys.length - 6000)
                .forEach((oldK) => delete mergedStore[oldK]);
            }
            await setKvValue(supabase, "digital_ai_guides", mergedStore);
            Object.assign(guidesStore, mergedStore);
          }
        }

        const missingIds: string[] = [];
        for (const raw of rawItems.slice(0, 24)) {
          const productId = String(raw?.productId || "").trim();
          if (!productId || results[productId]) continue;
          const title = normalizeSrc(String(raw?.title || "")).slice(0, 400);
          const text = normalizeSrc(String(raw?.text || "")).slice(0, 6000);
          const cacheKey = await hashKey(title, text);
          if (guidesStore[cacheKey]?.title) {
            results[productId] = guidesStore[cacheKey];
          } else {
            missingIds.push(productId);
          }
        }

        return jsonResponse({ ok: true, targetLang, results, missingIds });
      } catch (err: any) {
        return jsonResponse(
          { ok: false, code: "AI_BATCH_FAILED", error: err?.message || "Unable to load products right now." },
          502
        );
      }
    }

    // ------------------------------------------------------------------------
    // 9. DIGITAL ACCOUNTS & SUBSCRIPTIONS STORE (CANBOSO MULTI-BOT API + MANUAL)
    // ------------------------------------------------------------------------
    if (method === "POST" && path === "/api/internal/digital-watcher") {
      const providedToken = String(req.headers.get("x-internal-watcher") || "").trim();
      const expectedToken = await computeInternalWatcherToken(serviceRoleKey);
      if (!providedToken || !expectedToken || !timingSafeEqualString(providedToken, expectedToken)) {
        return jsonResponse({ error: "Unauthorized" }, 401);
      }
      runInEdgeBackground(runEdgeBackgroundDigitalWatchLoop(supabase, supabaseUrl, serviceRoleKey));
      return jsonResponse({ ok: true, started: true }, 202);
    }

    if (method === "GET" && path === "/api/digital/catalog") {
      const [cfg, authUser, providers, storeCfg, customSections, manualProducts] = await Promise.all([
        getAppSettings(supabase),
        getAuthUser(req, supabase),
        loadDigitalProviders(supabase),
        loadDigitalStoreConfig(supabase),
        loadDigitalCustomSections(supabase),
        loadDigitalManualProducts(supabase),
      ]);
      const isStaff = Boolean(authUser && (authUser.role === "ADMIN" || authUser.role === "MODERATOR"));
      if (!storeCfg.enabled && !isStaff) {
        return jsonResponse({ products: [], customSections: [], storeConfig: storeCfg, disabled: true });
      }
      const forceRefresh = url.searchParams.get("force") === "1";
      const includeOutOfStock = url.searchParams.get("includeOutOfStock") === "1";
      const providerIdFilter = isStaff ? String(url.searchParams.get("providerId") || "").trim() : "";
      const resellerPct =
        authUser && authUser.role === "RESELLER"
          ? Math.max(0, Math.min(40, Number(authUser.reseller_discount_percent || 10)))
          : 0;
      const [apiProducts] = await Promise.all([
        providerIdFilter === "manual_store"
          ? Promise.resolve([])
          : buildMergedDigitalCatalogEdge(providers, storeCfg, cfg.usdToSypRate, {
              isStaff,
              resellerDiscountPct: resellerPct,
              forceRefresh,
              providerIdFilter,
              includeOutOfStock,
            }),
      ]);
      const manualItems =
        !providerIdFilter || providerIdFilter === "all" || providerIdFilter === "manual_store"
          ? buildManualCatalogItemsEdge(customSections, manualProducts, resellerPct, cfg.usdToSypRate)
          : [];
      const visibleManual = includeOutOfStock || isStaff ? manualItems : manualItems.filter((m) => m.available > 0);
      const products = [...visibleManual, ...apiProducts].sort((a, b) => {
        if ((a.available > 0) !== (b.available > 0)) return a.available > 0 ? -1 : 1;
        const wa = typeof a.warrantyHours === "number" ? a.warrantyHours : -1;
        const wb = typeof b.warrantyHours === "number" ? b.warrantyHours : -1;
        if (wb !== wa) return wb - wa;
        if (b.sold !== a.sold) return b.sold - a.sold;
        return a.finalPriceUsd - b.finalPriceUsd;
      });
      const enabledSections = customSections.filter((s) => s.isEnabled !== false);
      return jsonResponse({
        products,
        customSections: isStaff ? customSections : enabledSections,
        storeConfig: storeCfg,
        total: products.length,
        ...(isStaff ? { providers: providers.map(toDigitalProviderView) } : {}),
      });
    }

    if (method === "POST" && path === "/api/digital/buy") {
      const buyer = await getAuthUser(req, supabase);
      if (!buyer) {
        return jsonResponse({ error: "يرجى تسجيل الدخول أولاً للشراء من متجر المنتجات الرقمية." }, 401);
      }
      if (buyer.is_suspended) {
        return jsonResponse({ error: "تم تقييد هذا الحساب. يرجى التواصل مع الدعم الفني.", code: "ACCOUNT_RESTRICTED" }, 403);
      }
      const productId = String(body?.productId || "").trim();
      const requestedProviderId = String(body?.providerId || "").trim();
      const rawQty = Math.floor(Number(body?.quantity ?? 1));
      const customerEmail = typeof body?.customerEmail === "string" ? body.customerEmail.trim() : "";
      const customerAccounts = Array.isArray(body?.customerAccounts)
        ? body.customerAccounts.map((x: any) => String(x || "").trim()).filter(Boolean)
        : [];
      const slotMonths = Number(body?.slotMonths || 0);

      if (!productId) {
        return jsonResponse({ error: "معرف المنتج مطلوب." }, 400);
      }
      if (!Number.isFinite(rawQty) || rawQty < 1 || rawQty > 20) {
        return jsonResponse({ error: "الكمية المطلوبة غير صالحة (1 - 20)." }, 400);
      }

      const [cfg, providers, storeCfg, customSections, manualProducts] = await Promise.all([
        getAppSettings(supabase),
        loadDigitalProviders(supabase),
        loadDigitalStoreConfig(supabase),
        loadDigitalCustomSections(supabase),
        loadDigitalManualProducts(supabase),
      ]);
      const isStaff = buyer.role === "ADMIN" || buyer.role === "MODERATOR";
      if (!storeCfg.enabled && !isStaff) {
        return jsonResponse({ error: "متجر المنتجات الرقمية متوقف مؤقتاً للصيانة." }, 503);
      }

      const resellerPct =
        buyer.role === "RESELLER"
          ? Math.max(0, Math.min(40, Number(buyer.reseller_discount_percent || 10)))
          : 0;

      // Manual-delivery custom section product branch
      const matchedManual = manualProducts.find((m) => m.id === productId);
      if (matchedManual || requestedProviderId === "manual_store") {
        if (!matchedManual || matchedManual.isEnabled === false) {
          return jsonResponse({ error: "المنتج اليدوي غير متاح حالياً." }, 404);
        }
        const sec = customSections.find((s) => s.id === matchedManual.sectionId);
        if (!sec || sec.isEnabled === false) {
          return jsonResponse({ error: "هذا القسم غير متاح حالياً." }, 404);
        }
        if (matchedManual.stockCount < rawQty) {
          return jsonResponse(
            { error: `الكمية المتاحة حالياً (${matchedManual.stockCount}) غير كافية للطلب (${rawQty}).` },
            409
          );
        }
        const manualInputVal = customerEmail || customerAccounts[0] || "";
        if (matchedManual.requireCustomerInput && !manualInputVal) {
          return jsonResponse(
            {
              error: `يرجى إدخال: ${matchedManual.customerInputLabelAr || "البريد أو معرف الحساب المطلوب للتنفيذ"}.`,
            },
            400
          );
        }

        const factor = resellerPct > 0 ? 1 - Math.min(40, resellerPct) / 100 : 1;
        const unitPriceUsd = Number(Math.max(0.01, matchedManual.priceUsd * factor).toFixed(2));
        const totalPriceUsd = Number((unitPriceUsd * rawQty).toFixed(2));
        const totalPriceSyp = Math.ceil((totalPriceUsd * cfg.usdToSypRate) / 500) * 500;

        const { data: walletRow } = await supabase
          .from("user_wallets")
          .select("balance_usd")
          .eq("user_id", buyer.id)
          .maybeSingle();
        const liveBalanceUsd = Number(walletRow?.balance_usd ?? buyer.balance_usd ?? 0);
        if (liveBalanceUsd < totalPriceUsd) {
          return jsonResponse(
            { error: `رصيد المحفظة غير كافٍ ($${liveBalanceUsd.toFixed(2)}). المطلوب: $${totalPriceUsd.toFixed(2)}.` },
            400
          );
        }

        const debitedBalanceUsd = Number((liveBalanceUsd - totalPriceUsd).toFixed(2));
        const nowMs = Date.now();
        const newOrder = {
          id: `MAN-${nowMs.toString(36).toUpperCase()}-${randomHex(2).toUpperCase()}`,
          userId: String(buyer.id),
          providerId: "manual_store",
          providerName: "تسليم يدوي (إدارة المتجر)",
          upstreamOrderCode: `MANUAL-${nowMs.toString(36).toUpperCase()}`,
          productId: matchedManual.id,
          productName: matchedManual.nameAr,
          productType: "manual" as const,
          deliveryMode: "manual" as const,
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
          status: "PENDING_DELIVERY" as const,
          upstreamStatus: "manual_pending",
          fulfillmentStatus: "waiting_admin",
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
        const existingOrders = await loadDigitalOrders(supabase);
        existingOrders.unshift(newOrder);

        await Promise.all([
          supabase.from("user_wallets").upsert(
            {
              user_id: buyer.id,
              user_name_ar: buyer.name_ar || "عميل المنصة",
              email_or_phone: buyer.email || buyer.id,
              balance_usd: debitedBalanceUsd,
              role: buyer.role || "USER",
              updated_at: new Date().toISOString(),
            },
            { onConflict: "user_id" }
          ),
          supabase.from("auth_users").update({ balance_usd: debitedBalanceUsd }).eq("id", buyer.id),
          saveDigitalManualProducts(supabase, updatedManualProducts),
          saveDigitalOrders(supabase, existingOrders),
          supabase.from("activity_logs").insert({
            id: `log-man-buy-${nowMs}-${randomHex(2)}`,
            event_type: "DIGITAL_BUY",
            title_ar: `طلب منتج رقمي يدوي (${matchedManual.nameAr})`,
            details_ar: `القسم: ${sec.nameAr} · الكمية: ${rawQty}${manualInputVal ? ` · بيانات العميل: ${manualInputVal}` : ""}`,
            amount_usd: totalPriceUsd,
            net_profit_usd: totalPriceUsd,
          }),
          pushAccountNotificationToDb(
            supabase,
            String(buyer.id),
            "order",
            `تم استلام طلبك (${matchedManual.nameAr}) بنجاح`,
            `طلبك قيد التنفيذ والتسليم اليدوي من الإدارة (${matchedManual.deliveryEtaAr || "خلال دقائق"})، وسيصلك إشعار فور اكتماله.`,
            { tag: `manual-buy-${newOrder.id}` }
          ),
        ]);

        const clientOrder = isStaff
          ? newOrder
          : (() => {
              const { providerName: _omit, ...rest } = newOrder;
              return rest;
            })();

        return jsonResponse({
          order: clientOrder,
          isDeliveredNow: false,
          walletUsd: debitedBalanceUsd,
          walletSyp: Math.round(debitedBalanceUsd * cfg.usdToSypRate),
        });
      }

      // Resolve live product server-side (never trust client price)
      const allLiveOffers: ReturnType<typeof normalizeDigitalProductOffer>[] = [];
      const enabledProviders = providers.filter((p) => p.isEnabled !== false && p.apiKey);
      const prodResults = await Promise.all(
        enabledProviders.map(async (p) => ({ provider: p, res: await fetchCanbosoProductsEdge(p, false) }))
      );
      for (const { provider, res } of prodResults) {
        if (!res.ok) continue;
        for (const item of res.products) {
          const offer = normalizeDigitalProductOffer(provider, item, storeCfg, resellerPct, cfg.usdToSypRate);
          if (offer.productId === productId) {
            allLiveOffers.push(offer);
          }
        }
      }

      let chosenOffer = requestedProviderId
        ? allLiveOffers.find((o) => o.providerId === requestedProviderId) || null
        : null;
      if (!chosenOffer || (chosenOffer.available <= 0 && storeCfg.smartCheapestRouting)) {
        const sortedCandidates = [...allLiveOffers].sort((a, b) => {
          const aAvail = a.available > 0 ? 1 : 0;
          const bAvail = b.available > 0 ? 1 : 0;
          if (aAvail !== bAvail) return bAvail - aAvail;
          if (a.baseCostUsd !== b.baseCostUsd) return a.baseCostUsd - b.baseCostUsd;
          return a.providerPriority - b.providerPriority;
        });
        chosenOffer = sortedCandidates[0] || null;
      }

      if (!chosenOffer) {
        return jsonResponse({ error: "هذا المنتج غير متوفر حالياً. يرجى تحديث القائمة والمحاولة مجدداً." }, 404);
      }

      const effectiveQty =
        chosenOffer.productType === "slot" || chosenOffer.purchaseRequirements?.quantityFixed === 1
          ? 1
          : rawQty;

      if (chosenOffer.available < effectiveQty) {
        return jsonResponse(
          { error: `الكمية المتاحة حالياً (${chosenOffer.available}) غير كافية للطلب (${effectiveQty}).` },
          409
        );
      }

      // Validate product-specific purchaseRequirements
      const reqs = chosenOffer.purchaseRequirements;
      if (reqs?.slotMonths || chosenOffer.productId === "slot_chatgpt_business") {
        const allowed = reqs?.allowedMonths && reqs.allowedMonths.length > 0 ? reqs.allowedMonths : [1, 2, 3, 6, 12];
        if (!slotMonths || !allowed.includes(slotMonths)) {
          return jsonResponse(
            { error: `يرجى تحديد مدة الاشتراك بالأشهر (${allowed.join(" / ")}).` },
            400
          );
        }
      }
      if (reqs?.customerAccounts || chosenOffer.productType === "upgrade_account") {
        if (effectiveQty > 1) {
          if (customerAccounts.length !== effectiveQty) {
            return jsonResponse(
              { error: `يرجى إدخال ${effectiveQty} بريد/حساب ليتم ترقيتها (بريد لكل كمية).` },
              400
            );
          }
        } else if (!customerEmail && customerAccounts.length === 0) {
          return jsonResponse({ error: "يرجى إدخال البريد الإلكتروني أو الحساب المراد ترقيته." }, 400);
        }
      } else if (reqs?.customerEmail && !customerEmail) {
        return jsonResponse({ error: "يرجى إدخال البريد الإلكتروني للعميل لإتمام التسليم." }, 400);
      }

      const totalPriceUsd = Number((chosenOffer.finalPriceUsd * effectiveQty).toFixed(2));
      const totalPriceSyp = Math.ceil((totalPriceUsd * cfg.usdToSypRate) / 500) * 500;
      const totalBaseCostUsd = Number((chosenOffer.baseCostUsd * effectiveQty).toFixed(2));

      const { data: walletRow } = await supabase
        .from("user_wallets")
        .select("balance_usd")
        .eq("user_id", buyer.id)
        .maybeSingle();
      const liveBalanceUsd = Number(walletRow?.balance_usd ?? buyer.balance_usd ?? 0);
      if (liveBalanceUsd < totalPriceUsd) {
        return jsonResponse(
          { error: `رصيد المحفظة غير كافٍ ($${liveBalanceUsd.toFixed(2)}). المطلوب: $${totalPriceUsd.toFixed(2)}.` },
          400
        );
      }

      const chosenProvider = providers.find((p) => p.id === chosenOffer!.providerId);
      if (!chosenProvider || !chosenProvider.apiKey) {
        return jsonResponse({ error: "هذه الخدمة غير متاحة مؤقتاً، يرجى المحاولة بعد لحظات." }, 503);
      }

      // Atomic optimistic debit BEFORE upstream purchase to prevent concurrent double-spend
      const debitedBalanceUsd = Number((liveBalanceUsd - totalPriceUsd).toFixed(2));
      await Promise.all([
        supabase.from("user_wallets").upsert(
          {
            user_id: buyer.id,
            user_name_ar: buyer.name_ar || "عميل المنصة",
            email_or_phone: buyer.email || buyer.id,
            balance_usd: debitedBalanceUsd,
            role: buyer.role || "USER",
            updated_at: new Date().toISOString(),
          },
          { onConflict: "user_id" }
        ),
        supabase.from("auth_users").update({ balance_usd: debitedBalanceUsd }).eq("id", buyer.id),
      ]);

      const purchasePayload: Record<string, unknown> = {
        key: chosenProvider.apiKey,
        product_id: chosenOffer.productId,
      };
      if (chosenOffer.productType !== "slot" && chosenOffer.productId !== "slot_chatgpt_business") {
        purchasePayload.quantity = effectiveQty;
      }
      if (customerEmail) purchasePayload.customer_email = customerEmail;
      if (customerAccounts.length > 0) {
        purchasePayload.customer_accounts = customerAccounts;
        if (!customerEmail) purchasePayload.customer_email = customerAccounts[0];
      }
      if (slotMonths > 0 && (reqs?.slotMonths || chosenOffer.productId === "slot_chatgpt_business")) {
        purchasePayload.slot_months = slotMonths;
      }

      const idempotencyKey = `dig_${Date.now()}_${randomHex(10)}`;
      const upResp = await canbosoRequest(chosenProvider, "/api/v2/telegram-buyer/purchase", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
        body: JSON.stringify(purchasePayload),
        timeoutMs: 14000,
      });

      if (!upResp.ok || !upResp.data?.order) {
        // Immediate full refund since upstream order failed
        await Promise.all([
          supabase.from("user_wallets").upsert(
            {
              user_id: buyer.id,
              user_name_ar: buyer.name_ar || "عميل المنصة",
              email_or_phone: buyer.email || buyer.id,
              balance_usd: liveBalanceUsd,
              role: buyer.role || "USER",
              updated_at: new Date().toISOString(),
            },
            { onConflict: "user_id" }
          ),
          supabase.from("auth_users").update({ balance_usd: liveBalanceUsd }).eq("id", buyer.id),
        ]);
        const upErrMsg = String(upResp.data?.message || upResp.data?.error || upResp.error || "");
        const lowerErr = upErrMsg.toLowerCase();
        if (lowerErr.includes("balance") || lowerErr.includes("wallet") || upResp.status === 402) {
          return jsonResponse(
            { error: "هذه الخدمة غير متاحة مؤقتاً، يرجى المحاولة بعد قليل أو اختيار منتج آخر. لم يتم خصم أي مبلغ من محفظتك.", code: "UPSTREAM_LOW_BALANCE" },
            503
          );
        }
        return jsonResponse(
          { error: "تعذر إتمام الطلب حالياً، يرجى المحاولة بعد لحظات أو التواصل مع الدعم. لم يتم خصم أي مبلغ من محفظتك." },
          502
        );
      }

      const upOrd = upResp.data.order;
      const deliveredAccounts = normalizeDeliveredAccounts(upResp.data?.delivery?.accounts);
      const upStatus = String(upOrd.status || "").toLowerCase();
      const upFulfill = String(upOrd.fulfillmentStatus || "").toLowerCase();
      const isDeliveredNow =
        deliveredAccounts.length > 0 ||
        upOrd.autoCompleted === true ||
        upStatus === "completed" ||
        upStatus === "delivered" ||
        upFulfill === "completed" ||
        upFulfill === "delivered";

      const upUsageText = String(
        upResp.data?.delivery?.instructions ||
          upResp.data?.delivery?.guide ||
          upResp.data?.delivery?.note ||
          upResp.data?.delivery?.message ||
          upResp.data?.instructions ||
          upOrd.instructions ||
          upOrd.note ||
          ""
      ).trim();
      const combinedUsage =
        upUsageText && chosenOffer.description && !chosenOffer.description.includes(upUsageText)
          ? `${upUsageText}\n${chosenOffer.description}`
          : upUsageText || chosenOffer.description || "";

      const nowMs = Date.now();
      const newOrder = {
        id: `DIG-${nowMs.toString(36).toUpperCase()}-${randomHex(2).toUpperCase()}`,
        userId: String(buyer.id),
        providerId: chosenProvider.id,
        providerName: chosenProvider.name,
        upstreamOrderCode: String(upOrd.orderCode || ""),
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
        status: isDeliveredNow ? "DELIVERED" : "PENDING_DELIVERY",
        upstreamStatus: upStatus || (isDeliveredNow ? "completed" : "pending"),
        fulfillmentStatus: upFulfill || (isDeliveredNow ? "completed" : "waiting_seller"),
        accounts: deliveredAccounts,
        createdAt: nowMs,
        updatedAt: nowMs,
        ...(isDeliveredNow ? { deliveredAt: nowMs } : {}),
      };

      const existingOrders = await loadDigitalOrders(supabase);
      existingOrders.unshift(newOrder);

      // Update cached provider balance if returned by Canboso
      const nextProvBal = Number(upResp.data?.payment?.balance ?? NaN);
      const updatedProviders = Number.isFinite(nextProvBal)
        ? providers.map((p) =>
            p.id === chosenProvider.id
              ? { ...p, cachedBalance: Number(nextProvBal.toFixed(2)), lastSyncAt: nowMs, updatedAt: nowMs }
              : p
          )
        : providers;

      await Promise.all([
        saveDigitalOrders(supabase, existingOrders),
        Number.isFinite(nextProvBal) ? saveDigitalProviders(supabase, updatedProviders) : Promise.resolve(),
        supabase.from("activity_logs").insert({
          id: `log-dig-buy-${nowMs}-${randomHex(2)}`,
          event_type: "DIGITAL_BUY",
          title_ar: isDeliveredNow
            ? `شراء وتسليم فوري (${newOrder.productName})`
            : `طلب حساب/ترقية قيد التسليم الآلي (${newOrder.productName})`,
          details_ar: `الكمية: ${newOrder.finalQuantity} · كود المصدر: ${newOrder.upstreamOrderCode} · المزود: ${chosenProvider.name}`,
          amount_usd: totalPriceUsd,
          net_profit_usd: Math.max(0, Number((totalPriceUsd - totalBaseCostUsd).toFixed(2))),
        }),
        pushAccountNotificationToDb(
          supabase,
          String(buyer.id),
          "order",
          isDeliveredNow
            ? `تم تسليم طلبك (${newOrder.productName}) فوراً!`
            : `تم إرسال طلبك (${newOrder.productName}) للتجهيز الآلي`,
          isDeliveredNow
            ? `بيانات الحساب جاهزة الآن للنسخ الفوري داخل سجل الطلبات.`
            : `الطلب قيد التجهيز الآن، وسيتم إشعارك تلقائياً فور تسليمه.`,
          { tag: `digital-buy-${newOrder.id}` }
        ),
      ]);

      // Invalidate provider's product cache so available count refreshes cleanly
      cachedCanbosoProductsByProvider.delete(chosenProvider.id);

      if (!isDeliveredNow) {
        runInEdgeBackground(runEdgeBackgroundDigitalWatchLoop(supabase, supabaseUrl, serviceRoleKey));
      }

      const clientOrder = isStaff
        ? newOrder
        : (() => {
            const { providerName: _omit, ...rest } = newOrder;
            return rest;
          })();

      return jsonResponse({
        order: clientOrder,
        isDeliveredNow,
        walletUsd: debitedBalanceUsd,
        walletSyp: Math.round(debitedBalanceUsd * cfg.usdToSypRate),
      });
    }

    if (method === "GET" && path === "/api/digital/poll") {
      const authUser = await getAuthUser(req, supabase);
      if (!authUser) {
        return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      }
      const isStaff = authUser.role === "ADMIN" || authUser.role === "MODERATOR";
      const syncSummary = await syncPendingDigitalOrdersEdge(supabase, {
        targetUserId: isStaff ? undefined : String(authUser.id),
        awaitNotificationDispatch: false,
      });

      const [cfg, allOrders, { data: walletRow }] = await Promise.all([
        getAppSettings(supabase),
        loadDigitalOrders(supabase),
        supabase.from("user_wallets").select("balance_usd").eq("user_id", authUser.id).maybeSingle(),
      ]);
      const liveWalletUsd = Number(Number(walletRow?.balance_usd ?? authUser.balance_usd ?? 0).toFixed(2));
      const scopedOrders = allOrders
        .filter((o: any) => isStaff || String(o?.userId || "") === String(authUser.id))
        .map((o: any) => {
          if (isStaff) return o;
          const { providerName: _omit, ...safeOrder } = o;
          return safeOrder;
        });
      return jsonResponse({
        activeDigitalOrders: scopedOrders,
        walletUsd: liveWalletUsd,
        walletSyp: Math.round(liveWalletUsd * cfg.usdToSypRate),
        syncSummary,
      });
    }

    if (method === "GET" && path === "/api/admin/digital/overview") {
      const staff = await getAuthUser(req, supabase);
      if (!staff || (staff.role !== "ADMIN" && staff.role !== "MODERATOR")) {
        return jsonResponse({ error: "صلاحيات الإدارة أو الإشراف مطلوبة." }, 403);
      }
      const [cfg, providers, storeCfg, orders, customSections, manualProducts] = await Promise.all([
        getAppSettings(supabase),
        loadDigitalProviders(supabase),
        loadDigitalStoreConfig(supabase),
        loadDigitalOrders(supabase),
        loadDigitalCustomSections(supabase),
        loadDigitalManualProducts(supabase),
      ]);
      const filterPid = String(url.searchParams.get("providerId") || "").trim();
      const forceRefresh = url.searchParams.get("force") === "1";
      const catalog = await buildMergedDigitalCatalogEdge(providers, storeCfg, cfg.usdToSypRate, {
        isStaff: true,
        resellerDiscountPct: 0,
        forceRefresh,
        providerIdFilter: filterPid,
      });
      return jsonResponse({
        providers: providers.map(toDigitalProviderView),
        storeConfig: storeCfg,
        orders: orders.slice(0, 150),
        catalog,
        customSections,
        manualProducts,
      });
    }

    if (method === "POST" && path === "/api/admin/digital/providers") {
      const admin = await getAuthUser(req, supabase);
      if (!admin || admin.role !== "ADMIN") {
        return jsonResponse({ error: "صلاحيات المدير العام مطلوبة." }, 403);
      }
      const editId = String(body?.id || "").trim();
      const name = String(body?.name || "").trim().slice(0, 80);
      const baseUrl = normalizeDigitalBaseUrl(body?.baseUrl);
      const rawKey = String(body?.apiKey || "").trim();
      const isEnabled = body?.isEnabled !== false;
      const priority = Number.isFinite(Number(body?.priority)) ? Math.max(1, Math.floor(Number(body.priority))) : 1;
      const markupPercent =
        body?.markupPercent !== undefined && body?.markupPercent !== null && body?.markupPercent !== ""
          ? Math.max(0, Math.min(200, Number(body.markupPercent)))
          : undefined;

      if (!name) {
        return jsonResponse({ error: "اسم البوت / المصدر مطلوب." }, 400);
      }
      const providers = await loadDigitalProviders(supabase);
      const existing = editId ? providers.find((p) => p.id === editId) : null;
      const effectiveKey = rawKey || existing?.apiKey || "";
      if (!effectiveKey || effectiveKey.length < 8) {
        return jsonResponse({ error: "مفتاح API صالح (tgb_...) مطلوب." }, 400);
      }

      const now = Date.now();
      let candidate: StoredDigitalBotProvider = {
        id: existing ? existing.id : `bot-${now.toString(36)}-${randomHex(2)}`,
        name,
        baseUrl,
        apiKey: effectiveKey,
        isEnabled,
        priority,
        markupPercent,
        cachedBalance: existing?.cachedBalance ?? null,
        cachedCurrency: existing?.cachedCurrency || "USD",
        productsCount: existing?.productsCount || 0,
        lastSyncAt: existing?.lastSyncAt ?? null,
        lastError: null,
        createdAt: existing?.createdAt || now,
        updatedAt: now,
      };

      // Immediately sync balance + catalog if new key or requested
      if (!existing || rawKey || body?.testNow !== false) {
        cachedCanbosoProductsByProvider.delete(candidate.id);
        candidate = await syncSingleDigitalProviderEdge(candidate, true);
      }

      const nextList = existing
        ? providers.map((p) => (p.id === existing.id ? candidate : p))
        : [...providers, candidate];
      await saveDigitalProviders(supabase, nextList);

      return jsonResponse({
        ok: true,
        provider: toDigitalProviderView(candidate),
        providers: nextList.map(toDigitalProviderView),
      });
    }

    const deleteBotMatch = method === "DELETE" ? /^\/api\/admin\/digital\/providers\/([^/]+)$/.exec(path) : null;
    if (deleteBotMatch) {
      const admin = await getAuthUser(req, supabase);
      if (!admin || admin.role !== "ADMIN") {
        return jsonResponse({ error: "صلاحيات المدير العام مطلوبة." }, 403);
      }
      const targetId = decodeURIComponent(deleteBotMatch[1]);
      const providers = await loadDigitalProviders(supabase);
      const nextList = providers.filter((p) => p.id !== targetId);
      cachedCanbosoProductsByProvider.delete(targetId);
      await saveDigitalProviders(supabase, nextList);
      return jsonResponse({ ok: true, providers: nextList.map(toDigitalProviderView) });
    }

    const syncBotMatch = method === "POST" ? /^\/api\/admin\/digital\/providers\/([^/]+)\/sync$/.exec(path) : null;
    if (syncBotMatch) {
      const staff = await getAuthUser(req, supabase);
      if (!staff || (staff.role !== "ADMIN" && staff.role !== "MODERATOR")) {
        return jsonResponse({ error: "صلاحيات الإدارة أو الإشراف مطلوبة." }, 403);
      }
      const targetId = decodeURIComponent(syncBotMatch[1]);
      const providers = await loadDigitalProviders(supabase);
      const nextList = await Promise.all(
        providers.map(async (p) => {
          if (targetId !== "all" && p.id !== targetId) return p;
          cachedCanbosoProductsByProvider.delete(p.id);
          return await syncSingleDigitalProviderEdge(p, true);
        })
      );
      await saveDigitalProviders(supabase, nextList);
      return jsonResponse({ ok: true, providers: nextList.map(toDigitalProviderView) });
    }

    if (method === "POST" && path === "/api/admin/digital/config") {
      const admin = await getAuthUser(req, supabase);
      if (!admin || admin.role !== "ADMIN") {
        return jsonResponse({ error: "صلاحيات المدير العام مطلوبة." }, 403);
      }
      const current = await loadDigitalStoreConfig(supabase);
      const nextCfg: StoredDigitalStoreConfig = {
        enabled: typeof body?.enabled === "boolean" ? body.enabled : current.enabled,
        smartCheapestRouting:
          typeof body?.smartCheapestRouting === "boolean" ? body.smartCheapestRouting : current.smartCheapestRouting,
        defaultMarkupPercent:
          typeof body?.defaultMarkupPercent === "number" && Number.isFinite(body.defaultMarkupPercent)
            ? Math.max(0, Math.min(200, body.defaultMarkupPercent))
            : current.defaultMarkupPercent,
        vndToUsdRate:
          typeof body?.vndToUsdRate === "number" && body.vndToUsdRate >= 1000
            ? Math.round(body.vndToUsdRate)
            : current.vndToUsdRate,
      };
      await setKvValue(supabase, "digital_store_config", nextCfg);
      return jsonResponse({ ok: true, storeConfig: nextCfg });
    }

    if (method === "POST" && path === "/api/admin/digital/sync-orders") {
      const staff = await getAuthUser(req, supabase);
      if (!staff || (staff.role !== "ADMIN" && staff.role !== "MODERATOR")) {
        return jsonResponse({ error: "صلاحيات الإدارة أو الإشراف مطلوبة." }, 403);
      }
      const syncSummary = await syncPendingDigitalOrdersEdge(supabase, {
        awaitNotificationDispatch: true,
      });
      const orders = await loadDigitalOrders(supabase);
      return jsonResponse({ ok: true, syncSummary, orders: orders.slice(0, 150) });
    }

    // Admin Custom Manual Sections & Manual Digital Products CRUD + Manual Order Fulfillment
    if (method === "POST" && path === "/api/admin/digital/sections") {
      const admin = await getAuthUser(req, supabase);
      if (!admin || admin.role !== "ADMIN") {
        return jsonResponse({ error: "صلاحيات المدير العام مطلوبة." }, 403);
      }
      const editId = String(body?.id || "").trim();
      const nameAr = String(body?.nameAr || "").trim().slice(0, 80);
      if (!nameAr) {
        return jsonResponse({ error: "اسم القسم مطلوب." }, 400);
      }
      const sections = await loadDigitalCustomSections(supabase);
      const existing = editId ? sections.find((s) => s.id === editId) : null;
      const now = Date.now();
      const nextItem: StoredDigitalCustomSection = {
        id: existing ? existing.id : `sec-${now.toString(36)}-${randomHex(2)}`,
        nameAr,
        nameEn: body?.nameEn ? String(body.nameEn).trim().slice(0, 80) : existing?.nameEn,
        nameTr: body?.nameTr ? String(body.nameTr).trim().slice(0, 80) : existing?.nameTr,
        descriptionAr: body?.descriptionAr ? String(body.descriptionAr).trim().slice(0, 240) : existing?.descriptionAr,
        iconUrl:
          typeof body?.iconUrl === "string"
            ? body.iconUrl.trim().slice(0, 600_000) || undefined
            : existing?.iconUrl,
        sortOrder: Number.isFinite(Number(body?.sortOrder))
          ? Math.max(1, Math.floor(Number(body.sortOrder)))
          : existing?.sortOrder || sections.length + 1,
        isEnabled: typeof body?.isEnabled === "boolean" ? body.isEnabled : existing?.isEnabled !== false,
        createdAt: existing?.createdAt || now,
        updatedAt: now,
      };
      const nextList = existing
        ? sections.map((s) => (s.id === existing.id ? nextItem : s))
        : [...sections, nextItem];
      await saveDigitalCustomSections(supabase, nextList);
      return jsonResponse({ ok: true, section: nextItem, customSections: nextList.sort((a, b) => a.sortOrder - b.sortOrder) });
    }

    const deleteSecMatch = method === "DELETE" ? /^\/api\/admin\/digital\/sections\/([^/]+)$/.exec(path) : null;
    if (deleteSecMatch) {
      const admin = await getAuthUser(req, supabase);
      if (!admin || admin.role !== "ADMIN") {
        return jsonResponse({ error: "صلاحيات المدير العام مطلوبة." }, 403);
      }
      const targetId = decodeURIComponent(deleteSecMatch[1]);
      const [sections, manualProducts] = await Promise.all([
        loadDigitalCustomSections(supabase),
        loadDigitalManualProducts(supabase),
      ]);
      const nextSections = sections.filter((s) => s.id !== targetId);
      const nextProducts = manualProducts.filter((p) => p.sectionId !== targetId);
      await Promise.all([
        saveDigitalCustomSections(supabase, nextSections),
        saveDigitalManualProducts(supabase, nextProducts),
      ]);
      return jsonResponse({ ok: true, customSections: nextSections, manualProducts: nextProducts });
    }

    if (method === "POST" && path === "/api/admin/digital/manual-products") {
      const admin = await getAuthUser(req, supabase);
      if (!admin || admin.role !== "ADMIN") {
        return jsonResponse({ error: "صلاحيات المدير العام مطلوبة." }, 403);
      }
      const editId = String(body?.id || "").trim();
      const sectionId = String(body?.sectionId || "").trim();
      const nameAr = String(body?.nameAr || "").trim().slice(0, 120);
      const priceUsd = Number(body?.priceUsd ?? 0);
      if (!sectionId || !nameAr || !Number.isFinite(priceUsd) || priceUsd <= 0) {
        return jsonResponse({ error: "القسم واسم المنتج والسعر بالدولار حقول مطلوبة." }, 400);
      }
      const [sections, manualProducts] = await Promise.all([
        loadDigitalCustomSections(supabase),
        loadDigitalManualProducts(supabase),
      ]);
      if (!sections.some((s) => s.id === sectionId)) {
        return jsonResponse({ error: "القسم المحدد غير موجود." }, 404);
      }
      const existing = editId ? manualProducts.find((p) => p.id === editId) : null;
      const now = Date.now();
      const nextProd: StoredDigitalManualProduct = {
        id: existing ? existing.id : `man-${now.toString(36)}-${randomHex(2)}`,
        sectionId,
        nameAr,
        nameEn: body?.nameEn ? String(body.nameEn).trim().slice(0, 120) : existing?.nameEn,
        nameTr: body?.nameTr ? String(body.nameTr).trim().slice(0, 120) : existing?.nameTr,
        descriptionAr: String(body?.descriptionAr || "").trim().slice(0, 2000),
        descriptionEn: body?.descriptionEn ? String(body.descriptionEn).trim().slice(0, 2000) : existing?.descriptionEn,
        descriptionTr: body?.descriptionTr ? String(body.descriptionTr).trim().slice(0, 2000) : existing?.descriptionTr,
        iconUrl:
          typeof body?.iconUrl === "string"
            ? body.iconUrl.trim().slice(0, 600_000) || undefined
            : existing?.iconUrl,
        priceUsd: Number(Math.max(0.01, priceUsd).toFixed(2)),
        stockCount: Number.isFinite(Number(body?.stockCount))
          ? Math.max(0, Math.floor(Number(body.stockCount)))
          : existing?.stockCount ?? 100,
        soldCount: existing?.soldCount || 0,
        requireCustomerInput:
          typeof body?.requireCustomerInput === "boolean"
            ? body.requireCustomerInput
            : existing?.requireCustomerInput || false,
        customerInputLabelAr:
          typeof body?.customerInputLabelAr === "string"
            ? body.customerInputLabelAr.trim().slice(0, 160) || undefined
            : existing?.customerInputLabelAr,
        deliveryEtaAr:
          typeof body?.deliveryEtaAr === "string"
            ? body.deliveryEtaAr.trim().slice(0, 120) || undefined
            : existing?.deliveryEtaAr,
        isEnabled: typeof body?.isEnabled === "boolean" ? body.isEnabled : existing?.isEnabled !== false,
        createdAt: existing?.createdAt || now,
        updatedAt: now,
      };
      const nextList = existing
        ? manualProducts.map((p) => (p.id === existing.id ? nextProd : p))
        : [nextProd, ...manualProducts];
      await saveDigitalManualProducts(supabase, nextList);
      return jsonResponse({ ok: true, product: nextProd, manualProducts: nextList });
    }

    const deleteManualProdMatch = method === "DELETE" ? /^\/api\/admin\/digital\/manual-products\/([^/]+)$/.exec(path) : null;
    if (deleteManualProdMatch) {
      const admin = await getAuthUser(req, supabase);
      if (!admin || admin.role !== "ADMIN") {
        return jsonResponse({ error: "صلاحيات المدير العام مطلوبة." }, 403);
      }
      const targetId = decodeURIComponent(deleteManualProdMatch[1]);
      const manualProducts = await loadDigitalManualProducts(supabase);
      const nextList = manualProducts.filter((p) => p.id !== targetId);
      await saveDigitalManualProducts(supabase, nextList);
      return jsonResponse({ ok: true, manualProducts: nextList });
    }

    const fulfillOrderMatch = method === "POST" ? /^\/api\/admin\/digital\/orders\/([^/]+)\/fulfill$/.exec(path) : null;
    if (fulfillOrderMatch) {
      const staff = await getAuthUser(req, supabase);
      if (!staff || (staff.role !== "ADMIN" && staff.role !== "MODERATOR")) {
        return jsonResponse({ error: "صلاحيات الإدارة أو الإشراف مطلوبة." }, 403);
      }
      const orderId = decodeURIComponent(fulfillOrderMatch[1]);
      const action = body?.action === "refund" ? "refund" : "deliver";
      const orders = await loadDigitalOrders(supabase);
      const idx = orders.findIndex((o: any) => String(o?.id) === orderId);
      if (idx === -1) {
        return jsonResponse({ error: "الطلب غير موجود." }, 404);
      }
      const targetOrder = orders[idx];
      if (targetOrder.status !== "PENDING_DELIVERY") {
        return jsonResponse({ error: "تمت معالجة هذا الطلب مسبقاً." }, 400);
      }

      const now = Date.now();
      if (action === "deliver") {
        const accountUser = String(body?.accountUser || "").trim();
        const accountPassword = String(body?.accountPassword || "").trim();
        const deliveryNote = String(body?.deliveryNote || "").trim();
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
          status: "DELIVERED",
          upstreamStatus: "completed",
          fulfillmentStatus: "completed",
          manualDeliveryNote: deliveryNote || undefined,
          accounts,
          deliveredAt: now,
          updatedAt: now,
        };
        await Promise.all([
          saveDigitalOrders(supabase, orders),
          targetOrder.userId
            ? pushAccountNotificationToDb(
                supabase,
                String(targetOrder.userId),
                "order",
                `تم تسليم طلبك (${targetOrder.productName}) ✓`,
                deliveryNote || "تم تنفيذ طلبك اليدوي بنجاح ويمكنك مراجعة التفاصيل من سجل الطلبات.",
                { tag: `manual-del-${targetOrder.id}` }
              )
            : Promise.resolve(),
        ]);
        return jsonResponse({ ok: true, order: orders[idx], orders: orders.slice(0, 150) });
      } else {
        const refundReason = String(body?.refundReason || "تم إلغاء الطلب من الإدارة واسترداد المبلغ.").trim();
        const refundUsd = Number(targetOrder.priceUsd || 0);
        orders[idx] = {
          ...targetOrder,
          status: "CANCELLED",
          upstreamStatus: "cancelled",
          fulfillmentStatus: "cancelled",
          manualDeliveryNote: refundReason,
          refundedAt: now,
          updatedAt: now,
        };
        const sideTasks: Promise<unknown>[] = [saveDigitalOrders(supabase, orders)];
        if (targetOrder.userId && refundUsd > 0) {
          const [{ data: walletRow }, { data: ownerRow }] = await Promise.all([
            supabase.from("user_wallets").select("*").eq("user_id", targetOrder.userId).maybeSingle(),
            supabase.from("auth_users").select("id,name_ar,email,role,balance_usd").eq("id", targetOrder.userId).maybeSingle(),
          ]);
          const curBal = Number(walletRow?.balance_usd ?? ownerRow?.balance_usd ?? 0);
          const nextBal = Number((curBal + refundUsd).toFixed(2));
          sideTasks.push(
            supabase.from("user_wallets").upsert(
              {
                user_id: targetOrder.userId,
                user_name_ar: ownerRow?.name_ar || walletRow?.user_name_ar || "عميل المنصة",
                email_or_phone: ownerRow?.email || walletRow?.email_or_phone || targetOrder.userId,
                balance_usd: nextBal,
                role: ownerRow?.role || walletRow?.role || "USER",
                updated_at: new Date().toISOString(),
              },
              { onConflict: "user_id" }
            ),
            supabase.from("auth_users").update({ balance_usd: nextBal }).eq("id", targetOrder.userId),
            pushAccountNotificationToDb(
              supabase,
              String(targetOrder.userId),
              "wallet",
              `تم إلغاء الطلب (${targetOrder.productName}) واسترداد الرصيد`,
              `${refundReason} — تم إعادة $${refundUsd.toFixed(2)} إلى محفظتك.`,
              { tag: `manual-ref-${targetOrder.id}` }
            )
          );
        }
        // Restore stock for manual product
        if (targetOrder.deliveryMode === "manual" || targetOrder.providerId === "manual_store") {
          const manualProducts = await loadDigitalManualProducts(supabase);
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
          sideTasks.push(saveDigitalManualProducts(supabase, restored));
        }
        await Promise.all(sideTasks);
        return jsonResponse({ ok: true, order: orders[idx], orders: orders.slice(0, 150) });
      }
    }

    return jsonResponse({ error: `Route not found: ${method} ${path}` }, 404);
  } catch (err: any) {
    return jsonResponse({ error: err?.message || "Internal Server Error" }, 500);
  }
});
