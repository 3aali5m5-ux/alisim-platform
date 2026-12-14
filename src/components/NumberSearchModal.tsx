import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  X,
  RefreshCw,
  ArrowUpCircle,
  CheckCircle2,
  ShieldAlert,
  Square,
} from 'lucide-react';
import {
  GrizzlyCountry,
  GrizzlyServiceItem,
  ServicePriceTier,
  GrizzlyBuyOptions,
  SupportedCurrency,
  AppLanguage,
} from '../types';
import { CountryFlagSvg, ServiceBrandIcon } from './BrandVisuals';
import { WaitingSignalOrb } from './LoadingVisuals';
import { formatCurrencyAmount, ExchangeRatesConfig } from '../services/hybridSyncEngine';
import { getLocalizedCountryName, getLocalizedServiceName } from '../i18n';

const MAX_AUTO_ATTEMPTS = 600;
const AUTO_RETRY_PACING_MS = 500;

interface NumberSearchModalProps {
  lang?: AppLanguage;
  isOpen: boolean;
  onClose: () => void;
  country: GrizzlyCountry;
  service: GrizzlyServiceItem;
  initialTierIndex: number;
  currency: SupportedCurrency;
  rates: ExchangeRatesConfig;
  onConfirmPurchaseWithTier: (options: GrizzlyBuyOptions) => Promise<{
    success: boolean;
    error?: string;
    code?: string;
  }>;
}

