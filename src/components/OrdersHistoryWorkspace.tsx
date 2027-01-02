import React, { useState, useMemo, useEffect } from 'react';
import {
  MessageSquare,
  Wifi,
  Clock,
  CheckCircle2,
  XCircle,
  Copy,
  Check,
  Search,
  QrCode,
  ShieldCheck,
  CreditCard,
  Radio,
  Lock,
  ShoppingCart,
  Loader2,
  Filter,
  ShoppingBag,
  KeyRound,
  BookOpen,
  Sparkles,
  RefreshCw,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import {
  ActiveSmsOrder,
  ActiveESimOrder,
  DigitalOrderRecord,
  PaymentTransaction,
  TopUpOrderRequest,
  SupportedCurrency,
  AppLanguage,
} from '../types';
import {
  formatCurrencyAmount,
  ExchangeRatesConfig,
} from '../services/hybridSyncEngine';
import { CountryFlagSvg, ServiceBrandIcon } from './BrandVisuals';
import { DigitalBrandIcon } from './DigitalBrandIcon';
import { cleanDigitalProductTitle, parseDigitalDescription } from '../utils/digitalFormatters';
import { useDigitalTranslations } from '../services/digitalTranslator';
import { useDigitalAiGuide } from '../services/digitalAiGuide';
import { getAllCodesForOrder, getSyncedNowMs } from './LiveOtpPanel';
import { AdminPagination } from './AdminPagination';
import { getLocalizedServiceName } from '../i18n';
import {
  useAutoTranslateBatch,
  getCleanPaymentMethodName,
} from '../services/dynamicTranslator';

interface OrdersHistoryWorkspaceProps {
  lang?: AppLanguage;
  smsOrders: ActiveSmsOrder[];
  esimOrders: ActiveESimOrder[];
  digitalOrders?: DigitalOrderRecord[];
  paymentHistory: PaymentTransaction[];
  topUpRequests?: TopUpOrderRequest[];
  currency: SupportedCurrency;
  rates: ExchangeRatesConfig;
  onOpenOtpModal?: () => void;
  onSmsOrderAction?: (
    orderId: string,
    action: 'READY_1' | 'RETRY_3' | 'COMPLETE_6' | 'CANCEL_8'
  ) => Promise<void>;
  onBuyAgain?: (order: ActiveSmsOrder) => void;
  buyingAgainOrderId?: string | null;
  initialCategory?: OrdersMainCategory;
  initialCategoryNonce?: number;
}

type OrdersMainCategory = 'sms' | 'esim' | 'digital' | 'payments';
type SmsFilterStatus = 'all' | 'active' | 'completed' | 'cancelled';
type ESimFilterStatus = 'all' | 'active' | 'cancelled';
type TopUpFilterStatus = 'all' | 'APPROVED' | 'PENDING' | 'REJECTED';
type DateRangeFilter = 'all' | 'today' | '7d' | '30d';

const ORDERS_COPY: Record<
  AppLanguage,
  {
    title: string;
    subtitle: string;
    searchPlaceholder: string;
    catSms: string;
    catEsim: string;
    catDigital: string;
    catPayments: string;
    emptyDigital: string;
    digDelivered: string;
    digPending: string;
    digPendingNote: string;
    digManualPending: string;
    digManualPendingNote: string;
    digManualNoteLabel: string;
    digCancelled: string;
    digCopyAll: string;
    digUser: string;
    digPass: string;
    digVerify: string;
    digExpiry: string;
    digQty: string;
    smsAll: string;
    smsActive: string;
    smsCompleted: string;
    smsCancelled: string;
    esimAll: string;
    esimActive: string;
    esimCancelled: string;
    emptySms: string;
    emptyEsim: string;
    emptyPayments: string;
    statusCompleted: string;
    statusCodeArrived: string;
    statusCancelled: string;
    statusActivating: string;
    copyNumber: string;
    copied: string;
    codeNumber: string;
    codeReceived: string;
    latest: string;
    copyCode: string;
    openOtpPopup: string;
    requestAnotherSms: string;
    finishActivation: string;
    cancelRefund: string;
    cancelWaitPrefix: string;
    showMoreOrders: string;
    showMoreEsims: string;
    showMorePayments: string;
    days: string;
    esimCancelledLabel: string;
    esimPendingLabel: string;
    esimPendingNote: string;
    esimReadyLabel: string;
    hideInstallData: string;
    showInstallData: string;
    refLabel: string;
    confirmed: string;
    buyAgain: string;
    payAll: string;
    payApproved: string;
    payPending: string;
    payRejected: string;
    allGateways: string;
    dateAll: string;
    dateToday: string;
    date7d: string;
    date30d: string;
    payItemLabel: string;
    statusPending: string;
    statusRejected: string;
    totalApprovedLabel: string;
    resetFilters: string;
  }
> = {
  ar: {
    title: 'إدارة ومتابعة الطلبات الموحّدة',
    subtitle: 'عرض منظم ومقسّم حسب الحالة لأرقام التفعيل (SMS) وشرائح الإنترنت (eSIM) وسجل الشحن',
    searchPlaceholder: 'ابحث بالرقم، الخدمة، الكود، المرجع...',
    catSms: 'الأرقام SMS',
    catEsim: 'شرائح eSIM',
    catDigital: 'المنتجات الرقمية',
    catPayments: 'الشحن',
    emptyDigital: 'لا توجد طلبات منتجات رقمية ضمن البحث الحالي.',
    digDelivered: 'تم التسليم بنجاح',
    digPending: 'قيد التنفيذ الآلي',
    digPendingNote: 'جاري تجهيز الحساب أو تفعيل الترقية تلقائياً الآن، وسيتم إشعارك فور التسليم.',
    digManualPending: 'قيد التنفيذ والتسليم اليدوي',
    digManualPendingNote: 'تم استلام طلبك بنجاح وسيقوم فريق المتجر بتجهيزه وتسليمه لك في أقرب وقت.',
    digManualNoteLabel: 'ملاحظة الإدارة:',
    digCancelled: 'ملغي ومسترد',
    digCopyAll: 'نسخ كامل البيانات',
    digUser: 'الحساب / الإيميل:',
    digPass: 'كلمة المرور:',
    digVerify: 'إيميل التحقق:',
    digExpiry: 'الصلاحية:',
    digQty: 'الكمية',
    smsAll: 'كل الأرقام',
    smsActive: 'جاري التفعيل',
    smsCompleted: 'مفعّل ومكتمل',
    smsCancelled: 'ملغي / منتهي',
    esimAll: 'كل الشرائح',
    esimActive: 'نشطة / جاهزة',
    esimCancelled: 'ملغاة / منتهية',
    emptySms: 'لا توجد طلبات أرقام ضمن هذا التصنيف حالياً.',
    emptyEsim: 'لا توجد شرائح eSIM ضمن هذا التصنيف حالياً.',
    emptyPayments: 'لا توجد عمليات شحن رصيد مطابقة للفلتر الحالي.',
    statusCompleted: 'مفعّل ومكتمل',
    statusCodeArrived: 'وصل الكود بنجاح',
    statusCancelled: 'ملغي ومسترد',
    statusActivating: 'جاري التفعيل',
    copyNumber: 'نسخ الرقم',
    copied: 'تم!',
    codeNumber: 'كود التفعيل #',
    codeReceived: 'كود التفعيل المستلم',
    latest: 'الأحدث',
    copyCode: 'نسخ الكود',
    openOtpPopup: 'فتح نافذة التفعيل المباشرة',
    requestAnotherSms: 'طلب رسالة ثانية',
    finishActivation: 'إنهاء التفعيل',
    cancelRefund: 'إلغاء الرقم واسترداد الرصيد',
    cancelWaitPrefix: 'الإلغاء متاح خلال',
    showMoreOrders: 'عرض المزيد',
    showMoreEsims: 'عرض المزيد',
    showMorePayments: 'عرض المزيد',
    days: 'يوم',
    esimCancelledLabel: 'ملغاة ومستردة',
    esimPendingLabel: 'قيد التجهيز والتفعيل',
    esimPendingNote: 'جاري تجهيز كود التفعيل ورمز QR تلقائياً الآن، سيظهر هنا فور جهوزيته.',
    esimReadyLabel: 'فعالة وجاهزة للتثبيت',
    hideInstallData: 'إخفاء بيانات التثبيت',
    showInstallData: 'عرض SM-DP+ وكود التفعيل',
    refLabel: 'رقم المرجع:',
    confirmed: 'مقبول ومشحون ✓',
    buyAgain: 'شراء مرة أخرى',
    payAll: 'كل الطلبات',
    payApproved: 'مقبول ومشحون',
    payPending: 'قيد المراجعة',
    payRejected: 'مرفوض',
    allGateways: 'كل طرق الدفع',
    dateAll: 'كل الأوقات',
    dateToday: 'اليوم',
    date7d: 'آخر 7 أيام',
    date30d: 'آخر 30 يوم',
    payItemLabel: 'عملية شحن',
    statusPending: 'قيد المراجعة',
    statusRejected: 'مرفوض',
    totalApprovedLabel: 'إجمالي الشحن المقبول:',
    resetFilters: 'إعادة ضبط الفلاتر',
  },
  tr: {
    title: 'Birleşik Sipariş Geçmişi',
    subtitle: 'SMS aktivasyon numaraları, eSIM paketleri ve bakiye yüklemelerini duruma göre takip edin',
    searchPlaceholder: 'Numara, servis, kod veya referans ara...',
    catSms: 'SMS Numaraları',
    catEsim: 'eSIM Kartlar',
    catDigital: 'Dijital Ürünler',
    catPayments: 'Yüklemeler',
    emptyDigital: 'Henüz dijital ürün siparişiniz yok.',
    digDelivered: 'Teslim Edildi',
    digPending: 'Otomatik İşleniyor',
    digPendingNote: 'Hesap bilgileri otomatik olarak hazırlanıyor, hazır olduğunda burada görünecektir.',
    digManualPending: 'Manuel Teslimat Bekliyor',
    digManualPendingNote: 'Siparişiniz alındı; ekibimiz en kısa sürede manuel olarak teslim edecektir.',
    digManualNoteLabel: 'Yönetici Notu:',
    digCancelled: 'İptal & İade Edildi',
    digCopyAll: 'Tüm Bilgileri Kopyala',
    digUser: 'Kullanıcı / E-posta:',
    digPass: 'Şifre:',
    digVerify: 'Doğrulama E-postası:',
    digExpiry: 'Bitiş:',
    digQty: 'Adet',
    smsAll: 'Tüm Numaralar',
    smsActive: 'Aktive Ediliyor',
    smsCompleted: 'Tamamlandı',
    smsCancelled: 'İptal / Süresi Doldu',
    esimAll: 'Tüm eSIMler',
    esimActive: 'Aktif / Hazır',
    esimCancelled: 'İptal / Süresi Doldu',
    emptySms: 'Bu kategoride henüz SMS numarası yok.',
    emptyEsim: 'Bu kategoride henüz eSIM siparişi yok.',
    emptyPayments: 'Seçili filtrelere uygun bakiye yükleme işlemi yok.',
    statusCompleted: 'Aktive Edildi',
    statusCodeArrived: 'Kod Geldi',
    statusCancelled: 'İptal & İade Edildi',
    statusActivating: 'Aktive Ediliyor',
    copyNumber: 'Numarayı Kopyala',
    copied: 'Kopyalandı!',
    codeNumber: 'Doğrulama Kodu #',
    codeReceived: 'Alınan Doğrulama Kodu',
    latest: 'En Yeni',
    copyCode: 'Kodu Kopyala',
    openOtpPopup: 'Canlı OTP Penceresini Aç',
    requestAnotherSms: 'İkinci Mesaj İste',
    finishActivation: 'Aktivasyonu Tamamla',
    cancelRefund: 'İptal Et & İade Al',
    cancelWaitPrefix: 'İptal için',
    showMoreOrders: 'Daha Fazla Göster',
    showMoreEsims: 'Daha Fazla Göster',
    showMorePayments: 'Daha Fazla Göster',
    days: 'gün',
    esimCancelledLabel: 'İptal & İade Edildi',
    esimPendingLabel: 'Hazırlanıyor',
    esimPendingNote: 'QR kodu ve kurulum bilgileri otomatik olarak hazırlanıyor, hazır olduğunda burada görünecektir.',
    esimReadyLabel: 'Aktif ve Kuruluma Hazır',
    hideInstallData: 'Kurulum Bilgilerini Gizle',
    showInstallData: 'SM-DP+ ve Aktivasyon Kodunu Göster',
    refLabel: 'Referans No:',
    confirmed: 'Onaylandı ✓',
    buyAgain: 'Tekrar Satın Al',
    payAll: 'Tümü',
    payApproved: 'Onaylandı',
    payPending: 'İncelemede',
    payRejected: 'Reddedildi',
    allGateways: 'Tüm Ödeme Yöntemleri',
    dateAll: 'Tüm Zamanlar',
    dateToday: 'Bugün',
    date7d: 'Son 7 Gün',
    date30d: 'Son 30 Gün',
    payItemLabel: 'yükleme',
    statusPending: 'İncelemede',
    statusRejected: 'Reddedildi',
    totalApprovedLabel: 'Onaylanan Toplam:',
    resetFilters: 'Filtreleri Sıfırla',
  },
  en: {
    title: 'Unified Orders & History',
    subtitle: 'Organized tracking for virtual SMS numbers, eSIM profiles, and wallet top-ups',
    searchPlaceholder: 'Search by number, service, code, reference...',
    catSms: 'SMS Numbers',
    catEsim: 'eSIM Profiles',
    catDigital: 'Digital Products',
    catPayments: 'Top-Ups',
    emptyDigital: 'No digital product orders found.',
    digDelivered: 'Delivered',
    digPending: 'Auto-Delivering',
    digPendingNote: 'Your order is being processed automatically and will appear here as soon as ready.',
    digManualPending: 'Manual Delivery Pending',
    digManualPendingNote: 'Your order has been received and our store team will deliver it manually shortly.',
    digManualNoteLabel: 'Store Note:',
    digCancelled: 'Cancelled & Refunded',
    digCopyAll: 'Copy All Credentials',
    digUser: 'User/Email:',
    digPass: 'Password:',
    digVerify: 'Verify Email:',
    digExpiry: 'Expiry:',
    digQty: 'Qty',
    smsAll: 'All Numbers',
    smsActive: 'Activating',
    smsCompleted: 'Activated',
    smsCancelled: 'Cancelled / Expired',
    esimAll: 'All eSIMs',
    esimActive: 'Active / Ready',
    esimCancelled: 'Cancelled / Expired',
    emptySms: 'No SMS number orders in this category yet.',
    emptyEsim: 'No eSIM orders in this category yet.',
    emptyPayments: 'No wallet top-up transactions match the current filter.',
    statusCompleted: 'Activated',
    statusCodeArrived: 'Code Received',
    statusCancelled: 'Cancelled & Refunded',
    statusActivating: 'Activating',
    copyNumber: 'Copy Number',
    copied: 'Copied!',
    codeNumber: 'Verification Code #',
    codeReceived: 'Received Verification Code',
    latest: 'Latest',
    copyCode: 'Copy Code',
    openOtpPopup: 'Open Live OTP Window',
    requestAnotherSms: 'Request Another SMS',
    finishActivation: 'Finish Activation',
    cancelRefund: 'Cancel & Refund',
    cancelWaitPrefix: 'Cancel in',
    showMoreOrders: 'Show More',
    showMoreEsims: 'Show More',
    showMorePayments: 'Show More',
    days: 'days',
    esimCancelledLabel: 'Cancelled & Refunded',
    esimPendingLabel: 'Provisioning',
    esimPendingNote: 'Your QR code and installation credentials are being prepared automatically and will appear here shortly.',
    esimReadyLabel: 'Active & Ready to Install',
    hideInstallData: 'Hide Installation Details',
    showInstallData: 'Show SM-DP+ & Activation Code',
    refLabel: 'Reference:',
    confirmed: 'Approved ✓',
    buyAgain: 'Buy Again',
    payAll: 'All',
    payApproved: 'Approved',
    payPending: 'Pending',
    payRejected: 'Rejected',
    allGateways: 'All Payment Methods',
    dateAll: 'All Time',
    dateToday: 'Today',
    date7d: 'Last 7 Days',
    date30d: 'Last 30 Days',
    payItemLabel: 'top-ups',
    statusPending: 'Pending',
    statusRejected: 'Rejected',
    totalApprovedLabel: 'Total Approved:',
    resetFilters: 'Reset Filters',
  },
};

export const OrdersHistoryWorkspace: React.FC<OrdersHistoryWorkspaceProps> = ({
  lang = 'ar',
  smsOrders,
  esimOrders,
  digitalOrders = [],
  paymentHistory,
  topUpRequests = [],
  currency,
  rates,
  onOpenOtpModal,
  onSmsOrderAction,
  onBuyAgain,
  buyingAgainOrderId = null,
  initialCategory = 'sms',
  initialCategoryNonce = 0,
}) => {
  const c = ORDERS_COPY[lang];
  const isRtl = lang === 'ar';
  const locale = lang === 'ar' ? 'ar-SY' : lang === 'tr' ? 'tr-TR' : 'en-US';

  const [category, setCategory] = useState<OrdersMainCategory>(initialCategory);

  useEffect(() => {
    setCategory(initialCategory);
  }, [initialCategory, initialCategoryNonce]);
  const [smsFilter, setSmsFilter] = useState<SmsFilterStatus>('all');
  const [esimFilter, setEsimFilter] = useState<ESimFilterStatus>('all');
  const [topUpStatusFilter, setTopUpStatusFilter] = useState<TopUpFilterStatus>('all');
  const [topUpGatewayFilter, setTopUpGatewayFilter] = useState<string>('ALL');
  const [topUpDateFilter, setTopUpDateFilter] = useState<DateRangeFilter>('all');
  const [paymentsPage, setPaymentsPage] = useState(1);
  const [paymentsPageSize, setPaymentsPageSize] = useState(10);
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [expandedESimId, setExpandedESimId] = useState<string | null>(null);

  const [smsVisible, setSmsVisible] = useState(10);
  const [esimVisible, setEsimVisible] = useState(10);
  const [digitalVisible, setDigitalVisible] = useState(10);
  const [nowTs, setNowTs] = useState(() => Date.now());
  const [busyCancelId, setBusyCancelId] = useState<string | null>(null);

  useEffect(() => {
    const hasWaiting = smsOrders.some((o) =>
      ['WAITING_SMS', 'READY_SENT', 'WAIT_RETRY', 'WAIT_RESEND'].includes(o.status)
    );
    if (!hasWaiting) return;
    const id = setInterval(() => setNowTs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [smsOrders]);

  const syncedNowTs = useMemo(() => {
    void nowTs;
    return getSyncedNowMs();
  }, [nowTs]);

  const handleSmsCancelClick = async (orderId: string) => {
    if (!onSmsOrderAction || busyCancelId) return;
    setBusyCancelId(orderId);
    try {
      await onSmsOrderAction(orderId, 'CANCEL_8');
    } finally {
      setBusyCancelId(null);
    }
  };

  // Unified deduplicated Top-Up & Payment Ledger
  const unifiedTopUps = useMemo(() => {
    type UnifiedEntry = {
      id: string;
      referenceId: string;
      gatewayLabelRaw: string;
      gatewayLabel: string;
      status: 'APPROVED' | 'PENDING' | 'REJECTED';
      usdAmount: number;
      amountOriginal?: number;
      currencyOriginal?: string;
      createdAt: number;
      rejectionReason?: string;
    };

    const items: UnifiedEntry[] = [];
    const seenRefs = new Set<string>();

    for (const req of topUpRequests) {
      const refKey = String(req.referenceId || req.id).trim().toLowerCase();
      seenRefs.add(refKey);
      items.push({
        id: `req-${req.id}`,
        referenceId: req.referenceId,
        gatewayLabelRaw: req.gatewayNameAr,
        gatewayLabel: getCleanPaymentMethodName(req.gatewayNameAr, lang),
        status: req.status,
        usdAmount: req.equivalentUsd,
        amountOriginal: req.amountOriginal,
        currencyOriginal: req.currencyOriginal,
        createdAt: req.createdAt || 0,
        rejectionReason: req.rejectionReason,
      });
    }

    for (const tx of paymentHistory) {
      const refKey = String(tx.referenceId || tx.id).trim().toLowerCase();
      if (seenRefs.has(refKey)) continue;
      seenRefs.add(refKey);
      items.push({
        id: `tx-${tx.id}`,
        referenceId: tx.referenceId,
        gatewayLabelRaw: tx.gatewayLabelAr,
        gatewayLabel: getCleanPaymentMethodName(tx.gatewayLabelAr, lang),
        status: 'APPROVED',
        usdAmount: tx.creditedUsd,
        createdAt: tx.createdAt || 0,
      });
    }

    items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return items;
  }, [topUpRequests, paymentHistory, lang]);

  const topUpGatewayOptions = useMemo(() => {
    const set = new Set<string>();
    for (const item of unifiedTopUps) {
      if (item.gatewayLabel) set.add(item.gatewayLabel);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [unifiedTopUps]);

  const topUpCounts = useMemo(() => {
    let approved = 0;
    let pending = 0;
    let rejected = 0;
    let approvedUsd = 0;
    for (const item of unifiedTopUps) {
      if (item.status === 'APPROVED') {
        approved += 1;
        approvedUsd += item.usdAmount;
      } else if (item.status === 'PENDING') {
        pending += 1;
      } else {
        rejected += 1;
      }
    }
    return { all: unifiedTopUps.length, approved, pending, rejected, approvedUsd };
  }, [unifiedTopUps]);

  const filteredTopUps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const now = Date.now();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayTs = startOfToday.getTime();

    return unifiedTopUps.filter((item) => {
      if (topUpStatusFilter !== 'all' && item.status !== topUpStatusFilter) return false;
      if (topUpGatewayFilter !== 'ALL' && item.gatewayLabel !== topUpGatewayFilter) return false;
      if (topUpDateFilter === 'today' && item.createdAt < todayTs) return false;
      if (topUpDateFilter === '7d' && item.createdAt < now - 7 * 86_400_000) return false;
      if (topUpDateFilter === '30d' && item.createdAt < now - 30 * 86_400_000) return false;
      if (q) {
        const hay = `${item.referenceId} ${item.gatewayLabel} ${item.gatewayLabelRaw} ${item.usdAmount.toFixed(2)} ${item.amountOriginal ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [unifiedTopUps, topUpStatusFilter, topUpGatewayFilter, topUpDateFilter, searchQuery]);

  const paginatedTopUps = useMemo(() => {
    const start = (paymentsPage - 1) * paymentsPageSize;
    return filteredTopUps.slice(start, start + paymentsPageSize);
  }, [filteredTopUps, paymentsPage, paymentsPageSize]);

  const dynamicTexts = useMemo(() => {
    const arr: (string | undefined)[] = [];
    paginatedTopUps.forEach((p) => arr.push(p.gatewayLabelRaw, p.rejectionReason));
    smsOrders.slice(0, smsVisible).forEach((o) => arr.push(o.countryNameAr));
    esimOrders.slice(0, esimVisible).forEach((e) => arr.push(e.countryNameAr, e.dataLabelAr));
    return arr;
  }, [paginatedTopUps, smsOrders, smsVisible, esimOrders, esimVisible]);

  const translateDynamic = useAutoTranslateBatch(dynamicTexts, lang);

  const digitalTextsToTranslate = useMemo(() => {
    const arr: (string | undefined)[] = [];
    digitalOrders.slice(0, digitalVisible).forEach((d) => {
      arr.push(cleanDigitalProductTitle(d.productName), d.manualDeliveryNote);
    });
    return arr;
  }, [digitalOrders, digitalVisible]);
  const translateDigital = useDigitalTranslations(digitalTextsToTranslate, lang);

  useEffect(() => {
    setSmsVisible(10);
    setEsimVisible(10);
    setDigitalVisible(10);
    setPaymentsPage(1);
  }, [category, smsFilter, esimFilter, topUpStatusFilter, topUpGatewayFilter, topUpDateFilter, searchQuery, paymentsPageSize]);

  const formatPrice = (usd: number) => formatCurrencyAmount(usd, currency, rates);

  const handleCopy = (val: string, key: string) => {
    navigator.clipboard.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const smsClassified = useMemo(() => {
    const active: ActiveSmsOrder[] = [];
    const completed: ActiveSmsOrder[] = [];
    const cancelled: ActiveSmsOrder[] = [];

    for (const o of smsOrders) {
      const notExpired = o.expiresAt > nowTs;
      const codes = getAllCodesForOrder(o);
      if (o.status === 'CANCELLED' || o.status === 'EXPIRED') {
        cancelled.push(o);
      } else if (o.status === 'COMPLETED' || o.status === 'SMS_RECEIVED' || codes.length > 0) {
        completed.push(o);
      } else if (['WAITING_SMS', 'READY_SENT', 'WAIT_RETRY', 'WAIT_RESEND'].includes(o.status)) {
        if (notExpired) {
          active.push(o);
        } else {
          cancelled.push(o);
        }
      } else {
        completed.push(o);
      }
    }

    return { active, completed, cancelled };
  }, [smsOrders, nowTs]);

  const filteredSmsOrders = useMemo(() => {
    const base =
      smsFilter === 'active'
        ? smsClassified.active
        : smsFilter === 'completed'
        ? smsClassified.completed
        : smsFilter === 'cancelled'
        ? smsClassified.cancelled
        : smsOrders;

    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (o) =>
        o.serviceNameAr.toLowerCase().includes(q) ||
        o.countryNameAr.toLowerCase().includes(q) ||
        o.phoneNumber.toLowerCase().includes(q) ||
        o.activationId.toLowerCase().includes(q) ||
        (o.smsCode && o.smsCode.includes(q))
    );
  }, [smsOrders, smsClassified, smsFilter, searchQuery]);

  const esimClassified = useMemo(() => {
    const active = esimOrders.filter(
      (e) => e.status === 'ACTIVE' || e.status === 'READY_TO_INSTALL'
    );
    const cancelled = esimOrders.filter(
      (e) => e.status === 'CANCELLED' || e.status === 'EXPIRED'
    );
    return { active, cancelled };
  }, [esimOrders]);

  const filteredESimOrders = useMemo(() => {
    const base =
      esimFilter === 'active'
        ? esimClassified.active
        : esimFilter === 'cancelled'
        ? esimClassified.cancelled
        : esimOrders;

    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (e) =>
        e.countryNameAr.toLowerCase().includes(q) ||
        e.iccid.toLowerCase().includes(q) ||
        e.dataLabelAr.toLowerCase().includes(q)
    );
  }, [esimOrders, esimClassified, esimFilter, searchQuery]);

  const filteredDigitalOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return digitalOrders;
    return digitalOrders.filter(
      (d) =>
        d.productName.toLowerCase().includes(q) ||
        d.id.toLowerCase().includes(q) ||
        (d.customerEmail && d.customerEmail.toLowerCase().includes(q)) ||
        (d.upstreamOrderCode && d.upstreamOrderCode.toLowerCase().includes(q))
    );
  }, [digitalOrders, searchQuery]);

  return (
    <div className="space-y-4">
      <div className="cyber-glass rounded-2xl p-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-black text-white">{c.title}</h2>
            <p className="text-xs text-slate-400">{c.subtitle}</p>
          </div>

          <div className="relative w-full sm:w-72">
            <Search
              className={`w-4 h-4 text-slate-400 absolute ${
                isRtl ? 'right-3' : 'left-3'
              } top-1/2 -translate-y-1/2 pointer-events-none`}
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={c.searchPlaceholder}
              className={`w-full ${
                isRtl ? 'pr-9 pl-3' : 'pl-9 pr-3'
              } py-2 text-xs rounded-xl bg-[#070A12] border border-white/10 text-white focus:outline-none focus:border-cyan-400`}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-1.5 rounded-xl bg-[#070A12] border border-white/10">
          <button
            type="button"
            onClick={() => setCategory('sms')}
            className={`py-2.5 px-3 rounded-lg text-xs font-extrabold transition-all flex items-center justify-center gap-2 cursor-pointer ${
              category === 'sms'
                ? 'bg-gradient-to-l from-indigo-600 to-cyan-600 text-white btn-solid-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <MessageSquare className="w-4 h-4 shrink-0" />
            <span>
              {c.catSms} ({smsOrders.length})
            </span>
          </button>

          <button
            type="button"
            onClick={() => setCategory('esim')}
            className={`py-2.5 px-3 rounded-lg text-xs font-extrabold transition-all flex items-center justify-center gap-2 cursor-pointer ${
              category === 'esim'
                ? 'bg-gradient-to-l from-indigo-600 to-cyan-600 text-white btn-solid-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Wifi className="w-4 h-4 shrink-0" />
            <span>
              {c.catEsim} ({esimOrders.length})
            </span>
          </button>

          <button
            type="button"
            onClick={() => setCategory('digital')}
            className={`py-2.5 px-3 rounded-lg text-xs font-extrabold transition-all flex items-center justify-center gap-2 cursor-pointer ${
              category === 'digital'
                ? 'bg-gradient-to-l from-indigo-600 to-cyan-600 text-white btn-solid-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <ShoppingBag className="w-4 h-4 shrink-0" />
            <span>
              {c.catDigital} ({digitalOrders.length})
            </span>
          </button>

          <button
            type="button"
            onClick={() => setCategory('payments')}
            className={`py-2.5 px-3 rounded-lg text-xs font-extrabold transition-all flex items-center justify-center gap-2 cursor-pointer ${
              category === 'payments'
                ? 'bg-gradient-to-l from-indigo-600 to-cyan-600 text-white btn-solid-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <CreditCard className="w-4 h-4 shrink-0" />
            <span>
              {c.catPayments} ({unifiedTopUps.length})
            </span>
          </button>
        </div>

        {category === 'sms' && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              {
                id: 'all',
                label: c.smsAll,
                count: smsOrders.length,
                icon: MessageSquare,
                activeCls: 'bg-indigo-600/25 border-cyan-400/60 text-cyan-200',
              },
              {
                id: 'active',
                label: c.smsActive,
                count: smsClassified.active.length,
                icon: Clock,
                activeCls: 'bg-cyan-500/20 border-cyan-400 text-cyan-200',
              },
              {
                id: 'completed',
                label: c.smsCompleted,
                count: smsClassified.completed.length,
                icon: ShieldCheck,
                activeCls: 'bg-emerald-500/20 border-emerald-400 text-emerald-200',
              },
              {
                id: 'cancelled',
                label: c.smsCancelled,
                count: smsClassified.cancelled.length,
                icon: XCircle,
                activeCls: 'bg-rose-500/20 border-rose-400 text-rose-200',
              },
            ].map((tab) => {
              const Icon = tab.icon;
              const isSelected = smsFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSmsFilter(tab.id as SmsFilterStatus)}
                  className={`p-2.5 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 transition-all cursor-pointer ${
                    isSelected
                      ? tab.activeCls
                      : 'bg-[#070A12] border-white/10 text-slate-400 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{tab.label}</span>
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-black/30 font-mono text-[11px]">
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {category === 'esim' && (
          <div className="grid grid-cols-3 gap-2">
            {[
              { id: 'all', label: c.esimAll, count: esimOrders.length },
              { id: 'active', label: c.esimActive, count: esimClassified.active.length },
              { id: 'cancelled', label: c.esimCancelled, count: esimClassified.cancelled.length },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setEsimFilter(tab.id as ESimFilterStatus)}
                className={`p-2.5 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 transition-all cursor-pointer ${
                  esimFilter === tab.id
                    ? 'bg-indigo-600/25 border-cyan-400/60 text-cyan-200'
                    : 'bg-[#070A12] border-white/10 text-slate-400 hover:text-white'
                }`}
              >
                <span>{tab.label}</span>
                <span className="px-2 py-0.5 rounded-md bg-black/30 font-mono text-[11px]">
                  {tab.count}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* SMS Orders */}
      {category === 'sms' && (
        <div className="cyber-glass rounded-2xl p-4 space-y-3">
          {filteredSmsOrders.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">{c.emptySms}</div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredSmsOrders.slice(0, smsVisible).map((o) => {
                  const allCodes = getAllCodesForOrder(o);
                  const isWaiting = [
                    'WAITING_SMS',
                    'READY_SENT',
                    'WAIT_RETRY',
                    'WAIT_RESEND',
                  ].includes(o.status);
                  const isCancelled = o.status === 'CANCELLED' || o.status === 'EXPIRED';
                  const isExecuted =
                    !isCancelled &&
                    (o.status === 'COMPLETED' || o.status === 'SMS_RECEIVED' || allCodes.length > 0);
                  const isBuyingThisAgain = buyingAgainOrderId === o.id;
                  const displayService = getLocalizedServiceName(
                    {
                      code: o.serviceCode,
                      nameAr: o.serviceNameAr,
                      nameEn: o.serviceNameAr,
                    },
                    lang
                  );

                  return (
                    <div
                      key={o.id}
                      className="p-3.5 rounded-xl bg-[#070A12] border border-white/10 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <ServiceBrandIcon
                            code={o.serviceCode}
                            className="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-extrabold text-white truncate">
                                {displayService}
                              </span>
                              <CountryFlagSvg iso2={o.iso2} className="w-4 h-3 rounded-[2px]" />
                              <span className="text-[11px] text-slate-400 truncate">
                                {translateDynamic(o.countryNameAr)}
                              </span>
                            </div>
                            <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                              #{o.activationId} · {new Date(o.createdAt).toLocaleString(locale)}
                            </div>
                          </div>
                        </div>

                        <div className="text-end shrink-0">
                          <div className="text-xs font-mono font-black text-cyan-300">
                            {formatPrice(o.priceUsd)}
                          </div>
                          <span
                            className={`inline-block mt-0.5 text-[10px] font-bold px-2 py-0.5 rounded-md ${
                              isCancelled
                                ? 'bg-rose-500/15 text-rose-300'
                                : isExecuted
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-cyan-500/15 text-cyan-300'
                            }`}
                          >
                            {o.status === 'COMPLETED'
                              ? c.statusCompleted
                              : o.status === 'SMS_RECEIVED' || isExecuted
                              ? c.statusCodeArrived
                              : isCancelled
                              ? c.statusCancelled
                              : c.statusActivating}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-[#0B0F1A] border border-white/10">
                        <div className="font-mono text-xs font-bold text-white" dir="ltr">
                          {o.phoneNumber}
                        </div>
                        {!isExecuted && !isCancelled && (
                          <button
                            type="button"
                            onClick={() => handleCopy(o.phoneNumber, `ord-ph-${o.id}`)}
                            className="px-2.5 py-1 rounded-md bg-white/5 hover:bg-white/10 text-[11px] font-bold text-cyan-300 flex items-center gap-1 cursor-pointer"
                          >
                            {copiedKey === `ord-ph-${o.id}` ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            <span>{copiedKey === `ord-ph-${o.id}` ? c.copied : c.copyNumber}</span>
                          </button>
                        )}
                      </div>

                      {allCodes.length > 0 && (
                        <div className="space-y-1.5">
                          {allCodes.map((entry, idx) => (
                            <div
                              key={`${o.id}-hist-code-${idx}-${entry.code}`}
                              className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30"
                            >
                              <div className="min-w-0">
                                <div className="text-[10px] text-emerald-300 flex items-center gap-1.5">
                                  <span>
                                    {allCodes.length > 1
                                      ? `${c.codeNumber}${idx + 1}`
                                      : c.codeReceived}
                                  </span>
                                  {idx === allCodes.length - 1 && allCodes.length > 1 && (
                                    <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 text-[9px] font-bold">
                                      {c.latest}
                                    </span>
                                  )}
                                </div>
                                <div
                                  className="font-mono text-base font-black text-emerald-300"
                                  dir="ltr"
                                >
                                  {entry.code}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleCopy(entry.code, `ord-otp-${o.id}-${idx}`)}
                                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black flex items-center gap-1 cursor-pointer shrink-0 btn-solid-white"
                              >
                                {copiedKey === `ord-otp-${o.id}-${idx}` ? (
                                  <Check className="w-3.5 h-3.5" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                                <span>
                                  {copiedKey === `ord-otp-${o.id}-${idx}` ? c.copied : c.copyCode}
                                </span>
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Executed / Completed SMS Orders: ONLY Buy Again (+ Copy Code button above) */}
                      {isExecuted && onBuyAgain && (
                        <div className="pt-1">
                          <button
                            type="button"
                            disabled={isBuyingThisAgain}
                            onClick={() => onBuyAgain(o)}
                            className="w-full py-2 px-3 rounded-lg bg-gradient-to-l from-indigo-600 to-cyan-600 hover:from-indigo-500 hover:to-cyan-500 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer btn-solid-white disabled:opacity-60"
                          >
                            {isBuyingThisAgain ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            ) : (
                              <ShoppingCart className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>
                              {c.buyAgain}{' '}
                              <span className="font-mono" dir="ltr">
                                ({formatPrice(o.priceUsd)})
                              </span>
                            </span>
                          </button>
                        </div>
                      )}

                      {/* Actively Waiting SMS Orders (No code yet): Live OTP window + Cancel */}
                      {isWaiting && !isExecuted && !isCancelled && (
                        <div className="grid grid-cols-2 gap-2 pt-1">
                          {onOpenOtpModal && (
                            <button
                              type="button"
                              onClick={onOpenOtpModal}
                              className="col-span-2 py-1.5 px-2 rounded-lg bg-gradient-to-l from-indigo-600 to-cyan-600 text-white text-[11px] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer btn-solid-white"
                            >
                              <Radio className="w-3.5 h-3.5" />
                              <span>{c.openOtpPopup}</span>
                            </button>
                          )}

                          {onSmsOrderAction && (() => {
                            const effectiveCancelAt =
                              typeof o.cancelAvailableAt === 'number' && o.cancelAvailableAt > 0
                                ? o.cancelAvailableAt
                                : (o.createdAt || 0) + 123_000;
                            const lockRemainingSec = Math.max(
                              0,
                              Math.ceil((effectiveCancelAt - syncedNowTs) / 1000)
                            );
                            const isLocked = lockRemainingSec > 0;
                            const isCancelling = busyCancelId === o.id;
                            const mins = Math.floor(lockRemainingSec / 60);
                            const secs = lockRemainingSec % 60;
                            const lockLabel =
                              mins > 0
                                ? `${mins}:${String(secs).padStart(2, '0')}`
                                : `${secs}${lang === 'ar' ? 'ث' : 's'}`;
                            return (
                              <button
                                type="button"
                                disabled={isLocked || isCancelling}
                                onClick={() => handleSmsCancelClick(o.id)}
                                className={`col-span-2 py-1.5 px-2 rounded-lg border text-[11px] font-bold flex items-center justify-center gap-1 ${
                                  isLocked || isCancelling
                                    ? 'bg-slate-800/70 border-white/10 text-slate-400 cursor-not-allowed'
                                    : o.cancelLockedByParent
                                    ? 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-400/40 text-amber-200 cursor-pointer'
                                    : 'bg-rose-500/15 hover:bg-rose-500/25 border-rose-500/35 text-rose-300 cursor-pointer'
                                }`}
                              >
                                {isCancelling ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : isLocked ? (
                                  <Lock className="w-3.5 h-3.5 text-amber-400" />
                                ) : (
                                  <XCircle className="w-3.5 h-3.5" />
                                )}
                                <span className="font-mono tabular-nums">
                                  {isCancelling
                                    ? '...'
                                    : isLocked
                                    ? `${c.cancelWaitPrefix} ${lockLabel}`
                                    : c.cancelRefund}
                                </span>
                              </button>
                            );
                          })()}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {filteredSmsOrders.length > smsVisible && (
                <button
                  type="button"
                  onClick={() => setSmsVisible((v) => v + 10)}
                  className="w-full py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-extrabold text-cyan-300 cursor-pointer"
                >
                  {c.showMoreOrders} ({filteredSmsOrders.length - smsVisible})
                </button>
              )}
            </>
          )}
        </div>
      )}

      {/* eSIM Orders */}
      {category === 'esim' && (
        <div className="cyber-glass rounded-2xl p-4 space-y-3">
          {filteredESimOrders.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">{c.emptyEsim}</div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredESimOrders.slice(0, esimVisible).map((e) => {
                  const isExpanded = expandedESimId === e.id;
                  const isCancelled = e.status === 'CANCELLED' || e.status === 'EXPIRED';
                  const isPendingProv =
                    !isCancelled && (e.status === 'PENDING_PROVISIONING' || !e.smdpAddress);
                  return (
                    <div
                      key={e.id}
                      className="p-3.5 rounded-xl bg-[#070A12] border border-white/10 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <CountryFlagSvg iso2={e.iso2} className="w-8 h-5 rounded shrink-0" />
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold text-white truncate">
                              {translateDynamic(e.countryNameAr)} — {translateDynamic(e.dataLabelAr)}
                            </div>
                            <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                              ICCID: {e.iccid} · {e.validityDays} {c.days} ({e.networkType})
                            </div>
                          </div>
                        </div>

                        <div className="text-end shrink-0">
                          <div className="text-xs font-mono font-black text-cyan-300">
                            {formatPrice(e.priceUsd)}
                          </div>
                          <span
                            className={`inline-block mt-0.5 text-[10px] font-bold px-2 py-0.5 rounded-md ${
                              isCancelled
                                ? 'bg-rose-500/15 text-rose-300'
                                : isPendingProv
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-emerald-500/20 text-emerald-300'
                            }`}
                          >
                            {isCancelled
                              ? c.esimCancelledLabel
                              : isPendingProv
                              ? c.esimPendingLabel
                              : c.esimReadyLabel}
                          </span>
                        </div>
                      </div>

                      {isPendingProv ? (
                        <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 flex items-center gap-2">
                          <Clock className="w-3.5 h-3.5 shrink-0 text-amber-300" />
                          <span>{c.esimPendingNote}</span>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => setExpandedESimId(isExpanded ? null : e.id)}
                            className="w-full py-2 px-3 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-cyan-300 flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <QrCode className="w-4 h-4" />
                            <span>{isExpanded ? c.hideInstallData : c.showInstallData}</span>
                          </button>

                          {isExpanded && (
                            <div className="p-3 rounded-lg bg-[#0B0F1A] border border-cyan-500/30 space-y-2 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-slate-400">SM-DP+ Address:</span>
                                <button
                                  type="button"
                                  onClick={() => handleCopy(e.smdpAddress, `smdp-${e.id}`)}
                                  className="font-mono text-cyan-300 hover:underline flex items-center gap-1 cursor-pointer"
                                  dir="ltr"
                                >
                                  <span>{e.smdpAddress}</span>
                                  <Copy className="w-3 h-3" />
                                </button>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-slate-400">Activation Code:</span>
                                <button
                                  type="button"
                                  onClick={() => handleCopy(e.activationCode, `act-${e.id}`)}
                                  className="font-mono text-emerald-300 hover:underline flex items-center gap-1 cursor-pointer"
                                  dir="ltr"
                                >
                                  <span>{e.activationCode}</span>
                                  <Copy className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>

              {filteredESimOrders.length > esimVisible && (
                <button
                  type="button"
                  onClick={() => setEsimVisible((v) => v + 10)}
                  className="w-full py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-extrabold text-cyan-300 cursor-pointer"
                >
                  {c.showMoreEsims} ({filteredESimOrders.length - esimVisible})
                </button>
              )}
            </>
          )}
        </div>
      )}

      {/* Digital Accounts & Subscriptions Orders */}
      {category === 'digital' && (
        <div className="cyber-glass rounded-2xl p-4 space-y-3">
          {filteredDigitalOrders.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">{c.emptyDigital}</div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredDigitalOrders.slice(0, digitalVisible).map((d) => {
                  const isDelivered = d.status === 'DELIVERED';
                  const isPending = d.status === 'PENDING_DELIVERY';
                  const isManual = d.deliveryMode === 'manual' || d.productType === 'manual';
                  const allCredsText = (d.accounts || [])
                    .map((acc, idx) => {
                      const parts = [
                        acc.user ? `${c.digUser} ${acc.user}` : '',
                        acc.password ? `${c.digPass} ${acc.password}` : '',
                        acc.verifyEmail ? `${c.digVerify} ${acc.verifyEmail}` : '',
                        acc.expiryText ? `${c.digExpiry} ${acc.expiryText}` : '',
                        acc.otherInfo ? `${acc.otherInfo}` : '',
                      ].filter(Boolean);
                      return (d.accounts?.length || 0) > 1 ? `#${idx + 1} | ${parts.join(' | ')}` : parts.join('\n');
                    })
                    .join('\n\n');

                  return (
                    <div
                      key={d.id}
                      className={`p-4 rounded-xl bg-[#070A12] border space-y-3 ${
                        isPending
                          ? 'border-amber-500/40'
                          : isDelivered
                          ? 'border-emerald-500/35'
                          : 'border-rose-500/30'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <DigitalBrandIcon name={d.productName} size="sm" className="mt-0.5" />
                          <div className="min-w-0">
                            <div className="text-xs sm:text-sm font-black text-white truncate">
                              {translateDigital(cleanDigitalProductTitle(d.productName))}
                            </div>
                            <div className="text-[11px] text-slate-400 font-mono mt-0.5 tabular-nums">
                              {d.id} · {c.digQty} {d.finalQuantity} · {new Date(d.createdAt).toLocaleString(locale)}
                            </div>
                            {(d.customerInput || d.customerEmail) && (
                              <div className="text-[11px] text-cyan-300 font-mono mt-0.5" dir="ltr">
                                {d.customerInput || d.customerEmail}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="text-end shrink-0">
                          <div className="text-xs font-mono font-black text-white tabular-nums" dir="ltr">
                            {formatPrice(d.priceUsd)}
                          </div>
                          <span
                            className={`inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-md text-[10px] font-bold ${
                              isDelivered
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : isPending
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'bg-rose-500/20 text-rose-300'
                            }`}
                          >
                            {isDelivered
                              ? c.digDelivered
                              : isPending
                              ? isManual
                                ? c.digManualPending
                                : c.digPending
                              : c.digCancelled}
                          </span>
                        </div>
                      </div>

                      {isPending && (
                        <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 flex items-center gap-2">
                          <Loader2 className="w-4 h-4 shrink-0 animate-spin text-amber-300" />
                          <span>{isManual ? c.digManualPendingNote : c.digPendingNote}</span>
                        </div>
                      )}

                      {d.manualDeliveryNote && (!d.accounts || d.accounts.length === 0) && (
                        <div className="p-2.5 rounded-lg bg-[#0B0F1A] border border-white/10 text-xs text-slate-200">
                          <span className="text-cyan-300 font-bold">{c.digManualNoteLabel} </span>
                          <span>{translateDigital(d.manualDeliveryNote)}</span>
                        </div>
                      )}

                      {d.accounts && d.accounts.length > 0 && (
                        <div className="space-y-2">
                          {d.accounts.map((acc, idx) => (
                            <div
                              key={`${d.id}-acc-${idx}`}
                              className="p-2.5 rounded-lg bg-[#0B0F1A] border border-cyan-500/25 space-y-1.5 text-xs"
                            >
                              {acc.user && (
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-slate-400">{c.digUser}</span>
                                  <button
                                    type="button"
                                    onClick={() => handleCopy(acc.user!, `dig-u-${d.id}-${idx}`)}
                                    className="font-mono text-cyan-300 hover:underline flex items-center gap-1 cursor-pointer"
                                    dir="ltr"
                                  >
                                    <span>{acc.user}</span>
                                    {copiedKey === `dig-u-${d.id}-${idx}` ? (
                                      <Check className="w-3 h-3 text-emerald-400" />
                                    ) : (
                                      <Copy className="w-3 h-3" />
                                    )}
                                  </button>
                                </div>
                              )}
                              {acc.password && (
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-slate-400">{c.digPass}</span>
                                  <button
                                    type="button"
                                    onClick={() => handleCopy(acc.password!, `dig-p-${d.id}-${idx}`)}
                                    className="font-mono text-emerald-300 hover:underline flex items-center gap-1 cursor-pointer"
                                    dir="ltr"
                                  >
                                    <span>{acc.password}</span>
                                    {copiedKey === `dig-p-${d.id}-${idx}` ? (
                                      <Check className="w-3 h-3 text-emerald-400" />
                                    ) : (
                                      <Copy className="w-3 h-3" />
                                    )}
                                  </button>
                                </div>
                              )}
                              {acc.verifyEmail && (
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-slate-400">{c.digVerify}</span>
                                  <span className="font-mono text-slate-200" dir="ltr">
                                    {acc.verifyEmail}
                                  </span>
                                </div>
                              )}
                              {acc.expiryText && (
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-slate-400">{c.digExpiry}</span>
                                  <span className="font-mono text-amber-300" dir="ltr">
                                    {acc.expiryText}
                                  </span>
                                </div>
                              )}
                              {acc.otherInfo && (
                                <div className="text-[11px] text-slate-300 break-words pt-1 border-t border-white/5">
                                  {acc.otherInfo}
                                </div>
                              )}
                            </div>
                          ))}
                          {allCredsText && (
                            <button
                              type="button"
                              onClick={() => handleCopy(allCredsText, `dig-all-${d.id}`)}
                              className="w-full py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-xs font-bold text-emerald-300 flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              {copiedKey === `dig-all-${d.id}` ? (
                                <Check className="w-3.5 h-3.5" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              <span>{copiedKey === `dig-all-${d.id}` ? c.copied : c.digCopyAll}</span>
                            </button>
                          )}
                        </div>
                      )}

                      {(d.usageInstructions?.trim() || d.productDescription?.trim()) && (
                        <DigitalOrderUsageGuideBlock
                          lang={lang}
                          productTitle={d.productName}
                          sourceText={(d.usageInstructions || d.productDescription || '').trim()}
                          translateFallback={translateDigital}
                        />
                      )}
                    </div>
                  );
                })}
              </div>

              {filteredDigitalOrders.length > digitalVisible && (
                <button
                  type="button"
                  onClick={() => setDigitalVisible((v) => v + 10)}
                  className="w-full py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-extrabold text-cyan-300 cursor-pointer"
                >
                  {c.showMoreOrders} ({filteredDigitalOrders.length - digitalVisible})
                </button>
              )}
            </>
          )}
        </div>
      )}

      {/* Payments & Top-Up Requests History (Segmented + Filtered + Numbered Pagination ≥10/page) */}
      {category === 'payments' && (
        <div className="cyber-glass rounded-2xl p-4 space-y-4">
          {/* Status Segmentation Tabs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              {
                id: 'all' as TopUpFilterStatus,
                label: c.payAll,
                count: topUpCounts.all,
                icon: CreditCard,
                activeCls: 'bg-indigo-600/25 border-cyan-400/60 text-cyan-200',
              },
              {
                id: 'APPROVED' as TopUpFilterStatus,
                label: c.payApproved,
                count: topUpCounts.approved,
                icon: CheckCircle2,
                activeCls: 'bg-emerald-500/20 border-emerald-400 text-emerald-200',
              },
              {
                id: 'PENDING' as TopUpFilterStatus,
                label: c.payPending,
                count: topUpCounts.pending,
                icon: Clock,
                activeCls: 'bg-amber-500/20 border-amber-400 text-amber-200',
              },
              {
                id: 'REJECTED' as TopUpFilterStatus,
                label: c.payRejected,
                count: topUpCounts.rejected,
                icon: XCircle,
                activeCls: 'bg-rose-500/20 border-rose-400 text-rose-200',
              },
            ].map((tab) => {
              const Icon = tab.icon;
              const isSelected = topUpStatusFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setTopUpStatusFilter(tab.id)}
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

          {/* Filters Row: Gateway + Period + Summary */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 p-2.5 rounded-xl bg-[#070A12] border border-white/10">
            <div className="flex flex-wrap items-center gap-2">
              <Filter className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <select
                value={topUpGatewayFilter}
                onChange={(e) => setTopUpGatewayFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg bg-[#0B0F1A] border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400 cursor-pointer"
              >
                <option value="ALL">{c.allGateways}</option>
                {topUpGatewayOptions.map((gw) => (
                  <option key={gw} value={gw}>
                    {gw}
                  </option>
                ))}
              </select>

              <select
                value={topUpDateFilter}
                onChange={(e) => setTopUpDateFilter(e.target.value as DateRangeFilter)}
                className="px-2.5 py-1.5 rounded-lg bg-[#0B0F1A] border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400 cursor-pointer"
              >
                <option value="all">{c.dateAll}</option>
                <option value="today">{c.dateToday}</option>
                <option value="7d">{c.date7d}</option>
                <option value="30d">{c.date30d}</option>
              </select>

              {(topUpStatusFilter !== 'all' ||
                topUpGatewayFilter !== 'ALL' ||
                topUpDateFilter !== 'all' ||
                searchQuery.trim() !== '') && (
                <button
                  type="button"
                  onClick={() => {
                    setTopUpStatusFilter('all');
                    setTopUpGatewayFilter('ALL');
                    setTopUpDateFilter('all');
                    setSearchQuery('');
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-cyan-300 cursor-pointer"
                >
                  {c.resetFilters}
                </button>
              )}
            </div>

            <div className="text-[11px] text-slate-400 font-bold">
              {c.totalApprovedLabel}{' '}
              <span className="font-mono font-black text-emerald-400" dir="ltr">
                +{formatPrice(topUpCounts.approvedUsd)}
              </span>
            </div>
          </div>

          {filteredTopUps.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">{c.emptyPayments}</div>
          ) : (
            <>
              <div className="space-y-2">
                {paginatedTopUps.map((p, idx) => {
                  const rowNumber = (paymentsPage - 1) * paymentsPageSize + idx + 1;
                  return (
                    <div
                      key={p.id}
                      className={`p-3.5 rounded-xl bg-[#070A12] border flex flex-wrap items-center justify-between gap-3 ${
                        p.status === 'PENDING'
                          ? 'border-amber-500/35'
                          : p.status === 'REJECTED'
                          ? 'border-rose-500/25'
                          : 'border-white/10'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-7 h-7 rounded-lg bg-white/5 border border-white/10 text-[10px] font-mono font-bold text-slate-400 flex items-center justify-center shrink-0">
                          {rowNumber}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-extrabold text-white truncate">
                            {p.gatewayLabel}
                          </div>
                          <div className="text-[11px] font-mono text-slate-400 mt-0.5 break-all">
                            {c.refLabel} <span className="text-cyan-300">#{p.referenceId}</span>
                            {p.amountOriginal && p.currencyOriginal
                              ? ` · ${p.amountOriginal.toLocaleString('en-US')} ${p.currencyOriginal}`
                              : ''}
                            {p.createdAt > 0
                              ? ` · ${new Date(p.createdAt).toLocaleString(locale)}`
                              : ''}
                          </div>
                          {p.status === 'REJECTED' && p.rejectionReason && (
                            <div className="text-[10px] text-rose-300 mt-0.5">
                              {translateDynamic(p.rejectionReason)}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="text-end shrink-0">
                        <div
                          className={`text-xs font-mono font-black ${
                            p.status === 'APPROVED'
                              ? 'text-emerald-400'
                              : p.status === 'REJECTED'
                              ? 'text-rose-400 line-through'
                              : 'text-amber-300'
                          }`}
                          dir="ltr"
                        >
                          {p.status === 'APPROVED' ? '+' : ''}
                          {formatPrice(p.usdAmount)}
                        </div>
                        <span
                          className={`inline-block mt-1 px-2 py-0.5 rounded-md text-[10px] font-bold ${
                            p.status === 'APPROVED'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : p.status === 'REJECTED'
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'bg-amber-500/20 text-amber-300'
                          }`}
                        >
                          {p.status === 'APPROVED'
                            ? c.confirmed
                            : p.status === 'PENDING'
                            ? c.statusPending
                            : c.statusRejected}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <AdminPagination
                lang={lang}
                currentPage={paymentsPage}
                totalItems={filteredTopUps.length}
                pageSize={paymentsPageSize}
                pageSizeOptions={[10, 20, 50]}
                onPageSizeChange={(size) => {
                  setPaymentsPageSize(size);
                  setPaymentsPage(1);
                }}
                onPageChange={setPaymentsPage}
                itemLabel={c.payItemLabel}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
};

interface DigitalOrderUsageGuideBlockProps {
  lang: AppLanguage;
  productTitle: string;
  sourceText: string;
  translateFallback: (raw?: string) => string;
}

const GUIDE_LABELS: Record<
  AppLanguage,
  {
    toggle: string;
    rewriting: string;
    saved: string;
    retry: string;
    errorHint: string;
    warningsTitle: string;
  }
> = {
  ar: {
    toggle: 'إرشادات الاستخدام والتفعيل',
    rewriting: 'جارٍ تحميل التفاصيل...',
    saved: 'دليل الاستخدام جاهز',
    retry: 'تحديث التفاصيل',
    errorHint: 'تعذّر تحديث التفاصيل الآن.',
    warningsTitle: 'تنبيهات هامة',
  },
  tr: {
    toggle: 'Kullanım ve Aktivasyon Talimatları',
    rewriting: 'Detaylar yükleniyor...',
    saved: 'Kullanım rehberi hazır',
    retry: 'Detayları yenile',
    errorHint: 'Detaylar şu an yenilenemedi.',
    warningsTitle: 'Önemli Uyarılar',
  },
  en: {
    toggle: 'Usage & Activation Instructions',
    rewriting: 'Loading details...',
    saved: 'Usage guide ready',
    retry: 'Refresh details',
    errorHint: 'Could not refresh details right now.',
    warningsTitle: 'Important Warnings',
  },
};

const DigitalOrderUsageGuideBlock: React.FC<DigitalOrderUsageGuideBlockProps> = ({
  lang,
  productTitle,
  sourceText,
  translateFallback,
}) => {
  const [expanded, setExpanded] = useState(false);
  const t = GUIDE_LABELS[lang];

  const ai = useDigitalAiGuide({
    enabled: expanded && Boolean(sourceText.trim()),
    targetLang: lang,
    kind: 'instructions',
    sourceTitle: productTitle,
    sourceText,
  });

  const fallbackParsed = useMemo(
    () => (expanded ? parseDigitalDescription(sourceText, lang) : { specs: [], notes: [], warnings: [] }),
    [expanded, sourceText, lang]
  );

  const specs = ai.guide?.specs ?? fallbackParsed.specs;
  const steps = ai.guide?.steps ?? fallbackParsed.notes;
  const warnings = ai.guide?.warnings ?? fallbackParsed.warnings;
  const isAi = Boolean(ai.guide);

  return (
    <div className="rounded-lg bg-[#0B0F1A] border border-white/10 overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-3 py-2 flex items-center justify-between gap-2 text-xs font-bold text-cyan-300 hover:bg-white/[0.03] cursor-pointer"
      >
        <span className="flex items-center gap-1.5 min-w-0">
          <BookOpen className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{t.toggle}</span>
        </span>
        {expanded ? <ChevronUp className="w-4 h-4 shrink-0 text-slate-400" /> : <ChevronDown className="w-4 h-4 shrink-0 text-slate-400" />}
      </button>

      {expanded && (
        <div className="border-t border-white/10 divide-y divide-white/10">
          <div className="px-3 py-1.5 flex items-center justify-between gap-2 text-[10px] bg-white/[0.02]">
            <div className="flex items-center gap-1.5 min-w-0 text-slate-400">
              {ai.loading ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin text-cyan-400 shrink-0" />
                  <span className="text-cyan-300 font-bold truncate">{t.rewriting}</span>
                </>
              ) : isAi ? (
                <>
                  <Sparkles className="w-3 h-3 text-emerald-400 shrink-0" />
                  <span className="text-emerald-300/90 font-bold truncate">{t.saved}</span>
                </>
              ) : (
                <span className="truncate">{t.toggle}</span>
              )}
            </div>
            <button
              type="button"
              disabled={ai.loading}
              onClick={ai.refresh}
              title={t.retry}
              className="p-1 rounded text-slate-400 hover:text-cyan-300 cursor-pointer disabled:opacity-40"
            >
              <RefreshCw className={`w-3 h-3 ${ai.loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {ai.error && !isAi && (
            <div className="px-3 py-2 text-[11px] text-amber-200/90 bg-amber-500/[0.06]">{t.errorHint}</div>
          )}

          {ai.guide?.summary && (
            <div className="px-3 py-2 text-xs text-slate-200 leading-relaxed" dir="auto">
              {ai.guide.summary}
            </div>
          )}

          {specs.length > 0 && (
            <div className="p-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
              {specs.map((spec) => (
                <div key={spec.key} className="p-2 rounded bg-[#070A12] border border-white/5 space-y-0.5">
                  <div className="text-[10px] font-bold text-slate-400">{spec.label}</div>
                  <div
                    dir={spec.isLtr ? 'ltr' : 'auto'}
                    className={`text-xs font-bold text-white break-words ${
                      spec.isLtr ? 'font-mono text-cyan-200 text-start' : ''
                    }`}
                  >
                    {isAi || spec.isLtr ? spec.value : translateFallback(spec.value)}
                  </div>
                </div>
              ))}
            </div>
          )}

          {steps.length > 0 && (
            <ul className="p-3 space-y-1.5">
              {steps.map((line, i) => (
                <li
                  key={i}
                  dir="auto"
                  className="text-xs text-slate-300 leading-relaxed py-0.5 border-b border-white/5 last:border-b-0 flex items-start gap-2"
                >
                  <span className="text-cyan-400 font-mono text-[10px] mt-0.5 shrink-0 tabular-nums">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <span className="flex-1 break-words">{isAi ? line : translateFallback(line)}</span>
                </li>
              ))}
            </ul>
          )}

          {warnings.length > 0 && (
            <div className="p-3 bg-amber-500/[0.06] space-y-1.5">
              <div className="text-[11px] font-extrabold text-amber-300 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{t.warningsTitle}</span>
              </div>
              <ul className="space-y-1">
                {warnings.map((w, i) => (
                  <li key={i} dir="auto" className="text-xs text-amber-100/90 leading-relaxed break-words">
                    {isAi ? w : translateFallback(w)}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

