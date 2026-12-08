const MAX_BYTES = 1_000_000;
const TIMEOUT_MS = 30_000;

function isBlockedHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.test') || !host.includes('.') && !host.includes(':')) return true;
  if (host.includes(':')) {
    const firstHextet = Number.parseInt(host.split(':')[0] || '0', 16);
    return !Number.isInteger(firstHextet) || firstHextet < 0x2000 || firstHextet > 0x3fff;
  }
  const parts = host.split('.').map(Number);
  if (parts.length !== 4 || !parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)) return false;
  return parts[0] === 0 || parts[0] === 10 || parts[0] === 127 || parts[0] >= 224 ||
    (parts[0] === 169 && parts[1] === 254) ||
    (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
    (parts[0] === 192 && parts[1] === 168);
}

function normalizeUrl(raw) {
  let url;
  try { url = new URL(raw.trim()); } catch (error) { throw new Error('packageForge.invalidUrl'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('packageForge.invalidUrl');
  if (isBlockedHost(url.hostname)) throw new Error('packageForge.privateBlocked');
  url.hash = '';
  return url;
}

function normalizeProxyEndpoint(raw) {
  let endpoint;
  try { endpoint = new URL(raw.trim(), globalThis.location.origin); }
  catch (error) { throw new Error('packageForge.proxyEndpointInvalid'); }
  if (endpoint.origin !== globalThis.location.origin || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error('packageForge.proxyEndpointInvalid');
  }
  return endpoint;
}

async function readBounded(response) {
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > MAX_BYTES) throw new Error('packageForge.responseLimit');
  if (!response.body?.getReader) {
    const text = await response.text();
    if (new Blob([text]).size > MAX_BYTES) throw new Error('packageForge.responseLimit');
    return text;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) {
        await reader.cancel();
        throw new Error('packageForge.responseLimit');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  chunks.forEach((chunk) => { bytes.set(chunk, offset); offset += chunk.byteLength; });
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

function cleanText(value, limit = 1200) {
  return String(value || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/\s+/g, ' ').trim().slice(0, limit);
}

function extractPage(source, finalUrl, mode) {
  const doc = new DOMParser().parseFromString(source, 'text/html');
  const title = cleanText(doc.querySelector('title')?.textContent || doc.querySelector('meta[property="og:title"]')?.content || new URL(finalUrl).hostname, 240);
  const description = cleanText(doc.querySelector('meta[name="description"]')?.content || doc.querySelector('meta[property="og:description"]')?.content, 1000);
  let canonical = finalUrl;
  try {
    const candidate = new URL(doc.querySelector('link[rel="canonical"]')?.getAttribute('href') || finalUrl, finalUrl);
    if (['http:', 'https:'].includes(candidate.protocol)) canonical = candidate.href;
  } catch (error) { /* Keep the fetched URL as canonical fallback. */ }
  const headings = mode === 'links' ? Array.from(doc.querySelectorAll('h1,h2,h3')).slice(0, 40).map((node) => cleanText(node.textContent, 240)).filter(Boolean) : [];
  const links = mode === 'links' ? Array.from(doc.querySelectorAll('a[href]')).slice(0, 400).map((node) => {
    try {
      const target = new URL(node.getAttribute('href'), finalUrl);
      if (!['http:', 'https:'].includes(target.protocol)) return null;
      return { label: cleanText(node.textContent, 180), url: target.href };
    } catch (error) { return null; }
  }).filter(Boolean).filter((item, index, all) => all.findIndex((other) => other.url === item.url) === index).slice(0, 100) : [];
  let text = '';
  if (mode === 'document') {
    doc.querySelectorAll('script,style,noscript,svg,canvas,iframe,nav,footer,header,aside,form,button,[hidden],[aria-hidden="true"]').forEach((node) => node.remove());
    const root = doc.querySelector('main,article,[role="main"]') || doc.body;
    text = cleanText(root?.textContent || '', 50000).replace(/([.!?])\s+/g, '$1\n');
  }
  return { title, description, canonical, text, headings, links };
}

function downloadBlob(blob, name) {
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = name;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 30_000);
}

export function initPackageForgeScraper({ t }) {
  const form = document.getElementById('packageForgeForm');
  const urlInput = document.getElementById('forgeScrapeUrl');
  const modeInput = document.getElementById('forgeScrapeMode');
  const fetchMode = document.getElementById('forgeFetchMode');
  const proxySettings = document.getElementById('forgeProxySettings');
  const proxyEndpointInput = document.getElementById('forgeProxyEndpoint');
  const proxyConsent = document.getElementById('forgeProxyConsent');
  const consent = document.getElementById('forgeScrapeConsent');
  const startButton = document.getElementById('forgeStartScrape');
  const status = document.getElementById('forgeScrapeStatus');
  const resultPanel = document.getElementById('forgeScrapeResults');
  const log = document.getElementById('forgeScrapeLog');
  const downloadManifest = document.getElementById('forgeDownloadManifest');
  const downloadText = document.getElementById('forgeDownloadText');
  const copyManifest = document.getElementById('forgeCopyManifest');
  fetchMode.addEventListener('change', () => {
    const enabled = fetchMode.value === 'proxy';
    proxySettings.hidden = !enabled;
    if (!enabled) proxyConsent.checked = false;
  });
  let currentManifest = null;
  let currentText = '';

  const setStatus = (message, state = 'idle') => {
    status.textContent = message;
    status.dataset.state = state;
  };
  const addLog = (message, state = 'info') => {
    const item = document.createElement('li');
    item.dataset.state = state;
    item.textContent = `${new Date().toLocaleTimeString()} · ${message}`;
    log.append(item);
    while (log.children.length > 40) log.firstElementChild.remove();
  };
  const clearResult = () => {
    currentManifest = null;
    currentText = '';
    resultPanel.hidden = true;
    [downloadManifest, downloadText, copyManifest].forEach((button) => { button.disabled = true; });
    document.getElementById('forgeResultTitle').textContent = '—';
    document.getElementById('forgeResultDescription').textContent = '—';
    document.getElementById('forgeResultCanonical').textContent = '—';
    document.getElementById('forgeResultHash').textContent = '—';
    document.getElementById('forgeResultPreview').textContent = '';
    document.getElementById('forgeScrapeCounts').textContent = '';
  };
  const renderResult = (page, manifest) => {
    document.getElementById('forgeResultTitle').textContent = page.title || '—';
    document.getElementById('forgeResultDescription').textContent = page.description || '—';
    document.getElementById('forgeResultCanonical').textContent = page.canonical;
    document.getElementById('forgeResultHash').textContent = manifest.source.contentSha256 || t('packageForge.hashUnavailable');
    const preview = page.text || (page.headings.length || page.links.length
      ? [...page.headings.map((heading) => `# ${heading}`), ...page.links.map((link) => `${link.label || t('packageForge.untitledLink')} — ${link.url}`)].join('\n')
      : t('packageForge.metadataOnlyPreview', { title: page.title }));
    document.getElementById('forgeResultPreview').textContent = preview.slice(0, 12000);
    document.getElementById('forgeScrapeCounts').textContent = t('packageForge.resultCounts', { headings: page.headings.length, links: page.links.length, characters: page.text.length });
    currentManifest = manifest;
    currentText = page.text;
    resultPanel.hidden = false;
    downloadManifest.disabled = false;
    downloadText.disabled = !currentText;
    copyManifest.disabled = false;
  };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (startButton.disabled) return;
    clearResult();
    if (!consent.checked) {
      setStatus(t('packageForge.consentRequired'), 'error');
      addLog(t('packageForge.consentRequired'), 'error');
      consent.focus();
      return;
    }
    let target;
    try { target = normalizeUrl(urlInput.value); }
    catch (error) {
      setStatus(t(error.message || 'packageForge.invalidUrl'), 'error');
      addLog(t(error.message || 'packageForge.invalidUrl'), 'error');
      urlInput.focus();
      return;
    }
    const useProxy = fetchMode.value === 'proxy';
    let proxyEndpoint = null;
    if (useProxy) {
      if (!proxyConsent.checked) {
        setStatus(t('packageForge.proxyConsentRequired'), 'error');
        addLog(t('packageForge.proxyConsentRequired'), 'error');
        proxyConsent.focus();
        return;
      }
      try { proxyEndpoint = normalizeProxyEndpoint(proxyEndpointInput.value); }
      catch (error) {
        setStatus(t(error.message || 'packageForge.proxyEndpointInvalid'), 'error');
        addLog(t(error.message || 'packageForge.proxyEndpointInvalid'), 'error');
        proxyEndpointInput.focus();
        return;
      }
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    startButton.disabled = true;
    startButton.setAttribute('aria-busy', 'true');
    setStatus(t('packageForge.fetching'), 'busy');
    addLog(t('packageForge.requestStarted', { host: target.hostname }), 'info');
    try {
      const requestUrl = useProxy ? new URL(proxyEndpoint.href) : new URL(target.href);
      if (useProxy) requestUrl.searchParams.set('url', target.href);
      const response = await fetch(requestUrl.href, { method: 'GET', mode: useProxy ? 'same-origin' : 'cors', credentials: 'omit', redirect: 'error', cache: 'no-store', signal: controller.signal, headers: { Accept: 'text/html,application/xhtml+xml,text/plain;q=0.8' } });
      if (!response.ok) throw new Error(t('packageForge.httpError', { status: response.status }));
      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (contentType && !/(text\/html|application\/xhtml\+xml|text\/plain)/.test(contentType)) throw new Error(t('packageForge.notHtml'));
      const source = await readBounded(response);
      const mode = modeInput.value;
      const sourceUrl = useProxy ? target.href : response.url || target.href;
      const page = extractPage(source, sourceUrl, mode);
      let hash = '';
      try {
        const hashBuffer = await globalThis.crypto?.subtle?.digest('SHA-256', new TextEncoder().encode(source));
        if (hashBuffer) hash = Array.from(new Uint8Array(hashBuffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
      } catch (error) { hash = ''; }
      const createdAt = new Date().toISOString();
      const jobId = globalThis.crypto?.randomUUID?.() || `pf-${Date.now().toString(36)}`;
      const manifest = {
        schemaVersion: '1.0',
        kind: 'packageforge.source-manifest',
        source: { jobId, url: sourceUrl, retrievedAt: createdAt, contentSha256: hash || null, mode, fetchMethod: useProxy ? 'trusted-same-origin-proxy' : 'direct' },
        page: { title: page.title, description: page.description, canonicalUrl: page.canonical, text: page.text, headings: page.headings, links: page.links },
        policy: { userAuthorizationConfirmed: true, trustedProxyConfirmed: useProxy, browserCorsRequired: !useProxy, robotsCheckedByTool: false },
        limits: { maximumResponseBytes: MAX_BYTES, serverBuildPerformed: false }
      };
      renderResult(page, manifest);
      setStatus(t('packageForge.success'), 'success');
      addLog(t('packageForge.successLog', { title: page.title }), 'success');
    } catch (error) {
      let message = useProxy ? t('packageForge.proxyError') : t('packageForge.corsError');
      if (error.name === 'AbortError') message = t('packageForge.timeout');
      else if (error.message?.startsWith('packageForge.')) message = t(error.message);
      else if (error.message?.startsWith('HTTP ')) message = error.message;
      else if (error.message && error.message !== 'Failed to fetch' && error.name !== 'TypeError') message = error.message;
      setStatus(message, 'error');
      addLog(message, 'error');
    } finally {
      clearTimeout(timer);
      startButton.disabled = false;
      startButton.removeAttribute('aria-busy');
    }
  });

  document.getElementById('forgeClearScrape').addEventListener('click', () => {
    if (startButton.disabled) return;
    clearResult();
    urlInput.value = '';
    consent.checked = false;
    proxyConsent.checked = false;
    fetchMode.value = 'direct';
    proxySettings.hidden = true;
    setStatus(t('packageForge.idle'), 'idle');
    log.replaceChildren();
    addLog(t('packageForge.logReady'), 'info');
    urlInput.focus();
  });
  downloadManifest.addEventListener('click', () => {
    if (!currentManifest) return;
    const host = new URL(currentManifest.source.url).hostname.replace(/[^a-z0-9.-]/gi, '-');
    downloadBlob(new Blob([JSON.stringify(currentManifest, null, 2)], { type: 'application/json' }), `packageforge-${host}-manifest.json`);
    setStatus(t('packageForge.manifestDownloaded'), 'success');
  });
  downloadText.addEventListener('click', () => {
    if (!currentText) return;
    downloadBlob(new Blob([currentText], { type: 'text/plain;charset=utf-8' }), 'packageforge-extracted-text.txt');
  });
  copyManifest.addEventListener('click', async () => {
    if (!currentManifest) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(JSON.stringify(currentManifest, null, 2));
      setStatus(t('packageForge.manifestCopied'), 'success');
    } catch (error) { setStatus(t('packageForge.copyFailed'), 'error'); }
  });
}
