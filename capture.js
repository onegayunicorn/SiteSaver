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

export function initCapture({ t, onCaptured, read, write }) {
  const form = document.getElementById('downloadForm');
  const notice = document.getElementById('formNotice');
  const button = document.getElementById('downloadSubmit');
  const label = document.getElementById('downloadSubmitLabel');
  const progress = document.getElementById('downloadProgress');
  const RULES_KEY = 'sitesaver-capture-rules-v1';
  const includeInput = document.getElementById('captureIncludeRule');
  const excludeInput = document.getElementById('captureExcludeRule');
  const rulesStatus = document.getElementById('captureRulesStatus');
  const workbenchStatus = document.getElementById('captureWorkbenchStatus');
  const previewWrap = document.getElementById('capturePreviewWrap');
  const previewFrame = document.getElementById('capturePreviewFrame');
  let lastArchive = '';
  let lastPages = [];
  let rules = { include: '', exclude: '' };
  const safeReadRules = async () => {
    if (!read) return;
    try {
      const raw = await read(RULES_KEY);
      const saved = raw ? JSON.parse(raw) : {};
      rules = { include: String(saved.include || ''), exclude: String(saved.exclude || '') };
      if (includeInput) includeInput.value = rules.include;
      if (excludeInput) excludeInput.value = rules.exclude;
    } catch (error) { if (rulesStatus) rulesStatus.textContent = t('tools.rulesLoadError'); }
  };
  safeReadRules();
  document.getElementById('captureRulesForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const next = { include: includeInput.value.trim().slice(0, 180), exclude: excludeInput.value.trim().slice(0, 180) };
    rules = next;
    const saved = write ? await write(RULES_KEY, rules) : false;
    rulesStatus.textContent = saved ? t('tools.rulesSaved') : t('tools.rulesSaveError');
  });
  const setWorkbenchMessage = (message) => { if (workbenchStatus) workbenchStatus.textContent = message; };
  const downloadBlob = (blob, filename) => {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  };
  const openArchivePreview = () => {
    if (!lastArchive) { setWorkbenchMessage(t('tools.captureFirst')); return; }
    previewWrap.hidden = false;
    previewFrame.srcdoc = lastArchive;
    previewWrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  const makeTextSnapshot = () => {
    if (!lastPages.length) { setWorkbenchMessage(t('tools.captureFirst')); return; }
    try {
      const canvas = document.createElement('canvas');
      const width = 1200;
      const padding = 64;
      const font = '22px system-ui, sans-serif';
      const probe = canvas.getContext('2d');
      if (!probe) throw new Error('Canvas is unavailable.');
      probe.font = font;
      const lines = [];
      const wrap = (text, limit) => {
        let line = '';
        String(text || '').split(/\s+/).forEach((word) => {
          const candidate = line ? `${line} ${word}` : word;
          if (probe.measureText(candidate).width > limit && line) { lines.push(line); line = word; }
          else line = candidate;
        });
        if (line) lines.push(line);
      };
      lastPages.forEach((page, index) => {
        lines.push(`${index + 1}. ${page.title}`);
        lines.push(page.url);
        wrap(page.text.slice(0, 7000), width - padding * 2);
        lines.push('');
      });
      const height = Math.min(7000, Math.max(640, 190 + lines.length * 32));
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#f5f7fb'; ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#17233a'; ctx.fillRect(0, 0, width, 124);
      ctx.fillStyle = '#75dce8'; ctx.font = '700 24px system-ui, sans-serif';
      ctx.fillText(t('tools.snapshotHeader'), padding, 48);
      ctx.fillStyle = '#ffffff'; ctx.font = '700 34px system-ui, sans-serif';
      ctx.fillText(t('tools.snapshotPages', { count: lastPages.length }), padding, 96);
      ctx.fillStyle = '#26354d'; ctx.font = font;
      let y = 174;
      for (const line of lines) {
        if (y > height - 40) break;
        ctx.fillText(line.slice(0, 160), padding, y);
        y += 32;
      }
      canvas.toBlob((blob) => {
        if (!blob) { setWorkbenchMessage(t('tools.pngError')); return; }
        downloadBlob(blob, 'sitesaver-text-snapshot.png');
        setWorkbenchMessage(t('tools.pngReady'));
      }, 'image/png');
    } catch (error) { setWorkbenchMessage(t('tools.pngError')); }
  };
  const openPrintWindow = (popup) => {
    if (!lastArchive) { popup?.close(); setWorkbenchMessage(t('tools.captureFirst')); return; }
    if (!popup) { setWorkbenchMessage(t('tools.printBlocked')); return; }
    try {
      popup.document.open();
      popup.document.write(lastArchive);
      popup.document.close();
      setWorkbenchMessage(t('tools.printHint'));
      setTimeout(() => { try { popup.focus(); popup.print(); } catch (error) { setWorkbenchMessage(t('tools.printBlocked')); } }, 500);
    } catch (error) { popup.close(); setWorkbenchMessage(t('tools.printBlocked')); }
  };
  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-capture-action]');
    if (!button) return;
    const action = button.dataset.captureAction;
    if (action === 'rules') {
      document.getElementById('captureRulesForm')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      includeInput?.focus({ preventScroll: true });
    } else if (action === 'preview') openArchivePreview();
    else if (action === 'closePreview') previewWrap.hidden = true;
    else if (action === 'png') makeTextSnapshot();
    else if (action === 'print') {
      const popup = window.open('', '_blank');
      if (popup) popup.opener = null;
      openPrintWindow(popup);
    }
  });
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
            page.links.forEach((url) => {
              const candidate = url.toLowerCase();
              const included = !rules.include || candidate.includes(rules.include.toLowerCase());
              const excluded = rules.exclude && candidate.includes(rules.exclude.toLowerCase());
              if (!seen.has(url) && included && !excluded && queue.length + pages.length < maxRequested) queue.push({ url, depth: next.depth + 1 });
            });
          }
          if (delay && queue.length && pages.length < maxRequested) await new Promise((resolve) => setTimeout(resolve, delay));
        } catch (error) {
          if (!pages.length) throw error;
        }
      }
      if (!pages.length) throw new Error(t('capture.noPages'));
      const archive = makeOfflineHtml(pages);
      if (new Blob([archive]).size > totalCap) throw new Error(t('capture.archiveLimit'));
      lastArchive = archive;
      lastPages = pages;
      if (previewWrap && !previewWrap.hidden) previewFrame.srcdoc = archive;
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
  return { downloadSaved };
}
