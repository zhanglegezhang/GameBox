const sessionDialog = document.querySelector('#session-dialog');

function sessionChoice(title, note, primary, secondary, { focusCancel = false } = {}) {
  if (sessionDialog.open) return Promise.resolve('cancel');
  sessionDialog.querySelector('#session-title').textContent = title;
  sessionDialog.querySelector('#session-note').textContent = note;
  const main = sessionDialog.querySelector('#session-primary');
  main.textContent = primary;
  const other = sessionDialog.querySelector('#session-secondary');
  other.hidden = !secondary;
  other.textContent = secondary || '';
  const cancel = sessionDialog.querySelector('button[value="cancel"]');
  cancel.autofocus = focusCancel;
  main.autofocus = !focusCancel;
  const initial = focusCancel ? cancel : main;
  sessionDialog.returnValue = 'cancel';
  return new Promise(resolve => {
    sessionDialog.addEventListener('close', () => resolve(sessionDialog.returnValue), { once: true });
    sessionDialog.showModal();
    initial.focus();
  });
}

async function confirmRestart(game, { fromMenu = false } = {}) {
  if (fromMenu && game.id === 'jelly') return true;
  const choice = await sessionChoice('重新开始？', '将清除《' + game.name + '》当前对局的进度。', '确认重新开始');
  return choice === 'primary';
}

function checkpointError(error) {
  const message = String(error);
  if (message.includes('CHECKPOINT_CONFLICT')) return '另一个窗口已更新这局存档。请返回游戏库后重新打开。';
  if (message.includes('CHECKPOINT_CORRUPT')) return '存档文件损坏，无法读取有效进度。';
  return '存档读写失败，请检查存储空间和数据目录后重试。';
}

// 每个 iframe 有独立的通道和写入版本，避免旧窗口的延迟消息覆盖新局。
class GameCheckpoint {
  constructor(game, saved) {
    this.game = game;
    this.revision = saved.revision;
    this.initial = saved.snapshot;
    this.token = crypto.randomUUID();
    this.origin = new URL(game.entryUrl).origin;
    this.pending = Promise.resolve();
    this.queue = [];
    this.writing = false;
    this.started = false;
    this.lastIntent = undefined;
    this.failed = null;
  }

  send(action, fields = {}) {
    document.querySelector('#frame').contentWindow.postMessage({
      source: 'shell', type: 'checkpoint', token: this.token, action, ...fields
    }, this.origin);
  }

  write(snapshot) {
    this.lastIntent = snapshot;
    // 慢盘上只保留最新的待写棋盘；结束/重开的清档操作仍按原顺序执行。
    const tail = this.queue.at(-1);
    if (snapshot !== null && tail && tail.snapshot !== null) {
      tail.snapshot = snapshot;
      return tail.work;
    }
    const entry = { snapshot };
    entry.work = new Promise((resolve, reject) => {
      entry.resolve = resolve;
      entry.reject = reject;
    });
    this.queue.push(entry);
    this.pending = entry.work.catch(() => {});
    if (!this.writing) this.drain();
    return entry.work;
  }

  async drain() {
    this.writing = true;
    const api = window.api.checkpoints;
    while (this.queue.length) {
      const entry = this.queue.shift();
      try {
        const result = entry.snapshot === null
          ? await api.clear(this.game.id, this.revision)
          : await api.put(this.game.id, this.revision, entry.snapshot);
        this.revision = result.revision;
        this.failed = null;
        entry.resolve();
      } catch (error) {
        if (String(error) !== String(this.failed)) toast(checkpointError(error));
        this.failed = error;
        entry.reject(error);
      }
    }
    this.writing = false;
  }

  async flush() {
    if (!this.started) return;
    // 重开与离开紧邻时，先通知游戏开新局，再向它索取离开快照。
    if (this.restartCommit) await this.restartCommit;
    const request = crypto.randomUUID();
    const snapshot = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.onFlush = null;
        reject(new Error('游戏未响应保存请求，请重试。'));
      }, 4500);
      this.onFlush = data => {
        if (data.request !== request) return;
        clearTimeout(timer);
        this.onFlush = null;
        resolve(data.snapshot);
      };
      this.send('flush', { request });
    });
    await this.pending;
    if (snapshot != null) await this.write(snapshot);
    else if (this.failed && this.lastIntent !== undefined) await this.write(this.lastIntent);
  }

  receive(event) {
    const data = event.data;
    if (data.token !== this.token || event.origin !== this.origin) return;
    if (data.action === 'hello' && !this.started) {
      this.started = true;
      this.send('init', { snapshot: this.initial });
      this.initial = null;
    } else if (data.action === 'flushed') {
      this.onFlush?.(data);
    } else if (data.action === 'clear') {
      this.write(null);
    } else if (data.action === 'save' && data.snapshot?.game === this.game.id) {
      this.write(data.snapshot);
    } else if (data.action === 'ask-restart' || data.action === 'invalid') {
      this.chooseRestart(data).catch(error => toast(checkpointError(error)));
    }
  }

  async chooseRestart({ action, fromPauseMenu }) {
    if (this.choosing) return;
    this.choosing = true;
    const invalid = action === 'invalid';
    try {
      const choice = invalid
        ? await sessionChoice('这局进度无法恢复', '可以返回游戏库保留存档，或确认重新开始。', '返回游戏库', '重新开始')
        : 'secondary';
      if (state.current?.checkpoint !== this) return;
      if (choice !== 'secondary' || !(await confirmRestart(this.game, { fromMenu: invalid || fromPauseMenu === true }))) {
        if (invalid) await exitGame();
        else this.send('cancel');
        return;
      }
      if (state.current?.checkpoint !== this) return;
      if (state.leaving) {
        if (!invalid) this.send('cancel');
        return;
      }
      this.restartCommit = this.write(null).then(() => this.send('restart'));
      await this.restartCommit;
    } catch (error) {
      if (!invalid) this.send('cancel');
      throw error;
    } finally {
      this.restartCommit = null;
      this.choosing = false;
    }
  }
}

async function prepareCheckpoint(game) {
  if (!game.builtin || !['jelly', 'tetris'].includes(game.id)) return { checkpoint: null, resumed: false };
  let saved;
  try {
    saved = await window.api.checkpoints.load(game.id);
  } catch (error) {
    if (!String(error).includes('CHECKPOINT_CORRUPT')) throw error;
    const action = await sessionChoice('存档无法读取', '这局的存档和备用副本都已损坏。', '返回游戏库', '重新开始');
    if (action !== 'secondary' || !(await confirmRestart(game, { fromMenu: true }))) return null;
    saved = await window.api.checkpoints.discardCorrupt(game.id);
  }
  let resumed = false;
  while (saved.snapshot) {
    const score = Number(saved.snapshot.score);
    const choice = await sessionChoice('继续《' + game.name + '》？',
      '上次对局尚未结束。' + (Number.isFinite(score) ? '得分 ' + score + '。' : ''), '继续上局', '重新开始');
    if (choice === 'primary') { resumed = true; break; }
    if (choice !== 'secondary') return null;
    if (await confirmRestart(game, { fromMenu: true })) {
      saved = await window.api.checkpoints.clear(game.id, saved.revision);
      break;
    }
  }
  return { checkpoint: new GameCheckpoint(game, saved), resumed };
}
