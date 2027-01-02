import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppLanguage, DigitalAiGuide, DigitalCatalogProduct } from '../types';

const STORAGE_KEY = 'alisim_digital_ai_guides_v2';
const MAX_LOCAL_ENTRIES = 1200;
const BATCH_CHUNK_SIZE = 10;
const BATCH_CONCURRENCY = 3;

const memoryCache = new Map<string, DigitalAiGuide>();
const inFlightRequests = new Map<string, Promise<DigitalAiGuide>>();

function normalizeSource(raw: string): string {
  return String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function buildLocalKey(
  targetLang: AppLanguage,
  kind: 'product' | 'instructions',
  title: string,
  text: string
): string {
  return `${targetLang}::${kind}::${title.toLowerCase()}::${text}`;
}

export function getDigitalProductNativeSource(product: DigitalCatalogProduct): {
  productId: string;
  title: string;
  text: string;
} {
  const title = normalizeSource(
    product.deliveryMode === 'manual' ? product.nameAr || product.name : product.name
  ).slice(0, 400);
  const text = normalizeSource(
    product.deliveryMode === 'manual'
      ? product.descriptionAr || product.description || ''
      : product.description || ''
  ).slice(0, 6000);
  return {
    productId: String(product.productId || product.key),
    title,
    text,
  };
}

function loadLocalCache() {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;
    for (const [k, v] of Object.entries(parsed)) {
      const item = v as DigitalAiGuide;
      if (item && typeof item === 'object' && Array.isArray(item.specs) && Array.isArray(item.steps)) {
        memoryCache.set(k, item);
      }
    }
  } catch {
    // Ignore storage read errors
  }
}
loadLocalCache();

