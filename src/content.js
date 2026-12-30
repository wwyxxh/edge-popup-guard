(() => {
  'use strict';

  if (window.__popupGuardContentInstalled) return;
  window.__popupGuardContentInstalled = true;

  let IS_TOP = false;
  try {
    IS_TOP = window.top === window;
  } catch {
    IS_TOP = false;
  }

  const CHANNEL = 'popup-guard-v1';
  const DEFAULTS = {
    enabled: true,
    whitelist: [],
    autoCloseOverlays: true,
    blockWindowOpen: true,
    aggressive: false
  };

  const CANDIDATE_SELECTOR = [
    '[class*="popup" i]',
    '[id*="popup" i]',
    '[class*="modal" i]',
    '[id*="modal" i]',
    '[class*="overlay" i]',
    '[id*="overlay" i]',
    '[class*="interstitial" i]',
    '[id*="interstitial" i]',
    '[class*="popunder" i]',
    '[id*="popunder" i]',
    '[class*="lightbox" i]',
    '[id*="lightbox" i]',
    '[class*="advert" i]',
    '[id*="advert" i]',
    '[class*="adsbygoogle" i]',
    '[class*="sponsor" i]',
    '[id*="sponsor" i]',
    '[class*="promo" i]',
    '[id*="promo" i]',
    '[aria-modal="true"]',
    '[data-ad]',
    '[data-ad-slot]',
    '[data-ad-client]',
    'iframe[style*="fixed" i]',
    'iframe[src*="doubleclick" i]',
    'iframe[src*="googlesyndication" i]',
    'iframe[src*="adservice" i]',
    'iframe[src*="popads" i]',
    'iframe[src*="propellerads" i]',
    'iframe[src*="adsterra" i]',
    'iframe[src*="exoclick" i]'
  ].join(',');

  const STRONG_ATTR_RE = /(?:^|[^a-z])(?:ad|ads|advert[a-z]*|advertising|adsbygoogle|popunder|interstitial|sponsored|sponsor(?:ed)?|adsterra|propellerads|popads|popcash|clickadu|exoclick|juicyads|trafficjunky|taboola|outbrain|revcontent|mgid|zergnet|google[-_]?ads|doubleclick|adnxs|criteo)(?:[^a-z]|$)/i;
  const WEAK_ATTR_RE = /(?:^|[^a-z])(?:popup|pop-up|modal|overlay|lightbox|dialog|mask|layer|float|floating|banner|sheet|toast|notice|promo|promotion)(?:[^a-z]|$)/i;
  const CLOSE_ATTR_RE = /(?:^|[^a-z])(?:close|dismiss|skip)(?:[a-z]*)?(?:[^a-z]|$)|关闭|跳过/i;
  const CLOSE_TEXT_RE = /^(?:×|✕|✖|╳|✗|x|close|关闭|关闭广告|关闭弹窗|关闭窗口|关闭页面|跳过|跳过广告|skip|skip ad|skip ads|no thanks|no, thanks|not now|dismiss|稍后再说|以后再说|稍后|暂不需要|暂不|残忍拒绝|不感兴趣|我知道了|知道了)$/i;
  const DANGER_TEXT_RE = /下载|安装|打开|前往|立即|领取|购买|播放|继续|登录|注册|同意|接受|确定|确认|授权|订阅|支付|download|install|open now|play|continue|sign in|log in|register|accept|agree|subscribe|buy|claim/i;
  const AD_FRAME_SRC_RE = /doubleclick|googlesyndication|googleadservices|adservice\.google|popads|popcash|propellerads|onclickads|clickadu|adsterra|exoclick|juicyads|trafficjunky|taboola|outbrain|mgid|revcontent/i;
  const CLOSE_ATTR_SELECTOR = '[class*="close" i], [id*="close" i], [aria-label*="close" i], [title*="close" i], [aria-label*="关闭"], [title*="关闭"], [class*="dismiss" i], [class*="skip" i]';
  const CLICKABLE_SELECTOR = 'button, a, [role="button"], [onclick], [tabindex]';

  let settings = { ...DEFAULTS };
  let topWhitelisted = false;
  let active = false;
  let observer = null;
  let pollTimer = null;
  let scanTimer = null;
  let lastScanAt = 0;
  let unlockTimer = null;
  let scrollRestore = [];
  const attempts = new WeakMap();

  function normalizeHost(input) {
    let host = String(input || '').trim().toLowerCase();
    if (!host) return '';
    if (host.includes('://')) {
      try {
        host = new URL(host).hostname;
      } catch {
        return '';
      }
    }
    host = host.replace(/\.$/, '');
    if (!host.startsWith('[') && host.startsWith('www.')) host = host.slice(4);
    return host;
  }

  function isHostWhitelisted(host, list) {
    const target = normalizeHost(host);
    if (!target) return false;
    return (Array.isArray(list) ? list : []).some((entry) => {
      const item = normalizeHost(entry);
      return !!item && (target === item || target.endsWith(`.${item}`));
    });
  }

  function loadSettings(callback) {
    try {
      chrome.storage.local.get({ settings: DEFAULTS }, (data) => {
        if (chrome.runtime.lastError) {
          settings = { ...DEFAULTS };
          callback();
          return;
        }
        settings = { ...DEFAULTS, ...(data.settings || {}) };
        callback();
      });
    } catch {
      settings = { ...DEFAULTS };
      callback();
    }
  }

  function postConfig() {
    try {
      const whitelisted = IS_TOP
        ? isHostWhitelisted(location.hostname, settings.whitelist)
        : topWhitelisted;
      window.postMessage({
        __pg: CHANNEL,
        type: 'config',
        enabled: settings.enabled !== false,
        whitelisted,
        blockWindowOpen: settings.blockWindowOpen !== false
      }, '*');
    } catch {
      // 消息发送失败时保持当前主世界配置
    }
  }

  function refreshChildContext(callback) {
    try {
      chrome.runtime.sendMessage({ type: 'PG_GET_CONTEXT' }, (response) => {
        if (chrome.runtime.lastError) {
          callback();
          return;
        }
        topWhitelisted = !!(response && response.whitelisted);
        callback();
      });
    } catch {
      callback();
    }
  }

  function applySettings() {
    const whitelisted = IS_TOP
      ? isHostWhitelisted(location.hostname, settings.whitelist)
      : topWhitelisted;
    postConfig();

    if (!IS_TOP) return;
    const shouldProtect = settings.enabled !== false
      && settings.autoCloseOverlays !== false
      && !whitelisted;
    if (shouldProtect) start();
    else stop();
  }

  function start() {
    if (!IS_TOP || active) return;
    active = true;

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => {
        if (active) scheduleScan(0);
      }, { once: true });
    } else {
      scheduleScan(0);
    }

    try {
      observer = new MutationObserver(() => {
        if (active) scheduleScan(160);
      });
      observer.observe(document.documentElement || document, {
        childList: true,
        subtree: true
      });
    } catch {
      observer = null;
    }

    pollTimer = window.setInterval(() => {
      if (active && !document.hidden) scheduleScan(0);
    }, 1600);
  }

  function stop() {
    active = false;
    if (observer) {
      try {
        observer.disconnect();
      } catch {
        // ignore
      }
      observer = null;
    }
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (scanTimer) {
      clearTimeout(scanTimer);
      scanTimer = null;
    }
  }

  function scheduleScan(delay) {
    if (!active || scanTimer) return;
    scanTimer = window.setTimeout(() => {
      scanTimer = null;
      scan();
    }, Math.max(0, delay || 0));
  }

  function report(kind) {
    try {
      chrome.runtime.sendMessage({ type: 'PG_EVENT', kind }, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // 扩展重新加载后旧页面脚本会失效，忽略
    }
  }

  function coverageOf(rect) {
    const vw = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1);
    const vh = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1);
    const visW = Math.max(0, Math.min(rect.right, vw) - Math.max(rect.left, 0));
    const visH = Math.max(0, Math.min(rect.bottom, vh) - Math.max(rect.top, 0));
    return (visW * visH) / (vw * vh);
  }

  function measureElement(el) {
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
      return null;
    }
    const opacity = parseFloat(style.opacity);
    if (Number.isFinite(opacity) && opacity < 0.05) return null;

    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return null;
    const coverage = coverageOf(rect);
    if (coverage <= 0) return null;

    return {
      rect,
      style,
      coverage,
      z: parseInt(style.zIndex, 10) || 0,
      fixed: style.position === 'fixed'
    };
  }

  function attrText(el) {
    return [
      el.id || '',
      typeof el.className === 'string' ? el.className : '',
      el.getAttribute('aria-label') || '',
      el.getAttribute('data-testid') || '',
      el.getAttribute('data-role') || '',
      el.getAttribute('data-ad') || '',
      el.getAttribute('data-ad-slot') || '',
      el.getAttribute('data-ad-client') || ''
    ].join(' ');
  }

  function collectOverlayRoots(el) {
    const roots = [];
    let node = el;
    for (let depth = 0; node && node !== document.body && node !== document.documentElement && depth < 10; depth += 1, node = node.parentElement) {
      if (!(node instanceof HTMLElement) && node.tagName !== 'DIALOG') continue;
      const style = getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) continue;

      const fixed = style.position === 'fixed';
      const dialog = node.tagName === 'DIALOG'
        || node.getAttribute('role') === 'dialog'
        || node.getAttribute('aria-modal') === 'true';
      const z = parseInt(style.zIndex, 10) || 0;
      const absoluteOverlay = style.position === 'absolute'
        && depth <= 3
        && (WEAK_ATTR_RE.test(attrText(node)) || STRONG_ATTR_RE.test(attrText(node)) || dialog);

      if (fixed || dialog || absoluteOverlay) {
        if (fixed && z < 20 && !dialog) continue;
        roots.push(node);
      }
    }
    return roots.reverse();
  }

  function isInteractive(el) {
    const tag = el.tagName;
    return tag === 'BUTTON'
      || tag === 'A'
      || el.getAttribute('role') === 'button'
      || el.hasAttribute('onclick')
      || el.hasAttribute('tabindex');
  }

  function closeScore(el) {
    if (!(el instanceof Element)) return 0;
    const tag = el.tagName;
    if (tag === 'HTML' || tag === 'BODY') return 0;
    if (el.childElementCount > 0 && !isInteractive(el)) return 0;

    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return 0;
    const opacity = parseFloat(style.opacity);
    if (Number.isFinite(opacity) && opacity < 0.05) return 0;
    if (el.disabled || el.getAttribute('aria-disabled') === 'true' || style.pointerEvents === 'none') return 0;

    if (tag === 'A') {
      const href = (el.getAttribute('href') || '').trim();
      if (href && !/^(?:#|javascript:)/i.test(href)) return 0;
    }

    const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (text.length > 30) return 0;
    const aria = (el.getAttribute('aria-label') || '').trim();
    const title = (el.getAttribute('title') || '').trim();
    const attrs = `${typeof el.className === 'string' ? el.className : ''} ${el.id || ''} ${aria} ${title}`;
    const dangerTarget = `${text} ${aria} ${title}`;
    if (DANGER_TEXT_RE.test(dangerTarget)) return 0;

    const textMatch = CLOSE_TEXT_RE.test(text);
    const attrMatch = CLOSE_ATTR_RE.test(attrs);
    if (!textMatch && !attrMatch) return 0;
    if (text && /(?:秒|sec(?:ond)?s?)/i.test(text) && !textMatch) return 0;

    const rect = el.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return 0;
    if (rect.right < -4 || rect.bottom < -4 || rect.left > window.innerWidth + 4 || rect.top > window.innerHeight + 4) {
      return 0;
    }

    let score = 1;
    if (textMatch) score += 12;
    if (attrMatch) score += 10;
    if (aria && /close|dismiss|关闭|跳过/i.test(aria)) score += 5;
    if (title && /close|dismiss|关闭|跳过/i.test(title)) score += 4;
    if (tag === 'BUTTON') score += 3;
    else if (tag === 'A') score += 2;
    else if (el.getAttribute('role') === 'button') score += 2;

    const area = rect.width * rect.height;
    if (area <= 4000) score += 2;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    if (cx > window.innerWidth * 0.5 && cy < window.innerHeight * 0.55) score += 1;
    return score;
  }

  function findCloseControl(root) {
    const candidates = new Set();
    try {
      if (root.matches(`${CLOSE_ATTR_SELECTOR}, ${CLICKABLE_SELECTOR}`)) candidates.add(root);
    } catch {
      // ignore
    }
    try {
      root.querySelectorAll(CLOSE_ATTR_SELECTOR).forEach((el) => candidates.add(el));
    } catch {
      // ignore
    }
    try {
      root.querySelectorAll(CLICKABLE_SELECTOR).forEach((el) => candidates.add(el));
    } catch {
      // ignore
    }

    let scanned = 0;
    try {
      for (const el of root.querySelectorAll('*')) {
        scanned += 1;
        if (scanned > 450) break;
        if (el.childElementCount === 0) candidates.add(el);
      }
    } catch {
      // ignore
    }

    let best = null;
    let bestScore = 0;
    for (const el of candidates) {
      let score = 0;
      try {
        score = closeScore(el);
      } catch {
        score = 0;
      }
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }
    return best;
  }

  function analyze(root) {
    const measured = measureElement(root);
    if (!measured) return null;

    const attrs = attrText(root);
    const compact = (root.textContent || '').length < 2500
      && root.querySelectorAll('*').length < 700;

    let adFrame = false;
    if (root.tagName === 'IFRAME') {
      adFrame = AD_FRAME_SRC_RE.test(root.getAttribute('src') || '');
    }
    if (!adFrame && compact) {
      try {
        for (const frame of root.querySelectorAll('iframe[src]')) {
          if (AD_FRAME_SRC_RE.test(frame.getAttribute('src') || '')) {
            adFrame = true;
            break;
          }
        }
      } catch {
        adFrame = false;
      }
    }

    const text = (root.textContent || '').replace(/\s+/g, ' ').trim();
    const snippet = text.slice(0, 500);
    const strongAd = STRONG_ATTR_RE.test(attrs) || adFrame;
    const adText = compact && /广告|赞助|推广|sponsored|advertisement/i.test(snippet);
    const weakHint = WEAK_ATTR_RE.test(attrs)
      || root.getAttribute('role') === 'dialog'
      || root.getAttribute('aria-modal') === 'true'
      || root.tagName === 'DIALOG';

    let formControls = 0;
    let password = false;
    let hasCaptcha = false;
    try {
      formControls = root.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]), select, textarea').length;
      password = !!root.querySelector('input[type="password"]');
      hasCaptcha = !!root.querySelector('iframe[src*="captcha" i], iframe[src*="recaptcha" i], iframe[src*="hcaptcha" i], iframe[src*="turnstile" i], [class*="captcha" i], [id*="captcha" i], [class*="geetest" i], [id*="geetest" i]');
    } catch {
      formControls = 0;
    }

    let media = false;
    try {
      media = !!root.querySelector('video, audio');
    } catch {
      media = false;
    }

    const rect = measured.rect;
    const vw = Math.max(1, window.innerWidth || 1);
    const vh = Math.max(1, window.innerHeight || 1);
    const fullscreenOverlay = measured.coverage >= 0.4 && rect.width >= vw * 0.7 && rect.height >= vh * 0.6;

    return {
      root,
      ...measured,
      strongAd,
      adText,
      weakHint,
      fullscreenOverlay,
      formControls,
      password,
      hasCaptcha,
      media,
      close: findCloseControl(root)
    };
  }

  function shouldDismiss(info) {
    if (!info) return false;
    if (!info.fixed && info.coverage < 0.5) return false;
    if (info.password || info.hasCaptcha) return false;
    if (info.formControls > 0) return false;
    if (info.media && !info.strongAd) return false;
    if (!info.close) return false;

    if (info.strongAd) return info.coverage >= 0.008;
    if (info.adText && info.coverage >= 0.05) return true;
    if (settings.aggressive === true) {
      if (info.fullscreenOverlay && (info.weakHint || info.coverage >= 0.75)) return true;
      if (info.weakHint && info.coverage >= 0.12) return true;
    }
    if (info.weakHint && info.fullscreenOverlay && info.z >= 200) return true;
    if (info.weakHint && info.coverage >= 0.5 && info.z >= 300) return true;
    return false;
  }

  function canForceRemove(info) {
    if (!info) return false;
    if (!info.fixed && info.coverage < 0.5) return false;
    if (info.password || info.hasCaptcha) return false;
    if (info.formControls > 0) return false;
    if (info.media && !info.strongAd) return false;
    if (info.strongAd && info.coverage >= 0.03) return true;
    if (info.adText && info.fullscreenOverlay) return true;
    if (settings.aggressive === true && info.fullscreenOverlay && (info.weakHint || info.coverage >= 0.75)) {
      return true;
    }
    return false;
  }

  function clickElement(el) {
    if (!el || !el.isConnected) return;
    let target = el;
    try {
      const button = el.closest('button, [role="button"], [onclick]');
      if (button) {
        target = button;
      } else {
        const anchor = el.closest('a');
        if (anchor) {
          const href = (anchor.getAttribute('href') || '').trim();
          if (!href || /^(?:#|javascript:)/i.test(href)) target = anchor;
        }
      }
    } catch {
      target = el;
    }

    try {
      const rect = target.getBoundingClientRect();
      const base = {
        bubbles: true,
        cancelable: true,
        composed: true,
        view: window,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2,
        button: 0
      };
      try {
        target.dispatchEvent(new PointerEvent('pointerdown', base));
      } catch {
        // ignore
      }
      try {
        target.dispatchEvent(new MouseEvent('mousedown', base));
      } catch {
        // ignore
      }
      try {
        target.dispatchEvent(new PointerEvent('pointerup', base));
      } catch {
        // ignore
      }
      try {
        target.dispatchEvent(new MouseEvent('mouseup', base));
      } catch {
        // ignore
      }
      if (typeof target.click === 'function') {
        target.click();
      } else {
        target.dispatchEvent(new MouseEvent('click', base));
      }
    } catch {
      // ignore
    }
  }

  function restoreStyle(el, property, value, priority) {
    try {
      if (value) el.style.setProperty(property, value, priority || '');
      else el.style.removeProperty(property);
    } catch {
      // ignore
    }
  }

  function unlockScrollTemporarily() {
    try {
      for (const el of [document.documentElement, document.body]) {
        if (!el || !el.classList) continue;
        for (const cls of [...el.classList]) {
          if (/^(?:modal-open|modal-open-body|no-scroll|no-scrolling|scroll-lock|scroll-locked|overflow-hidden|lock-scroll|popup-open|popup-active|body-lock)$/i.test(cls)) {
            el.classList.remove(cls);
          }
        }
      }

      if (!scrollRestore.length) {
        for (const el of [document.documentElement, document.body]) {
          if (!el) continue;
          const style = getComputedStyle(el);
          if (style.overflowY === 'hidden' || style.overflow === 'hidden') {
            scrollRestore.push({
              el,
              overflow: el.style.getPropertyValue('overflow'),
              overflowPriority: el.style.getPropertyPriority('overflow'),
              overflowY: el.style.getPropertyValue('overflow-y'),
              overflowYPriority: el.style.getPropertyPriority('overflow-y')
            });
            el.style.setProperty('overflow', 'auto', 'important');
          }
        }
      }

      if (!scrollRestore.length) return;
      if (unlockTimer) clearTimeout(unlockTimer);
      unlockTimer = window.setTimeout(() => {
        for (const record of scrollRestore) {
          restoreStyle(record.el, 'overflow', record.overflow, record.overflowPriority);
          restoreStyle(record.el, 'overflow-y', record.overflowY, record.overflowYPriority);
        }
        scrollRestore = [];
        unlockTimer = null;
      }, 2800);
    } catch {
      // ignore
    }
  }

  function findBackdrops(root, rootZ) {
    const out = [];
    const seen = new Set();
    const points = [
      [3, 3],
      [window.innerWidth - 3, 3],
      [3, window.innerHeight - 3],
      [window.innerWidth - 3, window.innerHeight - 3],
      [window.innerWidth / 2, window.innerHeight / 2]
    ];

    for (const [x, y] of points) {
      let stack = [];
      try {
        stack = document.elementsFromPoint(x, y) || [];
      } catch {
        stack = [];
      }
      for (const el of stack) {
        if (!(el instanceof HTMLElement)) continue;
        if (el === root || el.contains(root) || root.contains(el)) continue;
        if (seen.has(el)) continue;
        seen.add(el);
        if (el === document.body || el === document.documentElement) continue;

        const style = getComputedStyle(el);
        if (style.position !== 'fixed') continue;
        const z = parseInt(style.zIndex, 10) || 0;
        if (z < Math.max(0, rootZ - 50)) continue;
        const rect = el.getBoundingClientRect();
        if (coverageOf(rect) < 0.35) continue;
        if (el.querySelector('input, textarea, select, button, a, [role="button"]')) continue;
        const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (text.length > 40) continue;
        out.push(el);
        if (out.length >= 4) return out;
      }
    }
    return out;
  }

  function hideRoot(root, info) {
    if (!root || !root.isConnected) return;
    try {
      const backdrops = info.coverage >= 0.35 ? findBackdrops(root, info.z) : [];
      root.style.setProperty('display', 'none', 'important');
      root.setAttribute('data-pg-hidden', '1');
      for (const el of backdrops) {
        el.style.setProperty('display', 'none', 'important');
        el.setAttribute('data-pg-hidden', '1');
      }
      if (info.coverage >= 0.35) unlockScrollTemporarily();
    } catch {
      // ignore
    }
  }

  function handleClose(root, info) {
    if (!info || !info.close) return;
    clickElement(info.close);
    const count = (attempts.get(root) || 0) + 1;
    attempts.set(root, count);
    report('overlay');

    window.setTimeout(() => {
      if (!active || !root.isConnected) return;
      let fresh;
      try {
        fresh = analyze(root);
      } catch {
        return;
      }
      if (!fresh) return;
      if (fresh.password || fresh.hasCaptcha || fresh.formControls > 0) return;
      if (count >= 2) hideRoot(root, fresh);
      else scheduleScan(0);
    }, 600);
  }

  function scan() {
    if (!active || !IS_TOP || !document.body) return;
    const now = Date.now();
    if (now - lastScanAt < 80) {
      scheduleScan(80);
      return;
    }
    lastScanAt = now;
    if (document.visibilityState === 'hidden') return;

    const candidates = new Set();
    try {
      for (const el of document.querySelectorAll(CANDIDATE_SELECTOR)) {
        candidates.add(el);
        if (candidates.size >= 160) break;
      }
    } catch {
      // ignore
    }

    const points = [
      [window.innerWidth / 2, window.innerHeight / 2],
      [window.innerWidth * 0.1, window.innerHeight * 0.1],
      [window.innerWidth * 0.9, window.innerHeight * 0.1],
      [window.innerWidth * 0.1, window.innerHeight * 0.9],
      [window.innerWidth * 0.9, window.innerHeight * 0.9],
      [window.innerWidth / 2, 8],
      [8, window.innerHeight / 2]
    ];
    for (const [x, y] of points) {
      let el = null;
      try {
        el = document.elementFromPoint(x, y);
      } catch {
        el = null;
      }
      let node = el;
      for (let depth = 0; node && node !== document.body && node !== document.documentElement && depth < 14; depth += 1, node = node.parentElement) {
        if (candidates.size >= 240) break;
        candidates.add(node);
      }
    }

    const seenRoots = new Set();
    let cleaned = 0;
    let inspected = 0;

    for (const el of candidates) {
      inspected += 1;
      if (inspected > 220) break;
      if (!el.isConnected || typeof el.closest !== 'function') continue;
      try {
        if (el.closest('[data-pg-hidden="1"]')) continue;
      } catch {
        // ignore
      }

      let roots = [];
      try {
        roots = collectOverlayRoots(el).filter((root) => !seenRoots.has(root));
      } catch {
        roots = [];
      }

      for (const root of roots) {
        seenRoots.add(root);
        if (root === document.body || root === document.documentElement) continue;
        let info;
        try {
          info = analyze(root);
        } catch {
          info = null;
        }
        if (!info) continue;

        if (info.close) {
          if (!shouldDismiss(info)) continue;
          handleClose(root, info);
          cleaned += 1;
          break;
        }

        if (canForceRemove(info)) {
          hideRoot(root, info);
          report('overlay');
          cleaned += 1;
          break;
        }
      }

      if (cleaned >= 3) break;
    }

    if (cleaned > 0) scheduleScan(700);
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.__pg !== CHANNEL || data.type !== 'blocked-popup') return;
    report('popup');
  });

  try {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local' || !changes.settings) return;
      loadSettings(() => {
        if (IS_TOP) {
          applySettings();
        } else {
          refreshChildContext(applySettings);
        }
      });
    });
  } catch {
    // ignore
  }

  try {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message !== 'object' || message.type !== 'PG_SCAN') return undefined;
      if (IS_TOP) {
        if (active) scheduleScan(0);
        sendResponse({ ok: true, active });
      }
      return undefined;
    });
  } catch {
    // ignore
  }

  if (IS_TOP) {
    loadSettings(applySettings);
  } else {
    loadSettings(() => refreshChildContext(applySettings));
  }
})();
