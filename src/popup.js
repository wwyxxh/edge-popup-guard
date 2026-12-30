'use strict';

const DEFAULTS = {
  enabled: true,
  whitelist: [],
  autoCloseOverlays: true,
  blockWindowOpen: true,
  aggressive: false
};

const els = {
  enabled: document.getElementById('enabled'),
  statusDot: document.getElementById('statusDot'),
  statusText: document.getElementById('statusText'),
  siteCard: document.getElementById('siteCard'),
  siteBadge: document.getElementById('siteBadge'),
  siteHost: document.getElementById('siteHost'),
  whitelistBtn: document.getElementById('whitelistBtn'),
  siteHint: document.getElementById('siteHint'),
  overlays: document.getElementById('overlays'),
  windowOpen: document.getElementById('windowOpen'),
  aggressive: document.getElementById('aggressive'),
  statOverlays: document.getElementById('statOverlays'),
  statPopups: document.getElementById('statPopups'),
  statTotal: document.getElementById('statTotal'),
  rescan: document.getElementById('rescan'),
  version: document.getElementById('version'),
  toast: document.getElementById('toast')
};

let settings = { ...DEFAULTS };
let currentHost = '';
let supported = false;
let activeTab = null;
let stats = normalizeStats(null);
let toastTimer = null;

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

function hostMatches(host, entry) {
  const target = normalizeHost(host);
  const item = normalizeHost(entry);
  return !!target && !!item && (target === item || target.endsWith(`.${item}`));
}

function isHostWhitelisted(host, list) {
  return (Array.isArray(list) ? list : []).some((entry) => hostMatches(host, entry));
}

function todayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toCount(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return 0;
  return Math.min(99999, Math.floor(number));
}

function normalizeStats(raw) {
  const today = todayKey();
  if (!raw || raw.date !== today) {
    return { date: today, overlays: 0, popups: 0 };
  }
  return {
    date: today,
    overlays: toCount(raw.overlays),
    popups: toCount(raw.popups)
  };
}

function isSupportedUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function setSwitch(el, checked) {
  el.setAttribute('aria-checked', checked ? 'true' : 'false');
}

function formatCount(value) {
  return value > 9999 ? '9999+' : String(value);
}

function showToast(text, isError = false) {
  els.toast.textContent = text;
  els.toast.classList.toggle('error', !!isError);
  els.toast.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.remove('show');
  }, 2200);
}

function renderStats() {
  const overlays = stats.overlays || 0;
  const popups = stats.popups || 0;
  els.statOverlays.textContent = formatCount(overlays);
  els.statPopups.textContent = formatCount(popups);
  els.statTotal.textContent = formatCount(overlays + popups);
}

function render() {
  const masterOn = settings.enabled !== false;
  const whitelisted = supported && isHostWhitelisted(currentHost, settings.whitelist);

  setSwitch(els.enabled, masterOn);
  setSwitch(els.overlays, settings.autoCloseOverlays !== false);
  setSwitch(els.windowOpen, settings.blockWindowOpen !== false);
  setSwitch(els.aggressive, settings.aggressive === true);

  els.overlays.disabled = !masterOn;
  els.windowOpen.disabled = !masterOn;
  els.aggressive.disabled = !masterOn;
  els.whitelistBtn.disabled = !masterOn || !supported;

  if (!masterOn) {
    els.statusText.textContent = '防护已暂停';
    els.statusDot.className = 'dot off';
  } else if (whitelisted) {
    els.statusText.textContent = '本站已放行';
    els.statusDot.className = 'dot paused';
  } else {
    els.statusText.textContent = '防护已开启';
    els.statusDot.className = 'dot on';
  }

  els.siteCard.classList.toggle('is-whitelisted', whitelisted);
  els.siteHost.textContent = supported ? currentHost : '当前页面不可用';
  els.siteHost.title = supported ? currentHost : '';

  if (!supported) {
    els.siteBadge.textContent = 'N/A';
    els.siteBadge.className = 'site-badge na';
  } else if (!masterOn) {
    els.siteBadge.textContent = '已暂停';
    els.siteBadge.className = 'site-badge paused';
  } else if (whitelisted) {
    els.siteBadge.textContent = '已放行';
    els.siteBadge.className = 'site-badge paused';
  } else {
    els.siteBadge.textContent = '受保护';
    els.siteBadge.className = 'site-badge';
  }

  els.whitelistBtn.textContent = whitelisted ? '恢复本站防护' : '暂停本站防护';
  els.whitelistBtn.classList.toggle('restore', whitelisted);

  if (!supported) {
    els.siteHint.textContent = '浏览器内置页、扩展商店等页面无法注入脚本，请打开普通网页。';
  } else if (!masterOn) {
    els.siteHint.textContent = '防护已暂停，开启总开关后可调整本站设置。';
  } else if (whitelisted) {
    els.siteHint.textContent = '本站不清理弹窗、不拦截新窗口，广告网络拦截也同步放行。';
  } else {
    els.siteHint.textContent = '自动清理页面弹窗、遮罩与脚本新窗口。';
  }

  els.rescan.disabled = !masterOn || !supported || whitelisted;
  els.rescan.title = els.rescan.disabled
    ? (supported ? '当前设置下无需扫描' : '当前页面不支持扫描')
    : '重新扫描当前页面的弹窗与遮罩';

  renderStats();
}

