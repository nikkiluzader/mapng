// What the page sees of the desktop app: window.mapngDesktop
// (services/platform/desktop.js is its only user).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mapngDesktop', {
  info: () => ipcRenderer.invoke('desktop:info'),
  // what the app has connected to since it started: [{ host, count, failed, blocked, listed, kind }]
  networkActivity: () => ipcRenderer.invoke('network:activity'),
  // the first-run welcome is answered (updates: check automatically or not)
  welcomeDone: (answers) => ipcRenderer.invoke('desktop:welcomeDone', answers),
  // (the window's language, for the app's own menu)
  setLanguage: (language) => ipcRenderer.invoke('desktop:setLanguage', language),
  // (the origin of the user's own Overpass server, so the app's address guard lets it through)
  setOwnServer: (origin) => ipcRenderer.invoke('desktop:setOwnServer', origin),
  // Setup > Downloads and storage: { cacheGB, downloadKBps, bytes: { downloads, exportPieces, terrains, levels } }
  storage: () => ipcRenderer.invoke('desktop:storage'),
  // (the folders' sizes, counted in the background; fresh: count again, the folders changed)
  storageSizes: (opts) => ipcRenderer.invoke('desktop:storageSizes', opts),
  setStorage: (patch) => ipcRenderer.invoke('desktop:setStorage', patch),
  clearCache: () => ipcRenderer.invoke('desktop:clearCache'),
  chooseModsFolder: () => ipcRenderer.invoke('desktop:chooseModsFolder'),
  showItem: (file) => ipcRenderer.invoke('desktop:showItem', file),
  beginJob: () => ipcRenderer.invoke('job:begin'),
  writeJobFile: (jobId, name, bytes, append) => ipcRenderer.invoke('job:write', jobId, name, bytes, append),
  runJob: (jobId, job, onProgress) => {
    const listener = (_event, id, progress) => { if (id === jobId) onProgress?.(progress); };
    ipcRenderer.on('job:progress', listener);
    return ipcRenderer.invoke('job:run', jobId, job).finally(() => ipcRenderer.removeListener('job:progress', listener));
  },
  cancelJob: (jobId) => ipcRenderer.invoke('job:cancel', jobId),
  // system usage each second: { cpu (0–1), cores, memTotal, memFree, app,
  // export: { rss, heapLimit, cores } | null } (bytes)
  onUsage: (callback) => {
    const listener = (_event, usage) => callback(usage);
    ipcRenderer.on('desktop:usage', listener);
    return () => ipcRenderer.removeListener('desktop:usage', listener);
  },
  cleanupJob: (jobId) => ipcRenderer.invoke('job:cleanup', jobId),
  linkTerrainFile: (jobId, name, terrainId, file) => ipcRenderer.invoke('job:linkTerrainFile', jobId, name, terrainId, file),
  // Generate Data in a Node process: resolves { id, seconds, width, height }
  // or { id, cancelled }; onStarted(id) first (for cancelTerrain), then
  // onProgress(update) with what the page's loading screen shows
  generateTerrain: (params, { onStarted, onProgress } = {}) => {
    let id = null;
    const started = (_event, startedId) => { if (id === null) { id = startedId; onStarted?.(startedId); } };
    const progress = (_event, progressId, update) => { if (progressId === id) onProgress?.(update); };
    ipcRenderer.on('terrain:started', started);
    ipcRenderer.on('terrain:progress', progress);
    return ipcRenderer.invoke('terrain:generate', params).finally(() => {
      ipcRenderer.removeListener('terrain:started', started);
      ipcRenderer.removeListener('terrain:progress', progress);
    });
  },
  cancelTerrain: (id) => ipcRenderer.invoke('terrain:cancel', id),
  // the export's data step for a generated terrain: resolves { result, sources }; onProgress({ text, fraction })
  prefetchExportData: (terrainId, options, onProgress) => {
    const reqId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const listener = (_event, id, progress) => { if (id === reqId) onProgress?.(progress); };
    ipcRenderer.on('data:progress', listener);
    return ipcRenderer.invoke('data:prefetch', reqId, terrainId, options).finally(() => ipcRenderer.removeListener('data:progress', listener));
  },
  // the levels sidebar: { folder, appVersion, levels: [...] }
  listLevels: () => ipcRenderer.invoke('levels:list'),
  // the official test levels into the mods folder: { ok, installed, error }; progress (p) => {} with { file, done, total }
  downloadTestLevels: (onProgress) => {
    const listener = (_e, p) => { try { onProgress?.(p); } catch { /* the page's own */ } };
    ipcRenderer.on('levels:testProgress', listener);
    return ipcRenderer.invoke('levels:downloadTestLevels').finally(() => ipcRenderer.removeListener('levels:testProgress', listener));
  },
  showLevelInFolder: (zipName) => ipcRenderer.invoke('levels:showInFolder', zipName),
  // a level's export report (export_report.md, or .txt in older levels), as text (null when the zip or the report is not there)
  levelExportReport: (zipName) => ipcRenderer.invoke('levels:exportReport', zipName),
  // a level's two reports for "Save report": { level, md, json } (json: export_report.json with the map data), or null
  levelReportFiles: (zipName, levelName) => ipcRenderer.invoke('levels:reportFiles', zipName, levelName),
  // "Check level": the exported zip in the mods folder looked over: { ok, problems, changed }
  verifyLevel: (file, size) => ipcRenderer.invoke('levels:verify', file, size),
  // a level's last exports, newest first: [{ at, kind, seconds, changed, slowest, reused, downloaded, ... }]
  levelHistory: (levelName, limit) => ipcRenderer.invoke('levels:history', levelName, limit),
  showLevelData: (levelName) => ipcRenderer.invoke('levels:showData', levelName),
  // the level's zip and saved project to the Recycle Bin / Trash: resolves { ok }
  deleteLevel: (zipName, levelName) => ipcRenderer.invoke('levels:delete', zipName, levelName),
  // a level's saved settings for "Modify" ({ center, resolution, generationOptions, options, ... } or null)
  levelProject: (levelName) => ipcRenderer.invoke('levels:project', levelName),
  // resolves { ok, path, replayed, seconds, fromSaved, downloaded } or { cancelled }; onProgress({ phase, update })
  // (personal: the window's own key and servers, { gpxzApiKey, localStorage }: never saved with a level)
  rebuildLevel: (zipName, levelName, onProgress, personal) => {
    const listener = (_event, name, progress) => { if (name === levelName) onProgress?.(progress); };
    ipcRenderer.on('levels:progress', listener);
    return ipcRenderer.invoke('levels:rebuild', zipName, levelName, personal).finally(() => ipcRenderer.removeListener('levels:progress', listener));
  },
  cancelRebuild: (levelName) => ipcRenderer.invoke('levels:cancel', levelName),
  // crash and problem reports (desktop/crashReports.js): pending crash on start,
  // prepare (returns what would be sent), send (only on the user's Send), dismiss
  pendingCrash: () => ipcRenderer.invoke('report:pending'),
  prepareReport: (kind, ctx) => ipcRenderer.invoke('report:prepare', kind, ctx),
  sendReport: (token, choices) => ipcRenderer.invoke('report:send', token, choices),
  dismissReport: (kind) => ipcRenderer.invoke('report:dismiss', kind),
  onOpenReport: (callback) => {
    const listener = (_event, request) => callback(request);
    ipcRenderer.on('report:open', listener);
    return () => ipcRenderer.removeListener('report:open', listener);
  },
});
