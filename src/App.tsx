/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import {
  Wifi,
  MessageSquare,
  Wallet,
  History,
  CheckCircle2,
  AlertCircle,
  Megaphone,
  ShieldAlert,
  Send,
  Phone,
  Shield,
  Sun,
  Moon,
  LogOut,
  UserCog,
  ChevronDown,
  Coins,
  X,
  LogIn,
  BookOpen,
  User,
  Crown,
  ShieldCheck,
  Languages,
  Headphones,
  Award,
  Store,
  Copy,
  KeyRound,
  ShoppingBag,
} from 'lucide-react';
import {
  AppLanguage,
  GrizzlyCountry,
  GrizzlyServiceItem,
  ESimPlan,
  ActiveSmsOrder,
  ActiveESimOrder,
  DigitalCatalogProduct,
  DigitalCustomSection,
  DigitalOrderRecord,
  DigitalStoreConfig,
  PaymentTransaction,
  PlatformSettings,
  GrizzlyBuyOptions,
  SupportedCurrency,
  PricingOverrideRule,
  PaymentGatewayConfig,
  TopUpOrderRequest,
  ManagedUserAccount,
  ESimLpaInventoryItem,
  SiteCmsConfig,
  ActivityLogEntry,
  SupabaseConfigState,
  PlatformNotification,
  SupportChatMessage,
  ResellerProgramConfig,
  ResellerApplication,
  KycStatus,
} from './types';
import { LANGUAGE_META, getDirForLang, t } from './i18n';
import { SmsWorkspace } from './components/SmsWorkspace';
import { ESimWorkspace } from './components/ESimWorkspace';
import { DigitalStoreWorkspace } from './components/DigitalStoreWorkspace';
import { WalletWorkspace } from './components/WalletWorkspace';
import { AdminWorkspace } from './components/AdminWorkspace';
import { OrdersHistoryWorkspace } from './components/OrdersHistoryWorkspace';
import { PWAInstallModalAndButton } from './components/PWAInstallModalAndButton';
import { HeroSlider } from './components/HeroSlider';
import { SiteFooter } from './components/SiteFooter';
import { NotificationBellMenu } from './components/NotificationBellMenu';
import { OfflineIndicator } from './components/OfflineIndicator';
import { AppSplashScreen } from './components/AppSplashScreen';
import { getAllCodesForOrder, syncServerClockFromTimestamp } from './components/LiveOtpPanel';

function mergeSmsOrderWithHistory(
  prevOrder: ActiveSmsOrder | undefined,
  nextOrder: ActiveSmsOrder
): ActiveSmsOrder {
  const combined: Array<{ code: string; text: string; receivedAt: number }> = [];
  const addEntry = (codeRaw: string | null | undefined, textRaw: string | null | undefined, ts: number) => {
    const code = String(codeRaw || '').trim();
    if (!code) return;
    const text = String(textRaw || `كود التفعيل: ${code}`).trim();
    const existingIdx = combined.findIndex((c) => c.code === code);
    if (existingIdx >= 0) {
      if (text.length > combined[existingIdx].text.length) {
        combined[existingIdx] = { ...combined[existingIdx], text };
      }
      return;
    }
    combined.push({ code, text, receivedAt: ts });
  };

  if (prevOrder) {
    if (Array.isArray(prevOrder.smsHistory)) {
      for (const item of prevOrder.smsHistory) {
        addEntry(item.code, item.text, item.receivedAt || prevOrder.createdAt);
      }
    }
    if (prevOrder.smsCode) {
      addEntry(prevOrder.smsCode, prevOrder.fullSmsText, prevOrder.createdAt);
    }
  }
  if (Array.isArray(nextOrder.smsHistory)) {
    for (const item of nextOrder.smsHistory) {
      addEntry(item.code, item.text, item.receivedAt || nextOrder.createdAt);
    }
  }
  if (nextOrder.smsCode) {
    addEntry(nextOrder.smsCode, nextOrder.fullSmsText, Date.now());
  }

  return {
    ...nextOrder,
    smsHistory: combined,
  };
}
import { OtpActivationModal } from './components/OtpActivationModal';
import { NumberSearchModal } from './components/NumberSearchModal';
import { AuthModal } from './components/AuthModal';
import { AccountSecurityPanel } from './components/AccountSecurityPanel';
import { SupportChatWidget } from './components/SupportChatWidget';
import { GuidesAndDisclaimerModal } from './components/GuidesAndDisclaimerModal';
import {
  STORAGE_KEYS,
  loadFromStorage,
  saveToStorage,
  DEFAULT_CMS_CONFIG,
  formatCurrencyAmount,
  convertCurrencyToUsd,
  playCyberChime,
  extractOtpFromText,
  syncWithSupabaseCloud,
  FullPlatformBackupPayload,
} from './services/hybridSyncEngine';
import { useAutoTranslate } from './services/dynamicTranslator';
import {
  dispatchSystemPushNotification,
  setPlatformNotificationIcon,
  ensureWebPushSubscriptionSynced,
  disableWebPush,
} from './services/webPushService';

type ActiveSection = 'sms' | 'esim' | 'digital' | 'wallet' | 'history' | 'admin';

const PUBLIC_BOOTSTRAP_CACHE_KEY = 'alisms_public_bootstrap_cache_v1';
const PUBLIC_BOOTSTRAP_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

interface PublicBootstrapCachePayload {
  savedAt: number;
  countries?: GrizzlyCountry[];
  cmsConfig?: SiteCmsConfig;
  paymentGateways?: PaymentGatewayConfig[];
  pricingOverrides?: PricingOverrideRule[];
  customESimPlans?: ESimPlan[];
  pinnedCountries?: string[];
  pinnedServices?: string[];
  publicRates?: {
    smsMarkupPercent?: number;
    esimMarkupPercent?: number;
    usdToSypRate?: number;
    usdToTryRate?: number;
    usdToUsdtRate?: number;
    rubToUsdRate?: number;
  };
}