async function updateSettings(patch) {
  settings = { ...settings, ...patch };
  render();
  try {
    await chrome.storage.local.set({ settings });
  } catch {
    showToast('保存设置失败，请重试', true);
  }
}

function handleWhitelistClick() {
  if (!supported) return;
  const masterOn = settings.enabled !== false;
  if (!masterOn) return;

  const whitelisted = isHostWhitelisted(currentHost, settings.whitelist);
  const existing = Array.isArray(settings.whitelist) ? settings.whitelist : [];
  if (whitelisted) {
    const next = existing.filter((entry) => !hostMatches(currentHost, entry));
    updateSettings({ whitelist: next });
    showToast('已恢复本站防护');
  } else {
    const next = [...new Set([...existing.map(normalizeHost).filter(Boolean), currentHost])];
    updateSettings({ whitelist: next });
    showToast('已暂停本站防护');
  }
}

function handleRescan() {
  if (!activeTab || typeof activeTab.id !== 'number') {
    showToast('当前页面不可用', true);
    return;
  }
  try {
    chrome.tabs.sendMessage(activeTab.id, { type: 'PG_SCAN' }, (response) => {
      const error = chrome.runtime.lastError;
      if (error || !response || !response.ok) {
        showToast('页面尚未就绪，请刷新后重试', true);
        return;
      }
      if (!response.active) {
        showToast('当前页面未开启自动清理', true);
        return;
      }
      showToast('已重新扫描当前页面');
    });
  } catch {
    showToast('页面尚未就绪，请刷新后重试', true);
  }
}

function bindEvents() {
  els.enabled.addEventListener('click', () => {
    updateSettings({ enabled: settings.enabled === false });
  });
  els.overlays.addEventListener('click', () => {
    updateSettings({ autoCloseOverlays: settings.autoCloseOverlays === false });
  });
  els.windowOpen.addEventListener('click', () => {
    updateSettings({ blockWindowOpen: settings.blockWindowOpen === false });
  });
  els.aggressive.addEventListener('click', () => {
    updateSettings({ aggressive: settings.aggressive !== true });
  });
  els.whitelistBtn.addEventListener('click', handleWhitelistClick);
  els.rescan.addEventListener('click', handleRescan);
}

function onStorageChanged(changes, areaName) {
  if (areaName !== 'local') return;
  if (changes.settings) {
    settings = { ...DEFAULTS, ...(changes.settings.newValue || {}) };
    render();
  }
  if (changes.stats) {
    stats = normalizeStats(changes.stats.newValue);
    renderStats();
  }
}

async function init() {
  els.version.textContent = `v${chrome.runtime.getManifest().version}`;

  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTab = tabs && tabs[0] ? tabs[0] : null;
  } catch {
    activeTab = null;
  }

  const tabUrl = activeTab ? (activeTab.url || activeTab.pendingUrl || '') : '';
  if (tabUrl && isSupportedUrl(tabUrl)) {
    try {
      currentHost = normalizeHost(new URL(tabUrl).hostname);
      supported = !!currentHost;
    } catch {
      supported = false;
    }
  }

  let data = null;
  try {
    data = await chrome.storage.local.get({ settings: DEFAULTS, stats: null });
  } catch {
    data = null;
  }

  settings = { ...DEFAULTS, ...((data && data.settings) || {}) };
  stats = normalizeStats(data && data.stats);

  bindEvents();
  render();
  chrome.storage.onChanged.addListener(onStorageChanged);
}

init().catch((error) => {
  console.error('[净窗] 初始化失败：', error);
  showToast('初始化失败，请重新打开扩展', true);
});