let persistTimer: number | null = null;
function schedulePersistLocalCache() {
  if (typeof window === 'undefined' || persistTimer !== null) return;
  persistTimer = window.setTimeout(() => {
    persistTimer = null;
    try {
      const entries = Array.from(memoryCache.entries()).slice(-MAX_LOCAL_ENTRIES);
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch {
      // Ignore storage quota errors
    }
  }, 500);
}

function putCachedGuide(
  targetLang: AppLanguage,
  kind: 'product' | 'instructions',
  title: string,
  text: string,
  guide: DigitalAiGuide
) {
  const key = buildLocalKey(targetLang, kind, title, text);
  memoryCache.set(key, guide);
}

async function fetchDigitalAiGuide(params: {
  targetLang: AppLanguage;
  kind: 'product' | 'instructions';
  title: string;
  text: string;
  force?: boolean;
}): Promise<DigitalAiGuide> {
  const localKey = buildLocalKey(params.targetLang, params.kind, params.title, params.text);
  if (!params.force) {
    const hit = memoryCache.get(localKey);
    if (hit) return { ...hit, cached: true };

    const pending = inFlightRequests.get(localKey);
    if (pending) return pending;
  }

  const reqPromise = (async () => {
    const res = await fetch('/api/digital/ai-guide', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetLang: params.targetLang,
        kind: params.kind,
        title: params.title,
        text: params.text,
        force: Boolean(params.force),
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok || !data?.guide) {
      throw new Error(data?.error || 'Failed to clarify digital guide.');
    }

    const guide = data.guide as DigitalAiGuide;
    memoryCache.set(localKey, guide);
    schedulePersistLocalCache();
    return guide;
  })().finally(() => {
    inFlightRequests.delete(localKey);
  });

  if (!params.force) {
    inFlightRequests.set(localKey, reqPromise);
  }
  return reqPromise;
}

export interface UseDigitalAiGuideResult {
  guide: DigitalAiGuide | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
}

/**
 * Single-item smart listener hook for Buy Modal, Order Receipt Popup, and Orders History.
 * Shares the exact same persistent cache populated by the catalog preparation listener.
 */
export function useDigitalAiGuide(params: {
  enabled: boolean;
  targetLang: AppLanguage;
  kind: 'product' | 'instructions';
  sourceTitle?: string;
  sourceText?: string;
}): UseDigitalAiGuideResult {
  const normTitle = useMemo(() => normalizeSource(params.sourceTitle || ''), [params.sourceTitle]);
  const normText = useMemo(() => normalizeSource(params.sourceText || ''), [params.sourceText]);
  const hasContent = Boolean(normTitle || normText);
  const localKey = useMemo(
    () => (hasContent ? buildLocalKey(params.targetLang, params.kind, normTitle, normText) : ''),
    [hasContent, params.targetLang, params.kind, normTitle, normText]
  );

  const [guide, setGuide] = useState<DigitalAiGuide | null>(() =>
    params.enabled && localKey ? memoryCache.get(localKey) || null : null
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forceRequest, setForceRequest] = useState<{ key: string; nonce: number } | null>(null);

  useEffect(() => {
    if (!params.enabled || !hasContent || !localKey) {
      setGuide(null);
      setLoading(false);
      setError(null);
      return;
    }

    const isForced = Boolean(forceRequest && forceRequest.key === localKey && forceRequest.nonce > 0);
    if (!isForced) {
      const cached = memoryCache.get(localKey);
      if (cached) {
        setGuide({ ...cached, cached: true });
        setLoading(false);
        setError(null);
        return;
      }
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    if (!isForced) setGuide(null);

    fetchDigitalAiGuide({
      targetLang: params.targetLang,
      kind: params.kind,
      title: normTitle,
      text: normText,
      force: isForced,
    })
      .then((nextGuide) => {
        if (cancelled) return;
        setGuide(nextGuide);
        setLoading(false);
        setError(null);
      })
      .catch((err: any) => {
        if (cancelled) return;
        setLoading(false);
        setError(err?.message || 'Unable to clarify text right now.');
      });

    return () => {
      cancelled = true;
    };
  }, [params.enabled, hasContent, localKey, params.targetLang, params.kind, normTitle, normText, forceRequest]);

  const refresh = useCallback(() => {
    if (!params.enabled || !hasContent || !localKey) return;
    setForceRequest((prev) => ({ key: localKey, nonce: (prev?.nonce || 0) + 1 }));
  }, [params.enabled, hasContent, localKey]);

  return { guide, loading, error, refresh };
}

export interface CatalogPreparationState {
  ready: boolean;
  checking: boolean;
  preparing: boolean;
  total: number;
  completed: number;
  missingInitial: number;
  isIncremental: boolean;
  percent: number;
  error: string | null;
  guidesByProductId: Map<string, DigitalAiGuide>;
  retry: () => void;
}

/**
 * Full-catalog incremental preparation listener.
 * Checks persistent hashes for every product in the active language, prepares ONLY missing or
 * changed items in fast parallel batches, saves everything permanently, and keeps `ready = false`
 * until all items are finished so raw unclear titles/descriptions are never flashed to customers.
 */
export function useDigitalCatalogPreparation(
  products: DigitalCatalogProduct[],
  targetLang: AppLanguage,
  enabled: boolean
): CatalogPreparationState {
  const [retryNonce, setRetryNonce] = useState(0);
  const runIdRef = useRef(0);

  const sourceItems = useMemo(() => {
    return products.map((p) => getDigitalProductNativeSource(p));
  }, [products]);

  const signature = useMemo(() => {
    if (!enabled || sourceItems.length === 0) return '';
    return `${targetLang}::${sourceItems
      .map((it) => {
        const s = `${it.title}\0${it.text}`;
        let h = 2166136261;
        for (let i = 0; i < s.length; i++) {
          h ^= s.charCodeAt(i);
          h = Math.imul(h, 16777619);
        }
        return `${it.productId}:${(h >>> 0).toString(36)}`;
      })
      .join('|')}`;
  }, [enabled, targetLang, sourceItems]);

  const [state, setState] = useState<{
    ready: boolean;
    readySignature: string;
    checking: boolean;
    preparing: boolean;
    total: number;
    completed: number;
    missingInitial: number;
    isIncremental: boolean;
    error: string | null;
    guidesByProductId: Map<string, DigitalAiGuide>;
  }>(() => ({
    ready: false,
    readySignature: '',
    checking: false,
    preparing: false,
    total: 0,
    completed: 0,
    missingInitial: 0,
    isIncremental: false,
    error: null,
    guidesByProductId: new Map(),
  }));

  useEffect(() => {
    if (!enabled) {
      setState((prev) => ({
        ...prev,
        ready: true,
        readySignature: '',
        checking: false,
        preparing: false,
        error: null,
      }));
      return;
    }

    if (sourceItems.length === 0) {
      setState({
        ready: true,
        readySignature: '',
        checking: false,
        preparing: false,
        total: 0,
        completed: 0,
        missingInitial: 0,
        isIncremental: false,
        error: null,
        guidesByProductId: new Map(),
      });
      return;
    }

    const myRunId = ++runIdRef.current;
    const isActive = () => runIdRef.current === myRunId;

    const itemById = new Map(sourceItems.map((it) => [it.productId, it]));
    const nextMap = new Map<string, DigitalAiGuide>();

    const run = async () => {
      // Phase 1: check persistent server cache via hash status (ultra fast)
      setState({
        ready: false,
        readySignature: '',
        checking: true,
        preparing: false,
        total: sourceItems.length,
        completed: 0,
        missingInitial: 0,
        isIncremental: false,
        error: null,
        guidesByProductId: new Map(),
      });

      const statusRes = await fetch('/api/digital/ai-catalog/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetLang, items: sourceItems }),
      });

      const statusData = await statusRes.json().catch(() => ({}));
      if (!isActive()) return;

      if (!statusRes.ok || !statusData?.ok) {
        throw new Error(statusData?.error || 'Unable to verify product catalog status.');
      }

      const cachedObj: Record<string, DigitalAiGuide> = statusData.cachedMap || {};
      for (const [pid, entry] of Object.entries(cachedObj)) {
        nextMap.set(pid, entry);
        const src = itemById.get(pid);
        if (src) {
          putCachedGuide(targetLang, 'product', src.title, src.text, entry);
        }
      }
      schedulePersistLocalCache();

      const missingIds: string[] = Array.isArray(statusData.missingIds) ? statusData.missingIds : [];
      const total = sourceItems.length;
      const alreadyDone = total - missingIds.length;

      if (missingIds.length === 0) {
        setState({
          ready: true,
          readySignature: signature,
          checking: false,
          preparing: false,
          total,
          completed: total,
          missingInitial: 0,
          isIncremental: false,
          error: null,
          guidesByProductId: nextMap,
        });
        return;
      }

      // Phase 2: prepare ONLY missing/changed items in fast parallel batches
      const isIncremental = alreadyDone > 0 && missingIds.length < total;
      let completedCount = alreadyDone;

      setState({
        ready: false,
        readySignature: '',
        checking: false,
        preparing: true,
        total,
        completed: completedCount,
        missingInitial: missingIds.length,
        isIncremental,
        error: null,
        guidesByProductId: new Map(nextMap),
      });

      const missingItems = missingIds
        .map((id) => itemById.get(id))
        .filter((x): x is { productId: string; title: string; text: string } => Boolean(x));

      const chunks: Array<typeof missingItems> = [];
      for (let i = 0; i < missingItems.length; i += BATCH_CHUNK_SIZE) {
        chunks.push(missingItems.slice(i, i + BATCH_CHUNK_SIZE));
      }

      let chunkIndex = 0;
      const leftoverRetry: typeof missingItems = [];
      let fatalError: string | null = null;

      const worker = async () => {
        while (isActive() && !fatalError) {
          const idx = chunkIndex++;
          if (idx >= chunks.length) break;
          const chunk = chunks[idx];
          try {
            const resp = await fetch('/api/digital/ai-catalog/prepare', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ targetLang, items: chunk }),
            });
            const data = await resp.json().catch(() => ({}));
            if (!isActive()) return;

            if (!resp.ok || !data?.ok) {
              if (data?.code === 'AI_NOT_CONFIGURED') {
                fatalError = data?.error || 'Preparation service is unavailable.';
                return;
              }
              leftoverRetry.push(...chunk);
              continue;
            }

            const resultsObj: Record<string, DigitalAiGuide> = data.results || {};
            for (const [pid, entry] of Object.entries(resultsObj)) {
              if (!nextMap.has(pid)) {
                completedCount += 1;
              }
              nextMap.set(pid, entry);
              const src = itemById.get(pid);
              if (src) {
                putCachedGuide(targetLang, 'product', src.title, src.text, entry);
              }
            }
            schedulePersistLocalCache();

            const chunkMissing: string[] = Array.isArray(data.missingIds) ? data.missingIds : [];
            for (const mid of chunkMissing) {
              const src = itemById.get(mid);
              if (src) leftoverRetry.push(src);
            }

            setState({
              ready: false,
              readySignature: '',
              checking: false,
              preparing: true,
              total,
              completed: Math.min(total, completedCount),
              missingInitial: missingIds.length,
              isIncremental,
              error: null,
              guidesByProductId: new Map(nextMap),
            });
          } catch {
            leftoverRetry.push(...chunk);
          }
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(BATCH_CONCURRENCY, Math.max(1, chunks.length)) }, () => worker())
      );
      if (!isActive()) return;

      if (fatalError) {
        setState((prev) => ({
          ...prev,
          ready: false,
          checking: false,
          preparing: false,
          error: fatalError,
        }));
        return;
      }

      // Single retry pass for any skipped/transient items
      if (leftoverRetry.length > 0) {
        const retryUnique = Array.from(new Map(leftoverRetry.map((x) => [x.productId, x])).values());
        for (let i = 0; i < retryUnique.length && isActive(); i += BATCH_CHUNK_SIZE) {
          const chunk = retryUnique.slice(i, i + BATCH_CHUNK_SIZE);
          try {
            const resp = await fetch('/api/digital/ai-catalog/prepare', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ targetLang, items: chunk }),
            });
            const data = await resp.json().catch(() => ({}));
            if (!isActive()) return;
            if (resp.ok && data?.ok) {
              const resultsObj: Record<string, DigitalAiGuide> = data.results || {};
              for (const [pid, entry] of Object.entries(resultsObj)) {
                if (!nextMap.has(pid)) completedCount += 1;
                nextMap.set(pid, entry);
                const src = itemById.get(pid);
                if (src) putCachedGuide(targetLang, 'product', src.title, src.text, entry);
              }
              schedulePersistLocalCache();
              setState((prev) => ({
                ...prev,
                completed: Math.min(total, completedCount),
                guidesByProductId: new Map(nextMap),
              }));
            }
          } catch {
            // handled below
          }
        }
      }

      if (!isActive()) return;
      const stillMissing = sourceItems.filter((it) => !nextMap.has(it.productId)).length;
      if (stillMissing > 0 && nextMap.size === 0) {
        setState((prev) => ({
          ...prev,
          ready: false,
          checking: false,
          preparing: false,
          error: 'تعذّر تحميل المنتجات حالياً.',
        }));
        return;
      }

      setState({
        ready: true,
        readySignature: signature,
        checking: false,
        preparing: false,
        total,
        completed: total,
        missingInitial: missingIds.length,
        isIncremental,
        error: null,
        guidesByProductId: new Map(nextMap),
      });
    };

    run().catch((err: any) => {
      if (!isActive()) return;
      setState((prev) => ({
        ...prev,
        ready: false,
        checking: false,
        preparing: false,
        error: err?.message || 'Unable to load products right now.',
      }));
    });

    return () => {
      if (runIdRef.current === myRunId) {
        runIdRef.current += 1;
      }
    };
  }, [enabled, signature, targetLang, sourceItems, retryNonce]);

  const retry = useCallback(() => {
    setRetryNonce((n) => n + 1);
  }, []);

  const effectiveReady =
    !enabled || sourceItems.length === 0 || (state.ready && state.readySignature === signature);
  const effectiveChecking =
    enabled && sourceItems.length > 0 && !effectiveReady && !state.preparing && !state.error;
  const percent =
    state.total > 0 ? Math.min(100, Math.round((state.completed / state.total) * 100)) : effectiveReady ? 100 : 0;

  return {
    ready: effectiveReady,
    checking: effectiveChecking,
    preparing: state.preparing,
    total: state.total || sourceItems.length,
    completed: effectiveReady ? sourceItems.length : state.completed,
    missingInitial: state.missingInitial,
    isIncremental: state.isIncremental,
    error: state.error,
    guidesByProductId: effectiveReady ? state.guidesByProductId : new Map(),
    percent,
    retry,
  };
}
