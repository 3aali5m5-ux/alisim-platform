import React, { useEffect, useMemo, useState } from 'react';
import {
  ShoppingBag,
  Search,
  RefreshCw,
  Zap,
  Clock,
  CheckCircle2,
  XCircle,
  Copy,
  Check,
  Sparkles,
  Palette,
  Tv,
  Gamepad2,
  Shield,
  MessageCircle,
  Package,
  AlertCircle,
  Wallet,
  X,
  Loader2,
  ArrowUpDown,
  KeyRound,
  Mail,
  Calendar,
  ShieldCheck,
  AlertTriangle,
  FileText,
  ChevronDown,
  Hand,
} from 'lucide-react';
import {
  AppLanguage,
  DigitalCatalogProduct,
  DigitalCustomSection,
  DigitalOrderRecord,
  DigitalProductCategory,
  DigitalStoreConfig,
  SupportedCurrency,
} from '../types';
import { ExchangeRatesConfig, formatCurrencyAmount } from '../services/hybridSyncEngine';
import {
  DIGITAL_BRAND_MATCHERS,
  DigitalBrandIcon,
  matchDigitalBrand,
  prewarmDigitalBrandIcons,
} from './DigitalBrandIcon';
import {
  cleanDigitalProductTitle,
  parseDigitalDescription,
  summarizeDigitalDescription,
} from '../utils/digitalFormatters';
import { useDigitalTranslations } from '../services/digitalTranslator';

interface DigitalStoreWorkspaceProps {
  lang?: AppLanguage;
  products: DigitalCatalogProduct[];
  customSections?: DigitalCustomSection[];
  loading: boolean;
  storeConfig?: DigitalStoreConfig;
  activeOrders: DigitalOrderRecord[];
  walletUsd: number;
  currency: SupportedCurrency;
  rates: ExchangeRatesConfig;
  isAuthenticated: boolean;
  onRefreshCatalog: (force?: boolean) => Promise<void> | void;
  onBuyProduct: (payload: {
    productId: string;
    providerId?: string;
    quantity: number;
    customerEmail?: string;
    customerAccounts?: string[];
    slotMonths?: number;
  }) => Promise<{ ok: boolean; order?: DigitalOrderRecord; isDeliveredNow?: boolean; error?: string }>;
  onRequireAuth: () => void;
  onOpenWallet: () => void;
  onOpenHistory?: () => void;
}

type SortMode = 'popular' | 'price_asc' | 'price_desc';

const PAGE_SIZE = 36;

const COPY_TEXT: Record<
  AppLanguage,
  {
    title: string;
    subtitle: string;
    searchPlaceholder: string;
    refresh: string;
    allCats: string;
    allBrands: string;
    catAi: string;
    catStreaming: string;
    catDesign: string;
    catGaming: string;
    catVpn: string;
    catSocial: string;
    catOther: string;
    sortPopular: string;
    sortAsc: string;
    sortDesc: string;
    instantDelivery: string;
    autoUpgrade: string;
    slotSub: string;
    manualDelivery: string;
    available: string;
    sold: string;
    outOfStock: string;
    buyNow: string;
    emptyCatalog: string;
    disabledStore: string;
    recentOrdersTitle: string;
    viewAllHistory: string;
    statusDelivered: string;
    statusPending: string;
    statusManualPending: string;
    statusCancelled: string;
    copy: string;
    copied: string;
    copyAllCreds: string;
    modalTitle: string;
    specsTitle: string;
    detailsTitle: string;
    importantNotesTitle: string;
    noDescription: string;
    quantity: string;
    monthsLabel: string;
    monthSuffix: string;
    emailLabel: string;
    emailPlaceholder: string;
    customerInputDefault: string;
    accountsLabel: string;
    totalPrice: string;
    yourBalance: string;
    insufficientFunds: string;
    topUpNow: string;
    confirmBuy: string;
    loginToBuy: string;
    cancel: string;
    promoPrefix: string;
    bonusPrefix: string;
    showingCount: string;
    loadMore: string;
    credUser: string;
    credPass: string;
    credVerify: string;
    credExpiry: string;
    qtyLabel: string;
    manualNoteLabel: string;
    etaPrefix: string;
    manualPendingHint: string;
  }
