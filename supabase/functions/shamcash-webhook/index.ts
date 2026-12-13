import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";

/**
 * Supabase Edge Function: shamcash-webhook
 * Receives Android notification relays (MacroDroid) for ShamCash transfers,
 * authenticates strictly via x-webhook-secret header or ?secret= query param,
 * tolerates multi-line MacroDroid JSON, URL-encoded forms, and plain-text payloads,
 * parses Arabic/English notification text or structured JSON fields,
 * logs sanitized diagnostic attempts for the Admin Dashboard,
 * and atomically matches pending top-ups or saves unclaimed transfers with UNIQUE(transaction_id).
 */

const MAX_BODY_BYTES = 16 * 1024; // 16 KB safety cap

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function timingSafeEqualString(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}

/**
 * Strip invisible BiDi/RTL/LTR/zero-width marks (common in Arabic Android notifications)
 * and convert Arabic-Indic (٠-٩) / Persian (۰-۹) digits to ASCII 0-9.
 */
function normalizeDigits(input: string): string {
  const stripped = input.replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, "");
  const arabicIndic = "٠١٢٣٤٥٦٧٨٩";
  const persian = "۰۱۲۳۴۵۶۷۸۹";
  let out = "";
  for (const ch of stripped) {
    const idxAr = arabicIndic.indexOf(ch);
    if (idxAr !== -1) {
      out += String(idxAr);
      continue;
    }
    const idxFa = persian.indexOf(ch);
    if (idxFa !== -1) {
      out += String(idxFa);
      continue;
    }
    if (ch === "٫") {
      out += ".";
      continue;
    }
    if (ch === "٬") {
      out += ",";
      continue;
    }
    out += ch;
  }
  // Convert Arabic comma between digits (e.g. 0،30 or 150،000) to standard comma
  return out.replace(/(\d)،(\d)/g, "$1,$2");
}

function parseNumericAmount(rawNum: string): number | null {
  const cleaned = rawNum.trim().replace(/\s+/g, "");
  if (!cleaned) return null;

  // Handle thousands separators like 150,000 or 150,000.50
  let normalized = cleaned;
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
    normalized = cleaned.replace(/,/g, "");
  } else if (/^\d+,\d{1,2}$/.test(cleaned)) {
    // Decimal comma (e.g., 25,50 or 0,30)
    normalized = cleaned.replace(",", ".");
  } else {
    normalized = cleaned.replace(/,/g, "");
  }

  const val = Number(normalized);
  if (!Number.isFinite(val) || val <= 0 || val > 100_000_000) return null;
  return val;
}

function detectCurrency(raw: string): "USD" | "SYP" | "TRY" {
  const text = raw.toUpperCase();
  if (
    /SYP|ل\.?\s*س\.?|ليرة\s*سوري|ليره\s*سوري|سوري/i.test(raw) ||
    text.includes("SYP")
  ) {
    return "SYP";
  }
  if (
    /TRY|TL|₺|ل\.?\s*ت\.?|ليرة\s*تركي|ليره\s*تركي|تركي/i.test(raw) ||
    text.includes("TRY")
  ) {
    return "TRY";
  }
  return "USD";
}

function isLikelyOutgoingOrNonCreditNotification(text: string): boolean {
  if (/(تم\s+استلام|استلمت|حوالة\s+واردة|حواله\s+وارده|وصلتك|تم\s+إيداع|تم\s+ايداع|received\s+)/i.test(text)) {
    return false;
  }
  return /(تم\s+إرسال\s+حوالة|تم\s+ارسال\s+حوالة|قمت\s+بتحويل|رمز\s+التحقق|كود\s+التحقق|OTP\s+code|you\s+sent\s+)/i.test(
    text,
  );
}

/**
 * Tolerant parser for MacroDroid HTTP POST bodies:
 * 1. Standard JSON object
 * 2. Broken MacroDroid JSON with literal newlines/tabs inside [notification]
 * 3. application/x-www-form-urlencoded (key=value&...)
 * 4. Raw plain-text notification fallback ({ raw_text: bodyText })
 */
