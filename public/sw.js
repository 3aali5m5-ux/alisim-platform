const CACHE_NAME = 'alisms-pwa-v14';
const DYNAMIC_BRAND_CACHE = 'alisms-dynamic-brand-v3';
const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './manifest.webmanifest?v=8',
  './icon.svg?v=8',
  './pwa-192x192.png?v=8',
  './pwa-maskable-192x192.png?v=8',
  './pwa-512x512.png?v=8',
  './pwa-maskable-512x512.png?v=8',
  './apple-touch-icon.png?v=8',
  './favicon.png?v=8',
  './notification-badge.png?v=8',
];

const DYNAMIC_BRAND_FILES = [
  'manifest.webmanifest',
  'pwa-192x192.png',
  'pwa-maskable-192x192.png',
  'pwa-512x512.png',
  'pwa-maskable-512x512.png',
  'apple-touch-icon.png',
];

function getDynamicBrandKey(url) {
  if (url.origin !== self.location.origin) return null;
  for (const file of DYNAMIC_BRAND_FILES) {
    if (url.pathname.endsWith('/' + file)) {
      return new URL('./' + file, self.registration.scope).href;
    }
  }
  return null;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(
        ASSETS_TO_CACHE.map((assetUrl) =>
          cache.add(new Request(assetUrl, { cache: 'reload' }))
        )
      )
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME && key !== DYNAMIC_BRAND_CACHE)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (
    url.pathname.includes('/api/') ||
    url.hostname.includes('supabase.co') ||
    event.request.method !== 'GET'
  ) {
    return;
  }

  const brandKey = getDynamicBrandKey(url);
  if (brandKey) {
    event.respondWith(
      caches.open(DYNAMIC_BRAND_CACHE).then((cache) =>
        cache.match(brandKey).then((dynamicRes) => {
          if (dynamicRes) return dynamicRes;
          return fetch(event.request).catch(() =>
            caches.match(event.request).then((cached) => cached || caches.match('./index.html'))
          );
        })
      )
    );
    return;
  }

  event.respondWith(
    fetch(event.request).catch(() =>
      caches.match(event.request).then((cached) => cached || caches.match('./index.html'))
    )
  );
});

let customPlatformIcon = './pwa-192x192.png?v=8';
const recentShownTags = new Map();

function shouldSkipDuplicateTag(tag) {
  if (!tag) return false;
  const now = Date.now();
  // Prune old entries
  for (const [k, ts] of recentShownTags.entries()) {
    if (now - ts > 180000) recentShownTags.delete(k);
  }
  const prev = recentShownTags.get(tag);
  if (prev && now - prev < 180000) {
    return true;
  }
  recentShownTags.set(tag, now);
  return false;
}

function sanitizeOtpCode(raw) {
  const clean = String(raw || '').trim();
  if (!clean || !/^[A-Za-z0-9\-]{2,32}$/.test(clean)) return '';
  return clean;
}

function sanitizeNotificationImageUrl(raw) {
  const clean = String(raw || '').trim();
  if (!clean || clean.length > 2048) return '';
  if (clean.startsWith('https://') || clean.startsWith('http://') || clean.startsWith('./') || clean.startsWith('/')) {
    return clean;
  }
  return '';
}

function buildNotificationOptions(payload) {
  const otpCode = sanitizeOtpCode(payload.otpCode);
  const icon = payload.icon || customPlatformIcon || './pwa-192x192.png?v=8';
  const badge = payload.badge || './notification-badge.png?v=8';
  const image = sanitizeNotificationImageUrl(payload.image || payload.imageUrl);
  const tag = String(payload.tag || (otpCode ? `alisim-otp-${otpCode}` : `alisim-${Date.now()}`));
  const opts = {
    body: String(payload.body || ''),
    icon,
    badge,
    tag,
    renotify: false,
    requireInteraction: Boolean(otpCode),
    vibrate: [140, 60, 140],
    data: {
      url: String(payload.url || './'),
      otpCode: otpCode || undefined,
      image: image || undefined,
    },
  };
  if (image) {
    opts.image = image;
  }
  if (otpCode) {
    opts.actions = [
      {
        action: 'copy_otp',
        title: `نسخ الكود (${otpCode})`,
      },
    ];
  }
  return { opts, tag };
}

async function showDeduplicatedNotification(title, payload) {
  const { opts, tag } = buildNotificationOptions(payload);
  if (shouldSkipDuplicateTag(tag)) {
    return;
  }
  try {
    await self.registration.showNotification(title, opts);
  } catch {
    // Fallback without actions on browsers that reject actions property
    const fallbackOpts = { ...opts };
    delete fallbackOpts.actions;
    try {
      await self.registration.showNotification(title, fallbackOpts);
    } catch {
      // Secondary fallback without image on legacy browsers
      delete fallbackOpts.image;
      await self.registration.showNotification(title, fallbackOpts);
    }
  }
}

