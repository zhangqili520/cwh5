/**
 * 分红节税测算 H5 - Service Worker
 * 缓存策略：Cache First（优先缓存，离线可用）
 */

const CACHE_VERSION = 'v1.0.0';
const CACHE_NAME = `tax-h5-cache-${CACHE_VERSION}`;

// 核心资源列表
const CORE_ASSETS = [
  './',
  './index.html',
  './tax-engine.js',
  './manifest.json'
];

// ==================== 安装阶段 ====================
self.addEventListener('install', (event) => {
  console.log('[SW] 安装中...', CACHE_NAME);
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => {
        console.log('[SW] 缓存核心资源');
        return cache.addAll(CORE_ASSETS);
      })
      .then(() => {
        console.log('[SW] 核心资源缓存完成');
        // 安装完成后立即激活，不等旧 SW 结束
        return self.skipWaiting();
      })
      .catch((err) => {
        console.warn('[SW] 缓存核心资源失败:', err);
      })
  );
});

// ==================== 激活阶段 ====================
self.addEventListener('activate', (event) => {
  console.log('[SW] 激活中...', CACHE_NAME);
  event.waitUntil(
    // 清理旧版本缓存
    caches.keys()
      .then((cacheNames) => {
        return Promise.all(
          cacheNames
            .filter((name) => name.startsWith('tax-h5-cache-') && name !== CACHE_NAME)
            .map((name) => {
              console.log('[SW] 清理旧缓存:', name);
              return caches.delete(name);
            })
        );
      })
      .then(() => {
        console.log('[SW] 旧缓存清理完成');
        // 立即接管所有页面
        return self.clients.claim();
      })
  );
});

// ==================== 请求拦截 ====================
self.addEventListener('fetch', (event) => {
  // 只处理 GET 请求
  if (event.request.method !== 'GET') return;

  // 跳过跨域请求（CDN 资源等）
  if (!event.request.url.startsWith(self.location.origin)) return;

  event.respondWith(
    caches.match(event.request)
      .then((cachedResponse) => {
        if (cachedResponse) {
          // 缓存命中：返回缓存，同时后台更新
          // 策略：Stale While Revalidate（核心资源用 Cache First）
          const isCoreAsset = CORE_ASSETS.some(
            (asset) => event.request.url.includes(asset.replace('./', ''))
          );

          if (isCoreAsset) {
            // 核心资源：Cache First + 后台更新
            const fetchPromise = fetch(event.request)
              .then((networkResponse) => {
                if (networkResponse && networkResponse.status === 200) {
                  const responseClone = networkResponse.clone();
                  caches.open(CACHE_NAME).then((cache) => {
                    cache.put(event.request, responseClone);
                  });
                }
                return networkResponse;
              })
              .catch(() => {
                // 网络失败，缓存已返回，无需处理
              });

            return cachedResponse;
          }

          // 非核心资源：直接返回缓存
          return cachedResponse;
        }

        // 缓存未命中：从网络获取并缓存
        return fetch(event.request)
          .then((networkResponse) => {
            if (!networkResponse || networkResponse.status !== 200) {
              return networkResponse;
            }

            // 只缓存同源资源和成功响应
            if (event.request.url.startsWith(self.location.origin)) {
              const responseClone = networkResponse.clone();
              caches.open(CACHE_NAME).then((cache) => {
                cache.put(event.request, responseClone);
              });
            }

            return networkResponse;
          })
          .catch(() => {
            // 网络失败 + 无缓存：返回离线 fallback
            return caches.match('./index.html');
          });
      })
  );
});

// ==================== 消息通信 ====================
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  if (event.data === 'GET_VERSION') {
    event.source.postMessage({ version: CACHE_VERSION });
  }
});
