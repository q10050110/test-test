/** 在本站 SDK 的正常 token 请求中保存返回值；只更新风控 Cookie，始终恢复 fetch。 */
export const WB_REFRESH_SCRIPT = `
  const sdk = window.ANTI_SDK_WB_1593654467;
  if (!sdk || typeof sdk.createToken !== 'function') return false;
  const originalFetch = window.fetch;
  let refreshed = false;
  const hook = async function(...args) {
    const response = await originalFetch.apply(this, args);
    const address = typeof args[0] === 'string' ? args[0] : args[0]?.url;
    const target = new URL(address, location.href);
    if (target.origin === location.origin && target.pathname === '/__internal/antibot/api/v1/create-token') {
      try {
        const data = await response.clone().json();
        if (!controller.signal.aborted && typeof data?.secureToken === 'string' && data.secureToken) {
          document.cookie = 'x_wbaas_token=' + encodeURIComponent(data.secureToken) + '; path=/; domain=.wildberries.ru; Secure; SameSite=Lax';
          refreshed = true;
        }
      } catch { /* 重放原请求时确认是否恢复，不能把 HTML 当作成功。 */ }
    }
    return response;
  };
  const restore = () => { if (window.fetch === hook) window.fetch = originalFetch; };
  controller.signal.addEventListener('abort', restore, { once: true });
  window.fetch = hook;
  try {
    // 与插件一样使旧风控 token 失效，保留登录等其他 Cookie。
    for (const domain of ['', '; domain=www.wildberries.ru', '; domain=.wildberries.ru'])
      document.cookie = 'x_wbaas_token=; Max-Age=0; path=/' + domain;
    await sdk.createToken();
    while (!controller.signal.aborted) {
      if (refreshed) return true;
      await new Promise((resolve, reject) => {
        const timer = setTimeout(done, 250);
        function done() { controller.signal.removeEventListener('abort', abort); resolve(); }
        function abort() { clearTimeout(timer); controller.signal.removeEventListener('abort', abort); reject(new Error('WB refresh aborted')); }
        controller.signal.addEventListener('abort', abort, { once: true });
      });
    }
    throw new Error('WB refresh aborted');
  } finally {
    controller.signal.removeEventListener('abort', restore);
    restore();
  }
`
