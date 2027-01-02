import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Wallet,
  Copy,
  Check,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Clock,
  CreditCard,
  ShieldCheck,
  Sparkles,
  QrCode,
  Zap,
  Upload,
  X,
  Image as ImageIcon,
  ZoomIn,
  FileText,
  Ticket,
  Lock,
  RefreshCw,
  Timer,
  Search,
  Filter,
  XCircle,
} from 'lucide-react';
import {
  PaymentTransaction,
  PlatformSettings,
  SupportedCurrency,
  PaymentGatewayConfig,
  TopUpOrderRequest,
  AppLanguage,
  PaymentGatewayCustomField,
  ManagedUserAccount,
} from '../types';
import {
  formatCurrencyAmount,
  convertCurrencyToUsd,
  ExchangeRatesConfig,
} from '../services/hybridSyncEngine';
import {
  WaitingSignalOrb,
  PaymentMonitorCard,
  IndeterminateScanBar,
} from './LoadingVisuals';
import { t } from '../i18n';
import {
  useAutoTranslateBatch,
  getCleanPaymentMethodName,
} from '../services/dynamicTranslator';
import { AdminPagination } from './AdminPagination';

interface WalletWorkspaceProps {
  lang?: AppLanguage;
  authToken?: string | null;
  authUser?: ManagedUserAccount | null;
  walletUsd: number;
  currency: SupportedCurrency;
  rates: ExchangeRatesConfig;
  settings: PlatformSettings;
  paymentGateways: PaymentGatewayConfig[];
  topUpRequests: TopUpOrderRequest[];
  paymentHistory: PaymentTransaction[];
  onSubmitTopUpRequest: (payload: {
    gateway: PaymentGatewayConfig;
    referenceId: string;
    amountOriginal: number;
    currencyOriginal: SupportedCurrency;
    receiptImageUrl?: string;
    customFieldValues?: Record<string, string>;
  }) => Promise<{
    ok: boolean;
    message: string;
    isAutoVerified?: boolean;
    topUp?: TopUpOrderRequest;
    newBalanceUsd?: number;
  }>;
  onInvoicePaid?: (payload: {
    transaction: PaymentTransaction;
    walletUsd: number;
    message: string;
    pendingReview?: boolean;
  }) => void;
  onRedeemVoucher?: (
    code: string
  ) => Promise<{ ok: boolean; message: string; creditedUsd?: number }>;
  onRequireAuth?: () => void;
  transferMemoTag?: string;
}

const MAX_RECEIPT_RAW_BYTES = 10 * 1024 * 1024; // Allow up to 10MB raw phone photo before client compression
const ALLOWED_IMAGE_MIME = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];

function compressReceiptImageToDataUrl(file: File): Promise<{
  dataUrl: string;
  originalKb: number;
  compressedKb: number;
}> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('READ_FAILED'));
    reader.onload = () => {
      const rawSrc = String(reader.result || '');
      const img = new Image();
      img.onerror = () => reject(new Error('DECODE_FAILED'));
      img.onload = () => {
        const maxDim = 1280;
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (w > maxDim || h > maxDim) {
          const ratio = Math.min(maxDim / w, maxDim / h);
          w = Math.max(1, Math.round(w * ratio));
          h = Math.max(1, Math.round(h * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({
            dataUrl: rawSrc,
            originalKb: Math.max(1, Math.round(file.size / 1024)),
            compressedKb: Math.max(1, Math.round(file.size / 1024)),
          });
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);

        // Try WebP first for smallest footprint, fallback to JPEG
        let compressed = canvas.toDataURL('image/webp', 0.76);
        if (!compressed.startsWith('data:image/webp')) {
          compressed = canvas.toDataURL('image/jpeg', 0.78);
        }
        // If still large (> 650KB base64), compress slightly harder
        if (compressed.length > 900_000) {
          compressed = canvas.toDataURL('image/jpeg', 0.62);
        }
        const approxBytes = Math.round((compressed.length * 3) / 4);
        resolve({
          dataUrl: compressed,
          originalKb: Math.max(1, Math.round(file.size / 1024)),
          compressedKb: Math.max(1, Math.round(approxBytes / 1024)),
        });
      };
      img.src = rawSrc;
    };
    reader.readAsDataURL(file);
  });
}

function getFieldLabel(
  field: PaymentGatewayCustomField,
  lang: AppLanguage,
  translateCms: (text: string | undefined) => string
): string {
  if (lang === 'tr' && field.labelTr) return field.labelTr;
  if (lang === 'en' && field.labelEn) return field.labelEn;
  const raw = field.labelAr || field.labelEn || field.labelTr || '';
  return translateCms(raw);
}

