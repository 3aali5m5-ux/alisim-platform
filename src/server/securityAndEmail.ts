import crypto from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function escapeHtml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function generateBase32Secret(byteLength = 20): string {
  const buf = crypto.randomBytes(byteLength);
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32(base32Raw: string): Buffer {
  const clean = String(base32Raw || '')
    .toUpperCase()
    .replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpForCounter(secretBase32: string, counter: number, digits = 6): string {
  const key = decodeBase32(secretBase32);
  const counterBuf = Buffer.alloc(8);
  const hi = Math.floor(counter / 0x100000000);
  const lo = counter >>> 0;
  counterBuf.writeUInt32BE(hi, 0);
  counterBuf.writeUInt32BE(lo, 4);
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  const mod = 10 ** digits;
  return String(binary % mod).padStart(digits, '0');
}

export function verifyTotpCode(
  secretBase32: string,
  inputCode: string,
  windowSteps = 1,
  lastUsedStep?: number
): { valid: boolean; matchedStep?: number } {
  const clean = String(inputCode || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) return { valid: false };
  const currentStep = Math.floor(Date.now() / 30000);
  const inputBuf = Buffer.from(clean, 'utf8');

  for (let offset = -windowSteps; offset <= windowSteps; offset++) {
    const step = currentStep + offset;
    if (typeof lastUsedStep === 'number' && step <= lastUsedStep) continue;
    const expected = generateTotpForCounter(secretBase32, step, 6);
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (expectedBuf.length === inputBuf.length && crypto.timingSafeEqual(inputBuf, expectedBuf)) {
      return { valid: true, matchedStep: step };
    }
  }
  return { valid: false };
}

export function buildTotpOtpAuthUrl(email: string, secretBase32: string, issuer = 'alisim'): string {
  const cleanIssuer = String(issuer || 'alisim').trim() || 'alisim';
  const label = encodeURIComponent(`${cleanIssuer}:${email}`);
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secretBase32)}&issuer=${encodeURIComponent(cleanIssuer)}&algorithm=SHA1&digits=6&period=30`;
}

export function generateRecoveryCodes(count = 8): { plain: string[]; hashes: string[] } {
  const plain: string[] = [];
  const hashes: string[] = [];
  for (let i = 0; i < count; i++) {
    const partA = crypto.randomBytes(2).toString('hex').toUpperCase();
    const partB = crypto.randomBytes(2).toString('hex').toUpperCase();
    const code = `${partA}-${partB}`;
    plain.push(code);
    hashes.push(hashNormalizedToken(code));
  }
  return { plain, hashes };
}

export function hashNormalizedToken(value: string): string {
  const norm = String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return crypto.createHash('sha256').update(norm).digest('hex');
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

export function constantTimeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  return bufA.length > 0 && bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export interface EmailDeliveryConfig {
  provider: 'resend' | 'brevo' | 'none';
  apiKey: string;
  fromEmail: string;
  fromName: string;
}

export function buildVerificationEmailHtml(params: {
  platformName: string;
  recipientName: string;
  code: string;
  expiresMinutes?: number;
  purposeTitle?: string;
}): string {
  const safeBrand = escapeHtml(params.platformName || 'alisim');
  const safeName = escapeHtml(params.recipientName || 'عميلنا العزيز');
  const safeCode = escapeHtml(params.code);
  const mins = params.expiresMinutes || 15;
  const safePurpose = escapeHtml(params.purposeTitle || 'تأكيد البريد الإلكتروني لحسابك');
  const year = new Date().getFullYear();

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safePurpose} — ${safeBrand}</title>
</head>
<body style="margin:0;padding:0;background-color:#060A14;font-family:'Segoe UI',Tahoma,Arial,sans-serif;color:#E2E8F0;direction:rtl;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#060A14;padding:28px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#0D1322;border-radius:20px;border:1px solid #1E293B;overflow:hidden;box-shadow:0 20px 50px rgba(0,0,0,0.45);">
          <!-- Top Gradient Accent Strip -->
          <tr>
            <td style="height:5px;background:linear-gradient(90deg,#22D3EE 0%,#6366F1 55%,#0EA5E9 100%);font-size:0;line-height:0;">&nbsp;</td>
          </tr>

          <!-- Brand Visual Header Banner -->
          <tr>
            <td style="padding:28px 28px 20px 28px;background:radial-gradient(circle at top left,rgba(34,211,238,0.16),transparent 60%),linear-gradient(180deg,#111A2E 0%,#0D1322 100%);border-bottom:1px solid rgba(148,163,184,0.12);">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td align="right" valign="middle">
                    <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                      <tr>
                        <td style="width:48px;height:48px;border-radius:14px;background:linear-gradient(135deg,#0891B2 0%,#4F46E5 100%);text-align:center;vertical-align:middle;box-shadow:0 6px 18px rgba(34,211,238,0.28);">
                          <!-- Lightweight Inline Geometric SIM + Signal Crest -->
                          <span style="display:inline-block;font-size:22px;font-weight:900;color:#FFFFFF;line-height:48px;font-family:monospace;">A</span>
                        </td>
                        <td style="padding-right:14px;">
                          <div style="font-size:20px;font-weight:900;color:#FFFFFF;letter-spacing:0.4px;line-height:1.2;">${safeBrand}</div>
                          <div style="font-size:12px;color:#38BDF8;font-weight:600;margin-top:3px;">الأرقام الافتراضية الفورية وشرائح eSIM العالمية</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="left" valign="middle" style="text-align:left;">
                    <span style="display:inline-block;padding:5px 11px;border-radius:999px;background-color:rgba(34,211,238,0.12);border:1px solid rgba(34,211,238,0.35);color:#67E8F9;font-size:11px;font-weight:700;">تحقق آمن</span>
                  </td>
                </tr>
              </table>

              <!-- Light decorative visual strip representing global SMS/eSIM connectivity -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:18px;background-color:rgba(15,23,42,0.7);border:1px solid rgba(56,189,248,0.2);border-radius:12px;">
                <tr>
                  <td style="padding:10px 14px;text-align:center;font-size:11px;color:#94A3B8;">
                    <span style="color:#38BDF8;font-weight:700;">●</span> تفعيل فوري لـ +200 دولة
                    &nbsp;&nbsp;|&nbsp;&nbsp;
                    <span style="color:#818CF8;font-weight:700;">●</span> شرائح eSIM 5G
                    &nbsp;&nbsp;|&nbsp;&nbsp;
                    <span style="color:#34D399;font-weight:700;">●</span> حماية متقدمة للحساب
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Main Body -->
          <tr>
            <td style="padding:28px;">
              <h1 style="margin:0 0 10px 0;font-size:19px;font-weight:800;color:#FFFFFF;">مرحباً ${safeName} 👋</h1>
              <p style="margin:0 0 22px 0;font-size:14px;line-height:1.8;color:#CBD5E1;">
                شكراً لانضمامك إلى <strong style="color:#FFFFFF;">${safeBrand}</strong>. لإتمام <strong style="color:#67E8F9;">${safePurpose}</strong> وتأمين محفظتك وأرقامك الافتراضية، يرجى إدخال رمز التحقق المكوّن من 6 أرقام أدناه داخل الموقع:
              </p>

              <!-- 6-Digit Verification Code Box -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 22px 0;">
                <tr>
                  <td align="center" style="padding:22px 16px;background:linear-gradient(135deg,rgba(8,145,178,0.16) 0%,rgba(79,70,229,0.16) 100%);border:1.5px solid rgba(34,211,238,0.45);border-radius:16px;">
                    <div style="font-size:11px;font-weight:700;color:#94A3B8;margin-bottom:8px;letter-spacing:0.5px;">رمز التحقق الخاص بك</div>
                    <div dir="ltr" style="font-family:'JetBrains Mono','Courier New',monospace;font-size:34px;font-weight:900;letter-spacing:10px;color:#FFFFFF;padding-left:10px;line-height:1.2;">${safeCode}</div>
                    <div style="font-size:11px;color:#38BDF8;margin-top:10px;font-weight:600;">صالح للاستخدام لمرة واحدة خلال ${mins} دقيقة</div>
                  </td>
                </tr>
              </table>

              <!-- Security Tip Box -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:rgba(245,158,11,0.08);border:1px solid rgba(245,158,11,0.28);border-radius:12px;">
                <tr>
                  <td style="padding:12px 16px;font-size:12px;line-height:1.7;color:#FDE68A;">
                    <strong>ملاحظة أمنية:</strong> لا تشارك هذا الرمز مع أي شخص تحت أي ظرف، ولن يطلب منك فريق ${safeBrand} هذا الرمز أبداً. إذا لم تقم أنت بهذا الطلب، يمكنك تجاهل هذه الرسالة بأمان.
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:18px 28px;background-color:#080C17;border-top:1px solid rgba(148,163,184,0.1);text-align:center;">
              <div style="font-size:12px;font-weight:700;color:#94A3B8;margin-bottom:4px;">${safeBrand} — منصة الأرقام الافتراضية وشرائح eSIM</div>
              <div style="font-size:11px;color:#64748B;">© ${year} ${safeBrand}. جميع الحقوق محفوظة. رسالة آلية — يرجى عدم الرد عليها.</div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export async function sendPlatformEmail(
  cfg: EmailDeliveryConfig,
  payload: { to: string; recipientName?: string; subject: string; html: string }
): Promise<{ sent: boolean; provider: string; error?: string }> {
  const to = String(payload.to || '').trim();
  const apiKey = String(cfg.apiKey || '').trim();
  const fromEmail = String(cfg.fromEmail || '').trim();
  const fromName = String(cfg.fromName || 'alisim').trim() || 'alisim';

  if (!apiKey || cfg.provider === 'none') {
    return {
      sent: false,
      provider: 'none',
      error: 'لم يتم ربط مزود إرسال البريد الإلكتروني (Resend أو Brevo) في إعدادات لوحة التحكم بعد.',
    };
  }

  try {
    if (cfg.provider === 'resend') {
      const sender = fromEmail
        ? `${fromName} <${fromEmail}>`
        : `${fromName} <onboarding@resend.dev>`;
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: sender,
          to: [to],
          subject: payload.subject,
          html: payload.html,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        return { sent: false, provider: 'resend', error: `Resend (${resp.status}): ${errText.slice(0, 140)}` };
      }
      return { sent: true, provider: 'resend' };
    }

    if (cfg.provider === 'brevo') {
      if (!fromEmail) {
        return { sent: false, provider: 'brevo', error: 'يرجى تحديد بريد المرسل المعتمد في إعدادات Brevo.' };
      }
      const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          sender: { name: fromName, email: fromEmail },
          to: [{ email: to, name: payload.recipientName || to }],
          subject: payload.subject,
          htmlContent: payload.html,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        return { sent: false, provider: 'brevo', error: `Brevo (${resp.status}): ${errText.slice(0, 140)}` };
      }
      return { sent: true, provider: 'brevo' };
    }

    return { sent: false, provider: cfg.provider, error: 'مزود البريد غير مدعوم.' };
  } catch (err: any) {
    return { sent: false, provider: cfg.provider, error: err?.message || 'تعذر الاتصال بمزود البريد.' };
  }
}
