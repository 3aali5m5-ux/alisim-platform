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
  BookOpen,
  ArrowLeft,
  ArrowRight,
  ReceiptText,
  SlidersHorizontal,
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
import {
  useDigitalAiGuide,
  useDigitalCatalogPreparation,
} from '../services/digitalAiGuide';
import { DigitalWarrantyModal } from './DigitalWarrantyModal';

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
  authToken?: string | null;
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

type SortMode = 'warranty_desc' | 'popular' | 'price_asc' | 'price_desc';
type WarrantyFilterMode = 'all' | 'long' | 'mid' | 'short' | 'none_unspec';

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
    sortWarranty: string;
    sortPopular: string;
    sortAsc: string;
    sortDesc: string;
    warrantyAll: string;
    warrantyLong: string;
    warrantyMid: string;
    warrantyShort: string;
    warrantyNone: string;
    warrantyUnspecified: string;
    resetFilters: string;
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
    lastOrderBtn: string;
    orderModalTitle: string;
    usageInstructionsTitle: string;
    noUsageInstructions: string;
    goToOrdersBtn: string;
    closeModalBtn: string;
    orderIdLabel: string;
    aiRewriting: string;
    aiSavedHint: string;
    aiRetryBtn: string;
    aiErrorHint: string;
    prepTitleFull: string;
    prepTitleIncremental: string;
    prepTitleChecking: string;
    prepSubtitle: string;
    prepSavedFootnote: string;
    prepItemsLabel: string;
    prepErrorTitle: string;
    prepRetryBtn: string;
    warrantyBtn: string;
    filtersBtn: string;
    clearFilters: string;
    claimOrderBtn: string;
  }