export const WalletWorkspace: React.FC<WalletWorkspaceProps> = ({
  lang = 'ar',
  authToken,
  authUser,
  walletUsd,
  currency,
  rates,
  settings,
  paymentGateways,
  topUpRequests,
  paymentHistory,
  onSubmitTopUpRequest,
  onInvoicePaid,
  onRedeemVoucher,
  onRequireAuth,
  transferMemoTag,
}) => {
  const enabledGateways = useMemo(
    () => paymentGateways.filter((g) => g.isEnabled),
    [paymentGateways]
  );

  // Batch auto-translate all Admin-configured Arabic gateway strings, instructions, custom fields & history
  const textsToTranslate = useMemo(() => {
    const list: (string | undefined)[] = [];
    for (const gw of enabledGateways) {
      list.push(gw.nameAr, gw.instructionsAr, gw.accountHolder);
      for (const f of gw.customFields || []) {
        list.push(f.labelAr, f.placeholder);
      }
    }
    for (const r of topUpRequests.slice(0, 15)) {
      list.push(r.gatewayNameAr, r.rejectionReason);
    }
    for (const p of paymentHistory.slice(0, 15)) {
      list.push(p.gatewayLabelAr);
    }
    return list;
  }, [enabledGateways, topUpRequests, paymentHistory]);

  const translateCms = useAutoTranslateBatch(textsToTranslate, lang);

  const [selectedGatewayId, setSelectedGatewayId] = useState<string>(
    enabledGateways[0]?.id || ''
  );
  const [referenceId, setReferenceId] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [customValues, setCustomValues] = useState<Record<string, string>>({});
  const [receiptDataUrl, setReceiptDataUrl] = useState<string>('');
  const [receiptFileName, setReceiptFileName] = useState<string>('');
  const [receiptCompressionMeta, setReceiptCompressionMeta] = useState<{
    originalKb: number;
    compressedKb: number;
  } | null>(null);
  const [compressingReceipt, setCompressingReceipt] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Top-up log segmentation, filtering & numbered pagination (min 10 per page)
  const [logStatusFilter, setLogStatusFilter] = useState<'ALL' | 'APPROVED' | 'PENDING' | 'REJECTED'>('ALL');
  const [logGatewayFilter, setLogGatewayFilter] = useState<string>('ALL');
  const [logDateFilter, setLogDateFilter] = useState<'all' | 'today' | '7d' | '30d'>('all');
  const [logSearchQuery, setLogSearchQuery] = useState('');
  const [logPage, setLogPage] = useState(1);
  const [logPageSize, setLogPageSize] = useState(10);

  const unifiedTopUpLog = useMemo(() => {
    type WalletLogEntry = {
      id: string;
      referenceId: string;
      gatewayNameRaw: string;
      gatewayLabel: string;
      status: 'APPROVED' | 'PENDING' | 'REJECTED';
      usdAmount: number;
      amountOriginal?: number;
      currencyOriginal?: string;
      createdAt: number;
      receiptImageUrl?: string;
      rejectionReason?: string;
    };

    const list: WalletLogEntry[] = [];
    const seenRefs = new Set<string>();

    for (const req of topUpRequests) {
      const key = String(req.referenceId || req.id).trim().toLowerCase();
      seenRefs.add(key);
      list.push({
        id: `req-${req.id}`,
        referenceId: req.referenceId,
        gatewayNameRaw: req.gatewayNameAr,
        gatewayLabel: getCleanPaymentMethodName(req.gatewayNameAr, lang),
        status: req.status,
        usdAmount: req.equivalentUsd,
        amountOriginal: req.amountOriginal,
        currencyOriginal: req.currencyOriginal,
        createdAt: req.createdAt || 0,
        receiptImageUrl: req.receiptImageUrl,
        rejectionReason: req.rejectionReason,
      });
    }

    for (const tx of paymentHistory) {
      const key = String(tx.referenceId || tx.id).trim().toLowerCase();
      if (seenRefs.has(key)) continue;
      seenRefs.add(key);
      list.push({
        id: `tx-${tx.id}`,
        referenceId: tx.referenceId,
        gatewayNameRaw: tx.gatewayLabelAr,
        gatewayLabel: getCleanPaymentMethodName(tx.gatewayLabelAr, lang),
        status: 'APPROVED',
        usdAmount: tx.creditedUsd,
        createdAt: tx.createdAt || 0,
      });
    }

    list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return list;
  }, [topUpRequests, paymentHistory, lang]);

  const logGatewayOptions = useMemo(() => {
    const set = new Set<string>();
    for (const item of unifiedTopUpLog) {
      if (item.gatewayLabel) set.add(item.gatewayLabel);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [unifiedTopUpLog]);

  const logSummary = useMemo(() => {
    let approved = 0;
    let pending = 0;
    let rejected = 0;
    let approvedUsd = 0;
    let pendingUsd = 0;
    for (const item of unifiedTopUpLog) {
      if (item.status === 'APPROVED') {
        approved += 1;
        approvedUsd += item.usdAmount;
      } else if (item.status === 'PENDING') {
        pending += 1;
        pendingUsd += item.usdAmount;
      } else {
        rejected += 1;
      }
    }
    return { total: unifiedTopUpLog.length, approved, pending, rejected, approvedUsd, pendingUsd };
  }, [unifiedTopUpLog]);

  const filteredTopUpLog = useMemo(() => {
    const q = logSearchQuery.trim().toLowerCase();
    const now = Date.now();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayTs = startOfToday.getTime();

    return unifiedTopUpLog.filter((item) => {
      if (logStatusFilter !== 'ALL' && item.status !== logStatusFilter) return false;
      if (logGatewayFilter !== 'ALL' && item.gatewayLabel !== logGatewayFilter) return false;
      if (logDateFilter === 'today' && item.createdAt < todayTs) return false;
      if (logDateFilter === '7d' && item.createdAt < now - 7 * 86_400_000) return false;
      if (logDateFilter === '30d' && item.createdAt < now - 30 * 86_400_000) return false;
      if (q) {
        const hay = `${item.referenceId} ${item.gatewayLabel} ${item.gatewayNameRaw} ${item.usdAmount.toFixed(2)} ${item.amountOriginal ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [unifiedTopUpLog, logStatusFilter, logGatewayFilter, logDateFilter, logSearchQuery]);

  const paginatedTopUpLog = useMemo(() => {
    const start = (logPage - 1) * logPageSize;
    return filteredTopUpLog.slice(start, start + logPageSize);
  }, [filteredTopUpLog, logPage, logPageSize]);

  useEffect(() => {
    setLogPage(1);
  }, [logStatusFilter, logGatewayFilter, logDateFilter, logSearchQuery, logPageSize]);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; title: string } | null>(null);
  const receiptInputRef = useRef<HTMLInputElement | null>(null);

  // Direct Real Payment Verification state (Binance Pay, USDT-TRC20, USDT-BEP20 — zero temporary decimal invoices)
  const [directAmountInput, setDirectAmountInput] = useState('10');
  const [directRefInput, setDirectRefInput] = useState('');
  const [verifyingDirect, setVerifyingDirect] = useState(false);
  const [directFeedback, setDirectFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Syriatel Cash Auto-Match Monitor state & ShamCash currency switcher (manual review)
  const [pendingSyriatelReqId, setPendingSyriatelReqId] = useState<string | null>(null);
  const [syriatelPollElapsedSec, setSyriatelPollElapsedSec] = useState(0);
  const [shamCashCurrency, setShamCashCurrency] = useState<'USD' | 'SYP'>('USD');

  // Gift Card / Voucher Redemption state
  const [voucherCode, setVoucherCode] = useState('');
  const [redeemingVoucher, setRedeemingVoucher] = useState(false);
  const [voucherFeedback, setVoucherFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const selectedGateway = useMemo(
    () => enabledGateways.find((g) => g.id === selectedGatewayId) || enabledGateways[0],
    [enabledGateways, selectedGatewayId]
  );

  const isDirectCryptoOrBinance = Boolean(
    selectedGateway &&
      (selectedGateway.code === 'binance' ||
        selectedGateway.code === 'usdt_trc20' ||
        selectedGateway.code === 'usdt_bep20')
  );

  const isShamCashGateway = Boolean(selectedGateway && selectedGateway.code === 'shamcash');

  // Live Webhook Auto-Match Polling for Pending Syriatel Cash Top-Up
  useEffect(() => {
    if (!pendingSyriatelReqId || !authToken) return;
    let cancelled = false;
    setSyriatelPollElapsedSec(0);

    const tickTimer = window.setInterval(() => {
      setSyriatelPollElapsedSec((s) => s + 1);
    }, 1000);

    const pollTimer = window.setInterval(async () => {
      if (cancelled) return;
      try {
        const res = await fetch(
          `/api/topups/${encodeURIComponent(pendingSyriatelReqId)}/status`,
          {
            headers: { Authorization: `Bearer ${authToken}` },
          }
        );
        if (!res.ok) return;
        const data = await res.json();
        const st = data.request?.status;
        if (st === 'APPROVED') {
          window.clearInterval(pollTimer);
          window.clearInterval(tickTimer);
          setPendingSyriatelReqId(null);
          setFeedback({
            type: 'success',
            text: `تم التحقق التلقائي من الحوالة (#${data.request.referenceId}) عبر ${data.request.gatewayNameAr || 'سيرياتيل كاش'} وإضافة $${Number(
              data.request.equivalentUsd || 0
            ).toFixed(2)} إلى محفظتك فوراً!`,
          });
        } else if (st === 'REJECTED') {
          window.clearInterval(pollTimer);
          window.clearInterval(tickTimer);
          setPendingSyriatelReqId(null);
          setFeedback({
            type: 'error',
            text: `تم رفض طلب الشحن: ${data.request.rejectionReason || 'يرجى مراجعة بيانات الحوالة.'}`,
          });
        }
      } catch {
        // ignore transient poll error
      }
    }, 3000);

    const stopTimeout = window.setTimeout(() => {
      window.clearInterval(pollTimer);
      window.clearInterval(tickTimer);
    }, 120000);

    return () => {
      cancelled = true;
      window.clearInterval(pollTimer);
      window.clearInterval(tickTimer);
      window.clearTimeout(stopTimeout);
    };
  }, [pendingSyriatelReqId, authToken]);

  const isAutomatedGateway = Boolean(
    selectedGateway &&
      (isDirectCryptoOrBinance || selectedGateway.isAutomated === true) &&
      selectedGateway.code !== 'shamcash' &&
      selectedGateway.code !== 'syriatel'
  );

  const showReceiptUploader = Boolean(
    selectedGateway && (selectedGateway.allowReceiptUpload !== false || !isAutomatedGateway)
  );
  const receiptIsRequired = Boolean(selectedGateway?.requireReceiptUpload);

  const directRecipientAddress = useMemo(() => {
    if (!selectedGateway) return '';
    const gwAddr = (selectedGateway.accountAddress || '').trim();
    if (gwAddr) return gwAddr;
    if (selectedGateway.code === 'binance') return (settings.binancePayId || '').trim();
    if (selectedGateway.code === 'usdt_trc20') return (settings.binanceUsdtTrc20 || '').trim();
    if (selectedGateway.code === 'usdt_bep20') return (settings.binanceUsdtBep20 || '').trim();
    return '';
  }, [selectedGateway, settings]);

  const handleDirectVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGateway || !isDirectCryptoOrBinance) return;
    if (!authToken) {
      onRequireAuth?.();
      return;
    }

    const cleanRef = directRefInput.trim();
    const numAmount = Number(directAmountInput);
    const directMinAmount = Math.max(0.1, Number(selectedGateway.minTopUpAmount || 1));
    if (!Number.isFinite(numAmount) || numAmount < directMinAmount || numAmount > 25000) {
      setDirectFeedback({
        type: 'error',
        text:
          lang === 'tr'
            ? `Minimum yükleme tutarı ${directMinAmount.toLocaleString('en-US')} ${selectedGateway.currency} (maksimum 25,000).`
            : lang === 'en'
            ? `Minimum top-up amount is ${directMinAmount.toLocaleString('en-US')} ${selectedGateway.currency} (max 25,000).`
            : `الحد الأدنى للشحن عبر هذه الطريقة هو ${directMinAmount.toLocaleString('en-US')} ${selectedGateway.currency} (والحد الأقصى 25,000).`,
      });
      return;
    }
    if (selectedGateway.code === 'binance' && cleanRef.length < 4) {
      setDirectFeedback({
        type: 'error',
        text: 'يرجى إدخال رمز العملية (Order ID / Transaction ID) من Binance Pay.',
      });
      return;
    }
    if (selectedGateway.code === 'usdt_trc20' && !/^[a-fA-F0-9]{64}$/.test(cleanRef)) {
      setDirectFeedback({
        type: 'error',
        text: 'يرجى لصق رمز المعاملة (TxHash) الصحيح لشبكة TRC20 (64 محرفاً).',
      });
      return;
    }
    if (selectedGateway.code === 'usdt_bep20' && !/^0x[a-fA-F0-9]{64}$/.test(cleanRef)) {
      setDirectFeedback({
        type: 'error',
        text: 'يرجى لصق رمز المعاملة (TxHash) الصحيح لشبكة BEP20 (يبدأ بـ 0x وطوله 66 محرفاً).',
      });
      return;
    }

    setVerifyingDirect(true);
    setDirectFeedback(null);
    try {
      const res = await fetch('/api/payments/direct-verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          gateway: selectedGateway.code,
          referenceId: cleanRef,
          amountUsd: numAmount,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDirectFeedback({
          type: 'error',
          text: data.error || 'تعذر التحقق من المعاملة حالياً، تأكد من رمز العملية.',
        });
        return;
      }

      setDirectRefInput('');
      setDirectFeedback({
        type: 'success',
        text: data.message || 'تمت العملية بنجاح!',
      });

      if (data.pendingReview && data.topUp) {
        onInvoicePaid?.({
          transaction: {
            id: data.topUp.id,
            gateway: selectedGateway.code,
            gatewayLabelAr: selectedGateway.nameAr,
            referenceId: cleanRef,
            amountOriginal: numAmount,
            currencyOriginal: selectedGateway.currency,
            creditedUsd: numAmount,
            creditedSyp: Math.round(numAmount * (rates.usdToSypRate || 14800)),
            status: 'PENDING',
            note: data.message || 'بانتظار المراجعة السريعة من الإدارة',
            createdAt: Date.now(),
          },
          walletUsd,
          pendingReview: true,
          message: data.message,
        });
      } else if (data.transaction && typeof data.walletUsd === 'number') {
        onInvoicePaid?.({
          transaction: data.transaction,
          walletUsd: data.walletUsd,
          message: data.message || 'تم شحن الرصيد فوراً!',
        });
      }
    } catch {
      setDirectFeedback({
        type: 'error',
        text: 'تعذر الاتصال بخادم التحقق، يرجى المحاولة مجدداً.',
      });
    } finally {
      setVerifyingDirect(false);
    }
  };

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const handleSelectGateway = (gwId: string) => {
    setSelectedGatewayId(gwId);
    setCustomValues({});
    setReceiptDataUrl('');
    setReceiptFileName('');
    setReceiptCompressionMeta(null);
    setFeedback(null);
    setDirectFeedback(null);
  };

  const handleReceiptPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!ALLOWED_IMAGE_MIME.includes(file.type)) {
      setFeedback({
        type: 'error',
        text:
          lang === 'tr'
            ? 'Yalnızca PNG, JPG veya WEBP görsel formatları desteklenir.'
            : lang === 'en'
            ? 'Only PNG, JPG, or WEBP image files are supported.'
            : 'يُسمح فقط برفع صور بصيغة PNG أو JPG أو WEBP.',
      });
      return;
    }
    if (file.size > MAX_RECEIPT_RAW_BYTES) {
      setFeedback({
        type: 'error',
        text:
          lang === 'tr'
            ? 'Dekont görseli 10MB boyutunu aşmamalıdır.'
            : lang === 'en'
            ? 'Receipt image must be smaller than 10MB.'
            : 'يجب ألا يتجاوز حجم صورة الإشعار الأصلية 10 ميغابايت.',
      });
      return;
    }

    setCompressingReceipt(true);
    setFeedback(null);
    try {
      const { dataUrl, originalKb, compressedKb } = await compressReceiptImageToDataUrl(file);
      if (dataUrl.startsWith('data:image/')) {
        setReceiptDataUrl(dataUrl);
        setReceiptFileName(file.name);
        setReceiptCompressionMeta({ originalKb, compressedKb });
      }
    } catch {
      setFeedback({
        type: 'error',
        text:
          lang === 'tr'
            ? 'Görsel işlenirken bir hata oluştu, lütfen başka bir görsel seçin.'
            : lang === 'en'
            ? 'Failed to process receipt image. Please pick another file.'
            : 'تعذر معالجة وضغط صورة الإشعار، يرجى اختيار صورة أخرى.',
      });
    } finally {
      setCompressingReceipt(false);
    }
  };

  const handleRedeemVoucherSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onRedeemVoucher) return;
    if (!authToken) {
      onRequireAuth?.();
      return;
    }
    const clean = voucherCode.trim().toUpperCase();
    if (clean.length < 4) {
      setVoucherFeedback({
        type: 'error',
        text:
          lang === 'tr'
            ? 'Lütfen geçerli bir kupon kodu girin.'
            : lang === 'en'
            ? 'Please enter a valid voucher code.'
            : 'يرجى إدخال كود قسيمة الشحن بشكل صحيح.',
      });
      return;
    }
    setRedeemingVoucher(true);
    setVoucherFeedback(null);
    try {
      const res = await onRedeemVoucher(clean);
      if (res.ok) {
        setVoucherCode('');
        setVoucherFeedback({ type: 'success', text: res.message });
      } else {
        setVoucherFeedback({ type: 'error', text: res.message });
      }
    } finally {
      setRedeemingVoucher(false);
    }
  };

  const activeGatewayCurrency: SupportedCurrency = isShamCashGateway
    ? shamCashCurrency
    : selectedGateway?.currency || 'USD';

  const activeMinAmount = useMemo(() => {
    if (!selectedGateway) return 1;
    const baseMin = Math.max(0.1, Number(selectedGateway.minTopUpAmount || 1));
    if (isShamCashGateway && shamCashCurrency === 'SYP') {
      const rate = rates.usdToSypRate || 14800;
      const baseUsd = selectedGateway.currency === 'SYP' ? baseMin / rate : baseMin;
      return Math.max(1000, Math.round(baseUsd * rate));
    }
    if (isShamCashGateway && shamCashCurrency === 'USD' && selectedGateway.currency === 'SYP') {
      const rate = rates.usdToSypRate || 14800;
      return Math.max(0.1, Number((baseMin / rate).toFixed(2)));
    }
    return baseMin;
  }, [selectedGateway, isShamCashGateway, shamCashCurrency, rates.usdToSypRate]);

  const estimatedUsd = useMemo(() => {
    if (!selectedGateway) return 0;
    const val = Number(amountInput);
    if (!Number.isFinite(val) || val <= 0) return 0;
    return convertCurrencyToUsd(val, activeGatewayCurrency, rates);
  }, [amountInput, selectedGateway, activeGatewayCurrency, rates]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGateway) return;

    const numAmount = Number(amountInput);
    const cleanSelectedName = getCleanPaymentMethodName(selectedGateway.nameAr, lang);
    if (!Number.isFinite(numAmount) || numAmount < activeMinAmount) {
      setFeedback({
        type: 'error',
        text:
          lang === 'tr'
            ? `${cleanSelectedName} ile minimum yükleme tutarı ${activeMinAmount.toLocaleString('en-US')} ${activeGatewayCurrency}.`
            : lang === 'en'
            ? `Minimum top-up amount via ${cleanSelectedName} is ${activeMinAmount.toLocaleString('en-US')} ${activeGatewayCurrency}.`
            : `الحد الأدنى للشحن عبر ${cleanSelectedName} هو ${activeMinAmount.toLocaleString('en-US')} ${activeGatewayCurrency === 'SYP' ? 'ل.س' : activeGatewayCurrency}.`,
      });
      return;
    }

    if (referenceId.trim().length < 4) {
      setFeedback({
        type: 'error',
        text:
          lang === 'tr'
            ? 'Lütfen geçerli bir işlem / referans numarası girin (en az 4 karakter).'
            : lang === 'en'
            ? 'Please enter a valid transaction / reference ID (at least 4 characters).'
            : 'يرجى إدخال رقم عملية التحويل / الإشعار بشكل صحيح (4 محارف على الأقل).',
      });
      return;
    }

    // Validate required custom fields configured by Admin
    const fields = selectedGateway.customFields || [];
    const collectedCustom: Record<string, string> = {};
    for (const f of fields) {
      const val = (customValues[f.id] || '').trim();
      if (f.required && !val) {
        const label = getFieldLabel(f, lang, translateCms);
        setFeedback({
          type: 'error',
          text:
            lang === 'tr'
              ? `Lütfen zorunlu alanı doldurun: ${label}`
              : lang === 'en'
              ? `Please fill in the required field: ${label}`
              : `يرجى ملء الحقل المطلوب: ${label}`,
        });
        return;
      }
      if (val) {
        collectedCustom[f.labelAr || f.labelEn || f.id] = val;
      }
    }

    // Validate required receipt upload
    if (showReceiptUploader && receiptIsRequired && !receiptDataUrl) {
      setFeedback({
        type: 'error',
        text:
          lang === 'tr'
            ? 'Bu ödeme yöntemi için ödeme dekontu yüklemek zorunludur.'
            : lang === 'en'
            ? 'Uploading a payment receipt screenshot is required for this payment method.'
            : 'يرجى رفع صورة إشعار الدفع لتأكيد عملية الشحن عبر هذه الطريقة.',
      });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await onSubmitTopUpRequest({
        gateway: selectedGateway,
        referenceId: referenceId.trim(),
        amountOriginal: numAmount,
        currencyOriginal: activeGatewayCurrency,
        receiptImageUrl: receiptDataUrl || undefined,
        customFieldValues: Object.keys(collectedCustom).length > 0 ? collectedCustom : undefined,
      });

      if (res.ok) {
        setFeedback({ type: 'success', text: res.message });
        setReferenceId('');
        setAmountInput('');
        setCustomValues({});
        setReceiptDataUrl('');
        setReceiptFileName('');
        setReceiptCompressionMeta(null);
        if (
          selectedGateway.code === 'syriatel' &&
          !res.isAutoVerified &&
          res.topUp?.id &&
          res.topUp.status === 'PENDING'
        ) {
          setPendingSyriatelReqId(res.topUp.id);
        }
      } else {
        setFeedback({ type: 'error', text: res.message });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Lightbox Modal for QR or Receipt Zoom */}
      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="cyber-glass rounded-2xl p-4 max-w-md w-full space-y-3 border border-cyan-500/40"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-black text-white">{lightboxImage.title}</h4>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="p-1.5 rounded-lg bg-white/10 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-white rounded-xl p-3 flex items-center justify-center">
              <img
                src={lightboxImage.src}
                alt={lightboxImage.title}
                className="max-h-[70vh] w-auto object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}

      {/* Wallet Hero Card */}
      <div className="cyber-glass android-card rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border border-cyan-500/25">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-indigo-600 to-cyan-500 text-white flex items-center justify-center shadow-lg shrink-0">
            <Wallet className="w-6 h-6" />
          </div>
          <div>
            <div className="text-xs text-slate-400 font-bold">{t(lang, 'wallet_balance')}</div>
            <div className="text-2xl sm:text-3xl font-black font-mono tabular-nums text-white mt-0.5">
              {formatCurrencyAmount(walletUsd, currency, rates)}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 text-[11px] text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-xl px-3 py-2 self-start sm:self-center">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>{t(lang, 'wallet_subtitle')}</span>
        </div>
      </div>

      {/* Instant Gift Card / Voucher Redemption Card */}
      {onRedeemVoucher && (
        <div className="cyber-glass android-card rounded-2xl p-4 border border-indigo-500/30 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-500 to-orange-500 text-white flex items-center justify-center shadow-sm shrink-0">
                <Ticket className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-xs sm:text-sm font-black text-white">
                  {lang === 'tr'
                    ? 'Hediye Kartı / Bakiye Kuponu Kullan'
                    : lang === 'en'
                    ? 'Redeem Gift Card / Voucher Code'
                    : 'شحن فوري عبر قسيمة الشحن (Voucher)'}
                </h3>
                <p className="text-[11px] text-slate-400">
                  {lang === 'tr'
                    ? 'Yöneticiden veya bayilerden aldığınız kupon kodunu girerek bakiyenizi anında yükleyin.'
                    : lang === 'en'
                    ? 'Enter a voucher code from resellers or promos to credit your wallet instantly.'
                    : 'أدخل كود القسيمة المستلم من الإدارة أو الوكلاء لإضافة الرصيد لمحفظتك فوراً.'}
                </p>
              </div>
            </div>
          </div>

          <form
            onSubmit={handleRedeemVoucherSubmit}
            className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
          >
            <input
              type="text"
              value={voucherCode}
              onChange={(e) => setVoucherCode(e.target.value.toUpperCase())}
              placeholder="ALIS-XXXX-XXXX"
              dir="ltr"
              className="flex-1 px-3.5 py-2.5 text-xs sm:text-sm font-mono tracking-wider uppercase rounded-xl bg-[#070A12] border border-white/15 text-white focus:outline-none focus:border-amber-400"
            />
            <button
              type="submit"
              disabled={redeemingVoucher}
              className="px-5 py-2.5 rounded-xl bg-gradient-to-l from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
            >
              {!authToken ? <Lock className="w-3.5 h-3.5" /> : <Zap className="w-3.5 h-3.5" />}
              <span>
                {redeemingVoucher
                  ? '...'
                  : !authToken
                  ? lang === 'tr'
                    ? 'Giriş Yap ve Kullan'
                    : lang === 'en'
                    ? 'Sign in to Redeem'
                    : 'سجّل الدخول للتفعيل'
                  : lang === 'tr'
                  ? 'Kuponu Aktifleştir'
                  : lang === 'en'
                  ? 'Redeem Now'
                  : 'تفعيل القسيمة الآن'}
              </span>
            </button>
          </form>

          {voucherFeedback && (
            <div
              className={`p-2.5 rounded-xl border text-xs font-bold flex items-center gap-2 ${
                voucherFeedback.type === 'success'
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
              }`}
            >
              {voucherFeedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{voucherFeedback.text}</span>
            </div>
          )}
        </div>
      )}

      {/* Main Split: Gateways Selector + Transfer/Form */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: Available Payment Gateways */}
        <div className="lg:col-span-5 cyber-glass android-card rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black text-white flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-cyan-400" />
              <span>{t(lang, 'select_payment_method')}</span>
            </h3>
            <span className="text-[10px] font-mono text-slate-400">
              {enabledGateways.length}
            </span>
          </div>

          <div className="space-y-2">
            {enabledGateways.map((gw) => {
              const isSelected = selectedGateway?.id === gw.id;
              const cleanName = getCleanPaymentMethodName(gw.nameAr, lang);

              return (
                <button
                  key={gw.id}
                  type="button"
                  onClick={() => handleSelectGateway(gw.id)}
                  className={`w-full p-3 rounded-xl border text-start transition-all cursor-pointer flex items-center gap-3 active:scale-[0.99] ${
                    isSelected
                      ? 'bg-indigo-600/20 border-cyan-400 text-white shadow-md'
                      : 'bg-[#070A12] border-white/10 text-slate-300 hover:border-indigo-500/40'
                  }`}
                >
                  {gw.iconUrl ? (
                    <img
                      src={gw.iconUrl}
                      alt={cleanName}
                      className="w-10 h-10 rounded-xl object-cover border border-white/15 bg-white/5 shrink-0"
                    />
                  ) : (
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 font-black text-xs ${
                        gw.code === 'binance'
                          ? 'bg-[#F3BA2F] text-slate-950'
                          : gw.code === 'usdt_trc20'
                          ? 'bg-emerald-500 text-slate-950'
                          : gw.code === 'usdt_bep20'
                          ? 'bg-amber-400 text-slate-950'
                          : gw.code === 'shamcash'
                          ? 'bg-emerald-600 text-white'
                          : gw.code === 'syriatel'
                          ? 'bg-rose-600 text-white'
                          : 'bg-gradient-to-br from-indigo-600 to-cyan-500 text-white'
                      }`}
                    >
                      <Wallet className="w-5 h-5" />
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="text-xs sm:text-sm font-extrabold truncate">
                      {cleanName}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
                    {(gw.showInstantBadge ??
                      (gw.code === 'binance' ||
                        gw.code === 'usdt_trc20' ||
                        gw.code === 'usdt_bep20')) && (
                      <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-bold text-emerald-300 shrink-0">
                        {lang === 'tr' ? 'Anında' : lang === 'en' ? 'Instant' : 'تلقائي فوري'}
                      </span>
                    )}
                    {Boolean(gw.showVerificationBadge) && (
                      <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/35 text-[10px] font-bold text-amber-300 shrink-0">
                        {lang === 'tr'
                          ? 'Doğrulama Gerekli'
                          : lang === 'en'
                          ? 'Needs Verification'
                          : 'يحتاج تحقق'}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Active Gateway Transfer Details, QR Image, Instructions, Dynamic Fields & Receipt Upload */}
        {selectedGateway && (
          <div className="lg:col-span-7 cyber-glass android-card rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10">
              <div className="flex items-center gap-2.5 min-w-0">
                {selectedGateway.iconUrl ? (
                  <img
                    src={selectedGateway.iconUrl}
                    alt={getCleanPaymentMethodName(selectedGateway.nameAr, lang)}
                    className="w-9 h-9 rounded-xl object-cover border border-white/15 shrink-0"
                  />
                ) : (
                  <div className="w-9 h-9 rounded-xl bg-indigo-500/20 border border-cyan-400/40 text-cyan-300 flex items-center justify-center shrink-0">
                    <QrCode className="w-4 h-4" />
                  </div>
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <h3 className="text-sm sm:text-base font-black text-white truncate">
                      {getCleanPaymentMethodName(selectedGateway.nameAr, lang)}
                    </h3>
                    {(selectedGateway.showInstantBadge ??
                      (selectedGateway.code === 'binance' ||
                        selectedGateway.code === 'usdt_trc20' ||
                        selectedGateway.code === 'usdt_bep20')) && (
                      <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-bold text-emerald-300">
                        {lang === 'tr' ? 'Anında' : lang === 'en' ? 'Instant' : 'تلقائي فوري'}
                      </span>
                    )}
                    {Boolean(selectedGateway.showVerificationBadge) && (
                      <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/35 text-[10px] font-bold text-amber-300">
                        {lang === 'tr'
                          ? 'Doğrulama Gerekli'
                          : lang === 'en'
                          ? 'Needs Verification'
                          : 'يحتاج تحقق'}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400">{t(lang, 'transfer_details')}</p>
                </div>
              </div>

              <span className="px-2.5 py-1 rounded-lg bg-cyan-500/15 text-cyan-300 font-mono text-xs font-extrabold shrink-0">
                {selectedGateway.currency}
              </span>
            </div>

            {/* DIRECT REAL CRYPTO & BINANCE PAY VERIFICATION (Zero Temporary Decimal Invoices) */}
            {isDirectCryptoOrBinance ? (
              <div className="space-y-4">
                {!authToken && (
                  <div className="p-3 rounded-xl bg-indigo-500/15 border border-indigo-400/35 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-slate-200 font-bold">
                      يرجى تسجيل الدخول لإضافة الرصيد إلى محفظتك بعد التحويل.
                    </span>
                    <button
                      type="button"
                      onClick={() => onRequireAuth?.()}
                      className="px-3.5 py-1.5 rounded-lg bg-cyan-600 text-white font-black cursor-pointer"
                    >
                      تسجيل الدخول
                    </button>
                  </div>
                )}

                {selectedGateway.instructionsAr && (
                  <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-400/30 text-xs text-slate-200 leading-relaxed flex items-start gap-2">
                    <FileText className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                    <div>
                      <div className="text-[11px] font-extrabold text-cyan-300 mb-0.5">
                        {t(lang, 'instructions')}:
                      </div>
                      <p>{translateCms(selectedGateway.instructionsAr)}</p>
                    </div>
                  </div>
                )}

                {/* Real Receiving Address / Binance Pay ID + QR directly from DB */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center p-3.5 rounded-2xl bg-[#070A12] border border-white/10">
                  <div className="sm:col-span-7 space-y-2.5">
                    <div>
                      <div className="text-[10px] text-slate-400 font-bold mb-1">
                        {selectedGateway.code === 'binance'
                          ? 'معرّف Binance Pay ID للاستلام:'
                          : selectedGateway.code === 'usdt_trc20'
                          ? 'عنوان محفظة USDT (شبكة TRON TRC20):'
                          : 'عنوان محفظة USDT (شبكة BSC BEP20):'}
                      </div>
                      <div className="flex items-center gap-2 bg-[#0B0F1A] border border-white/10 rounded-xl px-3 py-2">
                        <code className="text-xs font-mono text-cyan-300 break-all flex-1" dir="ltr">
                          {directRecipientAddress || 'غير مضبوط بعد في لوحة الإدارة'}
                        </code>
                        {directRecipientAddress && (
                          <button
                            type="button"
                            onClick={() => copyText('direct_addr', directRecipientAddress)}
                            className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-bold text-white flex items-center gap-1 shrink-0 cursor-pointer"
                          >
                            {copiedKey === 'direct_addr' ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            <span>{copiedKey === 'direct_addr' ? t(lang, 'copied') : t(lang, 'copy')}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {selectedGateway.accountHolder && selectedGateway.accountHolder.trim() && (
                      <div className="text-xs text-slate-300">
                        <span className="text-slate-400">{t(lang, 'account_holder')}: </span>
                        <span className="font-extrabold text-white">
                          {translateCms(selectedGateway.accountHolder.trim())}
                        </span>
                      </div>
                    )}

                    <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-[11px] text-emerald-200 leading-relaxed">
                      {selectedGateway.code === 'binance'
                        ? 'حوّل أي مبلغ تريده عبر Binance Pay إلى المعرّف أعلاه، ثم أدخل المبلغ ورمز العملية (Order ID) بالأسفل للتحقق والتأكيد.'
                        : selectedGateway.code === 'usdt_trc20'
                        ? 'حوّل المبلغ على شبكة TRC20 حصراً إلى العنوان أعلاه، ثم الصق رمز المعاملة (TxHash) للتحقق الفوري التلقائي.'
                        : 'حوّل المبلغ على شبكة BEP20 حصراً إلى العنوان أعلاه، ثم الصق رمز المعاملة (TxHash) للتحقق الفوري التلقائي.'}
                    </div>
                  </div>

                  <div className="sm:col-span-5 flex flex-col items-center justify-center gap-1.5">
                    {selectedGateway.qrImageUrl ? (
                      <button
                        type="button"
                        onClick={() =>
                          setLightboxImage({
                            src: selectedGateway.qrImageUrl!,
                            title: `${getCleanPaymentMethodName(selectedGateway.nameAr, lang)} — QR`,
                          })
                        }
                        className="group relative bg-white p-2 rounded-xl border border-cyan-400/40 cursor-pointer overflow-hidden"
                      >
                        <img
                          src={selectedGateway.qrImageUrl}
                          alt="QR"
                          className="w-28 h-28 object-contain rounded"
                        />
                      </button>
                    ) : directRecipientAddress ? (
                      <div className="bg-white p-2.5 rounded-xl border border-white/20">
                        <QRCodeSVG
                          value={selectedGateway.qrCodeText || directRecipientAddress}
                          size={110}
                        />
                      </div>
                    ) : null}
                    <span className="text-[10px] text-slate-400 font-bold">{t(lang, 'payment_qr')}</span>
                  </div>
                </div>

                {/* Direct Transfer Verification Form */}
                <form onSubmit={handleDirectVerify} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label className="text-xs font-bold text-slate-300">
                          المبلغ المحوّل ({selectedGateway.currency}) *
                        </label>
                        <span className="text-[10px] font-mono text-emerald-300">
                          {lang === 'tr' ? 'Min:' : lang === 'en' ? 'Min:' : 'الحد الأدنى:'}{' '}
                          {activeMinAmount.toLocaleString('en-US')} {selectedGateway.currency}
                        </span>
                      </div>
                      <input
                        type="number"
                        step="any"
                        min={activeMinAmount}
                        max="25000"
                        required
                        value={directAmountInput}
                        onChange={(e) => setDirectAmountInput(e.target.value)}
                        placeholder={`Min ${activeMinAmount.toLocaleString('en-US')}`}
                        dir="ltr"
                        className="w-full px-3.5 py-2.5 text-xs sm:text-sm font-mono font-bold rounded-xl bg-[#070A12] border border-white/15 text-white focus:outline-none focus:border-cyan-400"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-300 block mb-1">
                        {selectedGateway.code === 'binance'
                          ? 'رمز العملية (Binance Order ID) *'
                          : 'رمز المعاملة (TxHash) *'}
                      </label>
                      <input
                        type="text"
                        required
                        value={directRefInput}
                        onChange={(e) => setDirectRefInput(e.target.value)}
                        placeholder={
                          selectedGateway.code === 'binance'
                            ? 'Order ID (مثال: 3829104857...)'
                            : selectedGateway.code === 'usdt_trc20'
                            ? '64-char TxHash'
                            : '0x...'
                        }
                        dir="ltr"
                        className="w-full px-3.5 py-2.5 text-xs sm:text-sm font-mono rounded-xl bg-[#070A12] border border-cyan-500/35 text-white focus:outline-none focus:border-cyan-400"
                      />
                    </div>
                  </div>

                  {directFeedback && (
                    <div
                      className={`p-3 rounded-xl border text-xs font-bold flex items-center gap-2 ${
                        directFeedback.type === 'success'
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                          : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                      }`}
                    >
                      {directFeedback.type === 'success' ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                      ) : (
                        <AlertCircle className="w-4 h-4 shrink-0" />
                      )}
                      <span>{directFeedback.text}</span>
                    </div>
                  )}

                  {verifyingDirect && (
                    <PaymentMonitorCard
                      mode="blockchain"
                      tone="emerald"
                      gatewayLabel={
                        selectedGateway.code === 'binance'
                          ? 'Binance Pay'
                          : selectedGateway.code === 'usdt_trc20'
                          ? 'شبكة TRON'
                          : 'شبكة BSC'
                      }
                      title="جاري المراقبة والمطابقة التلقائية الفورية..."
                      subtitle={
                        selectedGateway.code === 'binance'
                          ? 'يتم الآن فحص سجل Binance Pay الحقيقي ومطابقة رقم الطلب والمبلغ لإضافة رصيدك فوراً.'
                          : 'يتم الآن قراءة المعاملة مباشرة من البلوكتشين ومطابقة العنوان والمبلغ لإضافة رصيدك فوراً.'
                      }
                    />
                  )}

                  <button
                    type="submit"
                    disabled={verifyingDirect || !directRecipientAddress}
                    className="w-full py-3 rounded-xl bg-gradient-to-l from-emerald-600 to-cyan-600 hover:from-emerald-500 hover:to-cyan-500 text-white text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 shadow-lg transition-transform active:scale-[0.99] cursor-pointer disabled:opacity-50 btn-solid-white"
                  >
                    <RefreshCw className={`w-4 h-4 ${verifyingDirect ? 'animate-spin' : ''}`} />
                    <span>
                      {verifyingDirect
                        ? 'جاري التحقق الفوري...'
                        : 'تحقق من الحوالة وشحن الرصيد الآن'}
                    </span>
                  </button>
                </form>
              </div>
            ) : (
              /* STANDARD & MANUAL GATEWAYS FLOW (ShamCash is 100% manual transfer + receipt review, no KYC required) */
              <>
                {isShamCashGateway && (
                  <div className="p-3 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-200 text-xs flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-bold">
                      <ShieldCheck className="w-4 h-4 text-cyan-400 shrink-0" />
                      <span>
                        {lang === 'tr'
                          ? 'Manuel transfer ve yönetici onayı — dekontunuzu yükleyin, inceleme sonrası bakiye eklensin.'
                          : lang === 'en'
                          ? 'Manual transfer & review — upload your receipt and balance will be credited after verification.'
                          : 'تحويل ومراجعة يدوية — أرسل الحوالة وأرفق صورة الإشعار ليتم التحقق وإضافة الرصيد.'}
                      </span>
                    </div>
                  </div>
                )}

                {pendingSyriatelReqId && (
                  <PaymentMonitorCard
                    mode="webhook"
                    tone="cyan"
                    gatewayLabel={selectedGateway.nameAr || 'سيرياتيل كاش'}
                    elapsedSec={syriatelPollElapsedSec}
                    title="جاري المراقبة والمطابقة التلقائية الفورية..."
                    subtitle="النظام يراقب إشعارات الحوالات الواردة لحظياً؛ سيتم إضافة الرصيد إلى محفظتك تلقائياً فور وصول إشعار التحويل."
                  />
                )}
                {/* Instructions Banner */}
                {selectedGateway.instructionsAr && (
                  <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-400/30 text-xs text-slate-200 leading-relaxed flex items-start gap-2">
                    <FileText className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                    <div>
                      <div className="text-[11px] font-extrabold text-cyan-300 mb-0.5">
                        {t(lang, 'instructions')}:
                      </div>
                      <p>{translateCms(selectedGateway.instructionsAr)}</p>
                    </div>
                  </div>
                )}

                {/* Account Info + Custom QR Image (or auto-generated QR) */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center p-3.5 rounded-2xl bg-[#070A12] border border-white/10">
                  <div className="sm:col-span-7 space-y-2.5">
                    <div>
                      <div className="text-[10px] text-slate-400 font-bold mb-1">
                        {t(lang, 'account_address')}
                      </div>
                      <div className="flex items-center gap-2 bg-[#0B0F1A] border border-white/10 rounded-xl px-3 py-2">
                        <code
                          className="text-xs font-mono text-cyan-300 break-all flex-1"
                          dir="ltr"
                        >
                          {selectedGateway.accountAddress}
                        </code>
                        <button
                          type="button"
                          onClick={() => copyText('addr', selectedGateway.accountAddress)}
                          className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-bold text-white flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          {copiedKey === 'addr' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedKey === 'addr' ? t(lang, 'copied') : t(lang, 'copy')}</span>
                        </button>
                      </div>
                    </div>

                    {selectedGateway.accountHolder && selectedGateway.accountHolder.trim() && (
                      <div className="text-xs text-slate-300">
                        <span className="text-slate-400">{t(lang, 'account_holder')}: </span>
                        <span className="font-extrabold text-white">
                          {translateCms(selectedGateway.accountHolder.trim())}
                        </span>
                      </div>
                    )}

                    <div className="pt-1">
                      <div className="flex items-start gap-2 bg-amber-500/10 border border-amber-400/30 rounded-xl px-3 py-2 text-[11px] text-amber-200 leading-relaxed">
                        <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                        <span>
                          {lang === 'tr'
                            ? 'Lütfen transfer yaparken açıklama/not alanını boş bırakın, ardından uygulama tarafından verilen işlem numarasını aşağıya girin.'
                            : lang === 'en'
                            ? 'Please leave the transfer note/memo field blank when sending, then enter the transaction reference number below.'
                            : 'يرجى ترك خانة الملاحظة فارغة تماماً عند التحويل، ثم إدخال رقم العملية الصادر من التطبيق في الحقل أدناه.'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* QR Display (Admin custom QR image preferred, fallback to SVG QR) */}
                  <div className="sm:col-span-5 flex flex-col items-center justify-center gap-1.5">
                    {selectedGateway.qrImageUrl ? (
                      <button
                        type="button"
                        onClick={() =>
                          setLightboxImage({
                            src: selectedGateway.qrImageUrl!,
                            title: `${getCleanPaymentMethodName(selectedGateway.nameAr, lang)} — QR`,
                          })
                        }
                        className="group relative bg-white p-2 rounded-xl border border-cyan-400/40 cursor-pointer overflow-hidden"
                        title={t(lang, 'enlarge_qr')}
                      >
                        <img
                          src={selectedGateway.qrImageUrl}
                          alt="Payment QR"
                          className="w-32 h-32 object-contain rounded"
                        />
                        <span className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white text-[11px] font-bold gap-1">
                          <ZoomIn className="w-4 h-4" />
                          <span>{t(lang, 'enlarge_qr')}</span>
                        </span>
                      </button>
                    ) : (
                      <div className="bg-white p-2.5 rounded-xl border border-white/20">
                        <QRCodeSVG
                          value={selectedGateway.qrCodeText || selectedGateway.accountAddress}
                          size={112}
                        />
                      </div>
                    )}
                    <span className="text-[10px] text-slate-400 font-bold">
                      {t(lang, 'payment_qr')}
                    </span>
                  </div>
                </div>

                {/* Top-Up Submission Form */}
                <form onSubmit={handleSubmit} className="space-y-3.5">
                  {isShamCashGateway && (
                    <div className="p-3 rounded-xl bg-[#070A12] border border-white/10 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-slate-200">
                          {lang === 'tr'
                            ? 'Transfer Para Birimi'
                            : lang === 'en'
                            ? 'Transfer Currency'
                            : 'عملة الحوالة عبر شام كاش'}
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-cyan-300">
                          1$ = {Math.round(rates.usdToSypRate || 14800).toLocaleString('en-US')}{' '}
                          {lang === 'en' || lang === 'tr' ? 'SYP' : 'ل.س'}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            if (shamCashCurrency !== 'USD') {
                              setShamCashCurrency('USD');
                              setAmountInput('');
                              setFeedback(null);
                            }
                          }}
                          className={`px-3 py-2.5 rounded-xl border text-xs font-extrabold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                            shamCashCurrency === 'USD'
                              ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200 shadow-sm'
                              : 'bg-[#0B0F1A] border-white/10 text-slate-300 hover:border-white/25'
                          }`}
                        >
                          <span className="font-mono font-black">$</span>
                          <span>
                            {lang === 'tr'
                              ? 'Amerikan Doları (USD)'
                              : lang === 'en'
                              ? 'US Dollar (USD)'
                              : 'دولار أمريكي (USD)'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (shamCashCurrency !== 'SYP') {
                              setShamCashCurrency('SYP');
                              setAmountInput('');
                              setFeedback(null);
                            }
                          }}
                          className={`px-3 py-2.5 rounded-xl border text-xs font-extrabold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                            shamCashCurrency === 'SYP'
                              ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200 shadow-sm'
                              : 'bg-[#0B0F1A] border-white/10 text-slate-300 hover:border-white/25'
                          }`}
                        >
                          <span className="font-bold">ل.س</span>
                          <span>
                            {lang === 'tr'
                              ? 'Suriye Lirası (SYP)'
                              : lang === 'en'
                              ? 'Syrian Pound (SYP)'
                              : 'ليرة سورية (SYP)'}
                          </span>
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-400 leading-relaxed">
                        {lang === 'tr'
                          ? 'Aynı ShamCash hesabına USD veya SYP gönderebilirsiniz; dekontunuz yönetici tarafından incelendikten sonra tutar dolar olarak bakiyenize eklenir.'
                          : lang === 'en'
                          ? 'Send either USD or SYP to the same ShamCash wallet; after manual review of your receipt, the amount will be credited to your wallet in USD.'
                          : 'يمكنك التحويل إلى نفس حساب شام كاش بالدولار أو بالليرة السورية، وبعد مراجعة إشعار التحويل يدوياً من الإدارة يُضاف الرصيد لمحفظتك بالدولار.'}
                      </p>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label className="text-xs font-bold text-slate-300">
                          {t(lang, 'amount')} (
                          {activeGatewayCurrency === 'SYP' && lang === 'ar'
                            ? 'ل.س SYP'
                            : activeGatewayCurrency}
                          ) *
                        </label>
                        <span className="text-[10px] font-mono text-emerald-300">
                          {lang === 'tr' ? 'Min:' : lang === 'en' ? 'Min:' : 'الحد الأدنى:'}{' '}
                          {activeMinAmount.toLocaleString('en-US')}{' '}
                          {activeGatewayCurrency === 'SYP' && lang === 'ar' ? 'ل.س' : activeGatewayCurrency}
                        </span>
                      </div>
                      <input
                        type="number"
                        step="any"
                        min={activeMinAmount}
                        required
                        value={amountInput}
                        onChange={(e) => setAmountInput(e.target.value)}
                        placeholder={`Min ${activeMinAmount.toLocaleString('en-US')}`}
                        className="w-full px-3.5 py-2.5 text-xs font-mono tabular-nums rounded-xl bg-[#070A12] border border-white/10 text-white focus:outline-none focus:border-cyan-400"
                        dir="ltr"
                      />
                      {estimatedUsd > 0 && (
                        <div className="text-[11px] font-mono tabular-nums text-emerald-400 mt-1 flex items-center justify-between gap-2">
                          <span>≈ ${estimatedUsd.toFixed(2)} USD</span>
                          {isShamCashGateway && shamCashCurrency === 'USD' && (
                            <span className="text-slate-400">
                              ≈{' '}
                              {Math.round(
                                estimatedUsd * (rates.usdToSypRate || 14800)
                              ).toLocaleString('en-US')}{' '}
                              ل.س
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="text-xs font-bold text-slate-300 block mb-1">
                        {t(lang, 'reference_id')} *
                      </label>
                      <input
                        type="text"
                        required
                        value={referenceId}
                        onChange={(e) => setReferenceId(e.target.value)}
                        placeholder="Order ID / TX Hash / Receipt #"
                        className="w-full px-3.5 py-2.5 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white focus:outline-none focus:border-cyan-400"
                        dir="ltr"
                      />
                    </div>
                  </div>

                  {/* Admin-Configured Dynamic Custom Customer Fields */}
                  {selectedGateway.customFields && selectedGateway.customFields.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      {selectedGateway.customFields.map((field) => {
                        const resolvedLabel = getFieldLabel(field, lang, translateCms);
                        const resolvedPlaceholder = field.placeholder
                          ? translateCms(field.placeholder)
                          : resolvedLabel;
                        return (
                          <div key={field.id}>
                            <label className="text-xs font-bold text-slate-300 block mb-1">
                              {resolvedLabel}{' '}
                              {field.required ? (
                                <span className="text-rose-400">*</span>
                              ) : (
                                <span className="text-slate-500 text-[10px]">
                                  ({t(lang, 'receipt_optional')})
                                </span>
                              )}
                            </label>
                            <input
                              type={field.type || 'text'}
                              required={field.required}
                              value={customValues[field.id] || ''}
                              onChange={(e) =>
                                setCustomValues((prev) => ({
                                  ...prev,
                                  [field.id]: e.target.value,
                                }))
                              }
                              placeholder={resolvedPlaceholder}
                              className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-[#070A12] border border-white/10 text-white focus:outline-none focus:border-cyan-400"
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Customer Payment Receipt Image Uploader */}
                  {showReceiptUploader && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                          <ImageIcon className="w-3.5 h-3.5 text-cyan-400" />
                          <span>{t(lang, 'upload_receipt')}</span>
                        </label>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            receiptIsRequired
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'bg-white/10 text-slate-400'
                          }`}
                        >
                          {receiptIsRequired ? t(lang, 'receipt_required') : t(lang, 'receipt_optional')}
                        </span>
                      </div>

                      <input
                        ref={receiptInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={handleReceiptPick}
                        className="hidden"
                      />

                      {!receiptDataUrl ? (
                        <button
                          type="button"
                          disabled={compressingReceipt}
                          onClick={() => receiptInputRef.current?.click()}
                          className="w-full p-4 rounded-xl border-2 border-dashed border-cyan-500/35 hover:border-cyan-400 bg-[#070A12] hover:bg-indigo-500/10 transition-all flex flex-col items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          <Upload className="w-5 h-5 text-cyan-400" />
                          <span className="text-xs font-extrabold text-white">
                            {compressingReceipt
                              ? lang === 'tr'
                                ? 'Dekont sıkıştırılıyor ve korunuyor...'
                                : lang === 'en'
                                ? 'Compressing & securing receipt...'
                                : 'جاري ضغط وحماية صورة الإشعار...'
                              : t(lang, 'upload_receipt')}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            {t(lang, 'upload_receipt_hint')} ·{' '}
                            {lang === 'tr'
                              ? 'Otomatik WebP sıkıştırma ve kopya koruması'
                              : lang === 'en'
                              ? 'Auto WebP compression & duplicate protection'
                              : 'ضغط ذكي تلقائي وحماية ضد التكرار'}
                          </span>
                        </button>
                      ) : (
                        <div className="p-2.5 rounded-xl bg-[#070A12] border border-emerald-500/40 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <img
                              src={receiptDataUrl}
                              alt="Receipt preview"
                              onClick={() =>
                                setLightboxImage({
                                  src: receiptDataUrl,
                                  title: t(lang, 'upload_receipt'),
                                })
                              }
                              className="w-14 h-14 rounded-lg object-cover border border-white/15 cursor-pointer shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-extrabold text-emerald-400 truncate">
                                {receiptFileName || 'receipt.webp'}
                              </div>
                              {receiptCompressionMeta && (
                                <div className="text-[10px] font-mono text-cyan-300">
                                  {receiptCompressionMeta.originalKb}KB → {receiptCompressionMeta.compressedKb}KB{' '}
                                  {lang === 'tr'
                                    ? '(Sıkıştırıldı ✓)'
                                    : lang === 'en'
                                    ? '(Compressed ✓)'
                                    : '(مضغوطة ومحمية ✓)'}
                                </div>
                              )}
                              <div className="text-[10px] text-slate-400">
                                {lang === 'tr'
                                  ? 'Büyütmek için görsele tıklayın'
                                  : lang === 'en'
                                  ? 'Tap preview to enlarge'
                                  : 'اضغط على الصورة للمعاينة'}
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setReceiptDataUrl('');
                              setReceiptFileName('');
                              setReceiptCompressionMeta(null);
                            }}
                            className="p-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 cursor-pointer shrink-0"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {feedback && (
                    <div
                      className={`p-3 rounded-xl border text-xs font-bold flex items-center gap-2 ${
                        feedback.type === 'success'
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                          : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                      }`}
                    >
                      {feedback.type === 'success' ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                      ) : (
                        <AlertCircle className="w-4 h-4 shrink-0" />
                      )}
                      <span>{feedback.text}</span>
                    </div>
                  )}

                  {submitting && (
                    <div className="space-y-2">
                      <IndeterminateScanBar tone="cyan" />
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-3 rounded-xl bg-gradient-to-l from-indigo-600 to-cyan-600 hover:from-indigo-500 hover:to-cyan-500 text-white text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 shadow-lg transition-transform active:scale-[0.99] cursor-pointer disabled:opacity-50 btn-solid-white"
                  >
                    {submitting ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <Sparkles className="w-4 h-4" />
                    )}
                    <span>
                      {submitting ? 'جاري إرسال الطلب...' : t(lang, 'submit_topup')}
                    </span>
                  </button>
                </form>
              </>
            )}
          </div>
        )}
      </div>

      {/* Top-Up Requests & Verified Payment History (Segmented + Filtered + Numbered Pagination ≥10/page) */}
      <div className="cyber-glass android-card rounded-2xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <h3 className="text-sm font-black text-white flex items-center gap-2">
            <Clock className="w-4 h-4 text-cyan-400" />
            <span>
              {t(lang, 'pending_requests')} ({unifiedTopUpLog.length})
            </span>
          </h3>

          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-bold">
              {lang === 'en' ? 'Approved:' : lang === 'tr' ? 'Onaylı:' : 'المقبول:'}{' '}
              <span className="font-mono font-black" dir="ltr">
                +{formatCurrencyAmount(logSummary.approvedUsd, currency, rates)}
              </span>
            </span>
            {logSummary.pending > 0 && (
              <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 font-bold">
                {lang === 'en' ? 'Pending:' : lang === 'tr' ? 'Bekleyen:' : 'قيد المراجعة:'}{' '}
                <span className="font-mono font-black" dir="ltr">
                  {formatCurrencyAmount(logSummary.pendingUsd, currency, rates)}
                </span>
              </span>
            )}
          </div>
        </div>

        {/* Status Segmentation Tabs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {[
            {
              id: 'ALL' as const,
              label: lang === 'en' ? 'All' : lang === 'tr' ? 'Tümü' : 'الكل',
              count: logSummary.total,
              icon: CreditCard,
              activeCls: 'bg-indigo-600/25 border-cyan-400/60 text-cyan-200',
            },
            {
              id: 'APPROVED' as const,
              label: lang === 'en' ? 'Approved' : lang === 'tr' ? 'Onaylandı' : 'مقبول ومشحون',
              count: logSummary.approved,
              icon: CheckCircle2,
              activeCls: 'bg-emerald-500/20 border-emerald-400 text-emerald-200',
            },
            {
              id: 'PENDING' as const,
              label: lang === 'en' ? 'Pending' : lang === 'tr' ? 'İncelemede' : 'قيد المراجعة',
              count: logSummary.pending,
              icon: Clock,
              activeCls: 'bg-amber-500/20 border-amber-400 text-amber-200',
            },
            {
              id: 'REJECTED' as const,
              label: lang === 'en' ? 'Rejected' : lang === 'tr' ? 'Reddedildi' : 'مرفوض',
              count: logSummary.rejected,
              icon: XCircle,
              activeCls: 'bg-rose-500/20 border-rose-400 text-rose-200',
            },
          ].map((tab) => {
            const Icon = tab.icon;
            const isSelected = logStatusFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setLogStatusFilter(tab.id)}
                className={`p-2.5 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 transition-all cursor-pointer ${
                  isSelected
                    ? tab.activeCls
                    : 'bg-[#070A12] border-white/10 text-slate-400 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-1.5 truncate">
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{tab.label}</span>
                </span>
                <span className="px-2 py-0.5 rounded-md bg-black/30 font-mono text-[11px] shrink-0">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Search + Gateway + Date Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-2.5 rounded-xl bg-[#070A12] border border-white/10">
          <div className="relative sm:col-span-5">
            <Search
              className={`w-3.5 h-3.5 text-slate-400 absolute ${
                lang === 'ar' ? 'right-3' : 'left-3'
              } top-1/2 -translate-y-1/2 pointer-events-none`}
            />
            <input
              type="text"
              value={logSearchQuery}
              onChange={(e) => setLogSearchQuery(e.target.value)}
              placeholder={
                lang === 'en'
                  ? 'Search by reference, method, or amount...'
                  : lang === 'tr'
                  ? 'Referans, yöntem veya tutar ara...'
                  : 'ابحث برقم العملية، طريقة الدفع، أو المبلغ...'
              }
              className={`w-full ${
                lang === 'ar' ? 'pr-8 pl-3' : 'pl-8 pr-3'
              } py-1.5 rounded-lg bg-[#0B0F1A] border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400`}
            />
          </div>

          <div className="sm:col-span-4 flex items-center gap-1.5">
            <Filter className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <select
              value={logGatewayFilter}
              onChange={(e) => setLogGatewayFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#0B0F1A] border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400 cursor-pointer"
            >
              <option value="ALL">
                {lang === 'en'
                  ? 'All Payment Methods'
                  : lang === 'tr'
                  ? 'Tüm Ödeme Yöntemleri'
                  : 'كل طرق الدفع'}
              </option>
              {logGatewayOptions.map((gw) => (
                <option key={gw} value={gw}>
                  {gw}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-3 flex items-center gap-1.5">
            <select
              value={logDateFilter}
              onChange={(e) => setLogDateFilter(e.target.value as 'all' | 'today' | '7d' | '30d')}
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#0B0F1A] border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400 cursor-pointer"
            >
              <option value="all">
                {lang === 'en' ? 'All Time' : lang === 'tr' ? 'Tüm Zamanlar' : 'كل الأوقات'}
              </option>
              <option value="today">
                {lang === 'en' ? 'Today' : lang === 'tr' ? 'Bugün' : 'اليوم'}
              </option>
              <option value="7d">
                {lang === 'en' ? 'Last 7 Days' : lang === 'tr' ? 'Son 7 Gün' : 'آخر 7 أيام'}
              </option>
              <option value="30d">
                {lang === 'en' ? 'Last 30 Days' : lang === 'tr' ? 'Son 30 Gün' : 'آخر 30 يوم'}
              </option>
            </select>

            {(logStatusFilter !== 'ALL' ||
              logGatewayFilter !== 'ALL' ||
              logDateFilter !== 'all' ||
              logSearchQuery.trim() !== '') && (
              <button
                type="button"
                onClick={() => {
                  setLogStatusFilter('ALL');
                  setLogGatewayFilter('ALL');
                  setLogDateFilter('all');
                  setLogSearchQuery('');
                }}
                title={lang === 'en' ? 'Reset' : lang === 'tr' ? 'Sıfırla' : 'إعادة ضبط'}
                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-cyan-300 shrink-0 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {filteredTopUpLog.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-400">
            {unifiedTopUpLog.length === 0
              ? t(lang, 'no_transactions')
              : lang === 'en'
              ? 'No top-up requests match the selected filters.'
              : lang === 'tr'
              ? 'Seçili filtrelere uygun yükleme talebi bulunamadı.'
              : 'لا توجد طلبات شحن مطابقة للفلاتر المحددة.'}
          </div>
        ) : (
          <>
            <div className="space-y-2">
              {paginatedTopUpLog.map((entry, idx) => {
                const isPendingReq = entry.status === 'PENDING';
                const rowNumber = (logPage - 1) * logPageSize + idx + 1;
                const locale = lang === 'ar' ? 'ar-SY' : lang === 'tr' ? 'tr-TR' : 'en-US';
                return (
                  <div
                    key={entry.id}
                    className={`p-3 rounded-xl bg-[#070A12] border flex flex-wrap items-center justify-between gap-2.5 ${
                      isPendingReq
                        ? 'scan-surface-sheen border-amber-500/35'
                        : entry.status === 'REJECTED'
                        ? 'border-rose-500/25'
                        : 'border-white/10'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-7 h-7 rounded-lg bg-white/5 border border-white/10 text-[10px] font-mono font-bold text-slate-400 flex items-center justify-center shrink-0">
                        {rowNumber}
                      </span>
                      {isPendingReq && !entry.receiptImageUrl && (
                        <WaitingSignalOrb size="sm" tone="amber" variant="radar" />
                      )}
                      {entry.receiptImageUrl && (
                        <img
                          src={entry.receiptImageUrl}
                          alt="Receipt"
                          onClick={() =>
                            setLightboxImage({
                              src: entry.receiptImageUrl!,
                              title: `${entry.gatewayLabel} #${entry.referenceId}`,
                            })
                          }
                          className="w-10 h-10 rounded-lg object-cover border border-cyan-500/40 cursor-pointer shrink-0"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold text-white truncate">
                          {entry.gatewayLabel}
                        </div>
                        <div className="text-[11px] font-mono text-slate-400 break-all">
                          <span className="text-cyan-300">#{entry.referenceId}</span>
                          {entry.amountOriginal && entry.currencyOriginal
                            ? ` · ${entry.amountOriginal.toLocaleString('en-US')} ${entry.currencyOriginal} (≈ $${entry.usdAmount.toFixed(2)})`
                            : ` · $${entry.usdAmount.toFixed(2)} USD`}
                          {entry.createdAt > 0
                            ? ` · ${new Date(entry.createdAt).toLocaleString(locale)}`
                            : ''}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`text-xs font-mono font-black ${
                          entry.status === 'APPROVED'
                            ? 'text-emerald-400'
                            : entry.status === 'REJECTED'
                            ? 'text-rose-400 line-through'
                            : 'text-amber-300'
                        }`}
                        dir="ltr"
                      >
                        {entry.status === 'APPROVED' ? '+' : ''}
                        {formatCurrencyAmount(entry.usdAmount, currency, rates)}
                      </span>
                      <span
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-bold shrink-0 ${
                          entry.status === 'APPROVED'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : entry.status === 'REJECTED'
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-amber-500/20 text-amber-300'
                        }`}
                      >
                        {entry.status === 'PENDING'
                          ? t(lang, 'status_pending')
                          : entry.status === 'APPROVED'
                          ? t(lang, 'status_approved')
                          : `${t(lang, 'status_rejected')}${
                              entry.rejectionReason ? `: ${translateCms(entry.rejectionReason)}` : ''
                            }`}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            <AdminPagination
              lang={lang}
              currentPage={logPage}
              totalItems={filteredTopUpLog.length}
              pageSize={logPageSize}
              pageSizeOptions={[10, 20, 50]}
              onPageSizeChange={(size) => {
                setLogPageSize(size);
                setLogPage(1);
              }}
              onPageChange={setLogPage}
              itemLabel={lang === 'en' ? 'top-ups' : lang === 'tr' ? 'yükleme' : 'عملية شحن'}
            />
          </>
        )}
      </div>
    </div>
  );
};
