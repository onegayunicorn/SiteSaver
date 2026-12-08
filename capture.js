const DB_NAME = 'sitesaver-capture-archives';
const STORE_NAME = 'archives';
const MAX_PAGES = 15;
const PAGE_BYTES = 800000;
const TOTAL_BYTES = 6000000;
const memoryArchives = new Map();

const openArchiveDb = () => new Promise((resolve, reject) => {
  if (!window.indexedDB) return reject(new Error('Browser storage is unavailable.'));
  const request = indexedDB.open(DB_NAME, 1);
  request.onupgradeneeded = () => {
    if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME);
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error || new Error('Could not open archive storage.'));
});
const archiveDb = openArchiveDb().catch(() => null);
const saveArchive = async (id, html) => {
  const db = await archiveDb;
  if (!db) { memoryArchives.set(id, html); return; }
  try {
    await new Promise((resolve, reject) => {
      const request = db.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).put(html, id);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error || new Error('Could not save the archive.'));
    });
  } catch (error) { memoryArchives.set(id, html); }
};
const getArchive = async (id) => {
  if (memoryArchives.has(id)) return memoryArchives.get(id);
  const db = await archiveDb;
  if (!db) return null;
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(id);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error || new Error('Could not open this archive.'));
  });
};
const safeHtml = (value) => String(value || '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const blockedHost = (host) => {
  const name = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (name === 'localhost' || name.endsWith('.localhost') || name.endsWith('.local') || name === '::1' || name.startsWith('fc') || name.startsWith('fd') || name.startsWith('fe80:')) return true;
  const parts = name.split('.').map(Number);
  return parts.length === 4 && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255) &&
    (parts[0] === 0 || parts[0] === 10 || parts[0] === 127 || parts[0] >= 224 || (parts[0] === 169 && parts[1] === 254) || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) || (parts[0] === 192 && parts[1] === 168));
};
const pageTitle = (doc, url) => (doc.title || new URL(url).hostname).trim().slice(0, 180);
const pageText = (doc) => {
  doc.querySelectorAll('script,style,noscript,svg,canvas,iframe,form,nav,footer,header,aside,[hidden],[aria-hidden="true"]').forEach((node) => node.remove());
  const root = doc.querySelector('main,article,[role="main"]') || doc.body;
  return (root?.innerText || root?.textContent || '').replace(/[\t\f\v ]+/g, ' ').replace(/\n\s*\n\s*\n/g, '\n\n').trim().slice(0, 100000);
};
const linksFrom = (doc, base, origin) => Array.from(doc.querySelectorAll('a[href]')).map((link) => {
  try {
    const url = new URL(link.href, base);
    url.hash = '';
    return url.origin === origin && ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch (error) { return ''; }
}).filter(Boolean);
const makeOfflineHtml = (pages) => {
  const nav = pages.map((page, index) => `<a href="#page-${index + 1}">${safeHtml(page.title)}</a>`).join('\n');
  const sections = pages.map((page, index) => `<article id="page-${index + 1}"><p class="source">${safeHtml(page.url)}</p><h2>${safeHtml(page.title)}</h2><pre>${safeHtml(page.text || 'No readable page text was found.')}</pre></article>`).join('\n');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SiteSaver offline archive</title><style>body{margin:0;background:#f6f7fb;color:#1d2940;font:16px/1.65 system-ui,sans-serif}header{position:sticky;top:0;background:#fff;border-bottom:1px solid #e4e7ef;padding:14px max(20px,calc((100% - 900px)/2));z-index:1}header strong{display:block;color:#5142d8;font-size:13px;letter-spacing:.08em;text-transform:uppercase}nav{display:flex;gap:12px;overflow:auto;margin-top:8px}nav a{white-space:nowrap;color:#5142d8}main{max-width:900px;margin:28px auto;padding:0 20px}article{background:#fff;border:1px solid #e4e7ef;border-radius:14px;padding:24px;margin:0 0 20px;scroll-margin-top:120px}h2{font-size:24px;line-height:1.25}.source{color:#64708a;font-size:12px;overflow-wrap:anywhere}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;margin:20px 0 0}@media(max-width:600px){article{padding:17px}h2{font-size:20px}}</style><header><strong>SiteSaver · Offline archive</strong><nav>${nav}</nav></header><main>${sections}</main></html>`;
};
const fetchPage = async (url, origin, timeout, t) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, { credentials: 'omit', redirect: 'follow', signal: controller.signal });
    const finalUrl = new URL(response.url || url);
    if (!response.ok) throw new Error(`The site returned HTTP ${response.status}.`);
    if (finalUrl.origin !== origin) throw new Error('The site redirected away from its original address.');
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType && !/text\/html|application\/xhtml\+xml|text\/plain/.test(contentType)) throw new Error(t('capture.notHtml'));
    const declared = Number(response.headers.get('content-length') || 0);
    if (declared > PAGE_BYTES) throw new Error('A page exceeded the 800 KB capture limit.');
    const html = await response.text();
    if (new Blob([html]).size > PAGE_BYTES) throw new Error('A page exceeded the 800 KB capture limit.');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return { url: finalUrl.href, title: pageTitle(doc, finalUrl.href), text: pageText(doc), links: linksFrom(doc, finalUrl.href, origin) };
  } finally { clearTimeout(timer); }
};

