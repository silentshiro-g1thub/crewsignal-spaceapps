/// <reference lib="webworker" />

const sw = globalThis as unknown as ServiceWorkerGlobalScope;

const CACHE_PREFIX = 'crewsignal-assets:' + sw.registration.scope + ':';

// Replaced at production build time by crewSignalServiceWorkerPlugin in vite.config.ts.
const RAW_PRECACHE_MANIFEST: string | string[] = '__CREWSIGNAL_PRECACHE_MANIFEST__';
const PRECACHE_SHELL_URLS: string[] = Array.isArray(RAW_PRECACHE_MANIFEST)
  ? RAW_PRECACHE_MANIFEST
  : ['./', './index.html', './manifest.webmanifest'];

const CACHE_NAME = CACHE_PREFIX + JSON.stringify(PRECACHE_SHELL_URLS);

const STATIC_ASSET_EXTENSIONS = [
  '.js',
  '.mjs',
  '.css',
  '.html',
  '.webmanifest',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.json',
];

const EXCLUDED_PATH_SEGMENTS = ['/api/', '/backup', '/export'];

function isCacheableAssetRequest(request: Request): boolean {
  if (request.method !== 'GET') {
    return false;
  }

  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return false;
  }

  if (url.protocol === 'blob:' || url.protocol === 'data:') {
    return false;
  }

  if (request.destination === 'object') {
    return false;
  }

  if (url.origin !== sw.location.origin) {
    return false;
  }

  // Never cache requests carrying query parameters (may contain personal or volatile state).
  if (url.search.length > 0) {
    return false;
  }

  const lowerPath = url.pathname.toLowerCase();
  for (const segment of EXCLUDED_PATH_SEGMENTS) {
    if (lowerPath.includes(segment)) {
      return false;
    }
  }

  if (lowerPath === '/' || lowerPath.endsWith('/')) {
    return true;
  }

  if (request.mode === 'navigate') {
    return true;
  }

  return STATIC_ASSET_EXTENSIONS.some((ext) => lowerPath.endsWith(ext));
}

sw.addEventListener('install', (event: ExtendableEvent) => {
  // Stage the updated worker without calling skipWaiting() automatically.
  // Activation waits for an explicit APPLY_STAGED_UPDATE message from the app.
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(PRECACHE_SHELL_URLS);
    }),
  );
});

sw.addEventListener('message', (event: ExtendableMessageEvent) => {
  const data = event.data as { type?: string } | null | undefined;
  if (data && data.type === 'APPLY_STAGED_UPDATE') {
    void sw.skipWaiting();
  }
});

sw.addEventListener('activate', (event: ExtendableEvent) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => sw.clients.claim()),
  );
});

sw.addEventListener('fetch', (event: FetchEvent) => {
  const { request } = event;
  if (!isCacheableAssetRequest(request)) {
    return;
  }

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      // Module requests include Origin, unlike the install-time fetches.
      // Ignore Vary only for this build's immutable, same-origin shell files.
      const shellAsset = PRECACHE_SHELL_URLS.some(path =>
        new URL(path, sw.registration.scope).href === request.url);
      const cached = await cache.match(request, { ignoreVary: shellAsset });
      if (cached) {
        return cached;
      }

      try {
        const response = await fetch(request);
        if (response.ok && response.type === 'basic') {
          void cache.put(request, response.clone());
        }
        return response;
      } catch (err) {
        if (request.mode === 'navigate') {
          const shell = (await cache.match('./index.html')) ?? (await cache.match('./'));
          if (shell) {
            return shell;
          }
        }
        throw err;
      }
    }),
  );
});