function readPublicBootstrapCache(): PublicBootstrapCachePayload | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(PUBLIC_BOOTSTRAP_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PublicBootstrapCachePayload;
    if (!parsed || typeof parsed !== 'object' || !parsed.savedAt) return null;
    if (Date.now() - Number(parsed.savedAt) > PUBLIC_BOOTSTRAP_CACHE_TTL_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writePublicBootstrapCache(payload: PublicBootstrapCachePayload): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(PUBLIC_BOOTSTRAP_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export default function App() {
  const initialPublicCache = useMemo(() => readPublicBootstrapCache(), []);
  const [activeSection, setActiveSection] = useState<ActiveSection>('sms');
  const [currency, setCurrency] = useState<SupportedCurrency>('USD');
  const [lang, setLang] = useState<AppLanguage>(() => {
    const stored = loadFromStorage<AppLanguage>(STORAGE_KEYS.LANGUAGE, 'ar');
    return stored === 'tr' || stored === 'en' ? stored : 'ar';
  });

  // Auth Session held strictly in React memory (never localStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authUser, setAuthUser] = useState<ManagedUserAccount | null>(null);
  const [authBootChecked, setAuthBootChecked] = useState<boolean>(false);
  const [showLaunchSplash, setShowLaunchSplash] = useState<boolean>(true);
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register' | 'forgot'>('login');

  // Popups: OTP Activation Modal + Official Guides & Disclaimer Modal
  const [otpModalOpen, setOtpModalOpen] = useState<boolean>(false);
  const [guidesModalOpen, setGuidesModalOpen] = useState<boolean>(false);
  const [guidesInitialTab, setGuidesInitialTab] = useState<'sms' | 'esim' | 'disclaimer'>('sms');

  // Core Platform State (Instant Stale-While-Revalidate public cache + live Supabase sync via /api/bootstrap)
  const [walletUsd, setWalletUsd] = useState<number>(0);
  const [countries, setCountries] = useState<GrizzlyCountry[]>(() =>
    Array.isArray(initialPublicCache?.countries) ? initialPublicCache.countries : []
  );
  const [selectedCountryId, setSelectedCountryId] = useState<string>('16');
  const [smsServices, setSmsServices] = useState<GrizzlyServiceItem[]>([]);
  const [smsSourceMode, setSmsSourceMode] = useState<'LIVE_GRIZZLY_API'>('LIVE_GRIZZLY_API');

  // Live eSIM State
  const [esimPlans, setEsimPlans] = useState<ESimPlan[]>([]);
  const [totalESimPlans, setTotalESimPlans] = useState<number>(0);
  const [esimSource, setEsimSource] = useState<string>('LIVE_GRIZZLYSMS_ESIM_API');
  const [loadingESim, setLoadingESim] = useState<boolean>(false);
  const [esimCountryFilter, setEsimCountryFilter] = useState<string>('TR');
  const [esimValidityFilter, setEsimValidityFilter] = useState<string>('');

  const [activeSmsOrders, setActiveSmsOrders] = useState<ActiveSmsOrder[]>([]);
  const [activeESimOrders, setActiveESimOrders] = useState<ActiveESimOrder[]>([]);
  const [digitalProducts, setDigitalProducts] = useState<DigitalCatalogProduct[]>([]);
  const [digitalCustomSections, setDigitalCustomSections] = useState<DigitalCustomSection[]>([]);
  const [loadingDigitalCatalog, setLoadingDigitalCatalog] = useState<boolean>(false);
  const [digitalStoreConfig, setDigitalStoreConfig] = useState<DigitalStoreConfig>({
    enabled: true,
    smartCheapestRouting: true,
    defaultMarkupPercent: 20,
    vndToUsdRate: 25500,
  });
  const [activeDigitalOrders, setActiveDigitalOrders] = useState<DigitalOrderRecord[]>([]);
  const [paymentHistory, setPaymentHistory] = useState<PaymentTransaction[]>([]);
  const [settings, setSettings] = useState<PlatformSettings & { apiStatusError?: string | null }>(() => ({
    hasApiKey: false,
    maskedApiKey: '',
    hasSyriaTodayKey: false,
    isLiveMode: false,
    apiStatusError: null,
    providerBalanceRub: null,
    providerBalanceUsd: null,
    staticCryptoWalletTrx: null,
    lastSyncAt: Date.now(),
    smsMarkupPercent: initialPublicCache?.publicRates?.smsMarkupPercent ?? 25,
    esimMarkupPercent: initialPublicCache?.publicRates?.esimMarkupPercent ?? 20,
    usdToSypRate: initialPublicCache?.publicRates?.usdToSypRate ?? 14800,
    usdToTryRate: initialPublicCache?.publicRates?.usdToTryRate ?? 50.5,
    usdToUsdtRate: initialPublicCache?.publicRates?.usdToUsdtRate ?? 1.0,
    rubToUsdRate: initialPublicCache?.publicRates?.rubToUsdRate ?? 0.0108,
    syriatelMerchantCode: '',
    syriatelMerchantName: '',
    shamcashWalletAddress: '',
    shamcashAccountHolder: '',
    binancePayId: '',
    binanceUsdtTrc20: '',
    binanceUsdtBep20: '',
    hasBinanceApiKeys: false,
    autoVerifyPayments: true,
  }));

  // Dynamic CMS & Platform Slices — instant public cache + live Supabase DB hydration
  const [cmsConfig, setCmsConfig] = useState<SiteCmsConfig>(() =>
    initialPublicCache?.cmsConfig ? { ...DEFAULT_CMS_CONFIG, ...initialPublicCache.cmsConfig } : DEFAULT_CMS_CONFIG
  );
  const [pricingOverrides, setPricingOverrides] = useState<PricingOverrideRule[]>(() =>
    Array.isArray(initialPublicCache?.pricingOverrides) ? initialPublicCache.pricingOverrides : []
  );
  const [paymentGateways, setPaymentGateways] = useState<PaymentGatewayConfig[]>(() =>
    Array.isArray(initialPublicCache?.paymentGateways) ? initialPublicCache.paymentGateways : []
  );
  const [topUpRequests, setTopUpRequests] = useState<TopUpOrderRequest[]>([]);
  const [managedUsers, setManagedUsers] = useState<ManagedUserAccount[]>([]);
  const [customESimPlans, setCustomESimPlans] = useState<ESimPlan[]>(() =>
    Array.isArray(initialPublicCache?.customESimPlans) ? initialPublicCache.customESimPlans : []
  );
  const [lpaInventory, setLpaInventory] = useState<ESimLpaInventoryItem[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLogEntry[]>([]);
  const [pinnedCountries, setPinnedCountries] = useState<string[]>(() =>
    Array.isArray(initialPublicCache?.pinnedCountries) ? initialPublicCache.pinnedCountries : []
  );
  const [pinnedServices, setPinnedServices] = useState<string[]>(() =>
    Array.isArray(initialPublicCache?.pinnedServices) ? initialPublicCache.pinnedServices : []
  );
  const [supabaseConfig, setSupabaseConfig] = useState<SupabaseConfigState>({
    supabaseUrl: '',
    supabaseAnonKey: '',
    isConnected: false,
    lastSyncAt: null,
    syncStatusText: 'يتم الاتصال السحابي بقاعدة البيانات بشكل آمن عبر الخادم فقط',
    completedPatches: {
      'v1.0': true,
      'v1.1': true,
      'v1.2': true,
      'v1.3': true,
      'v1.4': true,
    },
  });

  // UI States
  const [loadingBootstrap, setLoadingBootstrap] = useState<boolean>(
    () => !(Array.isArray(initialPublicCache?.countries) && initialPublicCache.countries.length > 0)
  );
  const [loadingSmsCatalog, setLoadingSmsCatalog] = useState<boolean>(false);
  const [buyingServiceCode, setBuyingServiceCode] = useState<string | null>(null);
  const [buyingPlanId, setBuyingPlanId] = useState<string | null>(null);
  const [syncingSupabase, setSyncingSupabase] = useState<boolean>(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [themeMode, setThemeMode] = useState<'dark' | 'light'>(() =>
    loadFromStorage<'dark' | 'light'>('alisms_theme_mode', 'dark')
  );
  const [profileMenuOpen, setProfileMenuOpen] = useState<boolean>(false);
  const [editProfileOpen, setEditProfileOpen] = useState<boolean>(false);
  const [profileModalTab, setProfileModalTab] = useState<'profile' | 'security'>('profile');
  const [profileNameDraft, setProfileNameDraft] = useState<string>('');
  const [profileAvatarDraft, setProfileAvatarDraft] = useState<string>('');
  const [currencyAnimating, setCurrencyAnimating] = useState<boolean>(false);
  const [supportChatOpen, setSupportChatOpen] = useState<boolean>(false);
  const [supportUnreadCount, setSupportUnreadCount] = useState<number>(0);

  // Reseller Program & Application Modal state
  const [resellerModalOpen, setResellerModalOpen] = useState<boolean>(false);
  const [resellerStatusLoading, setResellerStatusLoading] = useState<boolean>(false);
  const [resellerStatusData, setResellerStatusData] = useState<{
    role: string;
    resellerTier: string | null;
    resellerDiscountPercent: number;
    fraudScore: number;
    balanceUsd: number;
    totalSpentUsd: number;
    config: ResellerProgramConfig;
    latestApplication: ResellerApplication | null;
  } | null>(null);
  const [resellerContactHandle, setResellerContactHandle] = useState<string>('');
  const [resellerMonthlyVol, setResellerMonthlyVol] = useState<string>('100');
  const [resellerBusinessNote, setResellerBusinessNote] = useState<string>('');
  const [submittingResellerApp, setSubmittingResellerApp] = useState<boolean>(false);
  const [resellerFeedback, setResellerFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const profileMenuRef = useRef<HTMLDivElement>(null);
  const notifiedOtpIdsRef = useRef<Set<string>>(new Set());
  const recentPushFingerprintsRef = useRef<Map<string, number>>(new Map());
  const smsCatalogCacheRef = useRef<Record<string, { ts: number; services: GrizzlyServiceItem[] }>>({});
  const smsCatalogSeqRef = useRef<number>(0);
  const inFlightSmsPollRef = useRef<boolean>(false);
  const inFlightEsimPollRef = useRef<boolean>(false);
  const notifiedReadyEsimIdsRef = useRef<Set<string>>(new Set());
  const inFlightDigitalPollRef = useRef<boolean>(false);
  const notifiedReadyDigitalIdsRef = useRef<Set<string>>(new Set());
  const runImmediateSmsPollRef = useRef<((forceSyncCancel?: boolean) => void) | null>(null);
  const [pendingCopyOtpChip, setPendingCopyOtpChip] = useState<string | null>(null);
  const [buyAgainModal, setBuyAgainModal] = useState<{
    isOpen: boolean;
    sourceOrderId: string | null;
    country: GrizzlyCountry | null;
    service: GrizzlyServiceItem | null;
    initialTierIdx: number;
  }>({
    isOpen: false,
    sourceOrderId: null,
    country: null,
    service: null,
    initialTierIdx: 0,
  });
  const authTokenRef = useRef<string | null>(null);
  useEffect(() => {
    authTokenRef.current = authToken;
  }, [authToken]);

  const isAdmin = authUser?.role === 'ADMIN';
  const isModerator = authUser?.role === 'MODERATOR';
  const isReseller = authUser?.role === 'RESELLER';
  const isStaff = isAdmin || isModerator;

  // Sync HTML dir & lang dynamically for Arabic (RTL), Turkish (LTR), English (LTR)
  useEffect(() => {
    saveToStorage(STORAGE_KEYS.LANGUAGE, lang);
    document.documentElement.lang = lang;
    document.documentElement.dir = getDirForLang(lang);
  }, [lang]);

  // Sync Admin-controlled Site Name, App Name & Favicon (keep static ./manifest.webmanifest intact for native PWA installability)
  useEffect(() => {
    const siteName = (cmsConfig.platformName || 'alisim').trim();
    const rawConfiguredLogo = (cmsConfig.siteLogoUrl || './pwa-192x192.png?v=8').trim() || './pwa-192x192.png?v=8';
    const rawLogo = rawConfiguredLogo.startsWith('/pwa-')
      ? `.${rawConfiguredLogo}`
      : rawConfiguredLogo;

    document.title = `${siteName} — أرقام افتراضية فورية وشرائح eSIM عالمية`;

    // Sync browser favicons, Apple touch icons, and notification service icons dynamically
    setPlatformNotificationIcon(rawLogo);
    const isDefaultBuiltInLogo =
      !rawLogo.startsWith('data:image/') &&
      !rawLogo.startsWith('https://') &&
      !rawLogo.startsWith('http://');
    if (!isDefaultBuiltInLogo) {
      document
        .querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="shortcut icon"]')
        .forEach((linkEl) => {
          linkEl.href = rawLogo;
        });
      if (!rawLogo.startsWith('data:')) {
        document
          .querySelectorAll<HTMLLinkElement>('link[rel="apple-touch-icon"]')
          .forEach((linkEl) => {
            linkEl.href = rawLogo;
          });
      }
    }

    const setMetaTag = (attr: 'name' | 'property', key: string, value: string) => {
      let el = document.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute(attr, key);
        document.head.appendChild(el);
      }
      el.content = value;
    };
    const resolvedSeoLogo =
      rawLogo.startsWith('http://') || rawLogo.startsWith('https://') || rawLogo.startsWith('./') || rawLogo.startsWith('data:')
        ? rawLogo
        : './pwa-512x512.png';
    setMetaTag('property', 'og:site_name', siteName);
    setMetaTag('property', 'og:title', `${siteName} — أرقام افتراضية فورية وشرائح eSIM عالمية`);
    setMetaTag('name', 'twitter:title', `${siteName} — أرقام افتراضية فورية وشرائح eSIM عالمية`);
    setMetaTag('property', 'og:image', resolvedSeoLogo);
    setMetaTag('name', 'twitter:image', resolvedSeoLogo);
    const jsonLdEl = document.getElementById('alisim-jsonld');
    if (jsonLdEl) {
      try {
        const parsed = JSON.parse(jsonLdEl.textContent || '{}');
        parsed.name = siteName;
        jsonLdEl.textContent = JSON.stringify(parsed);
      } catch {
        // ignore JSON-LD parse failure
      }
    }

    // Dynamically sync Admin-uploaded logo & app name into same-origin Service Worker cache
    // so both newly installed and already-installed PWAs update their Home Screen icon safely
    // while keeping <link rel="manifest"> 100% same-origin with exact PNG dimensions.
    let cancelled = false;
    const isCustomLogo =
      rawLogo.startsWith('data:image/') ||
      rawLogo.startsWith('https://') ||
      rawLogo.startsWith('http://');
    const shortName = (cmsConfig.appShortName || siteName || 'alisim').trim().slice(0, 16);

    const renderExactPngBuffer = (
      img: HTMLImageElement,
      size: number,
      padRatio = 0,
      bgColor?: string
    ): Promise<ArrayBuffer | null> =>
      new Promise((resolve) => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          if (!ctx) return resolve(null);
          if (bgColor) {
            ctx.fillStyle = bgColor;
            ctx.fillRect(0, 0, size, size);
          } else {
            ctx.clearRect(0, 0, size, size);
          }
          const inner = Math.round(size * (1 - padRatio * 2));
          const natW = img.naturalWidth || size;
          const natH = img.naturalHeight || size;
          const scale = Math.min(inner / natW, inner / natH);
          const dw = Math.max(1, Math.round(natW * scale));
          const dh = Math.max(1, Math.round(natH * scale));
          const dx = Math.round((size - dw) / 2);
          const dy = Math.round((size - dh) / 2);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, dx, dy, dw, dh);
          canvas.toBlob(
            (blob) => {
              if (!blob) return resolve(null);
              blob.arrayBuffer().then(resolve).catch(() => resolve(null));
            },
            'image/png'
          );
        } catch {
          resolve(null);
        }
      });

    const syncPwaManifestWithSw = async () => {
      if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
      try {
        const reg = await navigator.serviceWorker.ready;
        const worker = navigator.serviceWorker.controller || reg.active;
        if (!worker || cancelled) return;

        const manifestEl = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
        const appleIcons = document.querySelectorAll<HTMLLinkElement>('link[rel="apple-touch-icon"]');

        if (!isCustomLogo && siteName === 'alisim' && shortName === 'alisim') {
          const ch = new MessageChannel();
          worker.postMessage({ type: 'CLEAR_BRAND_MANIFEST' }, [ch.port2]);
          if (manifestEl) manifestEl.href = './manifest.webmanifest?v=8';
          appleIcons.forEach((el) => {
            el.href = './apple-touch-icon.png?v=8';
          });
          return;
        }

        // Compute deterministic short version hash for cache busting
        const sig = `${siteName}|${shortName}|#09172E|${rawLogo.length}|${rawLogo.slice(0, 96)}|${rawLogo.slice(-48)}`;
        let h = 2166136261;
        for (let i = 0; i < sig.length; i += 1) {
          h ^= sig.charCodeAt(i);
          h = Math.imul(h, 16777619);
        }
        const versionHash = (h >>> 0).toString(36);

        let icon192Buffer: ArrayBuffer | null = null;
        let iconMaskable192Buffer: ArrayBuffer | null = null;
        let icon512Buffer: ArrayBuffer | null = null;
        let iconMaskableBuffer: ArrayBuffer | null = null;
        let iconAppleBuffer: ArrayBuffer | null = null;

        if (isCustomLogo) {
          const loadedImg = await new Promise<HTMLImageElement | null>((resolve) => {
            const img = new Image();
            if (!rawLogo.startsWith('data:')) {
              img.crossOrigin = 'anonymous';
            }
            img.onload = () => resolve(img);
            img.onerror = () => resolve(null);
            img.src = rawLogo;
          });
          if (!loadedImg || cancelled) return;
          [icon192Buffer, iconMaskable192Buffer, icon512Buffer, iconMaskableBuffer, iconAppleBuffer] =
            await Promise.all([
              renderExactPngBuffer(loadedImg, 192, 0, '#09172E'),
              renderExactPngBuffer(loadedImg, 192, 0.1, '#09172E'),
              renderExactPngBuffer(loadedImg, 512, 0, '#09172E'),
              renderExactPngBuffer(loadedImg, 512, 0.1, '#09172E'),
              renderExactPngBuffer(loadedImg, 180, 0.05, '#09172E'),
            ]);
          if (!icon192Buffer || !icon512Buffer || cancelled) return;
        }

        const scopeBaseUrl = reg.scope || new URL('./', window.location.href).href;
        const absUrl = (relPath: string) => new URL(relPath, scopeBaseUrl).href;

        const manifestObj = {
          id: scopeBaseUrl,
          name: `${siteName} — منصة الأرقام الافتراضية وشرائح eSIM`,
          short_name: shortName || 'alisim',
          description: `منصة ${siteName} الاحترافية لشرائح البيانات الإلكترونية eSIM وأرقام التفعيل الفورية SMS مع شحن سريع عبر شام كاش وباينانس وسيرياتيل كاش.`,
          theme_color: '#09172E',
          background_color: '#071225',
          display: 'standalone',
          orientation: 'portrait',
          dir: 'rtl',
          lang: 'ar',
          start_url: scopeBaseUrl,
          scope: scopeBaseUrl,
          icons: [
            {
              src: absUrl(`./pwa-192x192.png?v=${versionHash}`),
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: absUrl(`./pwa-maskable-192x192.png?v=${versionHash}`),
              sizes: '192x192',
              type: 'image/png',
              purpose: 'maskable',
            },
            {
              src: absUrl(`./pwa-512x512.png?v=${versionHash}`),
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: absUrl(`./pwa-maskable-512x512.png?v=${versionHash}`),
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        };

        const synced = await new Promise<boolean>((resolve) => {
          const ch = new MessageChannel();
          const timer = window.setTimeout(() => resolve(false), 3000);
          ch.port1.onmessage = (ev) => {
            window.clearTimeout(timer);
            resolve(Boolean(ev.data && ev.data.ok));
          };
          worker.postMessage(
            {
              type: 'SYNC_BRAND_MANIFEST',
              versionHash,
              manifestJson: JSON.stringify(manifestObj),
              icon192Buffer,
              iconMaskable192Buffer,
              icon512Buffer,
              iconMaskableBuffer,
              iconAppleBuffer,
            },
            [ch.port2]
          );
        });

        if (synced && !cancelled && navigator.serviceWorker.controller) {
          if (manifestEl) {
            manifestEl.href = `./manifest.webmanifest?v=${versionHash}`;
          }
          if (iconAppleBuffer) {
            appleIcons.forEach((el) => {
              el.href = `./apple-touch-icon.png?v=${versionHash}`;
            });
          }
        }
      } catch {
        // Keep static same-origin manifest intact as fallback
      }
    };

    void syncPwaManifestWithSw();

    return () => {
      cancelled = true;
    };
  }, [cmsConfig.platformName, cmsConfig.appShortName, cmsConfig.siteLogoUrl]);

  // Ensure non-staff never stays on Admin/Moderator section
  useEffect(() => {
    if (activeSection === 'admin' && !isStaff) {
      setActiveSection('sms');
    }
  }, [activeSection, isStaff]);

  useEffect(() => {
    saveToStorage('alisms_theme_mode', themeMode);
    if (themeMode === 'light') {
      document.documentElement.classList.add('light-theme');
    } else {
      document.documentElement.classList.remove('light-theme');
    }
    const themeColorMeta = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]:not([media])'
    );
    if (themeColorMeta) {
      themeColorMeta.content = themeMode === 'light' ? '#F4F7FB' : '#09172E';
    }
  }, [themeMode]);

  // Sync server-backed Top-Up Receipt Queue & Staff accounts when Admin/Moderator logs in
  const syncStaffServerData = useCallback(async (token: string, role: string) => {
    try {
      const topupsRes = await fetch('/api/topups', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (topupsRes.ok) {
        const data = await topupsRes.json();
        const serverReqs: TopUpOrderRequest[] = data.requests || [];
        if (serverReqs.length > 0) {
          setTopUpRequests((prev) => {
            const byId = new Map<string, TopUpOrderRequest>();
            serverReqs.forEach((r) => byId.set(r.id, r));
            prev.forEach((r) => {
              if (!byId.has(r.id)) byId.set(r.id, r);
            });
            return Array.from(byId.values()).sort((a, b) => b.createdAt - a.createdAt);
          });
        }
      }
      if (role === 'ADMIN') {
        const staffRes = await fetch('/api/admin/staff', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (staffRes.ok) {
          const staffData = await staffRes.json();
          const serverUsers: ManagedUserAccount[] = (staffData.accounts || []).map(
            (acc: {
              id: string;
              nameAr: string;
              emailOrPhone: string;
              avatarUrl?: string;
              role: 'ADMIN' | 'MODERATOR' | 'RESELLER' | 'USER';
              isProtectedAdmin?: boolean;
              resellerTier?: 'SILVER' | 'GOLD' | null;
              resellerDiscountPercent?: number;
              fraudScore?: number;
              isSuspended?: boolean;
              balanceUsd?: number;
              totalSpentUsd?: number;
              ordersCount?: number;
              createdAt?: number;
            }) => ({
              id: acc.id,
              nameAr: acc.nameAr,
              emailOrPhone: acc.emailOrPhone,
              avatarUrl: acc.avatarUrl,
              role: acc.role,
              isProtectedAdmin: acc.isProtectedAdmin,
              resellerTier: acc.resellerTier,
              resellerDiscountPercent: acc.resellerDiscountPercent,
              fraudScore: acc.fraudScore,
              isSuspended: acc.isSuspended,
              balanceUsd: Number(acc.balanceUsd ?? 0),
              totalSpentUsd: Number(acc.totalSpentUsd ?? 0),
              ordersCount: Number(acc.ordersCount ?? 0),
              lastActiveAt: acc.createdAt || Date.now(),
            })
          );
          if (serverUsers.length > 0) {
            setManagedUsers((prev) => {
              const merged = [...prev];
              serverUsers.forEach((su) => {
                const idx = merged.findIndex(
                  (m) => m.emailOrPhone.toLowerCase() === su.emailOrPhone.toLowerCase()
                );
                if (idx >= 0) {
                  merged[idx] = {
                    ...merged[idx],
                    id: su.id,
                    role: su.role,
                    nameAr: su.nameAr,
                    isProtectedAdmin: su.isProtectedAdmin,
                    resellerTier: su.resellerTier,
                    resellerDiscountPercent: su.resellerDiscountPercent,
                    fraudScore: su.fraudScore,
                    isSuspended: su.isSuspended,
                    balanceUsd: typeof su.balanceUsd === 'number' ? su.balanceUsd : merged[idx].balanceUsd,
                    totalSpentUsd: typeof su.totalSpentUsd === 'number' ? su.totalSpentUsd : merged[idx].totalSpentUsd,
                    ordersCount: typeof su.ordersCount === 'number' ? su.ordersCount : merged[idx].ordersCount,
                  };
                } else {
                  merged.unshift(su);
                }
              });
              return merged;
            });
          }
        }
      }
    } catch {
      // ignore background sync errors
    }
  }, []);

  useEffect(() => {
    if (authToken && isStaff && authUser) {
      syncStaffServerData(authToken, authUser.role);
    }
  }, [authToken, isStaff, authUser, syncStaffServerData]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const [notifications, setNotifications] = useState<PlatformNotification[]>([]);
  const [isNotifMuted, setIsNotifMuted] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.NOTIFICATION_MUTED) === 'true';
    } catch {
      return false;
    }
  });

  const handleToggleNotifMute = useCallback(() => {
    setIsNotifMuted((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_KEYS.NOTIFICATION_MUTED, String(next));
      } catch {
        // ignore
      }
      if (!next) {
        playCyberChime('notification', true);
      }
      return next;
    });
  }, []);

  const pushNotification = useCallback(
    (
      category: PlatformNotification['category'],
      titleAr: string,
      bodyAr: string,
      chime: 'otp' | 'success' | 'alert' | 'notification' | 'none' = 'notification',
      meta?: { tag?: string; otpCode?: string; url?: string; skipServerPersist?: boolean }
    ) => {
      const token = authTokenRef.current;
      // Strict privacy rule: never show or store notifications while logged out
      if (!token) return;

      const fingerprint = `${category}|${titleAr.trim()}|${bodyAr.trim()}`;
      const now = Date.now();
      recentPushFingerprintsRef.current.set(fingerprint, now);
      if (recentPushFingerprintsRef.current.size > 120) {
        for (const [k, ts] of recentPushFingerprintsRef.current.entries()) {
          if (now - ts > 5 * 60 * 1000) recentPushFingerprintsRef.current.delete(k);
        }
      }

      const item: PlatformNotification = {
        id: `ntf-${now}-${Math.random().toString(36).slice(2, 6)}`,
        category,
        titleAr,
        bodyAr,
        isRead: false,
        createdAt: now,
      };
      setNotifications((prev) => [item, ...prev].slice(0, 60));
      if (chime !== 'none') {
        playCyberChime(chime);
      }
      if (category === 'otp' || category === 'wallet' || category === 'support' || category === 'system') {
        dispatchSystemPushNotification({
          title: titleAr,
          body: bodyAr,
          tag: meta?.tag || `alisim-${category}-${item.id}`,
          otpCode: meta?.otpCode,
          url: meta?.url,
        });
      }

      if (meta?.skipServerPersist) {
        return;
      }

      fetch('/api/notifications', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ category, titleAr, bodyAr }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data?.notification?.id) {
            // Mark server notification ID as already seen so periodic server sync NEVER fires a duplicate push
            seenServerNotifIdsRef.current.add(data.notification.id);
            setNotifications((prev) =>
              prev.map((n) => (n.id === item.id ? data.notification : n))
            );
          }
        })
        .catch(() => {});
    },
    []
  );

  // Low Upstream Provider Balance Alert (fires once per low-balance state for Super Admin)
  const lowBalanceNotifiedRef = useRef<boolean>(false);
  useEffect(() => {
    if (isAdmin && settings.isProviderBalanceLow && settings.providerBalanceUsd !== null) {
      if (!lowBalanceNotifiedRef.current) {
        lowBalanceNotifiedRef.current = true;
        pushNotification(
          'system',
          'تنبيه حرج: انخفاض رصيد مزود الأرقام (API)',
          `الرصيد الحالي $${settings.providerBalanceUsd.toFixed(2)} أقل من الحد الآمن ($${(
            settings.lowProviderBalanceThresholdUsd ?? 10
          ).toFixed(2)}). يرجى شحن المزود فوراً.`,
          'alert'
        );
      }
    } else if (!settings.isProviderBalanceLow) {
      lowBalanceNotifiedRef.current = false;
    }
  }, [
    isAdmin,
    settings.isProviderBalanceLow,
    settings.providerBalanceUsd,
    settings.lowProviderBalanceThresholdUsd,
    pushNotification,
  ]);

  const showToast = useCallback((type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 4200);
  }, []);

  const appendActivityLog = useCallback((entry: Omit<ActivityLogEntry, 'id' | 'createdAt'>) => {
    setActivityLogs((prev) => {
      const next: ActivityLogEntry[] = [
        {
          ...entry,
          id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          createdAt: Date.now(),
        },
        ...prev.slice(0, 99),
      ];
      saveToStorage(STORAGE_KEYS.ACTIVITY_LOGS, next);
      return next;
    });
  }, []);

  // Purge any legacy browser-cached demo/business keys on mount so only live Supabase data renders
  useEffect(() => {
    try {
      [
        STORAGE_KEYS.CMS_CFG,
        STORAGE_KEYS.PRICING_OVERRIDES,
        STORAGE_KEYS.PAYMENT_GATEWAYS,
        STORAGE_KEYS.TOPUP_REQUESTS,
        STORAGE_KEYS.MANAGED_USERS,
        STORAGE_KEYS.CUSTOM_ESIM_PLANS,
        STORAGE_KEYS.LPA_INVENTORY,
        STORAGE_KEYS.ACTIVITY_LOGS,
        STORAGE_KEYS.SUPABASE_CFG,
        STORAGE_KEYS.PINNED_COUNTRIES,
        STORAGE_KEYS.PINNED_SERVICES,
        STORAGE_KEYS.NOTIFICATIONS,
      ].forEach((k) => localStorage.removeItem(k));
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const updateCurrentUserWallet = useCallback(
    (newBalanceUsd: number, addedSpendUsd = 0) => {
      setWalletUsd(newBalanceUsd);
      setManagedUsers((prev) =>
        prev.map((u) =>
          u.emailOrPhone.toLowerCase() === authUser?.emailOrPhone.toLowerCase() || u.isCurrentSession
            ? {
                ...u,
                balanceUsd: Number(newBalanceUsd.toFixed(2)),
                totalSpentUsd: Number((u.totalSpentUsd + addedSpendUsd).toFixed(2)),
                ordersCount: addedSpendUsd > 0 ? u.ordersCount + 1 : u.ordersCount,
                lastActiveAt: Date.now(),
              }
            : u
        )
      );
    },
    [authUser?.emailOrPhone]
  );

  const exchangeRates = {
    usdToSypRate: settings.usdToSypRate || 14800,
    usdToTryRate: settings.usdToTryRate || 34.5,
    usdToUsdtRate: settings.usdToUsdtRate || 1.0,
  };

  // Sync Exchange Rates from Syria Today API
  const handleSyncSyriaTodayRates = useCallback(async () => {
    try {
      const res = await fetch('/api/rates/syria-today');
      const data = await res.json();
      if (data.usdToSypRate || data.usdToTryRate) {
        setSettings((prev) => ({
          ...prev,
          usdToSypRate: data.usdToSypRate || prev.usdToSypRate,
          usdToTryRate: data.usdToTryRate || prev.usdToTryRate,
        }));
      }
      return {
        ok: Boolean(data.usdToSypRate) && !data.error,
        message: `تم تحديث أسعار الصرف المباشرة: 1 USD = ${data.usdToSypRate} ل.س · ${data.usdToTryRate} ₺`,
        usdToSypRate: data.usdToSypRate,
        usdToTryRate: data.usdToTryRate,
      };
    } catch {
      return { ok: false, message: 'تعذر الاتصال بخدمة أسعار الصرف حالياً.' };
    }
  }, []);

  const handleSyncWithSupabase = useCallback(
    async (silentAuto = false, gatewaysOverride?: PaymentGatewayConfig[]) => {
      if (!authToken) {
        if (!silentAuto) {
          showToast('error', 'يرجى تسجيل الدخول بحساب المدير العام لتنفيذ المزامنة السحابية.');
        }
        return;
      }

      setSyncingSupabase(true);
      try {
        const res = await syncWithSupabaseCloud(
          supabaseConfig,
          {
            cmsConfig,
            settings,
            pricingOverrides,
            paymentGateways: gatewaysOverride ?? paymentGateways,
            topUpRequests,
            managedUsers,
            customESimPlans,
            lpaInventory,
            activityLogs,
            activeSmsOrders,
            activeESimOrders,
          },
          authToken
        );

        setSupabaseConfig((prev) => ({
          ...prev,
          isConnected: res.ok,
          lastSyncAt: Date.now(),
          syncStatusText: res.message,
        }));

        if (!silentAuto) {
          if (res.ok) {
            playCyberChime('success');
            showToast('success', res.message);
          } else {
            showToast('error', res.message);
          }
        }
      } finally {
        setSyncingSupabase(false);
      }
    },
    [
      authToken,
      supabaseConfig,
      cmsConfig,
      settings,
      pricingOverrides,
      paymentGateways,
      topUpRequests,
      managedUsers,
      customESimPlans,
      lpaInventory,
      activityLogs,
      activeSmsOrders,
      activeESimOrders,
      showToast,
    ]
  );

  const bootstrapSeqRef = useRef<number>(0);

  const fetchBootstrap = useCallback(async () => {
    const seq = ++bootstrapSeqRef.current;
    const tokenAtStart = authToken || authTokenRef.current || null;
    try {
      const res = await fetch('/api/bootstrap', {
        credentials: 'include',
        headers: tokenAtStart ? { Authorization: `Bearer ${tokenAtStart}` } : undefined,
      });
      if (!res.ok) return;
      const data = await res.json();
      syncServerClockFromTimestamp(data.serverNowMs);
      // Prevent stale unauthenticated bootstrap response from overwriting a newly restored/logged-in session
      if (seq !== bootstrapSeqRef.current) return;
      const effectiveToken = tokenAtStart || authTokenRef.current;
      const isSignedIn = Boolean(effectiveToken);

      setCountries(data.countries || []);
      if (data.cmsConfig && typeof data.cmsConfig === 'object') {
        setCmsConfig((prev) => ({
          ...prev,
          ...data.cmsConfig,
        }));
      }
      if (data.digitalStoreConfig && typeof data.digitalStoreConfig === 'object') {
        setDigitalStoreConfig((prev) => ({
          ...prev,
          ...data.digitalStoreConfig,
        }));
      }
      if (Array.isArray(data.digitalCustomSections)) {
        setDigitalCustomSections(data.digitalCustomSections);
      }
      if (Array.isArray(data.paymentGateways)) {
        setPaymentGateways(data.paymentGateways);
      }
      if (Array.isArray(data.pricingOverrides)) {
        setPricingOverrides(data.pricingOverrides);
      }
      if (Array.isArray(data.customESimPlans)) {
        setCustomESimPlans(data.customESimPlans);
      }
      if (Array.isArray(data.managedUsers)) {
        setManagedUsers(isSignedIn ? data.managedUsers : []);
      }
      if (Array.isArray(data.activityLogs)) {
        setActivityLogs(isSignedIn ? data.activityLogs : []);
      }
      if (Array.isArray(data.lpaInventory)) {
        setLpaInventory(isSignedIn ? data.lpaInventory : []);
      }
      if (Array.isArray(data.pinnedCountries)) {
        setPinnedCountries(data.pinnedCountries);
      }
      if (Array.isArray(data.pinnedServices)) {
        setPinnedServices(data.pinnedServices);
      }
      setSettings((prev) => ({
        ...prev,
        ...data.settings,
      }));
      if (data.settings) {
        setSupabaseConfig((prev) => ({
          ...prev,
          isConnected: Boolean(data.settings.hasSupabaseConfig && data.settings.supabaseTablesReady),
          syncStatusText: data.settings.supabaseStatusMessage || prev.syncStatusText,
        }));
      }

      // Persist lightweight public catalog snapshot for instant next-visit startup (strictly zero private/auth data)
      writePublicBootstrapCache({
        savedAt: Date.now(),
        countries: Array.isArray(data.countries) ? data.countries : [],
        cmsConfig: data.cmsConfig && typeof data.cmsConfig === 'object' ? data.cmsConfig : undefined,
        paymentGateways: Array.isArray(data.paymentGateways) ? data.paymentGateways : [],
        pricingOverrides: Array.isArray(data.pricingOverrides) ? data.pricingOverrides : [],
        customESimPlans: Array.isArray(data.customESimPlans) ? data.customESimPlans : [],
        pinnedCountries: Array.isArray(data.pinnedCountries) ? data.pinnedCountries : [],
        pinnedServices: Array.isArray(data.pinnedServices) ? data.pinnedServices : [],
        publicRates: data.settings
          ? {
              smsMarkupPercent: data.settings.smsMarkupPercent,
              esimMarkupPercent: data.settings.esimMarkupPercent,
              usdToSypRate: data.settings.usdToSypRate,
              usdToTryRate: data.settings.usdToTryRate,
              usdToUsdtRate: data.settings.usdToUsdtRate,
              rubToUsdRate: data.settings.rubToUsdRate,
            }
          : undefined,
      });

      if (isSignedIn) {
        if (typeof data.walletUsd === 'number' && Number.isFinite(data.walletUsd)) {
          setWalletUsd(data.walletUsd);
        }
        const loadedSmsOrders: ActiveSmsOrder[] = Array.isArray(data.activeSmsOrders)
          ? data.activeSmsOrders
          : [];
        // Seed already-received OTP codes so refreshing or re-bootstrapping never duplicates past OTP alerts
        for (const ord of loadedSmsOrders) {
          getAllCodesForOrder(ord).forEach((entry) => {
            notifiedOtpIdsRef.current.add(`${ord.id}-${entry.code}`);
          });
        }
        setActiveSmsOrders(loadedSmsOrders);
        const loadedEsims: ActiveESimOrder[] = Array.isArray(data.activeESimOrders)
          ? data.activeESimOrders
          : [];
        for (const esimOrd of loadedEsims) {
          if (
            esimOrd.status === 'READY_TO_INSTALL' ||
            esimOrd.status === 'ACTIVE' ||
            esimOrd.status === 'CANCELLED'
          ) {
            notifiedReadyEsimIdsRef.current.add(`${esimOrd.id}:${esimOrd.status}`);
          }
        }
        setActiveESimOrders(loadedEsims);
        const loadedDigitalOrders: DigitalOrderRecord[] = Array.isArray(data.activeDigitalOrders)
          ? data.activeDigitalOrders
          : [];
        for (const digOrd of loadedDigitalOrders) {
          if (digOrd.status === 'DELIVERED' || digOrd.status === 'CANCELLED') {
            notifiedReadyDigitalIdsRef.current.add(`${digOrd.id}:${digOrd.status}`);
          }
        }
        setActiveDigitalOrders(loadedDigitalOrders);
        setPaymentHistory(Array.isArray(data.paymentHistory) ? data.paymentHistory : []);
        if (Array.isArray(data.topUpRequests)) {
          setTopUpRequests(data.topUpRequests);
        }
        if (Array.isArray(data.notifications)) {
          data.notifications.forEach((n: PlatformNotification) => {
            if (n?.id) seenServerNotifIdsRef.current.add(n.id);
          });
          setNotifications(data.notifications);
        }
      } else {
        // Strictly clear all account-specific balances, pending orders, and notifications in guest mode
        setWalletUsd(0);
        setActiveSmsOrders([]);
        setActiveESimOrders([]);
        setActiveDigitalOrders([]);
        notifiedReadyDigitalIdsRef.current.clear();
        setPaymentHistory([]);
        setTopUpRequests([]);
        setNotifications([]);
      }
    } catch {
      // Ignore
    } finally {
      if (seq === bootstrapSeqRef.current) {
        setLoadingBootstrap(false);
      }
    }
  }, [authToken]);

  const fetchSmsCatalog = useCallback(
    async (countryId: string, forceFresh = false) => {
      const seq = ++smsCatalogSeqRef.current;
      let cached = smsCatalogCacheRef.current[countryId];
      if (!cached && typeof sessionStorage !== 'undefined') {
        try {
          const rawSession = sessionStorage.getItem(`alisms_sms_cat_v1_${countryId}`);
          if (rawSession) {
            const parsed = JSON.parse(rawSession);
            if (Array.isArray(parsed?.services) && parsed.services.length > 0 && typeof parsed?.ts === 'number') {
              cached = parsed;
              smsCatalogCacheRef.current[countryId] = parsed;
            }
          }
        } catch {
          // ignore session cache errors
        }
      }

      const cacheAgeMs = cached ? Date.now() - cached.ts : Number.POSITIVE_INFINITY;
      const hasWarmCache = Boolean(cached && cached.services.length > 0 && cacheAgeMs < 180_000);
      if (hasWarmCache && cached) {
        setSmsServices(cached.services);
        setSmsSourceMode('LIVE_GRIZZLY_API');
        setLoadingSmsCatalog(false);
        // If fresh (< 20s) and not forced, no need to re-fetch immediately
        if (!forceFresh && cacheAgeMs < 20_000) {
          return;
        }
      } else {
        setLoadingSmsCatalog(true);
      }

      try {
        const res = await fetch(`/api/grizzly/sms/catalog?country=${encodeURIComponent(countryId)}`, {
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
        });
        if (!res.ok || seq !== smsCatalogSeqRef.current) return;
        const data = await res.json();
        if (seq !== smsCatalogSeqRef.current) return;
        const services: GrizzlyServiceItem[] = Array.isArray(data.services) ? data.services : [];
        if (services.length > 0 || !hasWarmCache) {
          setSmsServices(services);
          setSmsSourceMode('LIVE_GRIZZLY_API');
        }
        if (services.length > 0) {
          const entry = { ts: Date.now(), services };
          smsCatalogCacheRef.current[countryId] = entry;
          try {
            sessionStorage.setItem(`alisms_sms_cat_v1_${countryId}`, JSON.stringify(entry));
          } catch {
            // ignore storage quota errors
          }
        }
      } finally {
        if (seq === smsCatalogSeqRef.current) {
          setLoadingSmsCatalog(false);
        }
      }
    },
    [authToken]
  );

  const fetchESimCatalog = useCallback(
    async (countryIso: string, validityDays: string) => {
      setLoadingESim(true);
      try {
        const params = new URLSearchParams({
          country: countryIso,
          validity: validityDays,
          limit: '60',
        });
        const res = await fetch(`/api/grizzly/esim/catalog?${params.toString()}`, {
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
        });
        if (!res.ok) return;
        const data = await res.json();
        setEsimPlans(data.plans || []);
        setTotalESimPlans(Number(data.total || 0));
        setEsimSource(data.source || 'LIVE_GRIZZLYSMS_ESIM_API');
      } catch {
        // Ignore
      } finally {
        setLoadingESim(false);
      }
    },
    [authToken]
  );

  const fetchDigitalCatalog = useCallback(
    async (forceFresh = false) => {
      setLoadingDigitalCatalog(true);
      try {
        const res = await fetch(`/api/digital/catalog${forceFresh ? '?force=1' : ''}`, {
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
        });
        if (!res.ok) return;
        const data = await res.json();
        setDigitalProducts(Array.isArray(data.products) ? data.products : []);
        if (Array.isArray(data.customSections)) {
          setDigitalCustomSections(data.customSections);
        }
        if (data.storeConfig && typeof data.storeConfig === 'object') {
          setDigitalStoreConfig((prev) => ({ ...prev, ...data.storeConfig }));
        }
      } catch {
        // Ignore
      } finally {
        setLoadingDigitalCatalog(false);
      }
    },
    [authToken]
  );

  // Silently restore active HttpOnly persistent login session on page reload / browser reopen
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/auth/me', {
          credentials: 'include',
          cache: 'no-store',
        });
        if (!res.ok || cancelled) return;
        const data = await res.json().catch(() => null);
        if (!data?.user || cancelled) return;
        const restoredUser: ManagedUserAccount = data.user;
        const restoredToken: string | null =
          typeof data.token === 'string' && data.token ? data.token : null;
        if (restoredToken) {
          authTokenRef.current = restoredToken;
          setAuthToken(restoredToken);
        }
        setAuthUser(restoredUser);
        if (typeof restoredUser.balanceUsd === 'number' && Number.isFinite(restoredUser.balanceUsd)) {
          setWalletUsd(restoredUser.balanceUsd);
        }
        fetch('/api/notifications', {
          credentials: 'include',
          headers: restoredToken ? { Authorization: `Bearer ${restoredToken}` } : undefined,
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((nd) => {
            if (!cancelled && Array.isArray(nd?.notifications)) {
              setNotifications(nd.notifications);
            }
          })
          .catch(() => {});
      } catch {
        // Not signed in or network unavailable
      } finally {
        if (!cancelled) {
          setAuthBootChecked(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!authBootChecked) return;
    fetchBootstrap();
  }, [authBootChecked, fetchBootstrap]);

  useEffect(() => {
    handleSyncSyriaTodayRates();
  }, [handleSyncSyriaTodayRates]);

  useEffect(() => {
    if (!authBootChecked) return;
    fetchSmsCatalog(selectedCountryId);
  }, [authBootChecked, selectedCountryId, fetchSmsCatalog]);

  useEffect(() => {
    if (!authBootChecked) return;
    fetchESimCatalog(esimCountryFilter, esimValidityFilter);
  }, [authBootChecked, esimCountryFilter, esimValidityFilter, fetchESimCatalog]);

  useEffect(() => {
    if (!authBootChecked) return;
    fetchDigitalCatalog();
  }, [authBootChecked, fetchDigitalCatalog]);

  // Auto-sync real W3C Web Push subscription while signed in (enables background push even when browser tab is closed)
  useEffect(() => {
    if (!authToken) return;
    ensureWebPushSubscriptionSynced(authToken).catch(() => {});
  }, [authToken]);

  // Handle "نسخ الكود" (Copy OTP) action triggered from mobile/OS notification bar (both open tab & cold open via ?copy_otp=)
  useEffect(() => {
    const sanitizeOtp = (val: unknown): string => {
      const cleaned = String(val || '').trim();
      return /^[A-Za-z0-9\-]{2,32}$/.test(cleaned) ? cleaned : '';
    };

    const handleCopyOtpRequest = async (rawCode: unknown) => {
      const code = sanitizeOtp(rawCode);
      if (!code) return;
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(code);
          playCyberChime('success');
          showToast('success', `تم نسخ الكود (${code}) بنجاح!`);
          setPendingCopyOtpChip(null);
          return;
        }
      } catch {
        // Browsers may require an explicit user tap if woken from background — show one-tap copy chip
      }
      setPendingCopyOtpChip(code);
      showToast('success', `الكود جاهز للنسخ الفوري: ${code}`);
    };

    // Check URL query parameter when app opens from closed-browser notification action
    try {
      const url = new URL(window.location.href);
      const copyParam = url.searchParams.get('copy_otp');
      const openOtpParam = url.searchParams.get('open_otp');
      if (copyParam) {
        url.searchParams.delete('copy_otp');
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
        void handleCopyOtpRequest(copyParam);
      }
      if (openOtpParam) {
        url.searchParams.delete('open_otp');
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
        setOtpModalOpen(true);
      }
    } catch {
      // Ignore URL parse issues
    }

    // Listen for postMessage from Service Worker when tab is already open in background
    const onSwMessage = (event: MessageEvent) => {
      const data = event?.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'COPY_OTP_FROM_NOTIFICATION' && data.otpCode) {
        void handleCopyOtpRequest(data.otpCode);
      } else if (data.type === 'OPEN_OTP_FROM_NOTIFICATION') {
        setOtpModalOpen(true);
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
      return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
    }
    return undefined;
  }, [showToast]);

  // Background polling for account & Admin broadcast push notifications (strictly while signed in)
  const seenServerNotifIdsRef = useRef<Set<string>>(new Set());
  const notifPollingInitializedRef = useRef<boolean>(false);
  useEffect(() => {
    if (!authToken) {
      seenServerNotifIdsRef.current.clear();
      notifPollingInitializedRef.current = false;
      return;
    }

    let cancelled = false;
    const syncAccountNotifications = async (allowAlert: boolean) => {
      try {
        const res = await fetch('/api/notifications', {
          credentials: 'include',
          headers: { Authorization: `Bearer ${authToken}` },
        });
        if (!res.ok || cancelled) return;
        const data = await res.json().catch(() => null);
        if (!data || !Array.isArray(data.notifications) || cancelled) return;
        const list = data.notifications as PlatformNotification[];

        if (!notifPollingInitializedRef.current) {
          list.forEach((n) => seenServerNotifIdsRef.current.add(n.id));
          notifPollingInitializedRef.current = true;
          setNotifications(list);
          return;
        }

        const now = Date.now();
        const freshUnread = list.filter((n) => {
          if (n.isRead || seenServerNotifIdsRef.current.has(n.id)) return false;
          // Deduplicate against locally dispatched notifications with identical content in last 5 minutes
          const fp = `${n.category}|${(n.titleAr || '').trim()}|${(n.bodyAr || '').trim()}`;
          const lastLocalTs = recentPushFingerprintsRef.current.get(fp);
          if (lastLocalTs && now - lastLocalTs < 5 * 60 * 1000) {
            return false;
          }
          return true;
        });
        list.forEach((n) => seenServerNotifIdsRef.current.add(n.id));
        setNotifications(list);

        if (allowAlert && freshUnread.length > 0) {
          playCyberChime('notification');
          const newest = freshUnread[0];
          showToast('success', `${newest.titleAr}: ${newest.bodyAr}`);
          if (freshUnread.some((n) => n.category === 'order' || n.category === 'wallet')) {
            void fetchBootstrap();
          }
          freshUnread.slice(0, 3).forEach((n) => {
            const fp = `${n.category}|${(n.titleAr || '').trim()}|${(n.bodyAr || '').trim()}`;
            recentPushFingerprintsRef.current.set(fp, now);
            const extractedCode =
              n.category === 'otp'
                ? extractOtpFromText(n.titleAr) || extractOtpFromText(n.bodyAr) || undefined
                : undefined;
            dispatchSystemPushNotification({
              title: n.titleAr,
              body: n.bodyAr,
              image: n.imageUrl,
              tag: extractedCode ? `alisim-otp-code-${extractedCode}` : `alisim-srv-${n.id}`,
              otpCode: extractedCode,
            });
          });
        }
      } catch {
        // ignore transient network errors
      }
    };

    syncAccountNotifications(false);
    const timer = window.setInterval(() => syncAccountNotifications(true), 25000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        syncAccountNotifications(true);
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [authToken, showToast]);

  const hasPollableSmsOrder = activeSmsOrders.some((o) => {
    const notExpired = o.expiresAt > Date.now();
    if (!notExpired) return false;
    if (['WAITING_SMS', 'READY_SENT', 'WAIT_RETRY', 'WAIT_RESEND'].includes(o.status)) {
      return true;
    }
    return o.status === 'SMS_RECEIVED' && o.canGetAnotherSms !== false;
  });

  // High-speed 1.5s parallel polling for active & multi-code SMS orders (never resets interval on state ticks)
  useEffect(() => {
    if (!authToken || !authUser || !hasPollableSmsOrder) {
      runImmediateSmsPollRef.current = null;
      return;
    }

    let cancelled = false;
    let pollCounter = 0;

    const runPollPass = async (forceSyncCancel = false) => {
      if (cancelled || !authTokenRef.current || inFlightSmsPollRef.current) return;
      inFlightSmsPollRef.current = true;
      try {
        pollCounter += 1;
        const shouldSyncCancel = forceSyncCancel || pollCounter % 8 === 1;
        const res = await fetch(
          `/api/grizzly/sms/poll${shouldSyncCancel ? '?syncCancel=1' : '?fast=1'}`,
          {
            credentials: 'include',
            cache: 'no-store',
            headers: { Authorization: `Bearer ${authTokenRef.current}` },
          }
        );
        if (!res.ok || cancelled || !authTokenRef.current) return;
        const data = await res.json();
        if (cancelled || !authTokenRef.current) return;
        syncServerClockFromTimestamp(data.serverNowMs);
        const rawUpdatedOrders: ActiveSmsOrder[] = Array.isArray(data.activeSmsOrders)
          ? data.activeSmsOrders
          : [];
        let mergedUpdatedOrders: ActiveSmsOrder[] = rawUpdatedOrders;
        setActiveSmsOrders((prevList) => {
          const prevById = new Map<string, ActiveSmsOrder>(prevList.map((o) => [o.id, o]));
          mergedUpdatedOrders = rawUpdatedOrders.map((nextOrd) =>
            mergeSmsOrderWithHistory(prevById.get(nextOrd.id), nextOrd)
          );
          return mergedUpdatedOrders;
        });
        const updatedOrders = mergedUpdatedOrders;
        if (typeof data.walletUsd === 'number' && Number.isFinite(data.walletUsd)) {
          setWalletUsd(data.walletUsd);
        }

        for (const ord of updatedOrders) {
          const allCodes = getAllCodesForOrder(ord);
          allCodes.forEach((entry, idx) => {
            const notifKey = `${ord.id}-${entry.code}`;
            if (!notifiedOtpIdsRef.current.has(notifKey)) {
              notifiedOtpIdsRef.current.add(notifKey);
              const label =
                allCodes.length > 1
                  ? `وصل الكود #${idx + 1} (${entry.code}) لخدمة ${ord.serviceNameAr}`
                  : `وصل كود التفعيل (${entry.code}) لخدمة ${ord.serviceNameAr}`;
              pushNotification(
                'otp',
                label,
                `الرقم ${ord.phoneNumber} — ${entry.text || 'جاهز للنسخ الفوري'}`,
                'otp',
                {
                  tag: `alisim-otp-${ord.id}-${entry.code}`,
                  otpCode: entry.code,
                  url: './?open_otp=1',
                  skipServerPersist: true,
                }
              );
              showToast('success', `${label} على الرقم ${ord.phoneNumber}!`);
            }
          });
        }
      } catch {
        // Ignore transient poll errors
      } finally {
        inFlightSmsPollRef.current = false;
      }
    };

    runImmediateSmsPollRef.current = (forceSyncCancel = false) => {
      void runPollPass(forceSyncCancel);
    };

    // Immediate first poll + fast 1.5s interval + instant re-poll when tab/PWA regains focus
    void runPollPass(false);
    const timer = window.setInterval(() => {
      void runPollPass(false);
    }, 1500);

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void runPollPass(true);
      }
    };
    document.addEventListener('visibilitychange', onFocusOrVisible);
    window.addEventListener('focus', onFocusOrVisible);

    return () => {
      cancelled = true;
      runImmediateSmsPollRef.current = null;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      window.removeEventListener('focus', onFocusOrVisible);
    };
  }, [authToken, authUser, hasPollableSmsOrder, showToast, pushNotification]);

  const hasPendingESimOrder = activeESimOrders.some((e) => e.status === 'PENDING_PROVISIONING');

  // Automatic 3s Grizzly eSIM delivery & refund sync while user has pending eSIM orders
  useEffect(() => {
    if (!authToken || !authUser || !hasPendingESimOrder) return;

    let cancelled = false;
    const runEsimPoll = async () => {
      if (cancelled || !authTokenRef.current || inFlightEsimPollRef.current) return;
      inFlightEsimPollRef.current = true;
      try {
        const res = await fetch('/api/grizzly/esim/poll', {
          credentials: 'include',
          cache: 'no-store',
          headers: { Authorization: `Bearer ${authTokenRef.current}` },
        });
        if (!res.ok || cancelled || !authTokenRef.current) return;
        const data = await res.json();
        if (cancelled || !authTokenRef.current) return;
        const nextEsims: ActiveESimOrder[] = Array.isArray(data.activeESimOrders)
          ? data.activeESimOrders
          : [];
        if (nextEsims.length > 0) {
          setActiveESimOrders(nextEsims);
        }
        if (typeof data.walletUsd === 'number' && Number.isFinite(data.walletUsd)) {
          setWalletUsd(data.walletUsd);
        }

        for (const ord of nextEsims) {
          if (
            (ord.status === 'READY_TO_INSTALL' || ord.status === 'ACTIVE') &&
            ord.lpaString &&
            !notifiedReadyEsimIdsRef.current.has(`${ord.id}:${ord.status}`)
          ) {
            notifiedReadyEsimIdsRef.current.add(`${ord.id}:${ord.status}`);
            pushNotification(
              'order',
              `وصلت بيانات eSIM تلقائياً (${ord.countryNameAr})`,
              `باقة ${ord.dataLabelAr} أصبحت جاهزة للتثبيت — رمز QR وبيانات SM-DP+ متاحة الآن.`,
              'otp',
              {
                tag: `alisim-esim-ready-${ord.id}`,
                url: './?section=esim',
                skipServerPersist: true,
              }
            );
            showToast(
              'success',
              `وصلت شريحة eSIM (${ord.countryNameAr}) تلقائياً! رمز QR جاهز للتثبيت.`
            );
          } else if (
            ord.status === 'CANCELLED' &&
            !notifiedReadyEsimIdsRef.current.has(`${ord.id}:CANCELLED`)
          ) {
            notifiedReadyEsimIdsRef.current.add(`${ord.id}:CANCELLED`);
            pushNotification(
              'order',
              `تعذر إصدار eSIM (${ord.countryNameAr}) وتم استرداد الرصيد`,
              `تم إعادة مبلغ $${Number(ord.priceUsd || 0).toFixed(2)} إلى محفظتك تلقائياً لعدم توفر التفعيل من المزود.`,
              'alert',
              {
                tag: `alisim-esim-refund-${ord.id}`,
                skipServerPersist: true,
              }
            );
            showToast(
              'error',
              `تعذر إصدار باقة ${ord.countryNameAr} من المزود وتم استرداد المبلغ لمحفظتك تلقائياً.`
            );
          }
        }
      } catch {
        // Ignore transient poll errors
      } finally {
        inFlightEsimPollRef.current = false;
      }
    };

    void runEsimPoll();
    const timer = window.setInterval(() => {
      void runEsimPoll();
    }, 3000);

    const onVisibleOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void runEsimPoll();
      }
    };
    document.addEventListener('visibilitychange', onVisibleOrFocus);
    window.addEventListener('focus', onVisibleOrFocus);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibleOrFocus);
      window.removeEventListener('focus', onVisibleOrFocus);
    };
  }, [authToken, authUser, hasPendingESimOrder, showToast, pushNotification]);

  const hasPendingDigitalOrder = activeDigitalOrders.some((o) => o.status === 'PENDING_DELIVERY');

  // Automatic 6s Digital Store order delivery & refund sync while user has pending digital orders
  useEffect(() => {
    if (!authToken || !authUser || !hasPendingDigitalOrder) return;

    let cancelled = false;
    const runDigitalPoll = async () => {
      if (cancelled || !authTokenRef.current || inFlightDigitalPollRef.current) return;
      inFlightDigitalPollRef.current = true;
      try {
        const res = await fetch('/api/digital/poll', {
          credentials: 'include',
          cache: 'no-store',
          headers: { Authorization: `Bearer ${authTokenRef.current}` },
        });
        if (!res.ok || cancelled || !authTokenRef.current) return;
        const data = await res.json();
        if (cancelled || !authTokenRef.current) return;
        const nextOrders: DigitalOrderRecord[] = Array.isArray(data.activeDigitalOrders)
          ? data.activeDigitalOrders
          : [];
        if (nextOrders.length > 0) {
          setActiveDigitalOrders(nextOrders);
        }
        if (typeof data.walletUsd === 'number' && Number.isFinite(data.walletUsd)) {
          setWalletUsd(data.walletUsd);
        }

        for (const ord of nextOrders) {
          if (
            ord.status === 'DELIVERED' &&
            !notifiedReadyDigitalIdsRef.current.has(`${ord.id}:DELIVERED`)
          ) {
            notifiedReadyDigitalIdsRef.current.add(`${ord.id}:DELIVERED`);
            playCyberChime('success');
            pushNotification(
              'order',
              `تم تسليم طلبك (${ord.productName}) تلقائياً`,
              `بيانات الحساب أصبحت جاهزة الآن للنسخ الفوري في سجل الطلبات.`,
              'otp',
              {
                tag: `alisim-digital-ready-${ord.id}`,
                url: './?section=digital',
                skipServerPersist: true,
              }
            );
            showToast(
              'success',
              `تم تسليم طلب (${ord.productName}) تلقائياً! البيانات جاهزة الآن.`
            );
          } else if (
            ord.status === 'CANCELLED' &&
            !notifiedReadyDigitalIdsRef.current.has(`${ord.id}:CANCELLED`)
          ) {
            notifiedReadyDigitalIdsRef.current.add(`${ord.id}:CANCELLED`);
            pushNotification(
              'order',
              `تم إلغاء طلب (${ord.productName}) واسترداد الرصيد`,
              `تعذر إتمام الطلب من المزود، وتمت إعادة $${Number(ord.priceUsd || 0).toFixed(2)} لمحفظتك تلقائياً.`,
              'alert',
              {
                tag: `alisim-digital-refund-${ord.id}`,
                skipServerPersist: true,
              }
            );
            showToast(
              'error',
              `تعذر إتمام طلب (${ord.productName}) من المزود وتم استرداد المبلغ لمحفظتك تلقائياً.`
            );
          }
        }
      } catch {
        // Ignore transient poll errors
      } finally {
        inFlightDigitalPollRef.current = false;
      }
    };

    void runDigitalPoll();
    const timer = window.setInterval(() => {
      void runDigitalPoll();
    }, 6000);

    const onVisibleOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void runDigitalPoll();
      }
    };
    document.addEventListener('visibilitychange', onVisibleOrFocus);
    window.addEventListener('focus', onVisibleOrFocus);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibleOrFocus);
      window.removeEventListener('focus', onVisibleOrFocus);
    };
  }, [authToken, authUser, hasPendingDigitalOrder, showToast, pushNotification]);

  // Auth Handlers
  const handleAuthSuccess = (token: string, user: ManagedUserAccount) => {
    authTokenRef.current = token;
    setAuthToken(token);
    setAuthUser(user);
    if (typeof user.balanceUsd === 'number' && Number.isFinite(user.balanceUsd)) {
      setWalletUsd(user.balanceUsd);
    }
    // Bind HttpOnly persistent session cookie into this browsing context (crucial after Google OAuth popup or iframe login)
    fetch('/api/auth/me', {
      credentials: 'include',
      cache: 'no-store',
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => {});
    fetch('/api/notifications', {
      credentials: 'include',
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (Array.isArray(data?.notifications)) {
          setNotifications(data.notifications);
        }
      })
      .catch(() => {});
    setManagedUsers((prev) => {
      const exists = prev.some(
        (u) => u.emailOrPhone.toLowerCase() === user.emailOrPhone.toLowerCase()
      );
      if (exists) {
        return prev.map((u) =>
          u.emailOrPhone.toLowerCase() === user.emailOrPhone.toLowerCase()
            ? {
                ...u,
                id: user.id || u.id,
                nameAr: user.nameAr,
                role: user.role,
                avatarUrl: user.avatarUrl,
                kycStatus: user.kycStatus ?? u.kycStatus,
                kycRejectionReason: user.kycRejectionReason ?? u.kycRejectionReason,
                balanceUsd:
                  typeof user.balanceUsd === 'number' ? user.balanceUsd : u.balanceUsd,
                isCurrentSession: true,
              }
            : { ...u, isCurrentSession: false }
        );
      }
      return [
        {
          id: user.id,
          nameAr: user.nameAr,
          emailOrPhone: user.emailOrPhone,
          avatarUrl: user.avatarUrl,
          kycStatus: user.kycStatus,
          kycRejectionReason: user.kycRejectionReason,
          balanceUsd: typeof user.balanceUsd === 'number' ? user.balanceUsd : walletUsd,
          totalSpentUsd: user.totalSpentUsd || 0,
          ordersCount: user.ordersCount || 0,
          role: user.role,
          isCurrentSession: true,
          lastActiveAt: Date.now(),
        },
        ...prev.map((u) => ({ ...u, isCurrentSession: false })),
      ];
    });
    playCyberChime('success');
    showToast(
      'success',
      user.role === 'ADMIN'
        ? `مرحباً بك أيها المدير ${user.nameAr}! تم تفعيل صلاحيات لوحة الإدارة.`
        : user.role === 'MODERATOR'
        ? `مرحباً بك أيها المشرف ${user.nameAr}! تم تفعيل لوحة الإشراف والدعم الفني.`
        : user.role === 'RESELLER'
        ? `مرحباً بك أيها البائع المعتمد ${user.nameAr}! تم تفعيل خصم الجملة الخاص بك (-${
            user.resellerDiscountPercent || 8
          }%).`
        : `أهلاً بك ${user.nameAr}! تم تسجيل الدخول بنجاح.`
    );
  };

  const handleLogout = async () => {
    setProfileMenuOpen(false);
    const tokenToRevoke = authToken || authTokenRef.current;
    // Unsubscribe this browser from server-side background Web Push while logged out (preserves local permission for next login)
    disableWebPush(tokenToRevoke, false).catch(() => {});
    fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'X-Requested-With': 'alisim',
        ...(tokenToRevoke ? { Authorization: `Bearer ${tokenToRevoke}` } : {}),
      },
    }).catch(() => {});
    authTokenRef.current = null;
    setAuthToken(null);
    setAuthUser(null);
    setWalletUsd(0);
    setNotifications([]);
    setActiveSmsOrders([]);
    setActiveESimOrders([]);
    setActiveDigitalOrders([]);
    setPaymentHistory([]);
    setTopUpRequests([]);
    setManagedUsers([]);
    setActivityLogs([]);
    setLpaInventory([]);
    setOtpModalOpen(false);
    setSupportChatOpen(false);
    setSupportUnreadCount(0);
    setPendingCopyOtpChip(null);
    notifiedOtpIdsRef.current.clear();
    notifiedReadyDigitalIdsRef.current.clear();
    seenServerNotifIdsRef.current.clear();
    recentPushFingerprintsRef.current.clear();
    notifPollingInitializedRef.current = false;
    if (activeSection === 'admin') {
      setActiveSection('sms');
    }
    showToast('success', 'تم تسجيل الخروج من حسابك بأمان.');
  };

  const handleBuySmsNumber = async (
    options: GrizzlyBuyOptions
  ): Promise<{ success: boolean; error?: string; code?: string }> => {
    setBuyingServiceCode(options.serviceCode);
    try {
      const res = await fetch('/api/grizzly/sms/buy', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify(options),
      });
      const data = await res.json();
      syncServerClockFromTimestamp(data.serverNowMs);
      if (!res.ok) {
        return {
          success: false,
          error: data.error || 'تعذر شراء الرقم في هذه الفئة السعرية',
          code: data.code || 'UPSTREAM_ERROR',
        };
      }
      const order: ActiveSmsOrder = data.order;
      setActiveSmsOrders((prev) => [order, ...prev]);
      updateCurrentUserWallet(data.walletUsd, order.priceUsd);
      if (authToken) {
        ensureWebPushSubscriptionSynced(authToken).catch(() => {});
      }
      window.setTimeout(() => {
        runImmediateSmsPollRef.current?.(false);
      }, 900);
      pushNotification(
        'order',
        `تم شراء رقم ${order.serviceNameAr} (${order.countryNameAr})`,
        `الرقم ${order.phoneNumber} جاهز لاستقبال كود التفعيل الآن.`,
        'success'
      );
      showToast('success', `تم تخصيص الرقم ${order.phoneNumber} بنجاح!`);
      appendActivityLog({
        type: 'SMS_BUY',
        titleAr: `شراء رقم ${order.serviceNameAr} (${order.countryNameAr})`,
        detailsAr: `الرقم ${order.phoneNumber} — المعرف #${order.activationId}`,
        amountUsd: order.priceUsd,
      });
      return { success: true };
    } catch {
      return {
        success: false,
        error: 'حدث خطأ أثناء الاتصال بالخادم',
        code: 'NETWORK_ERROR',
      };
    } finally {
      setBuyingServiceCode(null);
    }
  };

  // Buy Again directly from any active or completed OTP card (with 600-attempt auto-hunt & live tier selection)
  const handleBuyAgainFromOrder = useCallback(
    async (order: ActiveSmsOrder) => {
      if (!authToken) {
        setAuthModalOpen(true);
        return;
      }

      const matchedCountry: GrizzlyCountry = countries.find(
        (c) => String(c.id) === String(order.countryId)
      ) || {
        id: String(order.countryId),
        nameAr: order.countryNameAr,
        nameEn: order.countryNameAr,
        iso2: order.iso2 || 'US',
        dialCode: '',
        region: 'europe',
      };

      const buildFallbackService = (): GrizzlyServiceItem => {
        const baseUsd =
          typeof order.baseCostUsd === 'number' && order.baseCostUsd > 0
            ? order.baseCostUsd
            : order.priceUsd;
        return {
          code: order.serviceCode,
          nameAr: order.serviceNameAr,
          nameEn: order.serviceNameAr,
          category: 'social',
          baseCostRub: baseUsd,
          baseCostUsd: baseUsd,
          finalPriceUsd: order.priceUsd,
          finalPriceSyp: Math.round(order.priceUsd * exchangeRates.usdToSypRate),
          count: 1,
          priceTiers: [
            {
              providerId: 'direct',
              providerLabelAr: 'نفس السعر السابق',
              baseCostRub: baseUsd,
              baseCostUsd: baseUsd,
              finalPriceUsd: order.priceUsd,
              finalPriceSyp: Math.round(order.priceUsd * exchangeRates.usdToSypRate),
              count: 1,
              deliveryRate: null,
            },
          ],
        };
      };

      let targetService: GrizzlyServiceItem | undefined =
        String(selectedCountryId) === String(order.countryId)
          ? smsServices.find((s) => s.code.toLowerCase() === order.serviceCode.toLowerCase())
          : undefined;

      // Open immediately with fallback or matched service so user sees 600-attempt hunter right away
      const initialSvc = targetService || buildFallbackService();
      let initialTierIdx = 0;
      if (initialSvc.priceTiers && initialSvc.priceTiers.length > 0) {
        let bestDiff = Number.POSITIVE_INFINITY;
        initialSvc.priceTiers.forEach((tier, idx) => {
          const diff = Math.abs(tier.finalPriceUsd - order.priceUsd);
          if (diff < bestDiff) {
            bestDiff = diff;
            initialTierIdx = idx;
          }
        });
      }

      setBuyAgainModal({
        isOpen: true,
        sourceOrderId: order.id,
        country: matchedCountry,
        service: initialSvc,
        initialTierIdx,
      });

      // If catalog for that country wasn't loaded, quietly enrich priceTiers in background
      if (!targetService) {
        try {
          const res = await fetch(
            `/api/grizzly/sms/catalog?country=${encodeURIComponent(order.countryId)}`,
            {
              headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
            }
          );
          if (res.ok) {
            const data = await res.json();
            const found = Array.isArray(data.services)
              ? data.services.find(
                  (s: GrizzlyServiceItem) =>
                    s.code.toLowerCase() === order.serviceCode.toLowerCase()
                )
              : undefined;
            if (found) {
              setBuyAgainModal((prev) =>
                prev.isOpen && prev.sourceOrderId === order.id
                  ? { ...prev, service: found }
                  : prev
              );
            }
          }
        } catch {
          // Fallback tier continues hunting cleanly
        }
      }
    },
    [authToken, countries, selectedCountryId, smsServices, exchangeRates.usdToSypRate]
  );

  const handleSmsOrderAction = async (
    orderId: string,
    action: 'READY_1' | 'RETRY_3' | 'COMPLETE_6' | 'CANCEL_8'
  ) => {
    try {
      const res = await fetch('/api/grizzly/sms/set-status', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({ orderId, action }),
      });
      const data = await res.json();
      syncServerClockFromTimestamp(data.serverNowMs);
      if (!res.ok) {
        if (data.code === 'EARLY_CANCEL_DENIED' && typeof data.cancelAvailableAt === 'number') {
          setActiveSmsOrders((prev) =>
            prev.map((o) =>
              o.id === orderId ? { ...o, cancelAvailableAt: data.cancelAvailableAt } : o
            )
          );
        } else if (data.code === 'CANT_CANCEL') {
          setActiveSmsOrders((prev) =>
            prev.map((o) =>
              o.id === orderId ? { ...o, cancelLockedByParent: true } : o
            )
          );
        }
        showToast('error', data.error || 'تعذر تنفيذ العملية');
        return;
      }
      setActiveSmsOrders((prev) =>
        prev.map((o) => (o.id === orderId ? mergeSmsOrderWithHistory(o, data.order) : o))
      );
      updateCurrentUserWallet(data.walletUsd);

      if (data.smsJustArrived) {
        playCyberChime('otp');
        showToast('success', 'وصل كود التفعيل للتو! تم تحديث الطلب بالرمز.');
      } else if (action === 'CANCEL_8') {
        pushNotification(
          'wallet',
          'تم إلغاء الرقم واسترداد الرصيد',
          `تم استرداد $${Number(data.order?.priceUsd || 0).toFixed(2)} إلى محفظتك فوراً.`,
          'alert'
        );
        showToast('success', 'تم إلغاء الرقم واسترداد كامل المبلغ فوراً.');
      } else if (action === 'READY_1') {
        showToast('success', 'تم إرسال جاهزية الاستلام بنجاح.');
      } else if (action === 'RETRY_3') {
        pushNotification(
          'otp',
          'تم طلب كود إضافي لنفس الرقم',
          `الرقم ${data.order?.phoneNumber} بانتظار الكود الجديد مع حفظ الأكواد السابقة.`,
          'notification'
        );
        showToast('success', 'تم طلب رسالة إضافية لنفس الرقم (الأكواد السابقة محفوظة).');
      } else if (action === 'COMPLETE_6') {
        pushNotification(
          'order',
          'تم إنهاء التفعيل بنجاح',
          `اكتملت جلسة التفعيل للرقم ${data.order?.phoneNumber}.`,
          'success'
        );
        showToast('success', 'تم تأكيد وإنهاء التفعيل بنجاح.');
      }
    } catch {
      showToast('error', 'حدث خطأ في الاتصال');
    }
  };

  const handleSyncActiveFromGrizzly = async () => {
    if (!authToken) {
      showToast('error', 'يرجى تسجيل الدخول أولاً لعرض تفعيلاتك النشطة.');
      return;
    }
    try {
      const res = await fetch('/api/grizzly/sms/sync-active', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'X-Requested-With': 'alisim',
          Authorization: `Bearer ${authToken}`,
        },
      });
      const data = await res.json();
      syncServerClockFromTimestamp(data.serverNowMs);
      if (!res.ok) {
        showToast('error', data.error || 'تعذر مزامنة التفعيلات النشطة');
        return;
      }
      const syncedList: ActiveSmsOrder[] = Array.isArray(data.activeSmsOrders)
        ? data.activeSmsOrders
        : [];
      setActiveSmsOrders((prevList) => {
        const prevById = new Map<string, ActiveSmsOrder>(prevList.map((o) => [o.id, o]));
        return syncedList.map((nextOrd) =>
          mergeSmsOrderWithHistory(prevById.get(nextOrd.id), nextOrd)
        );
      });
      showToast(
        'success',
        `تمت مزامنة التفعيلات النشطة (${data.importedCount || 0} رقم مستورد).`
      );
    } catch {
      showToast('error', 'حدث خطأ أثناء الاتصال بالخادم');
    }
  };

  const handleBuyESim = async (plan: ESimPlan): Promise<ActiveESimOrder | null> => {
    setBuyingPlanId(plan.id);
    try {
      const res = await fetch('/api/grizzly/esim/buy', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({ plan }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast('error', data.error || 'تعذر شراء باقة الـ eSIM');
        return null;
      }
      const esimOrder: ActiveESimOrder = {
        ...data.esimOrder,
        baseCostUsd: plan.baseCostUsd,
      };
      const isPendingProvisioning =
        Boolean(data.isPendingProvisioning) || esimOrder.status === 'PENDING_PROVISIONING';

      setActiveESimOrders((prev) => [esimOrder, ...prev]);
      updateCurrentUserWallet(data.walletUsd, esimOrder.priceUsd);
      void fetchESimCatalog(esimCountryFilter, esimValidityFilter);
      if (isStaff) {
        void fetchBootstrap();
      }

      if (!isPendingProvisioning && esimOrder.status) {
        notifiedReadyEsimIdsRef.current.add(`${esimOrder.id}:${esimOrder.status}`);
      }

      if (isPendingProvisioning) {
        pushNotification(
          'order',
          `جاري إصدار eSIM تلقائياً (${esimOrder.countryNameAr})`,
          `تم إرسال طلب باقة ${esimOrder.dataLabelAr} للمزود تلقائياً، وستصلك بيانات QR خلال لحظات.`,
          'success'
        );
        showToast(
          'success',
          `تم تأكيد طلب ${esimOrder.countryNameAr} لدى المزود! جاري استلام بيانات QR تلقائياً...`
        );
      } else {
        pushNotification(
          'order',
          `تم إصدار شريحة eSIM (${esimOrder.countryNameAr})`,
          `السعة ${esimOrder.dataLabelAr} — رمز QR وبيانات التثبيت جاهزة الآن.`,
          'otp'
        );
        showToast('success', `تم إصدار شريحة eSIM (${esimOrder.countryNameAr}) بنجاح!`);
      }
      appendActivityLog({
        type: isPendingProvisioning ? 'ESIM_BUY_PENDING' : 'ESIM_BUY',
        titleAr: isPendingProvisioning
          ? `حجز شريحة eSIM قيد التفعيل (${esimOrder.countryNameAr} - ${esimOrder.dataLabelAr})`
          : `إصدار شريحة eSIM (${esimOrder.countryNameAr} - ${esimOrder.dataLabelAr})`,
        detailsAr: isPendingProvisioning ? `المعرف: ${esimOrder.id}` : `ICCID: ${esimOrder.iccid}`,
        amountUsd: esimOrder.priceUsd,
      });
      return esimOrder;
    } catch {
      showToast('error', 'حدث خطأ أثناء إصدار الشريحة');
      return null;
    } finally {
      setBuyingPlanId(null);
    }
  };

  const handleBuyDigitalProduct = async (payload: {
    productId: string;
    providerId?: string;
    quantity: number;
    customerEmail?: string;
    customerAccounts?: string[];
    slotMonths?: number;
  }): Promise<{ ok: boolean; order?: DigitalOrderRecord; isDeliveredNow?: boolean; error?: string }> => {
    try {
      const res = await fetch('/api/digital/buy', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        const errMsg = data?.error || 'تعذر إتمام شراء المنتج حالياً.';
        showToast('error', errMsg);
        return { ok: false, error: errMsg };
      }

      const order = data.order as DigitalOrderRecord;
      const isDeliveredNow = Boolean(data.isDeliveredNow) || order.status === 'DELIVERED';
      setActiveDigitalOrders((prev) => [order, ...prev]);
      updateCurrentUserWallet(data.walletUsd, order.priceUsd);
      void fetchDigitalCatalog(true);
      if (isStaff) {
        void fetchBootstrap();
      }

      if (isDeliveredNow) {
        notifiedReadyDigitalIdsRef.current.add(`${order.id}:DELIVERED`);
        playCyberChime('success');
        pushNotification(
          'order',
          `تم تسليم طلبك (${order.productName}) فوراً!`,
          `بيانات الحساب أصبحت جاهزة للنسخ الفوري داخل سجل الطلبات.`,
          'otp'
        );
        showToast('success', `تم تسليم (${order.productName}) بنجاح!`);
      } else {
        pushNotification(
          'order',
          `جاري تجهيز طلبك (${order.productName}) آلياً`,
          `تم إرسال الطلب للمزود بنجاح، وستصلك بيانات التفعيل فور انتهاء المعالجة.`,
          'success'
        );
        showToast('success', `تم تأكيد الطلب (${order.productName}) وجاري التسليم التلقائي...`);
      }

      appendActivityLog({
        type: 'DIGITAL_BUY',
        titleAr: isDeliveredNow
          ? `شراء وتسليم فوري (${order.productName})`
          : `طلب حساب قيد التسليم الآلي (${order.productName})`,
        detailsAr: `الكمية: ${order.finalQuantity || order.quantity} · الكود: ${order.upstreamOrderCode}`,
        amountUsd: order.priceUsd,
      });

      return { ok: true, order, isDeliveredNow };
    } catch {
      const errMsg = 'حدث خطأ أثناء الاتصال بالخادم.';
      showToast('error', errMsg);
      return { ok: false, error: errMsg };
    }
  };

  // Automated Verification OR Manual Top-Up Queue with Receipt Image & Custom Fields
  const handleSubmitTopUpRequest = async (params: {
    gateway: PaymentGatewayConfig;
    referenceId: string;
    amountOriginal: number;
    currencyOriginal: SupportedCurrency;
    receiptImageUrl?: string;
    customFieldValues?: Record<string, string>;
  }): Promise<{
    ok: boolean;
    message: string;
    isAutoVerified?: boolean;
    topUp?: TopUpOrderRequest;
    newBalanceUsd?: number;
  }> => {
    const {
      gateway,
      referenceId,
      amountOriginal,
      currencyOriginal,
      receiptImageUrl,
      customFieldValues,
    } = params;
    const cleanRef = referenceId.trim();
    if (cleanRef.length < 4) {
      return { ok: false, message: 'يرجى إدخال رقم عملية تحويل صحيح (4 محارف على الأقل).' };
    }
    if (!Number.isFinite(amountOriginal) || amountOriginal <= 0) {
      return { ok: false, message: 'يرجى إدخال مبلغ صحيح أكبر من الصفر.' };
    }

    const equivalentUsd = Number(
      convertCurrencyToUsd(amountOriginal, currencyOriginal, exchangeRates).toFixed(2)
    );
    const equivalentSyp = Math.round(equivalentUsd * exchangeRates.usdToSypRate);

    const isAutoGateway =
      gateway.code !== 'shamcash' &&
      gateway.code !== 'syriatel' &&
      (gateway.isAutomated === true ||
        (gateway.isAutomated === undefined && gateway.code === 'binance'));

    let routedFromStrictAuto = false;

    if (isAutoGateway) {
      try {
        const res = await fetch('/api/payments/verify', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          },
          body: JSON.stringify({
            gateway: gateway.code,
            referenceId: cleanRef,
            amount: amountOriginal,
            currency: currencyOriginal,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          if (res.status === 422 && data.code === 'MANUAL_REVIEW_REQUIRED') {
            routedFromStrictAuto = true;
          } else {
            return { ok: false, message: data.error || 'تعذر التحقق من رقم العملية' };
          }
        } else {
          if (data.walletUsd !== undefined) {
            updateCurrentUserWallet(data.walletUsd);
          }
          if (data.transaction) {
            setPaymentHistory((prev) => [data.transaction, ...prev]);
          }
          const credited = Number(data.transaction?.creditedUsd || equivalentUsd);
          pushNotification(
            'wallet',
            `تم شحن رصيدك عبر ${gateway.nameAr}`,
            `تمت إضافة $${credited.toFixed(2)} إلى محفظتك فوراً (عملية #${cleanRef}).`,
            'otp'
          );
          appendActivityLog({
            type: 'TOPUP_APPROVE',
            titleAr: `شحن آلي فوري عبر ${gateway.nameAr}`,
            detailsAr: `رقم العملية #${cleanRef} · تمت إضافة $${credited.toFixed(2)}`,
            amountUsd: credited,
          });
          showToast('success', data.message || 'تم شحن الرصيد بنجاح!');
          return {
            ok: true,
            isAutoVerified: true,
            message: data.message || 'تم التحقق وإضافة الرصيد فوراً!',
          };
        }
      } catch {
        return { ok: false, message: 'تعذر الاتصال بخادم التحقق الآلي.' };
      }
    }

    let createdReq: TopUpOrderRequest = {
      id: `topup-${Date.now()}`,
      userId: authUser?.id || 'guest',
      userNameAr: authUser?.nameAr || 'زائر',
      gatewayId: gateway.id,
      gatewayNameAr: gateway.nameAr,
      referenceId: cleanRef,
      amountOriginal,
      currencyOriginal,
      equivalentUsd,
      equivalentSyp,
      receiptImageUrl,
      customFieldValues,
      status: 'PENDING',
      createdAt: Date.now(),
    };

    try {
      const res = await fetch('/api/topups', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          userNameAr: authUser?.nameAr || 'زائر',
          gatewayId: gateway.id,
          gatewayNameAr: gateway.nameAr,
          referenceId: cleanRef,
          amountOriginal,
          currencyOriginal,
          equivalentUsd,
          equivalentSyp,
          receiptImageUrl,
          customFieldValues,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        return { ok: false, message: data.error || 'تعذر تسجيل طلب الشحن.' };
      }
      let isAutoApprovedFromWebhook = false;
      if (data.topUp || data.request) {
        createdReq = data.topUp || data.request;
      }
      if (data.autoApproved === true) {
        isAutoApprovedFromWebhook = true;
        if (typeof data.newBalanceUsd === 'number') {
          updateCurrentUserWallet(data.newBalanceUsd);
        } else {
          updateCurrentUserWallet(Number((walletUsd + createdReq.equivalentUsd).toFixed(2)));
        }
      }

      if (isAutoApprovedFromWebhook) {
        setTopUpRequests((prev) => [createdReq, ...prev.filter((r) => r.id !== createdReq.id)]);
        appendActivityLog({
          type: 'TOPUP_APPROVE',
          titleAr: `شحن فوري تلقائي عبر ${gateway.nameAr}`,
          detailsAr: `تمت مطابقة الحوالة #${cleanRef} بقيمة $${createdReq.equivalentUsd.toFixed(2)} وإضافة الرصيد فوراً`,
          amountUsd: createdReq.equivalentUsd,
        });
        pushNotification(
          'wallet',
          `تم شحن رصيدك فوراً ($${createdReq.equivalentUsd.toFixed(2)})`,
          `تمت مطابقة حوالتك #${cleanRef} تلقائياً عبر ${gateway.nameAr}.`,
          'success'
        );
        showToast('success', `تمت مطابقة حوالتك وشحن $${createdReq.equivalentUsd.toFixed(2)} فوراً!`);
        return {
          ok: true,
          isAutoVerified: true,
          topUp: createdReq,
          newBalanceUsd: data.newBalanceUsd,
          message: `تم التحقق الفوري من الحوالة (#${cleanRef}) وإضافة $${createdReq.equivalentUsd.toFixed(2)} USD إلى محفظتك بنجاح!`,
        };
      }
    } catch {
      // Keep local fallback if offline
    }

    setTopUpRequests((prev) => [createdReq, ...prev.filter((r) => r.id !== createdReq.id)]);
    appendActivityLog({
      type: 'TOPUP_REQUEST',
      titleAr: `طلب شحن رصيد عبر ${gateway.nameAr}`,
      detailsAr: `إشعار #${cleanRef} بقيمة $${equivalentUsd.toFixed(2)}${receiptImageUrl ? ' (مرفق صورة إشعار)' : ''}`,
      amountUsd: equivalentUsd,
    });
    pushNotification(
      'wallet',
      `تم إرسال طلب شحن ($${equivalentUsd.toFixed(2)})`,
      `بوابة ${gateway.nameAr} · رقم العملية #${cleanRef} بانتظار المطابقة.`,
      'success'
    );
    showToast('success', `تم إرسال طلب الشحن ($${equivalentUsd.toFixed(2)})!`);
    return {
      ok: true,
      isAutoVerified: false,
      topUp: createdReq,
      message: routedFromStrictAuto
        ? `تم تحويل عملية #${cleanRef} بقيمة $${equivalentUsd.toFixed(2)} USD للمراجعة من الإدارة واعتماد الرصيد بأمان.`
        : gateway.code === 'shamcash'
        ? `تم استلام طلب الشحن (#${cleanRef}) بقيمة $${equivalentUsd.toFixed(2)} USD — جاري المراقبة والمطابقة التلقائية الفورية عبر شام كاش.`
        : `تم تسجيل طلب الشحن (#${cleanRef}) بقيمة $${equivalentUsd.toFixed(2)} USD بنجاح.`,
    };
  };

  const handleProcessTopUpRequest = (
    requestId: string,
    action: 'APPROVE' | 'REJECT',
    rejectionReason?: string
  ) => {
    const target = topUpRequests.find((r) => r.id === requestId);
    if (!target || target.status !== 'PENDING') return;

    const updatedStatus = action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    setTopUpRequests((prev) =>
      prev.map((r) =>
        r.id === requestId
          ? {
              ...r,
              status: updatedStatus,
              rejectionReason: action === 'REJECT' ? rejectionReason : undefined,
              reviewedBy: authUser?.nameAr,
              processedAt: Date.now(),
            }
          : r
      )
    );

    const applyApprovedCreditLocally = (explicitBalance?: number) => {
      const isTargetCurrentSession =
        !target.userId ||
        target.userId === 'guest' ||
        target.userId === authUser?.id ||
        target.userNameAr === authUser?.nameAr;
      if (isTargetCurrentSession) {
        const nextWallet =
          typeof explicitBalance === 'number'
            ? explicitBalance
            : Number((walletUsd + target.equivalentUsd).toFixed(2));
        updateCurrentUserWallet(nextWallet);
      } else {
        setManagedUsers((prev) =>
          prev.map((u) => {
            if (u.id === target.userId || u.nameAr === target.userNameAr) {
              const nextBal =
                typeof explicitBalance === 'number'
                  ? explicitBalance
                  : Number((u.balanceUsd + target.equivalentUsd).toFixed(2));
              return { ...u, balanceUsd: nextBal };
            }
            return u;
          })
        );
      }
    };

    // Persist review decision server-side (supports both Admin & Moderator via Bearer token)
    if (authToken) {
      fetch(`/api/topups/${encodeURIComponent(requestId)}/review`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ action, reason: rejectionReason, rejectionReason }),
      })
        .then(async (r) => {
          if (r.ok) {
            const data = await r.json();
            if (action === 'APPROVE') {
              applyApprovedCreditLocally(
                typeof data?.newBalanceUsd === 'number' ? data.newBalanceUsd : undefined
              );
            }
            if (data?.transaction) {
              setPaymentHistory((prev) =>
                prev.some((p) => p.referenceId === data.transaction.referenceId)
                  ? prev
                  : [data.transaction, ...prev]
              );
            }
            return;
          }
          // Fallback credit if this was a local-only topup not yet present on the server
          if (action === 'APPROVE') {
            applyApprovedCreditLocally();
          }
        })
        .catch(() => {
          if (action === 'APPROVE') {
            applyApprovedCreditLocally();
          }
        });
    } else if (action === 'APPROVE') {
      applyApprovedCreditLocally();
    }

    if (action === 'APPROVE') {
      pushNotification(
        'wallet',
        `تم اعتماد شحن الرصيد (+$${target.equivalentUsd.toFixed(2)})`,
        `تم قبول عملية ${target.gatewayNameAr} (#${target.referenceId}) وإضافة الرصيد.`,
        'otp'
      );
    } else {
      pushNotification(
        'wallet',
        'تم رفض طلب الشحن',
        `${target.gatewayNameAr} (#${target.referenceId}) — ${rejectionReason || 'رقم غير مطابق'}`,
        'alert'
      );
    }
  };

  const logStaffAuditEvent = (
    actionType: string,
    targetLabel: string,
    amountUsd?: number,
    reason?: string
  ) => {
    if (!authToken || !isStaff) return;
    fetch('/api/admin/audit-logs', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ actionType, targetLabel, amountUsd, reason }),
    }).catch(() => {});
  };

  const handleRedeemVoucher = async (
    code: string
  ): Promise<{ ok: boolean; message: string; creditedUsd?: number }> => {
    if (!authToken) {
      return { ok: false, message: 'يرجى تسجيل الدخول أولاً لتفعيل قسيمة الشحن.' };
    }
    try {
      const res = await fetch('/api/vouchers/redeem', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ code }),
      });
      const data = await res.json();
      if (!res.ok) {
        return { ok: false, message: data.error || 'كود القسيمة غير صالح أو منتهي الصلاحية.' };
      }
      if (typeof data.walletUsd === 'number') {
        updateCurrentUserWallet(data.walletUsd);
      }
      if (data.transaction) {
        setPaymentHistory((prev) => [data.transaction, ...prev]);
      }
      const credited = Number(data.creditedUsd || 0);
      pushNotification(
        'wallet',
        `تم شحن رصيدك عبر قسيمة (+$${credited.toFixed(2)})`,
        `تم تفعيل القسيمة ${code.toUpperCase()} وإضافة الرصيد فوراً إلى محفظتك.`,
        'otp'
      );
      appendActivityLog({
        type: 'TOPUP_APPROVE',
        titleAr: `شحن فوري عبر قسيمة ${code.toUpperCase()}`,
        detailsAr: `تمت إضافة $${credited.toFixed(2)} إلى المحفظة`,
        amountUsd: credited,
      });
      showToast('success', data.message || `تم شحن $${credited.toFixed(2)} عبر القسيمة بنجاح!`);
      return { ok: true, message: data.message, creditedUsd: credited };
    } catch {
      return { ok: false, message: 'تعذر الاتصال بالخادم لتفعيل القسيمة.' };
    }
  };

  const handleAdjustUserWallet = (userId: string, deltaUsd: number, reasonAr: string) => {
    const targetUser = managedUsers.find((u) => u.id === userId);
    const currentBal = Number(targetUser?.balanceUsd ?? 0);
    const computedNextBal = Math.max(0, Number((currentBal + deltaUsd).toFixed(2)));
    const isCurrentLoggedUser =
      Boolean(targetUser?.isCurrentSession) ||
      userId === authUser?.id ||
      (Boolean(targetUser?.emailOrPhone) &&
        Boolean(authUser?.emailOrPhone) &&
        targetUser!.emailOrPhone.toLowerCase() === authUser!.emailOrPhone.toLowerCase());

    if (isCurrentLoggedUser) {
      setWalletUsd(computedNextBal);
      setAuthUser((prev) => (prev ? { ...prev, balanceUsd: computedNextBal } : prev));
    }

    setManagedUsers((prev) =>
      prev.map((u) => {
        if (u.id !== userId) return u;
        return { ...u, balanceUsd: computedNextBal };
      })
    );

    if (authToken) {
      fetch(`/api/admin/staff/${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          deltaUsd,
          balanceUsd: computedNextBal,
          reason: reasonAr,
        }),
      })
        .then(async (r) => {
          if (r.ok) {
            const data = await r.json();
            const serverBal =
              typeof data?.balanceUsd === 'number'
                ? data.balanceUsd
                : typeof data?.user?.balanceUsd === 'number'
                ? data.user.balanceUsd
                : computedNextBal;
            if (isCurrentLoggedUser) {
              setWalletUsd(serverBal);
              setAuthUser((prev) => (prev ? { ...prev, balanceUsd: serverBal } : prev));
            }
            setManagedUsers((prev) =>
              prev.map((u) => (u.id === userId ? { ...u, balanceUsd: serverBal } : u))
            );
          }
        })
        .catch(() => {});
    }

    logStaffAuditEvent(
      'WALLET_ADJUST',
      `${targetUser?.nameAr || userId} (${deltaUsd >= 0 ? '+' : ''}$${deltaUsd.toFixed(2)})`,
      Math.abs(deltaUsd),
      reasonAr
    );
    pushNotification(
      'wallet',
      deltaUsd >= 0 ? 'تمت إضافة رصيد إدارية' : 'تم خصم رصيد إداري',
      `${reasonAr} (${deltaUsd >= 0 ? '+' : ''}$${deltaUsd.toFixed(2)})`,
      deltaUsd >= 0 ? 'success' : 'alert'
    );
    appendActivityLog({
      type: 'WALLET_ADJUST',
      titleAr: deltaUsd >= 0 ? 'إضافة رصيد إدارية' : 'خصم رصيد إداري',
      detailsAr: `${reasonAr} (${deltaUsd >= 0 ? '+' : ''}$${deltaUsd.toFixed(2)})`,
      amountUsd: Math.abs(deltaUsd),
    });
    showToast(
      'success',
      deltaUsd >= 0
        ? `تمت إضافة $${deltaUsd.toFixed(2)} إلى رصيد ${targetUser?.nameAr || 'المستخدم'} وحفظها في قاعدة البيانات!`
        : `تم خصم $${Math.abs(deltaUsd).toFixed(2)} من رصيد ${targetUser?.nameAr || 'المستخدم'} وحفظها في قاعدة البيانات!`
    );
  };

  const handleAdminCancelOrder = async (
    orderType: 'SMS' | 'ESIM',
    orderId: string,
    refundCustomer: boolean
  ) => {
    if (orderType === 'SMS') {
      const ord = activeSmsOrders.find((o) => o.id === orderId);
      handleSmsOrderAction(orderId, 'CANCEL_8');
      logStaffAuditEvent(
        'ORDER_CANCEL',
        `إلغاء رقم SMS ${ord?.phoneNumber || orderId} (${ord?.serviceNameAr || ''})`,
        ord?.priceUsd
      );
    } else {
      const target = activeESimOrders.find((e) => e.id === orderId);
      if (!target || target.status === 'CANCELLED') return;
      try {
        const res = await fetch('/api/admin/esim/orders/cancel', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          },
          body: JSON.stringify({ orderId, refundCustomer }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          showToast('error', data?.error || 'تعذر إلغاء طلب eSIM');
          return;
        }
        setActiveESimOrders((prev) =>
          prev.map((e) => (e.id === orderId ? { ...e, status: 'CANCELLED' } : e))
        );
        void fetchBootstrap();
        showToast('success', 'تم إلغاء طلب eSIM وإرجاع رصيد العميل في قاعدة البيانات بنجاح.');
        logStaffAuditEvent(
          'ORDER_CANCEL',
          `إلغاء شريحة eSIM ${target.countryNameAr} (ICCID: ${target.iccid})`,
          target.priceUsd
        );
      } catch {
        showToast('error', 'حدث خطأ أثناء إلغاء طلب eSIM');
      }
    }
  };

  const handleAdminFulfillESimOrder = async (
    orderId: string,
    smdpAddress: string,
    activationCode: string,
    iccid?: string
  ): Promise<boolean> => {
    try {
      const res = await fetch('/api/admin/esim/orders/fulfill', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({ orderId, smdpAddress, activationCode, iccid }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.esimOrder) {
        showToast('error', data?.error || 'تعذر تسليم وتفعيل شريحة eSIM');
        return false;
      }
      setActiveESimOrders((prev) =>
        prev.map((e) => (e.id === orderId ? { ...e, ...data.esimOrder } : e))
      );
      showToast('success', 'تم تفعيل وتسليم بيانات eSIM للعميل بنجاح!');
      logStaffAuditEvent(
        'ESIM_FULFILL',
        `تسليم بيانات eSIM للطلب ${orderId}`,
        data.esimOrder.priceUsd
      );
      return true;
    } catch {
      showToast('error', 'حدث خطأ أثناء الاتصال لتفعيل شريحة eSIM');
      return false;
    }
  };

  const handleSaveAdminSettings = async (payload: Record<string, unknown>): Promise<boolean> => {
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const data = await res.json();
        setSettings((prev) => ({
          ...prev,
          ...data.settings,
          usdToTryRate:
            data.settings?.usdToTryRate ??
            (payload.usdToTryRate !== undefined
              ? Number(payload.usdToTryRate)
              : prev.usdToTryRate || 34.5),
          usdToUsdtRate:
            data.settings?.usdToUsdtRate ??
            (payload.usdToUsdtRate !== undefined
              ? Number(payload.usdToUsdtRate)
              : prev.usdToUsdtRate || 1.0),
        }));
        showToast(
          'success',
          'تم حفظ نسب الربح والأسعار وتطبيقها على جميع الخدمات لحظياً!'
        );
        await Promise.all([
          fetchBootstrap(),
          fetchSmsCatalog(selectedCountryId, true),
          fetchESimCatalog(esimCountryFilter, esimValidityFilter),
        ]);
        return true;
      }
      const err = await res.json().catch(() => ({}));
      showToast('error', err.error || 'تعذر حفظ الإعدادات. يرجى التحقق من القيم وصلاحيات المدير.');
      return false;
    } catch {
      showToast('error', 'تعذر الاتصال بالخادم لحفظ الإعدادات.');
      return false;
    }
  };

  const handleExportFullBackup = () => {
    const backup: FullPlatformBackupPayload = {
      version: '1.5.0',
      exportedAt: new Date().toISOString(),
      cmsConfig,
      pricingOverrides,
      paymentGateways,
      topUpRequests,
      managedUsers,
      customESimPlans,
      lpaInventory,
      activityLogs,
      pinnedCountries,
      pinnedServices,
      activeSmsOrders,
      activeESimOrders,
      paymentHistory,
      supabaseCompletedPatches: supabaseConfig.completedPatches,
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `alisms-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('success', 'تم تصدير النسخة الاحتياطية بنجاح!');
  };

  const handleImportFullBackup = (data: FullPlatformBackupPayload) => {
    if (data.cmsConfig) setCmsConfig({ ...DEFAULT_CMS_CONFIG, ...data.cmsConfig });
    if (data.pricingOverrides) setPricingOverrides(data.pricingOverrides);
    if (data.paymentGateways) setPaymentGateways(data.paymentGateways);
    if (data.topUpRequests) setTopUpRequests(data.topUpRequests);
    if (data.managedUsers) setManagedUsers(data.managedUsers);
    if (data.customESimPlans) setCustomESimPlans(data.customESimPlans);
    if (data.lpaInventory) setLpaInventory(data.lpaInventory);
    if (data.activityLogs) setActivityLogs(data.activityLogs);
    if (data.pinnedCountries) setPinnedCountries(data.pinnedCountries);
    if (data.pinnedServices) setPinnedServices(data.pinnedServices);
    showToast('success', 'تمت استعادة النسخة الاحتياطية بنجاح!');
  };

  const togglePinCountry = (countryId: string) => {
    setPinnedCountries((prev) =>
      prev.includes(countryId) ? prev.filter((id) => id !== countryId) : [countryId, ...prev]
    );
  };

  const togglePinService = (serviceCode: string) => {
    setPinnedServices((prev) =>
      prev.includes(serviceCode)
        ? prev.filter((c) => c !== serviceCode)
        : [serviceCode, ...prev]
    );
  };

  const activeLiveOtpCount =
    !authUser || !authToken
      ? 0
      : activeSmsOrders.filter((o) => {
          const notExpired = o.expiresAt > Date.now();
          if (!notExpired) return false;
          if (['WAITING_SMS', 'READY_SENT', 'WAIT_RETRY', 'WAIT_RESEND'].includes(o.status))
            return true;
          return o.status === 'SMS_RECEIVED' && o.canGetAnotherSms !== false;
        }).length;

  const CURRENCY_ORDER: SupportedCurrency[] = ['USD', 'USDT', 'SYP', 'TRY'];
  const CURRENCY_BADGE: Record<SupportedCurrency, { label: string; symbol: string }> = {
    USD: { label: 'USD', symbol: '$' },
    USDT: { label: 'USDT', symbol: '₮' },
    SYP: { label: 'SYP', symbol: 'ل.س' },
    TRY: { label: 'TRY', symbol: '₺' },
  };

  const handleCycleCurrency = () => {
    const idx = CURRENCY_ORDER.indexOf(currency);
    const nextCurr = CURRENCY_ORDER[(idx + 1) % CURRENCY_ORDER.length];
    setCurrency(nextCurr);
    setCurrencyAnimating(true);
    setTimeout(() => setCurrencyAnimating(false), 320);
  };

  const LANG_ORDER: AppLanguage[] = ['ar', 'tr', 'en'];
  const handleCycleLanguage = () => {
    const idx = LANG_ORDER.indexOf(lang);
    setLang(LANG_ORDER[(idx + 1) % LANG_ORDER.length]);
  };

  const openEditProfileModal = () => {
    if (!authUser) {
      setAuthModalMode('login');
      setAuthModalOpen(true);
      return;
    }
    setProfileNameDraft(authUser.nameAr);
    setProfileAvatarDraft(authUser.avatarUrl || '');
    setProfileModalTab('profile');
    setProfileMenuOpen(false);
    setEditProfileOpen(true);
  };

  const openResellerModal = async () => {
    if (!authUser || !authToken) {
      setAuthModalMode('login');
      setAuthModalOpen(true);
      return;
    }
    setProfileMenuOpen(false);
    setResellerFeedback(null);
    setResellerModalOpen(true);
    setResellerStatusLoading(true);
    try {
      const res = await fetch('/api/reseller/my-status', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        setResellerStatusData(await res.json());
      }
    } finally {
      setResellerStatusLoading(false);
    }
  };

  const handleApplyReseller = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) return;
    setSubmittingResellerApp(true);
    setResellerFeedback(null);
    try {
      const res = await fetch('/api/reseller/apply', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          contactHandle: resellerContactHandle.trim(),
          expectedMonthlyVolumeUsd: Number(resellerMonthlyVol) || 100,
          businessNote: resellerBusinessNote.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setResellerFeedback({ type: 'error', text: data.error || 'تعذر إرسال الطلب.' });
        return;
      }
      setResellerFeedback({ type: 'success', text: data.message });
      setResellerContactHandle('');
      setResellerBusinessNote('');
      const st = await fetch('/api/reseller/my-status', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (st.ok) setResellerStatusData(await st.json());
    } catch {
      setResellerFeedback({ type: 'error', text: 'تعذر الاتصال بالخادم حالياً.' });
    } finally {
      setSubmittingResellerApp(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileNameDraft.trim() || !authToken) return;
    try {
      const res = await fetch('/api/auth/profile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          nameAr: profileNameDraft.trim(),
          avatarUrl: profileAvatarDraft.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok && data.user) {
        setAuthUser(data.user);
        setManagedUsers((prev) =>
          prev.map((u) =>
            u.emailOrPhone.toLowerCase() === String(data.user.emailOrPhone || '').toLowerCase()
              ? { ...u, nameAr: data.user.nameAr, avatarUrl: data.user.avatarUrl }
              : u
          )
        );
        setEditProfileOpen(false);
        showToast('success', 'تم تحديث ملفك الشخصي بنجاح!');
      }
    } catch {
      showToast('error', 'تعذر تحديث الملف الشخصي.');
    }
  };

  const speedClass =
    cmsConfig.announcementSpeed === 'slow'
      ? 'marquee-slow'
      : cmsConfig.announcementSpeed === 'fast'
      ? 'marquee-fast'
      : 'marquee-normal';

  const hasTelegramLink = Boolean(cmsConfig.supportTelegram && cmsConfig.supportTelegram.trim());
  const hasWhatsappLink = Boolean(cmsConfig.supportWhatsapp && cmsConfig.supportWhatsapp.trim());
  const translatedAnnouncement = useAutoTranslate(cmsConfig.announcementText, lang);
  const translatedMaintenanceMessage = useAutoTranslate(cmsConfig.maintenanceMessage, lang);
  const rawResolvedLogo = (cmsConfig.siteLogoUrl || './pwa-192x192.png?v=8').trim() || './pwa-192x192.png?v=8';
  const resolvedLogoUrl = rawResolvedLogo.startsWith('/pwa-') ? `.${rawResolvedLogo}` : rawResolvedLogo;
  const resolvedAppShortName = (cmsConfig.appShortName || cmsConfig.platformName || 'alisim').trim();

  return (
    <div className="app-shell-bg min-h-screen flex flex-col bg-[#06080E] text-slate-100 pb-20 lg:pb-10">
      {/* Motion-Graphics Brand Launch Splash Screen */}
      {showLaunchSplash && (
        <AppSplashScreen
          lang={lang}
          themeMode={themeMode}
          brandName={cmsConfig.platformName || 'alisim'}
          isAppReady={
            authBootChecked &&
            !loadingBootstrap &&
            (!loadingSmsCatalog || smsServices.length > 0 || countries.length > 0)
          }
          onFinish={() => setShowLaunchSplash(false)}
        />
      )}
      {/* Directional Announcement Bar (AR: left→right, TR/EN: right→left) */}
      {cmsConfig.announcementEnabled && cmsConfig.announcementText && (
        <div
          className="marquee-wrapper overflow-hidden bg-gradient-to-l from-indigo-950/95 via-[#0B132B] to-cyan-950/95 border-b border-cyan-500/25 h-9 flex items-center relative"
          dir="ltr"
        >
          <div
            key={getDirForLang(lang)}
            className={`marquee-track ${
              getDirForLang(lang) === 'ltr' ? 'marquee-ltr' : ''
            } ${speedClass} ${
              cmsConfig.announcementPaused ? 'marquee-paused' : ''
            } gap-3 px-4 text-xs text-cyan-200 font-bold`}
            dir={getDirForLang(lang)}
          >
            <Megaphone className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span>{translatedAnnouncement}</span>
          </div>
        </div>
      )}

      {/* PWA Offline Indicator */}
      <OfflineIndicator lang={lang} />

      {/* Structured Top Header — Clean App Bar (No Brand Logo in Header) */}
      <header className="app-header-bar android-app-bar sticky top-0 z-40 h-14 sm:h-16 bg-[#06080E]/95 backdrop-blur-xl border-b border-white/10">
        <div className="max-w-[1440px] w-full mx-auto h-full px-2.5 sm:px-6 flex items-center justify-between gap-2 xl:gap-4 min-w-0">
        {/* Zone 1: User Profile Menu (or Login) */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="relative shrink-0" ref={profileMenuRef}>
          {authUser ? (
            <>
              <button
                type="button"
                onClick={() => setProfileMenuOpen((v) => !v)}
                className="flex items-center gap-1.5 sm:gap-2 p-1 sm:pr-1.5 sm:pl-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 transition-all cursor-pointer active:scale-95"
              >
                <div className="relative shrink-0">
                  {authUser.avatarUrl ? (
                    <img
                      src={authUser.avatarUrl}
                      alt={authUser.nameAr}
                      className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg object-cover border border-cyan-400/50"
                    />
                  ) : (
                    <div
                      className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg font-black text-xs sm:text-sm flex items-center justify-center ${
                        isAdmin
                          ? 'bg-gradient-to-br from-amber-400 to-orange-500 text-slate-950'
                          : isModerator
                          ? 'bg-gradient-to-br from-emerald-400 to-teal-500 text-slate-950'
                          : isReseller
                          ? 'bg-gradient-to-br from-purple-500 to-amber-400 text-white'
                          : 'bg-gradient-to-br from-indigo-500 to-cyan-500 text-white'
                      }`}
                    >
                      {isAdmin ? (
                        <Crown className="w-4 h-4" />
                      ) : isModerator ? (
                        <ShieldCheck className="w-4 h-4" />
                      ) : isReseller ? (
                        <Award className="w-4 h-4" />
                      ) : (
                        authUser.nameAr.trim().charAt(0)
                      )}
                    </div>
                  )}
                  <span className="absolute -bottom-0.5 -left-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-[#06080E]" />
                </div>

                <div className="hidden sm:block lg:hidden xl:block text-start min-w-0 max-w-[125px] 2xl:max-w-[160px]">
                  <div className="text-xs font-extrabold text-white truncate leading-tight flex items-center gap-1">
                    <span className="truncate">{authUser.nameAr}</span>
                    {isReseller && <Award className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                  </div>
                  <div
                    className={`text-[10px] font-bold truncate ${
                      isAdmin
                        ? 'text-amber-400'
                        : isModerator
                        ? 'text-emerald-400'
                        : isReseller
                        ? 'text-purple-300'
                        : 'text-cyan-400'
                    }`}
                  >
                    {isAdmin
                      ? t(lang, 'role_admin')
                      : isModerator
                      ? t(lang, 'role_moderator')
                      : isReseller
                      ? lang === 'tr'
                        ? `Onaylı Bayi (-${authUser.resellerDiscountPercent || 8}%)`
                        : lang === 'en'
                        ? `Verified Reseller (-${authUser.resellerDiscountPercent || 8}%)`
                        : `بائع معتمد (-${authUser.resellerDiscountPercent || 8}%)`
                      : t(lang, 'role_user')}
                  </div>
                </div>

                <ChevronDown
                  className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                    profileMenuOpen ? 'rotate-180 text-cyan-400' : ''
                  }`}
                />
              </button>

              {profileMenuOpen && (
                <div
                  className={`absolute ${
                    lang === 'ar' ? 'right-0' : 'left-0'
                  } top-full mt-2 w-64 dropdown-solid rounded-2xl p-2 shadow-2xl border border-cyan-500/35 z-50 space-y-1`}
                >
                  <div className="px-3 py-2 border-b border-white/10">
                    <div className="text-xs font-black text-white flex items-center gap-1.5 flex-wrap">
                      <span className="truncate">{authUser.nameAr}</span>
                      {isReseller && (
                        <span className="px-1.5 py-0.5 rounded bg-purple-500/25 border border-purple-400/40 text-purple-200 text-[9px] font-extrabold inline-flex items-center gap-0.5">
                          <Award className="w-2.5 h-2.5 text-amber-300" />
                          <span>
                            {lang === 'tr'
                              ? 'Bayi'
                              : lang === 'en'
                              ? 'Reseller'
                              : 'بائع معتمد'}
                          </span>
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] font-mono text-slate-400 truncate" dir="ltr">
                      {authUser.emailOrPhone}
                    </div>
                  </div>

                  {/* Language Picker Row */}
                  <div className="px-2.5 py-2 rounded-xl bg-white/5 space-y-1.5">
                    <div className="text-[10px] font-bold text-slate-400 flex items-center gap-1.5">
                      <Languages className="w-3.5 h-3.5 text-cyan-400" />
                      <span>{t(lang, 'language_label')}</span>
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {LANG_ORDER.map((l) => (
                        <button
                          key={l}
                          type="button"
                          onClick={() => setLang(l)}
                          className={`py-1 rounded-lg text-[10px] font-extrabold cursor-pointer transition-colors ${
                            lang === l
                              ? 'bg-indigo-600 text-white btn-solid-white'
                              : 'bg-white/5 text-slate-300 hover:bg-white/10'
                          }`}
                        >
                          {LANGUAGE_META[l].nativeLabel}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={openEditProfileModal}
                    className="w-full px-3 py-2 rounded-xl hover:bg-white/10 text-xs font-bold text-slate-200 flex items-center gap-2.5 cursor-pointer"
                  >
                    <UserCog className="w-4 h-4 text-cyan-400" />
                    <span>{t(lang, 'edit_profile')}</span>
                  </button>

                  {!isStaff && (
                    <button
                      type="button"
                      onClick={openResellerModal}
                      className="w-full px-3 py-2 rounded-xl hover:bg-purple-500/15 text-xs font-bold text-purple-300 flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="flex items-center gap-2.5">
                        <Store className="w-4 h-4 text-purple-400" />
                        <span>
                          {lang === 'tr'
                            ? 'Bayi / Dağıtıcı Programı'
                            : lang === 'en'
                            ? 'Reseller Program'
                            : 'برنامج البائعين والموزعين'}
                        </span>
                      </span>
                      {isReseller && (
                        <span className="px-1.5 py-0.5 rounded bg-purple-500/25 text-amber-300 font-mono text-[9px] font-black">
                          -{authUser.resellerDiscountPercent || 8}%
                        </span>
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setThemeMode((m) => (m === 'dark' ? 'light' : 'dark'))}
                    className="w-full px-3 py-2 rounded-xl hover:bg-white/10 text-xs font-bold text-slate-200 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      {themeMode === 'dark' ? (
                        <Sun className="w-4 h-4 text-amber-400" />
                      ) : (
                        <Moon className="w-4 h-4 text-indigo-400" />
                      )}
                      <span>
                        {themeMode === 'dark' ? t(lang, 'light_mode') : t(lang, 'dark_mode')}
                      </span>
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-white/10 text-[10px] font-mono text-cyan-300">
                      {themeMode === 'dark' ? 'DARK' : 'LIGHT'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      setGuidesInitialTab('sms');
                      setGuidesModalOpen(true);
                    }}
                    className="w-full px-3 py-2 rounded-xl hover:bg-white/10 text-xs font-bold text-slate-200 flex items-center gap-2.5 cursor-pointer"
                  >
                    <BookOpen className="w-4 h-4 text-emerald-400" />
                    <span>{t(lang, 'guides_disclaimer')}</span>
                  </button>

                  {authToken && cmsConfig.supportChatEnabled !== false && (
                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        setSupportChatOpen(true);
                      }}
                      className="w-full px-3 py-2 rounded-xl hover:bg-white/10 text-xs font-bold text-cyan-300 flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="flex items-center gap-2.5">
                        <Headphones className="w-4 h-4 text-cyan-400" />
                        <span>
                          {isStaff
                            ? lang === 'ar'
                              ? 'مركز تحكم الدعم الفني'
                              : lang === 'tr'
                              ? 'Destek Yönetim Merkezi'
                              : 'Support Control Desk'
                            : lang === 'ar'
                            ? 'الدعم الفني المباشر'
                            : lang === 'tr'
                            ? 'Canlı Destek'
                            : 'Live Support'}
                        </span>
                      </span>
                      {supportUnreadCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white font-mono tabular-nums text-[10px] font-black btn-solid-white">
                          {supportUnreadCount > 99 ? '99+' : supportUnreadCount}
                        </span>
                      )}
                    </button>
                  )}

                  {isStaff && (
                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        setActiveSection('admin');
                      }}
                      className={`w-full px-3 py-2 rounded-xl hover:bg-white/10 text-xs font-bold flex items-center gap-2.5 cursor-pointer ${
                        isAdmin ? 'text-amber-400' : 'text-emerald-400'
                      }`}
                    >
                      {isAdmin ? (
                        <Shield className="w-4 h-4" />
                      ) : (
                        <ShieldCheck className="w-4 h-4" />
                      )}
                      <span>{isAdmin ? t(lang, 'admin_panel') : t(lang, 'moderator_panel')}</span>
                    </button>
                  )}

                  <div className="pt-1 border-t border-white/10">
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="w-full px-3 py-2 rounded-xl hover:bg-rose-500/15 text-xs font-extrabold text-rose-400 flex items-center gap-2.5 cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>{t(lang, 'logout')}</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setAuthModalMode('login');
                  setAuthModalOpen(true);
                }}
                className="px-2.5 sm:px-3.5 py-2 rounded-xl bg-gradient-to-l from-indigo-600 to-cyan-600 hover:from-indigo-500 hover:to-cyan-500 text-white text-[11px] sm:text-xs font-extrabold flex items-center gap-1.5 cursor-pointer h-9 whitespace-nowrap shrink-0 btn-solid-white active:scale-95"
              >
                <LogIn className="w-3.5 h-3.5 shrink-0" />
                <span>{t(lang, 'login')}</span>
                {t(lang, 'login_account') && (
                  <span className="hidden sm:inline lg:hidden xl:inline">{t(lang, 'login_account')}</span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setThemeMode((m) => (m === 'dark' ? 'light' : 'dark'))}
                className="w-9 h-9 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 flex items-center justify-center cursor-pointer active:scale-95"
                title={themeMode === 'dark' ? t(lang, 'light_mode') : t(lang, 'dark_mode')}
              >
                {themeMode === 'dark' ? (
                  <Sun className="w-4 h-4 text-amber-400" />
                ) : (
                  <Moon className="w-4 h-4 text-indigo-400" />
                )}
              </button>
            </div>
          )}
          </div>
        </div>

        {/* Zone 2: Desktop Navigation (Admin / Moderator button for Staff; Profile button for Users) */}
        <nav className="hidden lg:flex items-center gap-0.5 xl:gap-1 p-1 rounded-xl bg-[#0A0F1C] border border-white/10 min-w-0">
          {[
            { id: 'sms', label: t(lang, 'nav_sms'), icon: MessageSquare },
            { id: 'esim', label: t(lang, 'nav_esim'), icon: Wifi },
            { id: 'digital', label: t(lang, 'nav_digital'), icon: ShoppingBag },
            { id: 'wallet', label: t(lang, 'nav_wallet_full'), icon: Wallet },
            { id: 'history', label: t(lang, 'nav_history'), icon: History },
          ].map((navItem) => {
            const Icon = navItem.icon;
            const isActive = activeSection === navItem.id;
            return (
              <button
                key={navItem.id}
                type="button"
                onClick={() => setActiveSection(navItem.id as ActiveSection)}
                className={`flex items-center gap-1.5 xl:gap-2 px-2.5 xl:px-3.5 py-2 rounded-lg text-xs font-extrabold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'bg-indigo-600 text-white btn-solid-white'
                    : 'text-slate-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{navItem.label}</span>
              </button>
            );
          })}

          {isStaff ? (
            <button
              type="button"
              onClick={() => setActiveSection('admin')}
              className={`flex items-center gap-1.5 xl:gap-2 px-2.5 xl:px-3.5 py-2 rounded-lg text-xs font-extrabold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                activeSection === 'admin'
                  ? isAdmin
                    ? 'bg-amber-600 text-white btn-solid-white'
                    : 'bg-emerald-600 text-white btn-solid-white'
                  : isAdmin
                  ? 'text-amber-400 hover:bg-white/5'
                  : 'text-emerald-400 hover:bg-white/5'
              }`}
            >
              {isAdmin ? (
                <Shield className="w-4 h-4 shrink-0" />
              ) : (
                <ShieldCheck className="w-4 h-4 shrink-0" />
              )}
              <span>{isAdmin ? t(lang, 'nav_admin') : t(lang, 'nav_moderator')}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={openEditProfileModal}
              className="flex items-center gap-1.5 xl:gap-2 px-2.5 xl:px-3.5 py-2 rounded-lg text-xs font-extrabold text-slate-400 hover:text-white hover:bg-white/5 transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              <User className="w-4 h-4 shrink-0" />
              <span>{t(lang, 'nav_profile_full')}</span>
            </button>
          )}
        </nav>

        {/* Zone 3: Language Switcher + Compact Wallet/Currency Capsule + Notification Bell + PWA Install */}
        <div className="flex items-center gap-1.5 xl:gap-2 shrink-0">
          {/* Compact Trilingual Language Switcher (AR / TR / EN) */}
          <button
            type="button"
            onClick={handleCycleLanguage}
            className="h-9 px-2 sm:px-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] sm:text-[11px] font-black text-cyan-300 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer active:scale-95"
            title={`${t(lang, 'language_label')}: ${LANGUAGE_META[lang].nativeLabel}`}
          >
            <Languages className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span className="font-mono">{LANGUAGE_META[lang].shortLabel}</span>
          </button>

          {/* Merged Wallet Balance + Currency Switcher Capsule */}
          <div className="flex items-center h-9 rounded-xl bg-[#0A0F1C] border border-cyan-400/35 overflow-hidden shadow-xs shrink-0">
            <button
              type="button"
              onClick={() => setActiveSection('wallet')}
              className="h-full px-2 sm:px-2.5 flex items-center gap-1 hover:bg-indigo-500/20 text-[11px] sm:text-xs font-extrabold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title={t(lang, 'wallet_balance')}
            >
              <Wallet className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <span className="font-mono tabular-nums text-white whitespace-nowrap max-w-[110px] xl:max-w-[130px] truncate">
                {formatCurrencyAmount(walletUsd, currency, exchangeRates)}
              </span>
            </button>

            <span className="w-px h-5 bg-white/15 shrink-0" />

            <button
              type="button"
              onClick={handleCycleCurrency}
              className={`h-full px-1.5 sm:px-2 flex items-center gap-1 bg-indigo-500/15 hover:bg-cyan-500/25 text-[10px] sm:text-[11px] font-black text-cyan-300 whitespace-nowrap shrink-0 transition-transform cursor-pointer ${
                currencyAnimating ? 'scale-95' : ''
              }`}
              title="USD / USDT / SYP / TRY"
            >
              <Coins className="w-3 h-3 text-cyan-400 hidden xl:block shrink-0" />
              <span className="font-mono">{CURRENCY_BADGE[currency].label}</span>
            </button>
          </div>

          {/* Support Chat / Admin Control Desk Button with Live Unread Alert Badge */}
          {authUser && authToken && cmsConfig.supportChatEnabled !== false && (
            <button
              type="button"
              onClick={() => setSupportChatOpen((v) => !v)}
              className={`relative w-9 h-9 rounded-xl border flex items-center justify-center transition-all cursor-pointer ${
                supportChatOpen
                  ? isStaff
                    ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                    : 'bg-cyan-500/20 border-cyan-400 text-cyan-300'
                  : supportUnreadCount > 0
                  ? 'bg-rose-500/15 border-rose-400/70 text-rose-300 shadow-xs'
                  : 'bg-white/5 hover:bg-white/10 border-white/10 text-slate-200 hover:text-cyan-400'
              }`}
              title={
                supportUnreadCount > 0
                  ? isStaff
                    ? `مركز تحكم الدعم الفني (${supportUnreadCount} رسالة غير مقروءة)`
                    : `الدعم الفني المباشر (${supportUnreadCount} رد جديد)`
                  : isStaff
                  ? 'مركز تحكم الدعم الفني'
                  : lang === 'ar'
                  ? 'الدعم الفني المباشر'
                  : lang === 'tr'
                  ? 'Canlı Destek'
                  : 'Live Support'
              }
              aria-label="Support Chat"
            >
              <Headphones className="w-4 h-4" />
              {supportUnreadCount > 0 && (
                <>
                  <span className="absolute -top-1.5 -left-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white font-mono tabular-nums text-[10px] font-black flex items-center justify-center shadow-sm ring-2 ring-slate-950 btn-solid-white">
                    {supportUnreadCount > 99 ? '99+' : supportUnreadCount}
                  </span>
                  <span className="absolute -top-1.5 -left-1.5 w-[18px] h-[18px] rounded-full bg-rose-400/60 animate-ping pointer-events-none" />
                </>
              )}
            </button>
          )}

          {/* Notification Bell with Sound, Web Push & Unread Badge (Logged-In Users Only) */}
          {authUser && authToken && (
            <NotificationBellMenu
              lang={lang}
              authToken={authToken}
              platformLogoUrl={resolvedLogoUrl}
              platformName={resolvedAppShortName}
              notifications={notifications}
              isMuted={isNotifMuted}
              onToggleMute={handleToggleNotifMute}
              onMarkAllRead={() => {
                setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
                fetch('/api/notifications/read', {
                  method: 'PATCH',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${authToken}`,
                  },
                  body: JSON.stringify({ all: true }),
                }).catch(() => {});
              }}
              onMarkOneRead={(id) => {
                setNotifications((prev) =>
                  prev.map((n) => (n.id === id ? { ...n, isRead: true } : n))
                );
                fetch('/api/notifications/read', {
                  method: 'PATCH',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${authToken}`,
                  },
                  body: JSON.stringify({ id }),
                }).catch(() => {});
              }}
              onClearAll={() => {
                setNotifications([]);
                fetch('/api/notifications', {
                  method: 'DELETE',
                  headers: { Authorization: `Bearer ${authToken}` },
                }).catch(() => {});
              }}
            />
          )}

          <PWAInstallModalAndButton
            lang={lang}
            platformName={resolvedAppShortName}
            platformLogoUrl={resolvedLogoUrl}
          />
        </div>
        </div>
      </header>

      {/* Edit Profile & Account Security (2FA / Email Verification) Modal */}
      {editProfileOpen && authUser && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="cyber-glass rounded-2xl p-5 max-w-md w-full space-y-4 border border-cyan-500/40 shadow-2xl my-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <h3 className="text-sm font-black text-white flex items-center gap-2">
                <UserCog className="w-4 h-4 text-cyan-400" />
                <span>
                  {profileModalTab === 'security'
                    ? 'الأمان والتحقق (2FA والبريد)'
                    : t(lang, 'edit_profile')}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setEditProfileOpen(false)}
                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Profile vs Security Tab Switcher */}
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#070A12] border border-white/10">
              <button
                type="button"
                onClick={() => setProfileModalTab('profile')}
                className={`py-2 rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                  profileModalTab === 'profile'
                    ? 'bg-gradient-to-l from-indigo-600 to-cyan-600 text-white btn-solid-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <UserCog className="w-3.5 h-3.5" />
                <span>البيانات الشخصية</span>
              </button>
              <button
                type="button"
                onClick={() => setProfileModalTab('security')}
                className={`py-2 rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                  profileModalTab === 'security'
                    ? 'bg-gradient-to-l from-indigo-600 to-cyan-600 text-white btn-solid-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>الأمان و 2FA</span>
                {(!authUser.emailVerified || !authUser.twoFactorEnabled) && (
                  <span className="w-2 h-2 rounded-full bg-amber-400" />
                )}
              </button>
            </div>

            {profileModalTab === 'profile' ? (
              <form onSubmit={handleSaveProfile} className="space-y-4">
                <div className="space-y-3">
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">
                      {lang === 'ar'
                        ? 'الاسم الظاهر'
                        : lang === 'tr'
                        ? 'Görünen Ad'
                        : 'Display Name'}
                    </label>
                    <input
                      type="text"
                      required
                      value={profileNameDraft}
                      onChange={(e) => setProfileNameDraft(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] text-slate-400">
                        {lang === 'ar'
                          ? 'البريد الإلكتروني'
                          : lang === 'tr'
                          ? 'E-posta Adresi'
                          : 'Email Address'}
                      </label>
                      <button
                        type="button"
                        onClick={() => setProfileModalTab('security')}
                        className={`text-[10px] font-bold cursor-pointer ${
                          authUser.emailVerified ? 'text-emerald-400' : 'text-amber-300 hover:underline'
                        }`}
                      >
                        {authUser.emailVerified ? 'موثّق ✓' : 'تأكيد البريد الآن ←'}
                      </button>
                    </div>
                    <input
                      type="text"
                      disabled
                      value={authUser.emailOrPhone}
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-slate-400 opacity-70"
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">
                      {lang === 'ar'
                        ? 'رابط الصورة الشخصية (اختياري)'
                        : lang === 'tr'
                        ? 'Profil Resmi URL (isteğe bağlı)'
                        : 'Avatar Image URL (optional)'}
                    </label>
                    <input
                      type="url"
                      value={profileAvatarDraft}
                      onChange={(e) => setProfileAvatarDraft(e.target.value)}
                      placeholder="https://..."
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                      dir="ltr"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditProfileOpen(false)}
                    className="px-4 py-2 rounded-xl bg-white/5 text-xs font-bold text-slate-300 cursor-pointer"
                  >
                    {lang === 'ar' ? 'إلغاء' : lang === 'tr' ? 'İptal' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 rounded-xl bg-gradient-to-l from-indigo-600 to-cyan-600 text-white text-xs font-extrabold cursor-pointer btn-solid-white"
                  >
                    {lang === 'ar' ? 'حفظ التغييرات' : lang === 'tr' ? 'Değişiklikleri Kaydet' : 'Save Changes'}
                  </button>
                </div>
              </form>
            ) : (
              authToken && (
                <AccountSecurityPanel
                  lang={lang}
                  authToken={authToken}
                  user={authUser}
                  onSecurityUpdated={(patch) => {
                    setAuthUser((prev) => (prev ? { ...prev, ...patch } : prev));
                  }}
                  onNotify={(type, msg) => showToast(type === 'error' ? 'error' : 'success', msg)}
                />
              )
            )}
          </div>
        </div>
      )}

      {/* Reseller / Distributor Program & Application Modal */}
      {resellerModalOpen && authUser && (
        <div
          onClick={() => setResellerModalOpen(false)}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="cyber-glass rounded-2xl p-5 max-w-lg w-full space-y-4 border border-purple-500/40 shadow-2xl my-6"
          >
            <div className="flex items-center justify-between pb-2.5 border-b border-white/10">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-purple-600 to-amber-500 text-white flex items-center justify-center">
                  <Store className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-white">
                    {lang === 'tr'
                      ? 'Onaylı Bayi ve Dağıtıcı Programı'
                      : lang === 'en'
                      ? 'Verified Reseller & Distributor Program'
                      : 'برنامج البائعين والموزعين المعتمدين'}
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    {lang === 'tr'
                      ? 'Toptan indirimli SMS & eSIM fiyatları ve onaylı bayi rozeti'
                      : lang === 'en'
                      ? 'Wholesale discounts on SMS & eSIM plus a verified badge'
                      : 'أسعار جملة مخفضة لأرقام SMS وشرائح eSIM مع شارة بائع معتمد'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setResellerModalOpen(false)}
                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {resellerStatusLoading ? (
              <div className="py-10 text-center text-xs text-slate-400">جاري تحميل بيانات البرنامج...</div>
            ) : (
              <div className="space-y-4">
                {resellerStatusData?.config && (
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="p-3 rounded-xl bg-[#070A12] border border-white/10">
                      <div className="text-[10px] text-slate-400">خصم الفئة الفضية</div>
                      <div className="text-base font-black font-mono text-cyan-300">
                        -{resellerStatusData.config.silverDiscountPercent}%
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-[#070A12] border border-amber-500/30">
                      <div className="text-[10px] text-slate-400">خصم الفئة الذهبية</div>
                      <div className="text-base font-black font-mono text-amber-400">
                        -{resellerStatusData.config.goldDiscountPercent}%
                      </div>
                    </div>
                  </div>
                )}

                {resellerStatusData?.config && (
                  <div className="p-3.5 rounded-xl bg-purple-500/10 border border-purple-400/30 space-y-1.5 text-xs text-slate-200">
                    <div className="font-black text-purple-200 mb-1">شروط الانضمام والاحتفاظ بعضوية البائع:</div>
                    <div>• الحد الأدنى للإيداع/الرصيد التشغيلي: <strong className="font-mono text-white">${resellerStatusData.config.minDepositUsd} USD</strong></div>
                    <div>• هدف المسحوبات الشهرية: <strong className="font-mono text-white">${resellerStatusData.config.minMonthlySpendUsd} USD / شهرياً</strong></div>
                    <div>• سجل أمان نظيف وخالي من محاولات الاحتيال أو الإلغاء العشوائي</div>
                    <div>• رقم واتساب أو معرف تيليجرام موثّق للتواصل السريع مع الإدارة</div>
                  </div>
                )}

                {isReseller ? (
                  <div className="p-4 rounded-xl bg-emerald-500/15 border border-emerald-400/40 text-center space-y-1.5">
                    <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-purple-600/30 border border-purple-400/40 text-amber-300 text-xs font-black">
                      <Award className="w-4 h-4" />
                      <span>
                        حسابك مفعّل كبائع معتمد ({authUser.resellerTier === 'GOLD' ? 'ذهبي' : 'فضي'})
                      </span>
                    </div>
                    <p className="text-xs text-emerald-200">
                      يتم تطبيق خصم <strong className="font-mono">{authUser.resellerDiscountPercent || 8}%</strong> تلقائياً على جميع أسعار الأرقام وباقات eSIM المعروضة لك.
                    </p>
                  </div>
                ) : resellerStatusData?.latestApplication?.status === 'PENDING' ? (
                  <div className="p-4 rounded-xl bg-amber-500/15 border border-amber-400/40 text-xs text-amber-200 font-bold text-center">
                    طلب انضمامك قيد المراجعة حالياً من قِبل المدير العام. سيتم إشعارك فور التفعيل!
                  </div>
                ) : (
                  <form onSubmit={handleApplyReseller} className="space-y-3">
                    {resellerStatusData?.latestApplication?.status === 'REJECTED' && (
                      <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/35 text-rose-300 text-[11px] font-bold">
                        تم رفض طلبك السابق: {resellerStatusData.latestApplication.rejectionReason}. يمكنك التقديم مجدداً بعد استيفاء الشروط.
                      </div>
                    )}
                    <div>
                      <label className="text-[11px] text-slate-300 font-bold block mb-1">
                        رقم واتساب أو معرف تيليجرام للتواصل *
                      </label>
                      <input
                        type="text"
                        required
                        value={resellerContactHandle}
                        onChange={(e) => setResellerContactHandle(e.target.value)}
                        placeholder="@username أو +963..."
                        dir="ltr"
                        className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-300 font-bold block mb-1">
                        حجم المبيعات الشهري المتوقع (بالدولار $)
                      </label>
                      <input
                        type="number"
                        min={10}
                        value={resellerMonthlyVol}
                        onChange={(e) => setResellerMonthlyVol(e.target.value)}
                        dir="ltr"
                        className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-300 font-bold block mb-1">
                        نبذة عن متجرك أو قناتك (اختياري)
                      </label>
                      <textarea
                        rows={2}
                        value={resellerBusinessNote}
                        onChange={(e) => setResellerBusinessNote(e.target.value)}
                        placeholder="مثال: لدي محل اتصالات / قناة تيليجرام لبيع أرقام التفعيل..."
                        className="w-full px-3 py-2 text-xs rounded-xl bg-[#070A12] border border-white/10 text-white"
                      />
                    </div>

                    {resellerFeedback && (
                      <div
                        className={`p-2.5 rounded-xl border text-xs font-bold ${
                          resellerFeedback.type === 'success'
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                            : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                        }`}
                      >
                        {resellerFeedback.text}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={submittingResellerApp}
                      className="w-full py-2.5 rounded-xl bg-gradient-to-l from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50 btn-solid-white"
                    >
                      {submittingResellerApp ? 'جاري إرسال الطلب...' : 'إرسال طلب الانضمام كبائع معتمد'}
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-20 lg:bottom-6 left-4 right-4 md:left-6 md:right-auto md:max-w-md z-50">
          <div
            className={`p-3.5 rounded-xl shadow-2xl border flex items-center gap-2.5 text-xs font-extrabold ${
              toast.type === 'success'
                ? 'bg-emerald-600 text-white border-emerald-400'
                : 'bg-rose-600 text-white border-rose-400'
            }`}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{toast.message}</span>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 pt-4 space-y-4">
        {/* Admin-Controlled 3D Hero Slider */}
        <HeroSlider
          lang={lang}
          slides={cmsConfig.heroSlides || []}
          autoPlay={cmsConfig.sliderAutoPlay !== false}
          autoPlayMs={cmsConfig.sliderAutoPlayMs || 5500}
          transitionStyle={cmsConfig.sliderTransitionStyle || 'cube3d'}
          onQuickNavigate={(sec) => setActiveSection(sec)}
        />

        {cmsConfig.maintenanceMode && activeSection !== 'admin' ? (
          <div className="cyber-glass rounded-2xl p-8 text-center max-w-xl mx-auto my-8 space-y-4 border border-amber-500/40">
            <div className="w-14 h-14 rounded-2xl bg-amber-500/20 text-amber-400 flex items-center justify-center mx-auto">
              <ShieldAlert className="w-8 h-8" />
            </div>
            <h2 className="text-lg font-black text-white">{t(lang, 'maintenance_title')}</h2>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              {translatedMaintenanceMessage}
            </p>
            {isStaff && (
              <button
                type="button"
                onClick={() => setActiveSection('admin')}
                className="px-5 py-2.5 rounded-xl bg-gradient-to-l from-indigo-600 to-cyan-600 text-white text-xs font-extrabold cursor-pointer btn-solid-white"
              >
                {t(lang, 'enter_admin')}
              </button>
            )}
          </div>
        ) : (
          <>
            {activeSection === 'sms' && (
              <SmsWorkspace
                lang={lang}
                countries={countries}
                selectedCountryId={selectedCountryId}
                onSelectCountry={setSelectedCountryId}
                services={smsServices}
                sourceMode={smsSourceMode}
                loadingCountries={loadingBootstrap}
                loadingCatalog={loadingSmsCatalog}
                onRefreshCatalog={() => fetchSmsCatalog(selectedCountryId, true)}
                currency={currency}
                rates={exchangeRates}
                globalSmsMarkupPercent={settings.smsMarkupPercent}
                pricingOverrides={pricingOverrides}
                pinnedCountries={pinnedCountries}
                onTogglePinCountry={togglePinCountry}
                pinnedServices={pinnedServices}
                onTogglePinService={togglePinService}
                activeLiveOtpCount={authUser && authToken ? activeLiveOtpCount : 0}
                onOpenOtpModal={() => setOtpModalOpen(true)}
                onBuyNumber={handleBuySmsNumber}
                buyingCode={buyingServiceCode}
                activeSmsOrders={authUser && authToken ? activeSmsOrders : []}
                onSmsOrderAction={handleSmsOrderAction}
                onBuyAgainFromOrder={handleBuyAgainFromOrder}
                buyingAgainOrderId={buyAgainModal.isOpen ? buyAgainModal.sourceOrderId : null}
                onSyncActiveFromGrizzly={handleSyncActiveFromGrizzly}
                onOpenGuides={() => {
                  setGuidesInitialTab('sms');
                  setGuidesModalOpen(true);
                }}
              />
            )}

            {activeSection === 'esim' && (
              <ESimWorkspace
                lang={lang}
                plans={esimPlans}
                customAdminPlans={customESimPlans}
                totalPlans={totalESimPlans}
                esimSource={esimSource}
                loadingESim={loadingESim}
                selectedCountryFilter={esimCountryFilter}
                onChangeCountryFilter={setEsimCountryFilter}
                selectedValidityFilter={esimValidityFilter}
                onChangeValidityFilter={setEsimValidityFilter}
                activeESims={activeESimOrders}
                currency={currency}
                rates={exchangeRates}
                globalESimMarkupPercent={settings.esimMarkupPercent}
                onBuyESim={handleBuyESim}
                buyingPlanId={buyingPlanId}
              />
            )}

            {activeSection === 'digital' && (
              <DigitalStoreWorkspace
                lang={lang}
                products={digitalProducts}
                customSections={digitalCustomSections}
                loading={loadingDigitalCatalog}
                storeConfig={digitalStoreConfig}
                activeOrders={authUser && authToken ? activeDigitalOrders : []}
                walletUsd={walletUsd}
                currency={currency}
                rates={exchangeRates}
                isAuthenticated={Boolean(authUser && authToken)}
                onRefreshCatalog={fetchDigitalCatalog}
                onBuyProduct={handleBuyDigitalProduct}
                onRequireAuth={() => setAuthModalOpen(true)}
                onOpenWallet={() => setActiveSection('wallet')}
                onOpenHistory={() => setActiveSection('history')}
              />
            )}

            {activeSection === 'wallet' && (
              <WalletWorkspace
                lang={lang}
                authToken={authToken}
                authUser={authUser}
                walletUsd={walletUsd}
                currency={currency}
                rates={exchangeRates}
                settings={settings}
                paymentGateways={paymentGateways}
                topUpRequests={topUpRequests}
                paymentHistory={paymentHistory}
                onSubmitTopUpRequest={handleSubmitTopUpRequest}
                onKycUpdated={(status: KycStatus, rejectionReason?: string | null) => {
                  setAuthUser((prev) =>
                    prev
                      ? { ...prev, kycStatus: status, kycRejectionReason: rejectionReason ?? null }
                      : prev
                  );
                }}
                onShamCashAutoCredited={(matchedReq: TopUpOrderRequest, newBal: number) => {
                  updateCurrentUserWallet(newBal);
                  setTopUpRequests((prev) =>
                    prev.map((r) => (r.id === matchedReq.id ? matchedReq : r))
                  );
                  pushNotification(
                    'wallet',
                    `تم شحن رصيدك عبر شام كاش (+$${matchedReq.equivalentUsd.toFixed(2)})`,
                    `تمت مطابقة حوالتك #${matchedReq.referenceId} تلقائياً وإضافة الرصيد لمحفظتك فوراً.`,
                    'otp'
                  );
                  showToast(
                    'success',
                    `تم التحقق التلقائي من حوالة شام كاش وإضافة $${matchedReq.equivalentUsd.toFixed(2)} إلى محفظتك!`
                  );
                }}
                onInvoicePaid={({ transaction, walletUsd: newBal, message, pendingReview }) => {
                  if (!pendingReview) {
                    updateCurrentUserWallet(newBal);
                    setPaymentHistory((prev) => [transaction, ...prev]);
                    pushNotification(
                      'wallet',
                      `تم شحن رصيدك عبر ${transaction.gatewayLabelAr}`,
                      `تمت إضافة $${transaction.creditedUsd.toFixed(2)} إلى محفظتك فوراً (عملية #${transaction.referenceId}).`,
                      'otp'
                    );
                    appendActivityLog({
                      type: 'TOPUP_APPROVE',
                      titleAr: `شحن فوري مؤكد عبر ${transaction.gatewayLabelAr}`,
                      detailsAr: `رقم العملية #${transaction.referenceId} · تمت إضافة $${transaction.creditedUsd.toFixed(2)}`,
                      amountUsd: transaction.creditedUsd,
                    });
                  } else {
                    fetchBootstrap();
                    pushNotification(
                      'wallet',
                      `تم إرسال طلب شحن (${transaction.gatewayLabelAr})`,
                      `رقم العملية #${transaction.referenceId} بانتظار المراجعة السريعة.`,
                      'success'
                    );
                  }
                  showToast('success', message);
                }}
                onRedeemVoucher={handleRedeemVoucher}
                onRequireAuth={() => setAuthModalOpen(true)}
                transferMemoTag={authUser?.transferMemoTag}
              />
            )}

            {activeSection === 'history' && (
              <OrdersHistoryWorkspace
                lang={lang}
                smsOrders={activeSmsOrders}
                esimOrders={activeESimOrders}
                digitalOrders={activeDigitalOrders}
                paymentHistory={paymentHistory}
                topUpRequests={topUpRequests}
                currency={currency}
                rates={exchangeRates}
                onOpenOtpModal={() => setOtpModalOpen(true)}
                onSmsOrderAction={handleSmsOrderAction}
                onBuyAgain={handleBuyAgainFromOrder}
                buyingAgainOrderId={buyAgainModal.isOpen ? buyAgainModal.sourceOrderId : null}
              />
            )}

            {activeSection === 'admin' && isStaff && authToken && authUser && (
              <AdminWorkspace
                authToken={authToken}
                userRole={authUser.role as 'ADMIN' | 'MODERATOR'}
                settings={settings}
                onSaveSettings={handleSaveAdminSettings}
                onSyncSyriaTodayRates={handleSyncSyriaTodayRates}
                countries={countries}
                services={smsServices}
                pricingOverrides={pricingOverrides}
                onUpdatePricingOverrides={setPricingOverrides}
                paymentGateways={paymentGateways}
                onUpdatePaymentGateways={setPaymentGateways}
                topUpRequests={topUpRequests}
                onProcessTopUpRequest={handleProcessTopUpRequest}
                managedUsers={managedUsers}
                onUpdateManagedUsers={setManagedUsers}
                onAdjustUserWallet={handleAdjustUserWallet}
                customESimPlans={customESimPlans}
                onUpdateCustomESimPlans={setCustomESimPlans}
                lpaInventory={lpaInventory}
                onUpdateLpaInventory={setLpaInventory}
                activeSmsOrders={activeSmsOrders}
                activeESimOrders={activeESimOrders}
                onAdminCancelOrder={handleAdminCancelOrder}
                onAdminFulfillESimOrder={handleAdminFulfillESimOrder}
                onAdminCompleteSmsOrder={(id) => {
                  const ord = activeSmsOrders.find((o) => o.id === id);
                  handleSmsOrderAction(id, 'COMPLETE_6');
                  logStaffAuditEvent(
                    'ORDER_COMPLETE',
                    `إنهاء رقم SMS ${ord?.phoneNumber || id}`,
                    ord?.priceUsd
                  );
                }}
                cmsConfig={cmsConfig}
                onUpdateCmsConfig={setCmsConfig}
                activityLogs={activityLogs}
                supabaseConfig={supabaseConfig}
                onUpdateSupabaseConfig={setSupabaseConfig}
                onTriggerFullSupabaseSync={(gatewaysOverride) =>
                  handleSyncWithSupabase(false, gatewaysOverride)
                }
                syncingSupabase={syncingSupabase}
                onExportBackup={handleExportFullBackup}
                onImportBackup={handleImportFullBackup}
                onRefreshBootstrap={fetchBootstrap}
              />
            )}
          </>
        )}

        {/* Desktop-only Footer (Hidden completely on Mobile & Installed PWA Standalone Mode) */}
        <SiteFooter
          lang={lang}
          platformName={cmsConfig.platformName}
          platformLogoUrl={resolvedLogoUrl}
          onNavigate={(sec) => setActiveSection(sec)}
          onOpenGuides={(tab) => {
            setGuidesInitialTab(tab);
            setGuidesModalOpen(true);
          }}
        />
      </main>

      {/* Conditional Floating Social Icons — ONLY shown when links are configured in Admin */}
      {(hasTelegramLink || hasWhatsappLink) && (
        <div className="fixed bottom-20 lg:bottom-6 left-4 z-40 flex flex-col gap-2">
          {hasTelegramLink && (
            <a
              href={cmsConfig.supportTelegram.trim()}
              target="_blank"
              rel="noopener noreferrer"
              className="w-10 h-10 rounded-full bg-cyan-600 hover:bg-cyan-500 text-white shadow-lg flex items-center justify-center transition-transform hover:scale-105"
              title="تيليجرام"
            >
              <Send className="w-4 h-4" />
            </a>
          )}
          {hasWhatsappLink && (
            <a
              href={`https://wa.me/${cmsConfig.supportWhatsapp.replace(/\D/g, '')}`}
              target="_blank"
              rel="noopener noreferrer"
              className="w-10 h-10 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg flex items-center justify-center transition-transform hover:scale-105"
              title="واتساب"
            >
              <Phone className="w-4 h-4" />
            </a>
          )}
        </div>
      )}

      {/* Non-Intrusive On-Demand Support Chat Drawer — User Chat / Admin Control Desk */}
      {authUser && authToken && cmsConfig.supportChatEnabled !== false && (
        <SupportChatWidget
          lang={lang}
          isOpen={supportChatOpen}
          onClose={() => setSupportChatOpen(false)}
          onUnreadChange={setSupportUnreadCount}
          authToken={authToken}
          user={authUser}
          cmsConfig={cmsConfig}
          onNewAdminMessage={(msg: SupportChatMessage) => {
            pushNotification(
              'support',
              `رد جديد من ${msg.senderName}`,
              msg.text || (msg.type === 'audio' ? 'رسالة صوتية جديدة' : 'مرفق صورة جديد'),
              'notification'
            );
          }}
          onNewCustomerMessage={(conv, msg) => {
            pushNotification(
              'support',
              `رسالة دعم فني من ${conv.userName}`,
              msg.text || (msg.type === 'audio' ? 'رسالة صوتية جديدة' : 'مرفق صورة جديد'),
              'notification'
            );
          }}
        />
      )}

      {/* OTP Activation Popup Modal (eSIM Modal Pattern) */}
      <OtpActivationModal
        lang={lang}
        isOpen={Boolean(authUser && authToken && otpModalOpen)}
        onClose={() => setOtpModalOpen(false)}
        orders={authUser && authToken ? activeSmsOrders : []}
        countries={countries}
        currency={currency}
        rates={exchangeRates}
        onOrderAction={handleSmsOrderAction}
        onBuyAgain={handleBuyAgainFromOrder}
        buyingAgainOrderId={buyAgainModal.isOpen ? buyAgainModal.sourceOrderId : null}
        onSyncActiveFromGrizzly={handleSyncActiveFromGrizzly}
        onOpenGuides={() => {
          setGuidesInitialTab('sms');
          setGuidesModalOpen(true);
        }}
      />

      {/* Global Buy-Again 600-Attempt Auto-Hunt Modal */}
      {buyAgainModal.isOpen && buyAgainModal.country && buyAgainModal.service && (
        <NumberSearchModal
          lang={lang}
          isOpen={buyAgainModal.isOpen}
          onClose={() =>
            setBuyAgainModal((prev) => ({ ...prev, isOpen: false, sourceOrderId: null }))
          }
          country={buyAgainModal.country}
          service={buyAgainModal.service}
          initialTierIndex={buyAgainModal.initialTierIdx}
          currency={currency}
          rates={exchangeRates}
          onConfirmPurchaseWithTier={async (opts) => {
            const res = await handleBuySmsNumber(opts);
            if (res.success && window.innerWidth < 1024) {
              setOtpModalOpen(true);
            }
            return res;
          }}
        />
      )}

      {/* One-Tap OTP Clipboard Fallback Chip when opened from closed-browser Notification Bar */}
      {pendingCopyOtpChip && (
        <div className="fixed bottom-24 lg:bottom-6 right-4 z-50 flex items-center gap-2 px-3.5 py-2.5 rounded-2xl bg-emerald-950/95 border border-emerald-400/60 shadow-2xl shadow-emerald-950/80 backdrop-blur-md">
          <KeyRound className="w-4 h-4 text-emerald-300 shrink-0" />
          <div className="text-xs font-extrabold text-white">
            كود التفعيل:{' '}
            <span className="font-mono text-emerald-300 tracking-wider" dir="ltr">
              {pendingCopyOtpChip}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(pendingCopyOtpChip).catch(() => {});
              playCyberChime('success');
              showToast('success', `تم نسخ الكود (${pendingCopyOtpChip}) بنجاح!`);
              setPendingCopyOtpChip(null);
            }}
            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-extrabold flex items-center gap-1 cursor-pointer btn-solid-white"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>نسخ الكود</span>
          </button>
          <button
            type="button"
            onClick={() => setPendingCopyOtpChip(null)}
            className="p-1 rounded-lg text-slate-400 hover:text-white cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Official Guides & Disclaimer Modal */}
      <GuidesAndDisclaimerModal
        lang={lang}
        isOpen={guidesModalOpen}
        onClose={() => setGuidesModalOpen(false)}
        initialTab={guidesInitialTab}
      />

      {/* Login / Register / Google / Forgot Password Modal */}
      <AuthModal
        lang={lang}
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        platformName={cmsConfig.platformName}
        platformLogoUrl={resolvedLogoUrl}
        onAuthSuccess={handleAuthSuccess}
        initialMode={authModalMode}
      />

      {/* Luxury Native Android Material 3 Bottom Navigation Bar (Mobile / Installed PWA) */}
      <nav
        className={`app-bottom-nav android-bottom-nav lg:hidden fixed bottom-0 left-0 right-0 z-40 min-h-[68px] bg-[#070B14]/95 backdrop-blur-2xl border-t border-white/10 grid ${
          isStaff ? 'grid-cols-6' : 'grid-cols-5'
        } items-center px-1`}
      >
        {[
          {
            id: 'sms',
            label: t(lang, 'nav_sms'),
            icon: MessageSquare,
            onClick: () => setActiveSection('sms'),
            active: activeSection === 'sms',
            badge: activeLiveOtpCount > 0 ? activeLiveOtpCount : undefined,
          },
          {
            id: 'esim',
            label: t(lang, 'nav_esim'),
            icon: Wifi,
            onClick: () => setActiveSection('esim'),
            active: activeSection === 'esim',
          },
          {
            id: 'digital',
            label: lang === 'ar' ? 'منتجات رقمية' : lang === 'tr' ? 'Dijital' : 'Digital',
            icon: ShoppingBag,
            onClick: () => setActiveSection('digital'),
            active: activeSection === 'digital',
          },
          {
            id: 'wallet',
            label: t(lang, 'nav_wallet'),
            icon: Wallet,
            onClick: () => setActiveSection('wallet'),
            active: activeSection === 'wallet',
          },
          {
            id: 'history',
            label: t(lang, 'nav_history'),
            icon: History,
            onClick: () => setActiveSection('history'),
            active: activeSection === 'history',
          },
          ...(isStaff
            ? [
                {
                  id: 'admin',
                  label: isAdmin ? t(lang, 'nav_admin') : t(lang, 'nav_moderator'),
                  icon: isAdmin ? Shield : ShieldCheck,
                  onClick: () => setActiveSection('admin'),
                  active: activeSection === 'admin',
                },
              ]
            : []),
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className={`relative flex flex-col items-center justify-center py-1.5 transition-all cursor-pointer active:scale-95 ${
                item.active ? 'text-cyan-400 font-extrabold' : 'text-slate-400'
              }`}
            >
              <span
                className={`android-nav-pill relative ${
                  isStaff ? 'w-11' : 'w-14'
                } h-7 rounded-2xl flex items-center justify-center transition-all ${
                  item.active
                    ? 'bg-gradient-to-l from-indigo-500/25 to-cyan-500/25 text-cyan-300 shadow-inner'
                    : 'bg-transparent'
                }`}
              >
                <Icon className={`w-[19px] h-[19px] transition-transform ${item.active ? 'scale-110' : ''}`} />
                {item.badge !== undefined && (
                  <span className="absolute -top-1 right-1.5 min-w-[16px] h-[16px] px-1 rounded-full bg-amber-400 text-slate-950 font-mono text-[9px] font-black flex items-center justify-center">
                    {item.badge}
                  </span>
                )}
              </span>
              <span
                className={`text-[10px] mt-0.5 leading-tight whitespace-nowrap truncate ${
                  isStaff ? 'max-w-[56px]' : 'max-w-[66px]'
                }`}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