> = {
  ar: {
    title: 'متجر المنتجات الرقمية',
    subtitle: 'منتجات رقمية جاهزة واشتراكات رسمية بتسليم تلقائي أو يدوي وأفضل الأسعار',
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
    sortWarranty: 'الأطول ضماناً أولاً',
    sortPopular: 'الأكثر طلباً',
    sortAsc: 'الأقل سعراً',
    sortDesc: 'الأعلى سعراً',
    warrantyAll: 'كل الضمانات',
    warrantyLong: 'طويل / كامل المدة',
    warrantyMid: '7–29 يوم',
    warrantyShort: 'ساعات–6 أيام',
    warrantyNone: 'بدون / غير محدد',
    warrantyUnspecified: 'غير محدد الضمان',
    resetFilters: 'إعادة ضبط الفلاتر',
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
    lastOrderBtn: 'آخر طلب',
    orderModalTitle: 'تفاصيل الطلب وإرشادات الاستخدام',
    usageInstructionsTitle: 'إرشادات الاستخدام والتفعيل',
    noUsageInstructions: 'لا توجد إرشادات إضافية مرفقة مع هذا المنتج.',
    goToOrdersBtn: 'الذهاب إلى طلبات المنتجات الرقمية',
    closeModalBtn: 'إغلاق',
    orderIdLabel: 'رقم الطلب:',
    aiRewriting: 'جارٍ تحميل التفاصيل...',
    aiSavedHint: 'دليل الاستخدام جاهز',
    aiRetryBtn: 'تحديث التفاصيل',
    aiErrorHint: 'تعذّر تحديث التفاصيل الآن.',
    prepTitleFull: 'جارٍ تجهيز المتجر...',
    prepTitleIncremental: 'جارٍ تحديث المتجر...',
    prepTitleChecking: 'جارٍ تحميل المنتجات...',
    prepSubtitle: 'لحظات وتكون جميع المنتجات الرقمية جاهزة للاستعراض.',
    prepSavedFootnote: 'نُعدّ لك القائمة بأحدث التفاصيل والأسعار.',
    prepItemsLabel: 'منتج',
    prepErrorTitle: 'تعذّر تحميل المنتجات حالياً',
    prepRetryBtn: 'إعادة المحاولة',
    warrantyBtn: 'الضمان والتعويض',
    filtersBtn: 'فلاتر',
    clearFilters: 'مسح الفلاتر',
    claimOrderBtn: 'طلب تعويض',
  },
  tr: {
    title: 'Dijital Ürünler Mağazası',
    subtitle: 'Anlık otomatik veya manuel teslimat ve en uygun fiyatlarla dijital ürünler ve abonelikler',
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
    sortWarranty: 'En Uzun Garanti',
    sortPopular: 'Popüler',
    sortAsc: 'En Düşük Fiyat',
    sortDesc: 'En Yüksek Fiyat',
    warrantyAll: 'Tüm Garantiler',
    warrantyLong: 'Uzun / Tam Garanti',
    warrantyMid: '7–29 Gün',
    warrantyShort: 'Saat–6 Gün',
    warrantyNone: 'Garantisiz / Belirsiz',
    warrantyUnspecified: 'Belirtilmemiş',
    resetFilters: 'Filtreleri Sıfırla',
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
    lastOrderBtn: 'Son Sipariş',
    orderModalTitle: 'Sipariş Detayı ve Kullanım Talimatları',
    usageInstructionsTitle: 'Kullanım ve Aktivasyon Talimatları',
    noUsageInstructions: 'Bu ürün için ek kullanım talimatı bulunmamaktadır.',
    goToOrdersBtn: 'Dijital Ürün Siparişlerine Git',
    closeModalBtn: 'Kapat',
    orderIdLabel: 'Sipariş No:',
    aiRewriting: 'Detaylar yükleniyor...',
    aiSavedHint: 'Kullanım rehberi hazır',
    aiRetryBtn: 'Detayları yenile',
    aiErrorHint: 'Detaylar şu an yenilenemedi.',
    prepTitleFull: 'Mağaza hazırlanıyor...',
    prepTitleIncremental: 'Mağaza güncelleniyor...',
    prepTitleChecking: 'Ürünler yükleniyor...',
    prepSubtitle: 'Birkaç saniye içinde tüm dijital ürünler görüntülemeye hazır olacak.',
    prepSavedFootnote: 'Güncel liste ve fiyatlar hazırlanıyor.',
    prepItemsLabel: 'ürün',
    prepErrorTitle: 'Ürünler şu an yüklenemedi',
    prepRetryBtn: 'Tekrar Dene',
    warrantyBtn: 'Garanti & Tazminat',
    filtersBtn: 'Filtreler',
    clearFilters: 'Temizle',
    claimOrderBtn: 'Garanti Talebi',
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
    sortWarranty: 'Longest Warranty First',
    sortPopular: 'Most Popular',
    sortAsc: 'Lowest Price',
    sortDesc: 'Highest Price',
    warrantyAll: 'All Warranties',
    warrantyLong: 'Long / Full Term',
    warrantyMid: '7–29 Days',
    warrantyShort: 'Hours–6 Days',
    warrantyNone: 'No / Unspecified',
    warrantyUnspecified: 'Unspecified',
    resetFilters: 'Reset Filters',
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
    lastOrderBtn: 'Last Order',
    orderModalTitle: 'Order Details & Usage Instructions',
    usageInstructionsTitle: 'Usage & Activation Instructions',
    noUsageInstructions: 'No extra usage instructions are attached to this product.',
    goToOrdersBtn: 'Go to Digital Orders',
    closeModalBtn: 'Close',
    orderIdLabel: 'Order ID:',
    aiRewriting: 'Loading details...',
    aiSavedHint: 'Usage guide ready',
    aiRetryBtn: 'Refresh details',
    aiErrorHint: 'Could not refresh details right now.',
    prepTitleFull: 'Preparing the store...',
    prepTitleIncremental: 'Updating the store...',
    prepTitleChecking: 'Loading products...',
    prepSubtitle: 'All digital products will be ready to browse in just a moment.',
    prepSavedFootnote: 'Loading the latest catalog and pricing.',
    prepItemsLabel: 'items',
    prepErrorTitle: 'Could not load products right now',
    prepRetryBtn: 'Retry',
    warrantyBtn: 'Warranty & Claims',
    filtersBtn: 'Filters',
    clearFilters: 'Clear',
    claimOrderBtn: 'Claim',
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

function getProductWarrantyHours(product: DigitalCatalogProduct): number {
  return typeof product.warrantyHours === 'number' && Number.isFinite(product.warrantyHours)
    ? product.warrantyHours
    : -1;
}

function getProductWarrantyBucketGroup(product: DigitalCatalogProduct): Exclude<WarrantyFilterMode, 'all'> {
  const h = getProductWarrantyHours(product);
  if (h >= 720) return 'long';
  if (h >= 168) return 'mid';
  if (h > 0.1) return 'short';
  return 'none_unspec';
}

function getLocalizedWarrantyLabel(
  product: DigitalCatalogProduct,
  lang: AppLanguage,
  fallbackUnspecified: string
): string {
  if (lang === 'ar' && product.warrantyLabelAr) return product.warrantyLabelAr;
  if (lang === 'tr' && product.warrantyLabelTr) return product.warrantyLabelTr;
  if (lang === 'en' && product.warrantyLabelEn) return product.warrantyLabelEn;
  if (product.warrantyLabelEn) return product.warrantyLabelEn;
  if (product.warrantyLabelAr) return product.warrantyLabelAr;
  return fallbackUnspecified;
}

function getWarrantyTextColorClass(product: DigitalCatalogProduct): string {
  const h = getProductWarrantyHours(product);
  if (h >= 720) return 'text-emerald-300';
  if (h >= 168) return 'text-cyan-300';
  if (h > 0.1) return 'text-amber-300';
  if (h === 0.1) return 'text-amber-200/80';
  if (h <= -2) return 'text-rose-400/90';
  return 'text-slate-500';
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
  authToken,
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
  const [warrantyFilter, setWarrantyFilter] = useState<WarrantyFilterMode>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('warranty_desc');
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
  const [viewedOrderModalId, setViewedOrderModalId] = useState<string | null>(null);
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [warrantyModalOpen, setWarrantyModalOpen] = useState(false);
  const [warrantyModalTab, setWarrantyModalTab] = useState<'policy' | 'claim' | 'mine'>('policy');
  const [warrantyPreselectedOrderId, setWarrantyPreselectedOrderId] = useState<string | null>(null);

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

  // Full-catalog smart preparation listener (incremental: only new or edited items are rewritten)
  const catalogPrep = useDigitalCatalogPreparation(
    products,
    lang,
    !loading && storeConfig?.enabled !== false && products.length > 0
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

  const warrantyCounts = useMemo(() => {
    const counts: Record<WarrantyFilterMode, number> = {
      all: 0,
      long: 0,
      mid: 0,
      short: 0,
      none_unspec: 0,
    };
    const isCustomSec = enabledCustomSections.some((s) => s.id === selectedCategory);
    for (const p of products) {
      if (selectedCategory !== 'all') {
        if (isCustomSec) {
          if (p.customSectionId !== selectedCategory && p.category !== selectedCategory) continue;
        } else {
          if (p.customSectionId || p.category !== selectedCategory) continue;
        }
      }
      if (selectedBrandId !== 'all') {
        const matched = matchDigitalBrand(p.name);
        if (!matched || matched.id !== selectedBrandId) continue;
      }
      counts.all += 1;
      counts[getProductWarrantyBucketGroup(p)] += 1;
    }
    return counts;
  }, [products, enabledCustomSections, selectedCategory, selectedBrandId]);

  // Reset pagination when filters change
  useEffect(() => {
    setVisibleLimit(PAGE_SIZE);
  }, [selectedCategory, selectedBrandId, warrantyFilter, searchQuery, sortMode]);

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
      if (warrantyFilter !== 'all' && getProductWarrantyBucketGroup(p) !== warrantyFilter) {
        return false;
      }
      if (q) {
        const prepared = catalogPrep.guidesByProductId.get(p.productId);
        const hay = `${p.name} ${prepared?.title || ''} ${prepared?.summary || ''} ${p.nameAr || ''} ${p.nameEn || ''} ${p.nameTr || ''} ${p.description} ${p.productId}`.toLowerCase();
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
      if (sortMode === 'popular') {
        if (b.sold !== a.sold) return b.sold - a.sold;
        return getProductWarrantyHours(b) - getProductWarrantyHours(a);
      }
      // Default: longest warranty duration first across ALL products
      const wDiff = getProductWarrantyHours(b) - getProductWarrantyHours(a);
      if (wDiff !== 0) return wDiff;
      if (b.sold !== a.sold) return b.sold - a.sold;
      return a.finalPriceUsd - b.finalPriceUsd;
    });
  }, [
    products,
    enabledCustomSections,
    selectedCategory,
    selectedBrandId,
    warrantyFilter,
    searchQuery,
    sortMode,
    catalogPrep.guidesByProductId,
  ]);

  const visibleProducts = useMemo(
    () => filteredProducts.slice(0, visibleLimit),
    [filteredProducts, visibleLimit]
  );

  const selectedProductNativeTitle = useMemo(() => {
    if (!selectedProduct) return '';
    return selectedProduct.deliveryMode === 'manual'
      ? selectedProduct.nameAr || selectedProduct.name
      : selectedProduct.name;
  }, [selectedProduct]);

  const selectedProductNativeDesc = useMemo(() => {
    if (!selectedProduct) return '';
    return selectedProduct.deliveryMode === 'manual'
      ? selectedProduct.descriptionAr || selectedProduct.description || ''
      : selectedProduct.description || '';
  }, [selectedProduct]);

  const selectedAiGuide = useDigitalAiGuide({
    enabled: Boolean(selectedProduct && (selectedProductNativeDesc.trim() || selectedProductNativeTitle.trim())),
    targetLang: lang,
    kind: 'product',
    sourceTitle: selectedProductNativeTitle,
    sourceText: selectedProductNativeDesc,
  });

  const parsedSelectedDescription = useMemo(() => {
    if (!selectedProduct) return { specs: [], notes: [], warnings: [] };
    return parseDigitalDescription(getLocalizedProductRawDesc(selectedProduct, lang), lang);
  }, [selectedProduct, lang]);

  const displaySelectedSpecs = selectedAiGuide.guide?.specs ?? parsedSelectedDescription.specs;
  const displaySelectedNotes = selectedAiGuide.guide?.steps ?? parsedSelectedDescription.notes;
  const displaySelectedWarnings = selectedAiGuide.guide?.warnings ?? parsedSelectedDescription.warnings;
  const isSelectedGuideFromAi = Boolean(selectedAiGuide.guide);

  const latestOrder = useMemo(() => {
    if (recentBannerOrder && (!activeOrders[0] || recentBannerOrder.createdAt >= activeOrders[0].createdAt)) {
      return activeOrders.find((o) => o.id === recentBannerOrder.id) || recentBannerOrder;
    }
    return activeOrders[0] || recentBannerOrder || null;
  }, [activeOrders, recentBannerOrder]);

  const viewedOrder = useMemo(() => {
    if (!viewedOrderModalId) return null;
    const fromLive = activeOrders.find((o) => o.id === viewedOrderModalId);
    if (fromLive) return fromLive;
    if (recentBannerOrder && recentBannerOrder.id === viewedOrderModalId) return recentBannerOrder;
    return null;
  }, [viewedOrderModalId, activeOrders, recentBannerOrder]);

  const viewedOrderUsageNativeRaw = useMemo(() => {
    if (!viewedOrder) return '';
    if (viewedOrder.usageInstructions && viewedOrder.usageInstructions.trim()) {
      return viewedOrder.usageInstructions;
    }
    if (viewedOrder.productDescription && viewedOrder.productDescription.trim()) {
      return viewedOrder.productDescription;
    }
    const matchedProd = products.find((p) => p.productId === viewedOrder.productId);
    if (matchedProd) {
      return matchedProd.deliveryMode === 'manual'
        ? matchedProd.descriptionAr || matchedProd.description || ''
        : matchedProd.description || '';
    }
    return '';
  }, [viewedOrder, products]);

  const viewedOrderAiGuide = useDigitalAiGuide({
    enabled: Boolean(viewedOrder && viewedOrderUsageNativeRaw.trim()),
    targetLang: lang,
    kind: 'instructions',
    sourceTitle: viewedOrder?.productName || '',
    sourceText: viewedOrderUsageNativeRaw,
  });

  const parsedViewedOrderUsage = useMemo(() => {
    if (!viewedOrderUsageNativeRaw) return { specs: [], notes: [], warnings: [] };
    return parseDigitalDescription(viewedOrderUsageNativeRaw, lang);
  }, [viewedOrderUsageNativeRaw, lang]);

  const displayViewedSpecs = viewedOrderAiGuide.guide?.specs ?? parsedViewedOrderUsage.specs;
  const displayViewedNotes = viewedOrderAiGuide.guide?.steps ?? parsedViewedOrderUsage.notes;
  const displayViewedWarnings = viewedOrderAiGuide.guide?.warnings ?? parsedViewedOrderUsage.warnings;
  const isViewedGuideFromAi = Boolean(viewedOrderAiGuide.guide);

  // Automatic real-time translation of visible catalog, section names, modal details, and opened order popup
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
    if (viewedOrder) {
      list.push(cleanDigitalProductTitle(viewedOrder.productName), viewedOrder.manualDeliveryNote);
      for (const spec of parsedViewedOrderUsage.specs) {
        if (!spec.isLtr) list.push(spec.value);
      }
      for (const note of parsedViewedOrderUsage.notes) list.push(note);
      for (const warn of parsedViewedOrderUsage.warnings) list.push(warn);
    }
    return list;
  }, [
    enabledCustomSections,
    visibleProducts,
    selectedProduct,
    parsedSelectedDescription,
    viewedOrder,
    parsedViewedOrderUsage,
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
        if (res.order) {
          const enrichedOrder: DigitalOrderRecord = {
            ...res.order,
            productDescription:
              res.order.productDescription || selectedProductNativeDesc || undefined,
            usageInstructions:
              res.order.usageInstructions || selectedProductNativeDesc || undefined,
          };
          setRecentBannerOrder(enrichedOrder);
          setViewedOrderModalId(enrichedOrder.id);
        }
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
      {/* Sleek Compact Control Dock */}
      <div className="cyber-glass rounded-2xl px-3 py-2.5 sm:px-3.5 sm:py-3 space-y-2.5">
        {/* Row 1: Compact Title + Search + Sort + Warranty + Last Order + Refresh */}
        <div className="flex flex-wrap lg:flex-nowrap items-center gap-2">
          <div className="flex items-center gap-2 shrink-0 me-auto lg:me-1">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-600 to-cyan-500 text-white flex items-center justify-center shrink-0">
              <ShoppingBag className="w-4 h-4" />
            </div>
            <h1 className="text-sm sm:text-base font-black text-white whitespace-nowrap">
              {c.title}
            </h1>
          </div>

          <div className="relative flex-1 min-w-[170px] order-last sm:order-none w-full sm:w-auto">
            <Search
              className={`w-3.5 h-3.5 text-slate-400 absolute ${
                isRtl ? 'right-2.5' : 'left-2.5'
              } top-1/2 -translate-y-1/2 pointer-events-none`}
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={c.searchPlaceholder}
              className={`w-full ${
                isRtl ? 'pr-8 pl-3' : 'pl-8 pr-3'
              } py-1.5 text-xs rounded-xl bg-[#070A12] border border-white/10 text-white focus:outline-none focus:border-cyan-400`}
            />
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div className="flex items-center gap-1 bg-[#070A12] border border-white/10 rounded-xl px-2 py-1.5">
              <ArrowUpDown className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as SortMode)}
                className="bg-transparent text-[11px] font-bold text-white focus:outline-none cursor-pointer"
              >
                <option value="warranty_desc" className="bg-[#0B0F1A]">
                  {c.sortWarranty}
                </option>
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
              onClick={() => {
                setWarrantyModalTab('policy');
                setWarrantyPreselectedOrderId(null);
                setWarrantyModalOpen(true);
              }}
              className="px-2.5 py-1.5 rounded-xl bg-amber-500/12 hover:bg-amber-500/20 border border-amber-400/35 text-[11px] font-extrabold text-amber-200 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>{c.warrantyBtn}</span>
            </button>

            {isAuthenticated && latestOrder && (
              <button
                type="button"
                onClick={() => setViewedOrderModalId(latestOrder.id)}
                className="px-2.5 py-1.5 rounded-xl bg-emerald-500/12 hover:bg-emerald-500/20 border border-emerald-500/35 text-[11px] font-extrabold text-emerald-300 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <ReceiptText className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">{c.lastOrderBtn}</span>
              </button>
            )}

            <button
              type="button"
              onClick={triggerManualRefresh}
              disabled={refreshing || loading}
              title={c.refresh}
              className="p-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-cyan-300 cursor-pointer disabled:opacity-60 shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing || loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Row 2: Unified Category Strip + Compact Filter Tray Toggle */}
        <div className="flex items-center gap-2 pt-2 border-t border-white/8">
          <div className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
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
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer border ${
                    isSelected
                      ? 'bg-gradient-to-l from-indigo-600 to-cyan-600 text-white border-transparent btn-solid-white'
                      : 'bg-[#070A12] text-slate-400 border-white/10 hover:text-white hover:border-white/20'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{c[cat.labelKey]}</span>
                  <span className="text-[10px] font-mono tabular-nums opacity-75">{count}</span>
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
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer border ${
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
                  <span className="text-[10px] font-mono tabular-nums opacity-75">{count}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {(() => {
              const activeExtraCount =
                (warrantyFilter !== 'all' ? 1 : 0) + (selectedBrandId !== 'all' ? 1 : 0);
              return (
                <button
                  type="button"
                  onClick={() => setFiltersExpanded((v) => !v)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold flex items-center gap-1.5 whitespace-nowrap cursor-pointer border transition-colors ${
                    filtersExpanded || activeExtraCount > 0
                      ? 'bg-cyan-500/15 text-cyan-200 border-cyan-400/45'
                      : 'bg-[#070A12] text-slate-300 border-white/10 hover:text-white'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                  <span>{c.filtersBtn}</span>
                  {activeExtraCount > 0 && (
                    <span className="font-mono tabular-nums text-[10px] text-cyan-300">
                      ({activeExtraCount})
                    </span>
                  )}
                  <ChevronDown
                    className={`w-3 h-3 transition-transform ${filtersExpanded ? 'rotate-180' : ''}`}
                  />
                </button>
              );
            })()}
            <span className="text-[11px] text-slate-500 font-mono tabular-nums px-1 hidden sm:inline">
              {filteredProducts.length}
            </span>
          </div>
        </div>

        {/* Selected Custom Section Intro Banner */}
        {selectedCustomSectionObj && selectedCustomSectionObj.descriptionAr && (
          <div className="px-3 py-2 rounded-xl bg-indigo-500/10 border border-indigo-400/25 flex items-center gap-2 text-xs text-slate-200">
            <DigitalBrandIcon
              name={tr(getLocalizedSectionRawName(selectedCustomSectionObj, lang))}
              iconUrl={selectedCustomSectionObj.iconUrl || 'lucide:layers'}
              size="sm"
            />
            <div className="min-w-0">
              <span className="font-black text-white text-xs me-2">
                {tr(getLocalizedSectionRawName(selectedCustomSectionObj, lang))}
              </span>
              <span className="text-[11px] text-slate-300">
                {tr(selectedCustomSectionObj.descriptionAr)}
              </span>
            </div>
          </div>
        )}

        {/* Collapsible Secondary Filter Tray (Warranty + Quick Brands in one clean strip) */}
        {(filtersExpanded || warrantyFilter !== 'all' || selectedBrandId !== 'all') && (
          <div className="pt-2 border-t border-white/8 space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0 me-0.5" />
              {(
                [
                  { id: 'all', label: c.warrantyAll },
                  { id: 'long', label: c.warrantyLong },
                  { id: 'mid', label: c.warrantyMid },
                  { id: 'short', label: c.warrantyShort },
                  { id: 'none_unspec', label: c.warrantyNone },
                ] as Array<{ id: WarrantyFilterMode; label: string }>
              ).map((wf) => {
                const count = warrantyCounts[wf.id];
                if (wf.id !== 'all' && count === 0) return null;
                const active = warrantyFilter === wf.id;
                return (
                  <button
                    key={wf.id}
                    type="button"
                    onClick={() => setWarrantyFilter(wf.id)}
                    className={`px-2 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap shrink-0 flex items-center gap-1 transition-colors cursor-pointer border ${
                      active
                        ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50'
                        : 'bg-[#070A12] text-slate-400 border-white/10 hover:text-white'
                    }`}
                  >
                    <span>{wf.label}</span>
                    <span className="text-[10px] font-mono tabular-nums opacity-75">{count}</span>
                  </button>
                );
              })}

              {(warrantyFilter !== 'all' || selectedBrandId !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setWarrantyFilter('all');
                    setSelectedBrandId('all');
                  }}
                  className="ms-auto px-2 py-1 rounded-lg text-[11px] font-bold text-rose-300 hover:bg-rose-500/10 border border-rose-500/25 cursor-pointer whitespace-nowrap"
                >
                  {c.clearFilters}
                </button>
              )}
            </div>

            {activeQuickBrands.length > 1 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => setSelectedBrandId('all')}
                  className={`px-2 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer border ${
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
                      className={`px-2 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap shrink-0 flex items-center gap-1 transition-colors cursor-pointer border ${
                        active
                          ? 'bg-indigo-600/25 text-white border-cyan-400/70'
                          : 'bg-[#070A12] text-slate-300 border-white/10 hover:text-white'
                      }`}
                    >
                      <DigitalBrandIcon
                        name={brand.label}
                        brandOverride={brand}
                        size="xs"
                        className="!border-0 !bg-transparent"
                      />
                      <span>{brand.label}</span>
                      <span className="text-[10px] font-mono tabular-nums text-slate-400">
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Product Grid (gated behind sleek Preparation Visual until all items are rewritten & saved) */}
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
      ) : products.length > 0 && !catalogPrep.ready ? (
        <div className="space-y-5">
          {/* Sleek Product Preparation Showcase Card */}
          <div className="cyber-glass rounded-2xl p-6 sm:p-8 border border-cyan-500/25 relative overflow-hidden">
            <div className="pointer-events-none absolute -top-20 start-1/2 -translate-x-1/2 w-72 h-40 rounded-full bg-cyan-500/15 blur-3xl" />
            <div className="relative z-10 max-w-lg mx-auto text-center space-y-5">
              {/* Animated Orbital Emblem */}
              <div className="relative w-20 h-20 mx-auto flex items-center justify-center">
                <div
                  className="absolute inset-0 rounded-full border-2 border-dashed border-cyan-400/45 animate-spin"
                  style={{ animationDuration: '9s' }}
                />
                <div
                  className="absolute inset-2 rounded-full border border-indigo-400/40 animate-spin"
                  style={{ animationDuration: '6s', animationDirection: 'reverse' }}
                />
                <div className="w-12 h-12 rounded-2xl bg-[#070A12] border border-cyan-400/40 shadow-[0_0_24px_rgba(34,211,238,0.22)] flex items-center justify-center">
                  {catalogPrep.error ? (
                    <AlertTriangle className="w-6 h-6 text-amber-300" />
                  ) : (
                    <Sparkles className="w-6 h-6 text-cyan-300 animate-pulse" />
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <h3 className="text-base sm:text-lg font-black text-white">
                  {catalogPrep.error
                    ? c.prepErrorTitle
                    : catalogPrep.checking
                    ? c.prepTitleChecking
                    : catalogPrep.isIncremental
                    ? c.prepTitleIncremental
                    : c.prepTitleFull}
                </h3>
                <p className="text-xs sm:text-[13px] text-slate-400 leading-relaxed">
                  {catalogPrep.error ? catalogPrep.error : c.prepSubtitle}
                </p>
              </div>

              {catalogPrep.error ? (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={catalogPrep.retry}
                    className="px-5 py-2.5 rounded-xl bg-gradient-to-l from-indigo-600 to-cyan-600 hover:brightness-110 text-white text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer btn-solid-white"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>{c.prepRetryBtn}</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5 text-xs">
                  <div className="h-2.5 rounded-full bg-[#070A12] border border-white/10 overflow-hidden p-0.5">
                    <div
                      className={`h-full rounded-full bg-gradient-to-l from-cyan-400 via-indigo-500 to-cyan-300 transition-all duration-500 ease-out ${
                        catalogPrep.checking ? 'w-1/4 animate-pulse' : ''
                      }`}
                      style={catalogPrep.checking ? undefined : { width: `${Math.max(4, catalogPrep.percent)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-300 px-0.5">
                    <span className="font-black text-cyan-300">
                      {catalogPrep.checking ? '...' : `${catalogPrep.percent}%`}
                    </span>
                    <span className="text-slate-400">
                      {catalogPrep.completed} / {catalogPrep.total} {c.prepItemsLabel}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 pt-1">{c.prepSavedFootnote}</p>
                </div>
              )}
            </div>
          </div>

          {/* Faded Layout Preview Skeletons (no raw unclear text ever exposed) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 opacity-30 pointer-events-none select-none">
            {Array.from({ length: 3 }).map((_, idx) => (
              <div
                key={`prep-sk-${idx}`}
                className="cyber-glass rounded-2xl p-4 h-44 animate-pulse flex flex-col justify-between"
              >
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-white/10 shrink-0" />
                  <div className="flex-1 space-y-2">
                    <div className="h-3.5 bg-white/10 rounded w-3/4" />
                    <div className="h-2.5 bg-white/5 rounded w-1/2" />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <div className="h-2.5 bg-white/5 rounded w-full" />
                  <div className="h-2.5 bg-white/5 rounded w-4/5" />
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-white/10">
                  <div className="h-4 bg-white/10 rounded w-16" />
                  <div className="h-7 bg-indigo-500/25 rounded-lg w-20" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : filteredProducts.length === 0 ? (
        <div className="cyber-glass rounded-2xl py-14 text-center space-y-3">
          <Package className="w-9 h-9 text-slate-500 mx-auto" />
          <p className="text-xs text-slate-400">{c.emptyCatalog}</p>
          {(selectedCategory !== 'all' ||
            selectedBrandId !== 'all' ||
            warrantyFilter !== 'all' ||
            searchQuery.trim() !== '') && (
            <button
              type="button"
              onClick={() => {
                setSelectedCategory('all');
                setSelectedBrandId('all');
                setWarrantyFilter('all');
                setSearchQuery('');
              }}
              className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-xs font-bold text-cyan-300 cursor-pointer"
            >
              {c.resetFilters}
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {visibleProducts.map((product) => {
              const inStock = product.available > 0;
              const preparedGuide = catalogPrep.guidesByProductId.get(product.productId);
              const rawTitle = getLocalizedProductRawName(product, lang);
              const rawSummary = summarizeDigitalDescription(getLocalizedProductRawDesc(product, lang));
              const displayTitle = preparedGuide?.title?.trim() || tr(rawTitle);
              const displayPreview =
                preparedGuide?.summary?.trim() || (rawSummary ? tr(rawSummary) : '');
              const isManual = product.deliveryMode === 'manual' || product.productType === 'manual';
              const deliveryLabel = getDeliveryBadgeLabel(product);

              return (
                <div
                  key={product.key}
                  className="cyber-glass rounded-2xl p-4 h-full flex flex-col justify-between gap-3.5 border border-white/10 hover:border-cyan-400/40 hover:-translate-y-0.5 transition-all"
                >
                  <div className="space-y-3">
                    {/* Brand / Custom Icon + Clean Rewritten Title */}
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

                    {/* Clean Rewritten Summary */}
                    <p
                      dir="auto"
                      className="text-[11px] text-slate-400 leading-relaxed line-clamp-2 min-h-[2.3rem]"
                    >
                      {displayPreview || c.noDescription}
                    </p>

                    {/* Quiet inline delivery, warranty & ETA / promo row */}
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
                      <span className="text-slate-600" aria-hidden="true">
                        ·
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 font-bold ${getWarrantyTextColorClass(
                          product
                        )}`}
                      >
                        <ShieldCheck className="w-3 h-3 shrink-0" />
                        <span>{getLocalizedWarrantyLabel(product, lang, c.warrantyUnspecified)}</span>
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
                    {selectedAiGuide.guide?.title?.trim() ||
                      catalogPrep.guidesByProductId.get(selectedProduct.productId)?.title?.trim() ||
                      tr(getLocalizedProductRawName(selectedProduct, lang))}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                    <span
                      className={`font-bold ${
                        selectedProduct.deliveryMode === 'manual' ? 'text-amber-300' : 'text-cyan-300'
                      }`}
                    >
                      {getDeliveryBadgeLabel(selectedProduct)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className={`font-bold ${getWarrantyTextColorClass(selectedProduct)}`}>
                      {getLocalizedWarrantyLabel(selectedProduct, lang, c.warrantyUnspecified)}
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

              {/* Structured Luxury Product Description (Smart AI Rewritten from Native Source & Persisted) */}
              {(selectedAiGuide.loading ||
                displaySelectedSpecs.length > 0 ||
                displaySelectedNotes.length > 0 ||
                displaySelectedWarnings.length > 0 ||
                (selectedProduct.promotions && selectedProduct.promotions.length > 0)) && (
                <div className="rounded-xl bg-[#070A12] border border-white/10 overflow-hidden divide-y divide-white/10">
                  {/* Quiet Smart Listener Status Row */}
                  <div className="px-3.5 py-2 flex items-center justify-between gap-2 text-[11px] bg-white/[0.02]">
                    <div className="flex items-center gap-1.5 min-w-0 text-slate-400">
                      {selectedAiGuide.loading ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400 shrink-0" />
                          <span className="truncate text-cyan-300 font-bold">{c.aiRewriting}</span>
                        </>
                      ) : isSelectedGuideFromAi ? (
                        <>
                          <Sparkles className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <span className="truncate text-emerald-300/90 font-bold">{c.aiSavedHint}</span>
                        </>
                      ) : (
                        <>
                          <FileText className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                          <span className="truncate font-bold text-slate-300">{c.specsTitle}</span>
                        </>
                      )}
                    </div>
                    {(selectedProductNativeDesc.trim() || selectedProductNativeTitle.trim()) && (
                      <button
                        type="button"
                        disabled={selectedAiGuide.loading}
                        onClick={selectedAiGuide.refresh}
                        title={c.aiRetryBtn}
                        className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-400 hover:text-cyan-300 cursor-pointer shrink-0 disabled:opacity-40"
                      >
                        <RefreshCw className={`w-3 h-3 ${selectedAiGuide.loading ? 'animate-spin' : ''}`} />
                        <span className="hidden sm:inline">{c.aiRetryBtn}</span>
                      </button>
                    )}
                  </div>

                  {selectedAiGuide.error && !isSelectedGuideFromAi && (
                    <div className="px-3.5 py-2 text-[11px] text-amber-200/90 bg-amber-500/[0.06] flex items-center justify-between gap-2">
                      <span className="truncate">{c.aiErrorHint}</span>
                    </div>
                  )}

                  {selectedAiGuide.guide?.summary && (
                    <div className="px-3.5 py-2.5 text-xs text-slate-200 leading-relaxed" dir="auto">
                      {selectedAiGuide.guide.summary}
                    </div>
                  )}

                  {/* Extracted Key Specs Grid */}
                  {displaySelectedSpecs.length > 0 && (
                    <div className="p-3.5 space-y-2.5">
                      <div className="text-[11px] font-extrabold text-cyan-300 flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5" />
                        <span>{c.specsTitle}</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {displaySelectedSpecs.map((spec) => (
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
                              {isSelectedGuideFromAi || spec.isLtr ? spec.value : tr(spec.value)}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Organized Line-by-Line Details */}
                  {displaySelectedNotes.length > 0 && (
                    <div className="p-3.5 space-y-2">
                      <div className="text-[11px] font-extrabold text-slate-300">
                        {c.detailsTitle}
                      </div>
                      <ul className="space-y-1.5 max-h-40 overflow-y-auto pe-1">
                        {displaySelectedNotes.map((line, i) => (
                          <li
                            key={i}
                            dir="auto"
                            className="text-xs text-slate-300 leading-relaxed py-1 border-b border-white/5 last:border-b-0 flex items-start gap-2"
                          >
                            <span className="text-cyan-400 font-mono text-[10px] mt-1 shrink-0 tabular-nums">
                              {String(i + 1).padStart(2, '0')}
                            </span>
                            <span className="flex-1 break-words">
                              {isSelectedGuideFromAi ? line : tr(line)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Dedicated Clear Warnings / Usage Terms */}
                  {displaySelectedWarnings.length > 0 && (
                    <div className="p-3.5 bg-amber-500/[0.06] space-y-2">
                      <div className="text-[11px] font-extrabold text-amber-300 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>{c.importantNotesTitle}</span>
                      </div>
                      <ul className="space-y-1.5 max-h-36 overflow-y-auto pe-1">
                        {displaySelectedWarnings.map((warn, i) => (
                          <li
                            key={i}
                            dir="auto"
                            className="text-xs text-amber-100/90 leading-relaxed py-1 border-b border-amber-500/15 last:border-b-0 break-words"
                          >
                            {isSelectedGuideFromAi ? warn : tr(warn)}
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

      {/* Post-Purchase / Last Order Receipt Modal with Fetched Usage Instructions */}
      {viewedOrder && (() => {
        const isDelivered = viewedOrder.status === 'DELIVERED';
        const isPending = viewedOrder.status === 'PENDING_DELIVERY';
        const isManual = viewedOrder.deliveryMode === 'manual' || viewedOrder.productType === 'manual';
        const allCredsText = (viewedOrder.accounts || [])
          .map((acc, idx) => {
            const parts = [
              acc.user ? `${c.credUser} ${acc.user}` : '',
              acc.password ? `${c.credPass} ${acc.password}` : '',
              acc.verifyEmail ? `${c.credVerify} ${acc.verifyEmail}` : '',
              acc.expiryText ? `${c.credExpiry} ${acc.expiryText}` : '',
              acc.otherInfo ? `${acc.otherInfo}` : '',
            ].filter(Boolean);
            return (viewedOrder.accounts?.length || 0) > 1
              ? `#${idx + 1} | ${parts.join(' | ')}`
              : parts.join('\n');
          })
          .join('\n\n');
        const hasUsageSections =
          displayViewedSpecs.length > 0 ||
          displayViewedNotes.length > 0 ||
          displayViewedWarnings.length > 0 ||
          Boolean(viewedOrderAiGuide.guide?.summary);

        return (
          <div
            onClick={() => setViewedOrderModalId(null)}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg max-h-[90vh] flex flex-col cyber-glass rounded-2xl border border-white/15 overflow-hidden shadow-2xl"
            >
              {/* Modal Header */}
              <div className="px-5 py-4 bg-[#070A12] border-b border-white/10 flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <KeyRound className="w-4 h-4 text-emerald-400 shrink-0" />
                  <h3 className="text-sm font-black text-white truncate">{c.orderModalTitle}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setViewedOrderModalId(null)}
                  className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                {/* Order Summary Card */}
                <div
                  className={`p-3.5 rounded-xl bg-[#070A12] border flex items-start gap-3 ${
                    isDelivered
                      ? 'border-emerald-500/40'
                      : isPending
                      ? 'border-amber-500/40'
                      : 'border-rose-500/35'
                  }`}
                >
                  <DigitalBrandIcon
                    name={viewedOrder.productName}
                    iconUrl={iconUrlByProductId.get(viewedOrder.productId)}
                    size="lg"
                  />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="text-sm font-black text-white leading-snug">
                      {viewedOrderAiGuide.guide?.title?.trim() ||
                        catalogPrep.guidesByProductId.get(viewedOrder.productId)?.title?.trim() ||
                        tr(cleanDigitalProductTitle(viewedOrder.productName))}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                      <span
                        className={`inline-flex items-center gap-1 ${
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
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span className="text-slate-300 font-mono tabular-nums">
                        {c.qtyLabel} {viewedOrder.finalQuantity}
                      </span>
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span className="text-cyan-300 font-mono tabular-nums" dir="ltr">
                        {formatPrice(viewedOrder.priceUsd)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                      {c.orderIdLabel} {viewedOrder.id}
                    </div>
                  </div>
                </div>

                {/* Pending / Manual Delivery Notice */}
                {isPending && isManual && (
                  <div className="text-xs text-amber-200/95 bg-amber-500/10 border border-amber-500/25 rounded-xl px-3.5 py-3 leading-relaxed">
                    {c.manualPendingHint}
                  </div>
                )}

                {viewedOrder.manualDeliveryNote && (
                  <div className="text-xs text-slate-200 bg-[#070A12] border border-cyan-500/25 rounded-xl px-3.5 py-3 leading-relaxed">
                    <span className="text-cyan-300 font-bold">{c.manualNoteLabel} </span>
                    <span>{tr(viewedOrder.manualDeliveryNote)}</span>
                  </div>
                )}

                {/* Delivered Credentials */}
                {viewedOrder.accounts && viewedOrder.accounts.length > 0 && (
                  <div className="space-y-2">
                    {viewedOrder.accounts.map((acc, idx) => (
                      <div
                        key={`${viewedOrder.id}-modal-acc-${idx}`}
                        className="p-3.5 rounded-xl bg-[#070A12] border border-emerald-500/25 space-y-2 text-xs"
                      >
                        {acc.user && (
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-400 shrink-0">{c.credUser}</span>
                            <button
                              type="button"
                              onClick={() => handleCopy(acc.user!, `m-${viewedOrder.id}-u-${idx}`)}
                              className="font-mono text-cyan-300 hover:underline flex items-center gap-1.5 truncate cursor-pointer"
                              dir="ltr"
                            >
                              <span className="truncate">{acc.user}</span>
                              {copiedKey === `m-${viewedOrder.id}-u-${idx}` ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              ) : (
                                <Copy className="w-3.5 h-3.5 shrink-0" />
                              )}
                            </button>
                          </div>
                        )}
                        {acc.password && (
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-400 shrink-0">{c.credPass}</span>
                            <button
                              type="button"
                              onClick={() => handleCopy(acc.password!, `m-${viewedOrder.id}-p-${idx}`)}
                              className="font-mono text-emerald-300 hover:underline flex items-center gap-1.5 truncate cursor-pointer"
                              dir="ltr"
                            >
                              <span className="truncate">{acc.password}</span>
                              {copiedKey === `m-${viewedOrder.id}-p-${idx}` ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              ) : (
                                <Copy className="w-3.5 h-3.5 shrink-0" />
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
                          <div className="text-xs text-slate-300 break-words pt-2 border-t border-white/10">
                            {acc.otherInfo}
                          </div>
                        )}
                      </div>
                    ))}

                    {allCredsText && (
                      <button
                        type="button"
                        onClick={() => handleCopy(allCredsText, `m-all-${viewedOrder.id}`)}
                        className="w-full py-2.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-xs font-extrabold text-emerald-300 flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        {copiedKey === `m-all-${viewedOrder.id}` ? (
                          <Check className="w-4 h-4" />
                        ) : (
                          <Copy className="w-4 h-4" />
                        )}
                        <span>{copiedKey === `m-all-${viewedOrder.id}` ? c.copied : c.copyAllCreds}</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Usage Instructions Fetched with the Product After Purchase (Smart AI Rewritten & Saved) */}
                <div className="rounded-xl bg-[#070A12] border border-white/10 overflow-hidden divide-y divide-white/10">
                  <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-extrabold text-cyan-300">
                    <div className="flex items-center gap-2 min-w-0">
                      <BookOpen className="w-4 h-4 shrink-0" />
                      <span className="truncate">{c.usageInstructionsTitle}</span>
                    </div>
                    {viewedOrderUsageNativeRaw.trim() && (
                      <div className="flex items-center gap-2 shrink-0 text-[10px] font-bold">
                        {viewedOrderAiGuide.loading ? (
                          <span className="inline-flex items-center gap-1 text-cyan-300">
                            <Loader2 className="w-3 h-3 animate-spin" />
                            <span className="hidden sm:inline">{c.aiRewriting}</span>
                          </span>
                        ) : isViewedGuideFromAi ? (
                          <span className="inline-flex items-center gap-1 text-emerald-300/90">
                            <Sparkles className="w-3 h-3" />
                            <span className="hidden sm:inline">{c.aiSavedHint}</span>
                          </span>
                        ) : null}
                        <button
                          type="button"
                          disabled={viewedOrderAiGuide.loading}
                          onClick={viewedOrderAiGuide.refresh}
                          title={c.aiRetryBtn}
                          className="p-1 rounded-md text-slate-400 hover:text-cyan-300 hover:bg-white/5 cursor-pointer disabled:opacity-40"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${viewedOrderAiGuide.loading ? 'animate-spin' : ''}`} />
                        </button>
                      </div>
                    )}
                  </div>

                  {viewedOrderAiGuide.error && !isViewedGuideFromAi && viewedOrderUsageNativeRaw.trim() && (
                    <div className="px-3.5 py-2 text-[11px] text-amber-200/90 bg-amber-500/[0.06]">
                      {c.aiErrorHint}
                    </div>
                  )}

                  {!hasUsageSections && !viewedOrderAiGuide.loading ? (
                    <div className="p-3.5 text-xs text-slate-400">{c.noUsageInstructions}</div>
                  ) : (
                    <>
                      {viewedOrderAiGuide.guide?.summary && (
                        <div className="px-3.5 py-2.5 text-xs text-slate-200 leading-relaxed" dir="auto">
                          {viewedOrderAiGuide.guide.summary}
                        </div>
                      )}

                      {displayViewedSpecs.length > 0 && (
                        <div className="p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {displayViewedSpecs.map((spec) => (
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
                                {isViewedGuideFromAi || spec.isLtr ? spec.value : tr(spec.value)}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {displayViewedNotes.length > 0 && (
                        <ul className="p-3.5 space-y-1.5 max-h-48 overflow-y-auto">
                          {displayViewedNotes.map((line, i) => (
                            <li
                              key={i}
                              dir="auto"
                              className="text-xs text-slate-300 leading-relaxed py-1 border-b border-white/5 last:border-b-0 flex items-start gap-2"
                            >
                              <span className="text-cyan-400 font-mono text-[10px] mt-1 shrink-0 tabular-nums">
                                {String(i + 1).padStart(2, '0')}
                              </span>
                              <span className="flex-1 break-words">
                                {isViewedGuideFromAi ? line : tr(line)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}

                      {displayViewedWarnings.length > 0 && (
                        <div className="p-3.5 bg-amber-500/[0.06] space-y-2">
                          <div className="text-[11px] font-extrabold text-amber-300 flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>{c.importantNotesTitle}</span>
                          </div>
                          <ul className="space-y-1.5 max-h-36 overflow-y-auto">
                            {displayViewedWarnings.map((warn, i) => (
                              <li
                                key={i}
                                dir="auto"
                                className="text-xs text-amber-100/90 leading-relaxed py-1 border-b border-amber-500/15 last:border-b-0 break-words"
                              >
                                {isViewedGuideFromAi ? warn : tr(warn)}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* Modal Footer with Claim Warranty + Go to Digital Orders CTA */}
              <div className="px-5 py-3.5 bg-[#070A12] border-t border-white/10 flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setViewedOrderModalId(null)}
                  className="px-3.5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-bold text-slate-300 cursor-pointer"
                >
                  {c.closeModalBtn}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const ordId = viewedOrder.id;
                    setViewedOrderModalId(null);
                    setWarrantyPreselectedOrderId(ordId);
                    setWarrantyModalTab('claim');
                    setWarrantyModalOpen(true);
                  }}
                  className="px-3.5 py-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-xs font-extrabold text-amber-200 flex items-center gap-1.5 cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>{c.claimOrderBtn}</span>
                </button>
                {onOpenHistory && (
                  <button
                    type="button"
                    onClick={() => {
                      setViewedOrderModalId(null);
                      onOpenHistory();
                    }}
                    className="flex-1 min-w-[160px] py-2.5 rounded-xl bg-gradient-to-l from-indigo-600 to-cyan-600 hover:brightness-110 text-white text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer btn-solid-white"
                  >
                    <span>{c.goToOrdersBtn}</span>
                    {isRtl ? <ArrowLeft className="w-4 h-4" /> : <ArrowRight className="w-4 h-4" />}
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      <DigitalWarrantyModal
        open={warrantyModalOpen}
        onClose={() => setWarrantyModalOpen(false)}
        lang={lang}
        authToken={authToken}
        isAuthenticated={isAuthenticated}
        orders={activeOrders}
        initialTab={warrantyModalTab}
        preselectedOrderId={warrantyPreselectedOrderId}
        resolveOrderTitle={(ord) =>
          (ord.productId ? catalogPrep.guidesByProductId.get(ord.productId)?.title?.trim() : '') ||
          tr(cleanDigitalProductTitle(ord.productName))
        }
        onRequireAuth={onRequireAuth}
      />
    </div>
  );
};
