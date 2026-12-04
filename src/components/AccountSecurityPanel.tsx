import React, { useState, useEffect, useCallback } from 'react';
import QRCode from 'qrcode';
import {
  ShieldCheck,
  ShieldAlert,
  Mail,
  KeyRound,
  Copy,
  Check,
  RefreshCw,
  Lock,
  CheckCircle2,
  AlertCircle,
  Smartphone,
  Send,
} from 'lucide-react';
import { AppLanguage, ManagedUserAccount } from '../types';

interface AccountSecurityPanelProps {
  lang?: AppLanguage;
  authToken: string;
  user: ManagedUserAccount;
  onSecurityUpdated: (patch: { emailVerified?: boolean; twoFactorEnabled?: boolean }) => void;
  onNotify?: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export const AccountSecurityPanel: React.FC<AccountSecurityPanelProps> = ({
  lang = 'ar',
  authToken,
  user,
  onSecurityUpdated,
  onNotify,
}) => {
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [emailVerified, setEmailVerified] = useState<boolean>(Boolean(user.emailVerified));
  const [twoFactorEnabled, setTwoFactorEnabled] = useState<boolean>(Boolean(user.twoFactorEnabled));
  const [backupCodesRemaining, setBackupCodesRemaining] = useState<number>(0);

  // Email OTP state
  const [sendingEmailCode, setSendingEmailCode] = useState(false);
  const [emailCodeSent, setEmailCodeSent] = useState(false);
  const [emailCooldownSec, setEmailCooldownSec] = useState(0);
  const [emailOtpInput, setEmailOtpInput] = useState('');
  const [verifyingEmail, setVerifyingEmail] = useState(false);
  const [emailMessage, setEmailMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // 2FA setup / disable state
  const [setupLoading, setSetupLoading] = useState(false);
  const [setupSecret, setSetupSecret] = useState<string>('');
  const [setupQrDataUrl, setSetupQrDataUrl] = useState<string>('');
  const [totpConfirmInput, setTotpConfirmInput] = useState('');
  const [enabling2fa, setEnabling2fa] = useState(false);
  const [generatedBackupCodes, setGeneratedBackupCodes] = useState<string[]>([]);
  const [showDisableForm, setShowDisableForm] = useState(false);
  const [disableCodeInput, setDisableCodeInput] = useState('');
  const [disabling2fa, setDisabling2fa] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [copiedBackups, setCopiedBackups] = useState(false);
  const [twoFaMessage, setTwoFaMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadSecurityStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const res = await fetch('/api/auth/security/status', {
        headers: { Authorization: `Bearer ${authToken}` },
        credentials: 'include',
      });
      if (res.ok) {
        const d = await res.json();
        setEmailVerified(Boolean(d.emailVerified));
        setTwoFactorEnabled(Boolean(d.twoFactorEnabled));
        setBackupCodesRemaining(Number(d.backupCodesRemaining || 0));
        onSecurityUpdated({
          emailVerified: Boolean(d.emailVerified),
          twoFactorEnabled: Boolean(d.twoFactorEnabled),
        });
      }
    } catch {
      // keep local state
    } finally {
      setLoadingStatus(false);
    }
  }, [authToken, onSecurityUpdated]);

  useEffect(() => {
    void loadSecurityStatus();
  }, [loadSecurityStatus]);

