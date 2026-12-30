(() => {
  'use strict';

  if (window.__popupGuardMainInstalled) return;
  window.__popupGuardMainInstalled = true;

  const CHANNEL = 'popup-guard-v1';
  const AUTH_HOSTS = [
    'accounts.google.com',
    'accounts.youtube.com',
    'login.microsoftonline.com',
    'login.live.com',
    'login.microsoft.com',
    'appleid.apple.com',
    'open.weixin.qq.com',
    'wx.qq.com',
    'graph.qq.com',
    'ptlogin2.qq.com',
    'passport.yahoo.com',
    'login.yahoo.com',
    'github.com',
    'gitlab.com',
    'bitbucket.org',
    'auth0.com',
    'okta.com',
    'facebook.com',
    'api.twitter.com',
    'x.com',
    'twitter.com',
    'paypal.com',
    'alipay.com',
    'auth.alipay.com',
    'open.alipay.com',
    'login.taobao.com',
    'passport.alibaba.com',
    'login.1688.com',
    'passport.1688.com',
    'oauth.taobao.com',
    'open.weibo.com',
    'api.weibo.com',
    'graph.instagram.com',
    'discord.com',
    'accounts.spotify.com',
    'steamcommunity.com',
    'store.steampowered.com',
    'login.ea.com',
    'auth.riotgames.com',
    'stripe.com',
    'checkout.stripe.com',
    'pay.google.com',
    'login.aliexpress.com',
    'signin.aws.amazon.com',
    'auth.services.adobe.com',
    'login.salesforce.com',
    'id.atlassian.com',
    'auth.atlassian.com',
    'login.discord.com',
    'signin.aliyun.com',
    'account.aliyun.com',
    'passport.baidu.com',
    'passport.weibo.com',
    'passport.163.com',
    'passport.126.com',
    'login.tencentcloud.com',
    'cloud.tencent.com',
    'open.douyin.com',
    'open.kuaishou.com'
  ];

  let config = {
    enabled: true,
    whitelisted: false,
    blockWindowOpen: true
  };

  function isAuthHost(hostname) {
    const host = String(hostname || '').toLowerCase();
    return AUTH_HOSTS.some((item) => host === item || host.endsWith(`.${item}`));
  }

  function evaluateOpen(args) {
    const rawArg = args.length > 0 ? args[0] : '';
    const targetArg = args.length > 1 ? args[1] : '';
    const target = String(targetArg == null ? '' : targetArg).trim().toLowerCase();

    if (target === '_self' || target === '_top' || target === '_parent' || target === '_unfencedtop') {
      return { allow: true };
    }

    let raw = '';
    try {
      raw = rawArg == null ? '' : String(rawArg).trim();
    } catch {
      return { allow: false, url: '<unprintable>', reason: 'invalid-url' };
    }

    if (!raw || raw.toLowerCase() === 'about:blank') {
      return { allow: false, url: 'about:blank', reason: 'blank-popup' };
    }

    let parsed;
    try {
      parsed = new URL(raw, location.href);
    } catch {
      return { allow: false, url: raw.slice(0, 200), reason: 'invalid-url' };
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { allow: false, url: parsed.href.slice(0, 200), reason: 'scheme' };
    }

    if (isAuthHost(parsed.hostname)) {
      return { allow: true };
    }

    if (parsed.origin === location.origin) {
      let active = false;
      try {
        active = !!(navigator.userActivation && navigator.userActivation.isActive);
      } catch {
        active = false;
      }
      if (active) return { allow: true };
      return { allow: false, url: parsed.href.slice(0, 200), reason: 'same-origin-auto' };
    }

    return { allow: false, url: parsed.href.slice(0, 200), reason: 'cross-origin' };
  }

  const nativeOpen = window.open;
  try {
    const guardedOpen = new Proxy(nativeOpen, {
      apply(target, _thisArg, args) {
        let decision;
        try {
          decision = evaluateOpen(args);
        } catch {
          decision = { allow: false, url: '', reason: 'error' };
        }

        if (decision.allow) {
          try {
            return Reflect.apply(target, window, args);
          } catch {
            return null;
          }
        }

        if (config.enabled !== false && config.whitelisted !== true && config.blockWindowOpen !== false) {
          try {
            window.postMessage({
              __pg: CHANNEL,
              type: 'blocked-popup',
              url: decision.url || '',
              reason: decision.reason || 'blocked'
            }, '*');
          } catch {
            // 页面被冻结或消息通道不可用时静默失败
          }
          return null;
        }

        return Reflect.apply(target, window, args);
      }
    });
    Object.defineProperty(window, 'open', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: guardedOpen
    });
  } catch {
    // 极少数页面可能锁定 window.open，此时页面内清理仍会正常工作
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.__pg !== CHANNEL || data.type !== 'config') return;
    config = {
      enabled: data.enabled !== false,
      whitelisted: data.whitelisted === true,
      blockWindowOpen: data.blockWindowOpen !== false
    };
  });
})();