> = {
  ar: {
    title: 'متجر المنتجات الرقمية',
    subtitle: 'منتجات رقمية جاهزة واشتراكات رسمية بتسليم تلقائي أو يدوي وأفضل سعر من المصادر',
    searchPlaceholder: 'ابحث عن ChatGPT، Canva، Netflix، Telegram، VPN...',
    refresh: 'تحديث القائمة',
    allCats: 'الكل',
    allBrands: 'كل المنصات',
    catAi: 'ذكاء اصطناعي',
    catStreaming: 'بث وترفيه',
    catDesign: 'تصميم',
    catGaming: 'ألعاب',
    catVpn: 'VPN وحماية',
    catSocial: 'تواصل',
    catOther: 'منوّعات وإيميلات',
    sortPopular: 'الأكثر طلباً',
    sortAsc: 'الأقل سعراً',
    sortDesc: 'الأعلى سعراً',
    instantDelivery: 'تسليم فوري',
    autoUpgrade: 'ترقية / تفعيل آلي',
    slotSub: 'اشتراك مقعد',
    manualDelivery: 'تسليم يدوي',
    available: 'متوفر',
    sold: 'مبيع',
    outOfStock: 'نفد المخزون',
    buyNow: 'شراء الآن',
    emptyCatalog: 'لا توجد منتجات رقمية مطابقة لخيارات البحث الحالية.',
    disabledStore: 'قسم المنتجات الرقمية قيد الصيانة المؤقتة من الإدارة.',
    recentOrdersTitle: 'طلباتك الرقمية الأخيرة والتسليم',
    viewAllHistory: 'عرض كل الطلبات',
    statusDelivered: 'تم التسليم',
    statusPending: 'قيد التسليم الآلي...',
    statusManualPending: 'قيد التنفيذ والتسليم اليدوي...',
    statusCancelled: 'ملغي ومسترد',
    copy: 'نسخ',
    copied: 'تم!',
    copyAllCreds: 'نسخ كامل البيانات',
    modalTitle: 'تأكيد طلب المنتج الرقمي',
    specsTitle: 'مواصفات الباقة',
    detailsTitle: 'تفاصيل وشروط الخدمة',
    importantNotesTitle: 'تنبيهات هامة قبل التفعيل',
    noDescription: 'تسليم موثوق وسريع بمجرد تأكيد الشراء.',
    quantity: 'الكمية',
    monthsLabel: 'مدة الاشتراك',
    monthSuffix: 'شهر',
    emailLabel: 'البريد الإلكتروني للتسليم / التفعيل',
    emailPlaceholder: 'example@email.com',
    customerInputDefault: 'أدخل البريد الإلكتروني أو معرّف الحساب المطلوب',
    accountsLabel: 'الحسابات / الإيميلات المطلوب ترقيتها',
    totalPrice: 'الإجمالي المطلوب',
    yourBalance: 'رصيدك الحالي',
    insufficientFunds: 'رصيد المحفظة غير كافٍ لإتمام هذا الطلب.',
    topUpNow: 'شحن المحفظة الآن',
    confirmBuy: 'تأكيد والشراء الآن',
    loginToBuy: 'سجّل الدخول للشراء',
    cancel: 'إلغاء',
    promoPrefix: 'عرض الكمية:',
    bonusPrefix: 'مجاناً',
    showingCount: 'عرض',
    loadMore: 'عرض المزيد من المنتجات الرقمية',
    credUser: 'الحساب / الإيميل:',
    credPass: 'كلمة المرور:',
    credVerify: 'إيميل التحقق:',
    credExpiry: 'الصلاحية:',
    qtyLabel: 'الكمية',
    manualNoteLabel: 'ملاحظة التسليم:',
    etaPrefix: 'مدة التسليم:',
    manualPendingHint: 'تم استلام طلبك بنجاح وسيقوم فريق المتجر بتسليمه في أقرب وقت.',
  },
  tr: {
    title: 'Dijital Ürünler Mağazası',
    subtitle: 'Anlık otomatik veya manuel teslimat ve en uygun kaynak fiyatlarıyla dijital ürünler ve abonelikler',
    searchPlaceholder: 'ChatGPT, Canva, Netflix, Telegram, VPN ara...',
    refresh: 'Listeyi Yenile',
    allCats: 'Tümü',
    allBrands: 'Tüm Markalar',
    catAi: 'Yapay Zeka',
    catStreaming: 'Yayın & Medya',
    catDesign: 'Tasarım',
    catGaming: 'Oyun',
    catVpn: 'VPN & Güvenlik',
    catSocial: 'Sosyal',
    catOther: 'Diğer & E-posta',
    sortPopular: 'Popüler',
    sortAsc: 'En Düşük Fiyat',
    sortDesc: 'En Yüksek Fiyat',
    instantDelivery: 'Anlık Teslimat',
    autoUpgrade: 'Oto Yükseltme',
    slotSub: 'Slot Abonelik',
    manualDelivery: 'Manuel Teslimat',
    available: 'Stok',
    sold: 'Satılan',
    outOfStock: 'Tükendi',
    buyNow: 'Satın Al',
    emptyCatalog: 'Aramanızla eşleşen dijital ürün bulunamadı.',
    disabledStore: 'Dijital Ürünler mağazası geçici olarak bakımdadır.',
    recentOrdersTitle: 'Son Dijital Siparişleriniz ve Teslimatlar',
    viewAllHistory: 'Tüm Geçmiş',
    statusDelivered: 'Teslim Edildi',
    statusPending: 'Otomatik İşleniyor...',
    statusManualPending: 'Manuel İşleniyor...',
    statusCancelled: 'İptal & İade',
    copy: 'Kopyala',
    copied: 'Kopyalandı!',
    copyAllCreds: 'Tüm Bilgileri Kopyala',
    modalTitle: 'Dijital Ürün Sipariş Onayı',
    specsTitle: 'Paket Özellikleri',
    detailsTitle: 'Hizmet Detayları',
    importantNotesTitle: 'Önemli Kullanım Notları',
    noDescription: 'Onay sonrası sistem tarafından güvenle teslim edilir.',
    quantity: 'Adet',
    monthsLabel: 'Abonelik Süresi',
    monthSuffix: 'Ay',
    emailLabel: 'Teslimat / Aktivasyon E-postası',
    emailPlaceholder: 'example@email.com',
    customerInputDefault: 'Teslimat için hesap / e-posta / kullanıcı adı girin',
    accountsLabel: 'Yükseltilecek Hesaplar / E-postalar',
    totalPrice: 'Toplam Tutar',
    yourBalance: 'Mevcut Bakiye',
    insufficientFunds: 'Bu işlem için bakiyeniz yetersiz.',
    topUpNow: 'Bakiye Yükle',
    confirmBuy: 'Onayla ve Satın Al',
    loginToBuy: 'Satın Almak İçin Giriş Yap',
    cancel: 'İptal',
    promoPrefix: 'Miktar Bonusu:',
    bonusPrefix: 'Ücretsiz',
    showingCount: 'Gösterilen',
    loadMore: 'Daha Fazla Dijital Ürün Göster',
    credUser: 'Kullanıcı / E-posta:',
    credPass: 'Şifre:',
    credVerify: 'Doğrulama E-postası:',
    credExpiry: 'Bitiş:',
    qtyLabel: 'Adet',
    manualNoteLabel: 'Teslimat Notu:',
    etaPrefix: 'Teslim Süresi:',
    manualPendingHint: 'Siparişiniz alındı; ekibimiz en kısa sürede teslim edecektir.',
  },
  en: {
    title: 'Digital Products Store',
    subtitle: 'Digital products and official subscriptions with instant automated or manual delivery at the best rates',
    searchPlaceholder: 'Search ChatGPT, Canva, Netflix, Telegram, VPN...',
    refresh: 'Refresh',
    allCats: 'All',
    allBrands: 'All Platforms',
    catAi: 'AI Tools',
    catStreaming: 'Streaming',
    catDesign: 'Design',
    catGaming: 'Gaming',
    catVpn: 'VPN & Security',
    catSocial: 'Social',
    catOther: 'Other & Email',
    sortPopular: 'Most Popular',
    sortAsc: 'Lowest Price',
    sortDesc: 'Highest Price',
    instantDelivery: 'Instant Delivery',
    autoUpgrade: 'Auto Upgrade',
    slotSub: 'Slot Plan',
    manualDelivery: 'Manual Delivery',
    available: 'Stock',
    sold: 'Sold',
    outOfStock: 'Out of Stock',
    buyNow: 'Buy Now',
    emptyCatalog: 'No digital products match your filters.',
    disabledStore: 'The Digital Products store is temporarily paused for maintenance.',
    recentOrdersTitle: 'Recent Digital Orders & Delivery',
    viewAllHistory: 'View Full History',
    statusDelivered: 'Delivered',
    statusPending: 'Auto-Delivering...',
    statusManualPending: 'Manual Delivery Pending...',
    statusCancelled: 'Cancelled & Refunded',
    copy: 'Copy',
    copied: 'Copied!',
    copyAllCreds: 'Copy All Credentials',
    modalTitle: 'Confirm Digital Product Order',
    specsTitle: 'Plan Specifications',
    detailsTitle: 'Service Details & Rules',
    importantNotesTitle: 'Important Usage Notes',
    noDescription: 'Fast, reliable delivery right after purchase confirmation.',
    quantity: 'Quantity',
    monthsLabel: 'Duration',
    monthSuffix: 'mo',
    emailLabel: 'Delivery / Account Email',
    emailPlaceholder: 'example@email.com',
    customerInputDefault: 'Enter target account ID or email',
    accountsLabel: 'Accounts / Emails to Upgrade',
    totalPrice: 'Total Due',
    yourBalance: 'Wallet Balance',
    insufficientFunds: 'Insufficient wallet balance for this purchase.',
    topUpNow: 'Top Up Wallet',
    confirmBuy: 'Confirm Purchase',
    loginToBuy: 'Sign In to Purchase',
    cancel: 'Cancel',
    promoPrefix: 'Bulk Bonus:',
    bonusPrefix: 'Free',
    showingCount: 'Showing',
    loadMore: 'Show More Digital Products',
    credUser: 'User/Email:',
    credPass: 'Password:',
    credVerify: 'Verify Email:',
    credExpiry: 'Expiry:',
    qtyLabel: 'Qty',
    manualNoteLabel: 'Delivery Note:',
    etaPrefix: 'Delivery ETA:',
    manualPendingHint: 'Order received — our store team will fulfill and deliver it shortly.',
  },
};

