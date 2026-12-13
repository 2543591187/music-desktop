// 桌面歌词窗口 preload（2026-12-13）
// 只暴露：接收当前歌词行推送 + 发送关闭命令。无 node 能力。
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lyricWin', {
  onLine: (cb) => ipcRenderer.on('lyric:line', (_e, d) => cb(d)),
  onClear: (cb) => ipcRenderer.on('lyric:clear', () => cb()),
  sendCmd: (cmd) => ipcRenderer.send('lyric:cmd', cmd),
  isLyric: true,
});