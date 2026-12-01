/* 每个内置游戏负责捕获棋盘。桌面外壳负责读写和确认替换存档。 */
(() => {
  'use strict';
  const token = new URLSearchParams(location.search).get('session');
  const desktop = Boolean(token && window.parent !== window);
  let game;
  let phase = 'waiting';
  let lastSnapshot;
  let resumeOnCancel;
  let scheduled = false;
  let timer;

  function send(action, data = {}) {
    window.parent.postMessage({ source: 'gamebox', type: 'checkpoint', token, action, ...data }, '*');
  }

  function save() {
    scheduled = false;
    clearTimeout(timer);
    timer = null;
    if (!desktop || phase !== 'running') return;
    const snapshot = game.capture();
    if (!snapshot) return;
    const json = JSON.stringify(snapshot);
    if (json === lastSnapshot) return;
    lastSnapshot = json;
    send('save', { snapshot });
  }

  function changed(urgent = false) {
    if (!desktop || phase !== 'running') return;
    if (urgent && !scheduled) {
      scheduled = true;
      queueMicrotask(save);
    } else if (!scheduled && timer == null) {
      timer = setTimeout(save, 240);
    }
  }

  function begin(snapshot) {
    phase = 'running';
    resumeOnCancel = undefined;
    lastSnapshot = undefined;
    try {
      if (snapshot == null) game.newGame();
      else game.restore(snapshot);
      changed(true);
    } catch (error) {
      phase = 'invalid';
      send('invalid');
    }
  }

  function cancelRestart() {
    phase = 'running';
    const resume = resumeOnCancel;
    resumeOnCancel = undefined;
    resume?.();
  }

  window.addEventListener('message', event => {
    const data = event.data;
    if (!desktop || event.source !== window.parent || !game || data?.source !== 'shell' ||
        data.type !== 'checkpoint' || data.token !== token) return;
    if (data.action === 'init' && phase === 'waiting') {
      begin(data.snapshot);
    } else if (data.action === 'restart' && (phase === 'confirming' || phase === 'invalid')) {
      begin(null);
    } else if (data.action === 'cancel' && phase === 'confirming') {
      cancelRestart();
    } else if (data.action === 'flush') {
      if (phase === 'running') game.freeze();
      // 即使最近的自动保存失败，离开前也重新提交当前完整状态。
      const snapshot = phase === 'running' || phase === 'confirming' ? game.capture() : null;
      send('flushed', { request: data.request, snapshot });
    }
  });

  window.GameSession = {
    start(adapter) {
      game = adapter;
      if (!desktop) {
        phase = 'running';
        game.newGame();
        return;
      }
      send('hello');
      // 下落、锁定及动画计时也属于进度，即使没有按键也会变化。
      setInterval(save, 1000);
    },
    changed,
    ended() {
      if (!desktop || phase !== 'running') return;
      lastSnapshot = undefined;
      send('clear');
    },
    requestRestart({ fromPauseMenu = false } = {}) {
      if (phase !== 'running') return;
      resumeOnCancel = game.freeze('restart');
      if (!desktop) {
        if (fromPauseMenu || window.confirm('重新开始会放弃当前对局，确定重新开始吗？')) begin(null);
        else cancelRestart();
        return;
      }
      save();
      phase = 'confirming';
      send('ask-restart', { fromPauseMenu });
    }
  };
})();