const CATEGORY_META: Array<{
  id: 'all' | DigitalProductCategory;
  icon: React.FC<{ className?: string }>;
  labelKey: keyof typeof COPY_TEXT['ar'];
}> = [
  { id: 'all', icon: ShoppingBag, labelKey: 'allCats' },
  { id: 'ai', icon: Sparkles, labelKey: 'catAi' },
  { id: 'streaming', icon: Tv, labelKey: 'catStreaming' },
  { id: 'design', icon: Palette, labelKey: 'catDesign' },
  { id: 'gaming', icon: Gamepad2, labelKey: 'catGaming' },
  { id: 'vpn', icon: Shield, labelKey: 'catVpn' },
  { id: 'social', icon: MessageCircle, labelKey: 'catSocial' },
  { id: 'other', icon: Package, labelKey: 'catOther' },
];

function getLocalizedProductRawName(product: DigitalCatalogProduct, lang: AppLanguage): string {
  if (lang === 'ar' && product.nameAr) return product.nameAr;
  if (lang === 'tr' && product.nameTr) return product.nameTr;
  if (lang === 'en' && product.nameEn) return product.nameEn;
  return cleanDigitalProductTitle(product.name);
}

function getLocalizedProductRawDesc(product: DigitalCatalogProduct, lang: AppLanguage): string {
  if (lang === 'ar' && product.descriptionAr) return product.descriptionAr;
  if (lang === 'tr' && product.descriptionTr) return product.descriptionTr;
  if (lang === 'en' && product.descriptionEn) return product.descriptionEn;
  return product.description || '';
}

function getLocalizedSectionRawName(sec: DigitalCustomSection, lang: AppLanguage): string {
  if (lang === 'tr' && sec.nameTr) return sec.nameTr;
  if (lang === 'en' && sec.nameEn) return sec.nameEn;
  return sec.nameAr;
}

