const PUSH_ENABLED_KEY = 'alisms_web_push_enabled_v1';

export type WebPushSupportState = 'unsupported' | 'denied' | 'default' | 'granted';

export function getWebPushPermissionState(): WebPushSupportState {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  const p = window.Notification.permission;
  if (p === 'granted' || p === 'denied' || p === 'default') return p;
  return 'default';
}

export function isWebPushEnabledLocally(): boolean {
  if (typeof window === 'undefined') return false;
  if (getWebPushPermissionState() !== 'granted') return false;
  try {
    return window.localStorage.getItem(PUSH_ENABLED_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setWebPushEnabledLocally(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PUSH_ENABLED_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore storage errors
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function getOrCreatePushSubscription(): Promise<{
  swReady: boolean;
  subscription: PushSubscriptionJSON | null;
}> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return { swReady: false, subscription: null };
  }
  try {
    const reg = await navigator.serviceWorker.ready;
    if (!reg) return { swReady: false, subscription: null };
    if (!('pushManager' in reg)) {
      return { swReady: true, subscription: null };
    }

    const vapidRes = await fetch('/api/push/vapid-public-key', {
      credentials: 'include',
    }).catch(() => null);
    const vapidData = vapidRes && vapidRes.ok ? await vapidRes.json().catch(() => null) : null;
    const publicKey = String(vapidData?.publicKey || '').trim();

    let sub = await reg.pushManager.getSubscription();
    if (sub && publicKey) {
      // Ensure existing subscription matches current VAPID key when supported
      try {
        const existingKey = sub.options?.applicationServerKey;
        if (existingKey) {
          const expectedBytes = urlBase64ToUint8Array(publicKey);
          const actualBytes = new Uint8Array(existingKey);
          const mismatch =
            expectedBytes.length !== actualBytes.length ||
            expectedBytes.some((b, i) => b !== actualBytes[i]);
          if (mismatch) {
            await sub.unsubscribe().catch(() => {});
            sub = null;
          }
        }
      } catch {
        // Keep existing subscription if comparison unsupported
      }
    }

    if (!sub && publicKey) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource,
      });
    }

    return {
      swReady: true,
      subscription: sub ? sub.toJSON() : null,
    };
  } catch {
    return { swReady: true, subscription: null };
  }
}

export async function ensureWebPushSubscriptionSynced(authToken?: string | null): Promise<boolean> {
  if (!authToken || !isWebPushEnabledLocally()) return false;
  try {
    const { swReady, subscription } = await getOrCreatePushSubscription();
    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'alisim',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        enabled: true,
        swReady,
        subscription,
        userAgent: navigator.userAgent.slice(0, 180),
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function requestAndEnableWebPush(
  authToken?: string | null
): Promise<{ ok: boolean; permission: WebPushSupportState; backgroundPushReady?: boolean }> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return { ok: false, permission: 'unsupported' };
  }

  let permission: NotificationPermission = window.Notification.permission;
  if (permission === 'default') {
    permission = await window.Notification.requestPermission();
  }

  if (permission !== 'granted') {
    setWebPushEnabledLocally(false);
    return { ok: false, permission: permission as WebPushSupportState };
  }

  setWebPushEnabledLocally(true);

  const { swReady, subscription } = await getOrCreatePushSubscription();

  if (authToken) {
    try {
      await fetch('/api/push/subscribe', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'alisim',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          enabled: true,
          swReady,
          subscription,
          userAgent: navigator.userAgent.slice(0, 180),
        }),
      });
    } catch {
      // Non-fatal
    }
  }

  return { ok: true, permission: 'granted', backgroundPushReady: Boolean(subscription?.endpoint) };
}

export async function disableWebPush(
  authToken?: string | null,
  clearLocalPreference = true
): Promise<void> {
  if (clearLocalPreference) {
    setWebPushEnabledLocally(false);
  }
  let endpoint = '';
  try {
    if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg?.pushManager?.getSubscription();
      if (sub) {
        endpoint = sub.endpoint || '';
        if (clearLocalPreference) {
          await sub.unsubscribe().catch(() => {});
        }
      }
    }
  } catch {
    // ignore
  }

  if (authToken) {
    try {
      await fetch('/api/push/unsubscribe', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'alisim',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ endpoint: endpoint || undefined }),
      });
    } catch {
      // Non-fatal
    }
  }
}