  useEffect(() => {
    if (emailCooldownSec <= 0) return;
    const t = setInterval(() => {
      setEmailCooldownSec((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(t);
  }, [emailCooldownSec]);

  const handleSendEmailCode = async () => {
    setEmailMessage(null);
    setSendingEmailCode(true);
    try {
      const res = await fetch('/api/auth/email/send-code', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        credentials: 'include',
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setEmailMessage({ type: 'err', text: data.error || 'تعذر إرسال رمز التأكيد حالياً.' });
        if (typeof data.retryAfterSec === 'number') setEmailCooldownSec(data.retryAfterSec);
        return;
      }
      setEmailCodeSent(true);
      setEmailCooldownSec(60);
      setEmailMessage({
        type: data.sent ? 'ok' : 'err',
        text:
          data.message ||
          (data.sent
            ? 'تم إرسال رمز التأكيد (6 أرقام) إلى بريدك الإلكتروني بنجاح! تفقد البريد الوارد أو الرسائل غير المرغوبة.'
            : 'تم إنشاء الرمز لكن مزود البريد غير مضبوط في لوحة التحكم بعد.'),
      });
      if (data.sent && onNotify) {
        onNotify('success', 'تم إرسال رمز التحقق إلى بريدك الإلكتروني.');
      }
    } catch {
      setEmailMessage({ type: 'err', text: 'تعذر الاتصال بالخادم.' });
    } finally {
      setSendingEmailCode(false);
    }
  };

  const handleVerifyEmailCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmailMessage(null);
    setVerifyingEmail(true);
    try {
      const res = await fetch('/api/auth/email/verify-code', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        credentials: 'include',
        body: JSON.stringify({ code: emailOtpInput.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setEmailMessage({ type: 'err', text: data.error || 'رمز التحقق غير صحيح أو منتهي الصلاحية.' });
        return;
      }
      setEmailVerified(true);
      setEmailOtpInput('');
      setEmailMessage({ type: 'ok', text: data.message || 'تم توثيق بريدك الإلكتروني بنجاح!' });
      onSecurityUpdated({ emailVerified: true });
      if (onNotify) onNotify('success', 'تم تأكيد بريدك الإلكتروني بنجاح!');
    } catch {
      setEmailMessage({ type: 'err', text: 'تعذر الاتصال بالخادم.' });
    } finally {
      setVerifyingEmail(false);
    }
  };

  const handleStart2faSetup = async () => {
    setTwoFaMessage(null);
    setGeneratedBackupCodes([]);
    setSetupLoading(true);
    try {
      const res = await fetch('/api/auth/2fa/setup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        credentials: 'include',
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.secret || !data.otpauthUrl) {
        setTwoFaMessage({ type: 'err', text: data.error || 'تعذر تهيئة المصادقة الثنائية.' });
        return;
      }
      setSetupSecret(data.secret);
      const qrUrl = await QRCode.toDataURL(data.otpauthUrl, {
        width: 210,
        margin: 2,
        color: { dark: '#0B1120', light: '#FFFFFF' },
      });
      setSetupQrDataUrl(qrUrl);
    } catch {
      setTwoFaMessage({ type: 'err', text: 'تعذر توليد رمز QR للمصادقة الثنائية.' });
    } finally {
      setSetupLoading(false);
    }
  };

  const handleEnable2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setTwoFaMessage(null);
    setEnabling2fa(true);
    try {
      const res = await fetch('/api/auth/2fa/enable', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        credentials: 'include',
        body: JSON.stringify({ code: totpConfirmInput.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setTwoFaMessage({ type: 'err', text: data.error || 'الرمز غير صحيح، تأكد من وقت جهازك وحاول مجدداً.' });
        return;
      }
      setTwoFactorEnabled(true);
      setSetupSecret('');
      setSetupQrDataUrl('');
      setTotpConfirmInput('');
      setGeneratedBackupCodes(Array.isArray(data.backupCodes) ? data.backupCodes : []);
      setBackupCodesRemaining(Array.isArray(data.backupCodes) ? data.backupCodes.length : 8);
      setTwoFaMessage({
        type: 'ok',
        text: 'تم تفعيل المصادقة الثنائية (2FA) بنجاح! احفظ رموز الاسترداد أدناه في مكان آمن.',
      });
      onSecurityUpdated({ twoFactorEnabled: true });
      if (onNotify) onNotify('success', 'تم تفعيل المصادقة الثنائية لحسابك بنجاح!');
    } catch {
      setTwoFaMessage({ type: 'err', text: 'تعذر الاتصال بالخادم.' });
    } finally {
      setEnabling2fa(false);
    }
  };

  const handleDisable2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setTwoFaMessage(null);
    setDisabling2fa(true);
    try {
      const res = await fetch('/api/auth/2fa/disable', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        credentials: 'include',
        body: JSON.stringify({ code: disableCodeInput.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setTwoFaMessage({ type: 'err', text: data.error || 'الرمز غير صحيح.' });
        return;
      }
      setTwoFactorEnabled(false);
      setShowDisableForm(false);
      setDisableCodeInput('');
      setGeneratedBackupCodes([]);
      setBackupCodesRemaining(0);
      setTwoFaMessage({ type: 'ok', text: 'تم إيقاف المصادقة الثنائية بنجاح.' });
      onSecurityUpdated({ twoFactorEnabled: false });
      if (onNotify) onNotify('info', 'تم إيقاف المصادقة الثنائية.');
    } catch {
      setTwoFaMessage({ type: 'err', text: 'تعذر الاتصال بالخادم.' });
    } finally {
      setDisabling2fa(false);
    }
  };

  if (loadingStatus) {
    return (
      <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-400">
        <RefreshCw className="w-4 h-4 animate-spin text-cyan-400" />
        <span>{lang === 'en' ? 'Loading security settings...' : 'جاري تحميل إعدادات الأمان...'}</span>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 1. Email Verification Card */}
      <div className="p-4 rounded-2xl bg-[#070B14] border border-white/10 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                emailVerified
                  ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-400'
                  : 'bg-amber-500/15 border border-amber-500/40 text-amber-300'
              }`}
            >
              <Mail className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-xs font-black text-white flex items-center gap-1.5">
                <span>تأكيد البريد الإلكتروني</span>
                {emailVerified && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
              </h4>
              <p className="text-[11px] font-mono text-slate-400" dir="ltr">
                {user.emailOrPhone}
              </p>
            </div>
          </div>

          <span
            className={`px-2 py-0.5 rounded-lg text-[10px] font-extrabold border shrink-0 ${
              emailVerified
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
            }`}
          >
            {emailVerified ? 'موثّق ✓' : 'غير مؤكد'}
          </span>
        </div>

        {emailMessage && (
          <div
            className={`p-2.5 rounded-xl text-[11px] font-bold flex items-start gap-2 border ${
              emailMessage.type === 'ok'
                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                : 'bg-rose-500/15 border-rose-500/35 text-rose-300'
            }`}
          >
            {emailMessage.type === 'ok' ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            )}
            <span>{emailMessage.text}</span>
          </div>
        )}

        {!emailVerified && (
          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              disabled={sendingEmailCode || emailCooldownSec > 0}
              onClick={handleSendEmailCode}
              className="w-full py-2 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-55 text-white text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer btn-solid-white"
            >
              <Send className="w-3.5 h-3.5" />
              <span>
                {sendingEmailCode
                  ? 'جاري إرسال رمز التحقق...'
                  : emailCooldownSec > 0
                  ? `إعادة الإرسال بعد ${emailCooldownSec} ثانية`
                  : emailCodeSent
                  ? 'إعادة إرسال رمز التأكيد إلى بريدي'
                  : 'إرسال رمز التأكيد (6 أرقام) إلى بريدي'}
              </span>
            </button>

            <form onSubmit={handleVerifyEmailCode} className="flex items-center gap-2">
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={emailOtpInput}
                onChange={(e) => setEmailOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="أدخل الرمز (6 أرقام)"
                className="flex-1 px-3 py-2 text-xs font-mono tracking-widest text-center rounded-xl bg-[#0B101D] border border-white/15 text-white focus:outline-none focus:border-cyan-400 tabular-nums"
                dir="ltr"
              />
              <button
                type="submit"
                disabled={verifyingEmail || emailOtpInput.length !== 6}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer btn-solid-white shrink-0"
              >
                {verifyingEmail ? 'تحقق...' : 'تأكيد'}
              </button>
            </form>
          </div>
        )}
      </div>

      {/* 2. Real TOTP Two-Factor Authentication (2FA) Card */}
      <div className="p-4 rounded-2xl bg-[#070B14] border border-white/10 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                twoFactorEnabled
                  ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-400'
                  : 'bg-cyan-500/15 border border-cyan-500/40 text-cyan-300'
              }`}
            >
              {twoFactorEnabled ? <ShieldCheck className="w-4 h-4" /> : <Smartphone className="w-4 h-4" />}
            </div>
            <div>
              <h4 className="text-xs font-black text-white">المصادقة الثنائية الحقيقية (2FA)</h4>
              <p className="text-[11px] text-slate-400">
                حماية عبر Google Authenticator أو Authy (معيار TOTP)
              </p>
            </div>
          </div>

          <span
            className={`px-2 py-0.5 rounded-lg text-[10px] font-extrabold border shrink-0 ${
              twoFactorEnabled
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-slate-700/60 border-white/10 text-slate-300'
            }`}
          >
            {twoFactorEnabled ? 'مفعّلة ✓' : 'غير مفعّلة'}
          </span>
        </div>

        {twoFaMessage && (
          <div
            className={`p-2.5 rounded-xl text-[11px] font-bold flex items-start gap-2 border ${
              twoFaMessage.type === 'ok'
                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                : 'bg-rose-500/15 border-rose-500/35 text-rose-300'
            }`}
          >
            {twoFaMessage.type === 'ok' ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            ) : (
              <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            )}
            <span>{twoFaMessage.text}</span>
          </div>
        )}

        {/* Newly Generated One-Time Backup Recovery Codes */}
        {generatedBackupCodes.length > 0 && (
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-400/35 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-black text-amber-300">
                رموز الاسترداد الطارئة (تظهر مرة واحدة فقط!)
              </span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(generatedBackupCodes.join('\n')).catch(() => {});
                  setCopiedBackups(true);
                  setTimeout(() => setCopiedBackups(false), 2000);
                }}
                className="px-2 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
              >
                {copiedBackups ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copiedBackups ? 'تم النسخ' : 'نسخ الكل'}</span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5" dir="ltr">
              {generatedBackupCodes.map((code) => (
                <div
                  key={code}
                  className="px-2.5 py-1.5 rounded-lg bg-[#070A12] border border-white/10 font-mono text-xs font-bold text-white text-center tracking-wider"
                >
                  {code}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Setup Flow (when disabled) */}
        {!twoFactorEnabled && !setupSecret && (
          <button
            type="button"
            disabled={setupLoading}
            onClick={handleStart2faSetup}
            className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-l from-indigo-600 to-cyan-600 hover:from-indigo-500 hover:to-cyan-500 disabled:opacity-50 text-white text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer btn-solid-white"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>{setupLoading ? 'جاري تجهيز رمز QR...' : 'تفعيل المصادقة الثنائية الآن'}</span>
          </button>
        )}

        {!twoFactorEnabled && setupSecret && (
          <div className="space-y-3 pt-1 border-t border-white/10">
            <p className="text-[11px] text-slate-300 leading-relaxed">
              1. امسح رمز QR أدناه باستخدام تطبيق <strong>Google Authenticator</strong> أو <strong>Authy</strong>، أو انسخ المفتاح يدوياً.
            </p>

            {setupQrDataUrl && (
              <div className="flex justify-center">
                <div className="p-2.5 rounded-2xl bg-white shadow-lg border border-cyan-400/40">
                  <img
                    src={setupQrDataUrl}
                    alt="2FA QR Code"
                    className="w-44 h-44 object-contain"
                  />
                </div>
              </div>
            )}

            <div className="flex items-center gap-2 p-2.5 rounded-xl bg-[#0B101D] border border-white/10">
              <KeyRound className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <code className="flex-1 text-[11px] font-mono text-cyan-300 break-all" dir="ltr">
                {setupSecret}
              </code>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(setupSecret).catch(() => {});
                  setCopiedSecret(true);
                  setTimeout(() => setCopiedSecret(false), 1800);
                }}
                className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
              >
                {copiedSecret ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                <span>{copiedSecret ? 'نُسخ' : 'نسخ'}</span>
              </button>
            </div>

            <form onSubmit={handleEnable2fa} className="space-y-2">
              <label className="text-[11px] text-slate-300 font-bold block">
                2. أدخل الرمز المكوّن من 6 أرقام الظاهر في تطبيق المصادقة لتأكيد التفعيل:
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={totpConfirmInput}
                  onChange={(e) => setTotpConfirmInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="flex-1 px-3 py-2 text-sm font-mono font-bold tracking-[0.25em] text-center rounded-xl bg-[#0B101D] border border-cyan-500/40 text-white focus:outline-none focus:border-cyan-400 tabular-nums"
                  dir="ltr"
                />
                <button
                  type="submit"
                  disabled={enabling2fa || totpConfirmInput.length !== 6}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-black cursor-pointer btn-solid-white shrink-0"
                >
                  {enabling2fa ? 'تفعيل...' : 'تفعيل 2FA'}
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSetupSecret('');
                  setSetupQrDataUrl('');
                  setTotpConfirmInput('');
                }}
                className="text-[11px] text-slate-400 hover:text-white cursor-pointer"
              >
                إلغاء الإعداد
              </button>
            </form>
          </div>
        )}

        {/* Active 2FA Management (when enabled) */}
        {twoFactorEnabled && (
          <div className="space-y-2.5 pt-1 border-t border-white/10">
            <div className="flex items-center justify-between text-[11px] text-slate-300">
              <span>رموز الاسترداد المتبقية:</span>
              <span className="font-mono font-bold text-cyan-300 tabular-nums">
                {backupCodesRemaining} / 8
              </span>
            </div>

            {!showDisableForm ? (
              <button
                type="button"
                onClick={() => {
                  setShowDisableForm(true);
                  setTwoFaMessage(null);
                }}
                className="w-full py-2 px-3 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-300 text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>تعطيل المصادقة الثنائية</span>
              </button>
            ) : (
              <form onSubmit={handleDisable2fa} className="space-y-2 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30">
                <label className="text-[11px] font-bold text-rose-200 block">
                  أدخل رمز تطبيق المصادقة (6 أرقام) أو رمز استرداد لتأكيد التعطيل:
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    required
                    value={disableCodeInput}
                    onChange={(e) => setDisableCodeInput(e.target.value.trim().toUpperCase())}
                    placeholder="123456 أو A1B2-C3D4"
                    className="flex-1 px-3 py-2 text-xs font-mono text-center rounded-xl bg-[#070A12] border border-white/15 text-white tabular-nums"
                    dir="ltr"
                  />
                  <button
                    type="submit"
                    disabled={disabling2fa || disableCodeInput.length < 6}
                    className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer btn-solid-white shrink-0"
                  >
                    {disabling2fa ? 'جاري...' : 'تعطيل'}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowDisableForm(false);
                    setDisableCodeInput('');
                  }}
                  className="text-[11px] text-slate-400 hover:text-white cursor-pointer"
                >
                  تراجع
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