export const DigitalStoreWorkspace: React.FC<DigitalStoreWorkspaceProps> = ({
  lang = 'ar',
  products,
  customSections = [],
  loading,
  storeConfig,
  activeOrders,
  walletUsd,
  currency,
  rates,
  isAuthenticated,
  onRefreshCatalog,
  onBuyProduct,
  onRequireAuth,
  onOpenWallet,
  onOpenHistory,
}) => {
  const c = COPY_TEXT[lang];
  const isRtl = lang === 'ar';
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedBrandId, setSelectedBrandId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('popular');
  const [visibleLimit, setVisibleLimit] = useState<number>(PAGE_SIZE);
  const [refreshing, setRefreshing] = useState(false);

  // Modal state
  const [selectedProduct, setSelectedProduct] = useState<DigitalCatalogProduct | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerAccounts, setCustomerAccounts] = useState<string[]>(['']);
  const [slotMonths, setSlotMonths] = useState<number>(1);
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [recentBannerOrder, setRecentBannerOrder] = useState<DigitalOrderRecord | null>(null);

  const formatPrice = (usd: number) => formatCurrencyAmount(usd, currency, rates);

  const handleCopy = (val: string, key: string) => {
    navigator.clipboard.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const enabledCustomSections = useMemo(
    () =>
      [...customSections]
        .filter((s) => s.isEnabled !== false)
        .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)),
    [customSections]
  );

  // Pre-warm brand icons from official sources once catalog loads so card icons render in 0ms
  useEffect(() => {
    if (products.length === 0) return;
    const topNames = products.slice(0, 180).map((p) => p.name);
    const popularNames = DIGITAL_BRAND_MATCHERS.filter((b) => b.quickFilter).map((b) => b.label);
    prewarmDigitalBrandIcons([...popularNames, ...topNames], 40);
  }, [products]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: products.length };
    for (const p of products) {
      if (p.customSectionId) {
        counts[p.customSectionId] = (counts[p.customSectionId] || 0) + 1;
      } else {
        counts[p.category] = (counts[p.category] || 0) + 1;
      }
    }
    return counts;
  }, [products]);

  // Compute active quick-filter brands present inside current category
  const activeQuickBrands = useMemo(() => {
    const pool =
      selectedCategory === 'all'
        ? products
        : products.filter(
            (p) =>
              p.customSectionId === selectedCategory ||
              (!p.customSectionId && p.category === selectedCategory)
          );
    const counts = new Map<string, number>();
    for (const p of pool) {
      const m = matchDigitalBrand(p.name);
      if (m) {
        counts.set(m.id, (counts.get(m.id) || 0) + 1);
      }
    }
    return DIGITAL_BRAND_MATCHERS.filter((b) => (counts.get(b.id) || 0) > 0)
      .sort((a, b) => {
        const qa = a.quickFilter ? 1 : 0;
        const qb = b.quickFilter ? 1 : 0;
        if (qa !== qb) return qb - qa;
        return (counts.get(b.id) || 0) - (counts.get(a.id) || 0);
      })
      .slice(0, 12)
      .map((b) => ({ brand: b, count: counts.get(b.id) || 0 }));
  }, [products, selectedCategory]);

  // Reset pagination when filters change
  useEffect(() => {
    setVisibleLimit(PAGE_SIZE);
  }, [selectedCategory, selectedBrandId, searchQuery, sortMode]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = products.filter((p) => {
      if (selectedCategory !== 'all') {
        const isCustomSec = enabledCustomSections.some((s) => s.id === selectedCategory);
        if (isCustomSec) {
          if (p.customSectionId !== selectedCategory && p.category !== selectedCategory) return false;
        } else {
          if (p.customSectionId || p.category !== selectedCategory) return false;
        }
      }
      if (selectedBrandId !== 'all') {
        const matched = matchDigitalBrand(p.name);
        if (!matched || matched.id !== selectedBrandId) return false;
      }
      if (q) {
        const hay = `${p.name} ${p.nameAr || ''} ${p.nameEn || ''} ${p.nameTr || ''} ${p.description} ${p.productId}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      const aStock = a.available > 0 ? 1 : 0;
      const bStock = b.available > 0 ? 1 : 0;
      if (aStock !== bStock) return bStock - aStock;
      if (sortMode === 'price_asc') return a.finalPriceUsd - b.finalPriceUsd;
      if (sortMode === 'price_desc') return b.finalPriceUsd - a.finalPriceUsd;
      return b.sold - a.sold;
    });
  }, [products, enabledCustomSections, selectedCategory, selectedBrandId, searchQuery, sortMode]);

  const visibleProducts = useMemo(
    () => filteredProducts.slice(0, visibleLimit),
    [filteredProducts, visibleLimit]
  );

  const parsedSelectedDescription = useMemo(() => {
    if (!selectedProduct) return { specs: [], notes: [], warnings: [] };
    return parseDigitalDescription(getLocalizedProductRawDesc(selectedProduct, lang), lang);
  }, [selectedProduct, lang]);

  const latestOrders = useMemo(() => {
    const merged = [...activeOrders];
    if (recentBannerOrder && !merged.some((o) => o.id === recentBannerOrder.id)) {
      merged.unshift(recentBannerOrder);
    }
    return merged.slice(0, 4);
  }, [activeOrders, recentBannerOrder]);

  // Automatic real-time translation of visible catalog, section names, modal details, and recent orders
  const translationBatchTexts = useMemo(() => {
    const list: (string | undefined)[] = [];
    for (const sec of enabledCustomSections) {
      list.push(getLocalizedSectionRawName(sec, lang), sec.descriptionAr);
    }
    for (const p of visibleProducts) {
      list.push(
        getLocalizedProductRawName(p, lang),
        summarizeDigitalDescription(getLocalizedProductRawDesc(p, lang)),
        p.manualDeliveryEta
      );
    }
    if (selectedProduct) {
      list.push(
        getLocalizedProductRawName(selectedProduct, lang),
        selectedProduct.manualDeliveryEta,
        selectedProduct.customerInputLabel
      );
      for (const spec of parsedSelectedDescription.specs) {
        if (!spec.isLtr) list.push(spec.value);
      }
      for (const note of parsedSelectedDescription.notes) list.push(note);
      for (const warn of parsedSelectedDescription.warnings) list.push(warn);
      for (const promo of selectedProduct.promotions || []) {
        if (promo.description) list.push(promo.description);
      }
    }
    for (const ord of latestOrders) {
      list.push(cleanDigitalProductTitle(ord.productName), ord.manualDeliveryNote);
    }
    return list;
  }, [
    enabledCustomSections,
    visibleProducts,
    selectedProduct,
    parsedSelectedDescription,
    latestOrders,
    lang,
  ]);

  const tr = useDigitalTranslations(translationBatchTexts, lang);

  const openBuyModal = (product: DigitalCatalogProduct) => {
    setSelectedProduct(product);
    setQuantity(1);
    setCustomerEmail('');
    setCustomerAccounts(['']);
    const allowed = product.purchaseRequirements?.allowedMonths;
    setSlotMonths(allowed && allowed.length > 0 ? allowed[0] : 1);
    setModalError(null);
  };

  const handleQtyChange = (nextQty: number) => {
    if (!selectedProduct) return;
    const isFixed =
      selectedProduct.productType === 'slot' ||
      selectedProduct.purchaseRequirements?.quantityFixed === 1;
    if (isFixed) {
      setQuantity(1);
      return;
    }
    const maxAllowed = Math.min(20, Math.max(1, selectedProduct.available));
    const clamped = Math.max(1, Math.min(maxAllowed, nextQty));
    setQuantity(clamped);
    setCustomerAccounts((prev) => {
      const arr = [...prev];
      while (arr.length < clamped) arr.push('');
      return arr.slice(0, clamped);
    });
  };

  const needsSlotMonths = Boolean(
    selectedProduct &&
      (selectedProduct.purchaseRequirements?.slotMonths ||
        selectedProduct.productId === 'slot_chatgpt_business')
  );
  const needsAccountsList = Boolean(
    selectedProduct &&
      (selectedProduct.purchaseRequirements?.customerAccounts ||
        (selectedProduct.productType === 'upgrade_account' && quantity > 1))
  );
  const needsSingleEmail = Boolean(
    selectedProduct &&
      !needsAccountsList &&
      (selectedProduct.purchaseRequirements?.customerEmail ||
        selectedProduct.productType === 'upgrade_account')
  );

  const totalCostUsd = selectedProduct
    ? Number((selectedProduct.finalPriceUsd * quantity).toFixed(2))
    : 0;
  const hasEnoughBalance = walletUsd >= totalCostUsd;

  const handleSubmitPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProduct) return;
    if (!isAuthenticated) {
      onRequireAuth();
      return;
    }
    if (!hasEnoughBalance) {
      onOpenWallet();
      return;
    }
    setModalError(null);
    setSubmitting(true);
    try {
      const cleanAccounts = customerAccounts.map((x) => x.trim()).filter(Boolean);
      const res = await onBuyProduct({
        productId: selectedProduct.productId,
        providerId: selectedProduct.providerId,
        quantity,
        customerEmail: needsSingleEmail ? customerEmail.trim() : cleanAccounts[0] || undefined,
        customerAccounts: needsAccountsList ? cleanAccounts : undefined,
        slotMonths: needsSlotMonths ? slotMonths : undefined,
      });
      if (!res.ok) {
        setModalError(res.error || 'تعذر إتمام الشراء حالياً.');
      } else {
        if (res.order) setRecentBannerOrder(res.order);
        setSelectedProduct(null);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const triggerManualRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshCatalog(true);
    } finally {
      setRefreshing(false);
    }
  };

  const selectedCustomSectionObj = useMemo(
    () => enabledCustomSections.find((s) => s.id === selectedCategory) || null,
    [enabledCustomSections, selectedCategory]
  );

  const iconUrlByProductId = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of products) {
      if (p.iconUrl) map.set(p.productId, p.iconUrl);
    }
    return map;
  }, [products]);

  if (storeConfig && !storeConfig.enabled) {
    return (
      <div className="cyber-glass rounded-2xl p-8 text-center space-y-3 border border-amber-500/30">
        <AlertCircle className="w-10 h-10 text-amber-400 mx-auto" />
        <h2 className="text-base font-black text-white">{c.title}</h2>
        <p className="text-xs text-slate-300">{c.disabledStore}</p>
      </div>
    );
  }

  const getDeliveryBadgeLabel = (product: DigitalCatalogProduct) => {
    if (product.deliveryMode === 'manual' || product.productType === 'manual') {
      return c.manualDelivery;
    }
    if (product.productType === 'account') return c.instantDelivery;
    if (product.productType === 'slot') return c.slotSub;
    return c.autoUpgrade;
  };

  return (
    <div className="space-y-4">
      {/* Storefront Header, Categories, Custom Manual Sections & Quick Brand Strip */}
      <div className="cyber-glass rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-600 to-cyan-500 text-white flex items-center justify-center shrink-0">
              <ShoppingBag className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base sm:text-lg font-black text-white leading-tight">{c.title}</h1>
              <p className="text-xs text-slate-400 mt-0.5">{c.subtitle}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:w-64 min-w-[200px]">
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

            <div className="flex items-center gap-1.5 bg-[#070A12] border border-white/10 rounded-xl px-2.5 py-1.5">
              <ArrowUpDown className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as SortMode)}
                className="bg-transparent text-xs font-bold text-white focus:outline-none cursor-pointer"
              >
                <option value="popular" className="bg-[#0B0F1A]">
                  {c.sortPopular}
                </option>
                <option value="price_asc" className="bg-[#0B0F1A]">
                  {c.sortAsc}
                </option>
                <option value="price_desc" className="bg-[#0B0F1A]">
                  {c.sortDesc}
                </option>
              </select>
            </div>

            <button
              type="button"
              onClick={triggerManualRefresh}
              disabled={refreshing || loading}
              className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-cyan-300 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing || loading ? 'animate-spin' : ''}`} />
              <span>{c.refresh}</span>
            </button>
          </div>
        </div>

        {/* Category & Custom Sub-Sections Filter Strip */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {CATEGORY_META.map((cat) => {
            const count = categoryCounts[cat.id] || 0;
            if (cat.id !== 'all' && count === 0) return null;
            const Icon = cat.icon;
            const isSelected = selectedCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  setSelectedCategory(cat.id);
                  setSelectedBrandId('all');
                }}
                className={`px-3 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer border ${
                  isSelected
                    ? 'bg-gradient-to-l from-indigo-600 to-cyan-600 text-white border-transparent btn-solid-white'
                    : 'bg-[#070A12] text-slate-400 border-white/10 hover:text-white hover:border-white/20'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{c[cat.labelKey]}</span>
                <span className="text-[10px] font-mono tabular-nums opacity-80">({count})</span>
              </button>
            );
          })}

          {enabledCustomSections.map((sec) => {
            const count = categoryCounts[sec.id] || 0;
            const secName = tr(getLocalizedSectionRawName(sec, lang));
            const isSelected = selectedCategory === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => {
                  setSelectedCategory(sec.id);
                  setSelectedBrandId('all');
                }}
                className={`px-3 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer border ${
                  isSelected
                    ? 'bg-gradient-to-l from-indigo-600 to-cyan-600 text-white border-transparent btn-solid-white'
                    : 'bg-[#070A12] text-slate-300 border-white/10 hover:text-white hover:border-cyan-400/35'
                }`}
              >
                <DigitalBrandIcon
                  name={secName}
                  iconUrl={sec.iconUrl || 'lucide:layers'}
                  size="xs"
                  className="!border-0 !bg-transparent"
                />
                <span>{secName}</span>
                <span className="text-[10px] font-mono tabular-nums opacity-80">({count})</span>
              </button>
            );
          })}
        </div>

        {/* Selected Custom Section Intro Banner */}
        {selectedCustomSectionObj && selectedCustomSectionObj.descriptionAr && (
          <div className="px-3.5 py-2.5 rounded-xl bg-indigo-500/10 border border-indigo-400/25 flex items-center gap-2.5 text-xs text-slate-200">
            <DigitalBrandIcon
              name={tr(getLocalizedSectionRawName(selectedCustomSectionObj, lang))}
              iconUrl={selectedCustomSectionObj.iconUrl || 'lucide:layers'}
              size="sm"
            />
            <div className="min-w-0">
              <div className="font-black text-white text-xs">
                {tr(getLocalizedSectionRawName(selectedCustomSectionObj, lang))}
              </div>
              <div className="text-[11px] text-slate-300">
                {tr(selectedCustomSectionObj.descriptionAr)}
              </div>
            </div>
          </div>
        )}

        {/* Quick Platform Brand Filter Bar (with live fetched source icons) */}
        {activeQuickBrands.length > 1 && (
          <div className="pt-2 border-t border-white/10 flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => setSelectedBrandId('all')}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer border ${
                selectedBrandId === 'all'
                  ? 'bg-white/10 text-white border-cyan-400/50'
                  : 'bg-[#070A12] text-slate-400 border-white/10 hover:text-white'
              }`}
            >
              {c.allBrands}
            </button>
            {activeQuickBrands.map(({ brand, count }) => {
              const active = selectedBrandId === brand.id;
              return (
                <button
                  key={brand.id}
                  type="button"
                  onClick={() => setSelectedBrandId(active ? 'all' : brand.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap shrink-0 flex items-center gap-1.5 transition-colors cursor-pointer border ${
                    active
                      ? 'bg-indigo-600/25 text-white border-cyan-400/70'
                      : 'bg-[#070A12] text-slate-300 border-white/10 hover:border-white/25 hover:text-white'
                  }`}
                >
                  <DigitalBrandIcon
                    name={brand.label}
                    brandOverride={brand}
                    size="xs"
                    className="!border-0 !bg-transparent"
                  />
                  <span>{brand.label}</span>
                  <span className="text-[10px] font-mono tabular-nums text-slate-400">{count}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Recent / Active Digital Orders Strip */}
      {isAuthenticated && latestOrders.length > 0 && (
        <div className="cyber-glass rounded-2xl p-4 space-y-3 border border-cyan-500/20">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs sm:text-sm font-black text-white flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-cyan-400" />
              <span>{c.recentOrdersTitle}</span>
            </h2>
            {onOpenHistory && (
              <button
                type="button"
                onClick={onOpenHistory}
                className="text-[11px] font-bold text-cyan-300 hover:underline cursor-pointer"
              >
                {c.viewAllHistory}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {latestOrders.map((ord) => {
              const isDelivered = ord.status === 'DELIVERED';
              const isPending = ord.status === 'PENDING_DELIVERY';
              const isManual = ord.deliveryMode === 'manual' || ord.productType === 'manual';
              const allCredsText = (ord.accounts || [])
                .map((acc, idx) => {
                  const parts = [
                    acc.user ? `${c.credUser} ${acc.user}` : '',
                    acc.password ? `${c.credPass} ${acc.password}` : '',
                    acc.verifyEmail ? `${c.credVerify} ${acc.verifyEmail}` : '',
                    acc.expiryText ? `${c.credExpiry} ${acc.expiryText}` : '',
                    acc.otherInfo ? `${acc.otherInfo}` : '',
                  ].filter(Boolean);
                  return (ord.accounts?.length || 0) > 1
                    ? `#${idx + 1} | ${parts.join(' | ')}`
                    : parts.join('\n');
                })
                .join('\n\n');

              return (
                <div
                  key={ord.id}
                  className={`p-3.5 rounded-xl bg-[#070A12] border space-y-2.5 ${
                    isPending
                      ? 'border-amber-500/40'
                      : isDelivered
                      ? 'border-emerald-500/35'
                      : 'border-rose-500/30'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <DigitalBrandIcon
                        name={ord.productName}
                        iconUrl={iconUrlByProductId.get(ord.productId)}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-black text-white truncate">
                          {tr(cleanDigitalProductTitle(ord.productName))}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono mt-0.5 tabular-nums">
                          {ord.id} · {c.qtyLabel} {ord.finalQuantity} · {formatPrice(ord.priceUsd)}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`text-[10px] font-extrabold shrink-0 flex items-center gap-1 ${
                        isDelivered
                          ? 'text-emerald-300'
                          : isPending
                          ? 'text-amber-300'
                          : 'text-rose-300'
                      }`}
                    >
                      {isDelivered ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : isPending ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {isDelivered
                          ? c.statusDelivered
                          : isPending
                          ? isManual
                            ? c.statusManualPending
                            : c.statusPending
                          : c.statusCancelled}
                      </span>
                    </span>
                  </div>

                  {isPending && isManual && (
                    <div className="text-[11px] text-amber-200/90 bg-amber-500/10 border border-amber-500/25 rounded-lg px-2.5 py-2">
                      {c.manualPendingHint}
                    </div>
                  )}

                  {ord.manualDeliveryNote && (!ord.accounts || ord.accounts.length === 0) && (
                    <div className="text-[11px] text-slate-200 bg-[#0B0F1A] border border-white/10 rounded-lg px-2.5 py-2">
                      <span className="text-cyan-300 font-bold">{c.manualNoteLabel} </span>
                      <span>{tr(ord.manualDeliveryNote)}</span>
                    </div>
                  )}

                  {ord.accounts && ord.accounts.length > 0 && (
                    <div className="space-y-1.5">
                      {ord.accounts.map((acc, idx) => (
                        <div
                          key={`${ord.id}-acc-${idx}`}
                          className="p-2.5 rounded-lg bg-[#0B0F1A] border border-white/10 space-y-1 text-[11px]"
                        >
                          {acc.user && (
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-400 shrink-0">{c.credUser}</span>
                              <button
                                type="button"
                                onClick={() => handleCopy(acc.user!, `${ord.id}-u-${idx}`)}
                                className="font-mono text-cyan-300 hover:underline flex items-center gap-1 truncate cursor-pointer"
                                dir="ltr"
                              >
                                <span className="truncate">{acc.user}</span>
                                {copiedKey === `${ord.id}-u-${idx}` ? (
                                  <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                                ) : (
                                  <Copy className="w-3 h-3 shrink-0" />
                                )}
                              </button>
                            </div>
                          )}
                          {acc.password && (
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-400 shrink-0">{c.credPass}</span>
                              <button
                                type="button"
                                onClick={() => handleCopy(acc.password!, `${ord.id}-p-${idx}`)}
                                className="font-mono text-emerald-300 hover:underline flex items-center gap-1 truncate cursor-pointer"
                                dir="ltr"
                              >
                                <span className="truncate">{acc.password}</span>
                                {copiedKey === `${ord.id}-p-${idx}` ? (
                                  <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                                ) : (
                                  <Copy className="w-3 h-3 shrink-0" />
                                )}
                              </button>
                            </div>
                          )}
                          {acc.verifyEmail && (
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-400 shrink-0">{c.credVerify}</span>
                              <span className="font-mono text-slate-200 truncate" dir="ltr">
                                {acc.verifyEmail}
                              </span>
                            </div>
                          )}
                          {acc.expiryText && (
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-400 shrink-0">{c.credExpiry}</span>
                              <span className="font-mono text-amber-300 truncate" dir="ltr">
                                {acc.expiryText}
                              </span>
                            </div>
                          )}
                          {acc.otherInfo && (
                            <div className="text-[11px] text-slate-300 break-words pt-0.5 border-t border-white/5">
                              {acc.otherInfo}
                            </div>
                          )}
                        </div>
                      ))}

                      {allCredsText && (
                        <button
                          type="button"
                          onClick={() => handleCopy(allCredsText, `all-${ord.id}`)}
                          className="w-full py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-[11px] font-bold text-emerald-300 flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          {copiedKey === `all-${ord.id}` ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedKey === `all-${ord.id}` ? c.copied : c.copyAllCreds}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Product Grid */}
      {loading && products.length === 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="cyber-glass rounded-2xl p-4 h-52 animate-pulse flex flex-col justify-between"
            >
              <div className="flex items-start gap-3">
                <div className="w-11 h-11 rounded-xl bg-white/10 shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 bg-white/10 rounded w-4/5" />
                  <div className="h-3 bg-white/5 rounded w-1/2" />
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="h-3 bg-white/5 rounded w-full" />
                <div className="h-3 bg-white/5 rounded w-2/3" />
              </div>
              <div className="flex items-center justify-between pt-3 border-t border-white/10">
                <div className="h-5 bg-white/10 rounded w-20" />
                <div className="h-9 bg-indigo-600/30 rounded-xl w-24" />
              </div>
            </div>
          ))}
        </div>
      ) : filteredProducts.length === 0 ? (
        <div className="cyber-glass rounded-2xl py-14 text-center space-y-2">
          <Package className="w-9 h-9 text-slate-500 mx-auto" />
          <p className="text-xs text-slate-400">{c.emptyCatalog}</p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {visibleProducts.map((product) => {
              const inStock = product.available > 0;
              const rawTitle = getLocalizedProductRawName(product, lang);
              const rawSummary = summarizeDigitalDescription(getLocalizedProductRawDesc(product, lang));
              const displayTitle = tr(rawTitle);
              const displayPreview = rawSummary ? tr(rawSummary) : '';
              const isManual = product.deliveryMode === 'manual' || product.productType === 'manual';
              const deliveryLabel = getDeliveryBadgeLabel(product);

              return (
                <div
                  key={product.key}
                  className="cyber-glass rounded-2xl p-4 h-full flex flex-col justify-between gap-3.5 border border-white/10 hover:border-cyan-400/40 hover:-translate-y-0.5 transition-all"
                >
                  <div className="space-y-3">
                    {/* Brand / Custom Icon + Clean Translated Title */}
                    <div className="flex items-start gap-3">
                      <DigitalBrandIcon
                        name={product.name}
                        category={product.category}
                        iconUrl={product.iconUrl}
                        size="md"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <h3 className="text-[13px] sm:text-sm font-black text-white leading-snug line-clamp-2">
                          {displayTitle}
                        </h3>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                          <span className={inStock ? 'text-emerald-400' : 'text-rose-400'}>
                            {inStock ? `${c.available}: ${product.available}` : c.outOfStock}
                          </span>
                          <span className="text-slate-600" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-slate-400 tabular-nums">
                            {c.sold}: {product.sold}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Clean Translated Summary */}
                    <p
                      dir="auto"
                      className="text-[11px] text-slate-400 leading-relaxed line-clamp-2 min-h-[2.3rem]"
                    >
                      {displayPreview || c.noDescription}
                    </p>

                    {/* Quiet inline delivery & ETA / promo row */}
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-300 font-medium">
                      <span
                        className={`inline-flex items-center gap-1 font-bold ${
                          isManual ? 'text-amber-300' : 'text-cyan-300'
                        }`}
                      >
                        {isManual ? (
                          <Hand className="w-3 h-3 shrink-0" />
                        ) : product.productType === 'account' ? (
                          <Zap className="w-3 h-3 shrink-0" />
                        ) : (
                          <Clock className="w-3 h-3 shrink-0" />
                        )}
                        <span>{deliveryLabel}</span>
                      </span>
                      {isManual && product.manualDeliveryEta && (
                        <>
                          <span className="text-slate-600" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-slate-300">{tr(product.manualDeliveryEta)}</span>
                        </>
                      )}
                      {product.promotions && product.promotions.length > 0 && (
                        <>
                          <span className="text-slate-600" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-amber-300 font-bold">
                            +{product.promotions[0].bonusQuantity} {c.bonusPrefix} /{' '}
                            {product.promotions[0].minQuantity}+
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Aligned Price & Buy Action Footer */}
                  <div className="mt-auto pt-3 border-t border-white/10 flex items-center justify-between gap-3">
                    <div className="text-base font-black font-mono text-white tabular-nums" dir="ltr">
                      {formatPrice(product.finalPriceUsd)}
                    </div>

                    <button
                      type="button"
                      disabled={!inStock}
                      onClick={() => openBuyModal(product)}
                      className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                        inStock
                          ? 'bg-gradient-to-l from-indigo-600 to-cyan-600 hover:brightness-110 text-white btn-solid-white'
                          : 'bg-white/5 text-slate-500 cursor-not-allowed'
                      }`}
                    >
                      <ShoppingBag className="w-3.5 h-3.5" />
                      <span>{inStock ? c.buyNow : c.outOfStock}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Windowed Pagination Footer */}
          {filteredProducts.length > visibleProducts.length && (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-1 px-1">
              <span className="text-xs text-slate-400 tabular-nums">
                {c.showingCount} {visibleProducts.length} / {filteredProducts.length}
              </span>
              <button
                type="button"
                onClick={() => setVisibleLimit((prev) => prev + PAGE_SIZE)}
                className="px-5 py-2.5 rounded-xl bg-[#0B1120] hover:bg-white/10 border border-white/15 text-xs font-extrabold text-cyan-300 flex items-center gap-2 cursor-pointer transition-colors"
              >
                <span>
                  {c.loadMore} ({filteredProducts.length - visibleProducts.length})
                </span>
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Luxurious Structured & Auto-Translated Purchase Confirmation Modal */}
      {selectedProduct && (
        <div
          onClick={() => !submitting && setSelectedProduct(null)}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[90vh] flex flex-col cyber-glass rounded-2xl border border-white/15 overflow-hidden shadow-2xl"
          >
            {/* Modal Header */}
            <div className="px-5 py-4 bg-[#070A12] border-b border-white/10 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <ShieldCheck className="w-4 h-4 text-cyan-400 shrink-0" />
                <h3 className="text-sm font-black text-white truncate">{c.modalTitle}</h3>
              </div>
              <button
                type="button"
                onClick={() => !submitting && setSelectedProduct(null)}
                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSubmitPurchase}
              className="flex-1 overflow-y-auto p-5 space-y-4"
            >
              {/* Product Hero Card Inside Modal */}
              <div className="p-3.5 rounded-xl bg-[#070A12] border border-white/10 flex items-start gap-3">
                <DigitalBrandIcon
                  name={selectedProduct.name}
                  category={selectedProduct.category}
                  iconUrl={selectedProduct.iconUrl}
                  size="lg"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="text-sm font-black text-white leading-snug">
                    {tr(getLocalizedProductRawName(selectedProduct, lang))}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                    <span
                      className={`font-bold ${
                        selectedProduct.deliveryMode === 'manual' ? 'text-amber-300' : 'text-cyan-300'
                      }`}
                    >
                      {getDeliveryBadgeLabel(selectedProduct)}
                    </span>
                    {selectedProduct.manualDeliveryEta && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-slate-300">
                          {c.etaPrefix} {tr(selectedProduct.manualDeliveryEta)}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="text-emerald-400 font-bold tabular-nums">
                      {c.available}: {selectedProduct.available}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono font-bold text-white tabular-nums" dir="ltr">
                      {formatPrice(selectedProduct.finalPriceUsd)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Structured Luxury Product Description (Auto-Translated & Never Jumbled) */}
              {(parsedSelectedDescription.specs.length > 0 ||
                parsedSelectedDescription.notes.length > 0 ||
                parsedSelectedDescription.warnings.length > 0 ||
                (selectedProduct.promotions && selectedProduct.promotions.length > 0)) && (
                <div className="rounded-xl bg-[#070A12] border border-white/10 overflow-hidden divide-y divide-white/10">
                  {/* Extracted Key Specs Grid */}
                  {parsedSelectedDescription.specs.length > 0 && (
                    <div className="p-3.5 space-y-2.5">
                      <div className="text-[11px] font-extrabold text-cyan-300 flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5" />
                        <span>{c.specsTitle}</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {parsedSelectedDescription.specs.map((spec) => (
                          <div
                            key={spec.key}
                            className="p-2.5 rounded-lg bg-[#0B1120] border border-white/5 space-y-1"
                          >
                            <div className="text-[10px] font-bold text-slate-400">{spec.label}</div>
                            <div
                              dir={spec.isLtr ? 'ltr' : 'auto'}
                              className={`text-xs font-bold text-white break-words ${
                                spec.isLtr ? 'font-mono text-cyan-200 text-start' : ''
                              }`}
                            >
                              {spec.isLtr ? spec.value : tr(spec.value)}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Organized Line-by-Line Details */}
                  {parsedSelectedDescription.notes.length > 0 && (
                    <div className="p-3.5 space-y-2">
                      <div className="text-[11px] font-extrabold text-slate-300">
                        {c.detailsTitle}
                      </div>
                      <ul className="space-y-1.5 max-h-40 overflow-y-auto pe-1">
                        {parsedSelectedDescription.notes.map((line, i) => (
                          <li
                            key={i}
                            dir="auto"
                            className="text-xs text-slate-300 leading-relaxed py-1 border-b border-white/5 last:border-b-0 flex items-start gap-2"
                          >
                            <span className="text-cyan-400 font-mono text-[10px] mt-1 shrink-0 tabular-nums">
                              {String(i + 1).padStart(2, '0')}
                            </span>
                            <span className="flex-1 break-words">{tr(line)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Dedicated Clear Warnings / Usage Terms */}
                  {parsedSelectedDescription.warnings.length > 0 && (
                    <div className="p-3.5 bg-amber-500/[0.06] space-y-2">
                      <div className="text-[11px] font-extrabold text-amber-300 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>{c.importantNotesTitle}</span>
                      </div>
                      <ul className="space-y-1.5 max-h-36 overflow-y-auto pe-1">
                        {parsedSelectedDescription.warnings.map((warn, i) => (
                          <li
                            key={i}
                            dir="auto"
                            className="text-xs text-amber-100/90 leading-relaxed py-1 border-b border-amber-500/15 last:border-b-0 break-words"
                          >
                            {tr(warn)}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Bulk Quantity Promotions */}
                  {selectedProduct.promotions && selectedProduct.promotions.length > 0 && (
                    <div className="px-3.5 py-2.5 bg-emerald-500/[0.06] text-xs text-emerald-300 font-bold flex flex-wrap items-center gap-2">
                      <span>{c.promoPrefix}</span>
                      <span>
                        {selectedProduct.promotions
                          .map((p) => `${p.minQuantity}+ ⇐ +${p.bonusQuantity} ${c.bonusPrefix}`)
                          .join(' · ')}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Quantity (unless slot/fixed) */}
              {selectedProduct.productType !== 'slot' &&
                selectedProduct.purchaseRequirements?.quantityFixed !== 1 && (
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-300 block">{c.quantity}</label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleQtyChange(quantity - 1)}
                        className="w-9 h-9 rounded-xl bg-[#070A12] border border-white/10 text-white font-black hover:border-cyan-400 cursor-pointer"
                      >
                        -
                      </button>
                      <input
                        type="number"
                        min={1}
                        max={Math.min(20, Math.max(1, selectedProduct.available))}
                        value={quantity}
                        onChange={(e) => handleQtyChange(Number(e.target.value) || 1)}
                        className="w-20 text-center py-2 rounded-xl bg-[#070A12] border border-white/10 text-white font-mono text-sm font-black focus:outline-none focus:border-cyan-400 tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={() => handleQtyChange(quantity + 1)}
                        className="w-9 h-9 rounded-xl bg-[#070A12] border border-white/10 text-white font-black hover:border-cyan-400 cursor-pointer"
                      >
                        +
                      </button>
                      <span className="text-[11px] text-slate-400 font-mono ms-auto tabular-nums">
                        {c.available}: {selectedProduct.available}
                      </span>
                    </div>
                  </div>
                )}

              {/* Slot Months */}
              {needsSlotMonths && (
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-cyan-400" />
                    <span>{c.monthsLabel}</span>
                  </label>
                  <div className="grid grid-cols-4 gap-2">
                    {(selectedProduct.purchaseRequirements?.allowedMonths &&
                    selectedProduct.purchaseRequirements.allowedMonths.length > 0
                      ? selectedProduct.purchaseRequirements.allowedMonths
                      : [1, 2, 3, 6]
                    ).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setSlotMonths(m)}
                        className={`py-2 rounded-xl text-xs font-extrabold border cursor-pointer ${
                          slotMonths === m
                            ? 'bg-indigo-600/30 border-cyan-400 text-white'
                            : 'bg-[#070A12] border-white/10 text-slate-400 hover:text-white'
                        }`}
                      >
                        {m} {c.monthSuffix}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Single Email or Custom Manual Input */}
              {needsSingleEmail && (
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-cyan-400" />
                    <span>
                      {selectedProduct.customerInputLabel
                        ? tr(selectedProduct.customerInputLabel)
                        : c.emailLabel}
                    </span>
                  </label>
                  <input
                    type="text"
                    required
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    placeholder={
                      selectedProduct.deliveryMode === 'manual'
                        ? selectedProduct.customerInputLabel
                          ? tr(selectedProduct.customerInputLabel)
                          : c.customerInputDefault
                        : c.emailPlaceholder
                    }
                    dir={selectedProduct.deliveryMode === 'manual' ? 'auto' : 'ltr'}
                    className="w-full px-3 py-2.5 rounded-xl bg-[#070A12] border border-white/15 text-xs text-white font-mono focus:outline-none focus:border-cyan-400"
                  />
                </div>
              )}

              {/* Multiple Accounts (upgrade_account) */}
              {needsAccountsList && (
                <div className="space-y-2">
                  <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-cyan-400" />
                    <span>
                      {c.accountsLabel} ({quantity})
                    </span>
                  </label>
                  <div className="space-y-2 max-h-40 overflow-y-auto">
                    {Array.from({ length: quantity }).map((_, idx) => (
                      <input
                        key={idx}
                        type="text"
                        required
                        value={customerAccounts[idx] || ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCustomerAccounts((prev) => {
                            const next = [...prev];
                            next[idx] = val;
                            return next;
                          });
                        }}
                        placeholder={`${c.emailPlaceholder} #${idx + 1}`}
                        dir="ltr"
                        className="w-full px-3 py-2 rounded-xl bg-[#070A12] border border-white/15 text-xs text-white font-mono focus:outline-none focus:border-cyan-400"
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* Price Summary */}
              <div className="p-3.5 rounded-xl bg-[#070A12] border border-white/10 space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">{c.totalPrice}:</span>
                  <span className="font-mono font-black text-base text-cyan-300 tabular-nums" dir="ltr">
                    {formatPrice(totalCostUsd)}
                  </span>
                </div>
                {isAuthenticated && (
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">{c.yourBalance}:</span>
                    <span
                      className={`font-mono font-bold tabular-nums ${
                        hasEnoughBalance ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                      dir="ltr"
                    >
                      {formatPrice(walletUsd)}
                    </span>
                  </div>
                )}
              </div>

              {modalError && (
                <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 font-bold">
                  {modalError}
                </div>
              )}

              {isAuthenticated && !hasEnoughBalance && (
                <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/35 text-xs text-amber-200 flex items-center justify-between gap-2">
                  <span>{c.insufficientFunds}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedProduct(null);
                      onOpenWallet();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-black text-[11px] shrink-0 cursor-pointer flex items-center gap-1"
                  >
                    <Wallet className="w-3.5 h-3.5" />
                    <span>{c.topUpNow}</span>
                  </button>
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setSelectedProduct(null)}
                  className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-bold text-slate-300 cursor-pointer"
                >
                  {c.cancel}
                </button>
                {!isAuthenticated ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedProduct(null);
                      onRequireAuth();
                    }}
                    className="flex-1 py-2.5 rounded-xl bg-gradient-to-l from-indigo-600 to-cyan-600 text-white text-xs font-extrabold cursor-pointer btn-solid-white"
                  >
                    {c.loginToBuy}
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={submitting || !hasEnoughBalance}
                    className="flex-1 py-2.5 rounded-xl bg-gradient-to-l from-indigo-600 to-cyan-600 hover:brightness-110 text-white text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 btn-solid-white"
                  >
                    {submitting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4" />
                    )}
                    <span>{c.confirmBuy}</span>
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
