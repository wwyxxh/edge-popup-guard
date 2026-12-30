import assert from 'node:assert/strict';

const CDP_BASE = process.env.PG_CDP || 'http://127.0.0.1:9334';
const PAGE_URL_PART = process.env.PG_DEMO_PAGE || '127.0.0.1:8765/popup-demo.html';
let EXT_ID = process.env.PG_EXT_ID || '';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function discoverExtId(list) {
  for (const target of list) {
    const match = /^chrome-extension:\/\/([^/]+)\/(?:src\/background\.js|src\/popup\.html)$/.exec(target.url || '');
    if (match) return match[1];
  }
  throw new Error('无法自动识别扩展 ID，请先设置环境变量 PG_EXT_ID');
}

class CDP {
  constructor(url, label) {
    this.url = url;
    this.label = label;
    this.id = 0;
    this.pending = new Map();
    this.ws = null;
  }

  async open() {
    this.ws = new WebSocket(this.url);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', () => reject(new Error(`${this.label}: websocket error`)), { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const entry = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) entry.reject(new Error(`${this.label}: ${JSON.stringify(message.error)}`));
        else entry.resolve(message.result);
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true
    });
    if (result.exceptionDetails) {
      throw new Error(`${this.label}: ${JSON.stringify(result.exceptionDetails.exception?.description || result.exceptionDetails)}`);
    }
    return result.result.value;
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

async function listTargets() {
  return (await fetch(`${CDP_BASE}/json/list`)).json();
}

async function waitFor(fn, { timeout = 5000, interval = 150, label = 'condition' } = {}) {
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < timeout) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(interval);
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
}

const results = [];
function check(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (error) {
    results.push({ name, ok: false });
    console.log(`FAIL  ${name}\n      ${error.message}`);
  }
}

const targets = await listTargets();
if (!EXT_ID) EXT_ID = discoverExtId(targets);
const pageTarget = targets.find((target) => target.type === 'page' && target.url.includes(PAGE_URL_PART));
assert(pageTarget, 'demo page target not found');

const version = await (await fetch(`${CDP_BASE}/json/version`)).json();
const browser = new CDP(version.webSocketDebuggerUrl, 'browser');
const page = new CDP(pageTarget.webSocketDebuggerUrl, 'page');
await browser.open();
await page.open();

// Open an extension page for privileged API calls (storage / DNR), independent of
// the MV3 service worker's idle lifetime.
const { targetId: extTargetId } = await browser.send('Target.createTarget', {
  url: `chrome-extension://${EXT_ID}/src/popup.html`
});
const extTarget = await waitFor(async () => {
  const list = await listTargets();
  return list.find((target) => target.id === extTargetId);
}, { label: 'extension page target' });
const ext = new CDP(extTarget.webSocketDebuggerUrl, 'extension-page');
await ext.open();
await sleep(700);

// Bring the demo tab back to the foreground: content.js skips scans on hidden tabs.
await browser.send('Target.activateTarget', { targetId: pageTarget.id });
await page.send('Page.bringToFront');
await sleep(400);

async function pageState() {
  return page.eval(`(() => {
    const auto = document.getElementById('auto-overlay');
    const noDismiss = document.getElementById('no-dismiss-overlay');
    return {
      visibility: document.visibilityState,
      autoHidden: auto.hidden,
      autoDisplay: getComputedStyle(auto).display,
      noDismissHidden: noDismiss.hidden,
      noDismissDisplay: getComputedStyle(noDismiss).display,
      noDismissHiddenFlag: noDismiss.getAttribute('data-pg-hidden'),
      overlayResult: document.getElementById('overlay-result').textContent,
      openResult: document.getElementById('open-result').textContent,
      log: [...document.querySelectorAll('#log li')].map((li) => li.textContent)
    };
  })()`);
}

function countLog(state, needle) {
  return state.log.filter((line) => line.includes(needle)).length;
}

async function setSettings(patch) {
  await ext.eval(`(async () => {
    const defaults = { enabled: true, whitelist: [], autoCloseOverlays: true, blockWindowOpen: true, aggressive: false };
    const data = await chrome.storage.local.get({ settings: defaults });
    await chrome.storage.local.set({ settings: { ...defaults, ...(data.settings || {}), ...${JSON.stringify(patch)} } });
    return true;
  })()`);
}

async function getSettings() {
  return ext.eval(`(async () => (await chrome.storage.local.get({ settings: null })).settings)()`);
}

async function getStats() {
  return ext.eval(`(async () => (await chrome.storage.local.get({ stats: null })).stats)()`);
}

