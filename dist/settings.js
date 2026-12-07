(() => {
  const byId = id => document.getElementById(id);
  const dialog = byId('settings-dialog');
  const check = byId('check-update');
  const apply = byId('apply-update');
  const progress = byId('update-download');
  const source = byId('release-repo');
  const status = byId('update-status');
  const link = byId('release-link');
  const official = document.querySelector('meta[name="release-repository"]').content.trim();
  const preference = 'prompt-manager.release-repository';
  const installed = byId('client-version').textContent.trim();
  let pending;
  let offeredTag = '', updateState = '';

  function showUpdate(state, message, percent) {
    updateState = state;
    check.hidden = true;
    apply.hidden = false;
    apply.disabled = state === 'downloading' || state === 'installing';
    apply.textContent = {available:'下载更新', downloading:'下载中…', ready:'重启并更新', installing:'正在安装…', error:'重新下载'}[state];
    progress.hidden = state !== 'downloading';
    if (Number.isFinite(percent)) progress.value = Math.max(0, Math.min(100, percent));
    else progress.removeAttribute('value');
    status.textContent = message;
    link.hidden = state !== 'error';
    link.textContent = '前往发布页手动下载';
  }

  window.addEventListener('pm-update', event => {
    const data = event.detail;
    if (!offeredTag || !data) return;
    if (data.state === 'handoff') {
      reset();
      status.textContent = data.message || '系统安装器已打开，请按系统提示完成安装。';
      return;
    }
    if (!['downloading','ready','installing','error'].includes(data.state)) return;
    const messages = {
      downloading:'正在下载并校验更新，可关闭设置继续工作。',
      ready:'更新已下载并校验。现在可以安装，也可以稍后回来。',
      installing:'正在安装更新…',
      error:'更新失败，可以重试或手动下载。'
    };
    showUpdate(data.state, data.message || messages[data.state], data.progress);
    if (data.state === 'ready' && data.actionLabel) apply.textContent = data.actionLabel;
  });

  apply.addEventListener('click', async () => {
    if (!offeredTag || apply.disabled) return;
    try {
      if (updateState === 'ready') {
        if (typeof pendingRecovery !== 'undefined' && pendingRecovery) {
          status.textContent = '有待同步的草稿，请先处理工作区冲突，再安装更新。';
          return;
        }
        showUpdate('installing', '正在准备安装…');
        await window.promptManagerUpdater.install();
      } else {
        showUpdate('downloading','正在下载并校验更新，可关闭设置继续工作。');
        await window.promptManagerUpdater.prepare(offeredTag);
      }
    } catch {
      showUpdate('error', '无法启动更新，可以重试或手动下载。');
    }
  });

  function repository(value) {
    const match = /^(?:https:\/\/github\.com\/)?([a-z0-9][a-z0-9-]*\/[a-z0-9._-]+)\/?$/i.exec(value.trim());
    return match && !['.', '..'].includes(match[1].split('/')[1]) ? match[1] : '';
  }

  function versionParts(value) {
    const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\+[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?$/.exec(value);
    return match && match.slice(1, 4).map(BigInt);
  }

  async function latestRelease(repo, signal) {
    const options = {credentials: 'omit', cache: 'no-cache', signal};
    const api = 'https://api.github.com/repos/' + repo + '/releases/latest';
    let response;
    try {
      response = await fetch(api, options);
    } catch (error) {
      if (signal.aborted || repo !== official) throw error;
    }
    if (repo === official && (!response || [403, 429].includes(response.status) || response.status >= 500)) {
      response = await fetch('https://raw.githubusercontent.com/' + repo + '/HEAD/updates/stable.json', options);
    }
    if (response.status === 404) throw Error('未找到公开发行版，请查看发布页。');
    if (!response.ok) throw Error('暂时无法取得版本信息，请查看发布页。');
    return response.json();
  }

  if (official) {
    byId('update-source').hidden = true;
    const repo = repository(official);
    if (repo) {
      byId('official-repo').href = 'https://github.com/' + repo;
      byId('official-repo').textContent = repo;
      byId('official-source').hidden = false;
    }
  } else {
    try { source.value = localStorage.getItem(preference) || ''; } catch {}
  }

  function reset() {
    pending?.abort();
    pending = null;
    offeredTag = updateState = '';
    apply.hidden = progress.hidden = true;
    check.hidden = false;
    check.disabled = false;
    link.hidden = true;
    link.removeAttribute('href');
    status.textContent = official || source.value.trim() ? '' : '尚未配置 GitHub 发布仓库。';
  }
  reset();
  source.addEventListener('input', reset);
  byId('open-settings').addEventListener('click', () => dialog.showModal());
  dialog.addEventListener('close', () => { if (pending) reset(); });

  check.addEventListener('click', async () => {
    reset();
    const repo = repository(official || source.value);
    if (!repo) {
      status.textContent = '请填写 GitHub 仓库地址，格式为「用户名/仓库名」。';
      if (!official) { byId('update-source').open = true; source.focus(); }
      return;
    }
    if (!official) {
      source.value = repo;
      try { localStorage.setItem(preference, repo); } catch {}
    }
    const request = new AbortController();
    pending = request;
    const timeout = setTimeout(() => request.abort(), 12000);
    check.disabled = true;
    status.textContent = '正在检查 GitHub 上的最新正式版…';
    try {
      const release = await latestRelease(repo, request.signal);
      if (pending !== request) return;
      const latest = versionParts(release.tag_name);
      const current = versionParts(installed);
      if (!current || !latest || release.draft || release.prerelease) throw Error('发布标签无法识别，请使用 v0.1.0 格式的正式版。');
      const index = latest.findIndex((part, i) => part !== current[i]);
      if (index === -1 || latest[index] < current[index]) {
        status.textContent = index === -1 ? '当前已是最新正式版。' : '当前版本高于已发布的正式版。';
        return;
      }
      const assets = Array.isArray(release.assets) ? release.assets : [];
      const candidates = /Windows/i.test(navigator.userAgent)
        ? ['Prompt-Manager-Windows-x64-Setup.exe', 'Prompt-Manager-Windows-x64.zip']
        : /Macintosh/i.test(navigator.userAgent)
          ? ['Prompt-Manager-macOS-universal.pkg', 'Prompt-Manager-macOS-universal.zip'] : [];
      const filename = candidates.find(name => assets.some(asset => asset.name === name && asset.state === 'uploaded'));
      const base = 'https://github.com/' + repo + '/releases/';
      const tag = encodeURIComponent(release.tag_name);
      link.href = filename ? base + 'download/' + tag + '/' + filename : base + 'tag/' + tag;
      if (filename && repo === 'bighungryfish/Prompt-Manager' && repo === official &&
          /^v\d+\.\d+\.\d+$/.test(release.tag_name) && window.promptManagerUpdater) {
        offeredTag = release.tag_name;
        link.href = base + 'tag/' + tag;
        showUpdate('available', '发现新版本 ' + offeredTag + '。下载期间可以继续编辑。');
        return;
      }
      link.textContent = filename ? '下载新版' : '查看发布页';
      const nextStep = !filename ? '请前往发布页查看更新内容与下载选项。'
        : filename.endsWith('.zip') ? '下载后退出客户端，解压并替换原应用。' : '下载后退出客户端，打开安装包完成更新。';
      status.textContent = '发现新版本 ' + release.tag_name + '。' + nextStep;
      link.hidden = false;
    } catch (error) {
      if (pending === request) {
        status.textContent = request.signal.aborted ? '检查超时，请查看发布页或重试。'
          : error instanceof TypeError ? '连接失败，可直接打开发布页。' : error.message;
        link.href = 'https://github.com/' + repo + '/releases/latest';
        link.textContent = '查看发布页';
        link.hidden = false;
      }
    } finally {
      clearTimeout(timeout);
      if (pending === request) { pending = null; check.disabled = false; }
    }
  });
})();
