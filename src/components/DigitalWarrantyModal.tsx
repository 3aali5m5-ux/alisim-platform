import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  FileWarning,
  ImagePlus,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  AppLanguage,
  DigitalOrderRecord,
  DigitalWarrantyClaim,
  DigitalWarrantyIssueType,
} from '../types';
import { cleanDigitalProductTitle } from '../utils/digitalFormatters';

interface DigitalWarrantyModalProps {
  open: boolean;
  onClose: () => void;
  lang: AppLanguage;
  authToken?: string | null;
  isAuthenticated: boolean;
  orders: DigitalOrderRecord[];
  initialTab?: 'policy' | 'claim' | 'mine';
  preselectedOrderId?: string | null;
  resolveOrderTitle?: (order: { productId?: string; productName: string }) => string;
  onRequireAuth?: () => void;
}

const MODAL_COPY = {
  ar: {
    title: 'الضمان والتعويض الذاتي',
    subtitle: 'سياسة الضمان الرسمية وآلية رفع طلبات التعويض والاستبدال مباشرة',
    tabPolicy: 'سياسة الضمان',
    tabClaim: 'رفع طلب تعويض',
    tabMine: 'متابعة طلباتي',
    exclusiveNoticeTitle: 'تنبيه هام بخصوص التواصل',
    exclusiveNoticeBody:
      'يُرجى عدم التواصل معنا أو مع الدعم المباشر لطلبات الضمان والتعويض. تتم معالجة جميع طلبات الضمان والاستبدال حصرياً عبر هذه الآلية الذاتية لضمان توثيق الطلب وسرعة التعويض.',
    tiersTitle: 'فئات الضمان حسب المنتج',
    tiers: [
      {
        label: 'ضمان كامل المدة',
        desc: 'يشمل الاستبدال أو التعويض طوال فترة الاشتراك الموضحة على بطاقة المنتج.',
        tone: 'emerald',
      },
      {
        label: 'ضمان مدة محددة',
        desc: 'يشمل التعويض فقط خلال الفترة المحددة (مثلاً 24 ساعة أو 7 أيام أو 30 يوماً) من وقت التسليم.',
        tone: 'cyan',
      },
      {
        label: 'ضمان الدخول فقط',
        desc: 'يضمن نجاح تسجيل الدخول الأول خلال أول 24 ساعة من التسليم فقط.',
        tone: 'amber',
      },
      {
        label: 'بدون ضمان',
        desc: 'المنتجات الموضّحة بأنها بدون ضمان لا تشمل الاستبدال أو الاسترداد بعد التسليم.',
        tone: 'slate',
      },
    ],
    stepsTitle: 'كيف تتم عملية التعويض؟',
    steps: [
      'اختر طلبك من تبويب «رفع طلب تعويض» وسيتم التحقق تلقائياً من أهليته ضمن مدة الضمان.',
      'حدّد نوع المشكلة واكتب وصفاً واضحاً مع إمكانية إرفاق لقطة شاشة لتسريع المراجعة.',
      'يتم فحص الطلب وتزويدك بحساب/كود بديل أو إعادة المبلغ إلى محفظتك داخل تبويب «متابعة طلباتي».',
    ],
    voidTitle: 'حالات تسقط الضمان تلقائياً',
    voidItems: [
      'تغيير البريد الإلكتروني أو كلمة المرور أو رمز PIN في الحسابات المشتركة.',
      'تسجيل الدخول من عدد أجهزة أكثر من المسموح في وصف المنتج.',
      'مخالفة إرشادات الاستخدام والتفعيل المرفقة بعد الشراء.',
      'رفع طلب التعويض بعد انتهاء مدة الضمان أو لمنتج مصنّف (بدون ضمان).',
    ],
    ctaStartClaim: 'رفع طلب تعويض الآن',
    loginPromptTitle: 'سجّل الدخول لرفع طلب تعويض',
    loginPromptBody: 'لعرض طلباتك السابقة ورفع طلب ضمان أو متابعة حالته يرجى تسجيل الدخول أولاً.',
    loginBtn: 'تسجيل الدخول',
    selectOrderLabel: 'اختر الطلب',
    noOrdersHint: 'لا توجد طلبات منتجات رقمية مؤهلة ضمن حسابك حالياً.',
    issueTypeLabel: 'نوع المشكلة',
    issues: {
      not_working: 'المنتج / الحساب لا يعمل',
      wrong_credentials: 'بيانات الدخول غير صحيحة',
      stopped_early: 'توقّف الاشتراك قبل انتهاء المدة',
      missing_features: 'المميزات مختلفة عن الوصف',
      other: 'مشكلة أخرى',
    } as Record<DigitalWarrantyIssueType, string>,
    descLabel: 'وصف المشكلة',
    descPlaceholder: 'اشرح المشكلة بوضوح (الرسالة التي تظهر لك، متى توقف الحساب، إلخ)...',
    evidenceLabel: 'لقطة شاشة (اختياري)',
    uploadEvidence: 'إرفاق صورة',
    removeEvidence: 'إزالة',
    submitBtn: 'إرسال طلب التعويض',
    submittingBtn: 'جارٍ إرسال الطلب...',
    submitSuccessTitle: 'تم تسجيل طلب التعويض بنجاح',
    submitSuccessNote: 'يمكنك متابعة الرد واستلام البديل أو التعويض مباشرة من تبويب «متابعة طلباتي».',
    goToMineBtn: 'عرض طلباتي',
    emptyClaims: 'لم تقم برفع أي طلبات تعويض حتى الآن.',
    statusMap: {
      pending: 'قيد الانتظار',
      under_review: 'قيد المراجعة',
      replaced: 'تم تسليم البديل',
      refunded: 'تم التعويض للمحفظة',
      rejected: 'مرفوض',
    },
    eligMap: {
      covered: 'مشمول بالضمان',
      login_only: 'ضمان الدخول (24 ساعة)',
      expired: 'منتهي الضمان',
      no_warranty: 'بدون ضمان',
      unspecified: 'تتم المراجعة حسب المنتج',
    },
    replacementTitle: 'بيانات البديل المسلّمة',
    adminReplyTitle: 'رد الإدارة',
    copied: 'تم النسخ',
    copy: 'نسخ',
    refundedLabel: 'تمت إضافة المبلغ إلى محفظتك:',
    claimIdLabel: 'رقم الطلب:',
    orderIdLabel: 'طلب رقم:',
    refresh: 'تحديث',
  },
  tr: {
    title: 'Garanti ve Tazminat Merkezi',
    subtitle: 'Resmi garanti koşulları ve doğrudan self-servis değişim/iade talebi',
    tabPolicy: 'Garanti Politikası',
    tabClaim: 'Talep Oluştur',
    tabMine: 'Taleplerim',
    exclusiveNoticeTitle: 'Önemli İletişim Uyarısı',
    exclusiveNoticeBody:
      'Garanti ve tazminat talepleri için lütfen doğrudan destek ekibiyle iletişime geçmeyin. Tüm garanti ve değişim başvuruları yalnızca bu otomatik panel üzerinden alınır ve işlenir.',
    tiersTitle: 'Ürün Garanti Türleri',
    tiers: [
      {
        label: 'Tam Süre Garantili',
        desc: 'Ürün kartında belirtilen abonelik süresi boyunca değişim veya tazminat kapsamındadır.',
        tone: 'emerald',
      },
      {
        label: 'Belirli Süreli Garanti',
        desc: 'Yalnızca teslimattan sonraki belirtilen süre içinde (ör. 24 saat, 7 gün, 30 gün) geçerlidir.',
        tone: 'cyan',
      },
      {
        label: 'Giriş Garantili',
        desc: 'Teslimattan sonraki ilk 24 saat içinde başarılı ilk girişi kapsar.',
        tone: 'amber',
      },
      {
        label: 'Garantisiz',
        desc: 'Garantisiz olarak belirtilen ürünler teslimat sonrası değişim/iade kapsamı dışındadır.',
        tone: 'slate',
      },
    ],
    stepsTitle: 'Tazminat süreci nasıl işler?',
    steps: [
      '«Talep Oluştur» sekmesinden siparişinizi seçin; garanti uygunluğu otomatik kontrol edilir.',
      'Sorun türünü seçin, kısa bir açıklama yazın ve dilerseniz ekran görüntüsü ekleyin.',
      'İnceleme sonrası yeni hesap/kod veya cüzdan iadesi doğrudan «Taleplerim» sekmesine düşer.',
    ],
    voidTitle: 'Garantiyi Geçersiz Kılan Durumlar',
    voidItems: [
      'Paylaşımlı hesaplarda e-posta, şifre veya PIN değişikliği yapılması.',
      'İzin verilen cihaz sayısından fazla cihazla giriş yapılması.',
      'Satın alma sonrası verilen kullanım talimatlarına uyulmaması.',
      'Garanti süresi dolduktan sonra veya garantisiz ürünlerde talep açılması.',
    ],
    ctaStartClaim: 'Şimdi Talep Oluştur',
    loginPromptTitle: 'Talep oluşturmak için giriş yapın',
    loginPromptBody: 'Siparişlerinizi görmek ve garanti başvurusu yapmak için lütfen giriş yapın.',
    loginBtn: 'Giriş Yap',
    selectOrderLabel: 'Sipariş Seçin',
    noOrdersHint: 'Hesabınızda uygun dijital ürün siparişi bulunamadı.',
    issueTypeLabel: 'Sorun Türü',
    issues: {
      not_working: 'Ürün / hesap çalışmıyor',
      wrong_credentials: 'Giriş bilgileri hatalı',
      stopped_early: 'Abonelik süresi dolmadan kapandı',
      missing_features: 'Özellikler açıklamayla uyuşmuyor',
      other: 'Diğer sorun',
    } as Record<DigitalWarrantyIssueType, string>,
    descLabel: 'Sorun Açıklaması',
    descPlaceholder: 'Karşılaştığınız hatayı kısaca açıklayın...',
    evidenceLabel: 'Ekran Görüntüsü (İsteğe bağlı)',
    uploadEvidence: 'Görsel Ekle',
    removeEvidence: 'Kaldır',
    submitBtn: 'Tazminat Talebini Gönder',
    submittingBtn: 'Gönderiliyor...',
    submitSuccessTitle: 'Talebiniz başarıyla alındı',
    submitSuccessNote: 'Sonucu ve yeni bilgileri «Taleplerim» sekmesinden takip edebilirsiniz.',
    goToMineBtn: 'Taleplerime Git',
    emptyClaims: 'Henüz açılmış bir garanti talebiniz yok.',
    statusMap: {
      pending: 'Bekliyor',
      under_review: 'İnceleniyor',
      replaced: 'Yeni Ürün Verildi',
      refunded: 'Cüzdana İade Edildi',
      rejected: 'Reddedildi',
    },
    eligMap: {
      covered: 'Garanti Kapsamında',
      login_only: 'Giriş Garantisi (24s)',
      expired: 'Süresi Doldu',
      no_warranty: 'Garantisiz',
      unspecified: 'Ürüne Göre İncelenir',
    },
    replacementTitle: 'Teslim Edilen Yeni Bilgiler',
    adminReplyTitle: 'Yönetim Yanıtı',
    copied: 'Kopyalandı',
    copy: 'Kopyala',
    refundedLabel: 'Cüzdanınıza eklenen tutar:',
    claimIdLabel: 'Talep No:',
    orderIdLabel: 'Sipariş:',
    refresh: 'Yenile',
  },
  en: {
    title: 'Warranty & Compensation Center',
    subtitle: 'Official warranty rules and direct self-service replacement or refund claims',
    tabPolicy: 'Warranty Policy',
    tabClaim: 'Submit Claim',
    tabMine: 'My Claims',
    exclusiveNoticeTitle: 'Important Contact Notice',
    exclusiveNoticeBody:
      'Please do not contact direct support regarding warranty or compensation requests. All warranty and replacement claims are handled exclusively through this self-service workflow for faster tracking and resolution.',
    tiersTitle: 'Warranty Tiers by Product',
    tiers: [
      {
        label: 'Full Duration Warranty',
        desc: 'Covered for replacement or compensation throughout the entire duration shown on the product card.',
        tone: 'emerald',
      },
      {
        label: 'Fixed-Term Warranty',
        desc: 'Covered only during the specified window (e.g. 24h, 7 days, 30 days) from delivery.',
        tone: 'cyan',
      },
      {
        label: 'Login Warranty Only',
        desc: 'Guarantees successful first sign-in within the first 24 hours after delivery.',
        tone: 'amber',
      },
      {
        label: 'No Warranty',
        desc: 'Products explicitly marked No Warranty are not eligible for replacement or refund after delivery.',
        tone: 'slate',
      },
    ],
    stepsTitle: 'How Compensation Works',
    steps: [
      'Select your order in the “Submit Claim” tab; eligibility is checked automatically against the warranty term.',
      'Choose the issue type, describe the problem clearly, and optionally attach a screenshot.',
      'Once reviewed, your replacement credentials or wallet refund appear directly under “My Claims”.',
    ],
    voidTitle: 'Conditions That Void Warranty',
    voidItems: [
      'Changing the email, password, or PIN on shared accounts.',
      'Signing in on more devices than allowed in the product instructions.',
      'Violating the usage and activation instructions delivered with the order.',
      'Submitting after the warranty window expires or on No Warranty items.',
    ],
    ctaStartClaim: 'Submit a Claim Now',
    loginPromptTitle: 'Sign in to submit a claim',
    loginPromptBody: 'Please sign in first to view your digital orders and open or track warranty claims.',
    loginBtn: 'Sign In',
    selectOrderLabel: 'Select Order',
    noOrdersHint: 'No eligible digital product orders were found in your account yet.',
    issueTypeLabel: 'Issue Type',
    issues: {
      not_working: 'Product / account not working',
      wrong_credentials: 'Invalid login credentials',
      stopped_early: 'Subscription stopped early',
      missing_features: 'Features do not match description',
      other: 'Other issue',
    } as Record<DigitalWarrantyIssueType, string>,
    descLabel: 'Problem Description',
    descPlaceholder: 'Describe the issue clearly (error message, when it stopped, etc.)...',
    evidenceLabel: 'Screenshot (Optional)',
    uploadEvidence: 'Attach Image',
    removeEvidence: 'Remove',
    submitBtn: 'Submit Warranty Claim',
    submittingBtn: 'Submitting...',
    submitSuccessTitle: 'Claim submitted successfully',
    submitSuccessNote: 'Track updates and receive replacement credentials under “My Claims”.',
    goToMineBtn: 'View My Claims',
    emptyClaims: 'You have not submitted any warranty claims yet.',
    statusMap: {
      pending: 'Pending',
      under_review: 'Under Review',
      replaced: 'Replaced',
      refunded: 'Refunded to Wallet',
      rejected: 'Rejected',
    },
    eligMap: {
      covered: 'Covered',
      login_only: 'Login Warranty (24h)',
      expired: 'Expired',
      no_warranty: 'No Warranty',
      unspecified: 'Reviewed per product',
    },
    replacementTitle: 'Replacement Credentials',
    adminReplyTitle: 'Store Response',
    copied: 'Copied',
    copy: 'Copy',
    refundedLabel: 'Refunded to wallet:',
    claimIdLabel: 'Claim ID:',
    orderIdLabel: 'Order:',
    refresh: 'Refresh',
  },
};