// Web Push Notification listener (works even when the site/browser tab is 100% closed)
self.addEventListener('push', (event) => {
  let payload = {
    title: 'alisim',
    body: 'لديك إشعار جديد',
    icon: customPlatformIcon,
    badge: './notification-badge.png?v=8',
    image: '',
    tag: '',
    url: './',
    otpCode: '',
  };
  try {
    if (event.data) {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    }
  } catch {
    if (event.data) {
      payload.body = event.data.text();
    }
  }

  event.waitUntil(showDeduplicatedNotification(String(payload.title || 'alisim'), payload));
});

// Client-triggered OS notification & dynamic brand manifest sync via Service Worker
self.addEventListener('message', (event) => {
  const data = event.data;
  if (data && data.type === 'SET_PLATFORM_ICON' && data.icon) {
    customPlatformIcon = String(data.icon);
    return;
  }
  if (data && data.type === 'CLEAR_BRAND_MANIFEST') {
    event.waitUntil(
      caches.delete(DYNAMIC_BRAND_CACHE).then(() => {
        if (event.ports && event.ports[0]) {
          event.ports[0].postMessage({ ok: true, cleared: true });
        }
      })
    );
    return;
  }
  if (data && data.type === 'SYNC_BRAND_MANIFEST' && data.manifestJson) {
    event.waitUntil(
      caches
        .open(DYNAMIC_BRAND_CACHE)
        .then(async (cache) => {
          const scopeUrl = self.registration.scope;
          const putPng = async (file, buf) => {
            if (!buf) return;
            const key = new URL('./' + file, scopeUrl).href;
            await cache.put(
              key,
              new Response(buf, {
                status: 200,
                headers: {
                  'Content-Type': 'image/png',
                  'Cache-Control': 'no-cache, max-age=0',
                },
              })
            );
          };
          await Promise.all([
            putPng('pwa-192x192.png', data.icon192Buffer),
            putPng('pwa-maskable-192x192.png', data.iconMaskable192Buffer),
            putPng('pwa-512x512.png', data.icon512Buffer),
            putPng('pwa-maskable-512x512.png', data.iconMaskableBuffer),
            putPng('apple-touch-icon.png', data.iconAppleBuffer),
            cache.put(
              new URL('./manifest.webmanifest', scopeUrl).href,
              new Response(String(data.manifestJson), {
                status: 200,
                headers: {
                  'Content-Type': 'application/manifest+json; charset=utf-8',
                  'Cache-Control': 'no-cache, max-age=0',
                },
              })
            ),
          ]);
          customPlatformIcon = './pwa-192x192.png?v=' + encodeURIComponent(String(data.versionHash || 'live'));
          if (event.ports && event.ports[0]) {
            event.ports[0].postMessage({ ok: true, versionHash: data.versionHash || 'live' });
          }
        })
        .catch(() => {
          if (event.ports && event.ports[0]) {
            event.ports[0].postMessage({ ok: false });
          }
        })
    );
    return;
  }
  if (data && data.type === 'SHOW_PUSH_NOTIFICATION') {
    event.waitUntil(
      showDeduplicatedNotification(String(data.title || 'alisim'), {
        body: data.body,
        icon: data.icon,
        badge: data.badge,
        image: data.image || data.imageUrl,
        tag: data.tag,
        url: data.url,
        otpCode: data.otpCode,
      })
    );
  }
});

// Handle tapping the notification or tapping the "Copy Code" action button directly from the notification bar
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifData = (event.notification && event.notification.data) || {};
  const otpCode = sanitizeOtpCode(notifData.otpCode);
  const baseTargetUrl = String(notifData.url || './');

  if (event.action === 'copy_otp' && otpCode) {
    event.waitUntil(
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
        for (const client of clientList) {
          if ('postMessage' in client) {
            client.postMessage({ type: 'COPY_OTP_FROM_NOTIFICATION', otpCode });
          }
          if ('focus' in client) {
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          const sep = baseTargetUrl.includes('?') ? '&' : '?';
          return self.clients.openWindow(
            `${baseTargetUrl}${sep}copy_otp=${encodeURIComponent(otpCode)}`
          );
        }
        return undefined;
      })
    );
    return;
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (otpCode && 'postMessage' in client) {
          client.postMessage({ type: 'OPEN_OTP_FROM_NOTIFICATION', otpCode });
        }
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        const sep = baseTargetUrl.includes('?') ? '&' : '?';
        const urlToOpen = otpCode
          ? `${baseTargetUrl}${sep}copy_otp=${encodeURIComponent(otpCode)}`
          : baseTargetUrl;
        return self.clients.openWindow(urlToOpen);
      }
      return undefined;
    })
  );
});
