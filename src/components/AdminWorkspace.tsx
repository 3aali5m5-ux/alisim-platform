import React, { useState, useRef, useMemo, useEffect, useCallback } from 'react';
import { WaitingSignalOrb, IndeterminateScanBar } from './LoadingVisuals';
import {
  compressPushNotificationImage,
  formatBytesReadable,
  CompressedPushImageResult,
} from '../utils/pushImageCompressor';
import {
  Save,
  CheckCircle2,
  AlertTriangle,
  Terminal,
  Play,
  Database,
  BarChart3,
  Sliders,
  CreditCard,
  Users,
  Wifi,
  Layout,
  Plus,
  Trash2,
  Eye,
  EyeOff,
  Download,
  Upload,
  RefreshCw,
  Shield,
  Lock,
  Unlock,
  XCircle,
  Search,
  ShoppingBag,
  Megaphone,
  Ban,
  Headphones,
  Send,
  Image as ImageIcon,
  Mic,
  Square,
  Smile,
  Crown,
  BadgeCheck,
  TrendingUp,
  ChevronUp,
  ChevronDown,
  QrCode,
  ZoomIn,
  X,
  UserPlus,
  ShieldCheck,
  RotateCcw,
  Globe,
  Ticket,
  ClipboardList,
  Copy,
  Check,
  Archive,
  ShieldAlert,
  Store,
  Award,
  Power,
  BellRing,
  Zap,
  Mail,
  Filter,
  Clock,
  Bot,
  KeyRound,
  Edit3,
  Loader2,
  Layers,
  FolderPlus,
  Hand,
  Menu,
  ChevronLeft,
} from 'lucide-react';
import {
  PlatformSettings,
  PricingOverrideRule,
  PaymentGatewayConfig,
  PaymentGatewayCustomField,
  TopUpOrderRequest,
  ManagedUserAccount,
  ESimPlan,
  ESimLpaInventoryItem,
  SiteCmsConfig,
  HeroSlideItem,
  ActivityLogEntry,
  SupabaseConfigState,
  ActiveSmsOrder,
  ActiveESimOrder,
  GrizzlyCountry,
  GrizzlyServiceItem,
  SupportedCurrency,
  SupportConversation,
  SupportChatMessage,
  UserRole,
  VoucherCodeItem,
  StaffAuditLogEntry,
  StaffDailySummaryItem,
  ResellerProgramConfig,
  ResellerApplication,
  ResellerTier,
  SecurityPolicyConfig,
  FraudEventEntry,
  UserRiskProfile,
  KycVerificationRecord,
  BroadcastNotificationRecord,
  DigitalBotProviderView,
  DigitalCatalogProduct,
  DigitalCustomSection,
  DigitalManualProduct,
  DigitalOrderRecord,
  DigitalStoreConfig,
} from '../types';
import { SupabaseSqlHubModal } from './SupabaseSqlHubModal';
import { AdminPagination } from './AdminPagination';
import { FullPlatformBackupPayload } from '../services/hybridSyncEngine';
import { DigitalBrandIcon, DIGITAL_ICON_PRESETS } from './DigitalBrandIcon';

interface AdminWorkspaceProps {
  authToken: string;
  userRole?: 'ADMIN' | 'MODERATOR';
  settings: PlatformSettings & { apiStatusError?: string | null };
  onSaveSettings: (payload: Record<string, unknown>) => Promise<boolean | void>;
  onSyncSyriaTodayRates: () => Promise<{ ok: boolean; message: string; usdToSypRate?: number; usdToTryRate?: number }>;
  countries: GrizzlyCountry[];
  services: GrizzlyServiceItem[];
  pricingOverrides: PricingOverrideRule[];
  onUpdatePricingOverrides: (rules: PricingOverrideRule[]) => void;
  paymentGateways: PaymentGatewayConfig[];
  onUpdatePaymentGateways: (gateways: PaymentGatewayConfig[]) => void;
  topUpRequests: TopUpOrderRequest[];
  onProcessTopUpRequest: (
    requestId: string,
    action: 'APPROVE' | 'REJECT',
    rejectionReason?: string
  ) => void;
  managedUsers: ManagedUserAccount[];
  onUpdateManagedUsers: (users: ManagedUserAccount[]) => void;
  onAdjustUserWallet: (userId: string, deltaUsd: number, reasonAr: string) => void;
  customESimPlans: ESimPlan[];
  onUpdateCustomESimPlans: (plans: ESimPlan[]) => void;
  lpaInventory: ESimLpaInventoryItem[];
  onUpdateLpaInventory: (items: ESimLpaInventoryItem[]) => void;
  activeSmsOrders: ActiveSmsOrder[];
  activeESimOrders: ActiveESimOrder[];
  onAdminCancelOrder: (orderType: 'SMS' | 'ESIM', orderId: string, refundCustomer: boolean) => void;
  onAdminFulfillESimOrder?: (
    orderId: string,
    smdpAddress: string,
    activationCode: string,
    iccid?: string
  ) => Promise<boolean>;
  onAdminCompleteSmsOrder?: (orderId: string) => void;
  cmsConfig: SiteCmsConfig;
  onUpdateCmsConfig: (cms: SiteCmsConfig) => void;
  activityLogs: ActivityLogEntry[];
  supabaseConfig: SupabaseConfigState;
  onUpdateSupabaseConfig: (cfg: SupabaseConfigState) => void;
  onTriggerFullSupabaseSync: (gatewaysOverride?: PaymentGatewayConfig[]) => Promise<void>;
  syncingSupabase: boolean;
  onExportBackup: () => void;
  onImportBackup: (data: FullPlatformBackupPayload) => void;
  onRefreshBootstrap?: () => Promise<void> | void;
}

type AdminSectionId =
  | 'analytics'
  | 'support'
  | 'broadcast'
  | 'users'
  | 'resellers'
  | 'security'
  | 'orders'
  | 'pricing'
  | 'payments'
  | 'kyc'
  | 'vouchers'
  | 'audit'
  | 'cms_esim'
  | 'bots_store'
  | 'api_cloud';

const OFFICIAL_GRIZZLY_METHODS = [
  { key: 'getBalance', label: 'طلب الرصيد (action=getBalance)', params: [] },
  {
    key: 'getNumberV2',
    label: 'طلب رقم V2 JSON (action=getNumberV2)',
    params: [
      { name: 'service', label: 'رمز الخدمة (service)', defaultVal: 'wa' },
      { name: 'country', label: 'رمز الدولة (country)', defaultVal: '16' },
      { name: 'maxPrice', label: 'السعر الأقصى (maxPrice)', defaultVal: '' },
    ],
  },
  {
    key: 'getPricesV3',
    label: 'الأسعار V3 (action=getPricesV3)',
    params: [
      { name: 'country', label: 'رمز الدولة (country)', defaultVal: '16' },
      { name: 'service', label: 'رمز الخدمة (service)', defaultVal: 'wa' },
    ],
  },
  { key: 'getActiveActivations', label: 'التفعيلات النشطة (action=getActiveActivations)', params: [] },
  { key: 'getCountries', label: 'قائمة الدول (action=getCountries)', params: [] },
];

const ADMIN_EMOJIS = ['👋', '✅', '🙏', '🔥', '💯', '⚡', '💳', '🛠️', '👍', '❤️', '🎉', '📩'];

export const AdminWorkspace: React.FC<AdminWorkspaceProps> = ({
  authToken,
  userRole = 'ADMIN',
  settings,
  onSaveSettings,
  onSyncSyriaTodayRates,
  countries,
  services,
  pricingOverrides,
  onUpdatePricingOverrides,
  paymentGateways,
  onUpdatePaymentGateways,
  topUpRequests,
  onProcessTopUpRequest,
  managedUsers,
  onUpdateManagedUsers,
  onAdjustUserWallet,
  customESimPlans,
  onUpdateCustomESimPlans,
  lpaInventory,
  onUpdateLpaInventory,
  activeSmsOrders,
  activeESimOrders,
  onAdminCancelOrder,
  onAdminFulfillESimOrder,
  onAdminCompleteSmsOrder,
  cmsConfig,
  onUpdateCmsConfig,
  activityLogs,
  supabaseConfig,
  onUpdateSupabaseConfig,
  onTriggerFullSupabaseSync,
  syncingSupabase,
  onExportBackup,
  onImportBackup,
  onRefreshBootstrap,
}) => {
  const isSuperAdmin = userRole === 'ADMIN';
  const [activeSection, setActiveSection] = useState<AdminSectionId>('analytics');
  const [adminNavSearch, setAdminNavSearch] = useState('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [botsStoreTab, setBotsStoreTab] = useState<
    'overview' | 'claims' | 'providers' | 'manual' | 'catalog'
  >('overview');
  const [paymentsTab, setPaymentsTab] = useState<'orders' | 'methods'>('orders');

  useEffect(() => {
    const moderatorAllowed: AdminSectionId[] = ['analytics', 'support', 'orders', 'payments', 'kyc'];
    if (!isSuperAdmin && !moderatorAllowed.includes(activeSection)) {
      setActiveSection('analytics');
    }
  }, [isSuperAdmin, activeSection]);
  const [isPinLocked, setIsPinLocked] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [showSqlHubModal, setShowSqlHubModal] = useState(false);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  // Numbered Pagination state (10 items per page across ALL Admin tables & logs)
  const PAGE_SIZE = 10;
  const [logsPage, setLogsPage] = useState(1);
  const [usersPage, setUsersPage] = useState(1);
  const [ordersPage, setOrdersPage] = useState(1);
  const [overridesPage, setOverridesPage] = useState(1);
  const [topupsPage, setTopupsPage] = useState(1);
  const [topupsPageSize, setTopupsPageSize] = useState(10);
  const [topupStatusFilter, setTopupStatusFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'>('ALL');
  const [topupGatewayFilter, setTopupGatewayFilter] = useState<string>('ALL');
  const [topupDateFilter, setTopupDateFilter] = useState<'all' | 'today' | '7d' | '30d'>('all');
  const [topupSearchQuery, setTopupSearchQuery] = useState('');
  const [vouchersPage, setVouchersPage] = useState(1);
  const [auditPage, setAuditPage] = useState(1);
  const [resellersPage, setResellersPage] = useState(1);
  const [riskPage, setRiskPage] = useState(1);
  const [fraudPage, setFraudPage] = useState(1);
  const [kycPage, setKycPage] = useState(1);

  // Digital Multi-Bot Store Management State
  const [digitalProviders, setDigitalProviders] = useState<DigitalBotProviderView[]>([]);
  const [digitalStoreConfig, setDigitalStoreConfig] = useState<DigitalStoreConfig>({
    enabled: true,
    smartCheapestRouting: true,
    defaultMarkupPercent: 20,
    vndToUsdRate: 25500,
  });
  const [digitalCatalogAdmin, setDigitalCatalogAdmin] = useState<DigitalCatalogProduct[]>([]);
  const [digitalOrdersAdmin, setDigitalOrdersAdmin] = useState<DigitalOrderRecord[]>([]);
  const [loadingDigitalAdmin, setLoadingDigitalAdmin] = useState(false);
  const [digitalProviderFilter, setDigitalProviderFilter] = useState<string>('all');
  const [digitalCatalogSearch, setDigitalCatalogSearch] = useState('');
  const [digitalCatalogPage, setDigitalCatalogPage] = useState(1);
  const [editingBotId, setEditingBotId] = useState<string | null>(null);
  const [botFormName, setBotFormName] = useState('');
  const [botFormBaseUrl, setBotFormBaseUrl] = useState('https://canboso.com');
  const [botFormApiKey, setBotFormApiKey] = useState('');
  const [botFormPriority, setBotFormPriority] = useState('1');
  const [botFormMarkup, setBotFormMarkup] = useState('');
  const [botFormEnabled, setBotFormEnabled] = useState(true);
  const [savingBot, setSavingBot] = useState(false);
  const [syncingBotId, setSyncingBotId] = useState<string | null>(null);
  const [savingDigitalConfig, setSavingDigitalConfig] = useState(false);
  const [digitalWarmStatus, setDigitalWarmStatus] = useState<{
    running: boolean;
    activeLang: 'ar' | 'tr' | 'en' | null;
    lastError: string | null;
    langs: Record<
      'ar' | 'tr' | 'en',
      { total: number; cached: number; missing: number; state: 'idle' | 'ready' | 'warming' | 'error' }
    >;
  } | null>(null);
  const [triggeringDigitalWarm, setTriggeringDigitalWarm] = useState(false);
  const [digitalWarrantyClaims, setDigitalWarrantyClaims] = useState<any[]>([]);
  const [loadingWarrantyClaims, setLoadingWarrantyClaims] = useState(false);
  const [resolvingClaimId, setResolvingClaimId] = useState<string | null>(null);
  const [claimDrafts, setClaimDrafts] = useState<Record<string, { note: string; replacement: string }>>({});
  const [syncingDigitalOrders, setSyncingDigitalOrders] = useState(false);

  // Custom Manual Sections & Manual Products inside Digital Products
  const [digitalCustomSections, setDigitalCustomSections] = useState<DigitalCustomSection[]>([]);
  const [digitalManualProducts, setDigitalManualProducts] = useState<DigitalManualProduct[]>([]);
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [secNameAr, setSecNameAr] = useState('');
  const [secNameEn, setSecNameEn] = useState('');
  const [secNameTr, setSecNameTr] = useState('');
  const [secDescAr, setSecDescAr] = useState('');
  const [secIconUrl, setSecIconUrl] = useState('lucide:crown');
  const [secSortOrder, setSecSortOrder] = useState('1');
  const [secIsEnabled, setSecIsEnabled] = useState(true);
  const [savingSection, setSavingSection] = useState(false);

  const [editingManualProdId, setEditingManualProdId] = useState<string | null>(null);
  const [manSectionId, setManSectionId] = useState('');
  const [manNameAr, setManNameAr] = useState('');
  const [manNameEn, setManNameEn] = useState('');
  const [manNameTr, setManNameTr] = useState('');
  const [manDescAr, setManDescAr] = useState('');
  const [manIconUrl, setManIconUrl] = useState('');
  const [manPriceUsd, setManPriceUsd] = useState('5');
  const [manStockCount, setManStockCount] = useState('50');
  const [manDeliveryEta, setManDeliveryEta] = useState('خلال 5 - 30 دقيقة');
  const [manRequireInput, setManRequireInput] = useState(true);
  const [manInputLabelAr, setManInputLabelAr] = useState('البريد الإلكتروني أو معرّف الحساب');
  const [manIsEnabled, setManIsEnabled] = useState(true);
  const [savingManualProd, setSavingManualProd] = useState(false);

  // Inline Manual Order Fulfillment
  const [fulfillOrderId, setFulfillOrderId] = useState<string | null>(null);
  const [fulfillAccountUser, setFulfillAccountUser] = useState('');
  const [fulfillAccountPass, setFulfillAccountPass] = useState('');
  const [fulfillDeliveryNote, setFulfillDeliveryNote] = useState('');
  const [fulfillingOrderId, setFulfillingOrderId] = useState<string | null>(null);

  const topupGatewayOptions = useMemo(() => {
    const set = new Set<string>();
    for (const req of topUpRequests) {
      if (req.gatewayNameAr) set.add(req.gatewayNameAr);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [topUpRequests]);

  const topupQueueSummary = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    let approvedUsd = 0;
    let pendingUsd = 0;
    for (const req of topUpRequests) {
      if (req.status === 'PENDING') {
        pending += 1;
        pendingUsd += req.equivalentUsd || 0;
      } else if (req.status === 'APPROVED') {
        approved += 1;
        approvedUsd += req.equivalentUsd || 0;
      } else {
        rejected += 1;
      }
    }
    return {
      total: topUpRequests.length,
      pending,
      approved,
      rejected,
      approvedUsd,
      pendingUsd,
    };
  }, [topUpRequests]);

  const filteredTopUpRequests = useMemo(() => {
    const q = topupSearchQuery.trim().toLowerCase();
    const now = Date.now();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayTs = startOfToday.getTime();

    return topUpRequests.filter((req) => {
      if (topupStatusFilter !== 'ALL' && req.status !== topupStatusFilter) return false;
      if (topupGatewayFilter !== 'ALL' && req.gatewayNameAr !== topupGatewayFilter) return false;
      const ts = req.createdAt || 0;
      if (topupDateFilter === 'today' && ts < todayTs) return false;
      if (topupDateFilter === '7d' && ts < now - 7 * 86_400_000) return false;
      if (topupDateFilter === '30d' && ts < now - 30 * 86_400_000) return false;
      if (q) {
        const hay = `${req.userNameAr || ''} ${req.gatewayNameAr || ''} ${req.referenceId || ''} ${req.amountOriginal ?? ''} ${req.equivalentUsd?.toFixed(2) ?? ''} ${req.reviewedBy || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [topUpRequests, topupStatusFilter, topupGatewayFilter, topupDateFilter, topupSearchQuery]);

  useEffect(() => {
    setTopupsPage(1);
  }, [topupStatusFilter, topupGatewayFilter, topupDateFilter, topupSearchQuery, topupsPageSize]);

  // KYC Verifications state
  const [kycRecords, setKycRecords] = useState<KycVerificationRecord[]>([]);
  const [loadingKyc, setLoadingKyc] = useState(false);
  const [kycFilter, setKycFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'>('PENDING');
  const [kycRejectReasonById, setKycRejectReasonById] = useState<Record<string, string>>({});
  const [reviewingKycUserId, setReviewingKycUserId] = useState<string | null>(null);

  // Resellers & Distributors Program state (Super Admin only)
  const [resellerCfg, setResellerCfg] = useState<ResellerProgramConfig>({
    silverDiscountPercent: 8,
    goldDiscountPercent: 14,
    minDepositUsd: 25,
    minMonthlySpendUsd: 50,
    requireCleanSecurityRecord: true,
  });
  const [resellerApps, setResellerApps] = useState<ResellerApplication[]>([]);
  const [activeResellers, setActiveResellers] = useState<ManagedUserAccount[]>([]);
  const [loadingResellers, setLoadingResellers] = useState(false);
  const [savingResellerCfg, setSavingResellerCfg] = useState(false);
  const [appReviewTier, setAppReviewTier] = useState<Record<string, ResellerTier>>({});
  const [appReviewDiscount, setAppReviewDiscount] = useState<Record<string, string>>({});
  const [appRejectReason, setAppRejectReason] = useState<Record<string, string>>({});

  // Security & Anti-Fraud Control Center state (Super Admin only)
  const [securityPolicy, setSecurityPolicy] = useState<SecurityPolicyConfig>({
    strictAutoPayments: true,
    autoPaymentsPanicStop: false,
    enforceEmailWhitelist: true,
    allowedEmailDomains: [
      'gmail.com',
      'googlemail.com',
      'hotmail.com',
      'outlook.com',
      'live.com',
      'msn.com',
      'icloud.com',
      'me.com',
      'yahoo.com',
      'proton.me',
      'protonmail.com',
    ],
    autoRestrictScoreThreshold: 60,
    autoSuspendScoreThreshold: 100,
  });
  const [riskProfiles, setRiskProfiles] = useState<UserRiskProfile[]>([]);
  const [fraudEvents, setFraudEvents] = useState<FraudEventEntry[]>([]);
  const [loadingSecurity, setLoadingSecurity] = useState(false);
  const [savingSecurity, setSavingSecurity] = useState(false);
  const [newAllowedDomain, setNewAllowedDomain] = useState('');

  // Users & Moderators Management state
  const [userSearch, setUserSearch] = useState('');
  const [newUserName, setNewUserName] = useState('');
  const [newUserContact, setNewUserContact] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('MODERATOR');
  const [creatingStaff, setCreatingStaff] = useState(false);
  const [walletAdjAmount, setWalletAdjAmount] = useState<Record<string, string>>({});
  const [walletAdjReason, setWalletAdjReason] = useState<Record<string, string>>({});

  // Orders Management state
  const [adminOrderType, setAdminOrderType] = useState<'SMS' | 'ESIM'>('SMS');
  const [adminOrderSearch, setAdminOrderSearch] = useState('');

  // Pricing & Currencies state
  const [smsMarkup, setSmsMarkup] = useState(String(settings.smsMarkupPercent));
  const [esimMarkup, setEsimMarkup] = useState(String(settings.esimMarkupPercent));
  const [usdToSyp, setUsdToSyp] = useState(String(settings.usdToSypRate));
  const [usdToTry, setUsdToTry] = useState(String(settings.usdToTryRate || 34.5));
  const [usdToUsdt, setUsdToUsdt] = useState(String(settings.usdToUsdtRate || 1.0));
  const [rubToUsd, setRubToUsd] = useState(String(settings.rubToUsdRate));
  const [lowBalanceThreshold, setLowBalanceThreshold] = useState(
    String(settings.lowProviderBalanceThresholdUsd ?? 10)
  );
  const [binancePayIdInput, setBinancePayIdInput] = useState(settings.binancePayId || '');
  const [usdtTrc20Input, setUsdtTrc20Input] = useState(settings.binanceUsdtTrc20 || '');
  const [usdtBep20Input, setUsdtBep20Input] = useState(settings.binanceUsdtBep20 || '');
  const [savingAutoPayAddrs, setSavingAutoPayAddrs] = useState(false);
  const [savingGatewaysDb, setSavingGatewaysDb] = useState(false);
  const [syncingSyriaToday, setSyncingSyriaToday] = useState(false);
  const [pricingSaveFeedback, setPricingSaveFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Grizzly Web eSIM Automatic Fulfillment Session State
  const [grizzlyRawSessionInput, setGrizzlyRawSessionInput] = useState('');
  const [grizzlyAccessTokenInput, setGrizzlyAccessTokenInput] = useState('');
  const [grizzlyRefreshTokenInput, setGrizzlyRefreshTokenInput] = useState('');
  const [savingGrizzlyEsimSession, setSavingGrizzlyEsimSession] = useState(false);
  const [syncingGrizzlyEsimNow, setSyncingGrizzlyEsimNow] = useState(false);
  const [copiedGrizzlySnippet, setCopiedGrizzlySnippet] = useState(false);
  const [copiedGrizzlyBookmarklet, setCopiedGrizzlyBookmarklet] = useState(false);
  const [grizzlyEsimFeedback, setGrizzlyEsimFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    setSmsMarkup(String(settings.smsMarkupPercent));
    setEsimMarkup(String(settings.esimMarkupPercent));
    setUsdToSyp(String(settings.usdToSypRate));
    if (settings.usdToTryRate) setUsdToTry(String(settings.usdToTryRate));
    if (settings.usdToUsdtRate) setUsdToUsdt(String(settings.usdToUsdtRate));
    if (settings.rubToUsdRate) setRubToUsd(String(settings.rubToUsdRate));
    if (settings.lowProviderBalanceThresholdUsd !== undefined) {
      setLowBalanceThreshold(String(settings.lowProviderBalanceThresholdUsd));
    }
  }, [
    settings.smsMarkupPercent,
    settings.esimMarkupPercent,
    settings.usdToSypRate,
    settings.usdToTryRate,
    settings.usdToUsdtRate,
    settings.rubToUsdRate,
    settings.lowProviderBalanceThresholdUsd,
  ]);

  useEffect(() => {
    setBinancePayIdInput(settings.binancePayId ?? '');
    setUsdtTrc20Input(settings.binanceUsdtTrc20 ?? '');
    setUsdtBep20Input(settings.binanceUsdtBep20 ?? '');
  }, [settings.binancePayId, settings.binanceUsdtTrc20, settings.binanceUsdtBep20]);

  // Payment Verification API Credentials & Live Connection Diagnostics (Super Admin)
  const [payCredStatus, setPayCredStatus] = useState<{
    hasBinanceKey: boolean;
    maskedBinanceKey: string;
    hasBinanceSecret: boolean;
    binanceApiBaseUrl: string;
    hasTrongridKey: boolean;
    maskedTrongridKey: string;
    hasBscscanKey: boolean;
    maskedBscscanKey: string;
    hasSyriatelSecret: boolean;
  }>({
    hasBinanceKey: Boolean(settings.hasBinanceApiKeys),
    maskedBinanceKey: '',
    hasBinanceSecret: Boolean(settings.hasBinanceApiKeys),
    binanceApiBaseUrl: '',
    hasTrongridKey: false,
    maskedTrongridKey: '',
    hasBscscanKey: false,
    maskedBscscanKey: '',
    hasSyriatelSecret: false,
  });
  const [binanceKeyInput, setBinanceKeyInput] = useState('');
  const [binanceSecretInput, setBinanceSecretInput] = useState('');
  const [binanceBaseUrlInput, setBinanceBaseUrlInput] = useState('');
  const [trongridKeyInput, setTrongridKeyInput] = useState('');
  const [bscscanKeyInput, setBscscanKeyInput] = useState('');
  const [syriatelSecretInput, setSyriatelSecretInput] = useState('');
  const [savingPayCreds, setSavingPayCreds] = useState(false);
  const [testingPayConns, setTestingPayConns] = useState(false);
  const [payTestResults, setPayTestResults] = useState<
    Record<string, { ok: boolean; status: string; details: string; code?: string }> | null
  >(null);
  const [copiedWorkerSnippet, setCopiedWorkerSnippet] = useState(false);

  const loadPaymentApiCredentials = useCallback(async () => {
    if (!authToken || !isSuperAdmin) return;
    try {
      const res = await fetch('/api/admin/payment-api-credentials', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) return;
      const data = await res.json();
      setPayCredStatus({
        hasBinanceKey: Boolean(data.hasBinanceKey),
        maskedBinanceKey: String(data.maskedBinanceKey || ''),
        hasBinanceSecret: Boolean(data.hasBinanceSecret),
        binanceApiBaseUrl: String(data.binanceApiBaseUrl || ''),
        hasTrongridKey: Boolean(data.hasTrongridKey),
        maskedTrongridKey: String(data.maskedTrongridKey || ''),
        hasBscscanKey: Boolean(data.hasBscscanKey),
        maskedBscscanKey: String(data.maskedBscscanKey || ''),
        hasSyriatelSecret: Boolean(data.hasSyriatelSecret),
      });
      setBinanceBaseUrlInput(String(data.binanceApiBaseUrl || ''));
    } catch {
      // ignore load error
    }
  }, [authToken, isSuperAdmin]);

  useEffect(() => {
    if (activeSection === 'api_cloud' && isSuperAdmin && authToken) {
      void loadPaymentApiCredentials();
    }
  }, [activeSection, isSuperAdmin, authToken, loadPaymentApiCredentials]);

  const handleSavePaymentApiCredentials = async () => {
    if (!authToken) return;
    setSavingPayCreds(true);
    try {
      const res = await fetch('/api/admin/payment-api-credentials', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          binanceApiKey: binanceKeyInput.trim() || undefined,
          binanceApiSecret: binanceSecretInput.trim() || undefined,
          binanceApiBaseUrl: binanceBaseUrlInput.trim(),
          trongridApiKey: trongridKeyInput.trim() || undefined,
          bscscanApiKey: bscscanKeyInput.trim() || undefined,
          syriatelWebhookSecret: syriatelSecretInput.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showSavedFeedback(data.error || 'تعذر حفظ مفاتيح التحقق التلقائي.');
        return;
      }
      setBinanceKeyInput('');
      setBinanceSecretInput('');
      setTrongridKeyInput('');
      setBscscanKeyInput('');
      setSyriatelSecretInput('');
      await loadPaymentApiCredentials();
      showSavedFeedback('تم حفظ مفاتيح وإعدادات التحقق التلقائي لبوابات الدفع بنجاح على الخادم.');
    } finally {
      setSavingPayCreds(false);
    }
  };

  const handleTestPaymentConnections = async () => {
    if (!authToken) return;
    setTestingPayConns(true);
    try {
      const res = await fetch('/api/admin/payments/test-connections', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.results) {
        setPayTestResults(data.results);
      } else {
        showSavedFeedback(data.error || 'تعذر تنفيذ فحص الاتصال الحي حالياً.');
      }
    } finally {
      setTestingPayConns(false);
    }
  };

  // Gift Cards / Vouchers state (Super Admin only)
  const [vouchers, setVouchers] = useState<VoucherCodeItem[]>([]);
  const [loadingVouchers, setLoadingVouchers] = useState(false);
  const [voucherAmountUsd, setVoucherAmountUsd] = useState('5');
  const [voucherQuantity, setVoucherQuantity] = useState('1');
  const [voucherMaxUses, setVoucherMaxUses] = useState('1');
  const [voucherExpiryDays, setVoucherExpiryDays] = useState('30');
  const [voucherCustomCode, setVoucherCustomCode] = useState('');
  const [voucherPrefix, setVoucherPrefix] = useState('ALIS');
  const [voucherNote, setVoucherNote] = useState('');
  const [creatingVoucher, setCreatingVoucher] = useState(false);
  const [copiedVoucherKey, setCopiedVoucherKey] = useState<string | null>(null);

  // Staff Audit Trail state (Super Admin only)
  const [auditLogs, setAuditLogs] = useState<StaffAuditLogEntry[]>([]);
  const [staffDailySummary, setStaffDailySummary] = useState<StaffDailySummaryItem[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [auditActorFilter, setAuditActorFilter] = useState<string>('ALL');
  const [auditActionFilter, setAuditActionFilter] = useState<string>('ALL');

  const [ovrTargetType, setOvrTargetType] = useState<'service' | 'country'>('service');
  const [ovrTargetCode, setOvrTargetCode] = useState('wa');
  const [ovrCustomMarkup, setOvrCustomMarkup] = useState('');
  const [ovrFixedUsd, setOvrFixedUsd] = useState('');

  // Payments, Receipts Lightbox & Advanced Gateway Builder state
  const [rejectReasonById, setRejectReasonById] = useState<Record<string, string>>({});
  const [receiptLightbox, setReceiptLightbox] = useState<{ src: string; title: string } | null>(null);
  const [newGwName, setNewGwName] = useState('');
  const [newGwAddress, setNewGwAddress] = useState('');
  const [newGwHolder, setNewGwHolder] = useState('');
  const [newGwMin, setNewGwMin] = useState('5');
  const [newGwCurrency, setNewGwCurrency] = useState<SupportedCurrency>('USD');
  const [newGwInstructions, setNewGwInstructions] = useState('');
  const [newGwIconUrl, setNewGwIconUrl] = useState('');
  const [newGwQrImageUrl, setNewGwQrImageUrl] = useState('');
  const [newGwAllowReceipt, setNewGwAllowReceipt] = useState(true);
  const [newGwRequireReceipt, setNewGwRequireReceipt] = useState(true);
  const [newGwShowInstantBadge, setNewGwShowInstantBadge] = useState(false);
  const [newGwShowVerificationBadge, setNewGwShowVerificationBadge] = useState(false);
  const [newGwFields, setNewGwFields] = useState<PaymentGatewayCustomField[]>([]);
  const [draftFieldLabel, setDraftFieldLabel] = useState('');
  const [draftFieldPlaceholder, setDraftFieldPlaceholder] = useState('');
  const [draftFieldType, setDraftFieldType] = useState<'text' | 'number' | 'tel'>('text');
  const [draftFieldRequired, setDraftFieldRequired] = useState(true);
  const [editingGwFieldLabel, setEditingGwFieldLabel] = useState<Record<string, string>>({});
  const [editingGwFieldRequired, setEditingGwFieldRequired] = useState<Record<string, boolean>>({});
  const [expandedGwId, setExpandedGwId] = useState<string | null>(null);

  // Admin Broadcast Push Notifications state
  const [broadcastHistory, setBroadcastHistory] = useState<BroadcastNotificationRecord[]>([]);
  const [broadcastCounts, setBroadcastCounts] = useState<{
    ALL: number;
    USERS: number;
    RESELLERS: number;
    STAFF: number;
  }>({ ALL: 0, USERS: 0, RESELLERS: 0, STAFF: 0 });
  const [loadingBroadcasts, setLoadingBroadcasts] = useState(false);
  const [sendingBroadcast, setSendingBroadcast] = useState(false);
  const [broadcastTitle, setBroadcastTitle] = useState('');
  const [broadcastBody, setBroadcastBody] = useState('');
  const [broadcastCategory, setBroadcastCategory] = useState<'announcement' | 'system' | 'wallet' | 'order'>('announcement');
  const [broadcastAudience, setBroadcastAudience] = useState<'ALL' | 'USERS' | 'RESELLERS' | 'STAFF'>('ALL');
  const [broadcastImageMeta, setBroadcastImageMeta] = useState<CompressedPushImageResult | null>(null);
  const [compressingBroadcastImage, setCompressingBroadcastImage] = useState(false);
  const [broadcastImageError, setBroadcastImageError] = useState<string | null>(null);

  // CMS & eSIM inventory state
  const [newPlanCountryAr, setNewPlanCountryAr] = useState('تركيا (Turkey Fast)');
  const [newPlanIso2, setNewPlanIso2] = useState('TR');
  const [newPlanDataGb, setNewPlanDataGb] = useState('10');
  const [newPlanValidity, setNewPlanValidity] = useState('30');
  const [newPlanBaseUsd, setNewPlanBaseUsd] = useState('6.50');
  const [newLpaCountryAr, setNewLpaCountryAr] = useState('تركيا');
  const [newLpaIso2, setNewLpaIso2] = useState('TR');
  const [newLpaDataLabel, setNewLpaDataLabel] = useState('10 جيجابايت');
  const [newLpaSmdp, setNewLpaSmdp] = useState('rsp.truphone.com');
  const [newLpaCode, setNewLpaCode] = useState('');
  const [newLpaIccid, setNewLpaIccid] = useState('');
  const [savingEsimAction, setSavingEsimAction] = useState(false);
  const [fulfillingEsimId, setFulfillingEsimId] = useState<string | null>(null);
  const [fulfillSmdp, setFulfillSmdp] = useState('');
  const [fulfillCode, setFulfillCode] = useState('');
  const [fulfillIccid, setFulfillIccid] = useState('');

  // Hero Slider Manager state (image from device OR URL + optional text/CTA)
  const [slideImageUrl, setSlideImageUrl] = useState('');
  const [slideTitleAr, setSlideTitleAr] = useState('');
  const [slideSubtitleAr, setSlideSubtitleAr] = useState('');
  const [slideCtaLabelAr, setSlideCtaLabelAr] = useState('');
  const [slideCtaAction, setSlideCtaAction] = useState<NonNullable<HeroSlideItem['ctaAction']>>('none');
  const [slideCtaExternalUrl, setSlideCtaExternalUrl] = useState('');
  const slideFileInputRef = useRef<HTMLInputElement>(null);
  const logoFileInputRef = useRef<HTMLInputElement>(null);

  const handleSiteLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showSavedFeedback('يرجى اختيار ملف صورة صالح للشعار (PNG / JPG / WebP / SVG).');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      showSavedFeedback('الحد الأقصى لحجم صورة الشعار هو 2 ميجابايت.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      const rawDataUrl = reader.result;
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = 512;
          canvas.height = 512;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.clearRect(0, 0, 512, 512);
            const scale = Math.min(512 / (img.naturalWidth || 512), 512 / (img.naturalHeight || 512));
            const dw = Math.round((img.naturalWidth || 512) * scale);
            const dh = Math.round((img.naturalHeight || 512) * scale);
            const dx = Math.round((512 - dw) / 2);
            const dy = Math.round((512 - dh) / 2);
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, dx, dy, dw, dh);
            const normalizedPng = canvas.toDataURL('image/png');
            onUpdateCmsConfig({ ...cmsConfig, siteLogoUrl: normalizedPng });
          } else {
            onUpdateCmsConfig({ ...cmsConfig, siteLogoUrl: rawDataUrl });
          }
        } catch {
          onUpdateCmsConfig({ ...cmsConfig, siteLogoUrl: rawDataUrl });
        }
        showSavedFeedback(
          'تم تجهيز الشعار الجديد بدقة 512×512 وتطبيقه على الإشعارات والواجهة. اضغط على زر الحفظ لتثبيته في قاعدة البيانات.'
        );
      };
      img.onerror = () => {
        onUpdateCmsConfig({ ...cmsConfig, siteLogoUrl: rawDataUrl });
        showSavedFeedback(
          'تم اختيار الشعار الجديد وتطبيقه على الإشعارات والتطبيق. اضغط على زر الحفظ لتثبيته في قاعدة البيانات.'
        );
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  };

  const handleSlideImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showSavedFeedback('يرجى اختيار ملف صورة صالح فقط (JPG/PNG/WebP).');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      showSavedFeedback('الحد الأقصى لحجم صورة السلايدر هو 2 ميجابايت.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSlideImageUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleAddHeroSlide = () => {
    if (!slideImageUrl.trim()) {
      showSavedFeedback('يرجى رفع صورة من جهازك أو لصق رابط الصورة أولاً.');
      return;
    }
    const currentSlides = cmsConfig.heroSlides || [];
    const newSlide: HeroSlideItem = {
      id: `slide-${Date.now()}`,
      imageUrl: slideImageUrl.trim(),
      titleAr: slideTitleAr.trim() || undefined,
      subtitleAr: slideSubtitleAr.trim() || undefined,
      ctaLabelAr: slideCtaLabelAr.trim() || undefined,
      ctaAction: slideCtaAction,
      ctaExternalUrl: slideCtaAction === 'external' ? slideCtaExternalUrl.trim() || undefined : undefined,
      isEnabled: true,
      order: currentSlides.length,
    };
    onUpdateCmsConfig({
      ...cmsConfig,
      heroSlides: [...currentSlides, newSlide],
    });
    setSlideImageUrl('');
    setSlideTitleAr('');
    setSlideSubtitleAr('');
    setSlideCtaLabelAr('');
    setSlideCtaAction('none');
    setSlideCtaExternalUrl('');
    showSavedFeedback('تمت إضافة الشريحة إلى السلايدر الرئيسي بنجاح!');
  };

  const handleMoveHeroSlide = (index: number, direction: -1 | 1) => {
    const list = [...(cmsConfig.heroSlides || [])];
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= list.length) return;
    const temp = list[index];
    list[index] = list[targetIdx];
    list[targetIdx] = temp;
    onUpdateCmsConfig({
      ...cmsConfig,
      heroSlides: list.map((s, idx) => ({ ...s, order: idx })),
    });
  };

  // API & Cloud state
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [syriaTodayKeyInput, setSyriaTodayKeyInput] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [selectedMethodKey, setSelectedMethodKey] = useState('getBalance');
  const [testParams, setTestParams] = useState<Record<string, string>>({
    service: 'wa',
    country: '16',
  });
  const [testingApi, setTestingApi] = useState(false);
  const [testResult, setTestResult] = useState<Record<string, unknown> | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // User delete confirmation modal state
  const [pendingDeleteUser, setPendingDeleteUser] = useState<ManagedUserAccount | null>(null);
  const [deletingUser, setDeletingUser] = useState(false);

  // Admin Email Delivery Settings (Resend / Brevo for branded OTP verification emails)
  const [emailProvider, setEmailProvider] = useState<'resend' | 'brevo' | 'none'>('resend');
  const [emailFromName, setEmailFromName] = useState('alisim');
  const [emailFromAddress, setEmailFromAddress] = useState('');
  const [emailApiKeyInput, setEmailApiKeyInput] = useState('');
  const [emailHasApiKey, setEmailHasApiKey] = useState(false);
  const [emailMaskedKey, setEmailMaskedKey] = useState('');
  const [emailTestTarget, setEmailTestTarget] = useState('');
  const [savingEmailCfg, setSavingEmailCfg] = useState(false);
  const [testingEmailSend, setTestingEmailSend] = useState(false);
  const [emailFeedback, setEmailFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Live Support Center state
  const [supportThreads, setSupportThreads] = useState<SupportConversation[]>([]);
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [showAdminEmoji, setShowAdminEmoji] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);
  const [adminRecording, setAdminRecording] = useState(false);
  const [adminRecordSec, setAdminRecordSec] = useState(0);
  const adminMediaRecorderRef = useRef<MediaRecorder | null>(null);
  const adminAudioChunksRef = useRef<Blob[]>([]);
  const adminRecordTimerRef = useRef<number | null>(null);
  const adminImageInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setUsdToSyp(String(settings.usdToSypRate));
    setUsdToTry(String(settings.usdToTryRate || 34.5));
    if (settings.lowProviderBalanceThresholdUsd !== undefined) {
      setLowBalanceThreshold(String(settings.lowProviderBalanceThresholdUsd));
    }
  }, [settings.usdToSypRate, settings.usdToTryRate, settings.lowProviderBalanceThresholdUsd]);

  useEffect(() => {
    if (activeSection !== 'api_cloud' || !isSuperAdmin || !authToken) return;
    let cancelled = false;
    fetch('/api/admin/email-settings', {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        setEmailProvider(data.provider === 'brevo' ? 'brevo' : data.provider === 'none' ? 'none' : 'resend');
        setEmailFromName(String(data.fromName || 'alisim'));
        setEmailFromAddress(String(data.fromEmail || ''));
        setEmailHasApiKey(Boolean(data.hasApiKey));
        setEmailMaskedKey(String(data.maskedApiKey || ''));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeSection, isSuperAdmin, authToken]);

  const handleSaveEmailDeliveryConfig = async () => {
    if (!authToken) return;
    setSavingEmailCfg(true);
    setEmailFeedback(null);
    try {
      const res = await fetch('/api/admin/email-settings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          provider: emailProvider,
          fromName: emailFromName.trim() || 'alisim',
          fromEmail: emailFromAddress.trim(),
          apiKey: emailApiKeyInput.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setEmailFeedback({ type: 'error', text: data?.error || 'تعذر حفظ إعدادات البريد الإلكتروني.' });
      } else {
        setEmailHasApiKey(Boolean(data.hasApiKey));
        setEmailMaskedKey(String(data.maskedApiKey || ''));
        setEmailApiKeyInput('');
        setEmailFeedback({ type: 'success', text: 'تم حفظ إعدادات بوابة إرسال البريد الإلكتروني بنجاح.' });
      }
    } catch {
      setEmailFeedback({ type: 'error', text: 'تعذر الاتصال بالخادم.' });
    } finally {
      setSavingEmailCfg(false);
    }
  };

  const handleSendTestBrandedEmail = async () => {
    if (!authToken) return;
    setTestingEmailSend(true);
    setEmailFeedback(null);
    try {
      const res = await fetch('/api/admin/email-settings/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          toEmail: emailTestTarget.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setEmailFeedback({ type: 'error', text: data?.error || 'تعذر إرسال البريد التجريبي.' });
      } else {
        setEmailFeedback({ type: 'success', text: data?.message || 'تم إرسال رسالة الاختبار بنجاح!' });
      }
    } catch {
      setEmailFeedback({ type: 'error', text: 'تعذر الاتصال بالخادم.' });
    } finally {
      setTestingEmailSend(false);
    }
  };

  const fetchVouchersList = async () => {
    if (!authToken || !isSuperAdmin) return;
    setLoadingVouchers(true);
    try {
      const res = await fetch('/api/admin/vouchers', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        const data = await res.json();
        setVouchers(data.vouchers || []);
      }
    } finally {
      setLoadingVouchers(false);
    }
  };

  const fetchAuditLogsList = async () => {
    if (!authToken || !isSuperAdmin) return;
    setLoadingAudit(true);
    try {
      const res = await fetch('/api/admin/audit-logs', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        const data = await res.json();
        setAuditLogs(data.logs || []);
        setStaffDailySummary(data.dailySummary || []);
      }
    } finally {
      setLoadingAudit(false);
    }
  };

  const fetchResellersData = async () => {
    if (!authToken || !isSuperAdmin) return;
    setLoadingResellers(true);
    try {
      const res = await fetch('/api/admin/resellers', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        const data = await res.json();
        if (data.config) setResellerCfg(data.config);
        setResellerApps(data.applications || []);
        setActiveResellers(data.activeResellers || []);
      }
    } finally {
      setLoadingResellers(false);
    }
  };

  const fetchSecurityData = async () => {
    if (!authToken || !isSuperAdmin) return;
    setLoadingSecurity(true);
    try {
      const res = await fetch('/api/admin/security/overview', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        const data = await res.json();
        if (data.policy) setSecurityPolicy(data.policy);
        setRiskProfiles(data.riskProfiles || []);
        setFraudEvents(data.events || []);
      }
    } finally {
      setLoadingSecurity(false);
    }
  };

  const handleSaveResellerConfig = async () => {
    if (!authToken || !isSuperAdmin) return;
    setSavingResellerCfg(true);
    try {
      const res = await fetch('/api/admin/resellers/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(resellerCfg),
      });
      const data = await res.json();
      if (res.ok && data.config) {
        setResellerCfg(data.config);
        showSavedFeedback('تم حفظ شروط ونسب خصم برنامج البائعين بنجاح!');
      } else {
        showSavedFeedback(data.error || 'تعذر حفظ إعدادات برنامج البائعين.');
      }
    } finally {
      setSavingResellerCfg(false);
    }
  };

  const handleReviewResellerApp = async (appId: string, action: 'APPROVE' | 'REJECT') => {
    if (!authToken || !isSuperAdmin) return;
    const tier: ResellerTier = appReviewTier[appId] || 'SILVER';
    const customDisc = appReviewDiscount[appId] ? Number(appReviewDiscount[appId]) : undefined;
    const res = await fetch(`/api/admin/resellers/${encodeURIComponent(appId)}/review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        action,
        tier,
        discountPercent: customDisc,
        reason: appRejectReason[appId] || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      showSavedFeedback(data.error || 'تعذر معالجة طلب البائع.');
      return;
    }
    showSavedFeedback(
      action === 'APPROVE'
        ? 'تم اعتماد البائع وتفعيل خصم الجملة وشارة البائع المعتمد!'
        : 'تم رفض طلب الانضمام.'
    );
    fetchResellersData();
  };

  const handleSaveSecurityPolicy = async (patch?: Partial<SecurityPolicyConfig>) => {
    if (!authToken || !isSuperAdmin) return;
    const payload = { ...securityPolicy, ...(patch || {}) };
    setSavingSecurity(true);
    try {
      const res = await fetch('/api/admin/security/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok && data.policy) {
        setSecurityPolicy(data.policy);
        showSavedFeedback('تم تحديث سياسة الأمان ومكافحة الاحتيال بنجاح!');
      } else {
        showSavedFeedback(data.error || 'تعذر حفظ سياسة الأمان.');
      }
    } finally {
      setSavingSecurity(false);
    }
  };

  const handleSecurityUserAction = async (
    userId: string,
    action: 'UNBAN_RESET' | 'RESTRICT_24H' | 'PERMA_BAN'
  ) => {
    if (!authToken || !isSuperAdmin) return;
    const res = await fetch(`/api/admin/security/users/${encodeURIComponent(userId)}/action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ action }),
    });
    const data = await res.json();
    if (!res.ok) {
      showSavedFeedback(data.error || 'تعذر تنفيذ الإجراء الأمني.');
      return;
    }
    showSavedFeedback(
      action === 'UNBAN_RESET'
        ? 'تم فك التقييد وتصفير نقاط المخاطر للحساب.'
        : action === 'RESTRICT_24H'
        ? 'تم فرض تقييد 24 ساعة على الحساب.'
        : 'تم حظر الحساب نهائياً.'
    );
    fetchSecurityData();
  };

  const fetchKycRecords = async () => {
    if (!authToken) return;
    setLoadingKyc(true);
    try {
      const res = await fetch('/api/admin/kyc', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        const data = await res.json();
        setKycRecords(Array.isArray(data.records) ? data.records : []);
      }
    } catch {
      // ignore
    } finally {
      setLoadingKyc(false);
    }
  };


  const handleReviewKyc = async (userId: string, action: 'APPROVE' | 'REJECT') => {
    if (!authToken) return;
    setReviewingKycUserId(userId);
    try {
      const reason = (kycRejectReasonById[userId] || '').trim() || 'الصور غير واضحة، يرجى إعادة الإرسال';
      const res = await fetch(`/api/admin/kyc/${encodeURIComponent(userId)}/review`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ action, rejectionReason: reason }),
      });
      const data = await res.json();
      if (!res.ok) {
        showSavedFeedback(data.error || 'تعذر تنفيذ مراجعة الهوية.');
        return;
      }
      if (data.record) {
        setKycRecords((prev) => prev.map((r) => (r.userId === userId ? data.record : r)));
      }
      onUpdateManagedUsers(
        managedUsers.map((u) =>
          u.id === userId
            ? {
                ...u,
                kycStatus: action === 'APPROVE' ? 'APPROVED' : 'REJECTED',
                kycRejectionReason: action === 'REJECT' ? reason : null,
              }
            : u
        )
      );
      showSavedFeedback(
        action === 'APPROVE'
          ? 'تم اعتماد توثيق هوية المستخدم بنجاح ✓'
          : 'تم رفض طلب التوثيق وإشعار المستخدم بالسبب.'
      );
    } finally {
      setReviewingKycUserId(null);
    }
  };

  useEffect(() => {
    if (authToken) {
      fetchKycRecords();
      if (isSuperAdmin) {
        fetchResellersData();
        fetchSecurityData();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSuperAdmin, authToken]);

  const fetchBroadcastsData = async () => {
    if (!isSuperAdmin || !authToken) return;
    setLoadingBroadcasts(true);
    try {
      const res = await fetch('/api/admin/notifications/broadcasts', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        const data = await res.json();
        setBroadcastHistory(Array.isArray(data.broadcasts) ? data.broadcasts : []);
        if (data.counts) setBroadcastCounts(data.counts);
      }
    } catch {
      // ignore transient error
    } finally {
      setLoadingBroadcasts(false);
    }
  };

  const handleBroadcastImageFile = async (file?: File | null) => {
    if (!file) return;
    setBroadcastImageError(null);
    setCompressingBroadcastImage(true);
    try {
      const compressed = await compressPushNotificationImage(file);
      setBroadcastImageMeta(compressed);
    } catch (err: any) {
      setBroadcastImageError(err?.message || 'تعذر ضغط الصورة المختارة.');
    } finally {
      setCompressingBroadcastImage(false);
    }
  };

  const handleSendBroadcastNotification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin || !authToken) return;
    const titleAr = broadcastTitle.trim();
    const bodyAr = broadcastBody.trim();
    if (titleAr.length < 2 || bodyAr.length < 2) {
      showSavedFeedback('يرجى إدخال عنوان ونص واضحين للإشعار الدفعي.');
      return;
    }
    setSendingBroadcast(true);
    try {
      const res = await fetch('/api/admin/notifications/broadcast', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          titleAr,
          bodyAr,
          category: broadcastCategory,
          audience: broadcastAudience,
          imageDataUrl: broadcastImageMeta?.dataUrl || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showSavedFeedback(data.error || 'تعذر إرسال الإشعار الدفعي حالياً.');
        return;
      }
      setBroadcastTitle('');
      setBroadcastBody('');
      setBroadcastImageMeta(null);
      setBroadcastImageError(null);
      if (data.broadcast) {
        setBroadcastHistory((prev) => [data.broadcast, ...prev]);
      }
      showSavedFeedback(data.message || 'تم إرسال الإشعار الدفعي لجميع المشتركين بنجاح!');
    } catch {
      showSavedFeedback('تعذر الاتصال بالخادم لإرسال الإشعار الدفعي.');
    } finally {
      setSendingBroadcast(false);
    }
  };

  const fetchDigitalAdminOverview = useCallback(
    async (providerId = digitalProviderFilter, force = false) => {
      if (!authToken || !isSuperAdmin) return;
      setLoadingDigitalAdmin(true);
      try {
        const qs = new URLSearchParams();
        if (providerId && providerId !== 'all') qs.set('providerId', providerId);
        if (force) qs.set('force', '1');
        const res = await fetch(`/api/admin/digital/overview?${qs.toString()}`, {
          headers: { Authorization: `Bearer ${authToken}` },
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          if (Array.isArray(data.providers)) setDigitalProviders(data.providers);
          if (data.storeConfig) setDigitalStoreConfig(data.storeConfig);
          if (Array.isArray(data.orders)) setDigitalOrdersAdmin(data.orders);
          if (Array.isArray(data.catalog)) setDigitalCatalogAdmin(data.catalog);
          if (Array.isArray(data.customSections)) {
            setDigitalCustomSections(data.customSections);
            if (!manSectionId && data.customSections[0]?.id) {
              setManSectionId(data.customSections[0].id);
            }
          }
          if (Array.isArray(data.manualProducts)) setDigitalManualProducts(data.manualProducts);
        }
      } catch {
        // silent
      } finally {
        setLoadingDigitalAdmin(false);
      }
    },
    [authToken, isSuperAdmin, digitalProviderFilter, manSectionId]
  );

  const fetchDigitalWarmStatus = useCallback(async () => {
    if (!authToken || !isSuperAdmin) return;
    try {
      const res = await fetch('/api/admin/digital/ai-catalog/warm-status', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok && data.langs) {
        setDigitalWarmStatus({
          running: Boolean(data.running),
          activeLang: data.activeLang || null,
          lastError: data.lastError || null,
          langs: data.langs,
        });
      }
    } catch {
      // silent
    }
  }, [authToken, isSuperAdmin]);

  const handleStartDigitalWarmAll = async () => {
    if (!authToken || !isSuperAdmin) return;
    setTriggeringDigitalWarm(true);
    try {
      const res = await fetch('/api/admin/digital/ai-catalog/warm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ langs: ['ar', 'tr', 'en'] }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok && data.langs) {
        setDigitalWarmStatus({
          running: Boolean(data.running),
          activeLang: data.activeLang || null,
          lastError: data.lastError || null,
          langs: data.langs,
        });
        showSavedFeedback('بدأ تجهيز المنتجات في الخلفية لجميع اللغات (العربية، التركية، الإنجليزية).');
      }
    } catch {
      // silent
    } finally {
      setTriggeringDigitalWarm(false);
    }
  };

  const fetchDigitalWarrantyClaimsAdmin = useCallback(async () => {
    if (!authToken || !isSuperAdmin) return;
    setLoadingWarrantyClaims(true);
    try {
      const res = await fetch('/api/admin/digital/warranty-claims', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data?.claims)) {
        setDigitalWarrantyClaims(data.claims);
      }
    } catch {
      // silent
    } finally {
      setLoadingWarrantyClaims(false);
    }
  }, [authToken, isSuperAdmin]);

  const handleResolveWarrantyClaim = async (
    claimId: string,
    action: 'under_review' | 'replaced' | 'refunded' | 'rejected'
  ) => {
    if (!authToken || !isSuperAdmin) return;
    const draft = claimDrafts[claimId] || { note: '', replacement: '' };
    setResolvingClaimId(claimId);
    try {
      const res = await fetch(`/api/admin/digital/warranty-claims/${encodeURIComponent(claimId)}/resolve`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          action,
          adminNote: draft.note.trim() || undefined,
          replacementData: draft.replacement.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        showSavedFeedback('تم تحديث حالة طلب الضمان والتعويض وإشعار العميل.');
        await fetchDigitalWarrantyClaimsAdmin();
      } else {
        showSavedFeedback(data?.error || 'تعذر تحديث طلب الضمان.');
      }
    } catch {
      showSavedFeedback('تعذر الاتصال بالخادم.');
    } finally {
      setResolvingClaimId(null);
    }
  };

  const resetBotForm = () => {
    setEditingBotId(null);
    setBotFormName('');
    setBotFormBaseUrl('https://canboso.com');
    setBotFormApiKey('');
    setBotFormPriority(String((digitalProviders.length || 0) + 1));
    setBotFormMarkup('');
    setBotFormEnabled(true);
  };

  const handleSaveDigitalBot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !isSuperAdmin) return;
    if (!botFormName.trim()) {
      showSavedFeedback('يرجى إدخال اسم البوت أو المصدر.');
      return;
    }
    if (!editingBotId && !botFormApiKey.trim()) {
      showSavedFeedback('يرجى إدخال مفتاح API (tgb_...) للبوت الجديد.');
      return;
    }
    setSavingBot(true);
    try {
      const res = await fetch('/api/admin/digital/providers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          id: editingBotId || undefined,
          name: botFormName.trim(),
          baseUrl: botFormBaseUrl.trim() || 'https://canboso.com',
          apiKey: botFormApiKey.trim() || undefined,
          priority: Number(botFormPriority) || 1,
          markupPercent: botFormMarkup.trim() !== '' ? Number(botFormMarkup) : undefined,
          isEnabled: botFormEnabled,
          testNow: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showSavedFeedback(data.error || 'تعذر حفظ البوت.');
        return;
      }
      if (Array.isArray(data.providers)) setDigitalProviders(data.providers);
      showSavedFeedback(
        editingBotId
          ? `تم تحديث البوت "${botFormName.trim()}" ومزامنته بنجاح.`
          : `تمت إضافة البوت "${botFormName.trim()}" واختبار اتصاله بنجاح!`
      );
      resetBotForm();
      await fetchDigitalAdminOverview(digitalProviderFilter, true);
      onRefreshBootstrap?.();
    } catch {
      showSavedFeedback('تعذر الاتصال بالخادم لحفظ البوت.');
    } finally {
      setSavingBot(false);
    }
  };

  const handleToggleDigitalBotEnabled = async (bot: DigitalBotProviderView) => {
    if (!authToken || !isSuperAdmin) return;
    setSyncingBotId(bot.id);
    try {
      const res = await fetch('/api/admin/digital/providers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          id: bot.id,
          name: bot.name,
          baseUrl: bot.baseUrl,
          priority: bot.priority,
          markupPercent: bot.markupPercent,
          isEnabled: !bot.isEnabled,
          testNow: false,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.providers)) {
        setDigitalProviders(data.providers);
        showSavedFeedback(`تم ${!bot.isEnabled ? 'تفعيل' : 'إيقاف'} البوت "${bot.name}".`);
        await fetchDigitalAdminOverview(digitalProviderFilter, false);
        onRefreshBootstrap?.();
      }
    } finally {
      setSyncingBotId(null);
    }
  };

  const handleSyncDigitalBot = async (targetId: string) => {
    if (!authToken || !isSuperAdmin) return;
    setSyncingBotId(targetId);
    try {
      const res = await fetch(`/api/admin/digital/providers/${encodeURIComponent(targetId)}/sync`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.providers)) {
        setDigitalProviders(data.providers);
        showSavedFeedback(
          targetId === 'all'
            ? 'تمت مزامنة أرصدة ومنتجات جميع البوتات بنجاح.'
            : 'تمت مزامنة البوت وتحديث الرصيد والمنتجات.'
        );
        await fetchDigitalAdminOverview(digitalProviderFilter, true);
      }
    } finally {
      setSyncingBotId(null);
    }
  };

  const handleDeleteDigitalBot = async (bot: DigitalBotProviderView) => {
    if (!authToken || !isSuperAdmin) return;
    setSyncingBotId(bot.id);
    try {
      const res = await fetch(`/api/admin/digital/providers/${encodeURIComponent(bot.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.providers)) {
        setDigitalProviders(data.providers);
        if (editingBotId === bot.id) resetBotForm();
        showSavedFeedback(`تم حذف البوت "${bot.name}".`);
        await fetchDigitalAdminOverview('all', false);
        onRefreshBootstrap?.();
      }
    } finally {
      setSyncingBotId(null);
    }
  };

  const handleSaveDigitalStoreConfig = async () => {
    if (!authToken || !isSuperAdmin) return;
    setSavingDigitalConfig(true);
    try {
      const res = await fetch('/api/admin/digital/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(digitalStoreConfig),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.storeConfig) {
        setDigitalStoreConfig(data.storeConfig);
        showSavedFeedback('تم حفظ إعدادات متجر المنتجات الرقمية والتوجيه الذكي بنجاح.');
        await fetchDigitalAdminOverview(digitalProviderFilter, true);
        onRefreshBootstrap?.();
      }
    } finally {
      setSavingDigitalConfig(false);
    }
  };

  const handleSyncDigitalOrders = async () => {
    if (!authToken) return;
    setSyncingDigitalOrders(true);
    try {
      const res = await fetch('/api/admin/digital/sync-orders', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (Array.isArray(data.orders)) setDigitalOrdersAdmin(data.orders);
        const s = data.syncSummary || {};
        showSavedFeedback(
          `تم فحص الطلبات المعلقة: تسليم ${s.delivered || 0} · استرداد ${s.refunded || 0} · متبقي ${s.pending || 0}.`
        );
        onRefreshBootstrap?.();
      }
    } finally {
      setSyncingDigitalOrders(false);
    }
  };

  const resetSectionForm = () => {
    setEditingSectionId(null);
    setSecNameAr('');
    setSecNameEn('');
    setSecNameTr('');
    setSecDescAr('');
    setSecIconUrl('lucide:crown');
    setSecSortOrder(String((digitalCustomSections.length || 0) + 1));
    setSecIsEnabled(true);
  };

  const handleSaveDigitalSection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !isSuperAdmin) return;
    if (!secNameAr.trim()) {
      showSavedFeedback('يرجى إدخال اسم القسم.');
      return;
    }
    setSavingSection(true);
    try {
      const res = await fetch('/api/admin/digital/sections', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          id: editingSectionId || undefined,
          nameAr: secNameAr.trim(),
          nameEn: secNameEn.trim() || undefined,
          nameTr: secNameTr.trim() || undefined,
          descriptionAr: secDescAr.trim() || undefined,
          iconUrl: secIconUrl.trim() || 'lucide:layers',
          sortOrder: Number(secSortOrder) || 1,
          isEnabled: secIsEnabled,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showSavedFeedback(data.error || 'تعذر حفظ القسم.');
        return;
      }
      if (Array.isArray(data.customSections)) {
        setDigitalCustomSections(data.customSections);
      }
      if (data.section?.id && !manSectionId) {
        setManSectionId(data.section.id);
      }
      showSavedFeedback(editingSectionId ? 'تم تحديث القسم بنجاح.' : 'تمت إضافة القسم بنجاح.');
      resetSectionForm();
      await fetchDigitalAdminOverview(digitalProviderFilter, false);
      onRefreshBootstrap?.();
    } catch {
      showSavedFeedback('تعذر الاتصال بالخادم لحفظ القسم.');
    } finally {
      setSavingSection(false);
    }
  };

  const handleDeleteDigitalSection = async (sec: DigitalCustomSection) => {
    if (!authToken || !isSuperAdmin) return;
    try {
      const res = await fetch(`/api/admin/digital/sections/${encodeURIComponent(sec.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (Array.isArray(data.customSections)) setDigitalCustomSections(data.customSections);
        if (Array.isArray(data.manualProducts)) setDigitalManualProducts(data.manualProducts);
        if (editingSectionId === sec.id) resetSectionForm();
        showSavedFeedback(`تم حذف القسم "${sec.nameAr}".`);
        await fetchDigitalAdminOverview(digitalProviderFilter, false);
        onRefreshBootstrap?.();
      }
    } catch {
      showSavedFeedback('تعذر حذف القسم.');
    }
  };

  const resetManualProductForm = () => {
    setEditingManualProdId(null);
    setManNameAr('');
    setManNameEn('');
    setManNameTr('');
    setManDescAr('');
    setManIconUrl('');
    setManPriceUsd('5');
    setManStockCount('50');
    setManDeliveryEta('خلال 5 - 30 دقيقة');
    setManRequireInput(true);
    setManInputLabelAr('البريد الإلكتروني أو معرّف الحساب');
    setManIsEnabled(true);
  };

  const handleSaveManualProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !isSuperAdmin) return;
    const targetSecId = manSectionId || digitalCustomSections[0]?.id || '';
    if (!targetSecId) {
      showSavedFeedback('أنشئ قسماً يدوياً أولاً ثم أضف المنتجات داخله.');
      return;
    }
    if (!manNameAr.trim() || !(Number(manPriceUsd) > 0)) {
      showSavedFeedback('يرجى إدخال اسم المنتج والسعر بالدولار.');
      return;
    }
    setSavingManualProd(true);
    try {
      const res = await fetch('/api/admin/digital/manual-products', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          id: editingManualProdId || undefined,
          sectionId: targetSecId,
          nameAr: manNameAr.trim(),
          nameEn: manNameEn.trim() || undefined,
          nameTr: manNameTr.trim() || undefined,
          descriptionAr: manDescAr.trim(),
          iconUrl: manIconUrl.trim() || undefined,
          priceUsd: Number(manPriceUsd),
          stockCount: Number(manStockCount) || 0,
          deliveryEtaAr: manDeliveryEta.trim() || undefined,
          requireCustomerInput: manRequireInput,
          customerInputLabelAr: manRequireInput ? manInputLabelAr.trim() || undefined : undefined,
          isEnabled: manIsEnabled,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showSavedFeedback(data.error || 'تعذر حفظ المنتج اليدوي.');
        return;
      }
      if (Array.isArray(data.manualProducts)) {
        setDigitalManualProducts(data.manualProducts);
      }
      showSavedFeedback(editingManualProdId ? 'تم تحديث المنتج اليدوي بنجاح.' : 'تمت إضافة المنتج اليدوي بنجاح.');
      resetManualProductForm();
      await fetchDigitalAdminOverview(digitalProviderFilter, false);
      onRefreshBootstrap?.();
    } catch {
      showSavedFeedback('تعذر الاتصال بالخادم لحفظ المنتج.');
    } finally {
      setSavingManualProd(false);
    }
  };

  const handleDeleteManualProduct = async (prod: DigitalManualProduct) => {
    if (!authToken || !isSuperAdmin) return;
    try {
      const res = await fetch(`/api/admin/digital/manual-products/${encodeURIComponent(prod.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (Array.isArray(data.manualProducts)) setDigitalManualProducts(data.manualProducts);
        if (editingManualProdId === prod.id) resetManualProductForm();
        showSavedFeedback(`تم حذف المنتج "${prod.nameAr}".`);
        await fetchDigitalAdminOverview(digitalProviderFilter, false);
        onRefreshBootstrap?.();
      }
    } catch {
      showSavedFeedback('تعذر حذف المنتج اليدوي.');
    }
  };

  const handleFulfillManualOrder = async (orderId: string, action: 'deliver' | 'refund') => {
    if (!authToken) return;
    setFulfillingOrderId(orderId);
    try {
      const res = await fetch(`/api/admin/digital/orders/${encodeURIComponent(orderId)}/fulfill`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(
          action === 'deliver'
            ? {
                action: 'deliver',
                accountUser: fulfillAccountUser.trim() || undefined,
                accountPassword: fulfillAccountPass.trim() || undefined,
                deliveryNote: fulfillDeliveryNote.trim() || undefined,
              }
            : {
                action: 'refund',
                refundReason: fulfillDeliveryNote.trim() || 'تم إلغاء الطلب من الإدارة واسترداد المبلغ.',
              }
        ),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showSavedFeedback(data.error || 'تعذر تنفيذ الإجراء على الطلب.');
        return;
      }
      if (Array.isArray(data.orders)) setDigitalOrdersAdmin(data.orders);
      setFulfillOrderId(null);
      setFulfillAccountUser('');
      setFulfillAccountPass('');
      setFulfillDeliveryNote('');
      showSavedFeedback(action === 'deliver' ? 'تم تسليم الطلب وإشعار العميل بنجاح.' : 'تم إلغاء الطلب واسترداد المبلغ.');
      onRefreshBootstrap?.();
    } catch {
      showSavedFeedback('تعذر الاتصال بالخادم لتحديث الطلب.');
    } finally {
      setFulfillingOrderId(null);
    }
  };

  useEffect(() => {
    if (activeSection === 'kyc') {
      fetchKycRecords();
    } else if (activeSection === 'broadcast' && isSuperAdmin) {
      fetchBroadcastsData();
    } else if (activeSection === 'vouchers' && isSuperAdmin) {
      fetchVouchersList();
    } else if (activeSection === 'audit' && isSuperAdmin) {
      fetchAuditLogsList();
    } else if (activeSection === 'resellers' && isSuperAdmin) {
      fetchResellersData();
    } else if (activeSection === 'security' && isSuperAdmin) {
      fetchSecurityData();
    } else if (activeSection === 'bots_store' && isSuperAdmin) {
      fetchDigitalAdminOverview(digitalProviderFilter, false);
      fetchDigitalWarmStatus();
      fetchDigitalWarrantyClaimsAdmin();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSection, isSuperAdmin, authToken]);

  useEffect(() => {
    if (activeSection !== 'bots_store' || !isSuperAdmin || !digitalWarmStatus?.running) return;
    const t = setInterval(() => {
      void fetchDigitalWarmStatus();
    }, 4000);
    return () => clearInterval(t);
  }, [activeSection, isSuperAdmin, digitalWarmStatus?.running, fetchDigitalWarmStatus]);

  const handleOpenArchivedReceipt = async (reqItem: TopUpOrderRequest) => {
    const title = `إشعار دفع ${reqItem.userNameAr} — #${reqItem.referenceId}`;
    if (reqItem.receiptImageUrl) {
      setReceiptLightbox({ src: reqItem.receiptImageUrl, title });
      return;
    }
    if (reqItem.receiptArchiveId && authToken) {
      try {
        const res = await fetch(`/api/topups/receipt/${encodeURIComponent(reqItem.receiptArchiveId)}`, {
          headers: { Authorization: `Bearer ${authToken}` },
        });
        if (res.ok) {
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          setReceiptLightbox({ src: url, title });
        }
      } catch {
        showSavedFeedback('تعذر تحميل صورة الإشعار من الأرشيف المحمي.');
      }
    }
  };

  const handleCreateVouchers = async () => {
    if (!authToken || !isSuperAdmin) return;
    const amt = Number(voucherAmountUsd);
    if (!Number.isFinite(amt) || amt <= 0) {
      showSavedFeedback('يرجى إدخال قيمة صحيحة للقسيمة بالدولار.');
      return;
    }
    setCreatingVoucher(true);
    try {
      const res = await fetch('/api/admin/vouchers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          amountUsd: amt,
          quantity: voucherCustomCode.trim() ? 1 : Number(voucherQuantity) || 1,
          maxUses: Number(voucherMaxUses) || 1,
          expiryDays: Number(voucherExpiryDays) || 0,
          customCode: voucherCustomCode.trim() || undefined,
          prefix: voucherPrefix.trim() || 'ALIS',
          note: voucherNote.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showSavedFeedback(data.error || 'تعذر إنشاء القسيمة.');
        return;
      }
      setVouchers(data.vouchers || []);
      setVoucherCustomCode('');
      setVoucherNote('');
      const createdCount = Array.isArray(data.created) ? data.created.length : 1;
      showSavedFeedback(`تم توليد ${createdCount} قسيمة شحن بنجاح!`);
    } finally {
      setCreatingVoucher(false);
    }
  };

  const handleToggleVoucher = async (v: VoucherCodeItem) => {
    if (!authToken || !isSuperAdmin) return;
    const res = await fetch(`/api/admin/vouchers/${encodeURIComponent(v.id)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ isActive: !v.isActive }),
    });
    if (res.ok) {
      setVouchers((prev) =>
        prev.map((item) => (item.id === v.id ? { ...item, isActive: !v.isActive } : item))
      );
      showSavedFeedback(`تم ${!v.isActive ? 'تفعيل' : 'إيقاف'} القسيمة ${v.code}.`);
    }
  };

  const handleDeleteVoucher = async (v: VoucherCodeItem) => {
    if (!authToken || !isSuperAdmin) return;
    const res = await fetch(`/api/admin/vouchers/${encodeURIComponent(v.id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (res.ok) {
      setVouchers((prev) => prev.filter((item) => item.id !== v.id));
      showSavedFeedback(`تم حذف القسيمة ${v.code}.`);
    }
  };

  const copyVoucherCode = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedVoucherKey(key);
    setTimeout(() => setCopiedVoucherKey(null), 1500);
  };

  // Load support threads & subscribe to WebSocket for real-time updates
  useEffect(() => {
    if (!authToken) return;
    fetch('/api/support/admin/conversations', {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (Array.isArray(data?.conversations)) {
          setSupportThreads(data.conversations);
          if (!selectedThreadId && data.conversations[0]) {
            setSelectedThreadId(data.conversations[0].id);
          }
        }
      })
      .catch(() => {});

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws/support?token=${encodeURIComponent(
      authToken
    )}`;
    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(wsUrl);
      ws.onmessage = (evt) => {
        try {
          const payload = JSON.parse(evt.data);
          if (payload.type === 'chat:message' && payload.message && payload.conversationId) {
            const msg: SupportChatMessage = payload.message;
            setSupportThreads((prev) => {
              const exists = prev.some((c) => c.id === payload.conversationId);
              if (!exists) {
                if (payload.conversation) {
                  return [payload.conversation as SupportConversation, ...prev];
                }
                fetch('/api/support/admin/conversations', {
                  headers: { Authorization: `Bearer ${authToken}` },
                })
                  .then((r) => (r.ok ? r.json() : null))
                  .then((d) => {
                    if (Array.isArray(d?.conversations)) setSupportThreads(d.conversations);
                  })
                  .catch(() => {});
                return prev;
              }
              return prev.map((c) => {
                if (c.id !== payload.conversationId) return c;
                if (c.messages.some((m) => m.id === msg.id)) return c;
                return {
                  ...c,
                  messages: [...c.messages, msg],
                  updatedAt: msg.createdAt,
                };
              });
            });
          } else if (payload.type === 'chat:status' && payload.conversationId) {
            setSupportThreads((prev) =>
              prev.map((c) =>
                c.id === payload.conversationId ? { ...c, status: payload.status } : c
              )
            );
          } else if (payload.type === 'chat:deleted' && payload.conversationId) {
            setSupportThreads((prev) => prev.filter((c) => c.id !== payload.conversationId));
          }
        } catch {
          // ignore
        }
      };
    } catch {
      // ignore
    }
    return () => {
      try {
        ws?.close();
      } catch {
        // ignore
      }
    };
  }, [authToken]);

  const showSavedFeedback = (msg: string) => {
    setSavedBanner(msg);
    setTimeout(() => setSavedBanner(null), 3500);
  };

  const selectedThread =
    supportThreads.find((t) => t.id === selectedThreadId) || supportThreads[0] || null;

  const sendAdminReply = async (payload: {
    type: 'text' | 'image' | 'audio';
    text?: string;
    mediaDataUrl?: string;
    audioDurationSec?: number;
  }) => {
    if (!selectedThread || !authToken) return;
    setSendingReply(true);
    try {
      const res = await fetch('/api/support/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          conversationId: selectedThread.id,
          adminDisplayName: cmsConfig.supportAdminDisplayName,
          ...payload,
        }),
      });
      const data = await res.json();
      if (res.ok && data.conversation) {
        setSupportThreads((prev) =>
          prev.map((t) => (t.id === data.conversation.id ? data.conversation : t))
        );
        setReplyText('');
        setShowAdminEmoji(false);
      }
    } finally {
      setSendingReply(false);
    }
  };

  const handleAdminImagePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !file.type.startsWith('image/') || file.size > 2 * 1024 * 1024) {
      showSavedFeedback('يرجى اختيار صورة صالحة بحجم أقل من 2 ميجابايت.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        sendAdminReply({ type: 'image', mediaDataUrl: reader.result });
      }
    };
    reader.readAsDataURL(file);
  };

  const startAdminRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      adminAudioChunksRef.current = [];
      let sec = 0;
      setAdminRecordSec(0);
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) adminAudioChunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (adminRecordTimerRef.current) {
          window.clearInterval(adminRecordTimerRef.current);
          adminRecordTimerRef.current = null;
        }
        const blob = new Blob(adminAudioChunksRef.current, { type: rec.mimeType || 'audio/webm' });
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            sendAdminReply({
              type: 'audio',
              mediaDataUrl: reader.result,
              audioDurationSec: Math.max(1, sec),
            });
          }
        };
        reader.readAsDataURL(blob);
      };
      adminMediaRecorderRef.current = rec;
      rec.start();
      setAdminRecording(true);
      adminRecordTimerRef.current = window.setInterval(() => {
        sec += 1;
        setAdminRecordSec(sec);
        if (sec >= 60) {
          rec.stop();
          setAdminRecording(false);
        }
      }, 1000);
    } catch {
      showSavedFeedback('تعذر الوصول للميكروفون.');
    }
  };

  const stopAdminRecording = () => {
    if (adminMediaRecorderRef.current && adminRecording) {
      adminMediaRecorderRef.current.stop();
      setAdminRecording(false);
    }
  };

  const handleToggleThreadStatus = async (thread: SupportConversation) => {
    const nextStatus = thread.status === 'OPEN' ? 'RESOLVED' : 'OPEN';
    const res = await fetch('/api/support/admin/status', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ conversationId: thread.id, status: nextStatus }),
    });
    if (res.ok) {
      setSupportThreads((prev) =>
        prev.map((t) => (t.id === thread.id ? { ...t, status: nextStatus } : t))
      );
      showSavedFeedback(nextStatus === 'RESOLVED' ? 'تم إغلاق التذكرة كمكتملة.' : 'تم إعادة فتح التذكرة.');
    }
  };

  const handleDeleteThread = async (threadId: string) => {
    const res = await fetch(`/api/support/admin/${encodeURIComponent(threadId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (res.ok) {
      setSupportThreads((prev) => prev.filter((t) => t.id !== threadId));
      if (selectedThreadId === threadId) setSelectedThreadId(null);
      showSavedFeedback('تم حذف محادثة الدعم.');
    }
  };

  // KPIs
  const completedSms = activeSmsOrders.filter(
    (o) => o.status === 'SMS_RECEIVED' || o.status === 'COMPLETED'
  );
  const activeSms = activeSmsOrders.filter((o) =>
    ['WAITING_SMS', 'READY_SENT', 'WAIT_RETRY', 'WAIT_RESEND'].includes(o.status)
  );
  const validESims = activeESimOrders.filter((e) => e.status !== 'CANCELLED');
  const pendingTopUps = topUpRequests.filter((r) => r.status === 'PENDING');
  const openSupportCount = supportThreads.filter((t) => t.status === 'OPEN').length;

  const totalSalesUsd =
    completedSms.reduce((acc, o) => acc + o.priceUsd, 0) +
    validESims.reduce((acc, e) => acc + e.priceUsd, 0);

  const netProfitUsd =
    completedSms.reduce((acc, o) => {
      const base = o.baseCostUsd ?? o.priceUsd / (1 + settings.smsMarkupPercent / 100);
      return acc + Math.max(0, o.priceUsd - base);
    }, 0) +
    validESims.reduce((acc, e) => {
      const base = e.baseCostUsd ?? e.priceUsd / (1 + settings.esimMarkupPercent / 100);
      return acc + Math.max(0, e.priceUsd - base);
    }, 0);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return managedUsers;
    return managedUsers.filter(
      (u) =>
        u.nameAr.toLowerCase().includes(q) ||
        u.emailOrPhone.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q)
    );
  }, [managedUsers, userSearch]);

  const filteredAdminSms = useMemo(() => {
    const q = adminOrderSearch.trim().toLowerCase();
    if (!q) return activeSmsOrders;
    return activeSmsOrders.filter(
      (o) =>
        o.phoneNumber.toLowerCase().includes(q) ||
        o.serviceNameAr.toLowerCase().includes(q) ||
        o.activationId.toLowerCase().includes(q)
    );
  }, [activeSmsOrders, adminOrderSearch]);

  const filteredAdminESim = useMemo(() => {
    const q = adminOrderSearch.trim().toLowerCase();
    if (!q) return activeESimOrders;
    return activeESimOrders.filter(
      (e) =>
        e.countryNameAr.toLowerCase().includes(q) ||
        e.iccid.toLowerCase().includes(q)
    );
  }, [activeESimOrders, adminOrderSearch]);

  const handleSaveGlobalPricingOrApi = async () => {
    const parsedSms = Number(smsMarkup);
    const parsedEsim = Number(esimMarkup);
    if (!Number.isFinite(parsedSms) || parsedSms < 0 || !Number.isFinite(parsedEsim) || parsedEsim < 0) {
      setPricingSaveFeedback({
        type: 'error',
        text: 'يرجى إدخال نسب ربح صحيحة (0% أو أكبر).',
      });
      return;
    }
    setSavingSettings(true);
    setPricingSaveFeedback(null);
    try {
      const ok = await onSaveSettings({
        grizzlyApiKey: apiKeyInput.trim() || undefined,
        syriaTodayApiKey: syriaTodayKeyInput.trim() || undefined,
        smsMarkupPercent: parsedSms,
        esimMarkupPercent: parsedEsim,
        usdToSypRate: Number(usdToSyp),
        usdToTryRate: Number(usdToTry),
        usdToUsdtRate: Number(usdToUsdt),
        rubToUsdRate: Number(rubToUsd),
        lowProviderBalanceThresholdUsd: Number(lowBalanceThreshold) || 10,
      });
      if (ok !== false) {
        setApiKeyInput('');
        setSyriaTodayKeyInput('');
        const msg = `تم الحفظ بنجاح ✓ (ربح SMS: ${parsedSms}% · ربح eSIM: ${parsedEsim}%) وتم تطبيق الأسعار فوراً.`;
        showSavedFeedback(msg);
        setPricingSaveFeedback({ type: 'success', text: msg });
      } else {
        setPricingSaveFeedback({
          type: 'error',
          text: 'تعذر حفظ نسب الربح على الخادم. يرجى المحاولة مجدداً.',
        });
      }
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveAutoPayAddresses = async () => {
    const cleanPayId = binancePayIdInput.trim();
    const cleanTrc20 = usdtTrc20Input.trim();
    const cleanBep20 = usdtBep20Input.trim();

    if (cleanTrc20 && !/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(cleanTrc20)) {
      showSavedFeedback('عنوان محفظة TRC20 غير صالح (يجب أن يبدأ بحرف T ويتكون من 34 محرفاً).');
      return;
    }
    if (cleanBep20 && !/^0x[a-fA-F0-9]{40}$/.test(cleanBep20)) {
      showSavedFeedback('عنوان محفظة BEP20 غير صالح (يجب أن يبدأ بـ 0x ويتكون من 42 محرفاً سداسياً).');
      return;
    }

    setSavingAutoPayAddrs(true);
    try {
      const ok = await onSaveSettings({
        binancePayId: cleanPayId,
        binanceUsdtTrc20: cleanTrc20,
        binanceUsdtBep20: cleanBep20,
      });
      if (ok === false) return;

      onUpdatePaymentGateways(
        paymentGateways.map((g) => {
          if (g.code === 'binance') {
            return {
              ...g,
              accountAddress: cleanPayId,
              qrCodeText: cleanPayId ? `BINANCEPAY:${cleanPayId}` : '',
            };
          }
          if (g.code === 'usdt_trc20') {
            return { ...g, accountAddress: cleanTrc20, qrCodeText: cleanTrc20 };
          }
          if (g.code === 'usdt_bep20') {
            return { ...g, accountAddress: cleanBep20, qrCodeText: cleanBep20 };
          }
          return g;
        })
      );
      showSavedFeedback('تم حفظ ومزامنة عناوين المحافظ في قاعدة البيانات بنجاح!');
    } finally {
      setSavingAutoPayAddrs(false);
    }
  };

  const handleSaveGatewaysToDatabase = async () => {
    for (const gw of paymentGateways) {
      if (!String(gw.nameAr || '').trim()) {
        showSavedFeedback('يرجى إدخال اسم صالح لكل طريقة دفع قبل الحفظ.');
        return;
      }
      const minAmt = Number(gw.minTopUpAmount);
      if (!Number.isFinite(minAmt) || minAmt <= 0) {
        showSavedFeedback(`يرجى إدخال أقل مبلغ شحن صالح (أكبر من 0) لطريقة الدفع "${gw.nameAr}".`);
        return;
      }
    }

    const normalizedGateways = paymentGateways.map((g) => ({
      ...g,
      nameAr: String(g.nameAr || '').trim(),
      accountHolder: String(g.accountHolder || '').trim(),
      minTopUpAmount: Number(g.minTopUpAmount) > 0 ? Number(g.minTopUpAmount) : 1,
    }));

    const trcGw = normalizedGateways.find((g) => g.code.toLowerCase() === 'usdt_trc20');
    const bepGw = normalizedGateways.find((g) => g.code.toLowerCase() === 'usdt_bep20');
    const binGw = normalizedGateways.find((g) => g.code.toLowerCase() === 'binance');
    const shamGw = normalizedGateways.find((g) => g.code.toLowerCase() === 'shamcash');
    const syrGw = normalizedGateways.find((g) => g.code.toLowerCase() === 'syriatel');

    const trcAddr = String(trcGw?.accountAddress || '').trim();
    const bepAddr = String(bepGw?.accountAddress || '').trim();
    if (trcAddr && !/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(trcAddr)) {
      showSavedFeedback('عنوان محفظة TRC20 غير صالح (يجب أن يبدأ بحرف T ويتكون من 34 محرفاً).');
      return;
    }
    if (bepAddr && !/^0x[a-fA-F0-9]{40}$/.test(bepAddr)) {
      showSavedFeedback('عنوان محفظة BEP20 غير صالح (يجب أن يبدأ بـ 0x ويتكون من 42 محرفاً سداسياً).');
      return;
    }

    onUpdatePaymentGateways(normalizedGateways);
    setSavingGatewaysDb(true);
    try {
      await onTriggerFullSupabaseSync(normalizedGateways);
      const payload: Record<string, unknown> = {};
      if (binGw) payload.binancePayId = String(binGw.accountAddress || '').trim();
      if (trcGw) payload.binanceUsdtTrc20 = trcAddr;
      if (bepGw) payload.binanceUsdtBep20 = bepAddr;
      if (shamGw) {
        payload.shamcashWalletAddress = String(shamGw.accountAddress || '').trim();
        payload.shamcashAccountHolder = String(shamGw.accountHolder || '').trim();
      }
      if (syrGw) {
        payload.syriatelMerchantCode = String(syrGw.accountAddress || '').trim();
        payload.syriatelMerchantName = String(syrGw.accountHolder || '').trim();
      }
      if (Object.keys(payload).length > 0) {
        await onSaveSettings(payload);
      }
      showSavedFeedback('تم حفظ جميع تعديلات طرق الدفع (الاسم، المستفيد، أقل مبلغ، العناوين) في قاعدة البيانات بنجاح!');
    } finally {
      setSavingGatewaysDb(false);
    }
  };

  const handleFetchSyriaToday = async () => {
    setSyncingSyriaToday(true);
    try {
      const res = await onSyncSyriaTodayRates();
      if (res.usdToSypRate) setUsdToSyp(String(res.usdToSypRate));
      if (res.usdToTryRate) setUsdToTry(String(res.usdToTryRate));
      showSavedFeedback(res.message);
    } finally {
      setSyncingSyriaToday(false);
    }
  };

  const handleAddPricingOverride = () => {
    const targetName =
      ovrTargetType === 'service'
        ? services.find((s) => s.code === ovrTargetCode)?.nameAr || ovrTargetCode
        : countries.find((c) => c.id === ovrTargetCode)?.nameAr || ovrTargetCode;

    const newRule: PricingOverrideRule = {
      id: `ovr-${Date.now()}`,
      targetType: ovrTargetType,
      targetCode: ovrTargetCode,
      targetNameAr: targetName,
      customMarkupPercent: ovrCustomMarkup ? Number(ovrCustomMarkup) : null,
      fixedPriceUsd: ovrFixedUsd ? Number(ovrFixedUsd) : null,
      isHidden: false,
      updatedAt: Date.now(),
    };

    const filtered = pricingOverrides.filter(
      (r) => !(r.targetType === ovrTargetType && r.targetCode === ovrTargetCode)
    );
    onUpdatePricingOverrides([newRule, ...filtered]);
    setOvrCustomMarkup('');
    setOvrFixedUsd('');
    showSavedFeedback(`تم حفظ قاعدة التسعير المخصصة لـ ${targetName}.`);
  };

  const handleImageFileToDataUrl = (
    file: File | undefined,
    maxBytes: number,
    onLoaded: (dataUrl: string) => void
  ) => {
    if (!file) return;
    const allowed = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
    if (!allowed.includes(file.type)) {
      showSavedFeedback('يرجى اختيار صورة بصيغة PNG أو JPG أو WEBP فقط.');
      return;
    }
    if (file.size > Math.max(maxBytes, 5 * 1024 * 1024)) {
      showSavedFeedback('حجم الصورة كبير جداً (الحد الأقصى 5MB).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      const rawDataUrl = reader.result;
      const isIcon = maxBytes <= 600_000;
      const targetMaxDim = isIcon ? 160 : 480;
      const img = new Image();
      img.onload = () => {
        try {
          const natW = img.naturalWidth || targetMaxDim;
          const natH = img.naturalHeight || targetMaxDim;
          const scale = Math.min(1, targetMaxDim / Math.max(natW, natH));
          const w = Math.max(1, Math.round(natW * scale));
          const h = Math.max(1, Math.round(natH * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            onLoaded(rawDataUrl);
            return;
          }
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, w, h);
          const compressed = isIcon
            ? canvas.toDataURL('image/webp', 0.86)
            : canvas.toDataURL('image/png');
          const outUrl =
            compressed.startsWith('data:image/') && compressed.length < rawDataUrl.length
              ? compressed
              : rawDataUrl;
          onLoaded(outUrl);
        } catch {
          onLoaded(rawDataUrl);
        }
      };
      img.onerror = () => onLoaded(rawDataUrl);
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  };

  const handleAddUser = async () => {
    if (!isSuperAdmin) return;
    if (!newUserName.trim() || !newUserContact.trim()) {
      showSavedFeedback('يرجى إدخال الاسم والبريد الإلكتروني.');
      return;
    }

    // If a valid email & password are provided, create a genuine server-backed account so Moderator/Admin can sign in!
    if (newUserContact.includes('@') && newUserPassword.trim().length >= 6) {
      setCreatingStaff(true);
      try {
        const res = await fetch('/api/admin/staff', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            nameAr: newUserName.trim(),
            email: newUserContact.trim().toLowerCase(),
            password: newUserPassword.trim(),
            role: newUserRole,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          showSavedFeedback(data.error || 'تعذر إنشاء الحساب على الخادم.');
          return;
        }
        const created: ManagedUserAccount = {
          ...data.user,
          isCurrentSession: false,
        };
        onUpdateManagedUsers([
          created,
          ...managedUsers.filter(
            (u) => u.emailOrPhone.toLowerCase() !== created.emailOrPhone.toLowerCase()
          ),
        ]);
        setNewUserName('');
        setNewUserContact('');
        setNewUserPassword('');
        showSavedFeedback(
          `تم إنشاء حساب ${
            newUserRole === 'MODERATOR' ? 'المشرف' : newUserRole === 'ADMIN' ? 'المدير' : 'العضو'
          } بنجاح ويمكنه تسجيل الدخول فوراً!`
        );
        return;
      } catch {
        showSavedFeedback('تعذر الاتصال بالخادم لإنشاء الحساب.');
        return;
      } finally {
        setCreatingStaff(false);
      }
    }

    if (newUserRole !== 'USER' && newUserPassword.trim().length < 6) {
      showSavedFeedback('لإضافة مشرف أو مدير، أدخل بريداً إلكترونياً وكلمة مرور (6 محارف على الأقل) ليتمكن من تسجيل الدخول.');
      return;
    }

    const newUser: ManagedUserAccount = {
      id: `usr-${Date.now()}`,
      nameAr: newUserName.trim(),
      emailOrPhone: newUserContact.trim() || 'user@alisms.io',
      balanceUsd: 0,
      totalSpentUsd: 0,
      ordersCount: 0,
      role: newUserRole,
      isCurrentSession: false,
      lastActiveAt: Date.now(),
    };
    onUpdateManagedUsers([newUser, ...managedUsers]);
    setNewUserName('');
    setNewUserContact('');
    setNewUserPassword('');
    showSavedFeedback('تم إضافة الحساب الجديد إلى قائمة المستخدمين.');
  };

  const handleUpdateUserRole = async (u: ManagedUserAccount, role: UserRole) => {
    if (!isSuperAdmin) return;
    if (u.role === 'ADMIN' || u.isProtectedAdmin) {
      showSavedFeedback('حساب المدير العام محمي بشكل دائم ولا يمكن تغيير دوره.');
      return;
    }
    try {
      const res = await fetch(`/api/admin/staff/${encodeURIComponent(u.id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ role }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        showSavedFeedback(err.error || 'تعذر تحديث الدور على الخادم.');
        return;
      }
      const data = await res.json().catch(() => ({}));
      const updatedUser = data?.user;
      onUpdateManagedUsers(
        managedUsers.map((usr) =>
          usr.id === u.id
            ? {
                ...usr,
                role,
                resellerTier: updatedUser?.resellerTier ?? (role === 'RESELLER' ? 'SILVER' : null),
                resellerDiscountPercent:
                  updatedUser?.resellerDiscountPercent ??
                  (role === 'RESELLER' ? resellerCfg.silverDiscountPercent : 0),
              }
            : usr
        )
      );
    } catch {
      onUpdateManagedUsers(managedUsers.map((usr) => (usr.id === u.id ? { ...usr, role } : usr)));
    }
    showSavedFeedback(
      `تم تحديث دور ${u.nameAr} إلى ${
        role === 'ADMIN'
          ? 'مدير عام'
          : role === 'MODERATOR'
          ? 'مشرف'
          : role === 'RESELLER'
          ? 'بائع معتمد'
          : 'عضو'
      }.`
    );
  };

  const handleAddDraftField = () => {
    if (!draftFieldLabel.trim()) return;
    const item: PaymentGatewayCustomField = {
      id: `cf-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      labelAr: draftFieldLabel.trim(),
      placeholder: draftFieldPlaceholder.trim() || undefined,
      type: draftFieldType,
      required: draftFieldRequired,
    };
    setNewGwFields((prev) => [...prev, item]);
    setDraftFieldLabel('');
    setDraftFieldPlaceholder('');
  };

  const handleAddGateway = async () => {
    if (!isSuperAdmin || !newGwName.trim() || !newGwAddress.trim()) return;
    const gw: PaymentGatewayConfig = {
      id: `gw-${Date.now()}`,
      code: newGwName.toLowerCase().replace(/\s+/g, '_'),
      nameAr: newGwName.trim(),
      accountAddress: newGwAddress.trim(),
      accountHolder: newGwHolder.trim() || cmsConfig.platformName,
      qrCodeText: newGwAddress.trim(),
      iconUrl: newGwIconUrl.trim() || undefined,
      qrImageUrl: newGwQrImageUrl.trim() || undefined,
      minTopUpAmount: Number(newGwMin) || 1,
      currency: newGwCurrency,
      isEnabled: true,
      isAutomated: false,
      showInstantBadge: newGwShowInstantBadge,
      showVerificationBadge: newGwShowVerificationBadge,
      allowReceiptUpload: newGwAllowReceipt,
      requireReceiptUpload: newGwRequireReceipt,
      customFields: newGwFields,
      instructionsAr:
        newGwInstructions.trim() ||
        `قم بالتحويل إلى ${newGwAddress.trim()} ثم أدخل رقم الإشعار وارفع صورة التحويل.`,
    };
    const nextGateways = [...paymentGateways, gw];
    onUpdatePaymentGateways(nextGateways);
    setNewGwName('');
    setNewGwAddress('');
    setNewGwHolder('');
    setNewGwInstructions('');
    setNewGwIconUrl('');
    setNewGwQrImageUrl('');
    setNewGwShowInstantBadge(false);
    setNewGwShowVerificationBadge(false);
    setNewGwFields([]);
    await onTriggerFullSupabaseSync(nextGateways);
    showSavedFeedback('تمت إضافة وحفظ طريقة الشحن الجديدة مع الشارات والـ QR في قاعدة البيانات بنجاح!');
  };

  const handleAddCustomPlan = async () => {
    const baseUsd = Number(newPlanBaseUsd) || 5;
    const dataGb = Number(newPlanDataGb) || 10;
    const finalUsd = Number((baseUsd * (1 + settings.esimMarkupPercent / 100)).toFixed(2));
    const planPayload: ESimPlan = {
      id: `custom-esim-${Date.now()}`,
      nameEn: `${newPlanCountryAr} ${dataGb}GB`,
      countryId: newPlanIso2,
      countryNameAr: newPlanCountryAr,
      countryNameEn: newPlanIso2,
      iso2: newPlanIso2.toUpperCase(),
      region: 'local',
      countriesCount: 1,
      coveredCountries: [
        { iso2: newPlanIso2.toUpperCase(), nameAr: newPlanCountryAr, nameEn: newPlanIso2 },
      ],
      dataAmountGb: dataGb,
      dataLabelAr: `${dataGb} جيجابايت`,
      validityDays: Number(newPlanValidity) || 30,
      networkType: '5G',
      tetheringAllowed: true,
      providerName: `${cmsConfig.platformName} Direct`,
      baseCostUsd: baseUsd,
      finalPriceUsd: finalUsd,
      finalPriceSyp: Math.round(finalUsd * settings.usdToSypRate),
      stockCount: 0,
      isCustomAdminPlan: true,
      isAvailable: true,
    };
    setSavingEsimAction(true);
    try {
      const res = await fetch('/api/admin/esim/custom-plans', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({ plan: planPayload }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        showSavedFeedback(data?.error || 'تعذر حفظ باقة الـ eSIM في قاعدة البيانات.');
        return;
      }
      const savedPlan = data?.plan ? { ...planPayload, ...data.plan } : planPayload;
      onUpdateCustomESimPlans([savedPlan, ...customESimPlans]);
      showSavedFeedback('تم نشر وحفظ باقة الـ eSIM المخصصة في المتجر وقاعدة البيانات.');
    } catch {
      showSavedFeedback('حدث خطأ أثناء الاتصال بالخادم لحفظ الباقة.');
    } finally {
      setSavingEsimAction(false);
    }
  };

  const handleDeleteCustomPlan = async (planId: string) => {
    try {
      const res = await fetch(`/api/admin/esim/custom-plans/${encodeURIComponent(planId)}`, {
        method: 'DELETE',
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      if (!res.ok) {
        showSavedFeedback('تعذر حذف الباقة من الخادم.');
        return;
      }
      onUpdateCustomESimPlans(customESimPlans.filter((p) => p.id !== planId));
      showSavedFeedback('تم حذف باقة الـ eSIM بنجاح.');
    } catch {
      showSavedFeedback('حدث خطأ أثناء حذف الباقة.');
    }
  };

  const handleAddLpaItem = async () => {
    if (!newLpaSmdp.trim() || !newLpaCode.trim()) {
      showSavedFeedback('يرجى إدخال عنوان SM-DP+ ورمز التفعيل (Activation Code).');
      return;
    }
    const cleanIso = (newLpaIso2 || 'ANY').trim().toUpperCase();
    const itemPayload: ESimLpaInventoryItem = {
      id: `lpa-${Date.now()}`,
      planId: cleanIso === 'ANY' ? 'ANY' : `esim-${cleanIso.toLowerCase()}`,
      countryNameAr: newLpaCountryAr.trim() || cleanIso,
      iso2: cleanIso,
      dataLabelAr: newLpaDataLabel.trim(),
      smdpAddress: newLpaSmdp.trim(),
      activationCode: newLpaCode.trim(),
      lpaString: `LPA:1$${newLpaSmdp.trim()}$${newLpaCode.trim()}`,
      iccid: newLpaIccid.trim() || 'N/A',
      isUsed: false,
      addedAt: Date.now(),
    };
    setSavingEsimAction(true);
    try {
      const res = await fetch('/api/admin/esim/lpa', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({ item: itemPayload }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        showSavedFeedback(data?.error || 'تعذر حفظ كود LPA في المخزون.');
        return;
      }
      const savedItem = data?.item || itemPayload;
      onUpdateLpaInventory([savedItem, ...lpaInventory]);
      setNewLpaCode('');
      setNewLpaIccid('');
      showSavedFeedback('تمت إضافة وحفظ كود LPA في مخزون التسليم الفوري بقاعدة البيانات.');
    } catch {
      showSavedFeedback('حدث خطأ أثناء الاتصال بالخادم لحفظ كود LPA.');
    } finally {
      setSavingEsimAction(false);
    }
  };

  const handleDeleteLpaItem = async (itemId: string) => {
    try {
      const res = await fetch(`/api/admin/esim/lpa/${encodeURIComponent(itemId)}`, {
        method: 'DELETE',
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      if (!res.ok) {
        showSavedFeedback('تعذر حذف كود LPA من المخزون.');
        return;
      }
      onUpdateLpaInventory(lpaInventory.filter((i) => i.id !== itemId));
      showSavedFeedback('تم حذف كود LPA من المخزون بنجاح.');
    } catch {
      showSavedFeedback('حدث خطأ أثناء حذف كود LPA.');
    }
  };

  const handleCopyGrizzlyConsoleSnippet = () => {
    const snippet = 'copy(document.cookie)';
    navigator.clipboard.writeText(snippet).catch(() => {});
    setCopiedGrizzlySnippet(true);
    setTimeout(() => setCopiedGrizzlySnippet(false), 2000);
  };

  const handleCopyGrizzlyMobileBookmarklet = () => {
    const bookmarklet =
      "javascript:(function(){var v=document.cookie.split('; ').filter(function(x){return/^(authToken|refreshToken)=/.test(x)}).join('; ')||document.cookie;var t=document.createElement('textarea');t.value=v;t.style='position:fixed;top:12%;left:5%;width:90%;height:190px;z-index:2147483647;background:#0b1220;color:#22d3ee;padding:12px;border:3px solid #06b6d4;border-radius:12px;font-size:13px';t.onclick=function(){t.select();if(navigator.clipboard)navigator.clipboard.writeText(v)};document.body.appendChild(t);t.focus();t.select();})()";
    navigator.clipboard.writeText(bookmarklet).catch(() => {});
    setCopiedGrizzlyBookmarklet(true);
    setTimeout(() => setCopiedGrizzlyBookmarklet(false), 2200);
  };

  const handleSaveGrizzlyEsimSession = async () => {
    if (
      !grizzlyRawSessionInput.trim() &&
      !grizzlyAccessTokenInput.trim() &&
      !grizzlyRefreshTokenInput.trim()
    ) {
      setGrizzlyEsimFeedback({
        type: 'error',
        text: 'يرجى لصق نص الكوكيز أو إدخال Access Token / Refresh Token أولاً.',
      });
      return;
    }
    setSavingGrizzlyEsimSession(true);
    setGrizzlyEsimFeedback(null);
    try {
      const res = await fetch('/api/admin/esim/grizzly-session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          rawSession: grizzlyRawSessionInput.trim() || undefined,
          accessToken: grizzlyAccessTokenInput.trim() || undefined,
          refreshToken: grizzlyRefreshTokenInput.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setGrizzlyEsimFeedback({
          type: 'error',
          text: data.error || 'تعذر التحقق من جلسة غرزلي.',
        });
        await onRefreshBootstrap?.();
        return;
      }
      setGrizzlyRawSessionInput('');
      setGrizzlyAccessTokenInput('');
      setGrizzlyRefreshTokenInput('');
      const deliveredCount = Number(data?.syncSummary?.delivered || 0);
      const refundedCount = Number(data?.syncSummary?.refunded || 0);
      const modeLabel =
        data.grizzlyEsimSessionMode === 'AUTO_REFRESH'
          ? 'مع تجديد تلقائي مستمر للجلسة ✓'
          : 'توكن مباشر فقط (يُنصح بإرفاق refreshToken لتفادي انتهاء الصلاحية)';
      setGrizzlyEsimFeedback({
        type: 'success',
        text: `تم ربط حساب غرزلي بنجاح (${modeLabel})${
          deliveredCount > 0 ? ` — وتم تسليم ${deliveredCount} شريحة معلّقة تلقائياً!` : ''
        }${refundedCount > 0 ? ` — واسترداد ${refundedCount} طلب ملغى من المصدر.` : ''}`,
      });
      showSavedFeedback('تم ربط جلسة eSIM التلقائية مع غرزلي بنجاح!');
      await onRefreshBootstrap?.();
    } catch {
      setGrizzlyEsimFeedback({
        type: 'error',
        text: 'حدث خطأ في الاتصال أثناء فحص الجلسة.',
      });
    } finally {
      setSavingGrizzlyEsimSession(false);
    }
  };

  const handleDisconnectGrizzlyEsimSession = async () => {
    setSavingGrizzlyEsimSession(true);
    setGrizzlyEsimFeedback(null);
    try {
      const res = await fetch('/api/admin/esim/grizzly-session', {
        method: 'DELETE',
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      if (res.ok) {
        setGrizzlyEsimFeedback({
          type: 'success',
          text: 'تم فصل جلسة غرزلي التلقائية من الخادم.',
        });
        await onRefreshBootstrap?.();
      }
    } finally {
      setSavingGrizzlyEsimSession(false);
    }
  };

  const handleSyncGrizzlyEsimNow = async () => {
    setSyncingGrizzlyEsimNow(true);
    setGrizzlyEsimFeedback(null);
    try {
      const res = await fetch('/api/admin/esim/sync-now', {
        method: 'POST',
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      const data = await res.json();
      if (!res.ok) {
        setGrizzlyEsimFeedback({
          type: 'error',
          text: data.error || 'تعذرت المزامنة مع غرزلي.',
        });
        return;
      }
      const sum = data?.syncSummary || {};
      const msg = `اكتملت المزامنة من غرزلي: ${Number(sum.delivered || 0)} جاهزة ومُسلّمة، ${Number(
        sum.pending || 0
      )} قيد المعالجة، ${Number(sum.refunded || 0)} مستردة.`;
      setGrizzlyEsimFeedback({
        type: sum.error ? 'error' : 'success',
        text: sum.error ? `${msg} (${sum.error})` : msg,
      });
      showSavedFeedback(msg);
      await onRefreshBootstrap?.();
    } catch {
      setGrizzlyEsimFeedback({
        type: 'error',
        text: 'حدث خطأ أثناء المزامنة مع غرزلي.',
      });
    } finally {
      setSyncingGrizzlyEsimNow(false);
    }
  };

  const handleRunApiTest = async () => {
    setTestingApi(true);
    try {
      const res = await fetch('/api/grizzly/docs-tester', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({ methodKey: selectedMethodKey, params: testParams }),
      });
      setTestResult(await res.json());
    } finally {
      setTestingApi(false);
    }
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as FullPlatformBackupPayload;
        onImportBackup(parsed);
      } catch {
        showSavedFeedback('ملف النسخة الاحتياطية غير صالح.');
      }
    };
    reader.readAsText(file);
  };

  if (isPinLocked) {
    return (
      <div className="cyber-glass rounded-2xl p-8 max-w-md mx-auto my-8 text-center space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-indigo-500/20 border border-cyan-500/40 text-cyan-400 flex items-center justify-center mx-auto">
          <Lock className="w-7 h-7" />
        </div>
        <h2 className="text-lg font-black text-white">لوحة الإدارة مقفلة مؤقتاً</h2>
        <input
          type="password"
          value={pinInput}
          onChange={(e) => {
            setPinInput(e.target.value);
            setPinError('');
          }}
          placeholder="أدخل رمز الـ PIN"
          className="w-full px-4 py-2.5 text-center font-mono rounded-xl bg-[#070A12] border border-white/10 text-white focus:outline-none focus:border-cyan-400"
        />
        {pinError && <p className="text-xs text-rose-400 font-bold">{pinError}</p>}
        <button
          type="button"
          onClick={() => {
            if (pinInput === (cmsConfig.adminPin || '1234')) {
              setIsPinLocked(false);
              setPinInput('');
            } else {
              setPinError('رمز الـ PIN غير صحيح');
            }
          }}
          className="w-full py-2.5 rounded-xl bg-gradient-to-l from-indigo-600 to-cyan-600 text-white text-xs font-extrabold cursor-pointer flex items-center justify-center gap-2"
        >
          <Unlock className="w-4 h-4" />
          <span>فتح لوحة الإدارة</span>
        </button>
      </div>
    );
  }

  const pendingResellerAppsCount = resellerApps.filter((a) => a.status === 'PENDING').length;
  const pendingKycCount = kycRecords.filter((k) => k.status === 'PENDING').length;
  const openWarrantyClaimsCount = digitalWarrantyClaims.filter(
    (c) => c.status === 'pending' || c.status === 'under_review'
  ).length;
  const totalAttentionCount =
    pendingTopUps.length + pendingKycCount + openSupportCount + openWarrantyClaimsCount;

  type NavItemDef = {
    id: AdminSectionId;
    label: string;
    group: 'ops' | 'finance' | 'people' | 'store' | 'system';
    keywords: string;
    icon: React.ElementType;
    badge?: number;
    badgeTone?: 'amber' | 'rose' | 'cyan';
    moderatorAllowed?: boolean;
  };

  const NAV_GROUPS: Array<{ id: NavItemDef['group']; label: string }> = [
    { id: 'ops', label: 'العمليات والمتابعة' },
    { id: 'finance', label: 'المالية والشحن' },
    { id: 'people', label: 'المستخدمون والموزعون' },
    { id: 'store', label: 'المتجر والمحتوى' },
    { id: 'system', label: 'الأمان والنظام' },
  ];

  const allNavSections: NavItemDef[] = [
    {
      id: 'analytics',
      label: 'الإحصائيات والأرباح',
      group: 'ops',
      keywords: 'ملخص ارباح تقارير dashboard analytics',
      icon: BarChart3,
      moderatorAllowed: true,
    },
    {
      id: 'orders',
      label: 'الطلبات الشاملة',
      group: 'ops',
      keywords: 'ارقام esim طلب orders sms',
      icon: ShoppingBag,
      badge: activeSmsOrders.length + activeESimOrders.length || undefined,
      badgeTone: 'cyan',
      moderatorAllowed: true,
    },
    {
      id: 'support',
      label: 'الدعم الفني المباشر',
      group: 'ops',
      keywords: 'محادثات شكاوى تذاكر support chat',
      icon: Headphones,
      badge: openSupportCount > 0 ? openSupportCount : undefined,
      badgeTone: 'amber',
      moderatorAllowed: true,
    },
    {
      id: 'payments',
      label: isSuperAdmin ? 'الدفع وطلبات الشحن' : 'مراجعة طلبات الشحن',
      group: 'finance',
      keywords: 'شحن رصيد تحويل حوالة دفع payments topup',
      icon: CreditCard,
      badge: pendingTopUps.length > 0 ? pendingTopUps.length : undefined,
      badgeTone: 'amber',
      moderatorAllowed: true,
    },
    {
      id: 'vouchers',
      label: 'قسائم الشحن',
      group: 'finance',
      keywords: 'كود قسيمة كوبون vouchers',
      icon: Ticket,
      badge: vouchers.filter((v) => v.isActive && v.usedCount < v.maxUses).length || undefined,
      badgeTone: 'cyan',
      moderatorAllowed: false,
    },
    {
      id: 'pricing',
      label: 'التسعير والعملات',
      group: 'finance',
      keywords: 'اسعار صرف عمولة هامش ربح pricing currency',
      icon: Sliders,
      moderatorAllowed: false,
    },
    {
      id: 'users',
      label: 'المستخدمون والمشرفون',
      group: 'people',
      keywords: 'حسابات عملاء صلاحيات مشرف users admins',
      icon: Users,
      badge: managedUsers.length || undefined,
      badgeTone: 'cyan',
      moderatorAllowed: false,
    },
    {
      id: 'kyc',
      label: 'توثيق الهويات (KYC)',
      group: 'people',
      keywords: 'هوية توثيق تحقق kyc',
      icon: BadgeCheck,
      badge: pendingKycCount > 0 ? pendingKycCount : undefined,
      badgeTone: 'amber',
      moderatorAllowed: true,
    },
    {
      id: 'resellers',
      label: 'البائعون والموزعون',
      group: 'people',
      keywords: 'موزع تاجر خصم resellers',
      icon: Store,
      badge:
        pendingResellerAppsCount > 0
          ? pendingResellerAppsCount
          : activeResellers.length || undefined,
      badgeTone: pendingResellerAppsCount > 0 ? 'amber' : 'cyan',
      moderatorAllowed: false,
    },
    {
      id: 'bots_store',
      label: 'المنتجات الرقمية والضمان',
      group: 'store',
      keywords: 'منتجات رقمية بوت ضمان تعويض كتالوج digital bots warranty',
      icon: Bot,
      badge: openWarrantyClaimsCount > 0 ? openWarrantyClaimsCount : digitalProviders.length || undefined,
      badgeTone: openWarrantyClaimsCount > 0 ? 'amber' : 'cyan',
      moderatorAllowed: false,
    },
    {
      id: 'cms_esim',
      label: 'الإعلانات والروابط وeSIM',
      group: 'store',
      keywords: 'بنر اعلانات روابط شريحة esim cms',
      icon: Layout,
      moderatorAllowed: false,
    },
    {
      id: 'broadcast',
      label: 'الإشعارات الدفعية',
      group: 'store',
      keywords: 'اشعار رسالة جماعية push broadcast',
      icon: Megaphone,
      moderatorAllowed: false,
    },
    {
      id: 'security',
      label: 'الأمان ومكافحة الاحتيال',
      group: 'system',
      keywords: 'حظر حماية مخاطرة security fraud',
      icon: ShieldAlert,
      badge: riskProfiles.length > 0 ? riskProfiles.length : undefined,
      badgeTone: 'rose',
      moderatorAllowed: false,
    },
    {
      id: 'audit',
      label: 'سجل تدقيق المشرفين',
      group: 'system',
      keywords: 'سجل حركات مراقبة audit logs',
      icon: ClipboardList,
      moderatorAllowed: false,
    },
    {
      id: 'api_cloud',
      label: 'الربط السحابي والنسخ',
      group: 'system',
      keywords: 'سحابة نسخ احتياطي مفتاح api supabase cloud',
      icon: Database,
      moderatorAllowed: false,
    },
  ];

  const navSections = isSuperAdmin
    ? allNavSections
    : allNavSections.filter((s) => s.moderatorAllowed);

  const normalizedNavQuery = adminNavSearch.trim().toLowerCase();
  const filteredNavSections = normalizedNavQuery
    ? navSections.filter((s) =>
        `${s.label} ${s.keywords}`.toLowerCase().includes(normalizedNavQuery)
      )
    : navSections;
  const activeSectionMeta =
    navSections.find((s) => s.id === activeSection) || navSections[0];
  const activeGroupLabel =
    NAV_GROUPS.find((g) => g.id === activeSectionMeta?.group)?.label || '';

  const selectAdminSection = (id: AdminSectionId, subTab?: typeof botsStoreTab) => {
    setActiveSection(id);
    if (subTab && id === 'bots_store') {
      setBotsStoreTab(subTab);
    }
    setMobileNavOpen(false);
  };

  const activeMethodObj =
    OFFICIAL_GRIZZLY_METHODS.find((m) => m.key === selectedMethodKey) || OFFICIAL_GRIZZLY_METHODS[0];

  return (
    <div className="space-y-4">
      {/* Receipt / QR Lightbox Modal */}
      {receiptLightbox && (
        <div
          onClick={() => setReceiptLightbox(null)}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="cyber-glass rounded-2xl p-4 max-w-lg w-full space-y-3 border border-cyan-500/40"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-black text-white">{receiptLightbox.title}</h4>
              <button
                type="button"
                onClick={() => setReceiptLightbox(null)}
                className="p-1.5 rounded-lg bg-white/10 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-black/60 rounded-xl p-2 flex items-center justify-center">
              <img
                src={receiptLightbox.src}
                alt={receiptLightbox.title}
                className="max-h-[75vh] w-auto object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}

      <div className="cyber-glass rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl text-white flex items-center justify-center shrink-0 ${
              isSuperAdmin
                ? 'bg-gradient-to-br from-indigo-600 to-cyan-500'
                : 'bg-gradient-to-br from-emerald-600 to-teal-500'
            }`}
          >
            {isSuperAdmin ? <Shield className="w-5 h-5" /> : <ShieldCheck className="w-5 h-5" />}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm sm:text-base font-black text-white">
                {isSuperAdmin ? 'مركز الإدارة والتحكم الشامل' : 'لوحة المشرف (صلاحيات محدودة)'}
              </h2>
              <span
                className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold shrink-0 ${
                  isSuperAdmin
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-400/30'
                    : 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                }`}
              >
                {isSuperAdmin ? 'ADMIN' : 'MODERATOR'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              {isSuperAdmin
                ? 'تحكم كامل بالمستخدمين، المشرفين، الدعم الفني، الطلبات، التسعير، وبوابات الشحن'
                : 'صلاحيات الإشراف: الرد على الدعم الفني، متابعة الطلبات، ومراجعة إشعارات الشحن اليدوي'}
            </p>
          </div>
        </div>

        {isSuperAdmin && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowSqlHubModal(true)}
              className="px-3 py-2 rounded-xl bg-indigo-500/20 hover:bg-indigo-500/30 border border-cyan-400/40 text-cyan-300 text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Database className="w-3.5 h-3.5 shrink-0" />
              <span>مركز SQL Migration</span>
            </button>

            <button
              type="button"
              onClick={() => setIsPinLocked(true)}
              className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>قفل</span>
            </button>
          </div>
        )}
      </div>

      {savedBanner && (
        <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{savedBanner}</span>
        </div>
      )}

      {/* Low Upstream Provider Balance Alert Banner (Super Admin) */}
      {isSuperAdmin && settings.isProviderBalanceLow && settings.providerBalanceUsd !== null && (
        <div className="critical-alert-banner p-3.5 rounded-2xl bg-rose-500/15 border border-rose-500/45 text-rose-200 flex flex-wrap items-center justify-between gap-3 shadow-lg">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="critical-alert-icon w-9 h-9 rounded-xl bg-rose-500/25 text-rose-300 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="critical-alert-title text-xs sm:text-sm font-black text-rose-200">
                تنبيه حرج: انخفاض رصيد مزود الأرقام (API) تحت الحد الآمن!
              </div>
              <div className="critical-alert-desc text-[11px] text-rose-300/90 mt-0.5 font-mono">
                الرصيد الحالي: ${settings.providerBalanceUsd.toFixed(2)} USD · الحد التنبيهي المضبوط: $
                {(settings.lowProviderBalanceThresholdUsd ?? 10).toFixed(2)} USD — يرجى شحن حساب المزود لتفادي توقف شراء الأرقام.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveSection('api_cloud')}
            className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold cursor-pointer shrink-0 btn-solid-white"
          >
            ضبط حد التنبيه / API
          </button>
        </div>
      )}

      {/* Mobile Navigation Bar + Quick Shortcuts (Hidden on Desktop) */}
      <div className="lg:hidden space-y-2">
        <div className="cyber-glass rounded-2xl px-3 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            {activeSectionMeta && (
              <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-600 to-cyan-500 text-white flex items-center justify-center shrink-0">
                <activeSectionMeta.icon className="w-4 h-4" />
              </div>
            )}
            <div className="min-w-0">
              <div className="text-[10px] text-slate-400 truncate">{activeGroupLabel}</div>
              <div className="text-xs font-black text-white truncate">
                {activeSectionMeta?.label}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            className="px-3 py-2 rounded-xl bg-white/8 hover:bg-white/12 border border-white/15 text-xs font-extrabold text-white flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <Menu className="w-4 h-4 text-cyan-300 shrink-0" />
            <span>الأقسام</span>
            {totalAttentionCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-md bg-amber-500/20 text-amber-300 font-mono tabular-nums text-[10px]">
                {totalAttentionCount}
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {(
            [
              { id: 'analytics', label: 'الإحصائيات' },
              { id: 'payments', label: 'الشحن', badge: pendingTopUps.length },
              { id: 'orders', label: 'الطلبات' },
              { id: 'support', label: 'الدعم', badge: openSupportCount },
              ...(isSuperAdmin
                ? [{ id: 'bots_store' as AdminSectionId, label: 'الرقمية', badge: openWarrantyClaimsCount }]
                : []),
            ] as Array<{ id: AdminSectionId; label: string; badge?: number }>
          ).map((q) => {
            const active = activeSection === q.id;
            return (
              <button
                key={q.id}
                type="button"
                onClick={() => selectAdminSection(q.id)}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold whitespace-nowrap shrink-0 flex items-center gap-1.5 border cursor-pointer transition-colors ${
                  active
                    ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/50'
                    : 'bg-[#070A12] text-slate-400 border-white/10'
                }`}
              >
                <span>{q.label}</span>
                {Boolean(q.badge && q.badge > 0) && (
                  <span className="font-mono tabular-nums text-[10px] text-amber-300">
                    {q.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Mobile Grouped Navigation Drawer Modal */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-[90] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        >
          <div
            className="w-full sm:max-w-md max-h-[85vh] bg-[#0B0F1A] border border-white/15 rounded-t-3xl sm:rounded-2xl flex flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-2 bg-[#070A12] shrink-0">
              <h3 className="text-sm font-black text-white">أقسام لوحة الإدارة</h3>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="p-1.5 rounded-lg bg-white/5 text-slate-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 border-b border-white/10 shrink-0">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={adminNavSearch}
                  onChange={(e) => setAdminNavSearch(e.target.value)}
                  placeholder="ابحث عن قسم (شحن، ضمان، أسعار...)"
                  className="w-full pr-9 pl-3 py-2 rounded-xl bg-[#070A12] border border-white/10 text-xs text-white focus:outline-none focus:border-cyan-400"
                />
              </div>
            </div>
            <div className="p-3 overflow-y-auto space-y-4">
              {NAV_GROUPS.map((grp) => {
                const items = filteredNavSections.filter((s) => s.group === grp.id);
                if (items.length === 0) return null;
                return (
                  <div key={grp.id} className="space-y-1.5">
                    <div className="px-2 text-[11px] font-black text-slate-500">
                      {grp.label}
                    </div>
                    <div className="space-y-1">
                      {items.map((sec) => {
                        const Icon = sec.icon;
                        const isActive = activeSection === sec.id;
                        return (
                          <button
                            key={sec.id}
                            type="button"
                            onClick={() => selectAdminSection(sec.id)}
                            className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-xs font-extrabold cursor-pointer transition-colors ${
                              isActive
                                ? 'bg-gradient-to-l from-indigo-600 to-cyan-600 text-white'
                                : 'bg-[#070A12] text-slate-300 border border-white/5 hover:bg-white/5'
                            }`}
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <Icon className="w-4 h-4 shrink-0" />
                              <span className="truncate">{sec.label}</span>
                            </span>
                            {sec.badge !== undefined && (
                              <span
                                className={`px-1.5 py-0.5 rounded-md font-mono tabular-nums text-[10px] shrink-0 ${
                                  isActive
                                    ? 'bg-black/25 text-white'
                                    : sec.badgeTone === 'amber'
                                    ? 'bg-amber-500/20 text-amber-300'
                                    : sec.badgeTone === 'rose'
                                    ? 'bg-rose-500/20 text-rose-300'
                                    : 'bg-white/10 text-cyan-300'
                                }`}
                              >
                                {sec.badge}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Desktop Grouped Sticky Sidebar with Instant Search */}
        <aside className="hidden lg:flex lg:col-span-3 min-w-0 cyber-glass rounded-2xl p-3 flex-col gap-3 max-h-[calc(100vh-5.5rem)] overflow-y-auto sticky top-20 z-10">
          <div className="relative shrink-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={adminNavSearch}
              onChange={(e) => setAdminNavSearch(e.target.value)}
              placeholder="بحث سريع عن قسم..."
              className="w-full pr-9 pl-3 py-2 rounded-xl bg-[#070A12] border border-white/10 text-xs text-white focus:outline-none focus:border-cyan-400"
            />
          </div>

          <div className="space-y-3.5">
            {NAV_GROUPS.map((grp) => {
              const items = filteredNavSections.filter((s) => s.group === grp.id);
              if (items.length === 0) return null;
              return (
                <div key={grp.id} className="space-y-1">
                  <div className="px-2.5 pb-0.5 text-[10px] font-black text-slate-500">
                    {grp.label}
                  </div>
                  {items.map((sec) => {
                    const Icon = sec.icon;
                    const isActive = activeSection === sec.id;
                    return (
                      <button
                        key={sec.id}
                        type="button"
                        onClick={() => selectAdminSection(sec.id)}
                        className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-extrabold transition-all whitespace-nowrap w-full cursor-pointer ${
                          isActive
                            ? 'bg-gradient-to-l from-indigo-600 to-cyan-600 text-white btn-solid-white'
                            : 'text-slate-400 hover:text-white hover:bg-white/5'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <Icon className="w-4 h-4 shrink-0" />
                          <span className="truncate">{sec.label}</span>
                        </span>
                        {sec.badge !== undefined && (
                          <span
                            className={`px-1.5 py-0.5 rounded-md font-mono tabular-nums text-[10px] shrink-0 ${
                              isActive
                                ? 'bg-black/25 text-white'
                                : sec.badgeTone === 'amber'
                                ? 'bg-amber-500/20 text-amber-300'
                                : sec.badgeTone === 'rose'
                                ? 'bg-rose-500/20 text-rose-300'
                                : 'bg-white/10 text-cyan-300'
                            }`}
                          >
                            {sec.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })}
            {filteredNavSections.length === 0 && (
              <div className="p-3 text-center text-[11px] text-slate-500">
                لا توجد أقسام مطابقة.
              </div>
            )}
          </div>
        </aside>

        <div className="lg:col-span-9 min-w-0 space-y-4">
          {/* Clean Active Section Breadcrumb Header (Desktop) */}
          <div className="hidden lg:flex items-center justify-between gap-3 px-4 py-2.5 rounded-2xl bg-[#0B0F1A]/80 border border-white/10">
            <div className="flex items-center gap-2.5 min-w-0">
              {activeSectionMeta && (
                <activeSectionMeta.icon className="w-4 h-4 text-cyan-400 shrink-0" />
              )}
              <span className="text-[11px] text-slate-400">{activeGroupLabel}</span>
              <ChevronLeft className="w-3.5 h-3.5 text-slate-600 shrink-0" />
              <span className="text-xs font-black text-white truncate">
                {activeSectionMeta?.label}
              </span>
            </div>
            {totalAttentionCount > 0 && (
              <span className="text-[11px] font-bold text-amber-300 tabular-nums shrink-0">
                {totalAttentionCount} مهمة بانتظار المراجعة
              </span>
            )}
          </div>

          {/* 1. ANALYTICS */}
          {activeSection === 'analytics' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                <div className="cyber-glass rounded-2xl p-4">
                  <div className="text-[11px] text-slate-400">رصيد مزود الأرقام (API)</div>
                  <div className="text-xl font-black font-mono text-cyan-300 mt-1">
                    {settings.providerBalanceUsd !== null
                      ? `$${settings.providerBalanceUsd.toFixed(2)}`
                      : 'غير متصل'}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-1">
                    {settings.isLiveMode ? 'ربط مباشر فعّال 🟢' : 'أدخل مفتاح API في التبويب الأخير'}
                  </div>
                </div>

                <div className="cyber-glass rounded-2xl p-4">
                  <div className="text-[11px] text-slate-400">إجمالي المبيعات</div>
                  <div className="text-xl font-black font-mono text-white mt-1">
                    ${totalSalesUsd.toFixed(2)}
                  </div>
                  <div className="text-[10px] text-indigo-300 mt-1">
                    {completedSms.length} SMS · {validESims.length} eSIM
                  </div>
                </div>

                <div className="cyber-glass rounded-2xl p-4">
                  <div className="text-[11px] text-slate-400">صافي الأرباح المقدّر</div>
                  <div className="text-xl font-black font-mono text-emerald-400 mt-1">
                    +${netProfitUsd.toFixed(2)}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-1">فارق الربح المضاف تلقائياً</div>
                </div>

                <div className="cyber-glass rounded-2xl p-4">
                  <div className="text-[11px] text-slate-400">نشط / شحن / دعم</div>
                  <div className="text-xl font-black font-mono text-amber-300 mt-1">
                    {activeSms.length + pendingTopUps.length + openSupportCount}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-1">
                    {activeSms.length} رقم · {pendingTopUps.length} شحن · {openSupportCount} دعم
                  </div>
                </div>
              </div>

              {/* Actionable Quick-Jump Hub */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                {[
                  {
                    label: 'طلبات الشحن المعلقة',
                    count: pendingTopUps.length,
                    icon: CreditCard,
                    tone: pendingTopUps.length > 0 ? 'amber' : 'slate',
                    onClick: () => selectAdminSection('payments'),
                  },
                  {
                    label: 'الدعم الفني المفتوح',
                    count: openSupportCount,
                    icon: Headphones,
                    tone: openSupportCount > 0 ? 'cyan' : 'slate',
                    onClick: () => selectAdminSection('support'),
                  },
                  {
                    label: 'توثيق الهويات (KYC)',
                    count: pendingKycCount,
                    icon: BadgeCheck,
                    tone: pendingKycCount > 0 ? 'amber' : 'slate',
                    onClick: () => selectAdminSection('kyc'),
                  },
                  ...(isSuperAdmin
                    ? [
                        {
                          label: 'طلبات الضمان والتعويض',
                          count: openWarrantyClaimsCount,
                          icon: ShieldCheck,
                          tone: openWarrantyClaimsCount > 0 ? 'amber' : 'slate',
                          onClick: () => selectAdminSection('bots_store', 'claims'),
                        },
                      ]
                    : []),
                ].map((card, idx) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={card.onClick}
                      className={`p-3 rounded-2xl border text-right transition-all cursor-pointer flex items-center justify-between gap-2 ${
                        card.tone === 'amber'
                          ? 'bg-amber-500/10 border-amber-400/35 hover:bg-amber-500/15'
                          : card.tone === 'cyan'
                          ? 'bg-cyan-500/10 border-cyan-400/35 hover:bg-cyan-500/15'
                          : 'bg-[#070A12] border-white/10 hover:border-white/25'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold text-slate-300 truncate">
                          {card.label}
                        </div>
                        <div className="text-lg font-black font-mono tabular-nums text-white mt-0.5">
                          {card.count}
                        </div>
                      </div>
                      <Icon
                        className={`w-5 h-5 shrink-0 ${
                          card.tone === 'amber'
                            ? 'text-amber-300'
                            : card.tone === 'cyan'
                            ? 'text-cyan-300'
                            : 'text-slate-500'
                        }`}
                      />
                    </button>
                  );
                })}
              </div>

              <div className="cyber-glass rounded-2xl p-4 space-y-3">
                <h3 className="text-sm font-black text-white">
                  سجل المراقبة الحي للعمليات ({activityLogs.length})
                </h3>
                <div className="space-y-2">
                  {activityLogs
                    .slice((logsPage - 1) * PAGE_SIZE, logsPage * PAGE_SIZE)
                    .map((log) => (
                      <div
                        key={log.id}
                        className="p-3 rounded-xl bg-[#070A12] border border-white/10 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white truncate">{log.titleAr}</div>
                          <div className="text-[11px] text-slate-400 truncate">{log.detailsAr}</div>
                        </div>
                        <div className="text-left shrink-0">
                          {log.amountUsd !== undefined && (
                            <div className="text-xs font-mono font-bold text-cyan-300">
                              ${log.amountUsd.toFixed(2)}
                            </div>
                          )}
                          <div className="text-[10px] text-slate-400 font-mono">
                            {new Date(log.createdAt).toLocaleTimeString('ar-SY')}
                          </div>
                        </div>
                      </div>
                    ))}
                </div>
                <AdminPagination
                  currentPage={logsPage}
                  totalItems={activityLogs.length}
                  pageSize={PAGE_SIZE}
                  onPageChange={setLogsPage}
                  itemLabel="عملية"
                />
              </div>
            </div>
          )}

          {/* 2. LIVE SUPPORT CENTER & SETTINGS */}
          {activeSection === 'support' && (
            <div className="space-y-4">
              {/* Support System Settings (Super Admin only) */}
              {isSuperAdmin && (
                <div className="cyber-glass rounded-2xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-black text-white flex items-center gap-2">
                      <Crown className="w-4 h-4 text-amber-400" />
                      <span>إعدادات نظام الدعم الفني وهوية المدير</span>
                    </h3>
                  <div className="flex flex-wrap items-center gap-3 text-xs font-bold text-slate-300">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cmsConfig.supportChatEnabled !== false}
                        onChange={(e) =>
                          onUpdateCmsConfig({ ...cmsConfig, supportChatEnabled: e.target.checked })
                        }
                      />
                      <span>تفعيل الدعم</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cmsConfig.supportAllowVoice !== false}
                        onChange={(e) =>
                          onUpdateCmsConfig({ ...cmsConfig, supportAllowVoice: e.target.checked })
                        }
                      />
                      <span>السماح بالصوت</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cmsConfig.supportAllowImages !== false}
                        onChange={(e) =>
                          onUpdateCmsConfig({ ...cmsConfig, supportAllowImages: e.target.checked })
                        }
                      />
                      <span>السماح بالصور</span>
                    </label>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">اسم المدير الظاهر في المحادثة</label>
                    <input
                      type="text"
                      value={cmsConfig.supportAdminDisplayName || ''}
                      onChange={(e) =>
                        onUpdateCmsConfig({ ...cmsConfig, supportAdminDisplayName: e.target.value })
                      }
                      className="w-full px-3 py-2 text-xs rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">اللقب المميز للمدير</label>
                    <input
                      type="text"
                      value={cmsConfig.supportAdminBadgeTitle || ''}
                      onChange={(e) =>
                        onUpdateCmsConfig({ ...cmsConfig, supportAdminBadgeTitle: e.target.value })
                      }
                      className="w-full px-3 py-2 text-xs rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-[11px] text-slate-400 block mb-1">رسالة الترحيب التلقائية</label>
                    <input
                      type="text"
                      value={cmsConfig.supportWelcomeMessage || ''}
                      onChange={(e) =>
                        onUpdateCmsConfig({ ...cmsConfig, supportWelcomeMessage: e.target.value })
                      }
                      className="w-full px-3 py-2 text-xs rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                </div>
              </div>
              )}

              {/* Conversations Inbox + Live Reply Panel */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                <div className="md:col-span-4 min-w-0 cyber-glass rounded-2xl p-3 space-y-2 max-h-[480px] overflow-y-auto">
                  <div className="text-xs font-black text-white px-1 pb-1 border-b border-white/10">
                    محادثات الزبائن ({supportThreads.length})
                  </div>
                  {supportThreads.length === 0 ? (
                    <div className="py-10 text-center text-xs text-slate-400">
                      لا توجد رسائل دعم واردة حتى الآن.
                    </div>
                  ) : (
                    supportThreads.map((t) => {
                      const isSel = selectedThread?.id === t.id;
                      const lastMsg = t.messages[t.messages.length - 1];
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setSelectedThreadId(t.id)}
                          className={`w-full p-2.5 rounded-xl border text-right transition-colors cursor-pointer space-y-1 ${
                            isSel
                              ? 'bg-indigo-600/25 border-cyan-400 text-white'
                              : 'bg-[#070A12] border-white/10 text-slate-300 hover:border-white/25'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-extrabold truncate">{t.userName}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                                t.status === 'OPEN'
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'bg-slate-600/40 text-slate-300'
                              }`}
                            >
                              {t.status === 'OPEN' ? 'مفتوحة' : 'مغلقة'}
                            </span>
                          </div>
                          <div className="text-[10px] font-mono text-slate-400 truncate">
                            {t.userEmail}
                          </div>
                          {lastMsg && (
                            <div className="text-[11px] text-slate-400 truncate">
                              {lastMsg.text || (lastMsg.type === 'audio' ? '🎤 رسالة صوتية' : '🖼️ صورة')}
                            </div>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>

                <div className="md:col-span-8 min-w-0 cyber-glass rounded-2xl overflow-hidden flex flex-col h-[480px]">
                  {!selectedThread ? (
                    <div className="flex-1 flex items-center justify-center text-xs text-slate-400 p-6 text-center">
                      اختر محادثة من القائمة للرد على العميل بالصوت أو الصور أو النص مباشرة.
                    </div>
                  ) : (
                    <>
                      <div className="px-4 py-3 bg-[#070A12] border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white font-black text-xs flex items-center justify-center shrink-0">
                            {selectedThread.userName.charAt(0)}
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold text-white truncate">
                              {selectedThread.userName}
                            </div>
                            <div className="text-[10px] font-mono text-slate-400 truncate">
                              {selectedThread.userEmail}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleToggleThreadStatus(selectedThread)}
                            className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-cyan-300 whitespace-nowrap cursor-pointer"
                          >
                            {selectedThread.status === 'OPEN' ? 'إغلاق التذكرة' : 'إعادة فتح'}
                          </button>
                          {isSuperAdmin && (
                            <button
                              type="button"
                              onClick={() => handleDeleteThread(selectedThread.id)}
                              className="p-1.5 rounded-lg bg-rose-500/15 text-rose-400 hover:bg-rose-500/25 shrink-0 cursor-pointer"
                              title="حذف المحادثة"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
                        {selectedThread.messages.map((msg) => {
                          const isAdmin = msg.senderRole === 'ADMIN';
                          return (
                            <div
                              key={msg.id}
                              className={`flex items-start gap-2 ${isAdmin ? 'flex-row-reverse' : ''}`}
                            >
                              {isAdmin ? (
                                <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-amber-400 to-orange-500 text-slate-950 flex items-center justify-center shrink-0">
                                  <Crown className="w-3.5 h-3.5" />
                                </div>
                              ) : (
                                <div className="w-7 h-7 rounded-lg bg-slate-700 text-white font-bold text-xs flex items-center justify-center shrink-0">
                                  {msg.senderName.charAt(0)}
                                </div>
                              )}
                              <div
                                className={`max-w-[78%] p-2.5 rounded-2xl space-y-1 ${
                                  isAdmin
                                    ? 'bg-amber-500/15 border border-amber-400/40'
                                    : 'bg-[#070A12] border border-white/10'
                                }`}
                              >
                                <div className="flex items-center gap-1 text-[10px] font-bold">
                                  <span className={isAdmin ? 'text-amber-300' : 'text-cyan-300'}>
                                    {msg.senderName}
                                  </span>
                                  {isAdmin && <BadgeCheck className="w-3 h-3 text-amber-400" />}
                                </div>
                                {msg.text && <p className="text-xs text-white">{msg.text}</p>}
                                {msg.type === 'image' && msg.mediaDataUrl && (
                                  <img
                                    src={msg.mediaDataUrl}
                                    alt="مرفق"
                                    className="rounded-lg max-h-44 object-contain"
                                  />
                                )}
                                {msg.type === 'audio' && msg.mediaDataUrl && (
                                  <audio controls src={msg.mediaDataUrl} className="h-8 max-w-[210px]" />
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {showAdminEmoji && (
                        <div className="px-3 py-2 bg-[#070A12] border-t border-white/10 flex flex-wrap gap-1.5">
                          {ADMIN_EMOJIS.map((em) => (
                            <button
                              key={em}
                              type="button"
                              onClick={() => setReplyText((p) => `${p}${em}`)}
                              className="w-8 h-8 rounded-lg hover:bg-white/10 text-base cursor-pointer"
                            >
                              {em}
                            </button>
                          ))}
                        </div>
                      )}

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (replyText.trim()) sendAdminReply({ type: 'text', text: replyText.trim() });
                        }}
                        className="p-2.5 bg-[#070A12] border-t border-white/10 flex items-center gap-1.5 min-w-0"
                      >
                        <button
                          type="button"
                          onClick={() => setShowAdminEmoji((v) => !v)}
                          className="w-8 h-8 rounded-lg bg-white/5 text-amber-400 flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <Smile className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => adminImageInputRef.current?.click()}
                          className="w-8 h-8 rounded-lg bg-white/5 text-cyan-400 flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <ImageIcon className="w-4 h-4" />
                        </button>
                        <input
                          ref={adminImageInputRef}
                          type="file"
                          accept="image/*"
                          onChange={handleAdminImagePick}
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={adminRecording ? stopAdminRecording : startAdminRecording}
                          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 cursor-pointer ${
                            adminRecording ? 'bg-rose-600 text-white' : 'bg-white/5 text-emerald-400'
                          }`}
                        >
                          {adminRecording ? <Square className="w-3.5 h-3.5" /> : <Mic className="w-4 h-4" />}
                        </button>

                        {adminRecording ? (
                          <div className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-rose-500/15 text-rose-300 text-xs font-mono font-bold truncate">
                            تسجيل رد صوتي... 00:{String(adminRecordSec).padStart(2, '0')}
                          </div>
                        ) : (
                          <input
                            type="text"
                            value={replyText}
                            onChange={(e) => setReplyText(e.target.value)}
                            placeholder="اكتب رد الإدارة للعميل..."
                            className="flex-1 min-w-0 px-3 py-1.5 text-xs rounded-xl bg-[#0B0F1A] border border-white/10 text-white"
                          />
                        )}

                        <button
                          type="submit"
                          disabled={sendingReply || adminRecording || !replyText.trim()}
                          className="px-3.5 h-9 rounded-xl bg-gradient-to-l from-indigo-600 to-cyan-600 text-white text-xs font-extrabold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 btn-solid-white"
                        >
                          <Send className="w-3.5 h-3.5 shrink-0" />
                          <span>إرسال</span>
                        </button>
                      </form>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 3. USERS & MODERATORS MANAGEMENT (ADMIN ONLY) */}
          {activeSection === 'users' && isSuperAdmin && (
            <div className="space-y-4">
              <div className="cyber-glass rounded-2xl p-4 space-y-3 border border-emerald-500/25">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-black text-white flex items-center gap-2">
                    <UserPlus className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>إضافة مشرف جديد (Moderator) أو مستخدم</span>
                  </h3>
                  <span className="text-[10px] text-emerald-300 bg-emerald-500/15 px-2 py-0.5 rounded-md font-bold shrink-0">
                    يمكنك إضافة عدد غير محدود من المشرفين
                  </span>
                </div>
                <p className="text-[11px] text-slate-400">
                  المشرف يملك صلاحية الرد على الدعم الفني، متابعة الطلبات، ومراجعة إشعارات الشحن اليدوي فقط — دون الوصول لمفاتيح API أو التسعير أو إعدادات الموقع.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-2.5">
                  <input
                    type="text"
                    value={newUserName}
                    onChange={(e) => setNewUserName(e.target.value)}
                    placeholder="الاسم الكامل"
                    className="w-full min-w-0 px-3 py-2 text-xs rounded-xl bg-[#070A12] border border-white/10 text-white"
                  />
                  <input
                    type="email"
                    value={newUserContact}
                    onChange={(e) => setNewUserContact(e.target.value)}
                    placeholder="البريد الإلكتروني للدخول"
                    className="w-full min-w-0 px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    dir="ltr"
                  />
                  <input
                    type="password"
                    value={newUserPassword}
                    onChange={(e) => setNewUserPassword(e.target.value)}
                    placeholder="كلمة المرور (6+ محارف)"
                    className="w-full min-w-0 px-3 py-2 text-xs rounded-xl bg-[#070A12] border border-white/10 text-white"
                    dir="ltr"
                  />
                  <select
                    value={newUserRole}
                    onChange={(e) => setNewUserRole(e.target.value as UserRole)}
                    className="w-full min-w-0 px-3 py-2 text-xs rounded-xl bg-[#070A12] border border-white/10 text-white"
                  >
                    <option value="MODERATOR">مشرف (MODERATOR)</option>
                    <option value="RESELLER">بائع معتمد (RESELLER)</option>
                    <option value="USER">عضو (USER)</option>
                  </select>
                  <button
                    type="button"
                    disabled={creatingStaff}
                    onClick={handleAddUser}
                    className="sm:col-span-2 xl:col-span-1 px-4 py-2 rounded-xl bg-gradient-to-l from-emerald-600 to-cyan-600 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50 btn-solid-white"
                  >
                    <Plus className="w-4 h-4 shrink-0" />
                    <span>{creatingStaff ? 'جاري الإنشاء...' : 'إضافة الحساب'}</span>
                  </button>
                </div>
              </div>

              <div className="cyber-glass rounded-2xl p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <h3 className="text-sm font-black text-white">
                    قائمة المستخدمين والمشرفين والبائعين ({filteredUsers.length})
                  </h3>
                  <div className="relative w-full sm:w-64">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={userSearch}
                      onChange={(e) => {
                        setUserSearch(e.target.value);
                        setUsersPage(1);
                      }}
                      placeholder="ابحث بالاسم أو البريد..."
                      className="w-full pr-8 pl-3 py-1.5 text-xs rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  {filteredUsers
                    .slice((usersPage - 1) * PAGE_SIZE, usersPage * PAGE_SIZE)
                    .map((u) => {
                      const isLockedSuperAdmin = u.role === 'ADMIN' || Boolean(u.isProtectedAdmin);
                      return (
                        <div
                          key={u.id}
                          className={`p-3.5 rounded-xl border space-y-3 ${
                            u.isSuspended
                              ? 'bg-rose-950/15 border-rose-500/40'
                              : isLockedSuperAdmin
                              ? 'bg-amber-950/15 border-amber-500/35'
                              : 'bg-[#070A12] border-white/10'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="text-xs sm:text-sm font-extrabold text-white flex items-center flex-wrap gap-2">
                                <span>{u.nameAr}</span>
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold flex items-center gap-1 ${
                                    u.role === 'ADMIN'
                                      ? 'bg-amber-500/20 text-amber-300 border border-amber-400/30'
                                      : u.role === 'MODERATOR'
                                      ? 'bg-emerald-500/20 text-emerald-300'
                                      : u.role === 'RESELLER'
                                      ? 'bg-purple-500/20 text-purple-300 border border-purple-400/30'
                                      : 'bg-cyan-500/15 text-cyan-300'
                                  }`}
                                >
                                  {u.role === 'ADMIN' && <Lock className="w-2.5 h-2.5" />}
                                  {u.role === 'RESELLER' && <Award className="w-2.5 h-2.5" />}
                                  <span>
                                    {u.role === 'ADMIN'
                                      ? 'مدير عام محمي'
                                      : u.role === 'MODERATOR'
                                      ? 'مشرف'
                                      : u.role === 'RESELLER'
                                      ? `بائع معتمد (${u.resellerTier === 'GOLD' ? 'ذهبي' : 'فضي'}${
                                          u.resellerDiscountPercent ? ` -${u.resellerDiscountPercent}%` : ''
                                        })`
                                      : 'عضو'}
                                  </span>
                                </span>
                                {u.isSuspended && (
                                  <span className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px]">
                                    موقوف
                                  </span>
                                )}
                                {(u.fraudScore || 0) > 0 && (
                                  <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 font-mono text-[10px]">
                                    نقاط المخاطر: {u.fraudScore}
                                  </span>
                                )}
                                {u.kycStatus === 'APPROVED' && (
                                  <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                                    موثّق KYC ✓
                                  </span>
                                )}
                                {u.kycStatus === 'PENDING' && (
                                  <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-bold">
                                    توثيق معلق
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                                {u.emailOrPhone} · الإنفاق: ${u.totalSpentUsd.toFixed(2)} · الطلبات:{' '}
                                {u.ordersCount}
                              </div>
                            </div>

                            <div className="flex items-center gap-2">
                              <div className="text-left">
                                <div className="text-[10px] text-slate-400">رصيد المحفظة</div>
                                <div className="text-base font-black font-mono text-emerald-400">
                                  ${u.balanceUsd.toFixed(2)}
                                </div>
                              </div>

                              {isLockedSuperAdmin ? (
                                <span
                                  className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 border border-amber-400/35 text-amber-300 text-[10px] font-extrabold flex items-center gap-1"
                                  title="دور المدير العام غير قابل للتعديل أو الحذف أمنياً"
                                >
                                  <Lock className="w-3.5 h-3.5" />
                                  <span>حساب محمي</span>
                                </span>
                              ) : (
                                !u.isCurrentSession && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        const nextSusp = !u.isSuspended;
                                        try {
                                          await fetch(`/api/admin/staff/${encodeURIComponent(u.id)}`, {
                                            method: 'PATCH',
                                            headers: {
                                              'Content-Type': 'application/json',
                                              Authorization: `Bearer ${authToken}`,
                                            },
                                            body: JSON.stringify({ isSuspended: nextSusp }),
                                          });
                                        } catch {
                                          // ignore
                                        }
                                        onUpdateManagedUsers(
                                          managedUsers.map((usr) =>
                                            usr.id === u.id ? { ...usr, isSuspended: nextSusp } : usr
                                          )
                                        );
                                        showSavedFeedback(
                                          u.isSuspended ? 'تم تفعيل الحساب.' : 'تم إيقاف الحساب مؤقتاً.'
                                        );
                                      }}
                                      className="p-2 rounded-lg bg-white/5 hover:bg-white/10 text-amber-300 cursor-pointer"
                                      title={u.isSuspended ? 'تفعيل الحساب' : 'إيقاف الحساب'}
                                    >
                                      <Ban className="w-4 h-4" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setPendingDeleteUser(u)}
                                      className="p-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 cursor-pointer"
                                      title="حذف الحساب نهائياً"
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  </>
                                )
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-12 gap-2 pt-2 border-t border-white/10">
                            {isLockedSuperAdmin ? (
                              <div className="xl:col-span-3 min-w-0 px-2.5 py-2 text-[11px] font-bold rounded-lg bg-amber-500/10 border border-amber-400/30 text-amber-300 flex items-center gap-1.5">
                                <Lock className="w-3.5 h-3.5 shrink-0" />
                                <span className="truncate">مدير عام (غير قابل للتغيير)</span>
                              </div>
                            ) : (
                              <select
                                value={u.role}
                                onChange={(e) => handleUpdateUserRole(u, e.target.value as UserRole)}
                                className="xl:col-span-3 min-w-0 w-full px-2.5 py-2 text-xs rounded-lg bg-[#0B0F1A] border border-white/10 text-white"
                              >
                                <option value="USER">عضو (USER)</option>
                                <option value="RESELLER">بائع معتمد (RESELLER)</option>
                                <option value="MODERATOR">مشرف (MODERATOR)</option>
                              </select>
                            )}

                            <input
                              type="number"
                              value={walletAdjAmount[u.id] || ''}
                              onChange={(e) =>
                                setWalletAdjAmount((prev) => ({ ...prev, [u.id]: e.target.value }))
                              }
                              placeholder="المبلغ ($)"
                              className="xl:col-span-3 min-w-0 w-full px-2.5 py-2 text-xs font-mono rounded-lg bg-[#0B0F1A] border border-white/10 text-white"
                            />

                            <input
                              type="text"
                              value={walletAdjReason[u.id] || ''}
                              onChange={(e) =>
                                setWalletAdjReason((prev) => ({ ...prev, [u.id]: e.target.value }))
                              }
                              placeholder="السبب (تعويض / تسوية)"
                              className="xl:col-span-3 min-w-0 w-full px-2.5 py-2 text-xs rounded-lg bg-[#0B0F1A] border border-white/10 text-white"
                            />

                            <div className="xl:col-span-3 grid grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  const amt = Number(walletAdjAmount[u.id] || 0);
                                  if (amt > 0) {
                                    onAdjustUserWallet(
                                      u.id,
                                      amt,
                                      walletAdjReason[u.id] || 'إضافة رصيد إدارية'
                                    );
                                    setWalletAdjAmount((p) => ({ ...p, [u.id]: '' }));
                                    showSavedFeedback(`تمت إضافة $${amt.toFixed(2)} إلى ${u.nameAr}`);
                                  }
                                }}
                                className="py-2 px-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold whitespace-nowrap cursor-pointer btn-solid-white"
                              >
                                + إضافة
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const amt = Number(walletAdjAmount[u.id] || 0);
                                  if (amt > 0) {
                                    onAdjustUserWallet(
                                      u.id,
                                      -amt,
                                      walletAdjReason[u.id] || 'خصم رصيد إداري'
                                    );
                                    setWalletAdjAmount((p) => ({ ...p, [u.id]: '' }));
                                    showSavedFeedback(`تم خصم $${amt.toFixed(2)} من ${u.nameAr}`);
                                  }
                                }}
                                className="py-2 px-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold whitespace-nowrap cursor-pointer btn-solid-white"
                              >
                                - خصم
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                </div>

                <AdminPagination
                  currentPage={usersPage}
                  totalItems={filteredUsers.length}
                  pageSize={PAGE_SIZE}
                  onPageChange={setUsersPage}
                  itemLabel="مستخدم"
                />
              </div>
            </div>
          )}

          {/* 4. COMPREHENSIVE ORDERS CONTROL (Max 10 + Show More) */}
          {activeSection === 'orders' && (
            <div className="cyber-glass rounded-2xl p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-[#070A12] border border-white/10">
                  <button
                    type="button"
                    onClick={() => {
                      setAdminOrderType('SMS');
                      setOrdersPage(1);
                    }}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold whitespace-nowrap cursor-pointer ${
                      adminOrderType === 'SMS' ? 'bg-indigo-600 text-white btn-solid-white' : 'text-slate-400'
                    }`}
                  >
                    طلبات أرقام SMS ({activeSmsOrders.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAdminOrderType('ESIM');
                      setOrdersPage(1);
                    }}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold whitespace-nowrap cursor-pointer ${
                      adminOrderType === 'ESIM' ? 'bg-indigo-600 text-white btn-solid-white' : 'text-slate-400'
                    }`}
                  >
                    طلبات شرائح eSIM ({activeESimOrders.length})
                  </button>
                </div>

                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={adminOrderSearch}
                    onChange={(e) => {
                      setAdminOrderSearch(e.target.value);
                      setOrdersPage(1);
                    }}
                    placeholder="ابحث بالرقم أو الخدمة أو ICCID..."
                    className="w-full pr-8 pl-3 py-1.5 text-xs rounded-xl bg-[#070A12] border border-white/10 text-white"
                  />
                </div>
              </div>

              {adminOrderType === 'SMS' ? (
                <div className="space-y-2.5">
                  {filteredAdminSms.length === 0 ? (
                    <p className="py-10 text-center text-xs text-slate-400">لا توجد طلبات أرقام.</p>
                  ) : (
                    <>
                      {filteredAdminSms
                        .slice((ordersPage - 1) * PAGE_SIZE, ordersPage * PAGE_SIZE)
                        .map((o) => {
                          const canCancel = ![
                            'CANCELLED',
                            'EXPIRED',
                            'COMPLETED',
                            'SMS_RECEIVED',
                          ].includes(o.status);
                          return (
                            <div
                              key={o.id}
                              className="p-3 rounded-xl bg-[#070A12] border border-white/10 flex flex-wrap items-center justify-between gap-2"
                            >
                              <div>
                                <div className="text-xs font-extrabold text-white">
                                  {o.serviceNameAr} ({o.countryNameAr}) —{' '}
                                  <span className="font-mono text-cyan-300" dir="ltr">
                                    {o.phoneNumber}
                                  </span>
                                </div>
                                <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                                  #{o.activationId} · الحالة: {o.status} · السعر: $
                                  {o.priceUsd.toFixed(2)}
                                  {o.smsCode ? ` · OTP: ${o.smsCode}` : ''}
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5">
                                {onAdminCompleteSmsOrder && o.status === 'SMS_RECEIVED' && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onAdminCompleteSmsOrder(o.id);
                                      showSavedFeedback('تم إنهاء التفعيل إدارياً بنجاح.');
                                    }}
                                    className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold cursor-pointer"
                                  >
                                    تأكيد الإنهاء
                                  </button>
                                )}
                                {canCancel && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onAdminCancelOrder('SMS', o.id, true);
                                      showSavedFeedback('تم إلغاء الرقم واسترداد قيمته لمحفظة العميل.');
                                    }}
                                    className="px-2.5 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-rose-300 text-[11px] font-bold cursor-pointer"
                                  >
                                    إلغاء واسترداد
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      <AdminPagination
                        currentPage={ordersPage}
                        totalItems={filteredAdminSms.length}
                        pageSize={PAGE_SIZE}
                        onPageChange={setOrdersPage}
                        itemLabel="طلب"
                      />
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="p-3 rounded-xl bg-[#070A12] border border-cyan-500/25 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-black ${
                          settings.hasGrizzlyEsimSession
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-rose-500/20 text-rose-300'
                        }`}
                      >
                        {settings.hasGrizzlyEsimSession
                          ? 'التسليم التلقائي من غرزلي نشط ✓'
                          : 'جلسة غرزلي التلقائية غير مربوطة'}
                      </span>
                      {settings.grizzlyEsimLastError && (
                        <span className="text-[10px] text-amber-300 font-mono truncate max-w-xs">
                          {settings.grizzlyEsimLastError}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleSyncGrizzlyEsimNow}
                        disabled={syncingGrizzlyEsimNow}
                        className="px-3 py-1.5 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/35 border border-cyan-500/40 text-cyan-200 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${syncingGrizzlyEsimNow ? 'animate-spin' : ''}`}
                        />
                        <span>مزامنة الآن من غرزلي</span>
                      </button>
                      {!settings.hasGrizzlyEsimSession && isSuperAdmin && (
                        <button
                          type="button"
                          onClick={() => setActiveSection('api_cloud')}
                          className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-[11px] font-bold cursor-pointer"
                        >
                          ربط الجلسة
                        </button>
                      )}
                    </div>
                  </div>
                  {filteredAdminESim.length === 0 ? (
                    <p className="py-10 text-center text-xs text-slate-400">لا توجد طلبات eSIM.</p>
                  ) : (
                    <>
                      {filteredAdminESim
                        .slice((ordersPage - 1) * PAGE_SIZE, ordersPage * PAGE_SIZE)
                        .map((e) => {
                          const isPending = e.status === 'PENDING_PROVISIONING' || !e.smdpAddress;
                          const isEditingFulfill = fulfillingEsimId === e.id;
                          return (
                            <div
                              key={e.id}
                              className={`p-3 rounded-xl bg-[#070A12] border space-y-2.5 ${
                                isPending && e.status !== 'CANCELLED'
                                  ? 'border-amber-500/45'
                                  : 'border-white/10'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <div className="text-xs font-extrabold text-white">
                                    {e.countryNameAr} ({e.dataLabelAr}) — ICCID:{' '}
                                    <span className="font-mono text-cyan-300">{e.iccid}</span>
                                  </div>
                                  <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                                    #{e.id}
                                    {e.upstreamOrderId ? ` · Grizzly #${e.upstreamOrderId}` : ''} · الحالة:{' '}
                                    <span
                                      className={
                                        e.status === 'CANCELLED'
                                          ? 'text-rose-400'
                                          : isPending
                                          ? 'text-amber-300 font-bold'
                                          : 'text-emerald-300'
                                      }
                                    >
                                      {e.status}
                                    </span>{' '}
                                    · السعر: ${e.priceUsd.toFixed(2)}
                                  </div>
                                </div>
                                {e.status !== 'CANCELLED' && (
                                  <div className="flex flex-wrap items-center gap-2">
                                    {onAdminFulfillESimOrder && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (isEditingFulfill) {
                                            setFulfillingEsimId(null);
                                          } else {
                                            setFulfillingEsimId(e.id);
                                            setFulfillSmdp(e.smdpAddress || newLpaSmdp || 'rsp.truphone.com');
                                            setFulfillCode(e.activationCode || '');
                                            setFulfillIccid(
                                              e.iccid && e.iccid !== 'قيد التجهيز' ? e.iccid : ''
                                            );
                                          }
                                        }}
                                        className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-300 text-[11px] font-bold cursor-pointer"
                                      >
                                        {isPending ? 'تسليم وتفعيل QR / LPA' : 'تعديل بيانات LPA'}
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onAdminCancelOrder('ESIM', e.id, true);
                                      }}
                                      className="px-3 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-rose-300 text-[11px] font-bold cursor-pointer"
                                    >
                                      إلغاء واسترداد للعميل
                                    </button>
                                  </div>
                                )}
                              </div>

                              {isEditingFulfill && onAdminFulfillESimOrder && (
                                <div className="p-3 rounded-lg bg-[#0B0F1A] border border-emerald-500/30 grid grid-cols-1 sm:grid-cols-4 gap-2">
                                  <input
                                    type="text"
                                    value={fulfillSmdp}
                                    onChange={(ev) => setFulfillSmdp(ev.target.value)}
                                    placeholder="SM-DP+ Address"
                                    dir="ltr"
                                    className="px-2.5 py-2 text-xs font-mono rounded-lg bg-[#070A12] border border-white/10 text-white"
                                  />
                                  <input
                                    type="text"
                                    value={fulfillCode}
                                    onChange={(ev) => setFulfillCode(ev.target.value)}
                                    placeholder="Activation Code"
                                    dir="ltr"
                                    className="px-2.5 py-2 text-xs font-mono rounded-lg bg-[#070A12] border border-white/10 text-white"
                                  />
                                  <input
                                    type="text"
                                    value={fulfillIccid}
                                    onChange={(ev) => setFulfillIccid(ev.target.value)}
                                    placeholder="ICCID (اختياري)"
                                    dir="ltr"
                                    className="px-2.5 py-2 text-xs font-mono rounded-lg bg-[#070A12] border border-white/10 text-white"
                                  />
                                  <button
                                    type="button"
                                    disabled={savingEsimAction || !fulfillSmdp.trim() || !fulfillCode.trim()}
                                    onClick={async () => {
                                      setSavingEsimAction(true);
                                      const ok = await onAdminFulfillESimOrder(
                                        e.id,
                                        fulfillSmdp.trim(),
                                        fulfillCode.trim(),
                                        fulfillIccid.trim() || undefined
                                      );
                                      setSavingEsimAction(false);
                                      if (ok) {
                                        setFulfillingEsimId(null);
                                        showSavedFeedback('تم تفعيل وإرسال بيانات شريحة eSIM للعميل فوراً.');
                                      }
                                    }}
                                    className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer btn-solid-white"
                                  >
                                    حفظ وإرسال للعميل
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      <AdminPagination
                        currentPage={ordersPage}
                        totalItems={filteredAdminESim.length}
                        pageSize={PAGE_SIZE}
                        onPageChange={setOrdersPage}
                        itemLabel="شريحة"
                      />
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 5. PRICING & SYRIA TODAY LIVE EXCHANGE RATES */}
          {activeSection === 'pricing' && isSuperAdmin && (
            <div className="space-y-4">
              <div className="cyber-glass rounded-2xl p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-black text-white">
                    نسب الربح العامة وأسعار الصرف المباشرة (API)
                  </h3>
                  <button
                    type="button"
                    onClick={handleFetchSyriaToday}
                    disabled={syncingSyriaToday}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                  >
                    <TrendingUp className={`w-3.5 h-3.5 ${syncingSyriaToday ? 'animate-spin' : ''}`} />
                    <span>
                      {syncingSyriaToday
                        ? 'جاري تحديث أسعار الصرف...'
                        : 'جلب أسعار الصرف تلقائياً'}
                    </span>
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">ربح أرقام SMS (%)</label>
                    <input
                      type="number"
                      value={smsMarkup}
                      onChange={(e) => setSmsMarkup(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">ربح شرائح eSIM (%)</label>
                    <input
                      type="number"
                      value={esimMarkup}
                      onChange={(e) => setEsimMarkup(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">سعر USD مقابل SYP</label>
                    <input
                      type="number"
                      value={usdToSyp}
                      onChange={(e) => setUsdToSyp(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">سعر USD مقابل TRY</label>
                    <input
                      type="number"
                      step="0.1"
                      value={usdToTry}
                      onChange={(e) => setUsdToTry(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">سعر USD مقابل USDT</label>
                    <input
                      type="number"
                      step="0.01"
                      value={usdToUsdt}
                      onChange={(e) => setUsdToUsdt(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">سعر صرف RUB إلى USD</label>
                    <input
                      type="number"
                      step="0.0001"
                      value={rubToUsd}
                      onChange={(e) => setRubToUsd(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={handleSaveGlobalPricingOrApi}
                    disabled={savingSettings}
                    className="px-5 py-2.5 rounded-xl bg-gradient-to-l from-indigo-600 to-cyan-600 hover:from-indigo-500 hover:to-cyan-500 disabled:opacity-50 text-white text-xs font-extrabold flex items-center gap-2 cursor-pointer btn-solid-white"
                  >
                    {savingSettings ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <Save className="w-4 h-4" />
                    )}
                    <span>{savingSettings ? 'جاري الحفظ وتحديث الأسعار...' : 'حفظ وتطبيق الأسعار لحظياً'}</span>
                  </button>

                  {pricingSaveFeedback && (
                    <div
                      className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 ${
                        pricingSaveFeedback.type === 'success'
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                          : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                      }`}
                    >
                      {pricingSaveFeedback.type === 'success' ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                      )}
                      <span>{pricingSaveFeedback.text}</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="cyber-glass rounded-2xl p-4 space-y-3">
                <h3 className="text-sm font-black text-white">تخصيص سعر أو إخفاء تطبيق / دولة</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-2.5">
                  <select
                    value={ovrTargetType}
                    onChange={(e) => {
                      const t = e.target.value as 'service' | 'country';
                      setOvrTargetType(t);
                      setOvrTargetCode(t === 'service' ? 'wa' : '16');
                    }}
                    className="w-full min-w-0 px-3 py-2 text-xs rounded-xl bg-[#070A12] border border-white/10 text-white"
                  >
                    <option value="service">تطبيق / خدمة</option>
                    <option value="country">دولة</option>
                  </select>

                  <select
                    value={ovrTargetCode}
                    onChange={(e) => setOvrTargetCode(e.target.value)}
                    className="w-full min-w-0 px-3 py-2 text-xs rounded-xl bg-[#070A12] border border-white/10 text-white"
                  >
                    {ovrTargetType === 'service'
                      ? services.map((s) => (
                          <option key={s.code} value={s.code}>
                            {s.nameAr} ({s.code})
                          </option>
                        ))
                      : countries.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.nameAr} ({c.dialCode})
                          </option>
                        ))}
                  </select>

                  <input
                    type="number"
                    value={ovrCustomMarkup}
                    onChange={(e) => setOvrCustomMarkup(e.target.value)}
                    placeholder="نسبة ربح % (اختياري)"
                    className="w-full min-w-0 px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                  />
                  <input
                    type="number"
                    step="0.01"
                    value={ovrFixedUsd}
                    onChange={(e) => setOvrFixedUsd(e.target.value)}
                    placeholder="سعر ثابت $ (اختياري)"
                    className="w-full min-w-0 px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                  />
                  <button
                    type="button"
                    onClick={handleAddPricingOverride}
                    className="sm:col-span-2 xl:col-span-1 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-extrabold whitespace-nowrap cursor-pointer btn-solid-white"
                  >
                    + حفظ التخصيص
                  </button>
                </div>

                <div className="space-y-2 pt-2">
                  {pricingOverrides
                    .slice((overridesPage - 1) * PAGE_SIZE, overridesPage * PAGE_SIZE)
                    .map((rule) => (
                      <div
                        key={rule.id}
                        className="p-2.5 rounded-xl bg-[#070A12] border border-white/10 flex items-center justify-between gap-2"
                      >
                        <div className="text-xs">
                          <span className="font-extrabold text-white">{rule.targetNameAr}</span>
                          <span className="text-slate-400 font-mono mr-2">
                            {rule.fixedPriceUsd !== null
                              ? `سعر ثابت $${rule.fixedPriceUsd}`
                              : rule.customMarkupPercent !== null
                              ? `نسبة ربح ${rule.customMarkupPercent}%`
                              : 'نسبة عامة'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              onUpdatePricingOverrides(
                                pricingOverrides.map((r) =>
                                  r.id === rule.id ? { ...r, isHidden: !r.isHidden } : r
                                )
                              )
                            }
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
                              rule.isHidden
                                ? 'bg-rose-500/20 text-rose-300'
                                : 'bg-emerald-500/20 text-emerald-300'
                            }`}
                          >
                            {rule.isHidden ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                            <span>{rule.isHidden ? 'مخفي' : 'ظاهر'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdatePricingOverrides(
                                pricingOverrides.filter((r) => r.id !== rule.id)
                              )
                            }
                            className="p-1.5 rounded-lg bg-white/5 text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  <AdminPagination
                    currentPage={overridesPage}
                    totalItems={pricingOverrides.length}
                    pageSize={PAGE_SIZE}
                    onPageChange={setOverridesPage}
                    itemLabel="قاعدة"
                  />
                </div>
              </div>
            </div>
          )}

          {/* 6. PAYMENTS: CLEANLY SPLIT INTO ORDERS & PAYMENT METHODS */}
          {activeSection === 'payments' && (
            <div className="space-y-4 min-w-0">
              {/* Sub-tab switcher: Top-Up Orders vs Payment Methods */}
              {isSuperAdmin && (
                <div className="cyber-glass rounded-2xl p-1.5 border border-white/10 grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPaymentsTab('orders')}
                    className={`px-3 py-2.5 rounded-xl text-xs sm:text-sm font-black flex items-center justify-center gap-2 transition-all cursor-pointer ${
                      paymentsTab === 'orders'
                        ? 'bg-gradient-to-l from-indigo-600/80 to-cyan-600/80 text-white border border-cyan-400/50 shadow-sm'
                        : 'text-slate-400 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    <Clock className="w-4 h-4 shrink-0" />
                    <span>طلبات الشحن</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-black ${
                        topupQueueSummary.pending > 0
                          ? 'bg-amber-500/25 text-amber-300 border border-amber-400/40'
                          : 'bg-white/10 text-slate-300'
                      }`}
                    >
                      {topupQueueSummary.pending > 0
                        ? topupQueueSummary.pending
                        : topUpRequests.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentsTab('methods')}
                    className={`px-3 py-2.5 rounded-xl text-xs sm:text-sm font-black flex items-center justify-center gap-2 transition-all cursor-pointer ${
                      paymentsTab === 'methods'
                        ? 'bg-gradient-to-l from-indigo-600/80 to-cyan-600/80 text-white border border-cyan-400/50 shadow-sm'
                        : 'text-slate-400 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    <CreditCard className="w-4 h-4 shrink-0" />
                    <span>طرق الدفع</span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-black bg-white/10 text-slate-300">
                      {paymentGateways.length}
                    </span>
                  </button>
                </div>
              )}

              {/* Top-Up Queue (Accessible to BOTH Admin & Moderators) */}
              {(paymentsTab === 'orders' || !isSuperAdmin) && (
              <div className="cyber-glass rounded-2xl p-3 sm:p-4 space-y-3.5 sm:space-y-4 min-w-0 overflow-hidden">
                <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2.5 min-w-0">
                  <h3 className="text-xs sm:text-sm font-black text-white flex items-center gap-2 min-w-0">
                    <CreditCard className="w-4 h-4 text-cyan-400 shrink-0" />
                    <span className="leading-snug break-words">
                      طلبات شحن الرصيد وإشعارات الدفع الواردة ({topUpRequests.length})
                    </span>
                  </h3>

                  <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 text-[11px] w-full sm:w-auto">
                    <span className="px-2.5 py-1.5 sm:py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-bold text-center truncate">
                      المقبول:{' '}
                      <span className="font-mono font-black" dir="ltr">
                        ${topupQueueSummary.approvedUsd.toFixed(2)}
                      </span>
                    </span>
                    <span className="px-2.5 py-1.5 sm:py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 font-bold text-center truncate">
                      قيد الانتظار:{' '}
                      <span className="font-mono font-black" dir="ltr">
                        ${topupQueueSummary.pendingUsd.toFixed(2)}
                      </span>
                    </span>
                  </div>
                </div>

                {/* Status Segmentation Tabs */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 min-w-0">
                  {[
                    {
                      id: 'ALL' as const,
                      label: 'كل الطلبات',
                      count: topupQueueSummary.total,
                      icon: CreditCard,
                      activeCls: 'bg-indigo-600/25 border-cyan-400/60 text-cyan-200',
                    },
                    {
                      id: 'PENDING' as const,
                      label: 'بانتظار المراجعة',
                      count: topupQueueSummary.pending,
                      icon: Clock,
                      activeCls: 'bg-amber-500/20 border-amber-400 text-amber-200',
                    },
                    {
                      id: 'APPROVED' as const,
                      label: 'مقبول ومشحون',
                      count: topupQueueSummary.approved,
                      icon: CheckCircle2,
                      activeCls: 'bg-emerald-500/20 border-emerald-400 text-emerald-200',
                    },
                    {
                      id: 'REJECTED' as const,
                      label: 'مرفوض',
                      count: topupQueueSummary.rejected,
                      icon: XCircle,
                      activeCls: 'bg-rose-500/20 border-rose-400 text-rose-200',
                    },
                  ].map((tab) => {
                    const Icon = tab.icon;
                    const isSelected = topupStatusFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setTopupStatusFilter(tab.id)}
                        className={`min-w-0 px-2.5 py-2 sm:p-2.5 rounded-xl border text-[11px] sm:text-xs font-bold flex items-center justify-between gap-1.5 transition-all cursor-pointer ${
                          isSelected
                            ? tab.activeCls
                            : 'bg-[#070A12] border-white/10 text-slate-400 hover:text-white'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 min-w-0 truncate">
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{tab.label}</span>
                        </span>
                        <span className="px-1.5 sm:px-2 py-0.5 rounded-md bg-black/30 font-mono text-[10px] sm:text-[11px] shrink-0">
                          {tab.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Search + Gateway + Period Filter Bar */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-2.5 rounded-xl bg-[#070A12] border border-white/10 min-w-0">
                  <div className="relative sm:col-span-5 min-w-0">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={topupSearchQuery}
                      onChange={(e) => setTopupSearchQuery(e.target.value)}
                      placeholder="ابحث باسم العميل، رقم الإشعار، أو المبلغ..."
                      className="w-full min-w-0 pr-8 pl-3 py-2 sm:py-1.5 rounded-lg bg-[#0B0F1A] border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400"
                    />
                  </div>

                  <div className="sm:col-span-4 flex items-center gap-1.5 min-w-0">
                    <Filter className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    <select
                      value={topupGatewayFilter}
                      onChange={(e) => setTopupGatewayFilter(e.target.value)}
                      className="w-full min-w-0 px-2.5 py-2 sm:py-1.5 rounded-lg bg-[#0B0F1A] border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400 cursor-pointer"
                    >
                      <option value="ALL">كل طرق الدفع</option>
                      {topupGatewayOptions.map((gw) => (
                        <option key={gw} value={gw}>
                          {gw}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-3 flex items-center gap-1.5 min-w-0">
                    <select
                      value={topupDateFilter}
                      onChange={(e) =>
                        setTopupDateFilter(e.target.value as 'all' | 'today' | '7d' | '30d')
                      }
                      className="w-full min-w-0 px-2.5 py-2 sm:py-1.5 rounded-lg bg-[#0B0F1A] border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400 cursor-pointer"
                    >
                      <option value="all">كل الأوقات</option>
                      <option value="today">اليوم</option>
                      <option value="7d">آخر 7 أيام</option>
                      <option value="30d">آخر 30 يوم</option>
                    </select>

                    {(topupStatusFilter !== 'ALL' ||
                      topupGatewayFilter !== 'ALL' ||
                      topupDateFilter !== 'all' ||
                      topupSearchQuery.trim() !== '') && (
                      <button
                        type="button"
                        onClick={() => {
                          setTopupStatusFilter('ALL');
                          setTopupGatewayFilter('ALL');
                          setTopupDateFilter('all');
                          setTopupSearchQuery('');
                        }}
                        title="إعادة ضبط الفلاتر"
                        className="p-2 sm:p-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-cyan-300 shrink-0 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {filteredTopUpRequests.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-400 rounded-xl bg-[#070A12] border border-dashed border-white/10">
                    لا توجد طلبات شحن مطابقة لمعايير الفلترة الحالية.
                  </div>
                ) : (
                <div className="space-y-3">
                  {filteredTopUpRequests
                    .slice((topupsPage - 1) * topupsPageSize, topupsPage * topupsPageSize)
                    .map((req, idx) => {
                      const rowNumber = (topupsPage - 1) * topupsPageSize + idx + 1;
                      return (
                    <div
                      key={req.id}
                      className={`p-3 sm:p-3.5 rounded-xl bg-[#070A12] border space-y-2.5 min-w-0 overflow-hidden ${
                        req.status === 'PENDING'
                          ? 'border-amber-500/30'
                          : req.status === 'REJECTED'
                          ? 'border-rose-500/20'
                          : 'border-white/10'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2.5 min-w-0">
                        <div className="flex items-start gap-2.5 sm:gap-3 min-w-0 flex-1">
                          <span className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-white/5 border border-white/10 text-[10px] font-mono font-bold text-slate-400 flex items-center justify-center shrink-0 mt-0.5">
                            {rowNumber}
                          </span>
                          {req.receiptImageUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setReceiptLightbox({
                                  src: req.receiptImageUrl!,
                                  title: `إشعار دفع ${req.userNameAr} — #${req.referenceId}`,
                                })
                              }
                              className="group relative w-14 h-14 sm:w-16 sm:h-16 rounded-xl overflow-hidden border border-cyan-400/50 shrink-0 cursor-pointer bg-black"
                              title="اضغط لتكبير صورة إشعار الدفع"
                            >
                              <img
                                src={req.receiptImageUrl}
                                alt="إشعار الدفع"
                                className="w-full h-full object-cover"
                              />
                              <span className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                                <ZoomIn className="w-4 h-4" />
                              </span>
                            </button>
                          )}

                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="text-xs font-extrabold text-white break-words leading-snug">
                              {req.userNameAr} — {req.gatewayNameAr}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono text-slate-400">
                              <span className="break-all">
                                رقم الإشعار: <span className="text-cyan-300">{req.referenceId}</span>
                              </span>
                              <span>
                                المبلغ:{' '}
                                <span className="text-emerald-400 font-bold" dir="ltr">
                                  {req.amountOriginal.toLocaleString('en-US')} {req.currencyOriginal} (≈ $
                                  {req.equivalentUsd.toFixed(2)})
                                </span>
                              </span>
                              {req.createdAt > 0 && (
                                <span className="text-slate-500">
                                  {new Date(req.createdAt).toLocaleString('ar-SY')}
                                </span>
                              )}
                            </div>

                            {req.customFieldValues &&
                              Object.keys(req.customFieldValues).length > 0 && (
                                <div className="flex flex-wrap gap-1.5 pt-1">
                                  {Object.entries(req.customFieldValues).map(([k, v]) => (
                                    <span
                                      key={k}
                                      className="px-2 py-0.5 rounded-md bg-indigo-500/15 border border-indigo-400/30 text-[10px] text-slate-200 max-w-full break-words"
                                    >
                                      <strong className="text-cyan-300">{k}:</strong> {v}
                                    </span>
                                  ))}
                                </div>
                              )}

                            {req.receiptDuplicateWarning && (
                              <div className="flex items-start gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-500/20 border border-rose-500/45 text-rose-300 text-[10px] font-black mt-1 leading-relaxed">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                <span>تحذير أمني: صورة إشعار مطابقة تماماً لصورة رُفعت مسبقاً (احتمال تكرار)!</span>
                              </div>
                            )}

                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              {req.receiptArchiveId && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/30 text-[10px] font-mono text-emerald-300">
                                  <Archive className="w-3 h-3 shrink-0" />
                                  <span>
                                    أرشيف محمي
                                    {req.receiptSizeBytes
                                      ? ` · ${Math.max(1, Math.round(req.receiptSizeBytes / 1024))}KB`
                                      : ''}
                                  </span>
                                </span>
                              )}

                              {req.reviewedBy && (
                                <span className="text-[10px] text-slate-400 break-words">
                                  المراجع: <strong className="text-slate-200">{req.reviewedBy}</strong>
                                </span>
                              )}
                            </div>

                            {(req.receiptImageUrl || req.receiptArchiveId) && (
                              <button
                                type="button"
                                onClick={() => handleOpenArchivedReceipt(req)}
                                className="text-[11px] text-cyan-400 hover:underline font-bold flex items-center gap-1 cursor-pointer text-start"
                              >
                                <ZoomIn className="w-3.5 h-3.5 shrink-0" />
                                <span>عرض صورة إشعار الدفع بالحجم الكامل</span>
                              </button>
                            )}
                          </div>
                        </div>

                        <span
                          className={`self-start max-w-full sm:max-w-[220px] px-2.5 py-1 sm:py-0.5 rounded-md text-[11px] font-bold shrink-0 whitespace-normal break-words leading-snug ${
                            req.status === 'APPROVED'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : req.status === 'REJECTED'
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'bg-amber-500/20 text-amber-300'
                          }`}
                        >
                          {req.status === 'PENDING'
                            ? 'بانتظار المراجعة'
                            : req.status === 'APPROVED'
                            ? 'تم القبول والشحن ✓'
                            : `مرفوض: ${req.rejectionReason || ''}`}
                        </span>
                      </div>

                      {req.status === 'PENDING' && (
                        <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-2.5 border-t border-white/10">
                          <button
                            type="button"
                            onClick={() => {
                              onProcessTopUpRequest(req.id, 'APPROVE');
                              showSavedFeedback('تم اعتماد طلب الشحن وإضافة الرصيد للمحفظة.');
                            }}
                            className="w-full sm:w-auto px-4 py-2 sm:py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer btn-solid-white shrink-0"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>قبول وشحن الرصيد</span>
                          </button>

                          <div className="flex items-center gap-2 flex-1 min-w-0">
                            <input
                              type="text"
                              value={rejectReasonById[req.id] || ''}
                              onChange={(e) =>
                                setRejectReasonById((p) => ({ ...p, [req.id]: e.target.value }))
                              }
                              placeholder="سبب الرفض (اختياري)"
                              className="flex-1 min-w-0 px-3 py-2 sm:py-1.5 text-xs rounded-lg bg-[#0B0F1A] border border-white/10 text-white"
                            />

                            <button
                              type="button"
                              onClick={() => {
                                onProcessTopUpRequest(
                                  req.id,
                                  'REJECT',
                                  rejectReasonById[req.id] || 'رقم الإشعار أو الصورة غير مطابقة'
                                );
                                showSavedFeedback('تم رفض طلب الشحن.');
                              }}
                              className="px-3.5 py-2 sm:py-1.5 rounded-lg bg-rose-600/20 border border-rose-500/40 text-rose-300 text-xs font-bold flex items-center justify-center gap-1 cursor-pointer shrink-0"
                            >
                              <XCircle className="w-3.5 h-3.5 shrink-0" />
                              <span>رفض</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                      );
                    })}
                  <AdminPagination
                    currentPage={topupsPage}
                    totalItems={filteredTopUpRequests.length}
                    pageSize={topupsPageSize}
                    pageSizeOptions={[10, 20, 50]}
                    onPageSizeChange={(size) => {
                      setTopupsPageSize(size);
                      setTopupsPage(1);
                    }}
                    onPageChange={setTopupsPage}
                    itemLabel="طلب شحن"
                  />
                </div>
                )}
              </div>
              )}

              {/* Advanced Payment Gateway Builder (Strictly ADMIN ONLY — methods tab) */}
              {isSuperAdmin && paymentsTab === 'methods' && (
                <div className="cyber-glass rounded-2xl p-3 sm:p-4 space-y-4 border border-cyan-500/25 min-w-0 overflow-hidden">
                  <div className="min-w-0">
                    <h3 className="text-xs sm:text-sm font-black text-white leading-snug">
                      باني طرق الشحن المتقدم (أيقونة + صورة QR + تعليمات + خانات مخصصة + رفع الإشعار)
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                      أضف أو عدّل أي طريقة شحن، ارفع أيقونتها وصورة الـ QR الخاصة بها، وحدد الخانات المطلوبة من العميل.
                    </p>
                  </div>

                  {/* New Gateway Creator Form */}
                  <div className="p-3 sm:p-3.5 rounded-xl bg-[#070A12] border border-white/10 space-y-3 min-w-0">
                    <div className="text-xs font-extrabold text-cyan-300">+ إضافة طريقة شحن جديدة</div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
                      <input
                        type="text"
                        value={newGwName}
                        onChange={(e) => setNewGwName(e.target.value)}
                        placeholder="اسم طريقة الشحن *"
                        className="w-full min-w-0 px-3 py-2 text-xs rounded-xl bg-[#0B0F1A] border border-white/10 text-white"
                      />
                      <input
                        type="text"
                        value={newGwAddress}
                        onChange={(e) => setNewGwAddress(e.target.value)}
                        placeholder="عنوان المحفظة / IBAN / الرقم *"
                        className="w-full min-w-0 px-3 py-2 text-xs font-mono rounded-xl bg-[#0B0F1A] border border-white/10 text-white"
                        dir="ltr"
                      />
                      <input
                        type="text"
                        value={newGwHolder}
                        onChange={(e) => setNewGwHolder(e.target.value)}
                        placeholder="اسم المستفيد"
                        className="w-full min-w-0 px-3 py-2 text-xs rounded-xl bg-[#0B0F1A] border border-white/10 text-white"
                      />
                      <div className="grid grid-cols-2 gap-1.5 min-w-0">
                        <select
                          value={newGwCurrency}
                          onChange={(e) => setNewGwCurrency(e.target.value as SupportedCurrency)}
                          className="w-full min-w-0 px-2 py-2 text-xs rounded-xl bg-[#0B0F1A] border border-white/10 text-white"
                        >
                          <option value="USD">USD</option>
                          <option value="USDT">USDT</option>
                          <option value="SYP">SYP</option>
                          <option value="TRY">TRY</option>
                        </select>
                        <input
                          type="number"
                          value={newGwMin}
                          onChange={(e) => setNewGwMin(e.target.value)}
                          placeholder="الحد الأدنى"
                          className="w-full min-w-0 px-2 py-2 text-xs font-mono rounded-xl bg-[#0B0F1A] border border-white/10 text-white"
                        />
                      </div>
                    </div>

                    {/* Icon Upload + QR Image Upload */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="p-2.5 rounded-xl bg-[#0B0F1A] border border-white/10 space-y-2 min-w-0">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5">
                            <ImageIcon className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                            <span>أيقونة طريقة الشحن (اختياري)</span>
                          </span>
                          <label className="px-2.5 py-1 rounded-lg bg-indigo-600/30 hover:bg-indigo-600/50 text-cyan-300 text-[10px] font-bold whitespace-nowrap shrink-0 cursor-pointer">
                            رفع أيقونة
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              className="hidden"
                              onChange={(e) => {
                                handleImageFileToDataUrl(e.target.files?.[0], 512 * 1024, setNewGwIconUrl);
                                e.target.value = '';
                              }}
                            />
                          </label>
                        </div>
                        <div className="flex items-center gap-2 min-w-0">
                          {newGwIconUrl && (
                            <img
                              src={newGwIconUrl}
                              alt="Icon"
                              className="w-9 h-9 rounded-lg object-cover border border-white/15 shrink-0"
                            />
                          )}
                          <input
                            type="text"
                            value={newGwIconUrl}
                            onChange={(e) => setNewGwIconUrl(e.target.value)}
                            placeholder="أو الصق رابط أيقونة https://..."
                            className="flex-1 min-w-0 px-2.5 py-1.5 text-[11px] font-mono rounded-lg bg-[#070A12] border border-white/10 text-white"
                            dir="ltr"
                          />
                        </div>
                      </div>

                      <div className="p-2.5 rounded-xl bg-[#0B0F1A] border border-white/10 space-y-2 min-w-0">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5">
                            <QrCode className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            <span>صورة رمز QR للدفع (تعرض للزبون)</span>
                          </span>
                          <label className="px-2.5 py-1 rounded-lg bg-emerald-600/30 hover:bg-emerald-600/50 text-emerald-300 text-[10px] font-bold whitespace-nowrap shrink-0 cursor-pointer">
                            رفع صورة QR
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              className="hidden"
                              onChange={(e) => {
                                handleImageFileToDataUrl(
                                  e.target.files?.[0],
                                  1500 * 1024,
                                  setNewGwQrImageUrl
                                );
                                e.target.value = '';
                              }}
                            />
                          </label>
                        </div>
                        <div className="flex items-center gap-2 min-w-0">
                          {newGwQrImageUrl && (
                            <img
                              src={newGwQrImageUrl}
                              alt="QR"
                              className="w-9 h-9 rounded-lg object-cover bg-white p-0.5 shrink-0"
                            />
                          )}
                          <input
                            type="text"
                            value={newGwQrImageUrl}
                            onChange={(e) => setNewGwQrImageUrl(e.target.value)}
                            placeholder="أو الصق رابط صورة QR https://..."
                            className="flex-1 min-w-0 px-2.5 py-1.5 text-[11px] font-mono rounded-lg bg-[#070A12] border border-white/10 text-white"
                            dir="ltr"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Instructions */}
                    <textarea
                      rows={2}
                      value={newGwInstructions}
                      onChange={(e) => setNewGwInstructions(e.target.value)}
                      placeholder="تعليمات الشحن للزبون (تظهر بوضوح أعلى نموذج التحويل)..."
                      className="w-full px-3 py-2 text-xs rounded-xl bg-[#0B0F1A] border border-white/10 text-white"
                    />

                    {/* Receipt Upload & Badge Toggles */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap items-center gap-2.5 sm:gap-3 text-xs font-bold text-slate-300">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newGwAllowReceipt}
                          onChange={(e) => setNewGwAllowReceipt(e.target.checked)}
                        />
                        <span>السماح برفع صورة إشعار الدفع</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newGwRequireReceipt}
                          disabled={!newGwAllowReceipt}
                          onChange={(e) => setNewGwRequireReceipt(e.target.checked)}
                        />
                        <span>إلزام العميل برفع إشعار الدفع</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer text-emerald-300">
                        <input
                          type="checkbox"
                          checked={newGwShowInstantBadge}
                          onChange={(e) => setNewGwShowInstantBadge(e.target.checked)}
                        />
                        <span>إظهار شارة "تلقائي فوري"</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer text-amber-300">
                        <input
                          type="checkbox"
                          checked={newGwShowVerificationBadge}
                          onChange={(e) => setNewGwShowVerificationBadge(e.target.checked)}
                        />
                        <span>إظهار شارة "يحتاج تحقق"</span>
                      </label>
                    </div>

                    {/* Custom Customer Fields Builder for New Gateway */}
                    <div className="p-2.5 rounded-xl bg-[#0B0F1A] border border-white/10 space-y-2">
                      <div className="text-[11px] font-extrabold text-cyan-300">
                        خانات مطلوبة من العميل (مثل: اسم المحوّل، رقم الهاتف، تاريخ التحويل)
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-12 gap-2 items-center">
                        <input
                          type="text"
                          value={draftFieldLabel}
                          onChange={(e) => setDraftFieldLabel(e.target.value)}
                          placeholder="اسم الخانة (مثال: اسم المرسل)"
                          className="xl:col-span-3 w-full min-w-0 px-2.5 py-1.5 text-xs rounded-lg bg-[#070A12] border border-white/10 text-white"
                        />
                        <input
                          type="text"
                          value={draftFieldPlaceholder}
                          onChange={(e) => setDraftFieldPlaceholder(e.target.value)}
                          placeholder="نص توضيحي (اختياري)"
                          className="xl:col-span-3 w-full min-w-0 px-2.5 py-1.5 text-xs rounded-lg bg-[#070A12] border border-white/10 text-white"
                        />
                        <select
                          value={draftFieldType}
                          onChange={(e) => setDraftFieldType(e.target.value as 'text' | 'number' | 'tel')}
                          className="xl:col-span-2 w-full min-w-0 px-2 py-1.5 text-xs rounded-lg bg-[#070A12] border border-white/10 text-white"
                        >
                          <option value="text">نص</option>
                          <option value="tel">هاتف</option>
                          <option value="number">رقم</option>
                        </select>
                        <label className="xl:col-span-2 flex items-center gap-1.5 px-1 text-[11px] text-slate-300 whitespace-nowrap cursor-pointer">
                          <input
                            type="checkbox"
                            checked={draftFieldRequired}
                            onChange={(e) => setDraftFieldRequired(e.target.checked)}
                          />
                          <span>مطلوب</span>
                        </label>
                        <button
                          type="button"
                          onClick={handleAddDraftField}
                          className="sm:col-span-2 xl:col-span-2 py-1.5 px-2.5 rounded-lg bg-indigo-600 text-white text-xs font-bold whitespace-nowrap cursor-pointer btn-solid-white"
                        >
                          + إضافة خانة
                        </button>
                      </div>

                      {newGwFields.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {newGwFields.map((f) => (
                            <span
                              key={f.id}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-500/20 border border-indigo-400/35 text-[11px] text-white font-bold"
                            >
                              <span>
                                {f.labelAr} {f.required ? '*' : ''}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setNewGwFields((prev) => prev.filter((x) => x.id !== f.id))
                                }
                                className="text-rose-400 hover:text-rose-300 cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={handleAddGateway}
                      className="w-full py-2.5 rounded-xl bg-gradient-to-l from-indigo-600 to-cyan-600 text-white text-xs font-extrabold cursor-pointer btn-solid-white"
                    >
                      + حفظ وإضافة طريقة الشحن الجديدة
                    </button>
                  </div>

                  {/* Existing Gateways List with Full Editing (Icon, QR Image, Instructions, Custom Fields, Receipt Toggle) */}
                  <div className="space-y-3 pt-1">
                    {paymentGateways.map((gw) => {
                      const isExpanded = expandedGwId === gw.id;
                      const gwFields = gw.customFields || [];
                      return (
                        <div
                          key={gw.id}
                          className="p-3 sm:p-3.5 rounded-xl bg-[#070A12] border border-white/10 space-y-2.5 min-w-0 overflow-hidden"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 min-w-0">
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              {gw.iconUrl ? (
                                <img
                                  src={gw.iconUrl}
                                  alt={gw.nameAr}
                                  className="w-9 h-9 rounded-lg object-cover border border-white/15 shrink-0"
                                />
                              ) : (
                                <div className="w-9 h-9 rounded-lg bg-indigo-600/25 text-cyan-300 flex items-center justify-center shrink-0">
                                  <CreditCard className="w-4 h-4" />
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-extrabold text-white truncate">
                                  {gw.nameAr}
                                </div>
                                <div className="text-[10px] font-mono text-slate-400 break-words leading-relaxed">
                                  {gw.currency} · أقل شحن: {Number(gw.minTopUpAmount || 1).toLocaleString('en-US')}
                                  {gw.accountHolder?.trim() ? ` · المستفيد: ${gw.accountHolder.trim()}` : ''} ·{' '}
                                  {gwFields.length} خانات مخصصة ·{' '}
                                  {gw.qrImageUrl ? 'صورة QR مرفوعة ✓' : 'QR تلقائي'}
                                </div>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto">
                              {(() => {
                                const hasInstant =
                                  gw.showInstantBadge ??
                                  (gw.code === 'binance' ||
                                    gw.code === 'usdt_trc20' ||
                                    gw.code === 'usdt_bep20');
                                const hasVerify = Boolean(gw.showVerificationBadge);
                                return (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onUpdatePaymentGateways(
                                          paymentGateways.map((g) =>
                                            g.id === gw.id
                                              ? { ...g, showInstantBadge: !hasInstant }
                                              : g
                                          )
                                        )
                                      }
                                      className={`px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 whitespace-nowrap cursor-pointer border transition-colors ${
                                        hasInstant
                                          ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-300'
                                          : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
                                      }`}
                                      title="تفعيل أو إخفاء شارة تلقائي فوري"
                                    >
                                      <Zap className="w-3 h-3 shrink-0" />
                                      <span>تلقائي فوري {hasInstant ? '✓' : ''}</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onUpdatePaymentGateways(
                                          paymentGateways.map((g) =>
                                            g.id === gw.id
                                              ? { ...g, showVerificationBadge: !hasVerify }
                                              : g
                                          )
                                        )
                                      }
                                      className={`px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 whitespace-nowrap cursor-pointer border transition-colors ${
                                        hasVerify
                                          ? 'bg-amber-500/20 border-amber-400/45 text-amber-300'
                                          : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
                                      }`}
                                      title="تفعيل أو إخفاء شارة يحتاج تحقق"
                                    >
                                      <ShieldCheck className="w-3 h-3 shrink-0" />
                                      <span>يحتاج تحقق {hasVerify ? '✓' : ''}</span>
                                    </button>
                                  </>
                                );
                              })()}
                              <button
                                type="button"
                                onClick={() => setExpandedGwId(isExpanded ? null : gw.id)}
                                className="px-2.5 py-1 rounded-lg bg-indigo-500/20 text-cyan-300 text-[11px] font-bold whitespace-nowrap cursor-pointer"
                              >
                                {isExpanded ? 'إخفاء التعديل' : 'تخصيص (أيقونة / QR / خانات)'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdatePaymentGateways(
                                    paymentGateways.map((g) =>
                                      g.id === gw.id ? { ...g, isEnabled: !g.isEnabled } : g
                                    )
                                  )
                                }
                                className={`px-2.5 py-1 rounded-lg text-[10px] font-bold whitespace-nowrap cursor-pointer ${
                                  gw.isEnabled
                                    ? 'bg-emerald-500/20 text-emerald-300'
                                    : 'bg-rose-500/20 text-rose-300'
                                }`}
                              >
                                {gw.isEnabled ? 'مفعلة ✓' : 'متوقفة'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdatePaymentGateways(
                                    paymentGateways.filter((g) => g.id !== gw.id)
                                  )
                                }
                                className="p-1.5 rounded-lg bg-rose-500/15 text-rose-400 shrink-0 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* Core Editable Gateway Fields: Name, Beneficiary Name, Min Top-Up Amount */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
                            <div>
                              <label className="text-[10px] text-slate-400 block mb-1">
                                اسم طريقة الدفع
                              </label>
                              <input
                                type="text"
                                value={gw.nameAr}
                                placeholder="اسم طريقة الدفع (مثال: شام كاش)"
                                onChange={(e) => {
                                  const nextName = e.target.value;
                                  onUpdatePaymentGateways(
                                    paymentGateways.map((g) =>
                                      g.id === gw.id ? { ...g, nameAr: nextName } : g
                                    )
                                  );
                                }}
                                className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-[#0B0F1A] border border-white/10 text-white focus:outline-none focus:border-cyan-400"
                              />
                            </div>
                            <div>
                              <label className="text-[10px] text-slate-400 block mb-1">
                                اسم المستفيد / صاحب الحساب
                              </label>
                              <input
                                type="text"
                                value={gw.accountHolder || ''}
                                placeholder="اسم المستفيد (اتركه فارغاً للإخفاء)"
                                onChange={(e) => {
                                  const nextHolder = e.target.value;
                                  onUpdatePaymentGateways(
                                    paymentGateways.map((g) =>
                                      g.id === gw.id ? { ...g, accountHolder: nextHolder } : g
                                    )
                                  );
                                }}
                                className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-[#0B0F1A] border border-white/10 text-white focus:outline-none focus:border-cyan-400"
                              />
                            </div>
                            <div>
                              <label className="text-[10px] text-slate-400 block mb-1">
                                أقل مبلغ شحن ({gw.currency})
                              </label>
                              <input
                                type="number"
                                min="0.1"
                                step="any"
                                value={gw.minTopUpAmount ?? ''}
                                placeholder="مثال: 1"
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  const parsed = raw === '' ? 0 : Number(raw);
                                  onUpdatePaymentGateways(
                                    paymentGateways.map((g) =>
                                      g.id === gw.id
                                        ? {
                                            ...g,
                                            minTopUpAmount: Number.isFinite(parsed) ? parsed : 0,
                                          }
                                        : g
                                    )
                                  );
                                }}
                                className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg bg-[#0B0F1A] border border-white/10 text-emerald-300 focus:outline-none focus:border-cyan-400"
                                dir="ltr"
                              />
                            </div>
                          </div>

                          <div>
                            <label className="text-[10px] text-slate-400 block mb-1">
                              عنوان / معرّف الاستلام
                            </label>
                            <input
                              type="text"
                              value={gw.accountAddress}
                              placeholder={
                                gw.code === 'usdt_trc20'
                                  ? 'أدخل عنوان محفظة TRC20 الخاص بك (يبدأ بـ T...)'
                                  : gw.code === 'usdt_bep20'
                                  ? 'أدخل عنوان محفظة BEP20 الخاص بك (يبدأ بـ 0x...)'
                                  : 'عنوان / معرّف الاستلام'
                              }
                              onChange={(e) => {
                                const nextVal = e.target.value;
                                onUpdatePaymentGateways(
                                  paymentGateways.map((g) =>
                                    g.id === gw.id
                                      ? {
                                          ...g,
                                          accountAddress: nextVal,
                                          qrCodeText:
                                            g.code === 'binance'
                                              ? nextVal.trim()
                                                ? `BINANCEPAY:${nextVal.trim()}`
                                                : ''
                                              : nextVal.trim(),
                                        }
                                      : g
                                  )
                                );
                              }}
                              className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg bg-[#0B0F1A] border border-white/10 text-cyan-300"
                              dir="ltr"
                            />
                          </div>

                          {isExpanded && (
                            <div className="pt-2.5 border-t border-white/10 space-y-3">
                              {/* Edit Instructions */}
                              <div>
                                <label className="text-[10px] text-slate-400 block mb-1">
                                  تعليمات الشحن
                                </label>
                                <textarea
                                  rows={2}
                                  value={gw.instructionsAr}
                                  onChange={(e) =>
                                    onUpdatePaymentGateways(
                                      paymentGateways.map((g) =>
                                        g.id === gw.id
                                          ? { ...g, instructionsAr: e.target.value }
                                          : g
                                      )
                                    )
                                  }
                                  className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-[#0B0F1A] border border-white/10 text-white"
                                />
                              </div>

                              {/* Upload / Clear Icon & QR Image */}
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 min-w-0">
                                <div className="p-2.5 rounded-lg bg-[#0B0F1A] border border-white/10 flex flex-wrap items-center justify-between gap-2 min-w-0">
                                  <span className="text-[11px] font-bold text-slate-300">
                                    أيقونة الطريقة:
                                  </span>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <label className="px-2.5 py-1 rounded-md bg-indigo-600/30 text-cyan-300 text-[10px] font-bold cursor-pointer">
                                      رفع أيقونة
                                      <input
                                        type="file"
                                        accept="image/png,image/jpeg,image/webp"
                                        className="hidden"
                                        onChange={(e) => {
                                          handleImageFileToDataUrl(
                                            e.target.files?.[0],
                                            512 * 1024,
                                            (url) =>
                                              onUpdatePaymentGateways(
                                                paymentGateways.map((g) =>
                                                  g.id === gw.id ? { ...g, iconUrl: url } : g
                                                )
                                              )
                                          );
                                          e.target.value = '';
                                        }}
                                      />
                                    </label>
                                    {gw.iconUrl && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onUpdatePaymentGateways(
                                            paymentGateways.map((g) =>
                                              g.id === gw.id ? { ...g, iconUrl: undefined } : g
                                            )
                                          )
                                        }
                                        className="text-rose-400 text-[10px] font-bold cursor-pointer"
                                      >
                                        حذف
                                      </button>
                                    )}
                                  </div>
                                </div>

                                <div className="p-2.5 rounded-lg bg-[#0B0F1A] border border-white/10 flex flex-wrap items-center justify-between gap-2 min-w-0">
                                  <span className="text-[11px] font-bold text-slate-300">
                                    صورة QR مخصصة:
                                  </span>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    {gw.qrImageUrl && (
                                      <img
                                        src={gw.qrImageUrl}
                                        alt="QR"
                                        className="w-7 h-7 rounded bg-white p-0.5 object-contain"
                                      />
                                    )}
                                    <label className="px-2.5 py-1 rounded-md bg-emerald-600/30 text-emerald-300 text-[10px] font-bold cursor-pointer">
                                      رفع QR
                                      <input
                                        type="file"
                                        accept="image/png,image/jpeg,image/webp"
                                        className="hidden"
                                        onChange={(e) => {
                                          handleImageFileToDataUrl(
                                            e.target.files?.[0],
                                            1500 * 1024,
                                            (url) =>
                                              onUpdatePaymentGateways(
                                                paymentGateways.map((g) =>
                                                  g.id === gw.id ? { ...g, qrImageUrl: url } : g
                                                )
                                              )
                                          );
                                          e.target.value = '';
                                        }}
                                      />
                                    </label>
                                    {gw.qrImageUrl && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onUpdatePaymentGateways(
                                            paymentGateways.map((g) =>
                                              g.id === gw.id ? { ...g, qrImageUrl: undefined } : g
                                            )
                                          )
                                        }
                                        className="text-rose-400 text-[10px] font-bold cursor-pointer"
                                      >
                                        حذف
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {/* Receipt Upload Settings */}
                              <div className="flex flex-wrap items-center gap-4 text-[11px] font-bold text-slate-300">
                                <label className="flex items-center gap-1.5 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={gw.allowReceiptUpload !== false}
                                    onChange={(e) =>
                                      onUpdatePaymentGateways(
                                        paymentGateways.map((g) =>
                                          g.id === gw.id
                                            ? { ...g, allowReceiptUpload: e.target.checked }
                                            : g
                                        )
                                      )
                                    }
                                  />
                                  <span>السماح برفع إشعار الدفع</span>
                                </label>
                                <label className="flex items-center gap-1.5 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(gw.requireReceiptUpload)}
                                    onChange={(e) =>
                                      onUpdatePaymentGateways(
                                        paymentGateways.map((g) =>
                                          g.id === gw.id
                                            ? { ...g, requireReceiptUpload: e.target.checked }
                                            : g
                                        )
                                      )
                                    }
                                  />
                                  <span>إشعار الدفع إلزامي</span>
                                </label>
                              </div>

                              {/* Add / Delete Custom Customer Fields */}
                              <div className="space-y-2">
                                <div className="text-[11px] font-bold text-cyan-300">
                                  الخانات المطلوبة من العميل ({gwFields.length}):
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  {gwFields.map((f) => (
                                    <span
                                      key={f.id}
                                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-[11px] text-white"
                                    >
                                      <span>
                                        {f.labelAr} {f.required ? '(مطلوب)' : '(اختياري)'}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onUpdatePaymentGateways(
                                            paymentGateways.map((g) =>
                                              g.id === gw.id
                                                ? {
                                                    ...g,
                                                    customFields: (g.customFields || []).filter(
                                                      (x) => x.id !== f.id
                                                    ),
                                                  }
                                                : g
                                            )
                                          )
                                        }
                                        className="text-rose-400 hover:text-rose-300 cursor-pointer"
                                      >
                                        <X className="w-3 h-3" />
                                      </button>
                                    </span>
                                  ))}
                                </div>

                                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                                  <input
                                    type="text"
                                    value={editingGwFieldLabel[gw.id] || ''}
                                    onChange={(e) =>
                                      setEditingGwFieldLabel((p) => ({
                                        ...p,
                                        [gw.id]: e.target.value,
                                      }))
                                    }
                                    placeholder="أضف خانة جديدة للعميل (مثلاً: رقم الهاتف)"
                                    className="w-full sm:flex-1 min-w-0 px-2.5 py-2 sm:py-1.5 text-xs rounded-lg bg-[#0B0F1A] border border-white/10 text-white"
                                  />
                                  <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                                    <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={editingGwFieldRequired[gw.id] ?? true}
                                        onChange={(e) =>
                                          setEditingGwFieldRequired((p) => ({
                                            ...p,
                                            [gw.id]: e.target.checked,
                                          }))
                                        }
                                      />
                                      <span>مطلوبة</span>
                                    </label>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const lbl = (editingGwFieldLabel[gw.id] || '').trim();
                                        if (!lbl) return;
                                        const newF: PaymentGatewayCustomField = {
                                          id: `cf-${Date.now()}`,
                                          labelAr: lbl,
                                          type: 'text',
                                          required: editingGwFieldRequired[gw.id] ?? true,
                                        };
                                        onUpdatePaymentGateways(
                                          paymentGateways.map((g) =>
                                            g.id === gw.id
                                              ? {
                                                  ...g,
                                                  customFields: [...(g.customFields || []), newF],
                                                }
                                              : g
                                          )
                                        );
                                        setEditingGwFieldLabel((p) => ({ ...p, [gw.id]: '' }));
                                      }}
                                      className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold cursor-pointer btn-solid-white"
                                    >
                                      + إضافة
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="pt-2.5 border-t border-white/10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                    <span className="text-[11px] text-slate-400 leading-relaxed">
                      بعد تعديل أي عنوان محفظة أو تعليمات أعلاه، اضغط الزر لحفظ التغييرات نهائياً في قاعدة البيانات:
                    </span>
                    <button
                      type="button"
                      onClick={handleSaveGatewaysToDatabase}
                      disabled={savingGatewaysDb}
                      className="w-full sm:w-auto px-4 py-2.5 sm:py-2 rounded-xl bg-gradient-to-l from-emerald-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 text-slate-950 text-xs font-black text-center cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      {savingGatewaysDb ? 'جاري الحفظ...' : 'حفظ ومزامنة بوابات الدفع في قاعدة البيانات'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 6B. KYC IDENTITY VERIFICATION REVIEW (ADMIN & MODERATOR) */}
          {activeSection === 'kyc' && (
            <div className="space-y-4">
              <div className="cyber-glass rounded-2xl p-4 space-y-4 border border-cyan-500/25">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
                      <BadgeCheck className="w-5 h-5 text-cyan-400" />
                      <span>مراجعة طلبات توثيق الهوية (KYC)</span>
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      تحقق من صور الهوية الأمامية والخلفية والسيلفي مع الهوية لمراجعة طلبات التوثيق المقدّمة.
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    {(['PENDING', 'APPROVED', 'REJECTED', 'ALL'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => {
                          setKycFilter(f);
                          setKycPage(1);
                        }}
                        className={`px-3 py-1.5 rounded-lg text-[11px] font-extrabold cursor-pointer ${
                          kycFilter === f
                            ? 'bg-cyan-600 text-white'
                            : 'bg-white/5 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        {f === 'PENDING'
                          ? `معلقة (${kycRecords.filter((k) => k.status === 'PENDING').length})`
                          : f === 'APPROVED'
                          ? 'موثقة ✓'
                          : f === 'REJECTED'
                          ? 'مرفوضة'
                          : 'الكل'}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={fetchKycRecords}
                      disabled={loadingKyc}
                      className="p-2 rounded-lg bg-white/5 hover:bg-white/10 text-cyan-300 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingKyc ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                </div>

                {(() => {
                  const filteredKyc = kycRecords.filter((k) =>
                    kycFilter === 'ALL' ? true : k.status === kycFilter
                  );
                  if (filteredKyc.length === 0) {
                    return (
                      <div className="py-10 text-center text-xs text-slate-400 bg-[#070A12] rounded-xl border border-white/5">
                        لا توجد طلبات توثيق هوية في هذه القائمة حالياً.
                      </div>
                    );
                  }
                  return (
                    <div className="space-y-3">
                      {filteredKyc
                        .slice((kycPage - 1) * PAGE_SIZE, kycPage * PAGE_SIZE)
                        .map((rec) => (
                          <div
                            key={rec.userId}
                            className="p-4 rounded-xl bg-[#070A12] border border-white/10 space-y-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <div className="text-xs sm:text-sm font-black text-white">
                                  {rec.fullName}{' '}
                                  <span className="text-[11px] font-normal text-slate-400">
                                    ({rec.userNameAr})
                                  </span>
                                </div>
                                <div className="text-[11px] font-mono text-slate-400 mt-0.5" dir="ltr">
                                  {rec.userEmail} · Doc #: <strong className="text-cyan-300">{rec.documentNumber}</strong>
                                </div>
                              </div>

                              <span
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                                  rec.status === 'APPROVED'
                                    ? 'bg-emerald-500/20 text-emerald-300'
                                    : rec.status === 'REJECTED'
                                    ? 'bg-rose-500/20 text-rose-300'
                                    : 'bg-amber-500/20 text-amber-300'
                                }`}
                              >
                                {rec.status === 'PENDING'
                                  ? 'بانتظار المراجعة'
                                  : rec.status === 'APPROVED'
                                  ? 'موثّق ✓'
                                  : `مرفوض: ${rec.rejectionReason || ''}`}
                              </span>
                            </div>

                            {/* 3 KYC Photos */}
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                              {[
                                { label: 'الوجه الأمامي للهوية', src: rec.idFrontImageUrl },
                                { label: 'الوجه الخلفي للهوية', src: rec.idBackImageUrl },
                                { label: 'سيلفي وهو يحمل الهوية', src: rec.selfieWithIdImageUrl },
                              ].map((imgItem) => (
                                <button
                                  key={imgItem.label}
                                  type="button"
                                  onClick={() =>
                                    setReceiptLightbox({
                                      src: imgItem.src,
                                      title: `${rec.fullName} — ${imgItem.label}`,
                                    })
                                  }
                                  className="group relative rounded-xl overflow-hidden border border-white/15 bg-black text-start cursor-pointer"
                                >
                                  <img
                                    src={imgItem.src}
                                    alt={imgItem.label}
                                    className="w-full h-32 object-cover"
                                  />
                                  <div className="px-2.5 py-1.5 bg-[#0B0F1A] text-[10px] font-bold text-cyan-300 flex items-center justify-between">
                                    <span>{imgItem.label}</span>
                                    <ZoomIn className="w-3.5 h-3.5" />
                                  </div>
                                </button>
                              ))}
                            </div>

                            {rec.status === 'PENDING' && (
                              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/10">
                                <button
                                  type="button"
                                  disabled={reviewingKycUserId === rec.userId}
                                  onClick={() => handleReviewKyc(rec.userId, 'APPROVE')}
                                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 btn-solid-white"
                                >
                                  <CheckCircle2 className="w-4 h-4" />
                                  <span>اعتماد الهوية</span>
                                </button>

                                <input
                                  type="text"
                                  value={kycRejectReasonById[rec.userId] || ''}
                                  onChange={(e) =>
                                    setKycRejectReasonById((p) => ({
                                      ...p,
                                      [rec.userId]: e.target.value,
                                    }))
                                  }
                                  placeholder="سبب الرفض (إن وجد)"
                                  className="flex-1 min-w-[160px] px-3 py-2 text-xs rounded-lg bg-[#0B0F1A] border border-white/10 text-white"
                                />

                                <button
                                  type="button"
                                  disabled={reviewingKycUserId === rec.userId}
                                  onClick={() => handleReviewKyc(rec.userId, 'REJECT')}
                                  className="px-3.5 py-2 rounded-lg bg-rose-600/20 border border-rose-500/40 text-rose-300 text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                >
                                  <XCircle className="w-4 h-4" />
                                  <span>رفض</span>
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      <AdminPagination
                        currentPage={kycPage}
                        totalItems={filteredKyc.length}
                        pageSize={PAGE_SIZE}
                        onPageChange={setKycPage}
                        itemLabel="ملف توثيق"
                      />
                    </div>
                  );
                })()}
              </div>
            </div>
          )}

          {/* 7. CMS, SOCIAL LINKS (SHOW/HIDE ON EMPTY) & ESIM */}
          {activeSection === 'cms_esim' && isSuperAdmin && (
            <div className="space-y-4">
              <div className="cyber-glass rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Megaphone className="w-4 h-4 text-cyan-400" />
                    <h3 className="text-sm font-black text-white">
                      التحكم الكامل بشريط الإعلانات المتحرك نحو اليمين
                    </h3>
                  </div>

                  <label className="flex items-center gap-2 text-xs font-bold text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cmsConfig.announcementEnabled}
                      onChange={(e) =>
                        onUpdateCmsConfig({ ...cmsConfig, announcementEnabled: e.target.checked })
                      }
                    />
                    <span>تفعيل الشريط</span>
                  </label>
                </div>

                <textarea
                  rows={2}
                  value={cmsConfig.announcementText}
                  onChange={(e) =>
                    onUpdateCmsConfig({ ...cmsConfig, announcementText: e.target.value })
                  }
                  placeholder="أدخل نص الإعلان الذي سيتحرك نحو اليمين في أعلى المنصة..."
                  className="w-full px-3 py-2 text-xs rounded-xl bg-[#070A12] border border-white/10 text-white"
                />

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-400 font-bold">سرعة الحركة:</span>
                    {[
                      { id: 'slow', label: 'بطيء' },
                      { id: 'normal', label: 'متوسط' },
                      { id: 'fast', label: 'سريع' },
                    ].map((sp) => (
                      <button
                        key={sp.id}
                        type="button"
                        onClick={() =>
                          onUpdateCmsConfig({
                            ...cmsConfig,
                            announcementSpeed: sp.id as 'slow' | 'normal' | 'fast',
                          })
                        }
                        className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                          (cmsConfig.announcementSpeed || 'normal') === sp.id
                            ? 'bg-indigo-600 text-white'
                            : 'bg-[#070A12] text-slate-400 border border-white/10'
                        }`}
                      >
                        {sp.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      onUpdateCmsConfig({
                        ...cmsConfig,
                        announcementPaused: !cmsConfig.announcementPaused,
                      })
                    }
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                      cmsConfig.announcementPaused
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'bg-emerald-500/20 text-emerald-300'
                    }`}
                  >
                    {cmsConfig.announcementPaused ? 'استئناف الحركة ▶' : 'إيقاف الحركة مؤقتاً ⏸'}
                  </button>
                </div>
              </div>

              {/* HERO SLIDER FULL ADMIN CONTROL */}
              <div className="cyber-glass rounded-2xl p-4 space-y-4 border border-cyan-500/30">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/10">
                  <div className="flex items-center gap-2">
                    <ImageIcon className="w-4 h-4 text-cyan-400" />
                    <div>
                      <h3 className="text-sm font-black text-white">
                        التحكم الكامل بالسلايدر الرئيسي ({(cmsConfig.heroSlides || []).length} شرائح)
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        ارفع صورة من جهازك أو الصق رابطاً — جميع النصوص والأزرار اختيارية تماماً.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-1.5 text-xs font-bold text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cmsConfig.sliderAutoPlay !== false}
                        onChange={(e) =>
                          onUpdateCmsConfig({ ...cmsConfig, sliderAutoPlay: e.target.checked })
                        }
                      />
                      <span>تشغيل تلقائي</span>
                    </label>

                    <select
                      value={cmsConfig.sliderAutoPlayMs || 5500}
                      onChange={(e) =>
                        onUpdateCmsConfig({ ...cmsConfig, sliderAutoPlayMs: Number(e.target.value) })
                      }
                      className="px-2.5 py-1 text-xs rounded-lg bg-[#070A12] border border-white/10 text-white"
                    >
                      <option value={3500}>سريع (3.5 ث)</option>
                      <option value={5500}>متوسط (5.5 ث)</option>
                      <option value={8000}>بطيء (8 ث)</option>
                    </select>

                    <select
                      value={cmsConfig.sliderTransitionStyle || 'cube3d'}
                      onChange={(e) => {
                        onUpdateCmsConfig({
                          ...cmsConfig,
                          sliderTransitionStyle: e.target.value as NonNullable<
                            SiteCmsConfig['sliderTransitionStyle']
                          >,
                        });
                        showSavedFeedback('تم تحديث نمط الانتقال ثلاثي الأبعاد (3D) للسلايدر.');
                      }}
                      className="px-2.5 py-1 text-xs font-bold rounded-lg bg-[#070A12] border border-cyan-500/40 text-cyan-300"
                      title="نمط انتقال السلايدر 3D"
                    >
                      <option value="cube3d">3D مكعب دوّار (Cube)</option>
                      <option value="coverflow3d">3D كفر فلو (Coverflow)</option>
                      <option value="flip3d">3D قلب بطاقة (Flip)</option>
                      <option value="depthZoom3d">3D عمق وتكبير (Depth Zoom)</option>
                      <option value="tiltSlide3d">3D انزلاق مائل (Tilt Slide)</option>
                    </select>
                  </div>
                </div>

                {/* Add New Slide Form */}
                <div className="p-3.5 rounded-xl bg-[#070A12] border border-white/10 space-y-3">
                  <div className="text-xs font-extrabold text-cyan-300">
                    + إضافة شريحة جديدة إلى السلايدر
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                    <div className="sm:col-span-8">
                      <input
                        type="text"
                        value={slideImageUrl}
                        onChange={(e) => setSlideImageUrl(e.target.value)}
                        placeholder="رابط الصورة (https://...) أو ارفع صورة من جهازك ←"
                        className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#0B0F1A] border border-white/10 text-white"
                        dir="ltr"
                      />
                    </div>
                    <div className="sm:col-span-4 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => slideFileInputRef.current?.click()}
                        className="flex-1 py-2 px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-cyan-400/40 text-cyan-300 text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5 shrink-0" />
                        <span>رفع من الجهاز</span>
                      </button>
                      <input
                        ref={slideFileInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handleSlideImageUpload}
                        className="hidden"
                      />
                    </div>
                  </div>

                  {slideImageUrl && (
                    <div className="relative h-24 rounded-xl overflow-hidden border border-white/10 bg-black/40">
                      <img
                        src={slideImageUrl}
                        alt="معاينة الشريحة"
                        className="w-full h-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => setSlideImageUrl('')}
                        className="absolute top-1.5 left-1.5 px-2 py-0.5 rounded bg-black/70 text-[10px] text-rose-300 font-bold cursor-pointer"
                      >
                        إزالة الصورة
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={slideTitleAr}
                      onChange={(e) => setSlideTitleAr(e.target.value)}
                      placeholder="عنوان الشريحة (اختياري — اتركه فارغاً للصورة فقط)"
                      className="px-3 py-2 text-xs rounded-xl bg-[#0B0F1A] border border-white/10 text-white"
                    />
                    <input
                      type="text"
                      value={slideSubtitleAr}
                      onChange={(e) => setSlideSubtitleAr(e.target.value)}
                      placeholder="وصف مختصر (اختياري)"
                      className="px-3 py-2 text-xs rounded-xl bg-[#0B0F1A] border border-white/10 text-white"
                    />
                    <input
                      type="text"
                      value={slideCtaLabelAr}
                      onChange={(e) => setSlideCtaLabelAr(e.target.value)}
                      placeholder="نص الزر (اختياري — مثلاً: اشحن الآن)"
                      className="px-3 py-2 text-xs rounded-xl bg-[#0B0F1A] border border-white/10 text-white"
                    />
                    <select
                      value={slideCtaAction}
                      onChange={(e) =>
                        setSlideCtaAction(e.target.value as NonNullable<HeroSlideItem['ctaAction']>)
                      }
                      className="px-3 py-2 text-xs rounded-xl bg-[#0B0F1A] border border-white/10 text-white"
                    >
                      <option value="none">بدون زر / صورة فقط</option>
                      <option value="sms">الانتقال إلى أرقام SMS</option>
                      <option value="esim">الانتقال إلى شرائح eSIM</option>
                      <option value="wallet">الانتقال إلى المحفظة والشحن</option>
                      <option value="history">الانتقال إلى سجل الطلبات</option>
                      <option value="external">فتح رابط خارجي (https://)</option>
                    </select>
                  </div>

                  {slideCtaAction === 'external' && (
                    <input
                      type="url"
                      value={slideCtaExternalUrl}
                      onChange={(e) => setSlideCtaExternalUrl(e.target.value)}
                      placeholder="https://example.com"
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#0B0F1A] border border-white/10 text-white"
                      dir="ltr"
                    />
                  )}

                  <button
                    type="button"
                    onClick={handleAddHeroSlide}
                    className="px-4 py-2 rounded-xl bg-gradient-to-l from-indigo-600 to-cyan-600 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer btn-solid-white"
                  >
                    <Plus className="w-4 h-4" />
                    <span>إضافة الشريحة للسلايدر</span>
                  </button>
                </div>

                {/* Existing Slides Management List */}
                <div className="space-y-2.5">
                  {(cmsConfig.heroSlides || []).map((slide, idx, arr) => (
                    <div
                      key={slide.id}
                      className="p-3 rounded-xl bg-[#070A12] border border-white/10 flex flex-col sm:flex-row items-start sm:items-center gap-3"
                    >
                      <img
                        src={slide.imageUrl}
                        alt={slide.titleAr || `شريحة ${idx + 1}`}
                        className="w-full sm:w-32 h-20 rounded-lg object-cover border border-white/10 shrink-0"
                      />

                      <div className="flex-1 min-w-0 w-full space-y-1.5">
                        <input
                          type="text"
                          value={slide.titleAr || ''}
                          onChange={(e) =>
                            onUpdateCmsConfig({
                              ...cmsConfig,
                              heroSlides: (cmsConfig.heroSlides || []).map((s) =>
                                s.id === slide.id ? { ...s, titleAr: e.target.value } : s
                              ),
                            })
                          }
                          placeholder="عنوان الشريحة (اختياري — اتركه فارغاً لإخفائه)"
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-[#0B0F1A] border border-white/10 text-white"
                        />
                        <input
                          type="text"
                          value={slide.subtitleAr || ''}
                          onChange={(e) =>
                            onUpdateCmsConfig({
                              ...cmsConfig,
                              heroSlides: (cmsConfig.heroSlides || []).map((s) =>
                                s.id === slide.id ? { ...s, subtitleAr: e.target.value } : s
                              ),
                            })
                          }
                          placeholder="وصف مختصر (اختياري)"
                          className="w-full px-2.5 py-1.5 text-[11px] rounded-lg bg-[#0B0F1A] border border-white/10 text-slate-300"
                        />
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveHeroSlide(idx, -1)}
                          className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-30 text-slate-300 cursor-pointer"
                          title="تحريك للأعلى"
                        >
                          <ChevronUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === arr.length - 1}
                          onClick={() => handleMoveHeroSlide(idx, 1)}
                          className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-30 text-slate-300 cursor-pointer"
                          title="تحريك للأسفل"
                        >
                          <ChevronDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateCmsConfig({
                              ...cmsConfig,
                              heroSlides: (cmsConfig.heroSlides || []).map((s) =>
                                s.id === slide.id ? { ...s, isEnabled: !s.isEnabled } : s
                              ),
                            })
                          }
                          className={`px-2.5 py-1.5 rounded-lg text-[10px] font-bold cursor-pointer ${
                            slide.isEnabled
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-amber-500/20 text-amber-300'
                          }`}
                        >
                          {slide.isEnabled ? 'ظاهرة' : 'مخفية'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateCmsConfig({
                              ...cmsConfig,
                              heroSlides: (cmsConfig.heroSlides || []).filter(
                                (s) => s.id !== slide.id
                              ),
                            })
                          }
                          className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 cursor-pointer"
                          title="حذف الشريحة"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Admin-Only Site & App Branding + Conditional Social Links */}
              {isSuperAdmin && (
                <div className="cyber-glass rounded-2xl p-4 space-y-4 border border-amber-500/25">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/10">
                    <div>
                      <h3 className="text-sm font-black text-white flex items-center gap-2">
                        <Crown className="w-4 h-4 text-amber-400" />
                        <span>هوية وشعار الموقع والتطبيق (تحكم حصري للمدير العام)</span>
                      </h3>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        غيّر اسم الموقع، اسم التطبيق، وشعار الموقع/التطبيق مباشرة. أي نص عربي تدخله هنا يُترجم تلقائياً للتركية والإنجليزية حسب لغة المستخدم.
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-cyan-500/15 border border-cyan-400/30 text-[10px] font-bold text-cyan-300">
                      <Globe className="w-3.5 h-3.5" />
                      <span>الترجمة التلقائية مفعّلة (AR → TR / EN)</span>
                    </span>
                  </div>

                  {/* Site & App Logo Uploader / Preview */}
                  <div className="p-3.5 rounded-xl bg-[#070A12] border border-white/10 flex flex-col xl:flex-row xl:items-center gap-4">
                    <div className="flex items-center gap-3 min-w-0 xl:max-w-[42%]">
                      <img
                        src={
                          (cmsConfig.siteLogoUrl || './pwa-192x192.png').startsWith('/pwa-')
                            ? `.${cmsConfig.siteLogoUrl}`
                            : cmsConfig.siteLogoUrl || './pwa-192x192.png'
                        }
                        alt={cmsConfig.platformName || 'Logo'}
                        className="w-16 h-16 object-contain drop-shadow-[0_4px_12px_rgba(34,211,238,0.28)] shrink-0"
                      />
                      <div className="space-y-1 min-w-0">
                        <div className="text-xs font-extrabold text-white">شعار الموقع والتطبيق والإشعارات</div>
                        <div className="text-[10px] text-slate-400 leading-relaxed">
                          يُحدَّث تلقائياً في ملف التطبيق الديناميكي (Manifest) وأيقونة الإشعارات والمتصفح معاً.
                          (ملاحظة: التطبيقات المثبّتة مسبقاً على الهاتف تُحدّث أيقونتها عند مزامنة النظام أو إعادة التثبيت)
                        </div>
                      </div>
                    </div>

                    <div className="flex-1 min-w-0 space-y-2">
                      <input
                        ref={logoFileInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        onChange={handleSiteLogoUpload}
                        className="hidden"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => logoFileInputRef.current?.click()}
                          className="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer btn-solid-white"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>رفع شعار من الجهاز</span>
                        </button>

                        <button
                          type="button"
                          disabled={syncingSupabase}
                          onClick={async () => {
                            await onTriggerFullSupabaseSync();
                            showSavedFeedback(
                              'تم حفظ شعار الموقع وتطبيقه على أيقونة الإشعارات والتطبيق والمتصفح معاً!'
                            );
                          }}
                          className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer btn-solid-white"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>
                            {syncingSupabase
                              ? 'جاري الحفظ...'
                              : 'حفظ الشعار وتطبيقه على الإشعارات والتطبيق'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            onUpdateCmsConfig({ ...cmsConfig, siteLogoUrl: './pwa-192x192.png?v=8' });
                            showSavedFeedback('تم استعادة شعار alisim ثلاثي الأبعاد الافتراضي.');
                          }}
                          className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>استعادة الافتراضي</span>
                        </button>
                      </div>

                      <input
                        type="text"
                        value={cmsConfig.siteLogoUrl || ''}
                        onChange={(e) =>
                          onUpdateCmsConfig({ ...cmsConfig, siteLogoUrl: e.target.value })
                        }
                        placeholder="أو الصق رابط صورة الشعار (https://... أو ./pwa-192x192.png)"
                        className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#0B0F1A] border border-white/10 text-white"
                        dir="ltr"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                    <div>
                      <label className="text-[11px] text-slate-400 block mb-1">اسم الموقع (Platform Name)</label>
                      <input
                        type="text"
                        value={cmsConfig.platformName}
                        onChange={(e) =>
                          onUpdateCmsConfig({ ...cmsConfig, platformName: e.target.value })
                        }
                        placeholder="alisim"
                        className="w-full px-3 py-2 text-xs rounded-xl bg-[#070A12] border border-white/10 text-white"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-400 block mb-1">اسم التطبيق المختصر (App Name)</label>
                      <input
                        type="text"
                        value={cmsConfig.appShortName ?? cmsConfig.platformName}
                        onChange={(e) =>
                          onUpdateCmsConfig({ ...cmsConfig, appShortName: e.target.value })
                        }
                        placeholder="alisim"
                        className="w-full px-3 py-2 text-xs rounded-xl bg-[#070A12] border border-white/10 text-white"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-400 block mb-1">رمز PIN للأدمن</label>
                      <input
                        type="text"
                        value={cmsConfig.adminPin}
                        onChange={(e) =>
                          onUpdateCmsConfig({ ...cmsConfig, adminPin: e.target.value })
                        }
                        className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] text-slate-400">رابط تيليجرام (اتركه فارغاً للإخفاء)</label>
                        {cmsConfig.supportTelegram && (
                          <button
                            type="button"
                            onClick={() => onUpdateCmsConfig({ ...cmsConfig, supportTelegram: '' })}
                            className="text-[10px] font-bold text-rose-400 hover:underline cursor-pointer"
                          >
                            حذف الرابط
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        value={cmsConfig.supportTelegram}
                        onChange={(e) =>
                          onUpdateCmsConfig({ ...cmsConfig, supportTelegram: e.target.value })
                        }
                        placeholder="https://t.me/username"
                        className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                        dir="ltr"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] text-slate-400">رقم/رابط واتساب (اتركه فارغاً للإخفاء)</label>
                        {cmsConfig.supportWhatsapp && (
                          <button
                            type="button"
                            onClick={() => onUpdateCmsConfig({ ...cmsConfig, supportWhatsapp: '' })}
                            className="text-[10px] font-bold text-rose-400 hover:underline cursor-pointer"
                          >
                            حذف الرابط
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        value={cmsConfig.supportWhatsapp}
                        onChange={(e) =>
                          onUpdateCmsConfig({ ...cmsConfig, supportWhatsapp: e.target.value })
                        }
                        placeholder="+963900000000"
                        className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                        dir="ltr"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] text-slate-400 block mb-1">رسالة وضع الصيانة (تُترجم تلقائياً)</label>
                      <input
                        type="text"
                        value={cmsConfig.maintenanceMessage}
                        onChange={(e) =>
                          onUpdateCmsConfig({ ...cmsConfig, maintenanceMessage: e.target.value })
                        }
                        className="w-full px-3 py-2 text-xs rounded-xl bg-[#070A12] border border-white/10 text-white"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-white/10">
                    <label className="flex items-center gap-2 text-xs font-bold text-amber-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cmsConfig.maintenanceMode}
                        onChange={(e) =>
                          onUpdateCmsConfig({ ...cmsConfig, maintenanceMode: e.target.checked })
                        }
                      />
                      <AlertTriangle className="w-4 h-4" />
                      <span>تفعيل وضع الصيانة المؤقت للمستخدمين</span>
                    </label>
                  </div>
                </div>
              )}

              <div className="cyber-glass rounded-2xl p-4 space-y-3">
                <h3 className="text-sm font-black text-white flex items-center gap-2">
                  <Wifi className="w-4 h-4 text-cyan-400" />
                  <span>
                    باقات eSIM المخصصة ({customESimPlans.length}) ومخزون LPA ({lpaInventory.length})
                  </span>
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
                  <input
                    type="text"
                    value={newPlanCountryAr}
                    onChange={(e) => setNewPlanCountryAr(e.target.value)}
                    placeholder="الدولة"
                    className="w-full min-w-0 px-2.5 py-2 text-xs rounded-lg bg-[#070A12] border border-white/10 text-white"
                  />
                  <input
                    type="text"
                    value={newPlanIso2}
                    onChange={(e) => setNewPlanIso2(e.target.value)}
                    placeholder="ISO2"
                    className="w-full min-w-0 px-2.5 py-2 text-xs font-mono rounded-lg bg-[#070A12] border border-white/10 text-white"
                  />
                  <input
                    type="number"
                    value={newPlanDataGb}
                    onChange={(e) => setNewPlanDataGb(e.target.value)}
                    placeholder="GB"
                    className="w-full min-w-0 px-2.5 py-2 text-xs font-mono rounded-lg bg-[#070A12] border border-white/10 text-white"
                  />
                  <input
                    type="number"
                    value={newPlanValidity}
                    onChange={(e) => setNewPlanValidity(e.target.value)}
                    placeholder="الأيام"
                    className="w-full min-w-0 px-2.5 py-2 text-xs font-mono rounded-lg bg-[#070A12] border border-white/10 text-white"
                  />
                  <input
                    type="number"
                    step="0.1"
                    value={newPlanBaseUsd}
                    onChange={(e) => setNewPlanBaseUsd(e.target.value)}
                    placeholder="التكلفة $"
                    className="w-full min-w-0 px-2.5 py-2 text-xs font-mono rounded-lg bg-[#070A12] border border-white/10 text-white"
                  />
                  <button
                    type="button"
                    onClick={handleAddCustomPlan}
                    className="px-3 py-2 rounded-lg bg-indigo-600 text-white text-xs font-extrabold whitespace-nowrap cursor-pointer btn-solid-white"
                  >
                    + نشر باقة
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-7 gap-2 pt-2 border-t border-white/10">
                  <input
                    type="text"
                    value={newLpaCountryAr}
                    onChange={(e) => setNewLpaCountryAr(e.target.value)}
                    placeholder="دولة الـ LPA"
                    className="w-full min-w-0 px-2.5 py-2 text-xs rounded-lg bg-[#070A12] border border-white/10 text-white"
                  />
                  <input
                    type="text"
                    value={newLpaIso2}
                    onChange={(e) => setNewLpaIso2(e.target.value)}
                    placeholder="ISO2 أو ANY"
                    className="w-full min-w-0 px-2.5 py-2 text-xs font-mono rounded-lg bg-[#070A12] border border-white/10 text-white"
                  />
                  <input
                    type="text"
                    value={newLpaDataLabel}
                    onChange={(e) => setNewLpaDataLabel(e.target.value)}
                    placeholder="السعة (10GB)"
                    className="w-full min-w-0 px-2.5 py-2 text-xs rounded-lg bg-[#070A12] border border-white/10 text-white"
                  />
                  <input
                    type="text"
                    value={newLpaSmdp}
                    onChange={(e) => setNewLpaSmdp(e.target.value)}
                    placeholder="SM-DP+"
                    dir="ltr"
                    className="w-full min-w-0 px-2.5 py-2 text-xs font-mono rounded-lg bg-[#070A12] border border-white/10 text-white"
                  />
                  <input
                    type="text"
                    value={newLpaCode}
                    onChange={(e) => setNewLpaCode(e.target.value)}
                    placeholder="Activation Code"
                    dir="ltr"
                    className="w-full min-w-0 px-2.5 py-2 text-xs font-mono rounded-lg bg-[#070A12] border border-white/10 text-white"
                  />
                  <input
                    type="text"
                    value={newLpaIccid}
                    onChange={(e) => setNewLpaIccid(e.target.value)}
                    placeholder="ICCID (اختياري)"
                    dir="ltr"
                    className="w-full min-w-0 px-2.5 py-2 text-xs font-mono rounded-lg bg-[#070A12] border border-white/10 text-white"
                  />
                  <button
                    type="button"
                    disabled={savingEsimAction}
                    onClick={handleAddLpaItem}
                    className="px-3 py-2 rounded-lg bg-cyan-600 disabled:opacity-50 text-white text-xs font-extrabold whitespace-nowrap cursor-pointer btn-solid-white"
                  >
                    + إضافة LPA
                  </button>
                </div>

                {(customESimPlans.length > 0 || lpaInventory.length > 0) && (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-2 border-t border-white/10">
                    {customESimPlans.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold text-slate-300">
                          الباقات المخصصة المنشورة ({customESimPlans.length})
                        </div>
                        <div className="space-y-1 max-h-48 overflow-y-auto">
                          {customESimPlans.map((p) => (
                            <div
                              key={p.id}
                              className="p-2 rounded-lg bg-[#070A12] border border-white/10 flex items-center justify-between gap-2 text-[11px]"
                            >
                              <div className="min-w-0 truncate">
                                <span className="font-bold text-white">{p.countryNameAr}</span> ·{' '}
                                <span className="text-cyan-300">{p.dataLabelAr}</span> ·{' '}
                                <span className="font-mono text-emerald-300">
                                  ${Number(p.baseCostUsd || 0).toFixed(2)}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleDeleteCustomPlan(p.id)}
                                className="px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 font-bold shrink-0 cursor-pointer"
                              >
                                حذف
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {lpaInventory.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold text-slate-300">
                          مخزون LPA الجاهز للتسليم الفوري ({lpaInventory.filter((i) => !i.isUsed).length} متاح)
                        </div>
                        <div className="space-y-1 max-h-48 overflow-y-auto">
                          {lpaInventory.slice(0, 30).map((item) => (
                            <div
                              key={item.id}
                              className="p-2 rounded-lg bg-[#070A12] border border-white/10 flex items-center justify-between gap-2 text-[11px]"
                            >
                              <div className="min-w-0 truncate">
                                <span className="font-bold text-white">
                                  {item.countryNameAr} ({item.iso2})
                                </span>{' '}
                                · <span className="font-mono text-slate-400">{item.smdpAddress}</span>{' '}
                                ·{' '}
                                <span className={item.isUsed ? 'text-rose-400' : 'text-emerald-400'}>
                                  {item.isUsed ? 'مُسلّمة' : 'متاحة'}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleDeleteLpaItem(item.id)}
                                className="px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 font-bold shrink-0 cursor-pointer"
                              >
                                حذف
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 8. API KEYS & SUPABASE (Server-Side Secrets Only — Zero Client Exposure) */}
          {activeSection === 'api_cloud' && isSuperAdmin && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                <div className="cyber-glass rounded-2xl p-4 space-y-3 border border-cyan-500/20 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-black text-white flex items-center gap-2">
                      <Lock className="w-4 h-4 text-cyan-400 shrink-0" />
                      <span>حالة الربط البرمجي على الخادم (Server Secrets)</span>
                    </h3>
                    <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-bold text-emerald-300 whitespace-nowrap shrink-0">
                      مفاتيح محمية في الخادم فقط
                    </span>
                  </div>

                  <div className="space-y-2 text-xs">
                    <div className="p-2.5 rounded-xl bg-[#070A12] border border-white/10 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-bold text-white">مزود الأرقام الافتراضية (SMS API)</div>
                        <div className="text-[10px] text-slate-400 font-mono">
                          {settings.hasApiKey
                            ? `مربوط (${settings.maskedApiKey}) · الرصيد: ${
                                settings.providerBalanceRub !== null
                                  ? `${settings.providerBalanceRub} ₽ (≈ $${settings.providerBalanceUsd ?? '0.00'})`
                                  : 'جاري المزامنة'
                              }`
                            : 'غير مضبوط في متغيرات البيئة'}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-black ${
                          settings.isLiveMode
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-amber-500/20 text-amber-300'
                        }`}
                      >
                        {settings.isLiveMode ? 'متصل مباشر ✓' : 'غير متصل'}
                      </span>
                    </div>

                    <div className="p-2.5 rounded-xl bg-[#070A12] border border-white/10 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-bold text-white">أسعار الصرف المباشرة (مؤشر الصرف اللحظي)</div>
                        <div className="text-[10px] text-slate-400 font-mono">
                          1 USD = {Number(settings.usdToSypRate || 0).toLocaleString('en-US')} ل.س ·{' '}
                          {settings.usdToTryRate || 50.5} ₺
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-black ${
                          settings.hasSyriaTodayKey
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-amber-500/20 text-amber-300'
                        }`}
                      >
                        {settings.hasSyriaTodayKey ? 'متصل مباشر ✓' : 'تلقائي عام'}
                      </span>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-white/10 space-y-1.5">
                    <label className="text-[11px] font-bold text-amber-300 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      <span>حد تنبيه انخفاض رصيد مزود الأرقام ($ USD)</span>
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={lowBalanceThreshold}
                      onChange={(e) => setLowBalanceThreshold(e.target.value)}
                      placeholder="20"
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                      dir="ltr"
                    />
                    <p className="text-[10px] text-slate-400">
                      سيظهر تنبيه أحمر وإشعار فوري للمدير العام فور هبوط رصيد المزود تحت هذا المبلغ.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleSaveGlobalPricingOrApi}
                    disabled={savingSettings}
                    className="w-full py-2.5 rounded-xl bg-gradient-to-l from-indigo-600 to-cyan-600 text-white text-xs font-extrabold cursor-pointer"
                  >
                    حفظ حد التنبيه وتحديث بيانات المزود
                  </button>
                </div>

                <div className="cyber-glass rounded-2xl p-4 space-y-3 border border-emerald-500/25 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-black text-white flex items-center gap-2">
                      <Database className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>قاعدة البيانات السحابية</span>
                    </h3>
                    <span
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-black ${
                        settings.supabaseTablesReady
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : settings.hasSupabaseConfig
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-rose-500/20 text-rose-300'
                      }`}
                    >
                      {settings.supabaseTablesReady
                        ? 'متصل وجاهز ✓'
                        : settings.hasSupabaseConfig
                        ? 'متصل — بانتظار الجداول'
                        : 'غير مضبوط'}
                    </span>
                  </div>

                  <div className="p-3 rounded-xl bg-[#070A12] border border-white/10 text-[11px] text-slate-300 leading-relaxed space-y-1.5">
                    <div>
                      <strong className="text-white">حالة الاتصال السحابي:</strong>{' '}
                      <span className="text-cyan-300">
                        {settings.supabaseStatusMessage || supabaseConfig.syncStatusText}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-400">
                      مفاتيح الاتصال السحابي محفوظة بأمان تام على الخادم فقط ولا تُرسل للمتصفح إطلاقاً.
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setShowSqlHubModal(true)}
                      className="py-2.5 px-3 rounded-xl bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/40 text-indigo-200 text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Database className="w-4 h-4" />
                      <span>أكواد إنشاء الجداول (SQL)</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void onTriggerFullSupabaseSync()}
                      disabled={syncingSupabase}
                      className="py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-4 h-4 ${syncingSupabase ? 'animate-spin' : ''}`} />
                      <span>مزامنة فورية مع قاعدة البيانات</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Automated GrizzlySMS Web eSIM Direct Ordering & Auto-Delivery Session */}
              <div className="cyber-glass rounded-2xl p-4 space-y-3 border border-cyan-500/30">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-black text-white flex items-center gap-2">
                      <Wifi className="w-4 h-4 text-cyan-400" />
                      <span>ربط التسليم التلقائي لـ eSIM من حساب غرزلي</span>
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      شراء تلقائي مباشر من رصيدك في غرزلي وسحب رمز QR وبيانات التثبيت للعميل فور جهوزيتها بدون تدخل يدوي
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-xl text-[11px] font-extrabold border ${
                      settings.hasGrizzlyEsimSession
                        ? settings.grizzlyEsimSessionMode === 'AUTO_REFRESH'
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                          : 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                        : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                    }`}
                  >
                    {settings.hasGrizzlyEsimSession
                      ? settings.grizzlyEsimSessionMode === 'AUTO_REFRESH'
                        ? 'متصل بتجديد تلقائي مستمر ✓'
                        : 'متصل (توكن فقط)'
                      : 'غير مربوط'}
                  </span>
                </div>

                {settings.hasGrizzlyEsimSession && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                    <div className="p-2.5 rounded-xl bg-[#070A12] border border-white/10">
                      <div className="text-slate-400 text-[10px]">حساب غرزلي المرتبط</div>
                      <div className="font-mono font-bold text-white truncate mt-0.5" dir="ltr">
                        {settings.grizzlyEsimAccountLabel || 'Active Web Session'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-[#070A12] border border-white/10">
                      <div className="text-slate-400 text-[10px]">رصيد غرزلي (eSIM)</div>
                      <div className="font-mono font-bold text-emerald-300 mt-0.5">
                        {typeof settings.grizzlyEsimBalanceUsd === 'number'
                          ? `$${settings.grizzlyEsimBalanceUsd.toFixed(2)}`
                          : '—'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-[#070A12] border border-white/10">
                      <div className="text-slate-400 text-[10px]">آخر فحص تلقائي</div>
                      <div className="font-mono text-cyan-300 mt-0.5">
                        {settings.grizzlyEsimLastSyncAt
                          ? new Date(settings.grizzlyEsimLastSyncAt).toLocaleString('ar-EG')
                          : 'الآن'}
                      </div>
                    </div>
                  </div>
                )}

                {settings.grizzlyEsimLastError && (
                  <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-[11px] text-rose-200 font-mono">
                    آخر تنبيه: {settings.grizzlyEsimLastError}
                  </div>
                )}

                <div className="p-3 rounded-xl bg-[#070A12] border border-white/10 space-y-2.5 text-[11px] text-slate-300">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-cyan-300">
                      طريقة الربط السريعة (مرة واحدة فقط — يُحفظ في الخادم ويتجدد تلقائياً):
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleCopyGrizzlyMobileBookmarklet}
                        className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-200 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        {copiedGrizzlyBookmarklet ? (
                          <Check className="w-3 h-3" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>
                          {copiedGrizzlyBookmarklet
                            ? 'تم نسخ كود التابلت/الهاتف!'
                            : 'نسخ كود التابلت والهاتف (Android Chrome)'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={handleCopyGrizzlyConsoleSnippet}
                        className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-200 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        {copiedGrizzlySnippet ? (
                          <Check className="w-3 h-3" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>
                          {copiedGrizzlySnippet
                            ? 'تم نسخ الأمر!'
                            : 'كمبيوتر: copy(document.cookie)'}
                        </span>
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-slate-400 leading-relaxed">
                    <div className="p-2.5 rounded-lg bg-white/[0.03] border border-white/5 space-y-1">
                      <div className="text-[10px] font-extrabold text-emerald-300">
                        من التابلت أو الهاتف (Chrome Android بدون Console):
                      </div>
                      <ol className="list-decimal list-inside space-y-1">
                        <li>اضغط «نسخ كود التابلت والهاتف» بالأعلى.</li>
                        <li>
                          في Chrome افتح <span className="font-mono text-slate-200">grizzlysms.com/esim</span> واحفظ الصفحة في المفضلة (★)، ثم عدّل رابط المفضلة والصق الكود المنسوخ مكان الرابط.
                        </li>
                        <li>اكتب اسم المفضلة في شريط العنوان واضغط على نتيجتها (★) ليظهر مربع الجلسة جاهزاً للنسخ، ثم الصقه بالأسفل.</li>
                      </ol>
                    </div>
                    <div className="p-2.5 rounded-lg bg-white/[0.03] border border-white/5 space-y-1">
                      <div className="text-[10px] font-extrabold text-cyan-300">
                        من الكمبيوتر (أو متصفح Kiwi):
                      </div>
                      <ol className="list-decimal list-inside space-y-1">
                        <li>
                          افتح <span className="font-mono text-slate-200">grizzlysms.com/esim</span> واضغط{' '}
                          <span className="font-mono text-slate-200">F12</span> (Console أو Cookies).
                        </li>
                        <li>
                          شغّل <span className="font-mono text-cyan-300">copy(document.cookie)</span> أو انسخ{' '}
                          <span className="font-mono text-emerald-300">authToken</span> و{' '}
                          <span className="font-mono text-emerald-300">refreshToken</span>.
                        </li>
                        <li>الصق الناتج في الحقل أدناه واضغط «ربط واختبار الجلسة الآن».</li>
                      </ol>
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-300 mb-1">
                      لصق ذكي للجلسة (Cookie كامل أو JSON أو Token)
                    </label>
                    <textarea
                      rows={3}
                      value={grizzlyRawSessionInput}
                      onChange={(e) => setGrizzlyRawSessionInput(e.target.value)}
                      placeholder="authToken=eyJ...; refreshToken=..."
                      dir="ltr"
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white placeholder:text-slate-600"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-400 mb-1">
                        أو authToken (Access Token) منفرداً
                      </label>
                      <input
                        type="password"
                        value={grizzlyAccessTokenInput}
                        onChange={(e) => setGrizzlyAccessTokenInput(e.target.value)}
                        placeholder="eyJhbGci..."
                        dir="ltr"
                        className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-400 mb-1">
                        مع refreshToken للتجديد التلقائي الدائم
                      </label>
                      <input
                        type="password"
                        value={grizzlyRefreshTokenInput}
                        onChange={(e) => setGrizzlyRefreshTokenInput(e.target.value)}
                        placeholder="refresh_token..."
                        dir="ltr"
                        className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                      />
                    </div>
                  </div>
                </div>

                {grizzlyEsimFeedback && (
                  <div
                    className={`p-2.5 rounded-xl text-xs font-bold border ${
                      grizzlyEsimFeedback.type === 'success'
                        ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                        : 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                    }`}
                  >
                    {grizzlyEsimFeedback.text}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSaveGrizzlyEsimSession}
                    disabled={savingGrizzlyEsimSession}
                    className="flex-1 min-w-[180px] py-2.5 px-4 rounded-xl bg-gradient-to-l from-cyan-600 to-indigo-600 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Zap className="w-4 h-4" />
                    <span>
                      {savingGrizzlyEsimSession
                        ? 'جاري التحقق والربط...'
                        : 'ربط واختبار الجلسة الآن'}
                    </span>
                  </button>

                  {settings.hasGrizzlyEsimSession && (
                    <>
                      <button
                        type="button"
                        onClick={handleSyncGrizzlyEsimNow}
                        disabled={syncingGrizzlyEsimNow}
                        className="py-2.5 px-3.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-4 h-4 ${syncingGrizzlyEsimNow ? 'animate-spin' : ''}`}
                        />
                        <span>مزامنة الطلبات الآن</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleDisconnectGrizzlyEsimSession}
                        disabled={savingGrizzlyEsimSession}
                        className="py-2.5 px-3.5 rounded-xl bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-rose-300 text-xs font-extrabold cursor-pointer disabled:opacity-50"
                      >
                        فصل الجلسة
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Automated Binance Pay & Digital Network Receiving Addresses */}
              <div className="cyber-glass rounded-2xl p-4 space-y-3 border border-amber-500/25">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-black text-white flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-amber-400" />
                      <span>إعدادات الشحن التلقائي (Binance Pay & الشبكات الرقمية)</span>
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      عناوين الاستلام العامة المستخدمة في التحقق الفوري التلقائي
                    </p>
                  </div>

                  <span
                    className={`px-2.5 py-1 rounded-xl text-[11px] font-extrabold border ${
                      settings.hasBinanceApiKeys
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                    }`}
                  >
                    {settings.hasBinanceApiKeys
                      ? 'التحقق التلقائي المتصل: نشط عبر الخادم ✓'
                      : 'التحقق التلقائي: عبر مفاتيح الخادم'}
                  </span>
                </div>

                <div className="p-2.5 rounded-xl bg-[#070A12] border border-white/10 text-[11px] text-slate-300 leading-relaxed">
                  لحماية أموالك، لا تُحفظ أي مفاتيح سرية في المتصفح أبداً وتُدار حصراً على الخادم بصلاحية القراءة فقط دون سحب أو تداول.
                  أما التحقق الفوري عبر شبكات (<strong className="text-emerald-300">USDT-TRC20</strong> و{' '}
                  <strong className="text-amber-300">USDT-BEP20</strong>) فيعمل مباشرة وفوراً بمجرد حفظ عناوين المحافظ أدناه!
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[11px] font-bold text-slate-300 block mb-1">
                      معرّف Binance Pay ID
                    </label>
                    <input
                      type="text"
                      value={binancePayIdInput}
                      onChange={(e) => setBinancePayIdInput(e.target.value)}
                      placeholder="أدخل Binance Pay ID الخاص بحسابك"
                      dir="ltr"
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-emerald-300 block mb-1">
                      عنوان محفظة USDT (TRC20 — TRON)
                    </label>
                    <input
                      type="text"
                      value={usdtTrc20Input}
                      onChange={(e) => setUsdtTrc20Input(e.target.value)}
                      placeholder="T..."
                      dir="ltr"
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-amber-300 block mb-1">
                      عنوان محفظة USDT (BEP20 — BSC)
                    </label>
                    <input
                      type="text"
                      value={usdtBep20Input}
                      onChange={(e) => setUsdtBep20Input(e.target.value)}
                      placeholder="0x..."
                      dir="ltr"
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleSaveAutoPayAddresses}
                  disabled={savingAutoPayAddrs}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-l from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 text-xs font-black cursor-pointer disabled:opacity-50"
                >
                  {savingAutoPayAddrs ? 'جاري الحفظ...' : 'حفظ ومزامنة عناوين الاستلام التلقائي'}
                </button>
              </div>

              {/* Automated Payment API Credentials & Live Gateway Diagnostics */}
              <div className="cyber-glass rounded-2xl p-4 space-y-3 border border-emerald-500/25">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-black text-white flex items-center gap-2">
                      <Wifi className="w-4 h-4 text-emerald-400" />
                      <span>إعدادات وفحص التحقق التلقائي الحقيقي لبوابات الدفع (API)</span>
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      ربط مباشر عبر TronScan/TronGrid (TRC20) و BSC RPC/Etherscan V2 (BEP20) و Binance Pay API و MacroDroid Webhook (سيرياتيل كاش) — شام كاش يعمل بالدفع والمراجعة اليدوية.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleTestPaymentConnections()}
                    disabled={testingPayConns}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer btn-solid-white"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${testingPayConns ? 'animate-spin' : ''}`} />
                    <span>{testingPayConns ? 'جاري فحص البوابات...' : 'فحص الاتصال الحي لجميع البوابات'}</span>
                  </button>
                </div>

                {testingPayConns && (
                  <div className="scan-surface-sheen p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/35 space-y-2.5">
                    <WaitingSignalOrb
                      size="sm"
                      tone="emerald"
                      variant="radar"
                      label="جاري فحص الاتصال المباشر بجميع بوابات الدفع..."
                      sublabel="TRON (TRC20) · BSC (BEP20) · Binance Pay · ShamCash · Syriatel"
                    />
                    <IndeterminateScanBar tone="emerald" />
                  </div>
                )}

                {payTestResults && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
                    {(
                      [
                        ['usdt_trc20', 'USDT (TRC20 — TRON)'],
                        ['usdt_bep20', 'USDT (BEP20 — BSC)'],
                        ['binance', 'Binance Pay API'],
                        ['shamcash', 'شام كاش (دفع يدوي)'],
                        ['syriatel', 'سيرياتيل كاش (MacroDroid Webhook)'],
                      ] as const
                    ).map(([key, title]) => {
                      const r = payTestResults[key];
                      if (!r) return null;
                      return (
                        <div
                          key={key}
                          className={`p-3 rounded-xl border text-xs space-y-1 ${
                            r.ok
                              ? 'bg-emerald-500/10 border-emerald-500/35'
                              : 'bg-amber-500/10 border-amber-500/35'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-black text-white">{title}</span>
                            <span
                              className={`px-2 py-0.5 rounded-lg text-[10px] font-extrabold ${
                                r.ok
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'bg-amber-500/20 text-amber-300'
                              }`}
                            >
                              {r.status}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-300 leading-relaxed">{r.details}</p>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[11px] font-bold text-slate-300 block mb-1">
                      Binance API Key {payCredStatus.hasBinanceKey ? `(${payCredStatus.maskedBinanceKey})` : ''}
                    </label>
                    <input
                      type="password"
                      value={binanceKeyInput}
                      onChange={(e) => setBinanceKeyInput(e.target.value)}
                      placeholder={payCredStatus.hasBinanceKey ? 'محفوظ — اتركه فارغاً للإبقاء عليه' : 'أدخل Binance Read-Only API Key'}
                      dir="ltr"
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-300 block mb-1">
                      Binance API Secret {payCredStatus.hasBinanceSecret ? '(محفوظ ✓)' : ''}
                    </label>
                    <input
                      type="password"
                      value={binanceSecretInput}
                      onChange={(e) => setBinanceSecretInput(e.target.value)}
                      placeholder={payCredStatus.hasBinanceSecret ? 'محفوظ — اتركه فارغاً للإبقاء عليه' : 'أدخل Binance API Secret'}
                      dir="ltr"
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-amber-300 block mb-1">
                      رابط وسيط Binance (لتجاوز حظر 451 الجغرافي)
                    </label>
                    <input
                      type="url"
                      value={binanceBaseUrlInput}
                      onChange={(e) => setBinanceBaseUrlInput(e.target.value)}
                      placeholder="https://your-worker.workers.dev"
                      dir="ltr"
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-emerald-300 block mb-1">
                      TronGrid Pro API Key (اختياري) {payCredStatus.hasTrongridKey ? `(${payCredStatus.maskedTrongridKey})` : ''}
                    </label>
                    <input
                      type="password"
                      value={trongridKeyInput}
                      onChange={(e) => setTrongridKeyInput(e.target.value)}
                      placeholder={payCredStatus.hasTrongridKey ? 'محفوظ ✓' : 'يرفع حد الاستعلام على شبكة TRON'}
                      dir="ltr"
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-cyan-300 block mb-1">
                      Etherscan V2 / BscScan API Key (احتياطي) {payCredStatus.hasBscscanKey ? `(${payCredStatus.maskedBscscanKey})` : ''}
                    </label>
                    <input
                      type="password"
                      value={bscscanKeyInput}
                      onChange={(e) => setBscscanKeyInput(e.target.value)}
                      placeholder={payCredStatus.hasBscscanKey ? 'محفوظ ✓' : 'اختياري كبديل لعقد BSC RPC'}
                      dir="ltr"
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-rose-300 block mb-1">
                      مفتاح أمان سيرياتيل كاش Webhook {payCredStatus.hasSyriatelSecret ? '(مفعل ✓)' : ''}
                    </label>
                    <input
                      type="password"
                      value={syriatelSecretInput}
                      onChange={(e) => setSyriatelSecretInput(e.target.value)}
                      placeholder={payCredStatus.hasSyriatelSecret ? 'مفعل — اتركه فارغاً للإبقاء عليه' : '12 محرفاً على الأقل لهيدر x-webhook-secret'}
                      dir="ltr"
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                </div>

                <div className="p-2.5 rounded-xl bg-[#070A12] border border-white/10 text-[11px] text-slate-300 flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <div>
                      <strong className="text-white">رابط Webhook سيرياتيل كاش (MacroDroid):</strong>{' '}
                      <code className="font-mono text-cyan-300 break-all" dir="ltr">
                        https://kfraikkxjixyybvlzuce.supabase.co/functions/v1/api/webhooks/syriatel
                      </code>
                    </div>
                    <div className="text-[10px] text-slate-400">
                      إذا أظهر فحص Binance خطأ الحظر الجغرافي (HTTP 451)، انسخ كود Cloudflare Worker المجاني وانشره بـ 10 ثوانٍ ثم ضع رابطه في خانة "رابط وسيط Binance" أعلاه.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const workerCode = `export default {
  async fetch(request) {
    const url = new URL(request.url);
    const target = 'https://api.binance.com' + url.pathname + url.search;
    const headers = new Headers();
    const apiKey = request.headers.get('X-MBX-APIKEY');
    if (apiKey) headers.set('X-MBX-APIKEY', apiKey);
    return fetch(target, { method: request.method, headers });
  }
};`;
                      void navigator.clipboard?.writeText(workerCode);
                      setCopiedWorkerSnippet(true);
                      window.setTimeout(() => setCopiedWorkerSnippet(false), 2500);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/40 text-indigo-200 text-[11px] font-bold cursor-pointer shrink-0"
                  >
                    {copiedWorkerSnippet ? 'تم نسخ كود Cloudflare Worker ✓' : 'نسخ كود وسيط Binance (Cloudflare Worker)'}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => void handleSavePaymentApiCredentials()}
                  disabled={savingPayCreds}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-l from-emerald-600 to-cyan-600 hover:from-emerald-500 hover:to-cyan-500 text-white text-xs font-black cursor-pointer disabled:opacity-50 btn-solid-white"
                >
                  {savingPayCreds ? 'جاري الحفظ...' : 'حفظ مفاتيح التحقق التلقائي على الخادم'}
                </button>
              </div>

              {/* Branded Email Verification & Delivery Provider (Resend / Brevo) */}
              <div className="cyber-glass rounded-2xl p-4 space-y-3 border border-cyan-500/25">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-black text-white flex items-center gap-2">
                      <Mail className="w-4 h-4 text-cyan-400" />
                      <span>بوابة رسائل تأكيد البريد الإلكتروني (Branded Email OTP)</span>
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      إرسال رموز التحقق (6 أرقام) بقالب المنصة الرسمي عبر Resend أو Brevo — يُحفظ المفتاح بأمان في الخادم فقط
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-xl text-[11px] font-extrabold border ${
                      emailHasApiKey && emailProvider !== 'none'
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                    }`}
                  >
                    {emailHasApiKey && emailProvider !== 'none'
                      ? `مربوط (${emailProvider.toUpperCase()}) · ${emailMaskedKey}`
                      : 'بانتظار مفتاح الإرسال'}
                  </span>
                </div>

                {emailFeedback && (
                  <div
                    className={`p-2.5 rounded-xl text-[11px] font-bold border ${
                      emailFeedback.type === 'success'
                        ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300'
                        : 'bg-rose-500/10 border-rose-500/35 text-rose-300'
                    }`}
                  >
                    {emailFeedback.text}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                  <div>
                    <label className="text-[11px] font-bold text-slate-300 block mb-1">مزود البريد</label>
                    <select
                      value={emailProvider}
                      onChange={(e) => setEmailProvider(e.target.value as 'resend' | 'brevo' | 'none')}
                      className="w-full px-3 py-2 text-xs font-bold rounded-xl bg-[#070A12] border border-white/10 text-white"
                    >
                      <option value="resend">Resend (موصى به)</option>
                      <option value="brevo">Brevo (Sendinblue)</option>
                      <option value="none">معطّل</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-300 block mb-1">اسم المرسل (يظهر للمستخدم)</label>
                    <input
                      type="text"
                      value={emailFromName}
                      onChange={(e) => setEmailFromName(e.target.value)}
                      placeholder="alisim"
                      className="w-full px-3 py-2 text-xs rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-300 block mb-1">بريد المرسل (From Email)</label>
                    <input
                      type="email"
                      dir="ltr"
                      value={emailFromAddress}
                      onChange={(e) => setEmailFromAddress(e.target.value)}
                      placeholder="noreply@yourdomain.com"
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-cyan-300 block mb-1">مفتاح API السري (Resend / Brevo)</label>
                    <input
                      type="password"
                      dir="ltr"
                      value={emailApiKeyInput}
                      onChange={(e) => setEmailApiKeyInput(e.target.value)}
                      placeholder={emailHasApiKey ? 'اتركه فارغاً للإبقاء على المفتاح الحالي' : 're_... أو xkeysib-...'}
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleSaveEmailDeliveryConfig}
                    disabled={savingEmailCfg}
                    className="px-4 py-2 rounded-xl bg-gradient-to-l from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 text-white text-xs font-black cursor-pointer disabled:opacity-50"
                  >
                    {savingEmailCfg ? 'جاري الحفظ...' : 'حفظ إعدادات البريد'}
                  </button>
                  <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-[220px]">
                    <input
                      type="email"
                      dir="ltr"
                      value={emailTestTarget}
                      onChange={(e) => setEmailTestTarget(e.target.value)}
                      placeholder="بريد لإرسال رسالة تجريبية (اختياري — بريد المدير افتراضياً)"
                      className="flex-1 min-w-[180px] px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                    <button
                      type="button"
                      onClick={handleSendTestBrandedEmail}
                      disabled={testingEmailSend}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black whitespace-nowrap cursor-pointer disabled:opacity-50 shrink-0 btn-solid-white"
                    >
                      {testingEmailSend ? 'جاري الإرسال...' : 'إرسال بريد تجريبي'}
                    </button>
                  </div>
                </div>
              </div>

              <div className="cyber-glass rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-black text-white flex items-center gap-2">
                    <Terminal className="w-4 h-4 text-cyan-400" />
                    <span>مختبر نقاط النهاية الحية لـ SMS API</span>
                  </h3>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onExportBackup}
                      className="px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs font-bold text-cyan-300 flex items-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>تصدير JSON</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs font-bold text-indigo-300 flex items-center gap-1 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>استعادة JSON</span>
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="application/json"
                      onChange={handleImportFile}
                      className="hidden"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={selectedMethodKey}
                    onChange={(e) => setSelectedMethodKey(e.target.value)}
                    className="flex-1 min-w-[220px] px-3 py-2 text-xs rounded-xl bg-[#070A12] border border-white/10 text-white"
                  >
                    {OFFICIAL_GRIZZLY_METHODS.map((m) => (
                      <option key={m.key} value={m.key}>
                        {m.label}
                      </option>
                    ))}
                  </select>

                  {activeMethodObj.params.map((p) => (
                    <input
                      key={p.name}
                      type="text"
                      value={testParams[p.name] ?? p.defaultVal}
                      onChange={(e) =>
                        setTestParams((prev) => ({ ...prev, [p.name]: e.target.value }))
                      }
                      placeholder={p.label}
                      className="w-32 px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  ))}

                  <button
                    type="button"
                    onClick={handleRunApiTest}
                    disabled={testingApi}
                    className="px-4 py-2 rounded-xl bg-cyan-600 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{testingApi ? 'جاري الفحص...' : 'تشغيل الاختبار'}</span>
                  </button>
                </div>

                {testResult && (
                  <pre
                    className="p-3 rounded-xl bg-[#05070C] border border-white/10 text-[11px] font-mono text-emerald-300 overflow-x-auto max-h-56"
                    dir="ltr"
                  >
                    {JSON.stringify(testResult, null, 2)}
                  </pre>
                )}
              </div>
            </div>
          )}

          {/* 9. GIFT CARDS / VOUCHER CODES MANAGEMENT (Super Admin Only) */}
          {activeSection === 'vouchers' && isSuperAdmin && (
            <div className="space-y-4">
              <div className="cyber-glass rounded-2xl p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-500 to-orange-500 text-slate-950 flex items-center justify-center">
                      <Ticket className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-black text-white">
                        مولّد قسائم الشحن وبطاقات الهدايا (Gift Vouchers)
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        توليد أكواد شحن فورية للعملاء أو للوكلاء مع تحديد القيمة وعدد الاستخدامات وتاريخ الانتهاء
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={fetchVouchersList}
                    className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-cyan-300 flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingVouchers ? 'animate-spin' : ''}`} />
                    <span>تحديث</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2.5 items-end">
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">القيمة ($ USD) *</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0.1"
                      value={voucherAmountUsd}
                      onChange={(e) => setVoucherAmountUsd(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">عدد القسائم (1-50)</label>
                    <input
                      type="number"
                      min="1"
                      max="50"
                      disabled={Boolean(voucherCustomCode.trim())}
                      value={voucherQuantity}
                      onChange={(e) => setVoucherQuantity(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white disabled:opacity-50"
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">مرات الاستخدام</label>
                    <input
                      type="number"
                      min="1"
                      max="1000"
                      value={voucherMaxUses}
                      onChange={(e) => setVoucherMaxUses(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">الصلاحية (أيام / 0=دائم)</label>
                    <input
                      type="number"
                      min="0"
                      value={voucherExpiryDays}
                      onChange={(e) => setVoucherExpiryDays(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">بادئة الكود</label>
                    <input
                      type="text"
                      maxLength={6}
                      value={voucherPrefix}
                      onChange={(e) => setVoucherPrefix(e.target.value.toUpperCase())}
                      placeholder="ALIS"
                      className="w-full px-3 py-2 text-xs font-mono uppercase rounded-xl bg-[#070A12] border border-white/10 text-white"
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">كود مخصص (اختياري)</label>
                    <input
                      type="text"
                      value={voucherCustomCode}
                      onChange={(e) => setVoucherCustomCode(e.target.value.toUpperCase())}
                      placeholder="VIP-2026"
                      className="w-full px-3 py-2 text-xs font-mono uppercase rounded-xl bg-[#070A12] border border-white/10 text-white"
                      dir="ltr"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <input
                    type="text"
                    value={voucherNote}
                    onChange={(e) => setVoucherNote(e.target.value)}
                    placeholder="ملاحظة للقسيمة (مثال: دفعة وكيل إسطنبول / عرض رمضان)..."
                    className="flex-1 px-3 py-2 text-xs rounded-xl bg-[#070A12] border border-white/10 text-white"
                  />
                  <button
                    type="button"
                    disabled={creatingVoucher}
                    onClick={handleCreateVouchers}
                    className="px-5 py-2.5 rounded-xl bg-gradient-to-l from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{creatingVoucher ? 'جاري التوليد...' : 'توليد القسائم الآن'}</span>
                  </button>
                </div>
              </div>

              <div className="cyber-glass rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-black text-white">
                    سجل القسائم المُصدرة ({vouchers.length})
                  </h4>
                  {vouchers.some((v) => v.isActive && v.usedCount < v.maxUses) && (
                    <button
                      type="button"
                      onClick={() => {
                        const activeCodes = vouchers
                          .filter((v) => v.isActive && v.usedCount < v.maxUses)
                          .map((v) => `${v.code} ($${v.amountUsd.toFixed(2)})`)
                          .join('\n');
                        copyVoucherCode(activeCodes, 'ALL_ACTIVE');
                        showSavedFeedback('تم نسخ جميع القسائم الفعّالة إلى الحافظة.');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/35 text-cyan-300 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedVoucherKey === 'ALL_ACTIVE' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>نسخ كل الأكواد الفعّالة</span>
                    </button>
                  )}
                </div>

                {vouchers.length === 0 ? (
                  <p className="py-10 text-center text-xs text-slate-400">
                    لم يتم إنشاء أي قسائم شحن بعد. استخدم النموذج أعلاه لتوليد أول دفعة.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {vouchers
                      .slice((vouchersPage - 1) * PAGE_SIZE, vouchersPage * PAGE_SIZE)
                      .map((v) => {
                      const amountVal = Number(v.amountUsd ?? (v as any).amount_usd ?? 0);
                      const usedCountVal = Number(v.usedCount ?? (v as any).used_count ?? 0);
                      const maxUsesVal = Math.max(1, Number(v.maxUses ?? (v as any).max_uses ?? 1));
                      const isActiveVal = Boolean(v.isActive ?? (v as any).is_active ?? true);
                      const expiresAtVal = v.expiresAt ?? (v as any).expires_at ?? null;
                      const redemptionsList = Array.isArray(v.redemptions)
                        ? v.redemptions
                        : Array.isArray((v as any).used_by)
                        ? (v as any).used_by
                        : [];
                      const isExhausted = usedCountVal >= maxUsesVal;
                      const isExpired = Boolean(expiresAtVal && Date.now() > Number(expiresAtVal));
                      return (
                        <div
                          key={v.id || v.code}
                          className="p-3 rounded-xl bg-[#070A12] border border-white/10 flex flex-wrap items-center justify-between gap-2.5"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center flex-wrap gap-2">
                              <code
                                dir="ltr"
                                className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-400/35 text-amber-300 font-mono text-xs font-black tracking-wider"
                              >
                                {v.code}
                              </code>
                              <span className="font-mono text-xs font-black text-emerald-400">
                                ${amountVal.toFixed(2)}
                              </span>
                              <span className="px-2 py-0.5 rounded-md bg-white/5 text-[10px] font-mono text-slate-300">
                                استخدام: {usedCountVal}/{maxUsesVal}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                  isExhausted
                                    ? 'bg-slate-700/60 text-slate-300'
                                    : isExpired
                                    ? 'bg-rose-500/20 text-rose-300'
                                    : isActiveVal
                                    ? 'bg-emerald-500/20 text-emerald-300'
                                    : 'bg-amber-500/20 text-amber-300'
                                }`}
                              >
                                {isExhausted
                                  ? 'مستخدمة بالكامل'
                                  : isExpired
                                  ? 'منتهية الصلاحية'
                                  : isActiveVal
                                  ? 'فعّالة ✓'
                                  : 'موقوفة'}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-400 flex flex-wrap gap-2">
                              {v.note && <span className="text-slate-300">{v.note}</span>}
                              {expiresAtVal && (
                                <span className="font-mono">
                                  تنتهي: {new Date(Number(expiresAtVal)).toLocaleDateString('ar-SY')}
                                </span>
                              )}
                              {redemptionsList.length > 0 && (
                                <span className="text-cyan-300">
                                  آخر من فعلها: {redemptionsList[0]?.userNameAr || redemptionsList[0]?.userEmail || 'مستخدم'}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => copyVoucherCode(v.code, v.id)}
                              className="p-2 rounded-lg bg-white/5 hover:bg-white/10 text-cyan-300 cursor-pointer"
                              title="نسخ الكود"
                            >
                              {copiedVoucherKey === v.id ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleVoucher(v)}
                              className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] font-bold text-slate-200 cursor-pointer"
                            >
                              {v.isActive ? 'إيقاف' : 'تفعيل'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteVoucher(v)}
                              className="p-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 cursor-pointer"
                              title="حذف"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                    <AdminPagination
                      currentPage={vouchersPage}
                      totalItems={vouchers.length}
                      pageSize={PAGE_SIZE}
                      onPageChange={setVouchersPage}
                      itemLabel="قسيمة"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 10. STAFF AUDIT TRAIL (Super Admin Only) */}
          {activeSection === 'audit' && isSuperAdmin && (
            <div className="space-y-4">
              {/* Today's Staff Performance Summary */}
              <div className="cyber-glass rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-600 to-cyan-500 text-white flex items-center justify-center">
                      <ClipboardList className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-black text-white">
                        سجل تدقيق حركات المشرفين والإدارة (Staff Audit Trail)
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        توثيق غير قابل للتعديل لكل قبول/رفض شحن، تعديل رصيد، إلغاء طلب، أو إصدار قسيمة
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={fetchAuditLogsList}
                    className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-cyan-300 flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingAudit ? 'animate-spin' : ''}`} />
                    <span>تحديث السجل</span>
                  </button>
                </div>

                {staffDailySummary.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5 pt-1">
                    {staffDailySummary.map((st) => (
                      <div
                        key={st.actorId}
                        className="p-3 rounded-xl bg-[#070A12] border border-cyan-500/25 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-black text-white truncate">
                            {st.actorName}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              st.actorRole === 'ADMIN'
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'bg-emerald-500/20 text-emerald-300'
                            }`}
                          >
                            {st.actorRole === 'ADMIN' ? 'مدير' : 'مشرف'}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-1.5 text-center pt-1">
                          <div className="p-1.5 rounded-lg bg-emerald-500/10">
                            <div className="text-[10px] text-slate-400">شحن مقبول</div>
                            <div className="text-xs font-mono font-black text-emerald-400">
                              {st.approvedCount} (${st.approvedUsd.toFixed(0)})
                            </div>
                          </div>
                          <div className="p-1.5 rounded-lg bg-rose-500/10">
                            <div className="text-[10px] text-slate-400">مرفوض</div>
                            <div className="text-xs font-mono font-black text-rose-300">
                              {st.rejectedCount}
                            </div>
                          </div>
                          <div className="p-1.5 rounded-lg bg-indigo-500/15">
                            <div className="text-[10px] text-slate-400">إجمالي اليوم</div>
                            <div className="text-xs font-mono font-black text-cyan-300">
                              {st.totalActions}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Chronological Audit Log with Filters */}
              <div className="cyber-glass rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs sm:text-sm font-black text-white">
                    سجل الحركات التفصيلي ({auditLogs.length})
                  </h4>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={auditActorFilter}
                      onChange={(e) => {
                        setAuditActorFilter(e.target.value);
                        setAuditPage(1);
                      }}
                      className="px-2.5 py-1.5 text-xs rounded-lg bg-[#070A12] border border-white/10 text-white"
                    >
                      <option value="ALL">كل المشرفين والمدراء</option>
                      {Array.from(new Set(auditLogs.map((l) => l.actorName))).map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={auditActionFilter}
                      onChange={(e) => {
                        setAuditActionFilter(e.target.value);
                        setAuditPage(1);
                      }}
                      className="px-2.5 py-1.5 text-xs rounded-lg bg-[#070A12] border border-white/10 text-white"
                    >
                      <option value="ALL">جميع العمليات</option>
                      <option value="TOPUP_APPROVE">قبول شحن</option>
                      <option value="TOPUP_REJECT">رفض شحن</option>
                      <option value="WALLET_ADJUST">تعديل رصيد</option>
                      <option value="ORDER_CANCEL">إلغاء طلب</option>
                      <option value="VOUCHER_CREATE">توليد قسيمة</option>
                      <option value="STAFF_CREATE">إضافة مشرف</option>
                      <option value="SETTINGS_UPDATE">تعديل إعدادات</option>
                    </select>
                  </div>
                </div>

                {(() => {
                  const filteredAudit = auditLogs.filter(
                    (l) =>
                      (auditActorFilter === 'ALL' || l.actorName === auditActorFilter) &&
                      (auditActionFilter === 'ALL' || l.actionType === auditActionFilter)
                  );
                  if (filteredAudit.length === 0) {
                    return (
                      <p className="py-10 text-center text-xs text-slate-400">
                        لا توجد حركات مسجلة ضمن هذا الفلتر بعد.
                      </p>
                    );
                  }
                  const ACTION_LABELS: Record<string, { label: string; cls: string }> = {
                    TOPUP_APPROVE: { label: 'قبول شحن', cls: 'bg-emerald-500/20 text-emerald-300' },
                    TOPUP_REJECT: { label: 'رفض شحن', cls: 'bg-rose-500/20 text-rose-300' },
                    WALLET_ADJUST: { label: 'تعديل رصيد', cls: 'bg-amber-500/20 text-amber-300' },
                    ORDER_CANCEL: { label: 'إلغاء طلب', cls: 'bg-rose-500/20 text-rose-300' },
                    ORDER_COMPLETE: { label: 'إنهاء طلب', cls: 'bg-emerald-500/20 text-emerald-300' },
                    VOUCHER_CREATE: { label: 'توليد قسيمة', cls: 'bg-indigo-500/20 text-indigo-300' },
                    VOUCHER_TOGGLE: { label: 'حالة قسيمة', cls: 'bg-cyan-500/20 text-cyan-300' },
                    VOUCHER_DELETE: { label: 'حذف قسيمة', cls: 'bg-rose-500/20 text-rose-300' },
                    STAFF_CREATE: { label: 'إضافة مشرف', cls: 'bg-cyan-500/20 text-cyan-300' },
                    STAFF_UPDATE: { label: 'تعديل صلاحية', cls: 'bg-amber-500/20 text-amber-300' },
                    STAFF_DELETE: { label: 'حذف مشرف', cls: 'bg-rose-500/20 text-rose-300' },
                    SETTINGS_UPDATE: { label: 'إعدادات المنصة', cls: 'bg-purple-500/20 text-purple-300' },
                  };
                  return (
                    <div className="space-y-2">
                      {filteredAudit
                        .slice((auditPage - 1) * PAGE_SIZE, auditPage * PAGE_SIZE)
                        .map((entry) => {
                          const badge = ACTION_LABELS[entry.actionType] || {
                            label: entry.actionType,
                            cls: 'bg-white/10 text-slate-300',
                          };
                          return (
                            <div
                              key={entry.id}
                              className="p-3 rounded-xl bg-[#070A12] border border-white/10 flex flex-wrap items-center justify-between gap-2"
                            >
                              <div className="min-w-0 space-y-1">
                                <div className="flex items-center flex-wrap gap-1.5">
                                  <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${badge.cls}`}>
                                    {badge.label}
                                  </span>
                                  <span className="text-xs font-extrabold text-white">
                                    {entry.actorName}
                                  </span>
                                  <span className="text-[10px] font-mono text-slate-400">
                                    ({entry.actorRole === 'ADMIN' ? 'مدير' : 'مشرف'})
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-300 break-words">
                                  {entry.targetLabel}
                                  {entry.reason ? ` — السبب: ${entry.reason}` : ''}
                                </div>
                              </div>
                              <div className="text-left shrink-0">
                                {entry.amountUsd !== undefined && (
                                  <div className="text-xs font-mono font-bold text-cyan-300">
                                    ${entry.amountUsd.toFixed(2)}
                                  </div>
                                )}
                                <div className="text-[10px] font-mono text-slate-500">
                                  {new Date(entry.createdAt).toLocaleTimeString('ar-SY', {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}{' '}
                                  · {new Date(entry.createdAt).toLocaleDateString('ar-SY')}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      <AdminPagination
                        currentPage={auditPage}
                        totalItems={filteredAudit.length}
                        pageSize={PAGE_SIZE}
                        onPageChange={setAuditPage}
                        itemLabel="سجل"
                      />
                    </div>
                  );
                })()}
              </div>
            </div>
          )}

          {/* 11. RESELLERS & DISTRIBUTORS PROGRAM (Super Admin Only) */}
          {activeSection === 'resellers' && isSuperAdmin && (
            <div className="space-y-4">
              {/* Program Terms & Discounts Config */}
              <div className="cyber-glass rounded-2xl p-4 space-y-4 border border-purple-500/30">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-purple-600 to-indigo-500 text-white flex items-center justify-center">
                      <Store className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-black text-white">
                        برنامج البائعين والموزعين المعتمدين (Reseller Program)
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        حدد شروط الانضمام ونسب الخصم الخاصة لحسابات البائعين (تُطبق تلقائياً على أسعار SMS و eSIM)
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={fetchResellersData}
                    className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-cyan-300 flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingResellers ? 'animate-spin' : ''}`} />
                    <span>تحديث</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">خصم الفئة الفضية (%)</label>
                    <input
                      type="number"
                      min={1}
                      max={40}
                      value={resellerCfg.silverDiscountPercent}
                      onChange={(e) =>
                        setResellerCfg((p) => ({
                          ...p,
                          silverDiscountPercent: Number(e.target.value) || 0,
                        }))
                      }
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">خصم الفئة الذهبية (%)</label>
                    <input
                      type="number"
                      min={1}
                      max={40}
                      value={resellerCfg.goldDiscountPercent}
                      onChange={(e) =>
                        setResellerCfg((p) => ({
                          ...p,
                          goldDiscountPercent: Number(e.target.value) || 0,
                        }))
                      }
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">حد الإيداع الأولي ($)</label>
                    <input
                      type="number"
                      min={0}
                      value={resellerCfg.minDepositUsd}
                      onChange={(e) =>
                        setResellerCfg((p) => ({
                          ...p,
                          minDepositUsd: Number(e.target.value) || 0,
                        }))
                      }
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">المسحوبات الشهرية ($)</label>
                    <input
                      type="number"
                      min={0}
                      value={resellerCfg.minMonthlySpendUsd}
                      onChange={(e) =>
                        setResellerCfg((p) => ({
                          ...p,
                          minMonthlySpendUsd: Number(e.target.value) || 0,
                        }))
                      }
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="flex items-center gap-2 text-xs font-bold text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={resellerCfg.requireCleanSecurityRecord}
                      onChange={(e) =>
                        setResellerCfg((p) => ({
                          ...p,
                          requireCleanSecurityRecord: e.target.checked,
                        }))
                      }
                    />
                    <span>اشتراط سجل أمان نظيف (خالي من مخالفات الاحتيال) لقبول طلبات البائعين</span>
                  </label>
                  <button
                    type="button"
                    disabled={savingResellerCfg}
                    onClick={handleSaveResellerConfig}
                    className="px-4 py-2 rounded-xl bg-gradient-to-l from-purple-600 to-indigo-600 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 btn-solid-white"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingResellerCfg ? 'جاري الحفظ...' : 'حفظ شروط البائعين'}</span>
                  </button>
                </div>
              </div>

              {/* Active Resellers Strip */}
              <div className="cyber-glass rounded-2xl p-4 space-y-3">
                <h4 className="text-xs sm:text-sm font-black text-white flex items-center gap-2">
                  <Award className="w-4 h-4 text-amber-400" />
                  <span>البائعون المعتمدون النشطون ({activeResellers.length})</span>
                </h4>
                {activeResellers.length === 0 ? (
                  <p className="text-xs text-slate-400 py-4 text-center">
                    لا يوجد بائعون معتمدون حالياً. يمكنك قبول طلبات الانضمام أدناه أو ترقية أي حساب من تبويب المستخدمين.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
                    {activeResellers.map((r) => (
                      <div
                        key={r.id}
                        className="p-3 rounded-xl bg-[#070A12] border border-purple-500/30 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-white truncate">{r.nameAr}</span>
                          <span className="px-2 py-0.5 rounded bg-purple-500/20 text-purple-300 text-[10px] font-bold">
                            {r.resellerTier === 'GOLD' ? 'ذهبي' : 'فضي'} (-{r.resellerDiscountPercent || 0}%)
                          </span>
                        </div>
                        <div className="text-[10px] font-mono text-slate-400 truncate" dir="ltr">
                          {r.emailOrPhone}
                        </div>
                        <div className="text-[11px] font-mono text-emerald-400">
                          الرصيد: ${Number(r.balanceUsd || 0).toFixed(2)} · الإنفاق: $
                          {Number(r.totalSpentUsd || 0).toFixed(2)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Reseller Applications Queue (Paginated 10/page) */}
              <div className="cyber-glass rounded-2xl p-4 space-y-3">
                <h4 className="text-xs sm:text-sm font-black text-white">
                  طلبات الانضمام لبرنامج البائعين ({resellerApps.length})
                </h4>
                {resellerApps.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-400">
                    لا توجد طلبات انضمام واردة من العملاء بعد.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {resellerApps
                      .slice((resellersPage - 1) * PAGE_SIZE, resellersPage * PAGE_SIZE)
                      .map((appItem) => (
                        <div
                          key={appItem.id}
                          className="p-3.5 rounded-xl bg-[#070A12] border border-white/10 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="space-y-1 min-w-0">
                              <div className="text-xs font-extrabold text-white flex items-center gap-2 flex-wrap">
                                <span>{appItem.userNameAr}</span>
                                <span className="text-[10px] font-mono text-slate-400" dir="ltr">
                                  ({appItem.userEmail})
                                </span>
                              </div>
                              <div className="text-[11px] text-cyan-300 font-mono">
                                التواصل: {appItem.contactHandle} · الحجم الشهري المتوقع: $
                                {appItem.expectedMonthlyVolumeUsd} · الرصيد الحالي: $
                                {appItem.currentBalanceUsd.toFixed(2)} · نقاط المخاطر: {appItem.fraudScore}
                              </div>
                              {appItem.businessNote && (
                                <p className="text-[11px] text-slate-300">{appItem.businessNote}</p>
                              )}
                            </div>

                            <span
                              className={`px-2.5 py-0.5 rounded-md text-[10px] font-bold shrink-0 ${
                                appItem.status === 'APPROVED'
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : appItem.status === 'REJECTED'
                                  ? 'bg-rose-500/20 text-rose-300'
                                  : 'bg-amber-500/20 text-amber-300'
                              }`}
                            >
                              {appItem.status === 'PENDING'
                                ? 'بانتظار موافقة المدير'
                                : appItem.status === 'APPROVED'
                                ? `مقبول (${appItem.assignedTier} -${appItem.assignedDiscountPercent}%)`
                                : `مرفوض: ${appItem.rejectionReason || ''}`}
                            </span>
                          </div>

                          {appItem.status === 'PENDING' && (
                            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/10">
                              <select
                                value={appReviewTier[appItem.id] || 'SILVER'}
                                onChange={(e) =>
                                  setAppReviewTier((p) => ({
                                    ...p,
                                    [appItem.id]: e.target.value as ResellerTier,
                                  }))
                                }
                                className="px-2.5 py-1.5 text-xs rounded-lg bg-[#0B0F1A] border border-white/10 text-white"
                              >
                                <option value="SILVER">
                                  بائع فضي (-{resellerCfg.silverDiscountPercent}%)
                                </option>
                                <option value="GOLD">
                                  بائع ذهبي (-{resellerCfg.goldDiscountPercent}%)
                                </option>
                              </select>
                              <input
                                type="number"
                                min={1}
                                max={40}
                                value={appReviewDiscount[appItem.id] || ''}
                                onChange={(e) =>
                                  setAppReviewDiscount((p) => ({
                                    ...p,
                                    [appItem.id]: e.target.value,
                                  }))
                                }
                                placeholder="خصم مخصص % (اختياري)"
                                className="w-40 px-2.5 py-1.5 text-xs font-mono rounded-lg bg-[#0B0F1A] border border-white/10 text-white"
                              />
                              <button
                                type="button"
                                onClick={() => handleReviewResellerApp(appItem.id, 'APPROVE')}
                                className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer btn-solid-white"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>اعتماد كبائع</span>
                              </button>
                              <input
                                type="text"
                                value={appRejectReason[appItem.id] || ''}
                                onChange={(e) =>
                                  setAppRejectReason((p) => ({
                                    ...p,
                                    [appItem.id]: e.target.value,
                                  }))
                                }
                                placeholder="سبب الرفض"
                                className="flex-1 min-w-[140px] px-2.5 py-1.5 text-xs rounded-lg bg-[#0B0F1A] border border-white/10 text-white"
                              />
                              <button
                                type="button"
                                onClick={() => handleReviewResellerApp(appItem.id, 'REJECT')}
                                className="px-3 py-1.5 rounded-lg bg-rose-600/20 border border-rose-500/40 text-rose-300 text-xs font-bold cursor-pointer"
                              >
                                رفض
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    <AdminPagination
                      currentPage={resellersPage}
                      totalItems={resellerApps.length}
                      pageSize={PAGE_SIZE}
                      onPageChange={setResellersPage}
                      itemLabel="طلب بائع"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 12. SECURITY & ANTI-FRAUD CONTROL CENTER (Super Admin Only) */}
          {activeSection === 'security' && isSuperAdmin && (
            <div className="space-y-4">
              {/* Emergency Panic Switch & Strict Auto-Payments Protection */}
              <div
                className={`cyber-glass rounded-2xl p-4 space-y-4 border ${
                  securityPolicy.autoPaymentsPanicStop
                    ? 'border-rose-500/60 bg-rose-950/20'
                    : 'border-cyan-500/35'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center text-white ${
                        securityPolicy.autoPaymentsPanicStop
                          ? 'bg-rose-600'
                          : 'bg-gradient-to-br from-rose-600 to-amber-500'
                      }`}
                    >
                      <ShieldAlert className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-black text-white">
                        مركز الأمان، حماية الدفع التلقائي، ومكافحة الاحتيال
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        منع التسجيل بالإيميلات المؤقتة، نظام النقاط والتقييد التلقائي، وزر الإيقاف الطارئ للشحن التلقائي
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={savingSecurity}
                    onClick={() =>
                      handleSaveSecurityPolicy({
                        autoPaymentsPanicStop: !securityPolicy.autoPaymentsPanicStop,
                      })
                    }
                    className={`px-4 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer btn-solid-white ${
                      securityPolicy.autoPaymentsPanicStop
                        ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                        : 'bg-rose-600 hover:bg-rose-500 text-white'
                    }`}
                  >
                    <Power className="w-4 h-4" />
                    <span>
                      {securityPolicy.autoPaymentsPanicStop
                        ? 'إلغاء الإيقاف الطارئ وإعادة الدفع التلقائي'
                        : 'إيقاف طارئ (Panic Switch): تحويل كل الشحن للمراجعة اليدوية'}
                    </span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <label className="p-3 rounded-xl bg-[#070A12] border border-white/10 flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={securityPolicy.strictAutoPayments}
                      onChange={(e) =>
                        setSecurityPolicy((p) => ({ ...p, strictAutoPayments: e.target.checked }))
                      }
                      className="mt-1"
                    />
                    <div>
                      <div className="text-xs font-extrabold text-white">
                        الوضع الصارم للدفع التلقائي (Strict Fail-Closed)
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        يمنع شحن الرصيد تلقائياً أبداً ما لم يرد تأكيد حقيقي من API باينانس أو Webhook موقّع لسيرياتيل كاش، ويحول الطلب فوراً للمراجعة اليدوية مع الإشعار.
                      </div>
                    </div>
                  </label>

                  <label className="p-3 rounded-xl bg-[#070A12] border border-white/10 flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={securityPolicy.enforceEmailWhitelist}
                      onChange={(e) =>
                        setSecurityPolicy((p) => ({ ...p, enforceEmailWhitelist: e.target.checked }))
                      }
                      className="mt-1"
                    />
                    <div>
                      <div className="text-xs font-extrabold text-white">
                        قائمة البريد الموثوقة فقط + منع حيل نقاط Gmail
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        يمنع التسجيل بالإيميلات المؤقتة والعشوائية، ويمنع إنشاء حسابات متعددة بنفس إيميل Gmail عبر النقاط أو علامة (+).
                      </div>
                    </div>
                  </label>
                </div>

                {/* Thresholds & Allowed Email Domains */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">
                      حد نقاط المخاطر للتقييد المؤقت 30 دقيقة (المستوى 1)
                    </label>
                    <input
                      type="number"
                      min={20}
                      max={200}
                      value={securityPolicy.autoRestrictScoreThreshold}
                      onChange={(e) =>
                        setSecurityPolicy((p) => ({
                          ...p,
                          autoRestrictScoreThreshold: Number(e.target.value) || 60,
                        }))
                      }
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">
                      حد نقاط المخاطر للتعليق التلقائي 24 ساعة (المستوى 2)
                    </label>
                    <input
                      type="number"
                      min={40}
                      max={300}
                      value={securityPolicy.autoSuspendScoreThreshold}
                      onChange={(e) =>
                        setSecurityPolicy((p) => ({
                          ...p,
                          autoSuspendScoreThreshold: Number(e.target.value) || 100,
                        }))
                      }
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-[11px] font-bold text-slate-300">
                    نطاقات البريد الإلكتروني المسموح بها عند التسجيل ({securityPolicy.allowedEmailDomains.length}):
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {securityPolicy.allowedEmailDomains.map((dom) => (
                      <span
                        key={dom}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-500/15 border border-indigo-400/30 text-[11px] font-mono text-cyan-200"
                        dir="ltr"
                      >
                        <span>@{dom}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setSecurityPolicy((p) => ({
                              ...p,
                              allowedEmailDomains: p.allowedEmailDomains.filter((d) => d !== dom),
                            }))
                          }
                          className="text-rose-400 hover:text-rose-300 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={newAllowedDomain}
                      onChange={(e) => setNewAllowedDomain(e.target.value)}
                      placeholder="أضف نطاقاً موثوقاً (مثال: zoho.com)"
                      dir="ltr"
                      className="flex-1 min-w-[200px] px-3 py-2 text-xs font-mono rounded-xl bg-[#070A12] border border-white/10 text-white"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const clean = newAllowedDomain.trim().toLowerCase().replace(/^@/, '');
                        if (clean.includes('.') && !securityPolicy.allowedEmailDomains.includes(clean)) {
                          setSecurityPolicy((p) => ({
                            ...p,
                            allowedEmailDomains: [...p.allowedEmailDomains, clean],
                          }));
                          setNewAllowedDomain('');
                        }
                      }}
                      className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      + إضافة نطاق
                    </button>
                    <button
                      type="button"
                      disabled={savingSecurity}
                      onClick={() => handleSaveSecurityPolicy()}
                      className="px-4 py-2 rounded-xl bg-gradient-to-l from-indigo-600 to-cyan-600 text-white text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 btn-solid-white"
                    >
                      <Save className="w-3.5 h-3.5 shrink-0" />
                      <span>{savingSecurity ? 'جاري الحفظ...' : 'حفظ سياسة الأمان'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Flagged & Auto-Restricted Accounts (Paginated 10/page) */}
              <div className="cyber-glass rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs sm:text-sm font-black text-white">
                    الحسابات المقيدة تلقائياً أو ذات المخاطر ({riskProfiles.length})
                  </h4>
                  <button
                    type="button"
                    onClick={fetchSecurityData}
                    className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] font-bold text-cyan-300 flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingSecurity ? 'animate-spin' : ''}`} />
                    <span>تحديث</span>
                  </button>
                </div>

                {riskProfiles.length === 0 ? (
                  <p className="py-6 text-center text-xs text-emerald-300">
                    لا توجد حسابات مقيّدة أو مشبوهة حالياً — الوضع الأمني مستقر ✓
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {riskProfiles
                      .slice((riskPage - 1) * PAGE_SIZE, riskPage * PAGE_SIZE)
                      .map((rp) => (
                        <div
                          key={rp.userId}
                          className="p-3 rounded-xl bg-[#070A12] border border-rose-500/30 flex flex-wrap items-center justify-between gap-2.5"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center flex-wrap gap-2">
                              <span className="text-xs font-extrabold text-white">{rp.userNameAr}</span>
                              <span className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 font-mono text-[10px] font-black">
                                النقاط: {rp.riskScore} · المخالفات: {rp.strikesCount}
                              </span>
                              {rp.isSuspended && (
                                <span className="px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold">
                                  محظور
                                </span>
                              )}
                              {!rp.isSuspended && rp.restrictedUntil && rp.restrictedUntil > Date.now() && (
                                <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-bold">
                                  تقييد مؤقت حتى {new Date(rp.restrictedUntil).toLocaleTimeString('ar-SY')}
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] font-mono text-slate-400" dir="ltr">
                              {rp.userEmail}
                            </div>
                            {rp.restrictionReason && (
                              <div className="text-[11px] text-rose-200">{rp.restrictionReason}</div>
                            )}
                          </div>

                          <div className="flex items-center flex-wrap gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleSecurityUserAction(rp.userId, 'UNBAN_RESET')}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-600/25 hover:bg-emerald-600/40 border border-emerald-500/40 text-emerald-300 text-[11px] font-bold cursor-pointer"
                            >
                              فك التقييد وتصفير النقاط
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSecurityUserAction(rp.userId, 'RESTRICT_24H')}
                              className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 text-[11px] font-bold cursor-pointer"
                            >
                              تقييد 24س
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSecurityUserAction(rp.userId, 'PERMA_BAN')}
                              className="px-2.5 py-1.5 rounded-lg bg-rose-600/25 hover:bg-rose-600/40 border border-rose-500/40 text-rose-300 text-[11px] font-bold cursor-pointer"
                            >
                              حظر دائم
                            </button>
                          </div>
                        </div>
                      ))}
                    <AdminPagination
                      currentPage={riskPage}
                      totalItems={riskProfiles.length}
                      pageSize={PAGE_SIZE}
                      onPageChange={setRiskPage}
                      itemLabel="حساب"
                    />
                  </div>
                )}
              </div>

              {/* Fraud & Suspicious Events Log (Paginated 10/page) */}
              <div className="cyber-glass rounded-2xl p-4 space-y-3">
                <h4 className="text-xs sm:text-sm font-black text-white">
                  سجل محاولات الاحتيال والتقييد التلقائي ({fraudEvents.length})
                </h4>
                {fraudEvents.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-400">
                    لم يتم رصد أي محاولات مشبوهة حتى الآن.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {fraudEvents
                      .slice((fraudPage - 1) * PAGE_SIZE, fraudPage * PAGE_SIZE)
                      .map((ev) => (
                        <div
                          key={ev.id}
                          className="p-3 rounded-xl bg-[#070A12] border border-white/10 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center flex-wrap gap-1.5">
                              <span className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 font-mono text-[10px] font-bold">
                                +{ev.pointsAdded} نقطة
                              </span>
                              <span className="text-xs font-extrabold text-white">
                                {ev.userNameAr}
                              </span>
                              <span className="text-[10px] font-mono text-slate-400" dir="ltr">
                                ({ev.userEmail}) · IP: {ev.ipAddress}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-300">{ev.details}</div>
                          </div>
                          <div className="text-[10px] font-mono text-slate-500 shrink-0">
                            {new Date(ev.createdAt).toLocaleTimeString('ar-SY')} ·{' '}
                            {new Date(ev.createdAt).toLocaleDateString('ar-SY')}
                          </div>
                        </div>
                      ))}
                    <AdminPagination
                      currentPage={fraudPage}
                      totalItems={fraudEvents.length}
                      pageSize={PAGE_SIZE}
                      onPageChange={setFraudPage}
                      itemLabel="حدث أمني"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* BROADCAST PUSH NOTIFICATIONS TO ALL SUBSCRIBERS (Super Admin Only) */}
          {activeSection === 'broadcast' && isSuperAdmin && (
            <div className="space-y-4">
              <div className="cyber-glass rounded-2xl p-4 sm:p-5 space-y-4 border border-cyan-500/30">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-600 to-cyan-500 text-white flex items-center justify-center shrink-0">
                      <BellRing className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-sm sm:text-base font-black text-white">
                        إرسال إشعار دفعي (Push) إلى جميع المشتركين
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        يصل الإشعار فوراً إلى جرس الإشعارات داخل حساب كل مشترك + شريط إشعارات المتصفح والهاتف بشعار المنصة.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={fetchBroadcastsData}
                    disabled={loadingBroadcasts}
                    className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs font-bold text-cyan-300 flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingBroadcasts ? 'animate-spin' : ''}`} />
                    <span>تحديث الإحصائيات</span>
                  </button>
                </div>

                {/* Target Audience Cards */}
                <div className="grid grid-cols-2 xl:grid-cols-4 gap-2">
                  {[
                    { id: 'ALL' as const, label: 'جميع المشتركين', count: broadcastCounts.ALL },
                    { id: 'USERS' as const, label: 'الأعضاء فقط', count: broadcastCounts.USERS },
                    { id: 'RESELLERS' as const, label: 'البائعون والموزعون', count: broadcastCounts.RESELLERS },
                    { id: 'STAFF' as const, label: 'الإدارة والمشرفون', count: broadcastCounts.STAFF },
                  ].map((aud) => (
                    <button
                      key={aud.id}
                      type="button"
                      onClick={() => setBroadcastAudience(aud.id)}
                      className={`p-3 rounded-xl border text-start transition-all cursor-pointer ${
                        broadcastAudience === aud.id
                          ? 'bg-indigo-600/25 border-cyan-400 text-white shadow-md'
                          : 'bg-[#070A12] border-white/10 text-slate-300 hover:border-white/25'
                      }`}
                    >
                      <div className="text-[11px] font-extrabold">{aud.label}</div>
                      <div className="text-lg font-black font-mono text-cyan-300 mt-0.5">
                        {aud.count}
                      </div>
                    </button>
                  ))}
                </div>

                <form onSubmit={handleSendBroadcastNotification} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="text-xs font-bold text-slate-300 block mb-1">
                        عنوان الإشعار *
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={140}
                        value={broadcastTitle}
                        onChange={(e) => setBroadcastTitle(e.target.value)}
                        placeholder="مثال: عرض خاص لفترة محدودة أو تحديث جديد في المنصة"
                        className="w-full px-3.5 py-2.5 text-xs sm:text-sm rounded-xl bg-[#070A12] border border-white/15 text-white focus:outline-none focus:border-cyan-400"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-300 block mb-1">
                        تصنيف الإشعار
                      </label>
                      <select
                        value={broadcastCategory}
                        onChange={(e) =>
                          setBroadcastCategory(
                            e.target.value as 'announcement' | 'system' | 'wallet' | 'order'
                          )
                        }
                        className="w-full px-3 py-2.5 text-xs rounded-xl bg-[#070A12] border border-white/15 text-white focus:outline-none focus:border-cyan-400"
                      >
                        <option value="announcement">إعلان وعروض (Megaphone)</option>
                        <option value="system">تنبيه نظام مهم</option>
                        <option value="wallet">تنبيه محفظة وشحن</option>
                        <option value="order">تنبيه خدمات وطلبات</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-bold text-slate-300 block mb-1">
                      نص الإشعار للمشتركين *
                    </label>
                    <textarea
                      rows={3}
                      required
                      maxLength={500}
                      value={broadcastBody}
                      onChange={(e) => setBroadcastBody(e.target.value)}
                      placeholder="اكتب رسالة واضحة ومختصرة ستظهر للمشتركين في جرس الإشعارات وعلى شاشة الهاتف..."
                      className="w-full px-3.5 py-2.5 text-xs sm:text-sm rounded-xl bg-[#070A12] border border-white/15 text-white focus:outline-none focus:border-cyan-400"
                    />
                  </div>

                  {/* Smart Compressed Big-Picture Image Attachment */}
                  <div className="p-3.5 rounded-xl bg-[#070A12] border border-white/10 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-black text-white flex items-center gap-1.5">
                          <ImageIcon className="w-4 h-4 text-cyan-400 shrink-0" />
                          <span>صورة بانر داخل الإشعار الدفعي (اختياري — ضغط ذكي تلقائي)</span>
                        </div>
                        <p className="text-[10px] text-slate-400 mt-0.5 leading-relaxed">
                          يقوم المحرك الذكي بتحويل الصورة تلقائياً إلى WebP عالي الدقة (حتى 1024×512) بأصغر حجم ممكن لتظهر كاملة داخل إشعار الهاتف والمتصفح بسرعة فائقة دون التأثير على جودتها.
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <label className="px-3 py-1.5 rounded-lg bg-indigo-600/30 hover:bg-indigo-600/45 border border-indigo-400/35 text-cyan-200 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition-colors">
                          <Upload className="w-3.5 h-3.5" />
                          <span>{broadcastImageMeta ? 'تغيير الصورة' : 'اختر صورة'}</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/gif"
                            className="hidden"
                            disabled={compressingBroadcastImage}
                            onChange={(e) => {
                              void handleBroadcastImageFile(e.target.files?.[0]);
                              e.target.value = '';
                            }}
                          />
                        </label>
                        {broadcastImageMeta && (
                          <button
                            type="button"
                            onClick={() => {
                              setBroadcastImageMeta(null);
                              setBroadcastImageError(null);
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>إزالة</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {compressingBroadcastImage && (
                      <div className="px-3 py-2 rounded-lg bg-cyan-500/10 border border-cyan-500/25 text-[11px] font-bold text-cyan-300 flex items-center gap-2">
                        <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                        <span>جاري التحليل والضغط الذكي للصورة بأعلى دقة وأقل حجم...</span>
                      </div>
                    )}

                    {broadcastImageError && (
                      <div className="px-3 py-2 rounded-lg bg-rose-500/15 border border-rose-500/30 text-[11px] font-bold text-rose-300">
                        {broadcastImageError}
                      </div>
                    )}

                    {broadcastImageMeta && (
                      <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
                        <span className="px-2 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-bold">
                          ضغط ذكي ✓{' '}
                          <span dir="ltr">
                            {formatBytesReadable(broadcastImageMeta.originalBytes)} →{' '}
                            {formatBytesReadable(broadcastImageMeta.compressedBytes)}
                          </span>
                        </span>
                        <span className="px-2 py-1 rounded-md bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 font-bold">
                          توفير {broadcastImageMeta.savedPercent}%
                        </span>
                        <span className="px-2 py-1 rounded-md bg-white/5 border border-white/10 text-slate-300" dir="ltr">
                          {broadcastImageMeta.width}×{broadcastImageMeta.height} ·{' '}
                          {broadcastImageMeta.mimeType === 'image/webp' ? 'WebP' : 'JPEG'}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Live Rich Push Notification Preview */}
                  {(broadcastTitle.trim() || broadcastBody.trim() || broadcastImageMeta) && (
                    <div className="p-3.5 rounded-2xl bg-[#070A12] border border-cyan-500/35 space-y-2.5 shadow-lg">
                      <div className="flex items-start gap-3">
                        <img
                          src={cmsConfig.siteLogoUrl || './pwa-192x192.png?v=8'}
                          alt={cmsConfig.platformName}
                          className="w-10 h-10 rounded-xl object-contain bg-white/5 p-1 border border-white/10 shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-[10px] font-bold text-cyan-400">
                            معاينة الإشعار الدفعي ({cmsConfig.platformName}) · الآن
                          </div>
                          <div className="text-xs font-black text-white mt-0.5 truncate">
                            {broadcastTitle.trim() || 'عنوان الإشعار'}
                          </div>
                          <div className="text-[11px] text-slate-300 mt-0.5 leading-relaxed break-words">
                            {broadcastBody.trim() || 'نص الإشعار سيظهر هنا...'}
                          </div>
                        </div>
                      </div>
                      {broadcastImageMeta && (
                        <div className="rounded-xl overflow-hidden border border-white/15 bg-black/40">
                          <img
                            src={broadcastImageMeta.dataUrl}
                            alt="معاينة صورة الإشعار"
                            className="w-full max-h-52 object-cover"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={
                      sendingBroadcast ||
                      compressingBroadcastImage ||
                      !broadcastTitle.trim() ||
                      !broadcastBody.trim()
                    }
                    className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-gradient-to-l from-indigo-600 to-cyan-600 hover:from-indigo-500 hover:to-cyan-500 text-white text-xs sm:text-sm font-black flex items-center justify-center gap-2 shadow-lg cursor-pointer disabled:opacity-50 btn-solid-white"
                  >
                    <Send className="w-4 h-4" />
                    <span>
                      {sendingBroadcast
                        ? 'جاري الإرسال...'
                        : `إرسال الإشعار الدفعي الآن (${broadcastCounts[broadcastAudience]} مشترك)`}
                    </span>
                  </button>
                </form>
              </div>

              {/* Sent Broadcasts History */}
              <div className="cyber-glass rounded-2xl p-4 space-y-3">
                <h4 className="text-xs sm:text-sm font-black text-white flex items-center gap-2">
                  <Megaphone className="w-4 h-4 text-cyan-400" />
                  <span>سجل الإشعارات الدفعية المرسلة ({broadcastHistory.length})</span>
                </h4>
                {broadcastHistory.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-400">
                    لم يتم إرسال أي إشعارات دفعية جماعية بعد.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {broadcastHistory.map((item) => (
                      <div
                        key={item.id}
                        className="p-3 rounded-xl bg-[#070A12] border border-white/10 flex flex-wrap items-start justify-between gap-2.5"
                      >
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          {item.imageUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setReceiptLightbox({
                                  src: item.imageUrl!,
                                  title: item.titleAr,
                                })
                              }
                              className="w-16 h-12 rounded-lg overflow-hidden border border-cyan-500/35 shrink-0 bg-black cursor-pointer group relative"
                              title="تكبير صورة الإشعار"
                            >
                              <img
                                src={item.imageUrl}
                                alt={item.titleAr}
                                loading="lazy"
                                className="w-full h-full object-cover"
                              />
                              <span className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                                <ZoomIn className="w-3.5 h-3.5" />
                              </span>
                            </button>
                          )}
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-black text-white">{item.titleAr}</span>
                              {item.imageUrl && (
                                <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 text-[10px] font-bold">
                                  بصورة 🖼️
                                </span>
                              )}
                              <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 text-[10px] font-bold">
                                {item.audience === 'ALL'
                                  ? 'جميع المشتركين'
                                  : item.audience === 'USERS'
                                  ? 'الأعضاء'
                                  : item.audience === 'RESELLERS'
                                  ? 'البائعون'
                                  : 'الإدارة'}
                              </span>
                              <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-mono font-bold">
                                {item.recipientsCount} مستلم
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-300 leading-relaxed break-words">
                              {item.bodyAr}
                            </p>
                          </div>
                        </div>
                        <div className="text-[10px] font-mono text-slate-500 shrink-0 text-end">
                          <div>{new Date(item.createdAt).toLocaleTimeString('ar-SY')}</div>
                          <div>{new Date(item.createdAt).toLocaleDateString('ar-SY')}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* DIGITAL ACCOUNTS MULTI-BOT PROVIDERS & STORE MANAGEMENT */}
          {activeSection === 'bots_store' && isSuperAdmin && (() => {
            const filteredAdminCatalog = digitalCatalogAdmin.filter((item) => {
              const q = digitalCatalogSearch.trim().toLowerCase();
              if (!q) return true;
              return `${item.name} ${item.productId} ${item.cheapestProviderName || ''}`.toLowerCase().includes(q);
            });
            const totalCatPages = Math.max(1, Math.ceil(filteredAdminCatalog.length / PAGE_SIZE));
            const safeCatPage = Math.min(digitalCatalogPage, totalCatPages);
            const pagedAdminCatalog = filteredAdminCatalog.slice(
              (safeCatPage - 1) * PAGE_SIZE,
              safeCatPage * PAGE_SIZE
            );
            const activeBotsCount = digitalProviders.filter((p) => p.isEnabled).length;
            const totalBotCatalogCount = digitalProviders.reduce((s, p) => s + (p.productsCount || 0), 0);
            const pendingDigitalCount = digitalOrdersAdmin.filter((o) => o.status === 'PENDING_DELIVERY').length;

            return (
              <div className="space-y-4">
                {/* Summary KPI Row */}
                <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
                  <div className="cyber-glass rounded-2xl p-4">
                    <div className="text-[11px] text-slate-400">البوتات المربوطة</div>
                    <div className="text-xl font-black font-mono text-cyan-300 mt-1 tabular-nums">
                      {digitalProviders.length}{' '}
                      <span className="text-xs text-emerald-400 font-bold">({activeBotsCount} نشط)</span>
                    </div>
                  </div>
                  <div className="cyber-glass rounded-2xl p-4">
                    <div className="text-[11px] text-slate-400">إجمالي منتجات المصادر</div>
                    <div className="text-xl font-black font-mono text-white mt-1 tabular-nums">
                      {totalBotCatalogCount.toLocaleString('en-US')}
                    </div>
                  </div>
                  <div className="cyber-glass rounded-2xl p-4">
                    <div className="text-[11px] text-slate-400">المنتجات المعروضة للعملاء</div>
                    <div className="text-xl font-black font-mono text-emerald-300 mt-1 tabular-nums">
                      {digitalCatalogAdmin.length.toLocaleString('en-US')}
                    </div>
                  </div>
                  <div className="cyber-glass rounded-2xl p-4">
                    <div className="text-[11px] text-slate-400">الطلبات الرقمية (معلقة)</div>
                    <div className="text-xl font-black font-mono text-amber-300 mt-1 tabular-nums">
                      {digitalOrdersAdmin.length}{' '}
                      <span className="text-xs text-amber-400">({pendingDigitalCount})</span>
                    </div>
                  </div>
                </div>

                {/* Clean Sub-Tab Navigation inside Digital Products Admin */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 border-b border-white/10">
                  {(
                    [
                      { id: 'overview', label: 'الإعدادات واللغات', icon: Sliders },
                      {
                        id: 'claims',
                        label: 'الضمان والتعويض',
                        icon: ShieldCheck,
                        badge: openWarrantyClaimsCount > 0 ? openWarrantyClaimsCount : undefined,
                      },
                      {
                        id: 'providers',
                        label: 'المصادر والبوتات',
                        icon: Bot,
                        badge: digitalProviders.length || undefined,
                      },
                      {
                        id: 'manual',
                        label: 'الأقسام واليدوي',
                        icon: FolderPlus,
                        badge: digitalCustomSections.length || undefined,
                      },
                      {
                        id: 'catalog',
                        label: 'الكتالوج والطلبات',
                        icon: Layers,
                        badge: pendingDigitalCount > 0 ? pendingDigitalCount : undefined,
                      },
                    ] as const
                  ).map((st) => {
                    const Icon = st.icon;
                    const active = botsStoreTab === st.id;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setBotsStoreTab(st.id)}
                        className={`px-3.5 py-2.5 rounded-t-xl text-xs font-extrabold whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer border-b-2 transition-colors ${
                          active
                            ? 'text-cyan-200 border-cyan-400 bg-cyan-500/10'
                            : 'text-slate-400 border-transparent hover:text-white hover:bg-white/5'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span>{st.label}</span>
                        {'badge' in st && st.badge !== undefined && (
                          <span
                            className={`px-1.5 py-0.5 rounded-md font-mono tabular-nums text-[10px] ${
                              st.id === 'claims' && openWarrantyClaimsCount > 0
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'bg-white/10 text-slate-300'
                            }`}
                          >
                            {st.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* SUB-TAB: PROVIDERS (Add/Edit Bot + Connected Providers) */}
                {botsStoreTab === 'providers' && (
                  <div className="space-y-4">
                {/* Add / Edit Bot Form */}
                <div className="cyber-glass rounded-2xl p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-black text-white flex items-center gap-2">
                        <Bot className="w-4 h-4 text-cyan-400" />
                        <span>
                          {editingBotId ? `تعديل البوت: ${botFormName}` : 'إضافة بوت تلغرام جديد يدوياً (بدون برمجة)'}
                        </span>
                      </h3>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        أضف أي بوت جديد بمفتاح الـ API واسمه المخصص وسيتم فحص رصيده ومقارنة أسعاره وجلب منتجاته فوراً.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSyncDigitalBot('all')}
                      disabled={syncingBotId !== null}
                      className="px-3.5 py-2 rounded-xl bg-indigo-500/20 hover:bg-indigo-500/30 border border-cyan-400/40 text-xs font-extrabold text-cyan-300 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${syncingBotId === 'all' ? 'animate-spin' : ''}`} />
                      <span>مزامنة جميع البوتات الآن</span>
                    </button>
                  </div>

                  <form onSubmit={handleSaveDigitalBot} className="grid grid-cols-1 md:grid-cols-12 gap-3">
                    <div className="md:col-span-4 space-y-1">
                      <label className="text-[11px] font-bold text-slate-300">اسم البوت / المصدر *</label>
                      <input
                        type="text"
                        required
                        value={botFormName}
                        onChange={(e) => setBotFormName(e.target.value)}
                        placeholder="مثال: MITA SHOP 98 PREMIUM"
                        className="w-full px-3 py-2 rounded-xl bg-[#070A12] border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400"
                      />
                    </div>

                    <div className="md:col-span-4 space-y-1">
                      <label className="text-[11px] font-bold text-slate-300">
                        مفتاح API {editingBotId ? '(اتركه فارغاً للإبقاء على المفتاح الحالي)' : '*'}
                      </label>
                      <input
                        type="text"
                        required={!editingBotId}
                        value={botFormApiKey}
                        onChange={(e) => setBotFormApiKey(e.target.value)}
                        placeholder="tgb_xxxxxxxxxxxxxxxx..."
                        dir="ltr"
                        className="w-full px-3 py-2 rounded-xl bg-[#070A12] border border-white/15 text-xs font-mono text-cyan-300 focus:outline-none focus:border-cyan-400"
                      />
                    </div>

                    <div className="md:col-span-4 space-y-1">
                      <label className="text-[11px] font-bold text-slate-300">رابط المنصة (API Base URL)</label>
                      <input
                        type="text"
                        value={botFormBaseUrl}
                        onChange={(e) => setBotFormBaseUrl(e.target.value)}
                        placeholder="https://canboso.com"
                        dir="ltr"
                        className="w-full px-3 py-2 rounded-xl bg-[#070A12] border border-white/15 text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
                      />
                    </div>

                    <div className="md:col-span-3 space-y-1">
                      <label className="text-[11px] font-bold text-slate-300">الأولوية (1 = الأعلى)</label>
                      <input
                        type="number"
                        min={1}
                        max={99}
                        value={botFormPriority}
                        onChange={(e) => setBotFormPriority(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl bg-[#070A12] border border-white/15 text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
                      />
                    </div>

                    <div className="md:col-span-3 space-y-1">
                      <label className="text-[11px] font-bold text-slate-300">هامش ربح مخصص % (اختياري)</label>
                      <input
                        type="number"
                        min={0}
                        max={200}
                        value={botFormMarkup}
                        onChange={(e) => setBotFormMarkup(e.target.value)}
                        placeholder={`الافتراضي (${digitalStoreConfig.defaultMarkupPercent}%)`}
                        className="w-full px-3 py-2 rounded-xl bg-[#070A12] border border-white/15 text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
                      />
                    </div>

                    <div className="md:col-span-3 flex items-end pb-1">
                      <label className="flex items-center gap-2 text-xs font-bold text-slate-200 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={botFormEnabled}
                          onChange={(e) => setBotFormEnabled(e.target.checked)}
                          className="w-4 h-4 accent-cyan-500"
                        />
                        <span>مفعّل للعرض والشراء</span>
                      </label>
                    </div>

                    <div className="md:col-span-3 flex items-end justify-end gap-2">
                      {editingBotId && (
                        <button
                          type="button"
                          onClick={resetBotForm}
                          className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-bold text-slate-300 cursor-pointer"
                        >
                          إلغاء
                        </button>
                      )}
                      <button
                        type="submit"
                        disabled={savingBot}
                        className="flex-1 md:flex-none px-4 py-2 rounded-xl bg-gradient-to-l from-indigo-600 to-cyan-600 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 btn-solid-white"
                      >
                        {savingBot ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                        <span>{editingBotId ? 'حفظ التعديلات' : 'حفظ واختبار البوت'}</span>
                      </button>
                    </div>
                  </form>
                </div>

                {/* Connected Bots Table */}
                <div className="cyber-glass rounded-2xl p-4 space-y-3">
                  <h3 className="text-sm font-black text-white flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-emerald-400" />
                    <span>البوتات المتصلة والمصادر المسماة</span>
                  </h3>

                  {digitalProviders.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-400">
                      لا توجد بوتات مربوطة بعد — أضف أول بوت من النموذج أعلاه.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-start">
                        <thead>
                          <tr className="border-b border-white/10 text-[11px] text-slate-400">
                            <th className="py-2.5 px-2 text-start">اسم المصدر</th>
                            <th className="py-2.5 px-2 text-start">المفتاح</th>
                            <th className="py-2.5 px-2 text-start">رصيد البوت</th>
                            <th className="py-2.5 px-2 text-start">المنتجات</th>
                            <th className="py-2.5 px-2 text-start">الحالة</th>
                            <th className="py-2.5 px-2 text-end">تحكم</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/5">
                          {digitalProviders.map((bot) => (
                            <tr key={bot.id} className="hover:bg-white/[0.02]">
                              <td className="py-3 px-2">
                                <div className="font-black text-white">{bot.name}</div>
                                <div className="text-[10px] text-slate-400 font-mono">
                                  أولوية #{bot.priority} · ربح:{' '}
                                  {typeof bot.markupPercent === 'number'
                                    ? `${bot.markupPercent}%`
                                    : `${digitalStoreConfig.defaultMarkupPercent}% (افتراضي)`}
                                </div>
                              </td>
                              <td className="py-3 px-2 font-mono text-[11px] text-cyan-300" dir="ltr">
                                {bot.maskedApiKey || '—'}
                              </td>
                              <td className="py-3 px-2 font-mono font-black text-emerald-300 tabular-nums" dir="ltr">
                                {bot.cachedBalance !== null
                                  ? `${bot.cachedCurrency === 'USD' ? '$' : ''}${bot.cachedBalance.toLocaleString('en-US', {
                                      maximumFractionDigits: 2,
                                    })} ${bot.cachedCurrency}`
                                  : '—'}
                              </td>
                              <td className="py-3 px-2 font-mono font-bold text-white tabular-nums">
                                {bot.productsCount}
                              </td>
                              <td className="py-3 px-2">
                                <div className="flex flex-col gap-1">
                                  <span
                                    className={`inline-flex w-fit px-2 py-0.5 rounded-md text-[10px] font-extrabold ${
                                      !bot.isEnabled
                                        ? 'bg-slate-500/20 text-slate-300'
                                        : bot.lastError
                                        ? 'bg-rose-500/20 text-rose-300'
                                        : 'bg-emerald-500/20 text-emerald-300'
                                    }`}
                                  >
                                    {!bot.isEnabled ? 'متوقف مؤقتاً' : bot.lastError ? bot.lastError : 'متصل ✓'}
                                  </span>
                                  {bot.lastSyncAt && (
                                    <span className="text-[10px] text-slate-500 font-mono">
                                      {new Date(bot.lastSyncAt).toLocaleTimeString('ar-SY')}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-3 px-2">
                                <div className="flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    disabled={syncingBotId === bot.id}
                                    onClick={() => handleSyncDigitalBot(bot.id)}
                                    title="مزامنة الرصيد والمنتجات"
                                    className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-cyan-300 cursor-pointer"
                                  >
                                    <RefreshCw className={`w-3.5 h-3.5 ${syncingBotId === bot.id ? 'animate-spin' : ''}`} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleToggleDigitalBotEnabled(bot)}
                                    title={bot.isEnabled ? 'إيقاف البوت' : 'تفعيل البوت'}
                                    className={`p-1.5 rounded-lg cursor-pointer ${
                                      bot.isEnabled
                                        ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                                        : 'bg-slate-500/20 text-slate-400 hover:bg-slate-500/30'
                                    }`}
                                  >
                                    <Power className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingBotId(bot.id);
                                      setBotFormName(bot.name);
                                      setBotFormBaseUrl(bot.baseUrl || 'https://canboso.com');
                                      setBotFormApiKey('');
                                      setBotFormPriority(String(bot.priority || 1));
                                      setBotFormMarkup(
                                        typeof bot.markupPercent === 'number' ? String(bot.markupPercent) : ''
                                      );
                                      setBotFormEnabled(bot.isEnabled);
                                    }}
                                    title="تعديل"
                                    className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-amber-300 cursor-pointer"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteDigitalBot(bot)}
                                    title="حذف البوت"
                                    className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
                  </div>
                )}

                {/* SUB-TAB: OVERVIEW (Store Settings + Multi-Language Readiness) */}
                {botsStoreTab === 'overview' && (
                  <div className="space-y-4">
                {/* Store Routing & Markup Settings */}
                <div className="cyber-glass rounded-2xl p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-black text-white flex items-center gap-2">
                      <Sliders className="w-4 h-4 text-cyan-400" />
                      <span>إعدادات المتجر والتوجيه الذكي للأرخص</span>
                    </h3>
                    <button
                      type="button"
                      disabled={savingDigitalConfig}
                      onClick={handleSaveDigitalStoreConfig}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 btn-solid-white"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{savingDigitalConfig ? 'جاري الحفظ...' : 'حفظ إعدادات المتجر'}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <label className="p-3 rounded-xl bg-[#070A12] border border-white/10 flex items-center justify-between gap-2 cursor-pointer">
                      <span className="text-xs font-bold text-white">تفعيل قسم المنتجات الرقمية بالواجهة</span>
                      <input
                        type="checkbox"
                        checked={digitalStoreConfig.enabled}
                        onChange={(e) =>
                          setDigitalStoreConfig((prev) => ({ ...prev, enabled: e.target.checked }))
                        }
                        className="w-4 h-4 accent-cyan-500"
                      />
                    </label>

                    <label className="p-3 rounded-xl bg-[#070A12] border border-white/10 flex items-center justify-between gap-2 cursor-pointer">
                      <span className="text-xs font-bold text-white">دمج وتوجيه ذكي للأرخص تلقائياً</span>
                      <input
                        type="checkbox"
                        checked={digitalStoreConfig.smartCheapestRouting}
                        onChange={(e) =>
                          setDigitalStoreConfig((prev) => ({ ...prev, smartCheapestRouting: e.target.checked }))
                        }
                        className="w-4 h-4 accent-cyan-500"
                      />
                    </label>

                    <div className="p-3 rounded-xl bg-[#070A12] border border-white/10 space-y-1">
                      <label className="text-[11px] font-bold text-slate-400 block">هامش الربح الافتراضي %</label>
                      <input
                        type="number"
                        min={0}
                        max={200}
                        value={digitalStoreConfig.defaultMarkupPercent}
                        onChange={(e) =>
                          setDigitalStoreConfig((prev) => ({
                            ...prev,
                            defaultMarkupPercent: Math.max(0, Math.min(200, Number(e.target.value) || 0)),
                          }))
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#0B0F1A] border border-white/15 text-xs font-mono text-cyan-300 focus:outline-none"
                      />
                    </div>

                    <div className="p-3 rounded-xl bg-[#070A12] border border-white/10 space-y-1">
                      <label className="text-[11px] font-bold text-slate-400 block">سعر صرف VND مقابل 1 USD</label>
                      <input
                        type="number"
                        min={1000}
                        value={digitalStoreConfig.vndToUsdRate}
                        onChange={(e) =>
                          setDigitalStoreConfig((prev) => ({
                            ...prev,
                            vndToUsdRate: Math.max(1000, Number(e.target.value) || 25500),
                          }))
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#0B0F1A] border border-white/15 text-xs font-mono text-white focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                {/* Multi-Language Catalog Pre-Warmer Readiness (Admin Only) */}
                <div className="cyber-glass rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-sm font-black text-white flex items-center gap-2">
                      <Globe className="w-4 h-4 text-cyan-400 shrink-0" />
                      <span>جاهزية المنتجات بجميع اللغات</span>
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      يعمل التجهيز تلقائياً في الخلفية لكل من العربية والتركية والإنجليزية لفتح المتجر فوراً دون أي انتظار للعملاء.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {(['ar', 'tr', 'en'] as const).map((code) => {
                      const info = digitalWarmStatus?.langs?.[code];
                      const label = code === 'ar' ? 'العربية' : code === 'tr' ? 'التركية' : 'الإنجليزية';
                      const isReady = info && info.total > 0 && info.missing === 0;
                      const isWarming =
                        info?.state === 'warming' ||
                        (digitalWarmStatus?.running && digitalWarmStatus?.activeLang === code);
                      return (
                        <div
                          key={code}
                          className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 whitespace-nowrap ${
                            isReady
                              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                              : isWarming
                              ? 'bg-cyan-500/10 border-cyan-500/30 text-cyan-300'
                              : 'bg-[#070A12] border-white/10 text-slate-300'
                          }`}
                        >
                          {isReady ? (
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          ) : isWarming ? (
                            <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                          ) : (
                            <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
                          )}
                          <span>{label}</span>
                          <span className="font-mono tabular-nums text-[11px] opacity-90">
                            {info ? `${info.cached}/${info.total}` : '—'}
                          </span>
                        </div>
                      );
                    })}

                    <button
                      type="button"
                      onClick={handleStartDigitalWarmAll}
                      disabled={triggeringDigitalWarm || Boolean(digitalWarmStatus?.running)}
                      className="px-3.5 py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-[#070A12] text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 shrink-0 ${
                          triggeringDigitalWarm || digitalWarmStatus?.running ? 'animate-spin' : ''
                        }`}
                      />
                      <span>{digitalWarmStatus?.running ? 'جارٍ التجهيز...' : 'تجهيز الكل'}</span>
                    </button>
                  </div>
                </div>
                  </div>
                )}

                {/* SUB-TAB: WARRANTY CLAIMS */}
                {botsStoreTab === 'claims' && (
                /* Self-Service Digital Warranty Claims Management */
                <div className="cyber-glass rounded-2xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-black text-white flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-amber-300 shrink-0" />
                        <span>طلبات الضمان والتعويض الذاتي</span>
                        <span className="text-[11px] font-mono tabular-nums text-amber-300">
                          (
                          {
                            digitalWarrantyClaims.filter(
                              (x) => x.status === 'pending' || x.status === 'under_review'
                            ).length
                          }{' '}
                          مفتوح)
                        </span>
                      </h3>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        تصل هنا جميع طلبات الضمان المرفوعة من العملاء مباشرة للاستبدال أو التعويض الفوري للمحفظة أو الرفض مع رد.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={fetchDigitalWarrantyClaimsAdmin}
                      disabled={loadingWarrantyClaims}
                      className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-cyan-300 flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${loadingWarrantyClaims ? 'animate-spin' : ''}`}
                      />
                      <span>تحديث الطلبات</span>
                    </button>
                  </div>

                  {digitalWarrantyClaims.length === 0 ? (
                    <div className="p-4 rounded-xl bg-[#070A12] border border-white/10 text-center text-xs text-slate-400">
                      لا توجد طلبات ضمان أو تعويض حالياً.
                    </div>
                  ) : (
                    <div className="space-y-2.5 max-h-[420px] overflow-y-auto">
                      {digitalWarrantyClaims.slice(0, 40).map((clm: any) => {
                        const draft = claimDrafts[clm.id] || {
                          note: clm.adminNote || '',
                          replacement: clm.replacementData || '',
                        };
                        const isOpen = clm.status === 'pending' || clm.status === 'under_review';
                        return (
                          <div
                            key={clm.id}
                            className="p-3 rounded-xl bg-[#070A12] border border-white/10 space-y-2 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-black text-white truncate">
                                  #{clm.id} — {clm.productName}
                                </div>
                                <div className="text-[11px] text-slate-400 tabular-nums">
                                  {clm.userName} ({clm.userEmail}) · طلب #{clm.orderId} · $
                                  {Number(clm.priceUsd || 0).toFixed(2)} · {clm.warrantyLabelAr}
                                </div>
                              </div>
                              <span
                                className={`px-2 py-0.5 rounded-lg border text-[10px] font-extrabold ${
                                  clm.status === 'replaced' || clm.status === 'refunded'
                                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                                    : clm.status === 'rejected'
                                    ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                                    : 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                                }`}
                              >
                                {clm.status === 'pending'
                                  ? 'قيد الانتظار'
                                  : clm.status === 'under_review'
                                  ? 'قيد المراجعة'
                                  : clm.status === 'replaced'
                                  ? 'تم الاستبدال'
                                  : clm.status === 'refunded'
                                  ? `تم التعويض $${Number(clm.refundedUsd || clm.priceUsd || 0).toFixed(2)}`
                                  : 'مرفوض'}
                              </span>
                            </div>

                            <p className="text-[11px] text-slate-300 leading-relaxed">
                              {clm.description}
                            </p>

                            {clm.evidenceImage && (
                              <button
                                type="button"
                                onClick={() =>
                                  setReceiptLightbox({
                                    src: clm.evidenceImage,
                                    title: `مرفق طلب الضمان #${clm.id}`,
                                  })
                                }
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-cyan-300 cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>عرض الصورة المرفقة</span>
                              </button>
                            )}

                            {isOpen && (
                              <div className="pt-2 border-t border-white/10 space-y-2">
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                  <input
                                    type="text"
                                    value={draft.replacement}
                                    onChange={(e) =>
                                      setClaimDrafts((prev) => ({
                                        ...prev,
                                        [clm.id]: { ...draft, replacement: e.target.value },
                                      }))
                                    }
                                    placeholder="بيانات البديل (عند اختيار تسليم بديل)"
                                    className="px-2.5 py-1.5 rounded-lg bg-[#0B0F1A] border border-white/15 text-[11px] text-white focus:outline-none"
                                  />
                                  <input
                                    type="text"
                                    value={draft.note}
                                    onChange={(e) =>
                                      setClaimDrafts((prev) => ({
                                        ...prev,
                                        [clm.id]: { ...draft, note: e.target.value },
                                      }))
                                    }
                                    placeholder="ملاحظة أو رد للعميل (اختياري)"
                                    className="px-2.5 py-1.5 rounded-lg bg-[#0B0F1A] border border-white/15 text-[11px] text-white focus:outline-none"
                                  />
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={resolvingClaimId === clm.id}
                                    onClick={() => handleResolveWarrantyClaim(clm.id, 'replaced')}
                                    className="px-2.5 py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-200 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                  >
                                    تسليم بديل
                                  </button>
                                  <button
                                    type="button"
                                    disabled={resolvingClaimId === clm.id}
                                    onClick={() => handleResolveWarrantyClaim(clm.id, 'refunded')}
                                    className="px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                  >
                                    تعويض للمحفظة
                                  </button>
                                  <button
                                    type="button"
                                    disabled={resolvingClaimId === clm.id}
                                    onClick={() => handleResolveWarrantyClaim(clm.id, 'rejected')}
                                    className="px-2.5 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-rose-200 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                  >
                                    رفض
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
                )}

                {/* SUB-TAB: MANUAL SECTIONS & PRODUCTS */}
                {botsStoreTab === 'manual' && (
                  <div className="space-y-4">
                {/* Custom Manual Sections & Section Icons inside Digital Products */}
                <div className="cyber-glass rounded-2xl p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-black text-white flex items-center gap-2">
                        <FolderPlus className="w-4 h-4 text-cyan-400" />
                        <span>أقسام التسليم اليدوي داخل المنتجات الرقمية</span>
                      </h3>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        أضف أقساماً مخصصة (مثل: بطاقات هدايا، شحن ألعاب، تفعيلات خاصة) مع أيقونة مخصصة لكل قسم.
                      </p>
                    </div>
                  </div>

                  <form onSubmit={handleSaveDigitalSection} className="grid grid-cols-1 md:grid-cols-12 gap-3 p-3.5 rounded-xl bg-[#070A12] border border-white/10">
                    <div className="md:col-span-4 space-y-1">
                      <label className="text-[11px] font-bold text-slate-300">اسم القسم (عربي) *</label>
                      <input
                        type="text"
                        required
                        value={secNameAr}
                        onChange={(e) => setSecNameAr(e.target.value)}
                        placeholder="مثال: بطاقات هدايا وشحن ألعاب"
                        className="w-full px-3 py-2 rounded-xl bg-[#0B0F1A] border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400"
                      />
                    </div>
                    <div className="md:col-span-3 space-y-1">
                      <label className="text-[11px] font-bold text-slate-300">الاسم بالإنجليزية (اختياري)</label>
                      <input
                        type="text"
                        value={secNameEn}
                        onChange={(e) => setSecNameEn(e.target.value)}
                        placeholder="تُترجم تلقائياً إن تُرك فارغاً"
                        className="w-full px-3 py-2 rounded-xl bg-[#0B0F1A] border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400"
                      />
                    </div>
                    <div className="md:col-span-3 space-y-1">
                      <label className="text-[11px] font-bold text-slate-300">الاسم بالتركية (اختياري)</label>
                      <input
                        type="text"
                        value={secNameTr}
                        onChange={(e) => setSecNameTr(e.target.value)}
                        placeholder="تُترجم تلقائياً إن تُرك فارغاً"
                        className="w-full px-3 py-2 rounded-xl bg-[#0B0F1A] border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400"
                      />
                    </div>
                    <div className="md:col-span-2 space-y-1">
                      <label className="text-[11px] font-bold text-slate-300">الترتيب</label>
                      <input
                        type="number"
                        min={1}
                        value={secSortOrder}
                        onChange={(e) => setSecSortOrder(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl bg-[#0B0F1A] border border-white/15 text-xs font-mono text-white focus:outline-none"
                      />
                    </div>

                    <div className="md:col-span-6 space-y-1">
                      <label className="text-[11px] font-bold text-slate-300">وصف مختصر للقسم (اختياري)</label>
                      <input
                        type="text"
                        value={secDescAr}
                        onChange={(e) => setSecDescAr(e.target.value)}
                        placeholder="يظهر أعلى القسم عند اختياره في المتجر"
                        className="w-full px-3 py-2 rounded-xl bg-[#0B0F1A] border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400"
                      />
                    </div>

                    <div className="md:col-span-6 space-y-1">
                      <label className="text-[11px] font-bold text-slate-300">رابط أيقونة القسم أو رفع صورة</label>
                      <div className="flex items-center gap-2">
                        <DigitalBrandIcon
                          name={secNameAr || 'القسم'}
                          iconUrl={secIconUrl}
                          size="sm"
                        />
                        <input
                          type="text"
                          value={secIconUrl}
                          onChange={(e) => setSecIconUrl(e.target.value)}
                          placeholder="lucide:crown أو رابط https://..."
                          dir="ltr"
                          className="flex-1 px-3 py-2 rounded-xl bg-[#0B0F1A] border border-white/15 text-xs font-mono text-cyan-300 focus:outline-none focus:border-cyan-400"
                        />
                        <label className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white cursor-pointer shrink-0 flex items-center gap-1">
                          <Upload className="w-3.5 h-3.5" />
                          <span>رفع</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            className="hidden"
                            onChange={(e) => {
                              handleImageFileToDataUrl(e.target.files?.[0], 450_000, (url) => {
                                setSecIconUrl(url);
                              });
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                    </div>

                    <div className="md:col-span-12 space-y-1.5">
                      <span className="text-[10px] font-bold text-slate-400 block">أو اختر أيقونة جاهزة للقسم:</span>
                      <div className="flex flex-wrap gap-1.5">
                        {DIGITAL_ICON_PRESETS.map((preset) => {
                          const PresetIcon = preset.Icon;
                          const token = `lucide:${preset.key}`;
                          const active = secIconUrl === token;
                          return (
                            <button
                              key={preset.key}
                              type="button"
                              onClick={() => setSecIconUrl(token)}
                              title={preset.labelAr}
                              className={`p-2 rounded-lg border transition-colors cursor-pointer ${
                                active
                                  ? 'bg-cyan-500/20 border-cyan-400'
                                  : 'bg-[#0B0F1A] border-white/10 hover:border-white/25'
                              }`}
                            >
                              <span style={{ color: preset.accentHex }}>
                                <PresetIcon className="w-4 h-4" />
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="md:col-span-6 flex items-center">
                      <label className="flex items-center gap-2 text-xs font-bold text-slate-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={secIsEnabled}
                          onChange={(e) => setSecIsEnabled(e.target.checked)}
                          className="w-4 h-4 accent-cyan-500"
                        />
                        <span>القسم مفعّل وظاهر للعملاء</span>
                      </label>
                    </div>

                    <div className="md:col-span-6 flex items-center justify-end gap-2">
                      {editingSectionId && (
                        <button
                          type="button"
                          onClick={resetSectionForm}
                          className="px-3 py-2 rounded-xl bg-white/5 text-xs font-bold text-slate-300 cursor-pointer"
                        >
                          إلغاء
                        </button>
                      )}
                      <button
                        type="submit"
                        disabled={savingSection}
                        className="px-4 py-2 rounded-xl bg-gradient-to-l from-indigo-600 to-cyan-600 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 btn-solid-white"
                      >
                        {savingSection ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                        <span>{editingSectionId ? 'حفظ تعديل القسم' : 'إضافة القسم'}</span>
                      </button>
                    </div>
                  </form>

                  {digitalCustomSections.length > 0 && (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {digitalCustomSections.map((sec) => {
                        const prodCount = digitalManualProducts.filter((p) => p.sectionId === sec.id).length;
                        return (
                          <div
                            key={sec.id}
                            className="p-3 rounded-xl bg-[#070A12] border border-white/10 flex items-center justify-between gap-2.5"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <DigitalBrandIcon name={sec.nameAr} iconUrl={sec.iconUrl} size="sm" />
                              <div className="min-w-0">
                                <div className="text-xs font-black text-white truncate">{sec.nameAr}</div>
                                <div className="text-[10px] text-slate-400">
                                  {prodCount} منتج · {sec.isEnabled ? 'مفعّل' : 'مخفي'}
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingSectionId(sec.id);
                                  setSecNameAr(sec.nameAr);
                                  setSecNameEn(sec.nameEn || '');
                                  setSecNameTr(sec.nameTr || '');
                                  setSecDescAr(sec.descriptionAr || '');
                                  setSecIconUrl(sec.iconUrl || 'lucide:crown');
                                  setSecSortOrder(String(sec.sortOrder || 1));
                                  setSecIsEnabled(sec.isEnabled !== false);
                                }}
                                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-amber-300 cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteDigitalSection(sec)}
                                className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Manual-Delivery Products inside Custom Sections */}
                <div className="cyber-glass rounded-2xl p-4 space-y-4">
                  <div>
                    <h3 className="text-sm font-black text-white flex items-center gap-2">
                      <Hand className="w-4 h-4 text-amber-300" />
                      <span>إدارة منتجات التسليم اليدوي داخل الأقسام</span>
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      أضف منتجات بتسليم يدوي داخل أي قسم مخصص، وتصل طلباتها فوراً للوحة الإدارة لتسليمها للعميل يدوياً.
                    </p>
                  </div>

                  {digitalCustomSections.length === 0 ? (
                    <div className="p-4 rounded-xl bg-[#070A12] border border-white/10 text-xs text-slate-400 text-center">
                      أنشئ قسماً مخصصاً أولاً من البطاقة أعلاه لتتمكن من إضافة منتجات تسليم يدوي داخله.
                    </div>
                  ) : (
                    <form onSubmit={handleSaveManualProduct} className="grid grid-cols-1 md:grid-cols-12 gap-3 p-3.5 rounded-xl bg-[#070A12] border border-white/10">
                      <div className="md:col-span-4 space-y-1">
                        <label className="text-[11px] font-bold text-slate-300">القسم *</label>
                        <select
                          required
                          value={manSectionId || digitalCustomSections[0]?.id || ''}
                          onChange={(e) => setManSectionId(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl bg-[#0B0F1A] border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400 cursor-pointer"
                        >
                          {digitalCustomSections.map((sec) => (
                            <option key={sec.id} value={sec.id}>
                              {sec.nameAr}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="md:col-span-4 space-y-1">
                        <label className="text-[11px] font-bold text-slate-300">اسم المنتج (عربي) *</label>
                        <input
                          type="text"
                          required
                          value={manNameAr}
                          onChange={(e) => setManNameAr(e.target.value)}
                          placeholder="مثال: شدات ببجي 660 UC"
                          className="w-full px-3 py-2 rounded-xl bg-[#0B0F1A] border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400"
                        />
                      </div>

                      <div className="md:col-span-2 space-y-1">
                        <label className="text-[11px] font-bold text-slate-300">السعر ($) *</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          required
                          value={manPriceUsd}
                          onChange={(e) => setManPriceUsd(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl bg-[#0B0F1A] border border-white/15 text-xs font-mono text-emerald-300 focus:outline-none"
                        />
                      </div>

                      <div className="md:col-span-2 space-y-1">
                        <label className="text-[11px] font-bold text-slate-300">المخزون المتاح</label>
                        <input
                          type="number"
                          min="0"
                          value={manStockCount}
                          onChange={(e) => setManStockCount(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl bg-[#0B0F1A] border border-white/15 text-xs font-mono text-white focus:outline-none"
                        />
                      </div>

                      <div className="md:col-span-4 space-y-1">
                        <label className="text-[11px] font-bold text-slate-300">اسم إنجليزي (اختياري)</label>
                        <input
                          type="text"
                          value={manNameEn}
                          onChange={(e) => setManNameEn(e.target.value)}
                          placeholder="يُترجم تلقائياً إن تُرك فارغاً"
                          className="w-full px-3 py-2 rounded-xl bg-[#0B0F1A] border border-white/15 text-xs text-white focus:outline-none"
                        />
                      </div>

                      <div className="md:col-span-4 space-y-1">
                        <label className="text-[11px] font-bold text-slate-300">اسم تركي (اختياري)</label>
                        <input
                          type="text"
                          value={manNameTr}
                          onChange={(e) => setManNameTr(e.target.value)}
                          placeholder="يُترجم تلقائياً إن تُرك فارغاً"
                          className="w-full px-3 py-2 rounded-xl bg-[#0B0F1A] border border-white/15 text-xs text-white focus:outline-none"
                        />
                      </div>

                      <div className="md:col-span-4 space-y-1">
                        <label className="text-[11px] font-bold text-slate-300">مدة التسليم المتوقعة</label>
                        <input
                          type="text"
                          value={manDeliveryEta}
                          onChange={(e) => setManDeliveryEta(e.target.value)}
                          placeholder="مثال: خلال 10 دقائق"
                          className="w-full px-3 py-2 rounded-xl bg-[#0B0F1A] border border-white/15 text-xs text-white focus:outline-none"
                        />
                      </div>

                      <div className="md:col-span-6 space-y-1">
                        <label className="text-[11px] font-bold text-slate-300">وصف المنتج وشروط التفعيل</label>
                        <textarea
                          rows={2}
                          value={manDescAr}
                          onChange={(e) => setManDescAr(e.target.value)}
                          placeholder="اكتب كل سطر كمعلومة منفصلة ليظهر منظماً للعميل..."
                          className="w-full px-3 py-2 rounded-xl bg-[#0B0F1A] border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400"
                        />
                      </div>

                      <div className="md:col-span-6 space-y-2">
                        <div className="space-y-1">
                          <label className="text-[11px] font-bold text-slate-300">أيقونة المنتج (اختياري — وإلا يستخدم أيقونة القسم)</label>
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={manIconUrl}
                              onChange={(e) => setManIconUrl(e.target.value)}
                              placeholder="رابط الصورة أو ارفع ملف"
                              dir="ltr"
                              className="flex-1 px-3 py-2 rounded-xl bg-[#0B0F1A] border border-white/15 text-xs font-mono text-cyan-300 focus:outline-none"
                            />
                            <label className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white cursor-pointer shrink-0 flex items-center gap-1">
                              <Upload className="w-3.5 h-3.5" />
                              <span>رفع</span>
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                className="hidden"
                                onChange={(e) => {
                                  handleImageFileToDataUrl(e.target.files?.[0], 450_000, (url) => {
                                    setManIconUrl(url);
                                  });
                                  e.target.value = '';
                                }}
                              />
                            </label>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-3">
                          <label className="flex items-center gap-2 text-xs font-bold text-slate-200 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={manRequireInput}
                              onChange={(e) => setManRequireInput(e.target.checked)}
                              className="w-4 h-4 accent-cyan-500"
                            />
                            <span>طلب حقل من العميل عند الشراء</span>
                          </label>
                          <label className="flex items-center gap-2 text-xs font-bold text-slate-200 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={manIsEnabled}
                              onChange={(e) => setManIsEnabled(e.target.checked)}
                              className="w-4 h-4 accent-cyan-500"
                            />
                            <span>متاح للبيع</span>
                          </label>
                        </div>
                      </div>

                      {manRequireInput && (
                        <div className="md:col-span-8 space-y-1">
                          <label className="text-[11px] font-bold text-slate-300">عنوان الحقل المطلوب من العميل</label>
                          <input
                            type="text"
                            value={manInputLabelAr}
                            onChange={(e) => setManInputLabelAr(e.target.value)}
                            placeholder="مثال: رقم الـ ID في اللعبة أو بريد الحساب"
                            className="w-full px-3 py-2 rounded-xl bg-[#0B0F1A] border border-white/15 text-xs text-white focus:outline-none"
                          />
                        </div>
                      )}

                      <div className={`${manRequireInput ? 'md:col-span-4' : 'md:col-span-12'} flex items-end justify-end gap-2`}>
                        {editingManualProdId && (
                          <button
                            type="button"
                            onClick={resetManualProductForm}
                            className="px-3 py-2 rounded-xl bg-white/5 text-xs font-bold text-slate-300 cursor-pointer"
                          >
                            إلغاء
                          </button>
                        )}
                        <button
                          type="submit"
                          disabled={savingManualProd}
                          className="px-4 py-2 rounded-xl bg-gradient-to-l from-indigo-600 to-cyan-600 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 btn-solid-white"
                        >
                          {savingManualProd ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                          <span>{editingManualProdId ? 'حفظ المنتج' : 'إضافة المنتج اليدوي'}</span>
                        </button>
                      </div>
                    </form>
                  )}

                  {digitalManualProducts.length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-start">
                        <thead>
                          <tr className="border-b border-white/10 text-[11px] text-slate-400">
                            <th className="py-2 px-2 text-start">المنتج</th>
                            <th className="py-2 px-2 text-start">القسم</th>
                            <th className="py-2 px-2 text-start">السعر ($)</th>
                            <th className="py-2 px-2 text-start">المخزون</th>
                            <th className="py-2 px-2 text-end">تحكم</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/5">
                          {digitalManualProducts.map((mp) => {
                            const sec = digitalCustomSections.find((s) => s.id === mp.sectionId);
                            return (
                              <tr key={mp.id} className="hover:bg-white/[0.02]">
                                <td className="py-2.5 px-2">
                                  <div className="flex items-center gap-2">
                                    <DigitalBrandIcon
                                      name={mp.nameAr}
                                      iconUrl={mp.iconUrl || sec?.iconUrl}
                                      size="sm"
                                    />
                                    <div className="min-w-0">
                                      <div className="font-bold text-white truncate">{mp.nameAr}</div>
                                      <div className="text-[10px] text-slate-400">
                                        {mp.deliveryEtaAr || 'تسليم يدوي'} · {mp.isEnabled ? 'مفعّل' : 'مخفي'}
                                      </div>
                                    </div>
                                  </div>
                                </td>
                                <td className="py-2.5 px-2 text-slate-300">{sec?.nameAr || '—'}</td>
                                <td className="py-2.5 px-2 font-mono font-bold text-emerald-300" dir="ltr">
                                  ${mp.priceUsd.toFixed(2)}
                                </td>
                                <td className="py-2.5 px-2 font-mono text-white">{mp.stockCount}</td>
                                <td className="py-2.5 px-2">
                                  <div className="flex items-center justify-end gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingManualProdId(mp.id);
                                        setManSectionId(mp.sectionId);
                                        setManNameAr(mp.nameAr);
                                        setManNameEn(mp.nameEn || '');
                                        setManNameTr(mp.nameTr || '');
                                        setManDescAr(mp.descriptionAr || '');
                                        setManIconUrl(mp.iconUrl || '');
                                        setManPriceUsd(String(mp.priceUsd));
                                        setManStockCount(String(mp.stockCount));
                                        setManDeliveryEta(mp.deliveryEtaAr || '');
                                        setManRequireInput(Boolean(mp.requireCustomerInput));
                                        setManInputLabelAr(mp.customerInputLabelAr || '');
                                        setManIsEnabled(mp.isEnabled !== false);
                                      }}
                                      className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-amber-300 cursor-pointer"
                                    >
                                      <Edit3 className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteManualProduct(mp)}
                                      className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
                  </div>
                )}

                {/* SUB-TAB: CATALOG & ORDERS */}
                {botsStoreTab === 'catalog' && (
                  <div className="space-y-4">
                {/* Source Price Comparison & Catalog Explorer (Admin Only) */}
                <div className="cyber-glass rounded-2xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-black text-white flex items-center gap-2">
                        <Layers className="w-4 h-4 text-cyan-400" />
                        <span>مقارنة أسعار المصادر وكشف البوت الأرخص</span>
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        اعرض كل المنتجات الموحدة بدون تكرار، ويتم اختيار السعر الأرخص تلقائياً للعملاء.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={digitalProviderFilter}
                        onChange={(e) => {
                          const val = e.target.value;
                          setDigitalProviderFilter(val);
                          setDigitalCatalogPage(1);
                          fetchDigitalAdminOverview(val, false);
                        }}
                        className="px-3 py-2 rounded-xl bg-[#070A12] border border-white/15 text-xs font-bold text-white focus:outline-none focus:border-cyan-400 cursor-pointer"
                      >
                        <option value="all">جميع المصادر (مقارنة الأرخص)</option>
                        <option value="manual_store">منتجات التسليم اليدوي ({digitalManualProducts.length})</option>
                        {digitalProviders.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.productsCount})
                          </option>
                        ))}
                      </select>

                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={digitalCatalogSearch}
                          onChange={(e) => {
                            setDigitalCatalogSearch(e.target.value);
                            setDigitalCatalogPage(1);
                          }}
                          placeholder="ابحث في المنتجات والمصادر..."
                          className="pr-8 pl-3 py-2 rounded-xl bg-[#070A12] border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400"
                        />
                      </div>
                    </div>
                  </div>

                  {loadingDigitalAdmin ? (
                    <div className="py-8 text-center text-xs text-cyan-300 flex items-center justify-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>جاري تحليل ومقارنة الأسعار بين البوتات...</span>
                    </div>
                  ) : (
                    <>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs text-start">
                          <thead>
                            <tr className="border-b border-white/10 text-[11px] text-slate-400">
                              <th className="py-2 px-2 text-start">المنتج</th>
                              <th className="py-2 px-2 text-start">الضمان والدمج</th>
                              <th className="py-2 px-2 text-start">المصدر الأرخص</th>
                              <th className="py-2 px-2 text-start">مقارنة التكلفة ($)</th>
                              <th className="py-2 px-2 text-start">سعر البيع ($)</th>
                              <th className="py-2 px-2 text-end">المتوفر</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/5">
                            {pagedAdminCatalog.map((item) => (
                              <tr key={item.key} className="hover:bg-white/[0.02]">
                                <td className="py-2.5 px-2 max-w-[240px]">
                                  <div className="font-bold text-white truncate">{item.name}</div>
                                  <div className="text-[10px] font-mono text-slate-500">
                                    {item.productType} · {item.productId}
                                  </div>
                                </td>
                                <td className="py-2.5 px-2 whitespace-nowrap">
                                  <div
                                    className={`text-[11px] font-bold ${
                                      (item.warrantyHours ?? -1) >= 720
                                        ? 'text-emerald-300'
                                        : (item.warrantyHours ?? -1) >= 168
                                        ? 'text-cyan-300'
                                        : (item.warrantyHours ?? -1) > 0.1
                                        ? 'text-amber-300'
                                        : (item.warrantyHours ?? -1) <= -2
                                        ? 'text-rose-400'
                                        : 'text-slate-400'
                                    }`}
                                  >
                                    {item.warrantyLabelAr || 'غير محدد'}
                                  </div>
                                  {(item.collapsedCount || 0) > 0 && (
                                    <div className="text-[10px] text-slate-400 tabular-nums">
                                      دمج {item.collapsedCount} مكرر
                                    </div>
                                  )}
                                </td>
                                <td className="py-2.5 px-2">
                                  <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 font-bold text-[11px]">
                                    {item.cheapestProviderName || '—'}
                                  </span>
                                </td>
                                <td className="py-2.5 px-2">
                                  <div className="flex flex-wrap gap-1">
                                    {item.allOffers && item.allOffers.length > 0 ? (
                                      item.allOffers.slice(0, 4).map((off, idx) => (
                                        <span
                                          key={`${off.providerId}-${idx}`}
                                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                                            idx === 0
                                              ? 'bg-cyan-500/20 text-cyan-200 font-bold'
                                              : 'bg-white/5 text-slate-400'
                                          }`}
                                          dir="ltr"
                                        >
                                          {off.providerName}: ${off.baseCostUsd.toFixed(2)} ({off.available})
                                        </span>
                                      ))
                                    ) : (
                                      <span className="font-mono text-cyan-300" dir="ltr">
                                        ${item.baseCostUsd.toFixed(2)}
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="py-2.5 px-2 font-mono font-black text-white tabular-nums" dir="ltr">
                                  ${item.finalPriceUsd.toFixed(2)}
                                </td>
                                <td
                                  className={`py-2.5 px-2 text-end font-mono font-bold tabular-nums ${
                                    item.available > 0 ? 'text-slate-200' : 'text-rose-400'
                                  }`}
                                >
                                  {item.available > 0 ? item.available : 'نفد'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <AdminPagination
                        currentPage={safeCatPage}
                        totalItems={filteredAdminCatalog.length}
                        pageSize={PAGE_SIZE}
                        onPageChange={setDigitalCatalogPage}
                        itemLabel="منتج"
                      />
                    </>
                  )}
                </div>

                {/* Digital Orders Ledger + Manual Delivery Fulfillment */}
                <div className="cyber-glass rounded-2xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-black text-white flex items-center gap-2">
                      <ShoppingBag className="w-4 h-4 text-cyan-400" />
                      <span>سجل الطلبات الرقمية والتسليم التلقائي واليدوي</span>
                    </h3>
                    <button
                      type="button"
                      disabled={syncingDigitalOrders}
                      onClick={handleSyncDigitalOrders}
                      className="px-3.5 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-xs font-extrabold text-amber-300 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${syncingDigitalOrders ? 'animate-spin' : ''}`} />
                      <span>مزامنة الطلبات المعلقة الآن</span>
                    </button>
                  </div>

                  {digitalOrdersAdmin.length === 0 ? (
                    <div className="py-6 text-center text-xs text-slate-400">لا توجد طلبات منتجات رقمية مسجلة بعد.</div>
                  ) : (
                    <div className="space-y-2">
                      {digitalOrdersAdmin.slice(0, 25).map((ord) => {
                        const isFulfillOpen = fulfillOrderId === ord.id;
                        const isBusy = fulfillingOrderId === ord.id;
                        return (
                          <div
                            key={ord.id}
                            className="p-3 rounded-xl bg-[#070A12] border border-white/10 space-y-2.5 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-black text-white truncate">{ord.productName}</div>
                                <div className="text-[11px] font-mono text-slate-400">
                                  {ord.id} · المصدر: {ord.providerName || ord.providerId} · كود #{ord.upstreamOrderCode}
                                </div>
                                {(ord.customerInput || ord.customerEmail) && (
                                  <div className="text-[11px] text-cyan-300 font-mono mt-0.5" dir="ltr">
                                    المُدخل: {ord.customerInput || ord.customerEmail}
                                  </div>
                                )}
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="font-mono font-bold text-cyan-300" dir="ltr">
                                  ${ord.priceUsd.toFixed(2)}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold ${
                                    ord.status === 'DELIVERED'
                                      ? 'bg-emerald-500/20 text-emerald-300'
                                      : ord.status === 'PENDING_DELIVERY'
                                      ? 'bg-amber-500/20 text-amber-300'
                                      : 'bg-rose-500/20 text-rose-300'
                                  }`}
                                >
                                  {ord.status === 'DELIVERED'
                                    ? 'مسلّم ✓'
                                    : ord.status === 'PENDING_DELIVERY'
                                    ? 'قيد الانتظار'
                                    : 'ملغي ومسترد'}
                                </span>
                                {ord.status === 'PENDING_DELIVERY' && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isFulfillOpen) {
                                        setFulfillOrderId(null);
                                      } else {
                                        setFulfillOrderId(ord.id);
                                        setFulfillAccountUser('');
                                        setFulfillAccountPass('');
                                        setFulfillDeliveryNote('');
                                      }
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-[11px] font-bold text-cyan-200 cursor-pointer"
                                  >
                                    {isFulfillOpen ? 'إغلاق' : 'تسليم / معالجة'}
                                  </button>
                                )}
                              </div>
                            </div>

                            {isFulfillOpen && ord.status === 'PENDING_DELIVERY' && (
                              <div className="p-3 rounded-xl bg-[#0B0F1A] border border-cyan-500/30 grid grid-cols-1 sm:grid-cols-3 gap-2">
                                <input
                                  type="text"
                                  value={fulfillAccountUser}
                                  onChange={(e) => setFulfillAccountUser(e.target.value)}
                                  placeholder="الحساب / الكود / الإيميل (اختياري)"
                                  dir="ltr"
                                  className="px-2.5 py-2 rounded-lg bg-[#070A12] border border-white/15 text-xs font-mono text-white"
                                />
                                <input
                                  type="text"
                                  value={fulfillAccountPass}
                                  onChange={(e) => setFulfillAccountPass(e.target.value)}
                                  placeholder="كلمة المرور أو رمز التفعيل (اختياري)"
                                  dir="ltr"
                                  className="px-2.5 py-2 rounded-lg bg-[#070A12] border border-white/15 text-xs font-mono text-white"
                                />
                                <input
                                  type="text"
                                  value={fulfillDeliveryNote}
                                  onChange={(e) => setFulfillDeliveryNote(e.target.value)}
                                  placeholder="ملاحظة التسليم أو سبب الإلغاء"
                                  className="px-2.5 py-2 rounded-lg bg-[#070A12] border border-white/15 text-xs text-white"
                                />
                                <div className="sm:col-span-3 flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleFulfillManualOrder(ord.id, 'refund')}
                                    className="px-3 py-1.5 rounded-lg bg-rose-600/80 hover:bg-rose-500 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                                  >
                                    إلغاء واسترداد المبلغ
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleFulfillManualOrder(ord.id, 'deliver')}
                                    className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 btn-solid-white"
                                  >
                                    {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                                    <span>تأكيد التسليم للعميل</span>
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      </div>

      {pendingDeleteUser && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-delete-user-title"
        >
          <div className="w-full max-w-md rounded-2xl cyber-glass border border-rose-500/45 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 bg-[#070A12] border-b border-rose-500/25 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-rose-500/20 border border-rose-400/40 text-rose-400 flex items-center justify-center shrink-0">
                  <Trash2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 id="confirm-delete-user-title" className="text-sm font-black text-white">
                    تأكيد حذف المستخدم نهائياً
                  </h3>
                  <p className="text-[11px] text-rose-300/90">
                    هذا الإجراء دائم ولا يمكن التراجع عنه
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={deletingUser}
                onClick={() => setPendingDeleteUser(null)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-slate-300 flex items-center justify-center cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <p className="text-xs text-slate-300 leading-relaxed">
                هل أنت متأكد من رغبتك في حذف حساب المستخدم التالي نهائياً من قاعدة البيانات وإزالة محفظته وجلسات دخوله؟
              </p>

              <div className="p-3.5 rounded-xl bg-[#070A12] border border-white/10 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">الاسم:</span>
                  <span className="font-extrabold text-white">{pendingDeleteUser.nameAr}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">البريد الإلكتروني:</span>
                  <span className="font-mono text-cyan-300" dir="ltr">
                    {pendingDeleteUser.emailOrPhone}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">الدور:</span>
                  <span className="font-bold text-amber-300">{pendingDeleteUser.role}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">رصيد المحفظة:</span>
                  <span className="font-mono font-black text-emerald-400 tabular-nums" dir="ltr">
                    ${Number(pendingDeleteUser.balanceUsd || 0).toFixed(2)}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={deletingUser}
                  onClick={() => setPendingDeleteUser(null)}
                  className="py-2.5 px-4 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200 text-xs font-extrabold cursor-pointer disabled:opacity-50"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={deletingUser}
                  onClick={async () => {
                    const target = pendingDeleteUser;
                    if (!target) return;
                    setDeletingUser(true);
                    try {
                      const res = await fetch(
                        `/api/admin/staff/${encodeURIComponent(target.id)}`,
                        {
                          method: 'DELETE',
                          headers: { Authorization: `Bearer ${authToken}` },
                        }
                      );
                      const data = await res.json().catch(() => ({}));
                      if (!res.ok) {
                        showSavedFeedback(data.error || 'تعذر حذف الحساب من الخادم.');
                        return;
                      }
                      onUpdateManagedUsers(managedUsers.filter((usr) => usr.id !== target.id));
                      setPendingDeleteUser(null);
                      showSavedFeedback(`تم حذف حساب ${target.nameAr} نهائياً من قاعدة البيانات.`);
                    } catch {
                      showSavedFeedback('تعذر الاتصال بالخادم لحذف الحساب.');
                    } finally {
                      setDeletingUser(false);
                    }
                  }}
                  className="py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 btn-solid-white"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{deletingUser ? 'جاري الحذف...' : 'تأكيد الحذف النهائي'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showSqlHubModal && (
        <SupabaseSqlHubModal
          isOpen={showSqlHubModal}
          onClose={() => setShowSqlHubModal(false)}
          completedPatches={supabaseConfig.completedPatches}
          onTogglePatchCompleted={(ver) =>
            onUpdateSupabaseConfig({
              ...supabaseConfig,
              completedPatches: {
                ...supabaseConfig.completedPatches,
                [ver]: !supabaseConfig.completedPatches[ver],
              },
            })
          }
        />
      )}
    </div>
  );
};
