import { initPublish } from './publish.js';

let fallbackCatalog = {};
const catalogPromise = fetch(new URL('./locales/en.json', import.meta.url), { cache: 'no-store' })
  .then((response) => response.ok ? response.json() : {})
  .catch(() => ({}));

document.addEventListener('DOMContentLoaded', async () => {
  fallbackCatalog = await catalogPromise;
  const t = (key, values = {}) => {
    const translated = window.miniappI18n?.t(key, values);
    if (translated && translated !== key) return translated;
    const fallback = key.split('.').reduce((value, part) => value && value[part], fallbackCatalog);
    if (typeof fallback !== 'string') return translated || key;
    return fallback.replace(/\{([^}]+)\}/g, (_, name) => String(values[name] ?? `{${name}}`));
  };
  const HISTORY_KEY = 'sitesaver-history-v1';
  const SETTINGS_KEY = 'sitesaver-settings-v1';
  const FEATURE_KEY = 'sitesaver-feature-requests-v1';
  const THEME_KEY = 'sitesaver-theme-v1';
  const DEFAULTS = { depth: '3', pages: 30, concurrency: 6, delay: 0, timeout: 30000, scrollDelay: 150, assets: ['CSS', 'JavaScript', 'Images', 'Fonts'], crossOrigin: false, lazyLoad: false, stripAnalytics: false, captureRequests: false, fetchInterceptor: false };
  const samples = [
    { url: 'https://developer.mozilla.org/', pages: 18, depth: '3', assets: ['CSS', 'JavaScript', 'Images', 'Fonts'], created: '2026-04-18T10:42:00.000Z' },
    { url: 'https://www.notion.so/', pages: 30, depth: '2', assets: ['CSS', 'Images', 'Fonts'], created: '2026-04-17T16:18:00.000Z' },
    { url: 'https://unsplash.com/', pages: 12, depth: '1', assets: ['CSS', 'JavaScript', 'Images'], created: '2026-04-16T09:05:00.000Z' }
  ];
  let history = [];
  let settings = { ...DEFAULTS };
  let toastTimer;
  const browserDb = new Promise((resolve, reject) => {
    if (!window.indexedDB) { reject(new Error('Browser storage unavailable')); return; }
    try {
      const request = window.indexedDB.open('sitesaver-dashboard', 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('values')) request.result.createObjectStore('values');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Browser storage unavailable'));
    } catch (error) { reject(error); }
  });
  const browserGet = async (key) => {
    const db = await browserDb;
    return new Promise((resolve, reject) => {
      const request = db.transaction('values', 'readonly').objectStore('values').get(key);
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => reject(request.error || new Error('Browser storage unavailable'));
    });
  };
  const browserSet = async (key, value) => {
    const db = await browserDb;
    return new Promise((resolve, reject) => {
      const request = db.transaction('values', 'readwrite').objectStore('values').put(value, key);
      request.onsuccess = () => resolve(true);
      request.onerror = () => reject(request.error || new Error('Browser storage unavailable'));
    });
  };

  const byId = (id) => document.getElementById(id);
  const urlInput = byId('siteUrl');
  const depthInput = byId('crawlDepth');
  const pagesInput = byId('maxPages');
  const form = byId('downloadForm');
  const notice = byId('formNotice');
  const toast = byId('toast');
  const submitButton = byId('downloadSubmit');
  const submitLabel = byId('downloadSubmitLabel');
  const mobileNavToggle = byId('mobileNavToggle');
  const mobileNavBackdrop = byId('mobileNavBackdrop');
  const mobileSidebar = byId('mainNavigation').closest('.sidebar');
  const assetInputs = Array.from(document.querySelectorAll('input[name="assets"]'));

  const safeRead = async (key) => {
    try {
      if (!window.miniappsAI?.storage?.getItem) return await browserGet(key);
      return await window.miniappsAI.storage.getItem(key);
    } catch (error) {
      try { return await browserGet(key); }
      catch (fallbackError) { showToast(t('messages.storageReadError')); return null; }
    }
  };
  const safeWrite = async (key, value, options = undefined) => {
    try {
      if (!window.miniappsAI?.storage?.setItem) return await browserSet(key, JSON.stringify(value));
      await window.miniappsAI.storage.setItem(key, JSON.stringify(value), options);
      return true;
    } catch (error) {
      try { return await browserSet(key, JSON.stringify(value)); }
      catch (fallbackError) { showToast(t('messages.storageWriteError')); return false; }
    }
  };
  const parseStored = (raw, fallback) => {
    if (!raw) return fallback;
    try { return JSON.parse(raw); } catch (error) { return fallback; }
  };
  function showToast(message) {
    toast.textContent = message;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 3200);
  }
  function setMobileNav(open, restoreFocus = false) {
    mobileSidebar.classList.toggle('mobile-open', open);
    mobileNavBackdrop.hidden = !open;
    mobileNavToggle.setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('nav-open', open);
    if (open) mobileSidebar.querySelector('.nav-item')?.focus();
    else if (restoreFocus) mobileNavToggle.focus();
  }
  function safeHost(value) {
    try { return new URL(value.includes('://') ? value : `https://${value}`).hostname.replace(/^www\./, ''); }
    catch (error) { return value || '—'; }
  }
  function getAssetNames() {
    return assetInputs.filter((input) => input.checked).map((input) => input.value);
  }
  function updateSummary() {
    const raw = urlInput.value.trim().replace(/^https?:\/\//i, '').replace(/\/$/, '');
    byId('summaryUrl').textContent = raw || '—';
    const depth = depthInput.value;
    byId('summaryDepth').textContent = depth === '1' ? t('form.depthOne') : t('summary.levels', { count: depth });
    byId('summaryPages').textContent = t('summary.pageCount', { count: pagesInput.value || 1 });
    const selected = getAssetNames().map((name) => name === 'JavaScript' ? 'JS' : name);
    byId('summaryIncluded').textContent = selected.length ? selected.join(', ') : t('summary.none');
  }
  function displayDate(dateValue) {
    const date = new Date(dateValue);
    if (Number.isNaN(date.getTime())) return '—';
    return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(date);
  }
  function displayDateTime(dateValue) {
    const date = new Date(dateValue);
    if (Number.isNaN(date.getTime())) return '—';
    return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date);
  }
  function globeIcon() {
    const holder = document.createElement('span');
    holder.className = 'website-globe';
    holder.setAttribute('aria-hidden', 'true');
    holder.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 0 0 0 0 18"/></svg>';
    return holder;
  }
  function makeRow(item) {
    const row = document.createElement('tr');
    const website = document.createElement('td');
    const websiteWrap = document.createElement('span');
    websiteWrap.className = 'website-cell';
    websiteWrap.append(globeIcon());
    const domain = document.createElement('strong');
    domain.textContent = safeHost(item.url || '');
    websiteWrap.append(domain);
    website.append(websiteWrap);
    const type = document.createElement('td');
    type.textContent = t('form.staticHtml');
    const pages = document.createElement('td');
    pages.textContent = item.pages ? String(item.pages) : '—';
    const statusCell = document.createElement('td');
    const status = document.createElement('span');
    const itemStatus = String(item.status || 'request_saved').toLowerCase();
    const statusMap = {
      completed: ['table.completed', 'status-ready'], ready: ['table.completed', 'status-ready'],
      running: ['table.running', 'status-running'], queued: ['table.queued', 'status-running'],
      failed: ['table.failed', 'status-failed'], partial: ['table.partial', 'status-failed'],
      cancelled: ['table.cancelled', 'status-cancelled']
    };
    const statusInfo = statusMap[itemStatus] || ['table.requestSaved', ''];
    status.className = `status-pill ${statusInfo[1]}`;
    const statusIcon = itemStatus === 'failed' || itemStatus === 'partial'
      ? '<path d="m7 7 10 10M17 7 7 17"/>'
      : itemStatus === 'running' || itemStatus === 'queued'
        ? '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l2.5 1.5"/>'
        : '<path d="m5 12 4 4L19 6"/>';
    status.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${statusIcon}</svg>`;
    const statusText = document.createElement('span');
    statusText.textContent = t(statusInfo[0]);
    status.append(statusText);
    statusCell.append(status);
    const date = document.createElement('td');
    date.textContent = displayDate(item.created);
    const actions = document.createElement('td');
    actions.className = 'capture-actions-cell';
    const artifacts = item.artifacts && typeof item.artifacts === 'object' ? item.artifacts : {};
    const artifactUrl = (value) => {
      const candidate = typeof value === 'string' ? value : value?.url || value?.publicUrl;
      if (!candidate) return '';
      try {
        const parsed = new URL(candidate, window.location.href);
        return ['https:', 'http:', 'blob:'].includes(parsed.protocol) ? parsed.href : '';
      } catch (error) { return ''; }
    };
    const addArtifactLink = (labelKey, value, download = false) => {
      const href = artifactUrl(value);
      if (!href) return;
      const link = document.createElement('a');
      link.href = href;
      link.textContent = t(labelKey);
      if (download) link.setAttribute('download', '');
      else { link.target = '_blank'; link.rel = 'noopener noreferrer'; }
      actions.append(link);
    };
    if (itemStatus === 'completed' || itemStatus === 'ready') {
      addArtifactLink('downloads.zip', artifacts.zip, true);
      addArtifactLink('downloads.html', artifacts.html, true);
      addArtifactLink('downloads.open', artifacts.preview, false);
      addArtifactLink('downloads.report', artifacts.report, true);
      if (item.fileLocation) {
        const copy = document.createElement('button');
        copy.type = 'button';
        copy.textContent = t('downloads.copyLocation');
        copy.dataset.copyLocation = String(item.fileLocation);
        copy.setAttribute('aria-label', t('downloads.copyLocation'));
        actions.append(copy);
      }
      if (item.fileSize != null || item.completedAt) {
        const meta = document.createElement('small');
        meta.className = 'completed-meta';
        const pieces = [];
        if (item.fileSize != null) pieces.push(String(item.fileSize));
        if (item.completedAt) pieces.push(displayDateTime(item.completedAt));
        meta.textContent = pieces.join(' · ');
        actions.append(meta);
      }
    }
    row.append(website, type, pages, statusCell, date, actions);
    return row;
  }
  function renderHistory() {
    const recent = byId('recentRows');
    const all = byId('historyRows');
    recent.replaceChildren();
    all.replaceChildren();
    history.slice(0, 3).forEach((item) => recent.append(makeRow(item)));
    history.forEach((item) => all.append(makeRow(item)));
    byId('recentEmpty').hidden = history.length > 0;
    byId('historyEmpty').hidden = history.length > 0;
    byId('recentLoading').hidden = true;
    byId('historyLoading').hidden = true;
    byId('historyCount').textContent = String(history.length);
    byId('historyCount').hidden = history.length === 0;
  }
  function setView(name, tool = '') {
    document.querySelectorAll('[data-panel]').forEach((panel) => { panel.hidden = panel.dataset.panel !== name; });
    document.querySelectorAll('.nav-item[data-view]').forEach((button) => button.classList.toggle('active', button.dataset.view === name || (name === 'new' && button.dataset.view === 'new')));
    if (name === 'new') {
      document.querySelector('[data-panel="dashboard"]').hidden = false;
      if (tool === 'page') depthInput.value = '1';
      if (tool === 'crawl' && Number(depthInput.value) < 2) depthInput.value = settings.depth === '1' ? '3' : settings.depth;
      updateSummary();
      window.setTimeout(() => urlInput.focus({ preventScroll: true }), 20);
      byId('downloadCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (name === 'dashboard') window.scrollTo({ top: 0, behavior: 'smooth' });
    else window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function populateSettings() {
    byId('settingDepth').value = settings.depth;
    byId('settingPages').value = settings.pages;
    byId('settingConcurrency').value = settings.concurrency;
    byId('settingDelay').value = settings.delay;
    byId('settingTimeout').value = settings.timeout;
    byId('settingScrollDelay').value = settings.scrollDelay;
    const map = { CSS: 'settingCss', JavaScript: 'settingJs', Images: 'settingImages', Fonts: 'settingFonts', Video: 'settingVideo', Audio: 'settingAudio' };
    Object.entries(map).forEach(([name, id]) => { byId(id).checked = settings.assets.includes(name); });
    [['settingCrossOrigin', 'crossOrigin'], ['settingLazyLoad', 'lazyLoad'], ['settingStripAnalytics', 'stripAnalytics'], ['settingCaptureRequests', 'captureRequests'], ['settingFetchInterceptor', 'fetchInterceptor']].forEach(([id, key]) => { byId(id).checked = Boolean(settings[key]); });
    depthInput.value = settings.depth;
    pagesInput.value = settings.pages;
    byId('concurrency').value = settings.concurrency;
    byId('requestDelay').value = settings.delay;
    assetInputs.forEach((input) => { input.checked = settings.assets.includes(input.value); });
    updateSummary();
  }
  function readSettingsForm() {
    const assets = [];
    const map = [['settingCss', 'CSS'], ['settingJs', 'JavaScript'], ['settingImages', 'Images'], ['settingFonts', 'Fonts'], ['settingVideo', 'Video'], ['settingAudio', 'Audio']];
    map.forEach(([id, name]) => { if (byId(id).checked) assets.push(name); });
    return {
      depth: byId('settingDepth').value,
      pages: Math.min(500, Math.max(1, Number(byId('settingPages').value) || DEFAULTS.pages)),
      concurrency: Math.min(12, Math.max(1, Number(byId('settingConcurrency').value) || DEFAULTS.concurrency)),
      delay: Math.min(10000, Math.max(0, Number(byId('settingDelay').value) || 0)),
      timeout: Math.min(120000, Math.max(1000, Number(byId('settingTimeout').value) || DEFAULTS.timeout)),
      scrollDelay: Math.min(5000, Math.max(0, Number(byId('settingScrollDelay').value) || 0)),
      assets,
      crossOrigin: byId('settingCrossOrigin').checked,
      lazyLoad: byId('settingLazyLoad').checked,
      stripAnalytics: byId('settingStripAnalytics').checked,
      captureRequests: byId('settingCaptureRequests').checked,
      fetchInterceptor: byId('settingFetchInterceptor').checked
    };
  }

  document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => { setView(button.dataset.view, button.dataset.tool || ''); setMobileNav(false); }));
  document.querySelectorAll('[data-view-link]').forEach((link) => link.addEventListener('click', (event) => { event.preventDefault(); setView(link.dataset.viewLink); setMobileNav(false); }));
  mobileNavToggle.addEventListener('click', () => setMobileNav(mobileNavToggle.getAttribute('aria-expanded') !== 'true'));
  mobileNavBackdrop.addEventListener('click', () => setMobileNav(false, true));
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && mobileSidebar.classList.contains('mobile-open')) setMobileNav(false, true); });
  window.addEventListener('resize', () => { if (window.innerWidth > 620 && mobileSidebar.classList.contains('mobile-open')) setMobileNav(false); });
  [urlInput, depthInput, pagesInput, ...assetInputs].forEach((input) => input.addEventListener('input', updateSummary));
  assetInputs.forEach((input) => input.addEventListener('change', updateSummary));
  document.querySelectorAll('#recentRows, #historyRows').forEach((tbody) => tbody.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-copy-location]');
    if (!button) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(button.dataset.copyLocation);
      showToast(t('downloads.locationCopied'));
    } catch (error) { showToast(t('downloads.copyError')); }
  }));
  byId('profileButton').addEventListener('click', () => showToast(t('messages.profile')));
  byId('themeToggle').addEventListener('click', async () => {
    const enabled = document.documentElement.dataset.theme !== 'dark';
    document.documentElement.dataset.theme = enabled ? 'dark' : 'light';
    try {
      if (window.miniappsAI?.storage?.setItem) await window.miniappsAI.storage.setItem(THEME_KEY, enabled ? 'dark' : 'light');
      else await browserSet(THEME_KEY, enabled ? 'dark' : 'light');
    } catch (error) {
      try { await browserSet(THEME_KEY, enabled ? 'dark' : 'light'); }
      catch (fallbackError) { showToast(t('messages.themeError')); }
    }
  });
  byId('saveSettings').addEventListener('click', async () => {
    settings = readSettingsForm();
    const saved = await safeWrite(SETTINGS_KEY, settings);
    populateSettings();
    byId('settingsNoticeText').textContent = saved ? t('settings.saved') : t('messages.settingsNotSaved');
    showToast(saved ? t('messages.settingsSaved') : t('messages.settingsNotSaved'));
  });
  byId('clearHistory').addEventListener('click', async () => {
    if (!history.length) { showToast(t('messages.historyEmpty')); return; }
    history = [];
    const saved = await safeWrite(HISTORY_KEY, history);
    renderHistory();
    showToast(saved ? t('messages.historyCleared') : t('messages.historyClearedLocal'));
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submitButton.disabled) return;
    const raw = urlInput.value.trim().replace(/^https?:\/\//i, '').replace(/\/$/, '');
    let parsed;
    try { parsed = new URL(`https://${raw}`); } catch (error) { parsed = null; }
    if (!parsed || !parsed.hostname.includes('.') || !['http:', 'https:'].includes(parsed.protocol)) {
      notice.textContent = t('messages.invalidUrl');
      notice.className = 'form-notice error';
      notice.hidden = false;
      urlInput.focus();
      return;
    }
    const selectedPages = Math.min(500, Math.max(1, Number(pagesInput.value) || 1));
    const requestSettings = {
      concurrency: Math.min(12, Math.max(1, Number(byId('concurrency').value) || settings.concurrency)),
      delay: Math.min(10000, Math.max(0, Number(byId('requestDelay').value) || 0)),
      timeout: settings.timeout,
      scrollDelay: settings.scrollDelay,
      crossOrigin: settings.crossOrigin,
      lazyLoad: settings.lazyLoad,
      stripAnalytics: settings.stripAnalytics,
      captureRequests: settings.captureRequests,
      fetchInterceptor: settings.fetchInterceptor
    };
    const item = { url: parsed.href, type: 'static_html', pages: selectedPages, depth: depthInput.value, assets: getAssetNames(), ...requestSettings, status: 'request_saved', created: new Date().toISOString() };
    submitButton.disabled = true;
    submitButton.setAttribute('aria-busy', 'true');
    submitLabel.textContent = t('messages.savingRequest');
    notice.hidden = true;
    try {
      history.unshift(item);
      history = history.slice(0, 80);
      const saved = await safeWrite(HISTORY_KEY, history);
      renderHistory();
      notice.textContent = t('messages.requestSaved', { domain: parsed.hostname });
      notice.className = 'form-notice';
      notice.hidden = false;
      showToast(saved ? t('messages.requestToast') : t('messages.requestLocal'));
    } finally {
      submitButton.disabled = false;
      submitButton.removeAttribute('aria-busy');
      submitLabel.textContent = t('form.submit');
    }
  });
  byId('featureForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const featureForm = event.currentTarget;
    const featureNotice = byId('featureNotice');
    const featureButton = byId('submitFeature');
    const message = byId('featureMessage').value.trim();
    const categories = Array.from(featureForm.querySelectorAll('input[name="categories"]:checked')).map((input) => input.value);
    if (!message && categories.length === 0) {
      featureNotice.textContent = t('feature.validation');
      featureNotice.className = 'form-notice error';
      featureNotice.hidden = false;
      return;
    }
    featureButton.disabled = true;
    featureButton.setAttribute('aria-busy', 'true');
    featureNotice.hidden = true;
    try {
      const raw = await safeRead(FEATURE_KEY);
      const savedRequests = parseStored(raw, []);
      const requests = Array.isArray(savedRequests) ? savedRequests : [];
      requests.unshift({ message, categories, created: new Date().toISOString() });
      const saved = await safeWrite(FEATURE_KEY, requests.slice(0, 30), { sync: false });
      featureNotice.textContent = saved ? t('feature.saved') : t('feature.saveError');
      featureNotice.className = saved ? 'form-notice' : 'form-notice error';
      featureNotice.hidden = false;
      if (saved) showToast(t('feature.saved'));
    } finally {
      featureButton.disabled = false;
      featureButton.removeAttribute('aria-busy');
    }
  });

  initPublish({ t, showToast });

  (async () => {
    byId('recentLoading').hidden = false;
    byId('historyLoading').hidden = false;
    const [rawHistory, rawSettings, rawTheme] = await Promise.all([safeRead(HISTORY_KEY), safeRead(SETTINGS_KEY), safeRead(THEME_KEY)]);
    const storedHistory = parseStored(rawHistory, samples);
    history = Array.isArray(storedHistory) ? storedHistory.filter((item) => item && typeof item === 'object' && typeof item.url === 'string') : samples;
    const storedSettings = parseStored(rawSettings, {});
    settings = { ...DEFAULTS, ...(storedSettings && typeof storedSettings === 'object' ? storedSettings : {}) };
    if (!Array.isArray(settings.assets)) settings.assets = [...DEFAULTS.assets];
    if (rawTheme === 'dark') document.documentElement.dataset.theme = 'dark';
    populateSettings();
    renderHistory();
  })();
});