let currentPlatformIconUrl = './pwa-192x192.png';
const dispatchedTagTimestamps = new Map<string, number>();

export function setPlatformNotificationIcon(iconUrl: string): void {
  const clean = (iconUrl || './pwa-192x192.png').trim() || './pwa-192x192.png';
  currentPlatformIconUrl = clean.startsWith('/pwa-') ? `.${clean}` : clean;
  try {
    if (
      typeof window !== 'undefined' &&
      'serviceWorker' in navigator &&
      navigator.serviceWorker.controller
    ) {
      navigator.serviceWorker.controller.postMessage({
        type: 'SET_PLATFORM_ICON',
        icon: currentPlatformIconUrl,
      });
    }
  } catch {
    // ignore SW message error
  }
}

function sanitizeOtpCode(raw?: string): string | undefined {
  const clean = String(raw || '').trim();
  if (!clean || !/^[A-Za-z0-9\-]{2,32}$/.test(clean)) return undefined;
  return clean;
}

export async function dispatchSystemPushNotification(options: {
  title: string;
  body: string;
  icon?: string;
  image?: string;
  tag?: string;
  url?: string;
  otpCode?: string;
}): Promise<void> {
  if (typeof window === 'undefined' || !isWebPushEnabledLocally()) return;

  const otpCode = sanitizeOtpCode(options.otpCode);
  const icon = options.icon || currentPlatformIconUrl || './pwa-192x192.png?v=8';
  const badge = './notification-badge.png?v=8';
  const rawImage = typeof options.image === 'string' ? options.image.trim() : '';
  const image =
    rawImage &&
    rawImage.length <= 2048 &&
    (rawImage.startsWith('https://') ||
      rawImage.startsWith('http://') ||
      rawImage.startsWith('./') ||
      rawImage.startsWith('/'))
      ? rawImage
      : undefined;
  const tag = options.tag || (otpCode ? `alisim-otp-${otpCode}` : `alisim-${Date.now()}`);

  // Strict client-side tag deduplication (3 minutes) so duplicate pushes never fire
  const now = Date.now();
  for (const [k, ts] of dispatchedTagTimestamps.entries()) {
    if (now - ts > 180_000) dispatchedTagTimestamps.delete(k);
  }
  const prevTs = dispatchedTagTimestamps.get(tag);
  if (prevTs && now - prevTs < 180_000) {
    return;
  }
  dispatchedTagTimestamps.set(tag, now);

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && reg.showNotification) {
        const notifOpts: NotificationOptions & {
          actions?: Array<{ action: string; title: string }>;
          renotify?: boolean;
          image?: string;
        } = {
          body: options.body,
          icon,
          badge,
          tag,
          renotify: false,
          requireInteraction: Boolean(otpCode),
          data: { url: options.url || './', otpCode, image },
        };
        if (image) {
          notifOpts.image = image;
        }
        if (otpCode) {
          notifOpts.actions = [
            {
              action: 'copy_otp',
              title: `نسخ الكود (${otpCode})`,
            },
          ];
        }
        try {
          await reg.showNotification(options.title, notifOpts);
          return;
        } catch {
          delete notifOpts.actions;
          try {
            await reg.showNotification(options.title, notifOpts);
            return;
          } catch {
            delete notifOpts.image;
            await reg.showNotification(options.title, notifOpts);
            return;
          }
        }
      }
      if (navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({
          type: 'SHOW_PUSH_NOTIFICATION',
          title: options.title,
          body: options.body,
          icon,
          badge,
          image,
          tag,
          url: options.url || './',
          otpCode,
        });
        return;
      }
    }

    // Direct Notification API fallback
    new window.Notification(options.title, {
      body: options.body,
      icon,
      badge,
      tag,
    });
  } catch {
    // Silent fallback when OS suppresses background alerts
  }
}