export const NumberSearchModal: React.FC<NumberSearchModalProps> = ({
  lang = 'ar',
  isOpen,
  onClose,
  country,
  service,
  initialTierIndex,
  currency,
  rates,
  onConfirmPurchaseWithTier,
}) => {
  const tiers = service.priceTiers || [];
  const localizedSvcName = getLocalizedServiceName(service, lang);
  const localizedCountryName = getLocalizedCountryName(country, lang);
  const [selectedTierIdx, setSelectedTierIdx] = useState<number>(initialTierIndex);
  const [phase, setPhase] = useState<'SEARCHING' | 'SCARCITY_PROMPT' | 'FOUND' | 'ERROR'>('SEARCHING');
  const [searchStepText, setSearchStepText] = useState<string>(
    'جاري الاتصال بالشبكة وفحص الأرقام المتاحة...'
  );
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [attemptCount, setAttemptCount] = useState<number>(0);

  const runIdRef = useRef<number>(0);
  const unmountedRef = useRef<boolean>(false);

  const activeTier: ServicePriceTier = tiers[selectedTierIdx] || tiers[0] || {
    providerId: 'direct',
    providerLabelAr: 'السعر المحدد',
    baseCostRub: service.baseCostRub || 0,
    baseCostUsd: service.baseCostUsd || 0,
    finalPriceUsd: service.finalPriceUsd || 0,
    finalPriceSyp: service.finalPriceSyp || 0,
    count: service.count || 0,
    deliveryRate: null,
  };

  const formatPrice = useCallback(
    (usd: number) => formatCurrencyAmount(usd, currency, rates),
    [currency, rates]
  );

  const stopAutoHuntAndClose = useCallback(() => {
    runIdRef.current += 1;
    onClose();
  }, [onClose]);

  const executeAutoHunt = useCallback(
    async (tierToUse: ServicePriceTier) => {
      const currentRunId = ++runIdRef.current;
      setPhase('SEARCHING');
      setErrorMessage('');
      setAttemptCount(0);
      setElapsedSec(0);

      const baseUsd = Number(tierToUse.baseCostUsd || tierToUse.baseCostRub || 0);
      const buyPayload: GrizzlyBuyOptions = {
        countryId: country.id,
        serviceCode: service.code,
        useV2: true,
        selectedTierPriceUsd: tierToUse.finalPriceUsd,
        selectedTierPriceRub: baseUsd,
        maxPrice: baseUsd > 0 ? String(Number((baseUsd * 1.08).toFixed(4))) : undefined,
      };

      for (let attempt = 1; attempt <= MAX_AUTO_ATTEMPTS; attempt += 1) {
        if (unmountedRef.current || runIdRef.current !== currentRunId) {
          return;
        }

        setAttemptCount(attempt);
        setSearchStepText(
          attempt === 1
            ? `جاري حجز رقم ${localizedSvcName} (${tierToUse.providerLabelAr}) بسعر ${formatPrice(
                tierToUse.finalPriceUsd
              )}...`
            : `لا يوجد رقم متاح حالياً — جاري المحاولة التلقائية #${attempt} من ${MAX_AUTO_ATTEMPTS} للعثور على رقم...`
        );

        const result = await onConfirmPurchaseWithTier(buyPayload);

        if (unmountedRef.current || runIdRef.current !== currentRunId) {
          return;
        }

        if (result.success) {
          setPhase('FOUND');
          setTimeout(() => {
            if (!unmountedRef.current && runIdRef.current === currentRunId) {
              onClose();
            }
          }, 650);
          return;
        }

        if (result.code === 'NO_NUMBERS') {
          if (attempt >= MAX_AUTO_ATTEMPTS) {
            setErrorMessage(
              `تم استكمال ${MAX_AUTO_ATTEMPTS} محاولة تلقائية دون توفر رقم بهذا السعر حالياً. يمكنك إعادة المحاولة أو اختيار فئة سعر أعلى أدناه.`
            );
            setPhase('SCARCITY_PROMPT');
            return;
          }
          // Paced wait before next automatic attempt (aborts instantly if user switches tier or cancels)
          await new Promise<void>((resolve) => {
            const started = Date.now();
            const tick = () => {
              if (
                unmountedRef.current ||
                runIdRef.current !== currentRunId ||
                Date.now() - started >= AUTO_RETRY_PACING_MS
              ) {
                resolve();
              } else {
                setTimeout(tick, 80);
              }
            };
            setTimeout(tick, 80);
          });
          continue;
        }

        // Non-scarcity error (insufficient wallet balance, auth required, network error, etc.) -> stop immediately
        setErrorMessage(result.error || 'تعذر إتمام الطلب');
        setPhase('ERROR');
        return;
      }
    },
    [country.id, service.code, localizedSvcName, formatPrice, onConfirmPurchaseWithTier, onClose]
  );

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      runIdRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (!isOpen) {
      runIdRef.current += 1;
      return;
    }

    const safeInitialIdx = Math.min(Math.max(0, initialTierIndex), Math.max(0, tiers.length - 1));
    setSelectedTierIdx(safeInitialIdx);
    setElapsedSec(0);
    setAttemptCount(0);
    setErrorMessage('');

    const interval = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);

    const tierToStart = tiers[safeInitialIdx] || activeTier;
    const timer = setTimeout(() => {
      void executeAutoHunt(tierToStart);
    }, 120);

    return () => {
      clearInterval(interval);
      clearTimeout(timer);
      runIdRef.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, service.code, country.id, initialTierIndex]);

  if (!isOpen) return null;

  const progressPercent = Math.min(100, Math.round((attemptCount / MAX_AUTO_ATTEMPTS) * 100));
  const visualBarWidth = Math.max(attemptCount > 0 ? 2 : 0, (attemptCount / MAX_AUTO_ATTEMPTS) * 100);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
      <div className="w-full max-w-lg rounded-2xl cyber-glass border border-cyan-500/30 shadow-2xl shadow-indigo-950/80 overflow-hidden max-h-[90vh] flex flex-col">
        {/* Modal Header */}
        <div className="px-5 py-4 bg-[#080B14] border-b border-white/10 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <ServiceBrandIcon
              code={service.code}
              iconUrl={service.iconUrl}
              className="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center"
            />
            <div>
              <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                <span>{localizedSvcName}</span>
              </h3>
              <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5">
                <CountryFlagSvg
                  iso2={country.iso2}
                  iconUrl={country.iconUrl}
                  className="w-4 h-3 rounded-[2px]"
                />
                <span>{localizedCountryName}</span>
                <span>·</span>
                <span className="font-mono text-cyan-400" dir="ltr">
                  {country.dialCode}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={stopAutoHuntAndClose}
            className="w-8 h-8 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 space-y-5 overflow-y-auto">
          {phase === 'SEARCHING' && (
            <div className="py-3 flex flex-col items-center justify-center text-center space-y-4">
              <WaitingSignalOrb size="lg" tone="cyan" variant="radar" />

              <div className="space-y-1.5 w-full">
                <div className="text-sm font-bold text-white leading-relaxed">
                  {searchStepText}
                </div>
                <div className="text-xs text-slate-400 font-mono tabular-nums">
                  وقت البحث: {elapsedSec} ثانية · السعر المحدد: {formatPrice(activeTier.finalPriceUsd)}
                </div>
              </div>

              {/* Dynamic 600-Attempt Auto-Hunt Counter & Progress Bar */}
              <div className="scan-surface-sheen w-full p-3.5 rounded-xl bg-[#070B14] border border-cyan-500/25 space-y-2.5 text-right">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-extrabold text-cyan-300 flex items-center gap-1.5">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>البحث التلقائي الذكي عن رقم متاح</span>
                  </span>
                  <span className="font-mono font-black text-white tabular-nums" dir="ltr">
                    {attemptCount} / {MAX_AUTO_ATTEMPTS} ({progressPercent}%)
                  </span>
                </div>

                <div className="w-full h-2.5 rounded-full bg-slate-800/90 overflow-hidden border border-white/10">
                  <div
                    className="progress-beam h-full rounded-full bg-gradient-to-l from-cyan-400 via-indigo-500 to-emerald-400 transition-all duration-300 ease-out shadow-[0_0_12px_rgba(34,211,238,0.65)]"
                    style={{ width: `${visualBarWidth}%` }}
                  />
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>يعيد المحاولة تلقائياً حتى العثور على رقم متاح فوراً</span>
                  <span className="font-mono text-cyan-300/90 tabular-nums">
                    متبقي {Math.max(0, MAX_AUTO_ATTEMPTS - attemptCount)} محاولة
                  </span>
                </div>
              </div>
            </div>
          )}

          {phase === 'FOUND' && (
            <div className="py-8 flex flex-col items-center justify-center text-center space-y-3">
              <div className="w-14 h-14 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <div className="text-base font-bold text-white">
                تم العثور على الرقم وتخصيصه لك بنجاح!
              </div>
              <p className="text-xs text-slate-400">
                تمت إضافته إلى وحدة الـ OTP الحية بانتظار وصول رسالة التفعيل (بعد {attemptCount}{' '}
                {attemptCount === 1 ? 'محاولة' : 'محاولات'}).
              </p>
            </div>
          )}

          {phase === 'ERROR' && (
            <div className="p-4 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-bold space-y-3">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-5 h-5 shrink-0" />
                <span>{errorMessage}</span>
              </div>
              <button
                type="button"
                onClick={stopAutoHuntAndClose}
                className="w-full py-2 rounded-lg bg-rose-600 text-white font-bold cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          )}

          {(phase === 'SCARCITY_PROMPT' || phase === 'SEARCHING') && (
            <div className="space-y-3.5 pt-2 border-t border-white/10">
              {phase === 'SCARCITY_PROMPT' && (
                <div className="p-3.5 rounded-xl bg-indigo-500/15 border border-cyan-500/30 text-xs space-y-1">
                  <div className="font-bold text-cyan-300 flex items-center gap-1.5">
                    <ArrowUpCircle className="w-4 h-4 shrink-0" />
                    <span>تعدد الأسعار التلقائي لخدمة {localizedSvcName} (رفع أولوية العثور على رقم)</span>
                  </div>
                  <p className="text-slate-300 leading-relaxed">
                    {errorMessage ||
                      'الأرقام بالسعر الأدنى عليها ضغط عالٍ حالياً. يمكنك تغيير السعر من الفئات أدناه والضغط على «تغيير السعر والبحث فوراً» للحصول على رقم أسرع:'}
                  </p>
                </div>
              )}

              {tiers.length > 0 && (
                <>
                  <div className="text-xs font-bold text-slate-300">
                    اختر فئة السعر المطلوبة (يمكنك تبديل السعر أثناء البحث التلقائي):
                  </div>

                  <div className="space-y-2 max-h-48 overflow-y-auto pl-1">
                    {tiers.map((tier, idx) => {
                      const isSelected = selectedTierIdx === idx;
                      return (
                        <button
                          key={`${tier.providerId}-${idx}`}
                          type="button"
                          onClick={() => setSelectedTierIdx(idx)}
                          className={`w-full p-3 rounded-xl border text-right transition-all flex items-center justify-between gap-3 cursor-pointer ${
                            isSelected
                              ? 'bg-indigo-500/20 border-cyan-400 text-white shadow-md shadow-indigo-950/50'
                              : 'bg-[#090D18] border-white/10 text-slate-300 hover:border-indigo-500/50'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span
                                className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                                  isSelected ? 'border-cyan-400' : 'border-slate-500'
                                }`}
                              >
                                {isSelected && <span className="w-2 h-2 rounded-full bg-cyan-400" />}
                              </span>
                              <span className="text-xs font-bold truncate">
                                {tier.providerLabelAr}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 text-[11px] text-slate-400 mt-1 mr-6 font-mono tabular-nums">
                              <span>متاح: {tier.count} رقم</span>
                              {service.deliverySource === 'LIVE_GRIZZLY_API' &&
                                typeof tier.deliveryRate === 'number' &&
                                tier.deliveryRate > 0 && (
                                <>
                                  <span>·</span>
                                  <span className="text-emerald-400 font-semibold">
                                    نسبة وصول الكود: {tier.deliveryRate}%
                                  </span>
                                </>
                              )}
                            </div>
                          </div>

                          <div className="text-left shrink-0">
                            <div className="text-sm font-bold font-mono tabular-nums text-cyan-300">
                              {formatPrice(tier.finalPriceUsd)}
                            </div>
                            {service.deliverySource === 'LIVE_GRIZZLY_API' &&
                              typeof tier.deliveryRate === 'number' &&
                              tier.deliveryRate > 0 && (
                              <div className="text-[10px] font-mono text-emerald-400/80">
                                وصول {tier.deliveryRate}%
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => void executeAutoHunt(activeTier)}
                  className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-l from-indigo-600 to-cyan-600 hover:from-indigo-500 hover:to-cyan-500 text-white text-xs font-extrabold flex items-center justify-center gap-2 transition-all cursor-pointer min-h-[42px]"
                >
                  <ArrowUpCircle className="w-4 h-4 shrink-0" />
                  <span>
                    {phase === 'SCARCITY_PROMPT'
                      ? `إعادة البحث (${formatPrice(activeTier.finalPriceUsd)})`
                      : `بحث بسعر ${formatPrice(activeTier.finalPriceUsd)} فوراً`}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={stopAutoHuntAndClose}
                  className="w-full py-2.5 px-4 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-200 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer min-h-[42px]"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>{phase === 'SEARCHING' ? 'إيقاف البحث' : 'إلغاء الانتظار'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
