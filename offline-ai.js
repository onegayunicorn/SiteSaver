const MODELS = {
  'small': { id: 'onnx-community/SmolLM2-135M-Instruct-ONNX', size: '181 MB', repo: 'https://huggingface.co/onnx-community/SmolLM2-135M-Instruct-ONNX' },
  'medium': { id: 'onnx-community/SmolLM2-360M-Instruct-ONNX', size: '386 MB', repo: 'https://huggingface.co/onnx-community/SmolLM2-360M-Instruct-ONNX' }
};
const MODULE_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3';
const CACHE_KEY = 'sitesaver-offline-models-v1';

export function initOfflineAI({ t, read, write }) {
  const modelSelect = document.getElementById('offlineModel');
  const installButton = document.getElementById('offlineInstall');
  const askButton = document.getElementById('offlineAsk');
  const promptInput = document.getElementById('offlinePrompt');
  const answer = document.getElementById('offlineAnswer');
  const status = document.getElementById('offlineStatus');
  const installedLabel = document.getElementById('offlineInstalled');
  const sizeLabel = document.getElementById('offlineModelSize');
  const repoLink = document.getElementById('offlineModelLink');
  let pipelineFactory = null;
  let activePipeline = null;
  let loadedId = '';
  let cached = {};
  let busy = false;
  const setStatus = (message, state = '') => {
    status.textContent = message;
    if (state) status.dataset.state = state;
    else delete status.dataset.state;
  };
  const setModelDetails = () => {
    const model = MODELS[modelSelect.value] || MODELS.small;
    sizeLabel.textContent = model.size;
    repoLink.href = model.repo;
    installedLabel.textContent = loadedId === model.id ? t('offline.active') : cached[modelSelect.value] ? t('offline.cached') : t('offline.notInstalled');
    installButton.textContent = cached[modelSelect.value] ? t('offline.loadModel') : t('offline.downloadModel');
    installButton.disabled = busy;
    askButton.disabled = busy || loadedId !== model.id;
    return model;
  };
  const readCacheState = async () => {
    try {
      const raw = await read(CACHE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) cached = parsed;
    } catch (error) { cached = {}; }
    setModelDetails();
  };
  const loadFactory = async () => {
    if (pipelineFactory) return pipelineFactory;
    const library = await import(MODULE_URL);
    if (typeof library.pipeline !== 'function') throw new Error(t('offline.runtimeError'));
    pipelineFactory = library.pipeline;
    return pipelineFactory;
  };
  const setupPipeline = async () => {
    const selected = modelSelect.value;
    const model = MODELS[selected] || MODELS.small;
    if (loadedId === model.id && activePipeline) return activePipeline;
    const pipeline = await loadFactory();
    setStatus(t('offline.preparing'), 'busy');
    activePipeline = await pipeline('text-generation', model.id, {
      dtype: 'q4',
      progress_callback: (event) => {
        if (!event || typeof event !== 'object') return;
        const percent = Number.isFinite(event.progress) ? Math.max(0, Math.min(100, Math.round(event.progress))) : null;
        const name = String(event.file || event.name || '').split('/').pop().slice(0, 60);
        setStatus(percent === null ? t('offline.downloadingFile', { name }) : t('offline.downloadingProgress', { percent }), 'busy');
      }
    });
    loadedId = model.id;
    cached[selected] = true;
    try { await write(CACHE_KEY, cached, { sync: false }); } catch (error) { /* model loading is still usable for this visit */ }
    installedLabel.textContent = t('offline.active');
    installButton.textContent = t('offline.loadModel');
    setStatus(t('offline.ready'), 'success');
    return activePipeline;
  };
  modelSelect.addEventListener('change', () => {
    try { activePipeline?.dispose?.(); } catch (error) { /* release is best effort */ }
    activePipeline = null;
    loadedId = '';
    answer.textContent = '';
    setModelDetails();
    setStatus(t(cached[modelSelect.value] ? 'offline.cachedHint' : 'offline.installHint'));
  });
  installButton.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    installButton.disabled = true;
    askButton.disabled = true;
    setModelDetails();
    try {
      await setupPipeline();
      setStatus(t('offline.ready'), 'success');
    } catch (error) {
      activePipeline = null;
      loadedId = '';
      setStatus(t('offline.loadError'), 'error');
      installButton.disabled = false;
    } finally {
      busy = false;
      setModelDetails();
    }
  });
  askButton.addEventListener('click', async () => {
    const prompt = promptInput.value.trim();
    if (!prompt) { setStatus(t('offline.promptRequired'), 'error'); promptInput.focus(); return; }
    if (busy) return;
    busy = true;
    askButton.disabled = true;
    installButton.disabled = true;
    answer.textContent = '';
    setStatus(t('offline.thinking'), 'busy');
    try {
      const generator = await setupPipeline();
      const result = await generator([{ role: 'user', content: prompt.slice(0, 2000) }], { max_new_tokens: 180, do_sample: false, temperature: 0.2 });
      const generated = Array.isArray(result) ? result[0]?.generated_text : result?.generated_text;
      const text = typeof generated === 'string' ? generated : Array.isArray(generated) ? generated.map((item) => item.content || '').join('\n') : '';
      answer.textContent = text.trim() || t('offline.emptyAnswer');
      setStatus(t('offline.answerReady'), 'success');
    } catch (error) {
      setStatus(t('offline.generateError'), 'error');
    } finally {
      busy = false;
      setModelDetails();
    }
  });
  readCacheState();
  setModelDetails();
  setStatus(t('offline.installHint'));
}
