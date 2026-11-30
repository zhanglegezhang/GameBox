/* Tauri 桥：把 Rust 命令包成 window.api，界面层不直接碰 Tauri API */
(() => {
  const T = window.__TAURI__;
  if (!T) return;
  const invoke = T.core.invoke;
  const appWindow = T.window.getCurrentWindow();

  window.api = {
    win: {
      minimize: () => appWindow.minimize(),
      toggleMaximize: async () => {
        const max = await appWindow.isMaximized();
        await (max ? appWindow.unmaximize() : appWindow.maximize());
        return !max;
      },
      close: () => appWindow.close(),
      setFullscreen: (on) => appWindow.setFullscreen(!!on)
    },
    data: {
      read: () => invoke('read_store'),
      write: (data) => invoke('write_store', { data })
    },
    games: {
      list: () => invoke('list_games'),
      import: () => invoke('import_game'),
      openFolder: () => invoke('open_games_dir')
    },
    app: {
      info: () => invoke('app_info'),
      startupGame: () => invoke('startup_game')
    },
    onWindowState: (cb) => {
      const emit = async () => {
        try {
          cb({
            maximized: await appWindow.isMaximized(),
            fullscreen: await appWindow.isFullscreen()
          });
        } catch (e) { /* 窗口正在销毁 */ }
      };
      appWindow.onResized(emit);
      emit();
      return () => {};
    }
  };

})();
