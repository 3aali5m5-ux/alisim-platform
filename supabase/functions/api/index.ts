import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-webhook-secret",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, PUT, DELETE, OPTIONS",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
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
  nameAr: string;
  nameEn: string;
  nameTr: string;
  iconUrl?: string;
  category: "social" | "messaging" | "finance" | "shopping" | "tech" | "other";
  rank: number;
}

let cachedDynamicCountries: { timestamp: number; list: LiveGrizzlyCountryItem[] } | null = null;
let cachedDynamicServices: { timestamp: number; map: Map<string, LiveGrizzlyServiceMeta> } | null = null;

async function fetchDynamicCountries(): Promise<LiveGrizzlyCountryItem[]> {
  if (
    cachedDynamicCountries &&
    cachedDynamicCountries.list.length > 0 &&
    Date.now() - cachedDynamicCountries.timestamp < 10 * 60_000
  ) {
    return cachedDynamicCountries.list;
  }

  const list: LiveGrizzlyCountryItem[] = [];
  const seenIds = new Set<string>();

  try {
    const resp = await fetch(
      "https://grizzlysms.com/api/country?per-page=500&fields=external_id,name,phone_code,popular,sort,sort_list,status,slug,icon_id,name_intl",
      { signal: AbortSignal.timeout(8000) }
    );
    if (resp.ok) {
      const rawList = await resp.json();
      if (Array.isArray(rawList)) {
        const active = rawList
          .filter(
            (c: any) =>
              c &&
              Number(c.status ?? 1) === 1 &&
              c.external_id !== null &&
              c.external_id !== undefined &&
              String(c.external_id) !== ""
          )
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
    }
  } catch {}

  if (list.length === 0 && Deno.env.get("GRIZZLY_API_KEY")?.trim()) {
    try {
      const raw = await callGrizzlyApi({ action: "getCountries" });
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        const entries = Array.isArray(parsed)
          ? parsed.map((item: any) => [String(item?.id ?? ""), item])
          : Object.entries(parsed);
        for (const [k, val] of entries) {
          const id = String((val as any)?.id ?? k).trim();
          if (!id || seenIds.has(id)) continue;
          seenIds.add(id);
          const v = val as any;
          const eng = String(v?.eng || v?.name || v?.title || `Country #${id}`).trim();
          const dial = v?.phone_code ? `+${String(v.phone_code).replace(/^\+/, "")}` : "";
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
    } catch {}
  }

  if (list.length > 0) {
    cachedDynamicCountries = { timestamp: Date.now(), list };
  }
  return list;
}

async function fetchLiveGrizzlyServicesMap(): Promise<Map<string, LiveGrizzlyServiceMeta>> {
  if (
    cachedDynamicServices &&
    cachedDynamicServices.map.size > 0 &&
    Date.now() - cachedDynamicServices.timestamp < 10 * 60_000
  ) {
    return cachedDynamicServices.map;
  }

  const map = new Map<string, LiveGrizzlyServiceMeta>();

  try {
    const resp = await fetch(
      "https://grizzlysms.com/api/service?per-page=5000&fields=external_id,name,icon,category",
      { signal: AbortSignal.timeout(8500) }
    );
    if (resp.ok) {
      const rawList = await resp.json();
      if (Array.isArray(rawList)) {
        rawList.forEach((s: any, idx: number) => {
          const code = String(s?.external_id || "").trim();
          if (!code || map.has(code)) return;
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

  if (Deno.env.get("GRIZZLY_API_KEY")?.trim()) {
    try {
      const raw = await callGrizzlyApi({ action: "getServicesList" });
      const parsed = JSON.parse(raw);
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

const OFFICIAL_GRIZZLY_GUIDES = [
  {
    id: "guide-sms-activation",
    category: "sms",
    titleAr: "دليل تفعيل الأرقام الافتراضية (SMS OTP)",
    summaryAr: "الخطوات الرسمية المعتمدة لاستلام كود التفعيل بنجاح وتفادي حظر المنصات.",
    stepsAr: [
      "اختر الدولة المناسبة والخدمة المطلوبة (واتساب، تيليجرام، جوجل، إلخ) ثم اختر الفئة السعرية المناسبة.",
      "انسخ الرقم المخصص فور ظهوره في نافذة التفعيل وأدخله في التطبيق المستهدف مع رمز الدولة الصحيح.",
      "يصل الكود عادة خلال ثوانٍ، ويُوصى بالانتظار ما بين 7 إلى 10 دقائق (بحد أقصى 20 دقيقة هي مدة صلاحية الرقم).",
      "في حال عدم وصول الكود خلال الدقائق الأولى، اضغط «إلغاء واسترداد» لإرجاع الرصيد لمحفظتك فوراً وتجربة رقم آخر.",
      "يُفضل استخدام VPN مطابق لدولة الرقم المشتَرى عند التسجيل في التطبيقات الحساسة (مثل واتساب أو جوجل) لرفع نسبة الاستلام.",
      "إذا كنت بحاجة لرسالة تحقق ثانية على نفس الرقم خلال نافذة الـ 20 دقيقة، استخدم زر «طلب رسالة أخرى» وسيتم حفظ جميع الأكواد المستلمة دون حذف الكود السابق.",
    ],
    warningAr:
      "تنبيه هام: الأرقام الافتراضية مخصصة لإنشاء وتفعيل حسابات جديدة فقط. نظراً لقيود بعض التطبيقات، لا يمكن ضمان وصول الكود بنسبة 100% من المحاولة الأولى، وفي حال الإلغاء قبل وصول الكود لا يتم خصم أي مبلغ.",
  },
  {
    id: "guide-esim-setup",
    category: "esim",
    titleAr: "دليل تثبيت وتفعيل شرائح الإنترنت (eSIM)",
    summaryAr: "إرشادات تشغيل باقات البيانات الدولية (Data-Only eSIM) على أجهزة iOS وAndroid.",
    stepsAr: [
      "تأكد قبل الشراء أن هاتفك غير مقفل على شبكة معينة (Unlocked) ويدعم تقنية eSIM عبر فاحص التوافق.",
      "بعد الشراء، امسح رمز الـ QR الظاهر في نافذة التفعيل، أو انسخ عنوان SM-DP+ وكود التفعيل لإدخالهما يدوياً من إعدادات الشبكة الخلوية.",
      "على أجهزة iPhone: الإعدادات ← خلوي (Cellular) ← إضافة eSIM ← استخدام رمز QR أو إدخال التفاصيل يدوياً.",
      "على أجهزة Android: الإعدادات ← الاتصالات ← مدير بطاقة SIM ← إضافة eSIM ← مسح رمز QR.",
      "عند الوصول للوجهة، تأكد من تفعيل خيار «تجوال البيانات (Data Roaming)» لخط الـ eSIM وإعادة تشغيل الهاتف إذا لم يتصل بالإنترنت خلال دقيقتين.",
    ],
    warningAr:
      "شرائح eSIM مخصصة لبيانات الإنترنت فقط (Data-Only 5G/LTE) ولا تدعم المكالمات الصوتية التقليدية أو رسائل SMS الشبكية، ولكن يمكنك استخدام تطبيقات الاتصال عبر الإنترنت (واتساب، تيليجرام) بحرية.",
  },
  {
    id: "guide-legal-disclaimer",
    category: "disclaimer",
    titleAr: "سياسة الاستخدام وإخلاء المسؤولية القانونية",
    summaryAr: "إخلاء مسؤولية شفاف متوافق مع سياسة الخدمة المعتمدة في منصة AliSMS لتفعيل الأرقام وشرائح eSIM.",
    stepsAr: [
      "الأرقام المؤقتة صالحة لفترة التفعيل المحددة (20 دقيقة) ولا يمكن إعادة استئجار نفس الرقم لاحقاً بعد انتهاء الجلسة؛ لذا تجنب ربطها بحسابات بنكية أو أصول مالية حرجة دون تفعيل التحقق بخطوتين عبر بريدك.",
      "منصة AliSMS وسيط تقني مؤتمت لتوفير أرقام التحقق وباقات eSIM، وتخلي مسؤوليتها الكاملة عن أي استخدام غير قانوني أو مخالف لشروط التطبيقات والمنصات الخارجية.",
      "عند استلام كود الـ SMS بنجاح تُعتبر الخدمة مُنفّذة ومكتملة ولا يمكن استرداد قيمة الرقم بعدها.",
      "في حال عدم استلام أي رسالة خلال صلاحية الرقم أو عند الإلغاء المبكر، يتم إعادة كامل تكلفة الرقم إلى محفظتك داخل المنصة تلقائياً.",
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

async function callGrizzlyApi(params: Record<string, string>): Promise<string> {
  const apiKey = (Deno.env.get("GRIZZLY_API_KEY") || "").trim();
  if (!apiKey) throw new Error("NO_API_KEY");
  const url = new URL("https://api.grizzlysms.com/stubs/handler_api.php");
  url.searchParams.set("api_key", apiKey);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") url.searchParams.set(k, v);
  }
  const resp = await fetch(url.toString(), { signal: AbortSignal.timeout(8000) });
  return (await resp.text()).trim();
}

async function getProviderBalance(): Promise<{ isLive: boolean; balanceRub: number | null; error?: string }> {
  const apiKey = (Deno.env.get("GRIZZLY_API_KEY") || "").trim();
  if (!apiKey) return { isLive: false, balanceRub: null };
  try {
    const text = await callGrizzlyApi({ action: "getBalance" });
    if (text.startsWith("ACCESS_BALANCE:")) {
      const rub = parseFloat(text.split(":")[1] || "0");
      return { isLive: true, balanceRub: Number.isNaN(rub) ? 0 : rub };
    }
    return { isLive: false, balanceRub: null, error: text };
  } catch (e: any) {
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

function sanitizeDbUser(u: any) {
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
  };
}

async function getAuthUser(req: Request, supabase: any): Promise<any | null> {
  const header = req.headers.get("authorization") || "";
  if (!header.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  if (!token || token.startsWith("sb_publishable_") || token.startsWith("eyJ")) return null;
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
  return usr;
}

async function createSession(supabase: any, userId: string, role: string): Promise<string> {
  const token = randomHex(32);
  await supabase.from("auth_sessions").insert({
    token,
    user_id: userId,
    role,
    expires_at: Date.now() + 7 * 24 * 60 * 60 * 1000,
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
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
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
    .replace(/^\/api\/api\//, "/api/");
  if (!path.startsWith("/api")) {
    path = `/api${path.startsWith("/") ? "" : "/"}${path}`;
  }
  const method = req.method.toUpperCase();

  let body: any = {};
  if (["POST", "PATCH", "PUT"].includes(method)) {
    try {
      body = await req.json();
    } catch {
      body = {};
    }
  }

  try {
    await ensureAdminSeeded(supabase);

    // ------------------------------------------------------------------------
    // 1. GET /api/bootstrap
    // ------------------------------------------------------------------------
    if (method === "GET" && path === "/api/bootstrap") {
      const authUser = await getAuthUser(req, supabase);
      const isStaff = Boolean(authUser && (authUser.role === "ADMIN" || authUser.role === "MODERATOR"));

      const [
        cfg,
        syncStatus,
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
      ] = await Promise.all([
        getAppSettings(supabase),
        getProviderBalance(),
        supabase.from("payment_gateways").select("*").order("id", { ascending: true }),
        supabase.from("pricing_overrides").select("*").order("updated_at", { ascending: false }),
        supabase.from("esim_custom_catalog").select("*").order("updated_at", { ascending: false }),
        supabase.from("user_wallets").select("*").order("updated_at", { ascending: false }),
        supabase.from("sms_activations_history").select("*").order("created_at", { ascending: false }).limit(100),
        supabase.from("esim_orders").select("*").order("purchased_at", { ascending: false }).limit(100),
        supabase.from("topup_requests").select("*").order("created_at", { ascending: false }).limit(200),
        isStaff
          ? supabase.from("activity_logs").select("*").order("created_at", { ascending: false }).limit(150)
          : Promise.resolve({ data: [] }),
        isStaff
          ? supabase.from("esim_lpa_inventory").select("*").order("added_at", { ascending: false }).limit(200)
          : Promise.resolve({ data: [] }),
        supabase.from("user_favorites").select("*").limit(1),
      ]);

      const gatewayRows = gwRes.data || [];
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
        if (code === "binance" && g.account_address) binancePayId = String(g.account_address);
        if (code === "usdt_trc20" && g.account_address) binanceUsdtTrc20 = String(g.account_address);
        if (code === "usdt_bep20" && g.account_address) binanceUsdtBep20 = String(g.account_address);
        if (code === "shamcash" && g.account_address) {
          shamcashWalletAddress = String(g.account_address);
          shamcashAccountHolder = String(g.account_holder || "");
        }
        if (code === "syriatel" && g.account_address) {
          syriatelMerchantCode = String(g.account_address);
          syriatelMerchantName = String(g.account_holder || "");
        }
        return {
          id: String(g.id),
          code: String(g.code),
          nameAr: String(g.name_ar || g.code),
          accountAddress: String(g.account_address || ""),
          accountHolder: String(g.account_holder || ""),
          qrCodeText: String(g.qr_code_text || g.account_address || ""),
          minTopUpAmount: Number(g.min_topup_amount || 1),
          currency: (g.currency || "USD") as "USD" | "USDT" | "SYP" | "TRY",
          isEnabled: g.is_enabled !== false,
          isAutomated: isAuto,
          allowReceiptUpload: !isAuto,
          requireReceiptUpload: !isAuto,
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
      let liveWalletUsd = 0;
      if (authUser) {
        const matched = walletRows.find(
          (w: any) =>
            String(w.user_id) === String(authUser.id) ||
            (w.email_or_phone && String(w.email_or_phone).toLowerCase() === String(authUser.email).toLowerCase())
        );
        liveWalletUsd = matched ? Number(Number(matched.balance_usd || 0).toFixed(2)) : Number(authUser.balance_usd || 0);
      }

      const managedUsers = isStaff
        ? walletRows.map((w: any) => ({
            id: String(w.user_id),
            nameAr: String(w.user_name_ar || "عميل المنصة"),
            emailOrPhone: String(w.email_or_phone || w.user_id),
            balanceUsd: Number(Number(w.balance_usd || 0).toFixed(2)),
            totalSpentUsd: Number(Number(w.total_spent_usd || 0).toFixed(2)),
            ordersCount: Number(w.orders_count || 0),
            role: ["ADMIN", "MODERATOR", "RESELLER", "USER"].includes(String(w.role).toUpperCase())
              ? String(w.role).toUpperCase()
              : "USER",
            vipDiscountPercent: Number(w.vip_discount_percent || 0),
            lastActiveAt: w.updated_at ? new Date(w.updated_at).getTime() : Date.now(),
          }))
        : [];

      const activeSmsOrders = (smsRes.data || []).map((s: any) => ({
        id: String(s.id),
        activationId: String(s.activation_id),
        serviceCode: String(s.service_code),
        serviceNameAr: String(s.service_name_ar),
        countryId: String(s.country_id),
        countryNameAr: String(s.country_name_ar),
        iso2: String(s.iso2 || "un"),
        phoneNumber: String(s.phone_number),
        priceUsd: Number(s.price_usd || 0),
        priceSyp: Number(s.price_syp || 0),
        status: String(s.status || "WAITING_SMS"),
        smsCode: s.sms_code || null,
        fullSmsText: s.full_sms_text || null,
        createdAt: s.created_at ? new Date(s.created_at).getTime() : Date.now(),
        expiresAt: s.expires_at ? new Date(s.expires_at).getTime() : Date.now(),
        isLiveApi: true,
      }));

      const activeESimOrders = (esimRes.data || []).map((e: any) => ({
        id: String(e.id),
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
        priceUsd: Number(e.price_usd || 0),
        priceSyp: Number(e.price_syp || 0),
        purchasedAt: e.purchased_at ? new Date(e.purchased_at).getTime() : Date.now(),
        expiresAt:
          (e.purchased_at ? new Date(e.purchased_at).getTime() : Date.now()) +
          Number(e.validity_days || 7) * 86400 * 1000,
      }));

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

      const dynamicCountries = await fetchDynamicCountries();
      return jsonResponse({
        walletUsd: liveWalletUsd,
        walletSyp: Math.round(liveWalletUsd * cfg.usdToSypRate),
        countries: dynamicCountries,
        cmsConfig: cfg.cmsConfig,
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
          hasSupabaseConfig: true,
          supabaseTablesReady: true,
          supabaseStatusMessage: "متصل بقاعدة بيانات Supabase السحابية مباشرة ✓",
          autoVerifyPayments: true,
          lowProviderBalanceThresholdUsd: 10,
          isProviderBalanceLow: balanceUsd !== null && balanceUsd < 10,
        },
        activeSmsOrders,
        activeESimOrders,
        paymentHistory,
      });
    }

    // ------------------------------------------------------------------------
    // 2. SMS CATALOG, BUY, POLL, SET-STATUS, SYNC-ACTIVE, GUIDES, DOCS-TESTER
    // ------------------------------------------------------------------------
    if (method === "GET" && path === "/api/grizzly/sms/countries") {
      const list = await fetchDynamicCountries();
      return jsonResponse({ countries: list, total: list.length });
    }

    if (method === "GET" && path === "/api/grizzly/sms/catalog") {
      const countryId = String(url.searchParams.get("country") || "16");
      const queryCountry = countryId === "any" ? "0" : countryId;
      const cfg = await getAppSettings(supabase);
      const authUser = await getAuthUser(req, supabase);
      const resellerPct =
        authUser && authUser.role === "RESELLER"
          ? Math.max(0, Math.min(40, Number(authUser.reseller_discount_percent || 10)))
          : 0;
      const markupFactor = (1 + cfg.smsMarkupPercent / 100) * (1 - resellerPct / 100);

      let livePricesObj: Record<
        string,
        { cost: number; count: number; rawTiers?: { providerId: string; count: number; priceRub: number }[] }
      > | null = null;

      try {
        const raw = await callGrizzlyApi({ action: "getPricesV3", country: queryCountry });
        const parsed = JSON.parse(raw);
        const countryMap = parsed[queryCountry] || parsed;
        if (countryMap && typeof countryMap === "object") {
          livePricesObj = {};
          for (const [serviceCode, val] of Object.entries(countryMap)) {
            if (val && typeof val === "object") {
              const vObj = val as any;
              const cost = Number(vObj.price ?? vObj.cost ?? 0);
              const count = Number(vObj.count ?? 0);
              const rawTiers: { providerId: string; count: number; priceRub: number }[] = [];
              if (vObj.providers && typeof vObj.providers === "object") {
                for (const [pId, pData] of Object.entries(vObj.providers)) {
                  const pd = pData as any;
                  const pPrices = Array.isArray(pd.price) ? pd.price.map(Number) : [Number(pd.price || cost)];
                  for (const pr of pPrices) {
                    if (pr > 0) {
                      rawTiers.push({
                        providerId: String(pd.provider_id || pId),
                        count: Number(pd.count || 0),
                        priceRub: pr,
                      });
                    }
                  }
                }
              }
              if (cost > 0 && count > 0) {
                livePricesObj[serviceCode] = { cost, count, rawTiers };
              }
            }
          }
        }
      } catch {
        try {
          const raw = await callGrizzlyApi({ action: "getPrices", country: queryCountry });
          const parsed = JSON.parse(raw);
          const countryMap = parsed[queryCountry] || parsed;
          if (countryMap && typeof countryMap === "object") {
            livePricesObj = {};
            for (const [serviceCode, val] of Object.entries(countryMap)) {
              if (val && typeof val === "object") {
                const vObj = val as any;
                const cost = Number(vObj.cost ?? 0);
                const count = Number(vObj.count ?? 0);
                if (cost > 0 && count > 0) livePricesObj[serviceCode] = { cost, count };
              }
            }
          }
        } catch {}
      }

      if (!livePricesObj || Object.keys(livePricesObj).length === 0) {
        return jsonResponse({
          countryId,
          sourceMode: "LIVE_GRIZZLY_API",
          services: [],
          error: "لا تتوفر أرقام حية لهذه الدولة في الوقت الحالي.",
        });
      }

      const [liveServicesMap, { data: pricingRowsData }] = await Promise.all([
        fetchLiveGrizzlyServicesMap(),
        supabase.from("pricing_overrides").select("*"),
      ]);
      const pricingRows = Array.isArray(pricingRowsData) ? pricingRowsData : [];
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

      const services = allCodes.map((code) => {
        const meta = liveServicesMap.get(code) || {
          code,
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
        const calcTier = (rawCostUsd: number, providerId: string, labelAr: string, deliveryRate: number, tierCount: number) => {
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
          priceTiers = sorted.map((t, idx) => {
            const label =
              idx === 0
                ? `المزود #${t.providerId} (أقل سعر)`
                : idx === sorted.length - 1 && sorted.length >= 3
                ? `المزود #${t.providerId} (أعلى جودة وأسرع وصول)`
                : `المزود #${t.providerId} (فئة ${idx + 1})`;
            const rate = Math.min(99, 84 + Math.round((idx / Math.max(1, sorted.length - 1)) * 15));
            return calcTier(t.priceRub, t.providerId, label, rate, t.count || liveItem.count);
          });
        } else {
          priceTiers = [calcTier(liveItem.cost, "direct", "التسعيرة المباشرة الحية", 92, liveItem.count)];
        }
        const lowest = priceTiers[0];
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
          successRate: 93,
          successBadge: "excellent",
          successSampleCount: 0,
        };
      });

      return jsonResponse({
        countryId,
        sourceMode: "LIVE_GRIZZLY_API",
        resellerDiscountPercent: resellerPct || undefined,
        services,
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
        fetchDynamicCountries(),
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
        service: String(serviceCode),
        country: country.id === "any" ? "any" : String(country.id),
      };
      if (maxPrice) apiParams.maxPrice = String(maxPrice);
      else if (selectedTierPriceRub) apiParams.maxPrice = String(Number((Number(selectedTierPriceRub) * 1.05).toFixed(4)));
      if (minPrice) apiParams.minPrice = String(minPrice);
      if (providerIds) apiParams.providerIds = String(providerIds);
      if (exceptProviderIds) apiParams.exceptProviderIds = String(exceptProviderIds);
      if (phoneException) apiParams.phoneException = String(phoneException);

      const apiResp = await callGrizzlyApi(apiParams);
      let activationId = "";
      let phoneNumber = "";
      let cancelLockSec = 120;

      if (apiResp.startsWith("{")) {
        const parsed = JSON.parse(apiResp);
        if (parsed.activationId && parsed.phoneNumber) {
          activationId = String(parsed.activationId);
          phoneNumber = String(parsed.phoneNumber).startsWith("+") ? String(parsed.phoneNumber) : `+${parsed.phoneNumber}`;
        }
      } else if (apiResp.startsWith("ACCESS_NUMBER:")) {
        const parts = apiResp.split(":");
        activationId = parts[1];
        phoneNumber = parts[2].startsWith("+") ? parts[2] : `+${parts[2]}`;
      } else if (apiResp === "NO_NUMBERS") {
        return jsonResponse({ error: "لم يتم العثور على رقم متاح بهذا السعر حالياً. اختر فئة سعرية أعلى وحاول مجدداً.", code: "NO_NUMBERS" }, 400);
      } else if (apiResp === "NO_BALANCE") {
        return jsonResponse({ error: "رصيد مزود الأرقام الأساسي غير كافٍ حالياً. يرجى إبلاغ الإدارة لتعبئة رصيد المزود.", code: "NO_BALANCE" }, 400);
      }

      if (!activationId || !phoneNumber) {
        return jsonResponse({ error: "لم يتمكن مزود الأرقام من إصدار رقم حي حالياً.", code: "UPSTREAM_ACTIVATION_FAILED" }, 400);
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
        status: "WAITING_SMS",
        smsCode: null,
        fullSmsText: null,
        createdAt: nowMs,
        expiresAt: nowMs + 20 * 60 * 1000,
        cancelLockSec,
        cancelAvailableAt: nowMs + cancelLockSec * 1000,
        isLiveApi: true,
      };

      await Promise.all([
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
          created_at: new Date(nowMs).toISOString(),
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

      return jsonResponse({
        order: newOrder,
        walletUsd: nextBal,
        walletSyp: Math.round(nextBal * cfg.usdToSypRate),
      });
    }

    if (method === "GET" && path === "/api/grizzly/sms/poll") {
      const cfg = await getAppSettings(supabase);
      const authUser = await getAuthUser(req, supabase);
      const { data: rows } = await supabase
        .from("sms_activations_history")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(50);

      const list = rows || [];
      for (const r of list) {
        if (!["WAITING_SMS", "READY_SENT", "WAIT_RETRY", "WAIT_RESEND"].includes(String(r.status))) continue;
        try {
          const statusText = await callGrizzlyApi({ action: "getStatus", id: String(r.activation_id) });
          if (statusText.startsWith("STATUS_OK:")) {
            const code = statusText.replace("STATUS_OK:", "").trim();
            const fullText = `كود التفعيل الخاص بك لخدمة ${r.service_name_ar} هو: ${code}`;
            r.status = "SMS_RECEIVED";
            r.sms_code = code;
            r.full_sms_text = fullText;
            await supabase
              .from("sms_activations_history")
              .update({ status: "SMS_RECEIVED", sms_code: code, full_sms_text: fullText })
              .eq("id", r.id);
          } else if (statusText === "STATUS_CANCEL") {
            r.status = "CANCELLED";
            await supabase.from("sms_activations_history").update({ status: "CANCELLED" }).eq("id", r.id);
          }
        } catch {}
      }

      const mapped = list.map((s: any) => ({
        id: String(s.id),
        activationId: String(s.activation_id),
        serviceCode: String(s.service_code),
        serviceNameAr: String(s.service_name_ar),
        countryId: String(s.country_id),
        countryNameAr: String(s.country_name_ar),
        iso2: String(s.iso2 || "un"),
        phoneNumber: String(s.phone_number),
        priceUsd: Number(s.price_usd || 0),
        priceSyp: Number(s.price_syp || 0),
        status: String(s.status || "WAITING_SMS"),
        smsCode: s.sms_code || null,
        fullSmsText: s.full_sms_text || null,
        createdAt: s.created_at ? new Date(s.created_at).getTime() : Date.now(),
        expiresAt: s.expires_at ? new Date(s.expires_at).getTime() : Date.now(),
        isLiveApi: true,
      }));

      const walletUsd = authUser ? Number(authUser.balance_usd || 0) : 0;
      return jsonResponse({
        activeSmsOrders: mapped,
        walletUsd,
        walletSyp: Math.round(walletUsd * cfg.usdToSypRate),
      });
    }

    if (method === "POST" && path === "/api/grizzly/sms/set-status") {
      const { orderId, action } = body;
      if (action === "SIMULATE_SMS") {
        return jsonResponse({ error: "وضع المحاكاة ملغى بالكامل في وضع الإنتاج الحقيقي." }, 400);
      }
      const { data: r } = await supabase.from("sms_activations_history").select("*").eq("id", String(orderId)).maybeSingle();
      if (!r) return jsonResponse({ error: "الطلب غير موجود" }, 404);
      const authUser = await getAuthUser(req, supabase);
      const cfg = await getAppSettings(supabase);

      let nextStatus = String(r.status);
      if (action === "READY_1") {
        try { await callGrizzlyApi({ action: "setStatus", status: "1", id: String(r.activation_id) }); } catch {}
        nextStatus = "READY_SENT";
      } else if (action === "RETRY_3") {
        try { await callGrizzlyApi({ action: "setStatus", status: "3", id: String(r.activation_id) }); } catch {}
        nextStatus = "WAIT_RETRY";
      } else if (action === "COMPLETE_6" || action === "COMPLETE") {
        try { await callGrizzlyApi({ action: "setStatus", status: "6", id: String(r.activation_id) }); } catch {}
        nextStatus = "COMPLETED";
      } else if (action === "CANCEL_8" || action === "CANCEL") {
        if (r.status === "SMS_RECEIVED" || r.status === "COMPLETED") {
          return jsonResponse({ error: "لا يمكن إلغاء الرقم بعد استلام كود التفعيل." }, 400);
        }
        try {
          const cancelResp = await callGrizzlyApi({ action: "setStatus", status: "8", id: String(r.activation_id) });
          if (cancelResp.includes("EARLY_CANCEL_DENIED") || cancelResp.includes("CANT_CANCEL")) {
            return jsonResponse({ error: "لا يمكن إلغاء الرقم قبل انتهاء المدة المحددة من المزود (دقيقتين)." }, 400);
          }
        } catch {}
        nextStatus = "CANCELLED";
        if (authUser) {
          const refunded = Number((Number(authUser.balance_usd || 0) + Number(r.price_usd || 0)).toFixed(2));
          authUser.balance_usd = refunded;
          await Promise.all([
            supabase.from("user_wallets").update({ balance_usd: refunded }).eq("user_id", authUser.id),
            supabase.from("auth_users").update({ balance_usd: refunded }).eq("id", authUser.id),
          ]);
        }
      }

      await supabase.from("sms_activations_history").update({ status: nextStatus }).eq("id", r.id);
      const walletUsd = authUser ? Number(authUser.balance_usd || 0) : 0;
      return jsonResponse({
        order: {
          id: String(r.id),
          activationId: String(r.activation_id),
          serviceCode: String(r.service_code),
          serviceNameAr: String(r.service_name_ar),
          countryId: String(r.country_id),
          countryNameAr: String(r.country_name_ar),
          iso2: String(r.iso2 || "un"),
          phoneNumber: String(r.phone_number),
          priceUsd: Number(r.price_usd || 0),
          priceSyp: Number(r.price_syp || 0),
          status: nextStatus,
          smsCode: r.sms_code || null,
          fullSmsText: r.full_sms_text || null,
          createdAt: r.created_at ? new Date(r.created_at).getTime() : Date.now(),
          expiresAt: r.expires_at ? new Date(r.expires_at).getTime() : Date.now(),
          isLiveApi: true,
        },
        walletUsd,
        walletSyp: Math.round(walletUsd * cfg.usdToSypRate),
      });
    }

    if (method === "POST" && path === "/api/grizzly/sms/sync-active") {
      const raw = await callGrizzlyApi({ action: "getActiveActivations" });
      const { data: rows } = await supabase.from("sms_activations_history").select("*").order("created_at", { ascending: false }).limit(50);
      return jsonResponse({ activeSmsOrders: rows || [], importedCount: 0, rawResponse: raw });
    }

    if (method === "GET" && path === "/api/grizzly/guides") {
      return jsonResponse({
        source: "دليل AliSMS الرسمي",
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
    if (method === "GET" && path === "/api/grizzly/esim/catalog") {
      const countryIso = String(url.searchParams.get("country") || "").trim().toUpperCase();
      const minDays = String(url.searchParams.get("validity") || "").trim();
      const minGb = String(url.searchParams.get("data") || "").trim();
      const sort = String(url.searchParams.get("sort") || "price").trim();
      const page = Number(url.searchParams.get("page") || 1);
      const limit = Number(url.searchParams.get("limit") || 24);
      const cfg = await getAppSettings(supabase);
      const authUser = await getAuthUser(req, supabase);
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
            return {
              id: `grz-esim-${item.id}`,
              rawPlanId: Number(item.id),
              nameEn: String(item.name || ""),
              countryId: String(primaryCountry?.external_id || primaryCountry?.id || "0"),
              countryNameAr: countriesCount > 1 ? `${nameAr} (+${countriesCount - 1} دولة)` : nameAr,
              countryNameEn: nameEn,
              iso2,
              iconUrl: primaryCountry?.icon || undefined,
              region: countriesCount > 25 ? "global" : countriesCount > 1 ? "regional" : "local",
              countriesCount,
              coveredCountries: countriesArr.slice(0, 12).map((c: any) => ({
                iso2: String(c.iso2 || "").toLowerCase(),
                nameAr: c.name_intl?.ar || c.name,
                nameEn: c.name_intl?.en || c.name,
                iconUrl: c.icon,
              })),
              dataAmountGb: isUnlim ? "unlimited" : Number(gbNum.toFixed(2)),
              dataLabelAr,
              validityDays: Number(item.duration_days || 7),
              networkType: "5G / LTE",
              tetheringAllowed: true,
              providerName: "AliSMS Official eSIM",
              baseCostUsd,
              finalPriceUsd,
              finalPriceSyp,
              stockCount: 999,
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
      return jsonResponse({
        plans: customRows || [],
        total: (customRows || []).length,
        page: 1,
        source: "SUPABASE_ESIM_CATALOG",
      });
    }

    if (method === "POST" && path === "/api/grizzly/esim/buy") {
      const buyer = await getAuthUser(req, supabase);
      if (!buyer) return jsonResponse({ error: "يرجى تسجيل الدخول أولاً لشراء شريحة eSIM." }, 401);
      const { plan } = body;
      if (!plan || !plan.id) return jsonResponse({ error: "بيانات الباقة غير صالحة." }, 400);
      const cfg = await getAppSettings(supabase);
      const finalPriceUsd = Number(plan.finalPriceUsd || 0);
      if (Number(buyer.balance_usd || 0) < finalPriceUsd) {
        return jsonResponse({ error: "رصيد المحفظة غير كافٍ لشراء شريحة الـ eSIM. يرجى شحن الرصيد أولاً." }, 400);
      }
      const { data: lpas } = await supabase
        .from("esim_lpa_inventory")
        .select("*")
        .eq("plan_id", String(plan.id))
        .eq("is_used", false)
        .limit(1);
      const lpaItem = (lpas || [])[0];
      if (!lpaItem) {
        return jsonResponse(
          {
            code: "ESIM_OUT_OF_STOCK",
            error: "لا توجد شريحة eSIM جاهزة في مخزون المنصة لهذه الباقة حالياً.",
          },
          400
        );
      }
      const orderId = `ESIM-${Date.now().toString(36)}-${randomHex(2)}`;
      await supabase.from("esim_lpa_inventory").update({ is_used: true, assigned_order_id: orderId }).eq("id", lpaItem.id);
      const nextBal = Number((Number(buyer.balance_usd || 0) - finalPriceUsd).toFixed(2));
      const finalPriceSyp = Math.ceil((finalPriceUsd * cfg.usdToSypRate) / 500) * 500;
      const newESim = {
        id: orderId,
        iccid: String(lpaItem.iccid),
        planId: String(plan.id),
        countryNameAr: String(lpaItem.country_name_ar || plan.countryNameAr),
        iso2: String(lpaItem.iso2 || plan.iso2 || "un").toLowerCase(),
        dataLabelAr: String(lpaItem.data_label_ar || plan.dataLabelAr),
        totalDataMb: 1024,
        usedDataMb: 0,
        validityDays: Number(plan.validityDays || 7),
        networkType: String(plan.networkType || "5G / LTE"),
        smdpAddress: String(lpaItem.smdp_address),
        activationCode: String(lpaItem.activation_code),
        lpaString: String(lpaItem.lpa_string),
        status: "READY_TO_INSTALL",
        baseCostUsd: Number(plan.baseCostUsd || 0),
        priceUsd: finalPriceUsd,
        priceSyp: finalPriceSyp,
        purchasedAt: Date.now(),
        expiresAt: Date.now() + Number(plan.validityDays || 7) * 86400 * 1000,
      };
      await Promise.all([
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
        supabase.from("user_wallets").update({ balance_usd: nextBal }).eq("user_id", buyer.id),
        supabase.from("auth_users").update({ balance_usd: nextBal }).eq("id", buyer.id),
      ]);
      return jsonResponse({
        esimOrder: newESim,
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
        adminEmail: OWNER_ADMIN_EMAIL,
        adminClaimed: Boolean(adminRow?.password_hash || Deno.env.get("ADMIN_PASSCODE")),
        hasEnvAdminPasscode: Boolean(Deno.env.get("ADMIN_PASSCODE")),
        enforceEmailWhitelist: policy.enforceEmailWhitelist,
        allowedEmailDomains: policy.allowedEmailDomains,
      });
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
      if (existing && existing.role === "ADMIN" && !existing.password_hash) {
        const { salt, hash } = await hashPassword(password);
        await supabase
          .from("auth_users")
          .update({ name_ar: nameAr, password_salt: salt, password_hash: hash, last_active_at: Date.now() })
          .eq("id", existing.id);
        existing.name_ar = nameAr;
        const token = await createSession(supabase, existing.id, existing.role);
        return jsonResponse({ token, user: sanitizeDbUser(existing) });
      }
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
          role: newRow.role,
          updated_at: new Date().toISOString(),
        }),
      ]);
      const token = await createSession(supabase, newUserId, newRow.role);
      return jsonResponse({ token, user: sanitizeDbUser(newRow) });
    }

    if (method === "POST" && path === "/api/auth/login") {
      const email = String(body?.email || "").trim().toLowerCase();
      const password = String(body?.password || "");
      if (!email || !password) return jsonResponse({ error: "يرجى إدخال البريد الإلكتروني وكلمة المرور." }, 400);

      const { data: user } = await supabase.from("auth_users").select("*").eq("email", email).maybeSingle();
      if (!user) return jsonResponse({ error: "بيانات الدخول غير صحيحة." }, 401);
      if (user.is_suspended) return jsonResponse({ error: "هذا الحساب موقوف حالياً من الإدارة." }, 403);

      const envPass = Deno.env.get("ADMIN_PASSCODE");
      if (user.role === "ADMIN" && envPass) {
        if (password !== envPass) return jsonResponse({ error: "كلمة مرور المدير غير صحيحة." }, 401);
        const token = await createSession(supabase, user.id, user.role);
        return jsonResponse({ token, user: sanitizeDbUser(user) });
      }

      if (user.role === "ADMIN" && !user.password_hash) {
        if (password.length < 6) {
          return jsonResponse({ error: "لأول تسجيل دخول للمدير، اختر كلمة مرور من 6 محارف على الأقل لتأمين الحساب." }, 400);
        }
        const { salt, hash } = await hashPassword(password);
        await supabase.from("auth_users").update({ password_salt: salt, password_hash: hash, last_active_at: Date.now() }).eq("id", user.id);
        const token = await createSession(supabase, user.id, user.role);
        return jsonResponse({ token, user: sanitizeDbUser(user), adminJustClaimed: true });
      }

      const { hash } = await hashPassword(password, user.password_salt || "");
      if (!user.password_hash || hash !== user.password_hash) {
        return jsonResponse({ error: "البريد الإلكتروني أو كلمة المرور غير صحيحة." }, 401);
      }

      await supabase.from("auth_users").update({ last_active_at: Date.now() }).eq("id", user.id);
      const token = await createSession(supabase, user.id, user.role);
      return jsonResponse({ token, user: sanitizeDbUser(user) });
    }

    if (method === "POST" && path === "/api/auth/google") {
      const email = String(body?.email || "").trim().toLowerCase();
      const nameAr = String(body?.nameAr || "").trim() || email.split("@")[0] || "مستخدم جوجل";
      const avatarUrl = String(body?.avatarUrl || "").trim();
      if (!email || !email.includes("@")) return jsonResponse({ error: "تعذر التحقق من بريد حساب Google." }, 400);

      let { data: user } = await supabase.from("auth_users").select("*").eq("email", email).maybeSingle();
      if (!user) {
        const newId = `usr-g-${Date.now().toString(36)}`;
        user = {
          id: newId,
          name_ar: nameAr,
          email,
          avatar_url: avatarUrl || null,
          role: email === OWNER_ADMIN_EMAIL ? "ADMIN" : "USER",
          is_protected_admin: email === OWNER_ADMIN_EMAIL,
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
            role: user.role,
            updated_at: new Date().toISOString(),
          }),
        ]);
      }
      const token = await createSession(supabase, user.id, user.role);
      return jsonResponse({ token, user: sanitizeDbUser(user) });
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
      return jsonResponse({ user: sanitizeDbUser(user) });
    }

    if (method === "POST" && path === "/api/auth/logout") {
      const header = req.headers.get("authorization") || "";
      if (header.startsWith("Bearer ")) {
        await supabase.from("auth_sessions").delete().eq("token", header.slice(7).trim());
      }
      return jsonResponse({ success: true });
    }

    // ------------------------------------------------------------------------
    // 5. TOP-UPS & AUTOMATED INVOICES (Binance Pay / TRC20 / BEP20 / ShamCash)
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
      const { gatewayId, gatewayNameAr, referenceId, amountOriginal, currencyOriginal, equivalentUsd, equivalentSyp } = body;
      const cleanRef = String(referenceId || "").trim();
      const numAmount = Number(amountOriginal);
      const eqUsd = Number(equivalentUsd);
      if (!gatewayId || !cleanRef || !Number.isFinite(numAmount) || numAmount <= 0) {
        return jsonResponse({ error: "بيانات طلب الشحن غير مكتملة." }, 400);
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
        currency_original: currencyOriginal || "USD",
        equivalent_usd: Number(eqUsd.toFixed(2)),
        equivalent_syp: Math.round(Number(equivalentSyp) || eqUsd * cfg.usdToSypRate),
        status: "PENDING",
        created_at: nowIso,
      });

      // Re-query row in case PostgreSQL ShamCash trigger auto-approved it!
      const { data: checkRow } = await supabase.from("topup_requests").select("*").eq("id", topUpId).maybeSingle();
      const autoApproved = checkRow?.status === "APPROVED";
      let newBalanceUsd: number | undefined;
      if (autoApproved && authUser) {
        const { data: w } = await supabase.from("user_wallets").select("balance_usd").eq("user_id", authUser.id).maybeSingle();
        if (w) newBalanceUsd = Number(w.balance_usd || 0);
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
          currencyOriginal: currencyOriginal || "USD",
          equivalentUsd: Number((checkRow?.equivalent_usd ?? eqUsd).toFixed(2)),
          equivalentSyp: Math.round(Number(checkRow?.equivalent_syp ?? equivalentSyp ?? eqUsd * cfg.usdToSypRate)),
          status: checkRow?.status || "PENDING",
          createdAt: Date.now(),
        },
        autoApproved,
        newBalanceUsd,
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

      if (action === "APPROVE") {
        const { data: w } = await supabase.from("user_wallets").select("*").eq("user_id", item.user_id).maybeSingle();
        const nextBal = Number((Number(w?.balance_usd || 0) + Number(item.equivalent_usd || 0)).toFixed(2));
        await Promise.all([
          supabase.from("topup_requests").update({ status: "APPROVED", processed_at: new Date().toISOString() }).eq("id", id),
          supabase.from("user_wallets").upsert({
            user_id: item.user_id,
            user_name_ar: item.user_name_ar,
            balance_usd: nextBal,
            updated_at: new Date().toISOString(),
          }),
          supabase.from("auth_users").update({ balance_usd: nextBal }).eq("id", item.user_id),
          insertActivityLog(supabase, "TOPUP_APPROVE", `اعتماد شحن رصيد #${item.reference_id}`, `اعتماد $${item.equivalent_usd}`, Number(item.equivalent_usd || 0), 0),
        ]);
        item.status = "APPROVED";
      } else {
        await supabase
          .from("topup_requests")
          .update({ status: "REJECTED", rejection_reason: reason || "تعذر التحقق من الإشعار", processed_at: new Date().toISOString() })
          .eq("id", id);
        item.status = "REJECTED";
        item.rejection_reason = reason || "تعذر التحقق من الإشعار";
      }

      return jsonResponse({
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
        recipientAddress: String(gwRow?.account_address || ""),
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
          `https://api.trongrid.io/v1/accounts/${encodeURIComponent(cleanWallet)}/transactions/trc20?only_confirmed=true&only_to=true&limit=30&contract_address=TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t`,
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
        return jsonResponse({ error: "لم يتم العثور على المعاملة المؤكدة على شبكة BEP20 بعد." }, 400);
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

      if (apiKey) {
        try {
          const resp = await fetch(`https://api-v2.sp-today.com/api/v1/currencies?key=${encodeURIComponent(apiKey)}`, {
            headers: { Accept: "application/json", Authorization: `Bearer ${apiKey}` },
            signal: AbortSignal.timeout(6000),
          });
          if (resp.ok) {
            const json: any = await resp.json();
            const list = Array.isArray(json?.data?.currencies) ? json.data.currencies : Array.isArray(json?.currencies) ? json.currencies : [];
            const usdItem = list.find((i: any) => String(i?.code || "").toUpperCase() === "USD");
            const usdDam = usdItem?.cities?.damascus || usdItem;
            const askUsd = Number(usdDam?.sell || usdDam?.ask || usdDam?.buy || 0);
            if (askUsd > 500) {
              fetchedSyp = Math.round(askUsd);
              sourceLabel = "SYRIA_TODAY_LIVE_API";
            }
          }
        } catch {}
      }

      try {
        const fxResp = await fetch("https://open.er-api.com/v6/latest/USD", { signal: AbortSignal.timeout(5000) });
        if (fxResp.ok) {
          const fxJson: any = await fxResp.json();
          if (Number(fxJson?.rates?.TRY) > 5) fetchedTry = Number(Number(fxJson.rates.TRY).toFixed(2));
          if (!fetchedSyp && Number(fxJson?.rates?.SYP) > 1000) {
            fetchedSyp = Math.round(Number(fxJson.rates.SYP));
            sourceLabel = "OPEN_FX_LIVE";
          }
        }
      } catch {}

      const finalSyp = fetchedSyp || cfg.usdToSypRate;
      const finalTry = fetchedTry || cfg.usdToTryRate;
      if (fetchedSyp || fetchedTry) {
        await supabase.from("app_settings").update({ usd_to_syp_rate: finalSyp, usd_to_try_rate: finalTry }).eq("id", "global_config");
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
    if (method === "GET" && path === "/api/admin/vouchers") {
      const { data: rows } = await supabase.from("vouchers").select("*").order("created_at", { ascending: false });
      const vouchers = (rows || []).map((v: any) => ({
        id: String(v.id),
        code: String(v.code),
        amountUsd: Number(v.amount_usd),
        maxUses: Number(v.max_uses),
        usedCount: Number(v.used_count),
        isActive: Boolean(v.is_active),
        note: v.note_ar || undefined,
        expiresAt: v.expires_at ? Number(v.expires_at) : null,
        createdBy: "المدير العام",
        createdAt: Number(v.created_at),
        redemptions: Array.isArray(v.used_by) ? v.used_by : [],
      }));
      return jsonResponse({ vouchers });
    }

    if (method === "POST" && path === "/api/admin/vouchers") {
      const amountUsd = Number(body?.amountUsd || 0);
      const quantity = Math.min(50, Math.max(1, Number(body?.quantity || 1)));
      const maxUses = Math.max(1, Number(body?.maxUses || 1));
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
        };
        await supabase.from("vouchers").insert(row);
        created.push({
          id: row.id,
          code: row.code,
          amountUsd: row.amount_usd,
          maxUses: row.max_uses,
          usedCount: 0,
          isActive: true,
          note: row.note_ar || undefined,
          createdBy: "المدير العام",
          createdAt: row.created_at,
          redemptions: [],
        });
      }
      const { data: all } = await supabase.from("vouchers").select("*").order("created_at", { ascending: false });
      return jsonResponse({ created, vouchers: all || [] });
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
      if (Number(v.used_count) >= Number(v.max_uses)) return jsonResponse({ error: "تم استخدام هذه القسيمة بالكامل مسبقاً." }, 400);
      const usedBy: any[] = Array.isArray(v.used_by) ? v.used_by : [];
      if (usedBy.some((r) => r.userId === user.id)) return jsonResponse({ error: "لقد قمت باستخدام هذه القسيمة مسبقاً." }, 400);

      usedBy.unshift({ userId: user.id, userNameAr: user.name_ar, redeemedAt: Date.now() });
      const creditedUsd = Number(v.amount_usd);
      const nextBal = Number((Number(user.balance_usd || 0) + creditedUsd).toFixed(2));
      await Promise.all([
        supabase.from("vouchers").update({ used_count: Number(v.used_count) + 1, used_by: usedBy }).eq("id", v.id),
        supabase.from("user_wallets").update({ balance_usd: nextBal }).eq("user_id", user.id),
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
      const { data: rows } = await supabase.from("auth_users").select("*").order("last_active_at", { ascending: false });
      const users = (rows || []).map(sanitizeDbUser);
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
        last_active_at: Date.now(),
      };
      await Promise.all([
        supabase.from("auth_users").insert(row),
        supabase.from("user_wallets").upsert({ user_id: newId, user_name_ar: nameAr, email_or_phone: email, balance_usd: 0, role }),
      ]);
      return jsonResponse({ user: sanitizeDbUser(row) });
    }

    if (method === "PATCH" && path.startsWith("/api/admin/staff/")) {
      const id = path.split("/")[4];
      const { data: target } = await supabase.from("auth_users").select("*").eq("id", id).maybeSingle();
      if (!target) return jsonResponse({ error: "المستخدم غير موجود." }, 404);
      if (target.role === "ADMIN" || target.is_protected_admin) {
        if (body?.role && String(body.role).toUpperCase() !== "ADMIN") {
          return jsonResponse({ error: "دور المدير العام محمي أمنياً وغير قابل للتغيير نهائياً." }, 403);
        }
      }
      const patch: Record<string, any> = {};
      if (body?.role) patch.role = String(body.role).toUpperCase();
      if (typeof body?.isSuspended === "boolean") patch.is_suspended = body.isSuspended;
      if (typeof body?.resellerDiscountPercent === "number") patch.reseller_discount_percent = body.resellerDiscountPercent;
      if (body?.resellerTier) patch.reseller_tier = body.resellerTier;
      await supabase.from("auth_users").update(patch).eq("id", id);
      const { data: updated } = await supabase.from("auth_users").select("*").eq("id", id).maybeSingle();
      return jsonResponse({ user: sanitizeDbUser(updated || target) });
    }

    if (method === "DELETE" && path.startsWith("/api/admin/staff/")) {
      const id = path.split("/")[4];
      const { data: target } = await supabase.from("auth_users").select("*").eq("id", id).maybeSingle();
      if (target?.role === "ADMIN" || target?.is_protected_admin) {
        return jsonResponse({ error: "حساب المدير العام محمي أمنياً ولا يمكن حذفه." }, 403);
      }
      await supabase.from("auth_users").delete().eq("id", id);
      return jsonResponse({ ok: true });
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
      await supabase.from("app_settings").upsert(
        {
          id: "global_config",
          sms_markup_percent: Number(body?.smsMarkupPercent ?? 25),
          esim_markup_percent: Number(body?.esimMarkupPercent ?? 22),
          usd_to_syp_rate: Number(body?.usdToSypRate ?? 14800),
          usd_to_try_rate: Number(body?.usdToTryRate ?? 35.8),
          rub_to_usd_rate: 1,
          syriatel_merchant_code: String(body?.syriatelMerchantCode || ""),
          syriatel_merchant_name: String(body?.syriatelMerchantName || ""),
          shamcash_wallet_address: String(body?.shamcashWalletAddress || ""),
          shamcash_account_holder: String(body?.shamcashAccountHolder || ""),
          updated_at: new Date().toISOString(),
        },
        { onConflict: "id" }
      );
      const cfg = await getAppSettings(supabase);
      const syncStatus = await getProviderBalance();
      return jsonResponse({
        settings: {
          hasApiKey: Boolean(Deno.env.get("GRIZZLY_API_KEY")),
          maskedApiKey: maskKey(Deno.env.get("GRIZZLY_API_KEY")),
          hasSyriaTodayKey: Boolean(Deno.env.get("SYRIA_TODAY_API_KEY")),
          hasBinanceApiKeys: Boolean(Deno.env.get("BINANCE_API_KEY") && Deno.env.get("BINANCE_API_SECRET")),
          hasSupabaseConfig: true,
          supabaseTablesReady: true,
          supabaseStatusMessage: "متصل بقاعدة بيانات Supabase السحابية مباشرة ✓",
          isLiveMode: syncStatus.isLive,
          providerBalanceRub: syncStatus.balanceRub,
          providerBalanceUsd: syncStatus.balanceRub !== null ? Number(syncStatus.balanceRub.toFixed(2)) : null,
          smsMarkupPercent: cfg.smsMarkupPercent,
          esimMarkupPercent: cfg.esimMarkupPercent,
          usdToSypRate: cfg.usdToSypRate,
          usdToTryRate: cfg.usdToTryRate,
          rubToUsdRate: cfg.rubToUsdRate,
          syriatelMerchantCode: cfg.syriatelMerchantCode,
          syriatelMerchantName: cfg.syriatelMerchantName,
          shamcashWalletAddress: cfg.shamcashWalletAddress,
          shamcashAccountHolder: cfg.shamcashAccountHolder,
        },
      });
    }

    if (method === "POST" && path === "/api/supabase/sync") {
      let syncedTables = 0;
      if (body?.cmsConfig) {
        await supabase.from("app_settings").upsert({ id: "global_config", cms_payload: body.cmsConfig }, { onConflict: "id" });
        syncedTables++;
      }
      if (Array.isArray(body?.paymentGateways) && body.paymentGateways.length > 0) {
        const gwPayload = body.paymentGateways.map((g: any) => ({
          id: g.id,
          code: g.code,
          name_ar: g.nameAr,
          account_address: g.accountAddress,
          account_holder: g.accountHolder || "",
          qr_code_text: g.qrCodeText || g.accountAddress,
          min_topup_amount: Number(g.minTopUpAmount) || 1,
          currency: g.currency || "USD",
          is_enabled: Boolean(g.isEnabled),
          instructions_ar: g.instructionsAr || "",
        }));
        await supabase.from("payment_gateways").upsert(gwPayload, { onConflict: "id" });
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
      return jsonResponse({
        ok: true,
        syncedTables,
        tablesReady: true,
        message: `تمت المزامنة السحابية مع Supabase بنجاح (${syncedTables} جداول محدثة).`,
      });
    }

    // ------------------------------------------------------------------------
    // 8. SUPPORT CHAT & TRANSLATE & PUSH
    // ------------------------------------------------------------------------
    if (method === "GET" && path === "/api/support/my-conversation") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      const { data: conv } = await supabase.from("support_conversations").select("*").eq("user_id", user.id).maybeSingle();
      const convObj = conv
        ? {
            id: `conv-${user.id}`,
            userId: user.id,
            userName: user.name_ar,
            userEmail: user.email,
            status: "OPEN",
            unreadForAdmin: Number(conv.unread_admin || 0),
            unreadForUser: 0,
            updatedAt: Number(conv.updated_at || Date.now()),
            messages: Array.isArray(conv.messages) ? conv.messages : [],
          }
        : {
            id: `conv-${user.id}`,
            userId: user.id,
            userName: user.name_ar,
            userEmail: user.email,
            status: "OPEN",
            unreadForAdmin: 0,
            unreadForUser: 0,
            updatedAt: Date.now(),
            messages: [
              {
                id: "msg-welcome",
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

    if (method === "GET" && path === "/api/support/admin/conversations") {
      const { data: rows } = await supabase.from("support_conversations").select("*").order("updated_at", { ascending: false });
      const conversations = (rows || []).map((r: any) => ({
        id: `conv-${r.user_id}`,
        userId: r.user_id,
        userName: r.user_name_ar,
        userEmail: r.user_email || "",
        status: "OPEN",
        unreadForAdmin: Number(r.unread_admin || 0),
        unreadForUser: Number(r.unread_user || 0),
        updatedAt: Number(r.updated_at || Date.now()),
        messages: Array.isArray(r.messages) ? r.messages : [],
      }));
      return jsonResponse({ conversations });
    }

    if (method === "POST" && path === "/api/support/messages") {
      const user = await getAuthUser(req, supabase);
      if (!user) return jsonResponse({ error: "يرجى تسجيل الدخول أولاً." }, 401);
      const isStaff = user.role === "ADMIN" || user.role === "MODERATOR";
      const targetUserId = isStaff && body?.conversationId ? String(body.conversationId).replace(/^conv-/, "") : user.id;
      const { data: existing } = await supabase.from("support_conversations").select("*").eq("user_id", targetUserId).maybeSingle();
      const messages: any[] = Array.isArray(existing?.messages) ? existing.messages : [];
      const msg = {
        id: `msg-${Date.now()}-${randomHex(2)}`,
        conversationId: `conv-${targetUserId}`,
        senderId: user.id,
        senderName: user.name_ar,
        senderRole: user.role,
        type: body?.type || "text",
        text: body?.text || undefined,
        mediaDataUrl: body?.mediaDataUrl || undefined,
        audioDurationSec: body?.audioDurationSec || undefined,
        createdAt: Date.now(),
      };
      messages.push(msg);
      const now = Date.now();
      await supabase.from("support_conversations").upsert(
        {
          user_id: targetUserId,
          user_name_ar: existing?.user_name_ar || user.name_ar,
          user_email: existing?.user_email || user.email,
          unread_admin: isStaff ? 0 : Number(existing?.unread_admin || 0) + 1,
          unread_user: isStaff ? Number(existing?.unread_user || 0) + 1 : 0,
          updated_at: now,
          messages,
        },
        { onConflict: "user_id" }
      );
      return jsonResponse({
        message: msg,
        conversation: {
          id: `conv-${targetUserId}`,
          userId: targetUserId,
          userName: existing?.user_name_ar || user.name_ar,
          userEmail: existing?.user_email || user.email,
          status: "OPEN",
          unreadForAdmin: 0,
          unreadForUser: 0,
          updatedAt: now,
          messages,
        },
      });
    }

    if (path.startsWith("/api/support/admin/")) {
      return jsonResponse({ ok: true });
    }

    if (path.startsWith("/api/push/")) {
      return jsonResponse({ ok: true, enabled: path.endsWith("subscribe") });
    }

    if (method === "POST" && path === "/api/translate") {
      const targetLang = body?.targetLang === "tr" ? "tr" : "en";
      const texts: string[] = Array.isArray(body?.texts) ? body.texts.slice(0, 30) : [];
      const translations: Record<string, string> = {};
      await Promise.all(
        texts.map(async (src) => {
          try {
            const u = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=ar&tl=${targetLang}&dt=t&q=${encodeURIComponent(src)}`;
            const r = await fetch(u, { signal: AbortSignal.timeout(4000) });
            const d: any = await r.json();
            translations[src] = Array.isArray(d?.[0]) ? d[0].map((c: any) => c?.[0] || "").join("") : src;
          } catch {
            translations[src] = src;
          }
        })
      );
      return jsonResponse({ targetLang, translations });
    }

    return jsonResponse({ error: `Route not found: ${method} ${path}` }, 404);
  } catch (err: any) {
    return jsonResponse({ error: err?.message || "Internal Server Error" }, 500);
  }
});