function quickOrderEligibility(order: DigitalOrderRecord) {
  const txt = `${order.productName || ''} ${order.productDescription || ''}`.toLowerCase();
  const base = Number(order.deliveredAt || order.createdAt || Date.now());
  if (
    /(no[\s-]*(warranty|guarantee|bh)|without\s+warranty|\bkbh\b|بدون\s*ضمان|garantisiz)/.test(txt)
  ) {
    return 'no_warranty' as const;
  }
  if (/(login\s*only|login\s*warranty|ضمان\s*الدخول|giriş\s*garanti)/.test(txt)) {
    return Date.now() - base <= 24 * 60 * 60 * 1000 ? ('login_only' as const) : ('expired' as const);
  }
  if (/(lifetime|permanent|مدى\s*الحياة|ömür\s*boyu)/.test(txt)) {
    return 'covered' as const;
  }
  const m = txt.match(/(\d+)\s*(years?|yrs?|y|months?|mos?|mo|weeks?|wks?|w|days?|d|hours?|hrs?|h)\b/);
  if (m) {
    const n = Number(m[1]);
    const u = m[2];
    const hrs = u.startsWith('y')
      ? n * 8760
      : u.startsWith('mo')
      ? n * 720
      : u.startsWith('w')
      ? n * 168
      : u.startsWith('d')
      ? n * 24
      : n;
    if (hrs > 0 && Date.now() - base > hrs * 60 * 60 * 1000) {
      return 'expired' as const;
    }
    return 'covered' as const;
  }
  return 'unspecified' as const;
}

