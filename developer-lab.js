const REPO = 'onegayunicorn/sovereign-mirror-pipeline-frontend';
const REPO_URL = `https://github.com/${REPO}`;

export function initDeveloperLab({ t }) {
  const qOutput = document.getElementById('qwenTerminalOutput');
  const sovOutput = document.getElementById('sovereignTerminalOutput');
  const qForm = document.getElementById('qwenTerminalForm');
  const sovForm = document.getElementById('sovereignTerminalForm');
  const repoStatus = document.getElementById('sovereignRepoStatus');
  const reportButton = document.getElementById('sovereignReportDownload');
  const history = [];

  function line(output, text, tone = 'plain') {
    const item = document.createElement('div');
    item.className = 'devlab-line';
    item.dataset.tone = tone;
    item.textContent = text;
    output.append(item);
    output.scrollTop = output.scrollHeight;
  }

  function runQwen(raw) {
    const text = raw.trim();
    if (!text) return;
    line(qOutput, `guest@sphere:/$ ${text}`, 'accent');
    history.push(text);
    const [command, ...args] = text.split(/\s+/);
    const arg = args.join(' ');
    if (command === 'help') {
      line(qOutput, t('developerLab.qwenHelp'), 'muted');
    } else if (command === 'clear') {
      qOutput.replaceChildren();
    } else if (command === 'whoami') {
      line(qOutput, t('developerLab.guestIdentity'), 'good');
    } else if (command === 'pwd') {
      line(qOutput, '/', 'muted');
    } else if (command === 'date') {
      line(qOutput, new Date().toLocaleString(), 'muted');
    } else if (command === 'echo') {
      line(qOutput, arg);
    } else if (command === 'theme') {
      line(qOutput, t('developerLab.themeHint'), 'muted');
    } else if (command === 'history') {
      line(qOutput, history.length ? history.slice(-12).join('  ·  ') : t('developerLab.noHistory'), 'muted');
    } else if (command === 'repo') {
      window.open(REPO_URL, '_blank', 'noopener,noreferrer');
      line(qOutput, t('developerLab.repoOpened'), 'good');
    } else {
      line(qOutput, t('developerLab.commandMissing', { command }), 'error');
    }
  }

  function runSovereign(raw) {
    const text = raw.trim();
    if (!text) return;
    line(sovOutput, `sovereign@browser:~$ ${text}`, 'accent');
    const [command, ...args] = text.split(/\s+/);
    if (command === 'help') {
      line(sovOutput, t('developerLab.sovereignHelp'), 'muted');
    } else if (command === 'status') {
      line(sovOutput, t('developerLab.localStatus'), 'good');
      line(sovOutput, t('developerLab.noNativeBuild'), 'muted');
    } else if (command === 'device') {
      line(sovOutput, `${navigator.platform || t('developerLab.unknown')} · ${navigator.hardwareConcurrency || '?'} ${t('developerLab.cores')}`, 'muted');
    } else if (command === 'repo') {
      window.open(REPO_URL, '_blank', 'noopener,noreferrer');
      line(sovOutput, t('developerLab.repoOpened'), 'good');
    } else if (command === 'report') {
      downloadReport();
      line(sovOutput, t('developerLab.reportReady'), 'good');
    } else if (command === 'clear') {
      sovOutput.replaceChildren();
    } else {
      line(sovOutput, t('developerLab.commandMissing', { command }), 'error');
    }
  }

  function downloadReport() {
    const report = {
      schemaVersion: '1.0',
      product: 'SiteSaver Developer Lab',
      createdAt: new Date().toISOString(),
      runtime: 'browser-only',
      capabilities: ['local terminal simulation', 'browser capability summary', 'repository link'],
      limitations: ['no host shell access', 'no Android SDK/NDK in the browser', 'repository source files are not available in the public root'],
      repository: REPO_URL
    };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'sitesaver-developer-lab-report.json';
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  qForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = document.getElementById('qwenTerminalInput');
    runQwen(input.value);
    input.value = '';
  });
  sovForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = document.getElementById('sovereignTerminalInput');
    runSovereign(input.value);
    input.value = '';
  });
  document.querySelectorAll('[data-terminal-command]').forEach((button) => button.addEventListener('click', () => {
    const target = button.dataset.terminalTarget === 'qwen' ? qOutput : sovOutput;
    if (button.dataset.terminalTarget === 'qwen') runQwen(button.dataset.terminalCommand);
    else runSovereign(button.dataset.terminalCommand);
    target.focus?.();
  }));
  reportButton.addEventListener('click', downloadReport);
  document.getElementById('sovereignRepoRefresh').addEventListener('click', async () => {
    repoStatus.textContent = t('developerLab.repoChecking');
    try {
      const response = await fetch(`https://api.github.com/repos/${REPO}`, {
        headers: { Accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) throw new Error(String(response.status));
      const data = await response.json();
      repoStatus.textContent = t('developerLab.repoVerified', {
        updated: data.updated_at ? new Date(data.updated_at).toLocaleDateString() : t('developerLab.unknown'),
        stars: Number(data.stargazers_count) || 0,
        license: data.license?.spdx_id || t('developerLab.unknown')
      });
      line(sovOutput, t('developerLab.repoCheckSuccess'), 'good');
    } catch (error) {
      repoStatus.textContent = t('developerLab.repoUnavailable');
      line(sovOutput, t('developerLab.repoCheckError'), 'error');
    }
  });
  line(qOutput, t('developerLab.qwenWelcome'), 'muted');
  line(sovOutput, t('developerLab.sovereignWelcome'), 'muted');
}