function parseMacroDroidBody(bodyText: string, contentType: string): Record<string, unknown> {
  const trimmed = bodyText.trim();
  if (!trimmed) return {};

  // 1. Strict JSON
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // continue to tolerant fallbacks
  }

  // 2. Sanitize unescaped control characters inside MacroDroid JSON templates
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
      // continue
    }
  }

  // 3. Form URL-encoded fallback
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
      // continue
    }
  }

  // 4. Plain-text / broken-quote JSON fallback: pass raw text directly to parser
  return { raw_text: trimmed };
}

interface ParsedShamCashTransfer {
  transactionId: string;
  amount: number;
  currency: "USD" | "SYP" | "TRY";
  rawText: string;
  sourceApp: string;
  matchMode: "TX_ID" | "AMOUNT_ONLY";
}

function firstNonEmptyString(payload: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const v = payload[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "";
}

function parseShamCashPayload(payload: Record<string, unknown>): {
  ok: true;
  data: ParsedShamCashTransfer;
} | {
  ok: false;
  code: string;
  error: string;
  rawText: string;
} {
  const title = firstNonEmptyString(payload, ["title", "not_title", "subject", "header"]);
  const rawInput = firstNonEmptyString(payload, [
    "raw_text",
    "text",
    "message",
    "body",
    "notification",
    "not_text",
    "content",
  ]);
  const sourceApp =
    firstNonEmptyString(payload, ["app_name", "sourceApp", "source_app", "app"]).slice(0, 120) ||
    "MacroDroid";

  const combinedRaw = [title, rawInput].filter(Boolean).join(" | ").slice(0, 2000);
  const normText = normalizeDigits(combinedRaw);

  // 1. Direct structured fields (highest priority if provided)
  let txId = normalizeDigits(
    firstNonEmptyString(payload, ["transaction_id", "reference_id", "referenceId", "tx_id", "txId"]),
  ).trim();

  let amount: number | null = null;
  if (typeof payload.amount === "number" && Number.isFinite(payload.amount) && payload.amount > 0) {
    amount = payload.amount;
  } else if (typeof payload.amount === "string" && payload.amount.trim()) {
    amount = parseNumericAmount(normalizeDigits(payload.amount));
  }

  let currency: "USD" | "SYP" | "TRY" =
    typeof payload.currency === "string" && payload.currency.trim()
      ? detectCurrency(payload.currency)
      : detectCurrency(normText);

  // If raw_text clearly indicates an outgoing transfer or OTP code (and no explicit structured fields), ignore safely
  if (!txId && amount === null && normText && isLikelyOutgoingOrNonCreditNotification(normText)) {
    return {
      ok: false,
      code: "IGNORED_NON_CREDIT_NOTIFICATION",
      error: "Notification is outgoing or non-transfer (OTP/promo); ignored.",
      rawText: combinedRaw,
    };
  }

  // 2. Extract Transaction ID from Arabic/English notification text if not supplied directly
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

  // 3. Extract Amount (+ inline currency) from Arabic/English notification text if not supplied directly
  if (amount === null && normText) {
    const amountPatterns: RegExp[] = [
      // e.g. "0.30 USD", "150,000 ل.س", "50 دولار أمريكي", "500 ليرة تركية"
      /(\d[\d,]*(?:\.\d{1,4})?)\s*(USD|USDT|\$|دولار(?:\s*أمريكي|\s*امريكي)?|د\.?\s*أ|SYP|ل\.?\s*س\.?|ليرة\s*سوري(?:ة|ه)?|ليره\s*سوري(?:ة|ه)?|TRY|TL|₺|ل\.?\s*ت\.?|ليرة\s*تركي(?:ة|ه)?)/i,
      // e.g. "$0.30" or "USD 0.30"
      /(USD|USDT|\$|SYP|TRY|TL|₺)\s*(\d[\d,]*(?:\.\d{1,4})?)/i,
      // e.g. "المبلغ: 0.30" or "بمبلغ 25.50" or "بقيمة 100"
      /(?:المبلغ|بمبلغ|بقيمة|مبلغ|قيمة|amount|received|استلام|استلمت|تحويل)\s*[:：]?\s*(?:USD|USDT|\$|SYP|TRY|TL|₺)?\s*(\d[\d,]*(?:\.\d{1,4})?)/i,
    ];

    for (const pattern of amountPatterns) {
      const m = normText.match(pattern);
      if (!m) continue;
      const numCandidate = /^\d/.test(m[1]) ? m[1] : m[2];
      const currCandidate = /^\d/.test(m[1]) ? m[2] : m[1];
      const parsed = numCandidate ? parseNumericAmount(numCandidate) : null;
      if (parsed !== null) {
        if (txId && numCandidate.replace(/,/g, "") === txId.replace(/[^0-9]/g, "")) {
          continue;
        }
        amount = parsed;
        if (currCandidate) {
          currency = detectCurrency(currCandidate);
        }
        break;
      }
    }
  }

  // Fallback for Transaction ID if text has a standalone 6+ digit numeric code distinct from amount
  if (!txId && normText) {
    const amountDigits = amount !== null ? String(Math.trunc(amount)) : "";
    const candidates = normText.match(/\b[A-Z]{0,4}\d{6,20}\b/gi) || [];
    for (const c of candidates) {
      const clean = c.trim();
      if (clean !== amountDigits && !/^09\d{8}$/.test(clean) && !/^9639\d{8}$/.test(clean)) {
        txId = clean;
        break;
      }
    }
  }

  // Final validation
  let normalizedTxId = txId.toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  let matchMode: "TX_ID" | "AMOUNT_ONLY" = "TX_ID";

  if (amount === null || !Number.isFinite(amount) || amount <= 0) {
    return {
      ok: false,
      code: "MISSING_AMOUNT",
      error: "Could not extract a valid positive amount from payload or raw_text.",
      rawText: combinedRaw,
    };
  }

  // ShamCash Android push notifications often omit the transaction ID and show only:
  // "لقد وصلتك حوالة جديدة | تم استلام حوالة بقيمة 0.1 دولار"
  const looksLikeIncomingCredit =
    /(وصلتك\s*حوالة|وصلتك\s*حواله|حوالة\s*جديدة|حواله\s*جديده|تم\s*استلام|استلمت|حوالة\s*واردة|حواله\s*وارده|تم\s*إيداع|تم\s*ايداع|received\s+)/i.test(
      normText,
    );

  if (!normalizedTxId || normalizedTxId.length < 4 || normalizedTxId.length > 64) {
    if (looksLikeIncomingCredit) {
      const amtTag = String(amount).replace(/[^0-9]/g, "") || "0";
      const epochSec = Math.floor(Date.now() / 1000);
      const randHex = Math.random().toString(16).slice(2, 6).toUpperCase();
      normalizedTxId = `AMT${currency}${amtTag}T${epochSec}${randHex}`.slice(0, 60);
      matchMode = "AMOUNT_ONLY";
    } else {
      return {
        ok: false,
        code: "MISSING_TRANSACTION_ID",
        error: "Could not extract a valid transaction_id from payload or raw_text.",
        rawText: combinedRaw,
      };
    }
  }

  return {
    ok: true,
    data: {
      transactionId: normalizedTxId,
      amount,
      currency,
      rawText: combinedRaw,
      sourceApp: matchMode === "AMOUNT_ONLY" ? `${sourceApp} (Amount-Only)` : sourceApp,
      matchMode,
    },
  };
}

async function appendWebhookDebugLog(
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
  },
): Promise<void> {
  try {
    const { data: existingRow } = await supabase
      .from("platform_kv_store")
      .select("value")
      .eq("key", "shamcash_webhook_debug_log")
      .maybeSingle();
    const existing = Array.isArray(existingRow?.value) ? existingRow.value : [];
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
    const nextList = [nextEntry, ...existing].slice(0, 25);
    await supabase
      .from("platform_kv_store")
      .upsert(
        { key: "shamcash_webhook_debug_log", value: nextList, updated_at: new Date().toISOString() },
        { onConflict: "key" },
      );
  } catch {
    // Never fail webhook handling due to diagnostic logging
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  // Reject non-POST requests (MacroDroid uses HTTP POST)
  if (req.method !== "POST") {
    return jsonResponse({ ok: false, error: "Method Not Allowed. Use POST." }, 405);
  }

  // 1. Setup Supabase client first so we can read KV secret & store diagnostics
  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.trim();
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim();
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse(
      { ok: false, error: "Supabase service credentials are missing in Edge Function env." },
      503,
    );
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const url = new URL(req.url);
  const contentType = req.headers.get("content-type") || "";

  // Read effective secret: Admin-configured KV secret overrides env fallback so rotation in Admin Panel works immediately
  let expectedSecret = "";
  const { data: kvSec } = await supabase
    .from("platform_kv_store")
    .select("value")
    .eq("key", "shamcash_webhook_secret_cfg")
    .maybeSingle();
  if (typeof kvSec?.value === "string" && kvSec.value.trim()) {
    expectedSecret = kvSec.value.trim();
  } else {
    expectedSecret = Deno.env.get("SHAMCASH_WEBHOOK_SECRET")?.trim() || "";
  }

  if (!expectedSecret) {
    await appendWebhookDebugLog(supabase, {
      endpoint: "shamcash-webhook",
      status: 503,
      outcome: "SECRET_NOT_CONFIGURED",
      contentType,
      detail: "SHAMCASH_WEBHOOK_SECRET is not configured on the server.",
    });
    return jsonResponse(
      { ok: false, error: "SHAMCASH_WEBHOOK_SECRET is not configured on the server." },
      503,
    );
  }

  const providedSecret = (
    req.headers.get("x-webhook-secret") ||
    url.searchParams.get("secret") ||
    ""
  ).trim();

  if (!providedSecret || !timingSafeEqualString(providedSecret, expectedSecret)) {
    await appendWebhookDebugLog(supabase, {
      endpoint: "shamcash-webhook",
      status: 401,
      outcome: "UNAUTHORIZED",
      contentType,
      detail: providedSecret
        ? "مفتاح x-webhook-secret المرسل من MacroDroid لا يطابق المفتاح المحفوظ على الخادم."
        : "لم يتم إرسال هيدر x-webhook-secret أو معامل ?secret=.",
    });
    return jsonResponse({ ok: false, error: "Unauthorized: invalid x-webhook-secret." }, 401);
  }

  // 2. Guard payload size and parse body tolerantly (JSON, multi-line MacroDroid JSON, form-urlencoded, or plain text)
  const contentLength = Number(req.headers.get("content-length") || "0");
  if (contentLength > MAX_BODY_BYTES) {
    await appendWebhookDebugLog(supabase, {
      endpoint: "shamcash-webhook",
      status: 413,
      outcome: "PAYLOAD_TOO_LARGE",
      contentType,
      detail: "Payload exceeds 16KB limit.",
    });
    return jsonResponse({ ok: false, error: "Payload too large." }, 413);
  }

  let bodyText = "";
  try {
    bodyText = await req.text();
  } catch {
    await appendWebhookDebugLog(supabase, {
      endpoint: "shamcash-webhook",
      status: 400,
      outcome: "BODY_READ_FAILED",
      contentType,
      detail: "Failed to read request body.",
    });
    return jsonResponse({ ok: false, error: "Failed to read request body." }, 400);
  }

  if (new TextEncoder().encode(bodyText).length > MAX_BODY_BYTES) {
    await appendWebhookDebugLog(supabase, {
      endpoint: "shamcash-webhook",
      status: 413,
      outcome: "PAYLOAD_TOO_LARGE",
      contentType,
      detail: "Payload exceeds 16KB limit.",
    });
    return jsonResponse({ ok: false, error: "Payload exceeds 16KB limit." }, 413);
  }

  const payload = parseMacroDroidBody(bodyText, contentType);

  // 3. Extract transaction_id & amount from structured fields or raw_text
  const parsed = parseShamCashPayload(payload);
  if (!parsed.ok) {
    const statusCode = parsed.code === "IGNORED_NON_CREDIT_NOTIFICATION" ? 202 : 422;
    await appendWebhookDebugLog(supabase, {
      endpoint: "shamcash-webhook",
      status: statusCode,
      outcome: parsed.code,
      contentType,
      rawPreview: parsed.rawText || bodyText,
      detail: parsed.error,
    });
    return jsonResponse({ ok: false, code: parsed.code, error: parsed.error }, statusCode);
  }

  // 4. Execute atomic PostgreSQL RPC using SUPABASE_SERVICE_ROLE_KEY
  const { data, error } = await supabase.rpc("process_shamcash_webhook", {
    p_transaction_id: parsed.data.transactionId,
    p_amount: parsed.data.amount,
    p_currency: parsed.data.currency,
    p_raw_text: parsed.data.rawText,
    p_source_app: parsed.data.sourceApp,
  });

  if (error) {
    console.error("[shamcash-webhook] RPC error:", error.message);
    await appendWebhookDebugLog(supabase, {
      endpoint: "shamcash-webhook",
      status: 500,
      outcome: "RPC_ERROR",
      contentType,
      rawPreview: parsed.data.rawText,
      parsedTxId: parsed.data.transactionId,
      parsedAmount: parsed.data.amount,
      parsedCurrency: parsed.data.currency,
      detail: error.message,
    });
    return jsonResponse(
      { ok: false, error: "Database error while processing transfer." },
      500,
    );
  }

  const result = (data ?? {}) as Record<string, unknown>;
  if (result.outcome === "DUPLICATE") {
    await appendWebhookDebugLog(supabase, {
      endpoint: "shamcash-webhook",
      status: 409,
      outcome: "DUPLICATE",
      contentType,
      rawPreview: parsed.data.rawText,
      parsedTxId: parsed.data.transactionId,
      parsedAmount: parsed.data.amount,
      parsedCurrency: parsed.data.currency,
      detail: "Duplicate transaction_id rejected.",
    });
    return jsonResponse(
      {
        ok: false,
        outcome: "DUPLICATE",
        transaction_id: parsed.data.transactionId,
        message: "Duplicate transaction_id rejected.",
      },
      409,
    );
  }

  if (result.outcome === "MATCHED_AND_CREDITED" && typeof result.user_id === "string" && result.user_id) {
    const uid = result.user_id;
    const newBal = Number(Number(result.new_balance_usd || 0).toFixed(2));
    const eqUsd = Number(Number(result.equivalent_usd || 0).toFixed(2));
    const notifKey = `user_notifications::${uid}`;
    const { data: kvRow } = await supabase
      .from("platform_kv_store")
      .select("value")
      .eq("key", notifKey)
      .maybeSingle();
    const existingList = Array.isArray(kvRow?.value) ? kvRow.value : [];
    const nextList = [
      {
        id: `ntf-${Date.now().toString(36)}`,
        category: "wallet",
        titleAr: `تم شحن رصيدك تلقائياً عبر شام كاش (+$${eqUsd.toFixed(2)})`,
        bodyAr: `تمت مطابقة الحوالة #${parsed.data.transactionId} تلقائياً وإضافة الرصيد لمحفظتك فوراً.`,
        createdAt: Date.now(),
        isRead: false,
      },
      ...existingList,
    ].slice(0, 80);

    await Promise.all([
      supabase.from("auth_users").update({ balance_usd: newBal }).eq("id", uid),
      supabase
        .from("platform_kv_store")
        .upsert({ key: notifKey, value: nextList, updated_at: new Date().toISOString() }, { onConflict: "key" }),
    ]);
  }

  await appendWebhookDebugLog(supabase, {
    endpoint: "shamcash-webhook",
    status: 200,
    outcome: String(result.outcome || "OK"),
    contentType,
    rawPreview: parsed.data.rawText,
    parsedTxId: String(result.transaction_id || parsed.data.transactionId),
    parsedAmount: parsed.data.amount,
    parsedCurrency: parsed.data.currency,
    detail:
      result.outcome === "MATCHED_AND_CREDITED"
        ? `تمت المطابقة والشحن تلقائياً (${parsed.data.matchMode === "AMOUNT_ONLY" ? "مطابقة المبلغ الدقيق" : "رقم العملية"}) للطلب ${String(result.topup_id || "")}`
        : result.outcome === "SAVED_UNCLAIMED_AMBIGUOUS"
        ? `وُجد أكثر من طلب معلّق بنفس المبلغ تماماً (${String(result.pending_matches || 2)}) — تُركت الحوالة للمراجعة اليدوية الآمنة.`
        : result.outcome === "SAVED_UNCLAIMED_AMOUNT_MISMATCH"
        ? `رقم الحوالة مطابق لكن المبلغ مختلف (الوارد $${String(result.incoming_usd || "")} مقابل المطلوب $${String(result.requested_usd || "")})`
        : parsed.data.matchMode === "AMOUNT_ONLY"
        ? "تم حفظ إشعار المبلغ بانتظار تقديم طلب الشحن بنفس المبلغ خلال 15 دقيقة."
        : "تم حفظ الحوالة بانتظار إدخال العميل لرقم العملية.",
  });

  return jsonResponse({
    ok: true,
    ...result,
  }, 200);
});
