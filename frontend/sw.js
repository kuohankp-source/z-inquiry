// Z專案 門市前台 Service Worker
// 僅快取靜態畫面檔案，絕對不快取任何 API 回應（POST 或跨網域請求）

const CACHE_NAME = 'z-inquiry-shell-v15';
const SHELL_ASSETS = [
  './',
  './index.html',
  './style.css',
  './config.js',
  './mock.js',
  './app.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-maskable.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;

  // 只處理 GET 請求，POST（API 呼叫）完全跳過不快取
  if (req.method !== 'GET') {
    return;
  }

  const url = new URL(req.url);

  // 只快取同源的靜態畫面檔案；跨網域（例如 Apps Script API）完全不介入
  if (url.origin !== self.location.origin) {
    return;
  }

  // 網路優先，確保新版程式與 config.js 立即生效，離線時再退回快取
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
