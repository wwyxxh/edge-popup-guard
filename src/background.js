'use strict';

const DEFAULTS = Object.freeze({
  enabled: true,
  whitelist: [],
  autoCloseOverlays: true,
  blockWindowOpen: true,
  aggressive: false
});

const WHITELIST_RULE_BASE = 100000;
let statsQueue = Promise.resolve();

function todayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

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

function isValidRuleHost(host) {
  if (!host || host.startsWith('[') || host.length > 253) return false;
  return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/i.test(host);
}

async function getSettings() {
  try {
    const data = await chrome.storage.local.get({ settings: DEFAULTS });
    return { ...DEFAULTS, ...(data.settings || {}) };
  } catch {
    return { ...DEFAULTS };
  }
}

async function getStats() {
  try {
    const data = await chrome.storage.local.get({ stats: null });
    return normalizeStats(data.stats);
  } catch {
    return normalizeStats(null);
  }
}

async function ensureDefaults() {
  try {
    const data = await chrome.storage.local.get(['settings', 'stats']);
    const patch = {};
    if (!data.settings || typeof data.settings !== 'object') {
      patch.settings = { ...DEFAULTS };
    }
    if (!data.stats || typeof data.stats !== 'object') {
      patch.stats = { date: todayKey(), overlays: 0, popups: 0 };
    }
    if (Object.keys(patch).length) {
      await chrome.storage.local.set(patch);
    }
  } catch (error) {
    console.warn('[净窗] 初始化设置失败：', error);
  }
}

async function syncWhitelistRules() {
  try {
    const settings = await getSettings();
    const hosts = [...new Set(
      (Array.isArray(settings.whitelist) ? settings.whitelist : [])
        .map(normalizeHost)
        .filter(isValidRuleHost)
    )].sort();

    const existing = await chrome.declarativeNetRequest.getDynamicRules();
    const removeRuleIds = existing
      .filter((rule) => rule.id >= WHITELIST_RULE_BASE)
      .map((rule) => rule.id);

    const addRules = hosts.map((host, index) => ({
      id: WHITELIST_RULE_BASE + index,
      priority: 1000,
      action: { type: 'allowAllRequests' },
      condition: {
        urlFilter: `||${host}^`,
        resourceTypes: ['main_frame', 'sub_frame']
      }
    }));

    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
  } catch (error) {
    console.warn('[净窗] 更新白名单规则失败：', error);
  }
}

async function refreshBadge() {
  try {
    const [settings, stats] = await Promise.all([getSettings(), getStats()]);
    const total = stats.overlays + stats.popups;
    let text = '';
    let color = '#0f766e';

    if (settings.enabled === false) {
      text = 'OFF';
      color = '#64748b';
    } else if (total > 0) {
      text = total > 99 ? '99+' : String(total);
    }

    await chrome.action.setBadgeBackgroundColor({ color });
    await chrome.action.setBadgeText({ text });
    try {
      if (typeof chrome.action.setBadgeTextColor === 'function') {
        await chrome.action.setBadgeTextColor({ color: '#ffffff' });
      }
    } catch {
      // 旧版 Chromium 不支持修改角标文字色，忽略即可
    }

    const title = settings.enabled === false
      ? '净窗：防护已暂停'
      : `净窗：今日已处理 ${total} 次`;
    await chrome.action.setTitle({ title });
  } catch (error) {
    console.warn('[净窗] 更新图标状态失败：', error);
  }
}

function recordEvent(field) {
  statsQueue = statsQueue.then(async () => {
    const settings = await getSettings();
    if (settings.enabled === false) return;

    const data = await chrome.storage.local.get({ stats: null });
    const stats = normalizeStats(data.stats);
    if (field === 'popups' || field === 'overlays') {
      stats[field] = Math.min(99999, stats[field] + 1);
    }
    await chrome.storage.local.set({ stats });
    await refreshBadge();
  }).catch((error) => {
    console.warn('[净窗] 更新统计失败：', error);
  });
  return statsQueue;
}

async function bootstrap() {
  await ensureDefaults();
  await syncWhitelistRules();
  await refreshBadge();
}

chrome.runtime.onInstalled.addListener(() => {
  bootstrap();
});

chrome.runtime.onStartup.addListener(() => {
  bootstrap();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local' || !changes.settings) return;
  syncWhitelistRules();
  refreshBadge();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== 'object') return undefined;

  if (message.type === 'PG_GET_CONTEXT') {
    getSettings().then((settings) => {
      let url = '';
      try {
        url = (sender.tab && sender.tab.url) || sender.url || '';
      } catch {
        url = '';
      }
      let host = '';
      try {
        host = new URL(url).hostname;
      } catch {
        host = '';
      }
      sendResponse({
        host: normalizeHost(host),
        whitelisted: isHostWhitelisted(host, settings.whitelist),
        enabled: settings.enabled !== false
      });
    }).catch(() => {
      sendResponse({ host: '', whitelisted: false, enabled: true });
    });
    return true;
  }

  if (message.type === 'PG_EVENT') {
    recordEvent(message.kind === 'popup' ? 'popups' : 'overlays');
    return undefined;
  }

  return undefined;
});