export const DigitalWarrantyModal: React.FC<DigitalWarrantyModalProps> = ({
  open,
  onClose,
  lang,
  authToken,
  isAuthenticated,
  orders,
  initialTab = 'policy',
  preselectedOrderId,
  resolveOrderTitle,
  onRequireAuth,
}) => {
  const c = MODAL_COPY[lang] || MODAL_COPY.ar;
  const isRtl = lang === 'ar';
  const fileRef = useRef<HTMLInputElement | null>(null);
  const getDisplayTitle = useCallback(
    (item: { productId?: string; productName: string }) => {
      if (resolveOrderTitle) {
        const resolved = resolveOrderTitle(item).trim();
        if (resolved) return resolved;
      }
      return cleanDigitalProductTitle(item.productName || '');
    },
    [resolveOrderTitle]
  );

  const [activeTab, setActiveTab] = useState<'policy' | 'claim' | 'mine'>(initialTab);
  const [selectedOrderId, setSelectedOrderId] = useState<string>('');
  const [issueType, setIssueType] = useState<DigitalWarrantyIssueType>('not_working');
  const [description, setDescription] = useState('');
  const [evidenceImage, setEvidenceImage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [createdClaim, setCreatedClaim] = useState<DigitalWarrantyClaim | null>(null);

  const [claims, setClaims] = useState<DigitalWarrantyClaim[]>([]);
  const [loadingClaims, setLoadingClaims] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const eligibleOrders = useMemo(
    () => orders.filter((o) => o.status !== 'CANCELLED' && o.status !== 'FAILED'),
    [orders]
  );

  const selectedOrder = useMemo(
    () => eligibleOrders.find((o) => o.id === selectedOrderId) || null,
    [eligibleOrders, selectedOrderId]
  );

  const selectedOrderElig = useMemo(
    () => (selectedOrder ? quickOrderEligibility(selectedOrder) : null),
    [selectedOrder]
  );

  const fetchMyClaims = useCallback(async () => {
    if (!authToken || !isAuthenticated) return;
    setLoadingClaims(true);
    try {
      const res = await fetch('/api/digital/warranty-claims/mine', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data?.claims)) {
        setClaims(data.claims);
      }
    } catch {
      // silent
    } finally {
      setLoadingClaims(false);
    }
  }, [authToken, isAuthenticated]);

  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab);
    setSubmitError(null);
    setCreatedClaim(null);
    if (preselectedOrderId) {
      setSelectedOrderId(preselectedOrderId);
    } else if (eligibleOrders[0]?.id) {
      setSelectedOrderId((prev) => prev || eligibleOrders[0].id);
    }
    if (isAuthenticated && authToken) {
      void fetchMyClaims();
    }
  }, [open, initialTab, preselectedOrderId, eligibleOrders, isAuthenticated, authToken, fetchMyClaims]);

  if (!open) return null;

  const handleImagePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxW = 960;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          setEvidenceImage(canvas.toDataURL('image/jpeg', 0.78));
        } else {
          setEvidenceImage(String(reader.result || ''));
        }
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) {
      onRequireAuth?.();
      return;
    }
    setSubmitError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/digital/warranty-claims', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          orderId: selectedOrderId,
          issueType,
          description: description.trim(),
          evidenceImage: evidenceImage || undefined,
          lang,
          displayProductName: selectedOrder ? getDisplayTitle(selectedOrder).slice(0, 200) : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        setSubmitError(data?.error || 'تعذر إرسال طلب التعويض حالياً.');
        return;
      }
      setCreatedClaim(data.claim);
      setDescription('');
      setEvidenceImage(null);
      void fetchMyClaims();
    } catch {
      setSubmitError('تعذر الاتصال بالخادم حالياً.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
  };

  const statusTone = (st: DigitalWarrantyClaim['status']) => {
    if (st === 'replaced' || st === 'refunded')
      return 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300';
    if (st === 'under_review') return 'bg-cyan-500/15 border-cyan-500/35 text-cyan-300';
    if (st === 'rejected') return 'bg-rose-500/15 border-rose-500/35 text-rose-300';
    return 'bg-amber-500/15 border-amber-500/35 text-amber-300';
  };

  const eligTone = (el: string) => {
    if (el === 'covered') return 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300';
    if (el === 'login_only') return 'bg-amber-500/15 border-amber-500/35 text-amber-300';
    if (el === 'expired' || el === 'no_warranty')
      return 'bg-rose-500/15 border-rose-500/35 text-rose-300';
    return 'bg-white/10 border-white/15 text-slate-300';
  };

  return (
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[90vh] bg-[#0B0F1A] border border-white/15 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-white/10 flex items-center justify-between gap-3 shrink-0 bg-[#070A12]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-black text-white truncate">{c.title}</h2>
              <p className="text-[11px] text-slate-400 truncate">{c.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-4 sm:px-5 pt-3 pb-2 border-b border-white/10 flex items-center gap-1.5 shrink-0">
          {(
            [
              { id: 'policy', label: c.tabPolicy, icon: ShieldAlert },
              { id: 'claim', label: c.tabClaim, icon: FileWarning },
              { id: 'mine', label: c.tabMine, icon: ClipboardList },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  setCreatedClaim(null);
                  setSubmitError(null);
                }}
                className={`px-3 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap cursor-pointer border transition-colors ${
                  active
                    ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50'
                    : 'bg-[#070A12] text-slate-400 border-white/10 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
                {tab.id === 'mine' && claims.length > 0 && (
                  <span className="font-mono tabular-nums text-[10px] opacity-85">
                    ({claims.length})
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 text-xs">
          {/* POLICY TAB */}
          {activeTab === 'policy' && (
            <>
              <div className="p-3.5 rounded-xl bg-amber-500/12 border border-amber-400/35 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <div className="font-black text-amber-200">{c.exclusiveNoticeTitle}</div>
                  <p className="text-[11px] leading-relaxed text-amber-100/90">
                    {c.exclusiveNoticeBody}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <h3 className="font-black text-white text-xs">{c.tiersTitle}</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {c.tiers.map((tier, idx) => (
                    <div
                      key={idx}
                      className="p-3 rounded-xl bg-[#070A12] border border-white/10 space-y-1"
                    >
                      <div
                        className={`font-extrabold text-xs ${
                          tier.tone === 'emerald'
                            ? 'text-emerald-300'
                            : tier.tone === 'cyan'
                            ? 'text-cyan-300'
                            : tier.tone === 'amber'
                            ? 'text-amber-300'
                            : 'text-slate-300'
                        }`}
                      >
                        {tier.label}
                      </div>
                      <p className="text-[11px] text-slate-400 leading-relaxed">{tier.desc}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-[#070A12] border border-white/10 space-y-2">
                <h3 className="font-black text-white text-xs">{c.stepsTitle}</h3>
                <ol className="space-y-1.5 text-[11px] text-slate-300">
                  {c.steps.map((step, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className="w-5 h-5 rounded-md bg-cyan-500/15 border border-cyan-400/30 text-cyan-300 font-mono tabular-nums text-[10px] font-bold flex items-center justify-center shrink-0">
                        {i + 1}
                      </span>
                      <span className="leading-relaxed pt-0.5">{step}</span>
                    </li>
                  ))}
                </ol>
              </div>

              <div className="p-3.5 rounded-xl bg-rose-500/8 border border-rose-500/25 space-y-2">
                <h3 className="font-black text-rose-200 text-xs">{c.voidTitle}</h3>
                <ul className="space-y-1.5 text-[11px] text-rose-100/85">
                  {c.voidItems.map((item, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                      <span className="leading-relaxed">{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                onClick={() => setActiveTab('claim')}
                className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#070A12] font-black text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <FileWarning className="w-4 h-4" />
                <span>{c.ctaStartClaim}</span>
              </button>
            </>
          )}

          {/* SUBMIT CLAIM TAB */}
          {activeTab === 'claim' && (
            <>
              {!isAuthenticated ? (
                <div className="p-6 rounded-xl bg-[#070A12] border border-white/10 text-center space-y-3">
                  <ShieldAlert className="w-8 h-8 text-amber-300 mx-auto" />
                  <div className="font-black text-white text-sm">{c.loginPromptTitle}</div>
                  <p className="text-[11px] text-slate-400 max-w-sm mx-auto">{c.loginPromptBody}</p>
                  {onRequireAuth && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onRequireAuth();
                      }}
                      className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-[#070A12] font-black text-xs cursor-pointer"
                    >
                      {c.loginBtn}
                    </button>
                  )}
                </div>
              ) : createdClaim ? (
                <div className="p-5 rounded-xl bg-emerald-500/10 border border-emerald-500/35 text-center space-y-3">
                  <CheckCircle2 className="w-9 h-9 text-emerald-300 mx-auto" />
                  <div className="font-black text-white text-sm">{c.submitSuccessTitle}</div>
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#070A12] border border-white/10 font-mono tabular-nums text-xs text-emerald-300">
                    <span>{c.claimIdLabel}</span>
                    <span>#{createdClaim.id}</span>
                  </div>
                  <p className="text-[11px] text-slate-300 max-w-sm mx-auto">
                    {c.submitSuccessNote}
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('mine')}
                    className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#070A12] font-black text-xs cursor-pointer"
                  >
                    {c.goToMineBtn}
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-3.5">
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-400/25 text-[11px] text-amber-100/90 flex items-center gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    <span>{c.exclusiveNoticeBody}</span>
                  </div>

                  {eligibleOrders.length === 0 ? (
                    <div className="p-5 rounded-xl bg-[#070A12] border border-white/10 text-center text-slate-400">
                      {c.noOrdersHint}
                    </div>
                  ) : (
                    <>
                      <div className="space-y-1.5">
                        <label className="font-bold text-slate-300 block">{c.selectOrderLabel}</label>
                        <select
                          value={selectedOrderId}
                          onChange={(e) => setSelectedOrderId(e.target.value)}
                          className="w-full px-3 py-2.5 rounded-xl bg-[#070A12] border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400"
                        >
                          {eligibleOrders.map((ord) => (
                            <option key={ord.id} value={ord.id} className="bg-[#0B0F1A]">
                              #{ord.id} — {getDisplayTitle(ord).slice(0, 70)} (${Number(ord.priceUsd || 0).toFixed(2)})
                            </option>
                          ))}
                        </select>
                        {selectedOrderElig && (
                          <div className="flex items-center gap-2 pt-0.5">
                            <span
                              className={`px-2.5 py-0.5 rounded-lg border text-[10px] font-bold ${eligTone(
                                selectedOrderElig
                              )}`}
                            >
                              {c.eligMap[selectedOrderElig]}
                            </span>
                            {selectedOrder && (
                              <span className="text-[10px] text-slate-500 tabular-nums">
                                {new Date(selectedOrder.deliveredAt || selectedOrder.createdAt).toLocaleDateString()}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <label className="font-bold text-slate-300 block">{c.issueTypeLabel}</label>
                        <select
                          value={issueType}
                          onChange={(e) => setIssueType(e.target.value as DigitalWarrantyIssueType)}
                          className="w-full px-3 py-2.5 rounded-xl bg-[#070A12] border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400"
                        >
                          {(Object.keys(c.issues) as DigitalWarrantyIssueType[]).map((k) => (
                            <option key={k} value={k} className="bg-[#0B0F1A]">
                              {c.issues[k]}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="space-y-1.5">
                        <label className="font-bold text-slate-300 block">{c.descLabel}</label>
                        <textarea
                          rows={4}
                          required
                          minLength={10}
                          value={description}
                          onChange={(e) => setDescription(e.target.value)}
                          placeholder={c.descPlaceholder}
                          className="w-full px-3 py-2.5 rounded-xl bg-[#070A12] border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400 resize-none"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="font-bold text-slate-300 block">{c.evidenceLabel}</label>
                        <input
                          ref={fileRef}
                          type="file"
                          accept="image/*"
                          onChange={handleImagePick}
                          className="hidden"
                        />
                        {evidenceImage ? (
                          <div className="flex items-center gap-3 p-2 rounded-xl bg-[#070A12] border border-white/10">
                            <img
                              src={evidenceImage}
                              alt=""
                              className="w-16 h-12 rounded-lg object-cover border border-white/10"
                            />
                            <button
                              type="button"
                              onClick={() => setEvidenceImage(null)}
                              className="px-2.5 py-1 rounded-lg bg-rose-500/15 text-rose-300 text-[11px] font-bold cursor-pointer"
                            >
                              {c.removeEvidence}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => fileRef.current?.click()}
                            className="px-3 py-2 rounded-xl bg-[#070A12] hover:bg-white/5 border border-dashed border-white/20 text-slate-300 text-xs font-bold flex items-center gap-2 cursor-pointer"
                          >
                            <ImagePlus className="w-4 h-4 text-cyan-400" />
                            <span>{c.uploadEvidence}</span>
                          </button>
                        )}
                      </div>

                      {submitError && (
                        <div className="p-3 rounded-xl bg-rose-500/12 border border-rose-500/35 text-rose-200 text-[11px] font-bold">
                          {submitError}
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={
                          submitting ||
                          selectedOrderElig === 'no_warranty' ||
                          selectedOrderElig === 'expired'
                        }
                        className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#070A12] font-black text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>{submitting ? c.submittingBtn : c.submitBtn}</span>
                      </button>
                    </>
                  )}
                </form>
              )}
            </>
          )}

          {/* MY CLAIMS TAB */}
          {activeTab === 'mine' && (
            <div className="space-y-3">
              {!isAuthenticated ? (
                <div className="p-6 rounded-xl bg-[#070A12] border border-white/10 text-center space-y-3">
                  <div className="font-black text-white text-sm">{c.loginPromptTitle}</div>
                  <p className="text-[11px] text-slate-400">{c.loginPromptBody}</p>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-end">
                    <button
                      type="button"
                      onClick={fetchMyClaims}
                      disabled={loadingClaims}
                      className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-cyan-300 flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${loadingClaims ? 'animate-spin' : ''}`} />
                      <span>{c.refresh}</span>
                    </button>
                  </div>

                  {claims.length === 0 ? (
                    <div className="p-6 rounded-xl bg-[#070A12] border border-white/10 text-center text-slate-400">
                      {c.emptyClaims}
                    </div>
                  ) : (
                    claims.map((clm) => (
                      <div
                        key={clm.id}
                        className="p-3.5 rounded-xl bg-[#070A12] border border-white/10 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-black text-white text-xs truncate">
                              {getDisplayTitle(clm)}
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono tabular-nums mt-0.5 flex items-center gap-2">
                              <span>#{clm.id}</span>
                              <span>·</span>
                              <span>
                                {c.orderIdLabel} #{clm.orderId}
                              </span>
                            </div>
                          </div>
                          <span
                            className={`px-2.5 py-1 rounded-lg border text-[10px] font-extrabold whitespace-nowrap ${statusTone(
                              clm.status
                            )}`}
                          >
                            {c.statusMap[clm.status]}
                          </span>
                        </div>

                        <p className="text-[11px] text-slate-300 leading-relaxed">
                          {clm.description}
                        </p>

                        {clm.status === 'refunded' && typeof clm.refundedUsd === 'number' && (
                          <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-[11px] font-bold tabular-nums">
                            {c.refundedLabel} ${clm.refundedUsd.toFixed(2)}
                          </div>
                        )}

                        {clm.replacementData && (
                          <div className="p-2.5 rounded-lg bg-cyan-500/10 border border-cyan-500/30 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-black text-cyan-200">
                                {c.replacementTitle}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleCopy(clm.id, clm.replacementData || '')}
                                className="px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-200 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                              >
                                {copiedId === clm.id ? (
                                  <>
                                    <Check className="w-3 h-3" />
                                    <span>{c.copied}</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" />
                                    <span>{c.copy}</span>
                                  </>
                                )}
                              </button>
                            </div>
                            <pre
                              dir="ltr"
                              className="text-[11px] font-mono text-white whitespace-pre-wrap break-all bg-[#070A12] p-2 rounded-lg border border-white/10"
                            >
                              {clm.replacementData}
                            </pre>
                          </div>
                        )}

                        {clm.adminNote && (
                          <div className="p-2.5 rounded-lg bg-white/5 border border-white/10 text-[11px] text-slate-300">
                            <span className="font-bold text-slate-200">{c.adminReplyTitle}: </span>
                            {clm.adminNote}
                          </div>
                        )}

                        <div className="flex items-center gap-1.5 text-[10px] text-slate-500 tabular-nums">
                          <Clock className="w-3 h-3" />
                          <span>{new Date(clm.createdAt).toLocaleString()}</span>
                        </div>
                      </div>
                    ))
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