async function getDynamicRules() {
  return ext.eval(`(async () => await chrome.declarativeNetRequest.getDynamicRules())()`);
}

async function clickButton(id) {
  return page.eval(`(() => { document.getElementById(${JSON.stringify(id)}).click(); return true; })()`);
}

async function closeTarget(targetId) {
  try {
    await browser.send('Target.closeTarget', { targetId });
  } catch {
    // ignore
  }
}

async function refocusPage() {
  await browser.send('Target.activateTarget', { targetId: pageTarget.id });
  await page.send('Page.bringToFront');
  await sleep(250);
}

try {
  // Reset state from any earlier manual testing.
  await setSettings({ enabled: true, whitelist: [], autoCloseOverlays: true, blockWindowOpen: true, aggressive: false });
  await page.send('Page.reload', { ignoreCache: true });
  await waitFor(async () => page.eval(`document.readyState === 'complete' && !!document.getElementById('log')`), {
    label: 'demo page reload'
  });
  await refocusPage();
  await sleep(2700);

  // 1. Initial auto overlay should already have been auto-closed by the extension.
  let state = await pageState();
  check('初始广告弹窗已由扩展自动点击关闭', () => {
    assert.equal(state.visibility, 'visible');
    assert.equal(state.autoHidden, true);
    assert.ok(countLog(state, '扩展自动点击了关闭按钮') >= 1, state.log.join('\n'));
  });

  // 2. Re-trigger overlay and wait for auto close.
  const beforeAuto = countLog(state, '扩展自动点击了关闭按钮');
  await clickButton('btn-auto');
  await waitFor(async () => {
    const s = await pageState();
    return s.autoHidden && countLog(s, '扩展自动点击了关闭按钮') > beforeAuto;
  }, { label: 'auto overlay re-close' });
  state = await pageState();
  check('重新触发的带关闭按钮弹窗会自动关闭', () => {
    assert.equal(state.autoHidden, true);
    assert.ok(countLog(state, '扩展自动点击了关闭按钮') > beforeAuto);
  });

  // 3. No-close fullscreen ad should be force hidden.
  await clickButton('btn-no-close');
  await waitFor(async () => {
    const s = await pageState();
    return s.noDismissDisplay === 'none';
  }, { label: 'no-close overlay hidden' });
  state = await pageState();
  check('无关闭按钮的全屏广告被直接隐藏', () => {
    assert.equal(state.noDismissDisplay, 'none');
    assert.equal(state.noDismissHiddenFlag, '1');
  });

  // 4. window.open ad popup should be blocked and return null.
  const targetsBefore = (await listTargets()).filter((t) => t.type === 'page' && t.url.includes('127.0.0.')).length;
  await clickButton('btn-open-ad');
  await waitFor(async () => {
    const s = await pageState();
    return s.openResult.includes('已被拦截');
  }, { label: 'window.open blocked' });
  await sleep(500);
  const targetsAfter = (await listTargets()).filter((t) => t.type === 'page' && t.url.includes('127.0.0.')).length;
  state = await pageState();
  check('脚本新窗口被拦截并返回 null', () => {
    assert.equal(state.openResult, 'null（已被拦截）');
    assert.equal(targetsAfter, targetsBefore, 'no new tab should be opened');
  });

  // 5. DNR ruleset loaded and stats were recorded.
  const enabledRulesets = await ext.eval(`(async () => await chrome.declarativeNetRequest.getEnabledRulesets())()`);
  const stats = await getStats();
  check('广告网络规则集已启用', () => {
    assert.ok(enabledRulesets.includes('ad_rules'), JSON.stringify(enabledRulesets));
  });
  check('今日统计已累计弹窗与新窗口拦截次数', () => {
    assert.ok(stats, 'stats missing');
    assert.ok(stats.overlays >= 2, JSON.stringify(stats));
    assert.ok(stats.popups >= 1, JSON.stringify(stats));
  });

  // 6. Add site to whitelist -> dynamic allowAllRequests rule + protection paused.
  await setSettings({ whitelist: ['127.0.0.1'] });
  await waitFor(async () => {
    const rules = await getDynamicRules();
    return rules.some((rule) => rule.action.type === 'allowAllRequests' && rule.condition.urlFilter === '||127.0.0.1^');
  }, { label: 'whitelist dynamic rule', timeout: 6000 });
  await sleep(600);
  const rules = await getDynamicRules();
  check('白名单会生成 allowAllRequests 动态规则', () => {
    const rule = rules.find((item) => item.action.type === 'allowAllRequests');
    assert.ok(rule, JSON.stringify(rules));
    assert.equal(rule.priority, 1000);
    assert.equal(rule.condition.urlFilter, '||127.0.0.1^');
    assert.deepEqual(rule.condition.resourceTypes, ['main_frame', 'sub_frame']);
  });

  // 7. Whitelisted site: overlays stay and window.open succeeds.
  await clickButton('btn-auto');
  await sleep(2300);
  state = await pageState();
  check('暂停本站后广告弹窗不再自动关闭', () => {
    assert.equal(state.visibility, 'visible');
    assert.equal(state.autoHidden, false, 'overlay should remain visible');
    assert.notEqual(state.autoDisplay, 'none');
  });

  await clickButton('btn-open-ad');
  await waitFor(async () => {
    const s = await pageState();
    return s.openResult.includes('未被拦截');
  }, { label: 'window.open allowed by whitelist', timeout: 6000 });
  const popupTarget = await waitFor(async () => {
    const list = await listTargets();
    return list.find((t) => t.type === 'page' && t.url.includes('127.0.0.2:8765/popup-demo.html'));
  }, { label: 'new tab from whitelisted site', timeout: 6000 });
  state = await pageState();
  check('暂停本站后 window.open 新窗口被放行', () => {
    assert.equal(state.openResult, '已打开新窗口（未被拦截）');
    assert.ok(popupTarget, 'expected new tab target');
  });

  if (popupTarget) await closeTarget(popupTarget.id);
  await refocusPage();

  // 8. Remove whitelist -> dynamic rules removed; visible overlay should be cleaned again.
  await setSettings({ whitelist: [] });
  await waitFor(async () => (await getDynamicRules()).length === 0, { label: 'dynamic rules cleared', timeout: 6000 });
  await waitFor(async () => {
    const s = await pageState();
    return s.autoHidden === true;
  }, { label: 'overlay cleaned after whitelist removed', timeout: 5000 });
  const rulesAfterReset = await getDynamicRules();
  state = await pageState();
  check('恢复本站后白名单规则被清理，弹窗重新自动关闭', () => {
    assert.equal(rulesAfterReset.length, 0);
    assert.equal(state.autoHidden, true);
  });

  // 9. Master switch off -> protection paused; overlay stays until re-enabled.
  await page.eval(`(() => {
    const el = document.getElementById('no-dismiss-overlay');
    el.style.removeProperty('display');
    el.removeAttribute('data-pg-hidden');
    el.hidden = true;
    return true;
  })()`);
  await setSettings({ enabled: false });
  await sleep(700);
  await clickButton('btn-no-close');
  await sleep(2000);
  state = await pageState();
  check('总开关关闭后不再自动隐藏广告遮罩', () => {
    assert.equal(state.noDismissHidden, false);
    assert.notEqual(state.noDismissDisplay, 'none');
  });
  await setSettings({ enabled: true });
  await waitFor(async () => {
    const s = await pageState();
    return s.noDismissDisplay === 'none';
  }, { label: 'overlay hidden after re-enable', timeout: 5000 });
  state = await pageState();
  check('重新开启总开关后继续隐藏广告遮罩', () => {
    assert.equal(state.noDismissDisplay, 'none');
  });

  // 10. Toggle individual feature off -> window.open allowed.
  await setSettings({ blockWindowOpen: false });
  await sleep(600);
  await clickButton('btn-open-ad');
  await waitFor(async () => {
    const s = await pageState();
    return s.openResult.includes('未被拦截');
  }, { label: 'window.open allowed when feature off', timeout: 6000 });
  const popupTarget2 = await waitFor(async () => {
    const list = await listTargets();
    return list.find((t) => t.type === 'page' && t.url.includes('127.0.0.2:8765/popup-demo.html'));
  }, { label: 'second popup target', timeout: 6000 });
  check('关闭“拦截脚本新窗口”后 window.open 放行', () => {
    assert.ok(popupTarget2, 'expected new tab target');
  });
  if (popupTarget2) await closeTarget(popupTarget2.id);
  await refocusPage();

  // Restore defaults for the user's next manual test.
  await setSettings({ enabled: true, whitelist: [], autoCloseOverlays: true, blockWindowOpen: true, aggressive: false });
  await sleep(500);
  const finalSettings = await getSettings();
  check('测试结束恢复默认设置', () => {
    assert.deepEqual(finalSettings, {
      enabled: true,
      whitelist: [],
      autoCloseOverlays: true,
      blockWindowOpen: true,
      aggressive: false
    });
  });
} finally {
  await browser.send('Target.closeTarget', { targetId: extTargetId }).catch(() => {});
  ext.close();
  page.close();
  browser.close();
}

const failed = results.filter((item) => !item.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exitCode = 1;