export function initCapture({ t, onCaptured }) {
  const form = document.getElementById('downloadForm');
  const notice = document.getElementById('formNotice');
  const button = document.getElementById('downloadSubmit');
  const label = document.getElementById('downloadSubmitLabel');
  const progress = document.getElementById('downloadProgress');
  const activeDownloads = new Map();
  const setNotice = (message, error = false) => {
    notice.textContent = message;
    notice.className = error ? 'form-notice error' : 'form-notice';
    notice.hidden = false;
  };
  const downloadSaved = async (id, suggestedName = '') => {
    try {
      const html = await getArchive(id);
      if (!html) throw new Error('This saved archive is no longer available in this browser.');
      const link = document.createElement('a');
      const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
      link.href = url;
      link.download = suggestedName || `sitesaver-archive-${id.slice(0, 8)}.html`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (error) { setNotice(t('capture.archiveMissing'), true); }
  };
  document.addEventListener('click', (event) => {
    const downloadButton = event.target.closest('[data-capture-download]');
    if (downloadButton) downloadSaved(downloadButton.dataset.captureDownload, downloadButton.dataset.captureName || '');
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    const raw = document.getElementById('siteUrl').value.trim();
    let start;
    try {
      start = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
      if (!['http:', 'https:'].includes(start.protocol) || start.username || start.password || !start.hostname.includes('.') || blockedHost(start.hostname)) throw new Error(t('capture.invalidAddress'));
    } catch (error) { setNotice(error.message || t('capture.invalidAddress'), true); return; }
    const maxRequested = Math.min(MAX_PAGES, Math.max(1, Number(document.getElementById('maxPages').value) || 1));
    const depth = Math.min(5, Math.max(1, Number(document.getElementById('crawlDepth').value) || 1));
    const timeout = Math.min(60000, Math.max(3000, Number(document.getElementById('settingTimeout')?.value || 20000)));
    const delay = Math.min(5000, Math.max(0, Number(document.getElementById('requestDelay').value) || 0));
    const id = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const pages = [];
    const queue = [{ url: start.href, depth: 1 }];
    const seen = new Set();
    const totalCap = TOTAL_BYTES;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    try {
      while (queue.length && pages.length < maxRequested) {
        const next = queue.shift();
        if (!next || seen.has(next.url)) continue;
        seen.add(next.url);
        label.hidden = true;
        progress.hidden = false;
        progress.textContent = t('capture.progress', { current: pages.length + 1, max: maxRequested });
        try {
          const page = await fetchPage(next.url, start.origin, timeout, t);
          pages.push(page);
          const collected = pages.reduce((sum, item) => sum + item.text.length, 0);
          if (collected > totalCap) throw new Error(t('capture.archiveLimit'));
          if (next.depth < depth && pages.length + queue.length < maxRequested) {
            page.links.forEach((url) => { if (!seen.has(url) && queue.length + pages.length < maxRequested) queue.push({ url, depth: next.depth + 1 }); });
          }
          if (delay && queue.length && pages.length < maxRequested) await new Promise((resolve) => setTimeout(resolve, delay));
        } catch (error) {
          if (!pages.length) throw error;
        }
      }
      if (!pages.length) throw new Error(t('capture.noPages'));
      const archive = makeOfflineHtml(pages);
      if (new Blob([archive]).size > totalCap) throw new Error(t('capture.archiveLimit'));
      await saveArchive(id, archive);
      const record = { id, url: start.href, pages: pages.length, depth: String(depth), assets: [], status: 'completed', created: new Date().toISOString(), completedAt: new Date().toISOString(), archiveId: id };
      await onCaptured(record);
      const title = `sitesaver-${start.hostname.replace(/[^a-z0-9.-]/gi, '-')}-offline.html`;
      setNotice(t('capture.completed', { count: pages.length }));
      const download = document.createElement('button');
      download.type = 'button';
      download.className = 'secondary-button capture-result-download';
      download.textContent = t('capture.downloadArchive');
      download.addEventListener('click', () => downloadSaved(id, title));
      notice.append(document.createTextNode(' '), download);
    } catch (error) {
      setNotice(error.name === 'AbortError' ? t('capture.timeout') : error.message || t('capture.failed'), true);
    } finally {
      button.disabled = false;
      button.removeAttribute('aria-busy');
      label.hidden = false;
      progress.hidden = true;
      progress.textContent = '';
    }
  });
  return { downloadSaved, get activeCount() { return activeDownloads.size; } };
}
