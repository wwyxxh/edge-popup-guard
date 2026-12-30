import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const PREVIEW_PATH = path.resolve(TESTS_DIR, '../docs/popup-preview.png');
const FALLBACK_PATH = path.resolve(TESTS_DIR, 'popup-fallback.png');
const BASE = process.env.PG_CDP || 'http://127.0.0.1:9334';
const DEMO_PAGE_PART = process.env.PG_DEMO_PAGE || '127.0.0.1:8765/popup-demo.html';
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
      this.ws.addEventListener('error', () => reject(new Error(`${this.label}: ws error`)), { once: true });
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
      throw new Error(`${this.label}: ${result.exceptionDetails.exception?.description || JSON.stringify(result.exceptionDetails)}`);
    }
    return result.result.value;
  }
  close() {
    try { this.ws.close(); } catch { /* ignore */ }
  }
}

const listTargets = async () => (await fetch(`${BASE}/json/list`)).json();

async function waitFor(fn, { timeout = 6000, interval = 150, label = 'condition' } = {}) {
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

async function main() {
  const targets = await listTargets();
  if (!EXT_ID) EXT_ID = discoverExtId(targets);
  const pageTarget = targets.find((t) => t.type === 'page' && t.url.includes(DEMO_PAGE_PART));
  if (!pageTarget) throw new Error('demo page target not found');

  const version = await (await fetch(`${BASE}/json/version`)).json();
  const browser = new CDP(version.webSocketDebuggerUrl, 'browser');
  await browser.open();

  // Open a privileged extension page for storage/DNR/openPopup calls.
  let extTarget = targets.find((t) => t.type === 'page' && t.url === `chrome-extension://${EXT_ID}/src/popup.html`);
  let createdExtTargetId = null;
  if (!extTarget) {
    const created = await browser.send('Target.createTarget', { url: `chrome-extension://${EXT_ID}/src/popup.html` });
    createdExtTargetId = created.targetId;
    extTarget = await waitFor(async () => {
      const list = await listTargets();
      return list.find((t) => t.id === created.targetId);
    }, { label: 'new extension page target' });
  }
  const ext = new CDP(extTarget.webSocketDebuggerUrl, 'ext');
  await ext.open();
  await sleep(700);

  // Reset settings and reload the demo page so a fresh content script is injected.
  await ext.eval(`(async () => {
    const defaults = { enabled: true, whitelist: [], autoCloseOverlays: true, blockWindowOpen: true, aggressive: false };
    await chrome.storage.local.set({ settings: defaults });
    return true;
  })()`);
  const page = new CDP(pageTarget.webSocketDebuggerUrl, 'page');
  await page.open();
  await browser.send('Target.activateTarget', { targetId: pageTarget.id });
  await page.send('Page.bringToFront');
  await page.send('Page.reload', { ignoreCache: true });
  await waitFor(async () => page.eval(`document.readyState === 'complete' && !!document.getElementById('log')`), {
    label: 'demo reload'
  });
  await page.send('Page.bringToFront');
  await sleep(2800);
  console.log('demo state:', JSON.stringify(await page.eval(`({
    overlayHidden: document.getElementById('auto-overlay').hidden,
    overlayResult: document.getElementById('overlay-result').textContent,
    log: [...document.querySelectorAll('#log li')].map((li) => li.textContent)
  })`)));

  // Open the real action popup; the demo tab is active at this moment.
  await page.send('Page.bringToFront');
  await sleep(200);
  const openResult = await ext.eval(`(async () => {
    try { await chrome.action.openPopup(); return { ok: true }; }
    catch (error) { return { ok: false, error: String(error) }; }
  })()`);
  console.log('openPopup:', JSON.stringify(openResult));

  const popupTarget = await waitFor(async () => {
    const list = await listTargets();
    return list.find((t) => t.id !== extTarget.id && t.type === 'page' && t.url === `chrome-extension://${EXT_ID}/src/popup.html`);
  }, { label: 'action popup target', timeout: 5000 }).catch(() => null);

  if (!popupTarget) {
    console.log('No action popup target was created; opening fallback preview.');
    const shot = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(FALLBACK_PATH, Buffer.from(shot.data, 'base64'));
    console.log('wrote', FALLBACK_PATH);
    if (createdExtTargetId) await browser.send('Target.closeTarget', { targetId: createdExtTargetId }).catch(() => {});
    ext.close();
    page.close();
    browser.close();
    return;
  }

  const popup = new CDP(popupTarget.webSocketDebuggerUrl, 'popup');
  await popup.open();
  await sleep(800);

  const before = await popup.eval(`(() => {
    const rect = (sel) => { const el = document.querySelector(sel); const r = el.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height) }; };
    return {
      title: document.title,
      width: innerWidth,
      height: innerHeight,
      bodyScrollHeight: document.body.scrollHeight,
      app: rect('.app'),
      actions: rect('.actions'),
      footer: rect('footer'),
      statusText: document.getElementById('statusText').textContent,
      siteHost: document.getElementById('siteHost').textContent,
      siteBadge: document.getElementById('siteBadge').textContent,
      whitelistLabel: document.getElementById('whitelistBtn').textContent,
      overlays: document.getElementById('statOverlays').textContent,
      popups: document.getElementById('statPopups').textContent,
      total: document.getElementById('statTotal').textContent,
      switches: [...document.querySelectorAll('.switch')].map((el) => el.getAttribute('aria-checked'))
    };
  })()`);
  console.log('popup before:', JSON.stringify(before, null, 2));

  if (before.siteHost === '127.0.0.1') {
    await popup.eval(`document.getElementById('whitelistBtn').click(); true`);
    await sleep(500);
    const afterAdd = await popup.eval(`({
      badge: document.getElementById('siteBadge').textContent,
      label: document.getElementById('whitelistBtn').textContent,
      hint: document.getElementById('siteHint').textContent
    })`);
    console.log('after whitelist click:', JSON.stringify(afterAdd));
    await popup.eval(`document.getElementById('whitelistBtn').click(); true`);
    await sleep(500);
    const afterRemove = await popup.eval(`({
      badge: document.getElementById('siteBadge').textContent,
      label: document.getElementById('whitelistBtn').textContent,
      hint: document.getElementById('siteHint').textContent
    })`);
    console.log('after restore click:', JSON.stringify(afterRemove));
  } else {
    console.log('popup did not bind to demo tab; skipping interaction test');
  }

  // Let the transient toast hide before taking the reference screenshot.
  await sleep(2500);

  // Default viewport screenshot, no out-of-viewport stitching.
  const shot = await popup.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(PREVIEW_PATH, Buffer.from(shot.data, 'base64'));
  console.log('wrote', PREVIEW_PATH);

  await browser.send('Target.closeTarget', { targetId: popupTarget.id }).catch(() => {});
  if (createdExtTargetId) await browser.send('Target.closeTarget', { targetId: createdExtTargetId }).catch(() => {});
  popup.close();
  ext.close();
  page.close();
  browser.close();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
