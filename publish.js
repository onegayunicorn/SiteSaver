export function initPublish({ t, showToast }) {
  const byId = (id) => document.getElementById(id);
  const state = { token: '', repoReady: false, files: [], resources: [], installPrompt: null, pushingAppFiles: false, committing: false };
  const appFilePaths = ['index.html', 'styles.css', 'packageforge.css', 'developer-lab.css', 'main.js', 'publish.js', 'capture.js', 'offline-ai.js', 'packageforge.js', 'developer-lab.js', 'README.md', 'app.webmanifest', 'sitesaver-icon.svg', 'locales/en.json', 'miniapp.i18n.json'];
  const githubStatus = byId('githubStatus');
  const pagesStatus = byId('pagesStatus');
  const scraperStatus = byId('scraperStatus');
  const status = (element, message, stateName = '') => {
    element.textContent = message;
    if (stateName) element.dataset.state = stateName;
    else delete element.dataset.state;
  };
  const fields = () => ({
    owner: byId('githubOwner').value.trim(), repo: byId('githubRepo').value.trim(),
    branch: byId('githubBranch').value.trim() || 'main'
  });
  const repoPath = (data) => `${encodeURIComponent(data.owner)}/${encodeURIComponent(data.repo)}`;
  const sizeLabel = (bytes) => bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1048576).toFixed(2)} MB`;
  const checkFields = (data) => {
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(data.owner)) throw new Error(t('publish.invalidOwner'));
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(data.repo)) throw new Error(t('publish.invalidRepo'));
    if (!data.branch || data.branch.startsWith('/') || data.branch.includes('..')) throw new Error(t('publish.invalidBranch'));
  };
  const api = async (path, options = {}) => {
    if (!state.token) throw new Error(t('publish.enterToken'));
    let response;
    try {
      response = await fetch(`https://api.github.com${path}`, {
        ...options,
        headers: {
          Accept: 'application/vnd.github+json', Authorization: `Bearer ${state.token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {})
        }
      });
    } catch (error) { throw new Error(t('publish.githubUnavailable')); }
    const text = await response.text();
    let data = {};
    if (text) { try { data = JSON.parse(text); } catch (error) { data = {}; } }
    if (!response.ok) {
      const failure = new Error(data.message || t('publish.githubFailure', { status: response.status }));
      failure.status = response.status;
      throw failure;
    }
    return data;
  };
  const fileBase64 = async (file) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    return btoa(binary);
  };
  const pathForFile = (file) => (file.webkitRelativePath || file.name).split('/').filter((part) => part && part !== '.' && part !== '..').join('/');
  const updateFileSummary = () => {
    const total = state.files.reduce((sum, entry) => sum + entry.file.size, 0);
    byId('githubFileSummary').textContent = state.files.length
      ? t('publish.filesSelected', { count: state.files.length, size: sizeLabel(total) })
      : t('publish.noFiles');
    const exceedsLimit = state.files.length > 50 || total > 10000000;
    byId('githubCommit').disabled = !state.repoReady || state.files.length === 0 || exceedsLimit || state.committing || state.pushingAppFiles;
    byId('pushAppFiles').disabled = !state.repoReady || exceedsLimit || state.committing || state.pushingAppFiles;
  };
  const invalidateRepo = () => {
    state.repoReady = false;
    byId('githubCommit').disabled = true;
    byId('launchPages').disabled = true;
    byId('githubConnectionStatus').textContent = t('publish.disconnected');
    byId('githubConnectionStatus').className = 'status-label status-unavailable';
  };

  byId('clearGithubToken').addEventListener('click', () => {
    state.token = '';
    state.repoReady = false;
    byId('githubToken').value = '';
    invalidateRepo();
    status(githubStatus, t('publish.githubIdle'));
  });
  ['githubOwner', 'githubRepo', 'githubBranch'].forEach((id) => byId(id).addEventListener('input', () => {
    invalidateRepo();
    status(githubStatus, t('publish.githubIdle'));
  }));
  [byId('githubFiles'), byId('githubFolder')].forEach((input) => input.addEventListener('change', () => {
    const unique = new Map();
    [...byId('githubFiles').files, ...byId('githubFolder').files].forEach((file) => {
      const path = pathForFile(file);
      if (path && !path.startsWith('/')) unique.set(path, { file, path });
    });
    state.files = Array.from(unique.values());
    updateFileSummary();
  }));

  byId('githubConnect').addEventListener('click', async () => {
    state.token = byId('githubToken').value.trim();
    invalidateRepo();
    if (!state.token) { status(githubStatus, t('publish.enterToken'), 'error'); return; }
    const data = fields();
    try {
      checkFields(data);
      const button = byId('githubConnect');
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      status(githubStatus, t('publish.githubChecking'), 'busy');
      const user = await api('/user');
      const repository = await api(`/repos/${repoPath(data)}`);
      if (repository.default_branch) byId('githubBranch').value = repository.default_branch;
      state.repoReady = repository.permissions?.push === true;
      byId('githubConnectionStatus').textContent = state.repoReady ? t('publish.connected') : t('publish.disconnected');
      byId('githubConnectionStatus').className = `status-label ${state.repoReady ? 'status-config' : 'status-unavailable'}`;
      byId('launchPages').disabled = !state.repoReady;
      updateFileSummary();
      status(githubStatus, state.repoReady
        ? `${t('publish.tokenVerified', { user: user.login || 'GitHub user' })} ${t('publish.repoVerified', { repo: `${data.owner}/${data.repo}`, branch: byId('githubBranch').value })}`
        : t('publish.noPushPermission'), state.repoReady ? 'success' : 'error');
    } catch (error) {
      invalidateRepo();
      status(githubStatus, error.message || t('publish.githubFailure', { status: '' }), 'error');
    } finally {
      byId('githubConnect').disabled = false;
      byId('githubConnect').removeAttribute('aria-busy');
    }
  });

  const commitSelectedFiles = async () => {
    if (!state.repoReady || !state.files.length || state.committing) return;
    const data = fields();
    const total = state.files.reduce((sum, entry) => sum + entry.file.size, 0);
    if (state.files.length > 50 || total > 10000000) { status(githubStatus, t('publish.scrapeLimit'), 'error'); return; }
    if (!window.confirm(t('publish.confirmCommit', { count: state.files.length, repo: `${data.owner}/${data.repo}`, branch: data.branch }))) return 'cancelled';
    const button = byId('githubCommit');
    state.committing = true;
    updateFileSummary();
    button.setAttribute('aria-busy', 'true');
    try {
      const ref = await api(`/repos/${repoPath(data)}/git/ref/heads/${encodeURIComponent(data.branch)}`);
      const parent = await api(`/repos/${repoPath(data)}/git/commits/${ref.object.sha}`);
      const tree = [];
      for (let index = 0; index < state.files.length; index += 1) {
        const entry = state.files[index];
        status(githubStatus, t('publish.commitProgress', { current: index + 1, total: state.files.length, path: entry.path }), 'busy');
        const blob = await api(`/repos/${repoPath(data)}/git/blobs`, {
          method: 'POST', body: JSON.stringify({ content: await fileBase64(entry.file), encoding: 'base64' })
        });
        tree.push({ path: entry.path, mode: '100644', type: 'blob', sha: blob.sha });
      }
      const nextTree = await api(`/repos/${repoPath(data)}/git/trees`, { method: 'POST', body: JSON.stringify({ base_tree: parent.tree.sha, tree }) });
      const commit = await api(`/repos/${repoPath(data)}/git/commits`, {
        method: 'POST', body: JSON.stringify({ message: byId('githubCommitMessage').value.trim() || t('publish.defaultCommit'), tree: nextTree.sha, parents: [ref.object.sha] })
      });
      await api(`/repos/${repoPath(data)}/git/refs/heads/${encodeURIComponent(data.branch)}`, {
        method: 'PATCH', body: JSON.stringify({ sha: commit.sha, force: false })
      });
      status(githubStatus, t('publish.commitSuccess', { sha: commit.sha.slice(0, 7) }), 'success');
      showToast(t('publish.commitSuccess', { sha: commit.sha.slice(0, 7) }));
      return 'committed';
    } catch (error) { status(githubStatus, error.message || t('publish.commitFailed'), 'error'); return 'failed'; }
    finally { state.committing = false; button.removeAttribute('aria-busy'); updateFileSummary(); }
  };
  byId('githubCommit').addEventListener('click', commitSelectedFiles);
  byId('pushAppFiles').addEventListener('click', async () => {
    if (!state.repoReady || state.pushingAppFiles || state.committing) return;
    state.pushingAppFiles = true;
    const button = byId('pushAppFiles');
    button.setAttribute('aria-busy', 'true');
    updateFileSummary();
    status(githubStatus, t('publish.pushLoading', { count: appFilePaths.length }), 'busy');
    try {
      const entries = [];
      for (let index = 0; index < appFilePaths.length; index += 1) {
        const path = appFilePaths[index];
        status(githubStatus, t('publish.pushFetchProgress', { current: index + 1, total: appFilePaths.length, path }), 'busy');
        const moduleOrigin = new URL(import.meta.url).origin;
        const assetUrl = new URL(path, import.meta.url);
        if (assetUrl.origin !== moduleOrigin) throw new Error(t('publish.pushOriginError'));
        const response = await fetch(assetUrl.href, { credentials: 'same-origin', cache: 'no-store' });
        if (!response.ok || new URL(response.url || assetUrl.href).origin !== moduleOrigin) throw new Error(t('publish.pushReadError', { path }));
        const blob = await response.blob();
        if (path === 'index.html') {
          const source = await blob.text();
          const parsed = new DOMParser().parseFromString(source, 'text/html');
          const hasEntry = parsed.querySelector('script[type="module"][src="main.js"],script[type="module"][src="./main.js"]');
          const hasStyles = parsed.querySelector('link[rel="stylesheet"][href="styles.css"],link[rel="stylesheet"][href="./styles.css"]');
          const hasForgeStyles = parsed.querySelector('link[rel="stylesheet"][href="packageforge.css"],link[rel="stylesheet"][href="./packageforge.css"]');
          const hasForgeView = parsed.querySelector('[data-panel="packageforge"]');
          if (!hasEntry || !hasStyles || !hasForgeStyles || !hasForgeView || !parsed.getElementById('downloadForm') || !parsed.getElementById('publishView')) {
            throw new Error(t('publish.pushIndexMismatch'));
          }
        }
        if (path === 'main.js') {
          const source = await blob.text();
          if (!source.includes("'./capture.js'") || !source.includes("'./offline-ai.js'") || !source.includes("'./packageforge.js'") || !source.includes("'./developer-lab.js'")) throw new Error(t('publish.pushModulesMissing'));
        }
        const fileName = path.split('/').pop();
        entries.push({ path, file: new File([blob], fileName, { type: blob.type || 'application/octet-stream' }) });
      }
      state.files = entries;
      updateFileSummary();
      status(githubStatus, t('publish.pushConfirmReady', { count: entries.length, repo: `${fields().owner}/${fields().repo}` }), 'success');
      const result = await commitSelectedFiles();
      if (result === 'cancelled') status(githubStatus, t('publish.pushCanceled'));
    } catch (error) {
      status(githubStatus, error.message || t('publish.pushReadFailed'), 'error');
    } finally {
      state.pushingAppFiles = false;
      button.removeAttribute('aria-busy');
      updateFileSummary();
    }
  });

  byId('launchPages').addEventListener('click', async () => {
    if (!state.repoReady) return;
    const data = fields();
    try {
      checkFields(data);
      byId('launchPages').disabled = true;
      status(pagesStatus, t('publish.pagesChecking'), 'busy');
      const endpoint = `/repos/${repoPath(data)}/pages`;
      let page;
      try {
        await api(endpoint);
        page = await api(endpoint, { method: 'PUT', body: JSON.stringify({ build_type: 'legacy', source: { branch: data.branch, path: '/' } }) });
      } catch (error) {
        if (error.status !== 404) throw error;
        page = await api(endpoint, { method: 'POST', body: JSON.stringify({ build_type: 'legacy', source: { branch: data.branch, path: '/' } }) });
      }
      const url = page.html_url || `https://${data.owner}.github.io/${data.repo}/`;
      const link = byId('pagesLink');
      link.href = url;
      link.textContent = url;
      link.hidden = false;
      status(pagesStatus, t('publish.pagesSuccess', { url }), 'success');
    } catch (error) { status(pagesStatus, error.message || t('publish.pagesFailed'), 'error'); }
    finally { byId('launchPages').disabled = !state.repoReady; }
  });

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    state.installPrompt = event;
  });
  byId('installApp').addEventListener('click', async () => {
    if (!state.installPrompt) { status(byId('installStatus'), t('publish.installUnsupported'), 'error'); return; }
    try {
      await state.installPrompt.prompt();
      status(byId('installStatus'), t('publish.installPrompted'), 'busy');
      const choice = await state.installPrompt.userChoice;
      const installed = choice?.outcome === 'accepted';
      status(byId('installStatus'), t(installed ? 'publish.installDone' : 'publish.installUnsupported'), installed ? 'success' : '');
      state.installPrompt = null;
    } catch (error) { status(byId('installStatus'), t('publish.installUnsupported'), 'error'); }
  });

  const resourceUrl = (value) => {
    let url;
    try { url = new URL(value); } catch (error) { throw new Error(t('publish.invalidUrl')); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error(t('publish.publicOnly'));
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === '::1' || host === '::' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) throw new Error(t('publish.privateBlocked'));
    const ip = host.split('.').map(Number);
    if (ip.length === 4 && ip.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)) {
      if (ip[0] === 0 || ip[0] === 10 || ip[0] === 127 || ip[0] >= 224 || (ip[0] === 169 && ip[1] === 254) || (ip[0] === 172 && ip[1] >= 16 && ip[1] <= 31) || (ip[0] === 192 && ip[1] === 168)) throw new Error(t('publish.privateBlocked'));
    }
    return url;
  };
  const isResource = (url) => /\.(?:js|mjs|css|json|webmanifest)$/i.test(new URL(url).pathname);
  const readLimited = async (response, limit, message) => {
    const declared = Number(response.headers.get('content-length') || 0);
    if (declared > limit) throw new Error(message);
    if (!response.body?.getReader) {
      const text = await response.text();
      if (text.length > limit) throw new Error(message);
      return text;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let received = 0;
    let text = '';
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      received += chunk.value.byteLength;
      if (received > limit) {
        await reader.cancel();
        throw new Error(message);
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return text + decoder.decode();
  };
  const fetchTimed = async (url, options = {}) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try { return await fetch(url, { ...options, signal: controller.signal }); }
    catch (error) {
      if (error.name === 'AbortError') throw new Error(t('publish.requestTimeout'));
      throw error;
    } finally { clearTimeout(timer); }
  };
  const discover = (html, baseUrl) => {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const found = [];
    doc.querySelectorAll('script[src],link[href]').forEach((element) => {
      const raw = element.getAttribute(element.tagName.toLowerCase() === 'script' ? 'src' : 'href');
      if (!raw) return;
      try {
        const url = resourceUrl(new URL(raw, baseUrl).href);
        const rel = (element.getAttribute('rel') || '').toLowerCase();
        if (isResource(url.href) && (element.tagName.toLowerCase() === 'script' || rel.includes('stylesheet') || rel.includes('manifest') || /\.(?:js|mjs|css|json|webmanifest)$/i.test(url.pathname))) found.push(url.href);
      } catch (error) { /* ignore invalid or private references */ }
    });
    return Array.from(new Set(found));
  };
  const findImports = (text, type, baseUrl) => {
    const patterns = type === 'css' ? [/@import\s+(?:url\()?\s*["']?([^"')\s;]+)/gi]
      : [/(?:import|export)\s+(?:[^"']*?\s+from\s+)?["']([^"']+)["']/g, /import\(\s*["']([^"']+)["']\s*\)/g];
    const found = [];
    patterns.forEach((pattern) => {
      let match;
      while ((match = pattern.exec(text)) && found.length < 30) {
        try {
          const value = match[1];
          if (!/^(?:https?:|\/|\.\/|\.\.\/)/.test(value)) continue;
          const url = resourceUrl(new URL(value, baseUrl).href);
          if (isResource(url.href)) found.push(url.href);
        } catch (error) { /* ignore invalid imports */ }
      }
    });
    return found;
  };
  const renderResources = () => {
    const container = byId('scraperResults');
    container.replaceChildren();
    state.resources.forEach((item, index) => {
      const card = document.createElement('article');
      card.className = 'scrape-result';
      const head = document.createElement('div');
      head.className = 'scrape-result-head';
      const name = document.createElement('strong');
      name.textContent = item.url;
      const label = document.createElement('span');
      label.textContent = item.error ? t('publish.resourceFailed') : `${item.type.toUpperCase()} · ${sizeLabel(new Blob([item.text]).size)}`;
      head.append(name, label);
      card.append(head);
      if (item.error) {
        const error = document.createElement('p');
        error.className = 'scrape-error';
        error.textContent = item.error;
        card.append(error);
      } else {
        const pre = document.createElement('pre');
        pre.textContent = item.text.slice(0, 6000);
        card.append(pre);
        const download = document.createElement('button');
        download.type = 'button';
        download.className = 'secondary-button';
        download.textContent = t('publish.downloadResource');
        download.dataset.scrapeIndex = String(index);
        card.append(download);
      }
      container.append(card);
    });
    byId('exportScrape').disabled = !state.resources.some((item) => !item.error);
  };

  byId('runScraper').addEventListener('click', async () => {
    let first;
    try { first = resourceUrl(byId('scraperUrl').value.trim()); }
    catch (error) { status(scraperStatus, error.message, 'error'); return; }
    state.resources = [];
    renderResources();
    const queue = [];
    if (isResource(first.href)) queue.push(first.href);
    else {
      try {
        status(scraperStatus, t('publish.discovering'), 'busy');
        const response = await fetchTimed(first.href, { credentials: 'omit', redirect: 'follow' });
        const finalUrl = resourceUrl(response.url || first.href);
        if (!response.ok) throw new Error(t('publish.httpFailure', { status: response.status }));
        const html = await readLimited(response, 1000000, t('publish.pageLimit'));
        queue.push(...discover(html, finalUrl.href));
      } catch (error) {
        status(scraperStatus, error.message?.includes('Failed to fetch') ? t('publish.corsError') : (error.message || t('publish.corsError')), 'error');
        return;
      }
    }
    queue.splice(30);
    if (!queue.length) { status(scraperStatus, t('publish.noResources')); return; }
    const button = byId('runScraper');
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    try {
      const seen = new Set();
      let index = 0;
      while (index < queue.length && seen.size < 30) {
        const target = queue[index++];
        if (seen.has(target)) continue;
        seen.add(target);
        status(scraperStatus, t('publish.fetchProgress', { current: seen.size, total: Math.min(30, Math.max(queue.length, seen.size)) }), 'busy');
        try {
          const response = await fetchTimed(target, { credentials: 'omit', redirect: 'follow' });
          const finalUrl = resourceUrl(response.url || target);
          if (!response.ok) throw new Error(t('publish.httpFailure', { status: response.status }));
          if (!isResource(finalUrl.href)) throw new Error(t('publish.redirectType'));
          const text = await readLimited(response, 1000000, t('publish.resourceLimit'));
          const type = finalUrl.pathname.split('.').pop().toLowerCase();
          state.resources.push({ url: finalUrl.href, type, text });
          const imports = ['js', 'mjs'].includes(type) ? findImports(text, 'js', finalUrl.href) : type === 'css' ? findImports(text, 'css', finalUrl.href) : [];
          imports.forEach((url) => { if (!seen.has(url) && queue.length + seen.size < 30) queue.push(url); });
        } catch (error) {
          state.resources.push({ url: target, type: new URL(target).pathname.split('.').pop(), error: error.message?.includes('Failed to fetch') ? t('publish.corsError') : error.message || t('publish.resourceFailed') });
        }
        renderResources();
      }
      const ok = state.resources.filter((item) => !item.error).length;
      status(scraperStatus, t('publish.scrapeCount', { ok, failed: state.resources.length - ok }), ok ? 'success' : 'error');
    } finally {
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
  });
  byId('scraperResults').addEventListener('click', (event) => {
    const button = event.target.closest('[data-scrape-index]');
    if (!button) return;
    const item = state.resources[Number(button.dataset.scrapeIndex)];
    if (!item || item.error) return;
    const anchor = document.createElement('a');
    anchor.href = URL.createObjectURL(new Blob([item.text], { type: 'text/plain;charset=utf-8' }));
    anchor.download = item.url.split('/').pop().split('?')[0] || `resource.${item.type}`;
    anchor.click();
    URL.revokeObjectURL(anchor.href);
  });
  byId('exportScrape').addEventListener('click', () => {
    const payload = state.resources.filter((item) => !item.error).map(({ url, type, text }) => ({ url, type, text }));
    if (!payload.length) return;
    const anchor = document.createElement('a');
    anchor.href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    anchor.download = 'sitesaver-scraped-resources.json';
    anchor.click();
    URL.revokeObjectURL(anchor.href);
  });
  byId('clearScrape').addEventListener('click', () => {
    state.resources = [];
    renderResources();
    status(scraperStatus, t('publish.scraperIdle'));
  });

  byId('runAudit').addEventListener('click', () => {
    const output = byId('auditResults');
    output.replaceChildren();
    output.hidden = false;
    const results = [];
    results.push({ pass: isResource('https://example.org/a.js') && isResource('https://example.org/a.css') && isResource('https://example.org/a.json') && isResource('https://example.org/a.webmanifest'), text: t('publish.testExtensions') });
    let privateBlocked = false;
    try { resourceUrl('http://127.0.0.1'); } catch (error) { privateBlocked = true; }
    results.push({ pass: privateBlocked, text: t('publish.testBadUrl') });
    results.push({ pass: (() => { try { return resourceUrl('https://example.org').protocol === 'https:'; } catch (error) { return false; } })(), text: t('publish.testValidUrl') });
    const panels = Array.from(document.querySelectorAll('[data-panel]'));
    const ids = Array.from(document.querySelectorAll('[id]')).map((element) => element.id);
    const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
    const brokenNav = Array.from(document.querySelectorAll('[data-view]')).filter((button) => button.dataset.view !== 'new' && !document.querySelector(`[data-panel="${button.dataset.view}"]`));
    const unlabeled = Array.from(document.querySelectorAll('input:not([type="hidden"]),select,textarea')).filter((control) => !control.labels?.length && !control.getAttribute('aria-label') && !control.closest('label'));
    const untitled = panels.filter((panel) => !panel.querySelector('h1,h2'));
    const structuralPass = duplicates.length === 0 && brokenNav.length === 0 && unlabeled.length === 0 && untitled.length === 0;
    results.push({ pass: structuralPass, text: t('publish.testDom', { panels: panels.length, duplicateIds: duplicates.length, brokenNav: brokenNav.length, unlabeled: unlabeled.length, untitled: untitled.length }) });
    const requiredControls = ['downloadForm', 'siteUrl', 'maxPages', 'formNotice', 'offlineModel', 'offlineInstall', 'offlinePrompt', 'offlineAsk', 'runScraper', 'exportScrape', 'runAudit', 'packageForgeForm', 'forgeScrapeUrl', 'forgeScrapeMode', 'forgeFetchMode', 'forgeProxySettings', 'forgeProxyEndpoint', 'forgeProxyConsent', 'forgeScrapeConsent', 'forgeStartScrape', 'forgeClearScrape', 'forgeDownloadManifest', 'forgeDownloadText', 'forgeCopyManifest', 'forgeScrapeResults', 'forgeScrapeLog', 'captureRulesForm', 'captureIncludeRule', 'captureExcludeRule', 'capturePreviewFrame', 'qwenTerminalForm', 'qwenTerminalInput', 'sovereignTerminalForm', 'sovereignTerminalInput', 'sovereignRepoRefresh', 'sovereignReportDownload'];
    const missingControls = requiredControls.filter((id) => !byId(id));
    results.push({ pass: missingControls.length === 0 && panels.length >= 9, text: t('publish.testCapabilities', { missing: missingControls.length ? missingControls.join(', ') : t('publish.noneMissing'), views: panels.length }) });
    const captureActions = ['png', 'print', 'rules', 'preview'].filter((action) => !document.querySelector(`[data-capture-action="${action}"]`));
    results.push({ pass: captureActions.length === 0, text: t('publish.testCaptureTools', { missing: captureActions.length ? captureActions.join(', ') : t('publish.noneMissing') }) });
    const appShell = Boolean(document.querySelector('script[type="module"][src="main.js"],script[type="module"][src="./main.js"]') && document.querySelector('link[rel="stylesheet"][href="styles.css"],link[rel="stylesheet"][href="./styles.css"]') && document.querySelector('link[rel="stylesheet"][href="packageforge.css"],link[rel="stylesheet"][href="./packageforge.css"]') && document.querySelector('link[rel="stylesheet"][href="developer-lab.css"],link[rel="stylesheet"][href="./developer-lab.css"]') && document.querySelector('[data-panel="packageforge"]') && document.querySelector('[data-panel="developerlab"]'));
    results.push({ pass: appShell, text: t('publish.testAppShell') });
    const viewNav = Array.from(document.querySelectorAll('.nav-item[data-view]'));
    let navigationFailures = 0;
    viewNav.forEach((button) => {
      button.click();
      const expected = button.dataset.view === 'new' ? 'dashboard' : button.dataset.view;
      if (document.querySelector(`[data-panel="${expected}"]`)?.hidden !== false) navigationFailures += 1;
    });
    byId('mainNavigation').querySelector('[data-view="publish"]')?.click();
    results.push({ pass: viewNav.length >= 8 && navigationFailures === 0, text: t('publish.testNavigation', { count: viewNav.length, failed: navigationFailures }) });
    results.forEach((result) => {
      const line = document.createElement('div');
      line.className = 'audit-line';
      line.dataset.pass = String(result.pass);
      line.textContent = `${result.pass ? t('publish.pass') : t('publish.check')} · ${result.text}`;
      output.append(line);
    });
    const passed = results.filter((result) => result.pass).length;
    const summary = document.createElement('div');
    summary.className = 'audit-line audit-summary';
    summary.textContent = t('publish.auditSummary', { passed, failed: results.length - passed });
    output.prepend(summary);
  });
  byId('runAudit').click();
}
