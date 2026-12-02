const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('comtriever', {
  reportBody: body => ipcRenderer.send('pet:body', body),
  onFileDrag: cb => ipcRenderer.on('pet:fileDrag', (_event, active) => cb(active)),
  openTypingPermission: () => ipcRenderer.send('settings:typingPermission'),
  reportSunnySeat: index => ipcRenderer.send('pet:sunnySeat', index),
  getState: () => ipcRenderer.invoke('state:get'),
  getRetrieverManifest: (skin) => ipcRenderer.invoke('assets:getRetrieverManifest', skin),
  getFrameInfo: (source, walking = false) => ipcRenderer.invoke('assets:getFrameInfo', source, walking),
  saveProfile: (profile) => ipcRenderer.invoke('profile:save', profile),
  importSunny: () => ipcRenderer.invoke('profile:importSunny'),
  sendHome: () => ipcRenderer.send('pet:sendHome'),
  callBack: () => ipcRenderer.send('pet:callBack'),
  setDisplayMode: (mode) => ipcRenderer.send('pet:setDisplayMode', mode),
  setPetSize: (size) => ipcRenderer.send('pet:setSize', size),
  setWanderEnabled: (enabled) => ipcRenderer.send('pet:setWanderEnabled', enabled),
  setLaunchAtLogin: (enabled) => ipcRenderer.send('pet:setLaunchAtLogin', enabled),
  interruptPetMotion: () => ipcRenderer.send('pet:interruptMotion'),
  updatePosition: (position) => ipcRenderer.send('pet:updatePosition', position),
  startPetDrag: (pointer) => ipcRenderer.send('pet:dragStart', pointer),
  movePetDrag: (pointer) => ipcRenderer.send('pet:dragMove', pointer),
  endPetDrag: (pointer) => ipcRenderer.send('pet:dragEnd', pointer),
  notifySleepStarted: () => ipcRenderer.send('pet:sleepStarted'),
  notifyPetAwake: () => ipcRenderer.send('pet:awake'),
  notifyPetIdle: () => ipcRenderer.send('pet:idleReady'),
  setActivity: (activity) => ipcRenderer.send('pet:activity', activity),
  setHitResult: (interactive) => ipcRenderer.send('pet:hitResult', interactive),
  onHitCursor: (callback) => ipcRenderer.on('pet:hitCursor', (_event, point) => callback(point)),
  petStroke: (region) => ipcRenderer.send('companion:pet', region),
  startPlay: (kind) => ipcRenderer.invoke('companion:play', kind),
  setBallMuzzle: (catchId, point) => ipcRenderer.send('companion:ballMuzzle', { catchId, point }),
  stopPlay: () => ipcRenderer.send('companion:stop'),
  setCompanionOption: (key, value) => ipcRenderer.send('companion:option', { key, value }),
  addReminder: (input) => ipcRenderer.invoke('reminders:add', input),
  reminderAction: (id, action) => ipcRenderer.invoke('reminders:action', { id, action }),
  openSettings: () => ipcRenderer.send('settings:open'),
  toyPointer: (phase, pointer) => ipcRenderer.send('toy:pointer', { phase, pointer }),
  onFlight: (callback) => ipcRenderer.on('pet:flight', (_event, payload) => callback(payload)),
  onAway: (callback) => ipcRenderer.on('pet:away', () => callback()),
  onWelcome: (callback) => ipcRenderer.on('pet:welcome', (_event, payload) => callback(payload)),
  onPerch: (callback) => ipcRenderer.on('pet:perch', (_event, payload) => callback(payload)),
  onPlay: (callback) => ipcRenderer.on('pet:play', (_event, payload) => callback(payload)),
  onCompanionEnd: (callback) => ipcRenderer.on('pet:companionEnd', (_event, payload) => callback(payload)),
  onBondReward: (callback) => ipcRenderer.on('pet:bondReward', (_event, payload) => callback(payload)),
  onReminders: (callback) => ipcRenderer.on('pet:reminders', (_event, payload) => callback(payload)),
  onToyState: (callback) => ipcRenderer.on('toy:state', (_event, payload) => callback(payload)),
  getDroppedFilePath: (file) => webUtils.getPathForFile(file),
  inspectDroppedItems: (paths) => ipcRenderer.invoke('fileDrop:inspect', paths),
  openDroppedItem: (path) => ipcRenderer.invoke('fileDrop:open', path),
  copyDroppedItemPaths: (paths) => ipcRenderer.invoke('fileDrop:copyPaths', paths),
  trashDroppedItems: (paths) => ipcRenderer.invoke('fileDrop:trash', paths),
  onStateChanged: (callback) => {
    ipcRenderer.on('state:changed', (_event, state) => callback(state));
  },
  onGoingHome: (callback) => {
    ipcRenderer.on('pet:goingHome', (_event, payload) => callback(payload));
  },
  onArrivedHome: (callback) => {
    ipcRenderer.on('pet:arrivedHome', callback);
  },
  onCalledBack: (callback) => {
    ipcRenderer.on('pet:calledBack', callback);
  },
  onWanderStarted: (callback) => {
    ipcRenderer.on('pet:wanderStarted', (_event, payload) => callback(payload));
  },
  onWanderEnded: (callback) => {
    ipcRenderer.on('pet:wanderEnded', (_event, settle) => callback(settle));
  },
  onWorkAppReaction: (callback) => {
    ipcRenderer.on('pet:workAppReaction', (_event, payload) => callback(payload));
  },
  onClipboardCopied: (callback) => {
    ipcRenderer.on('pet:clipboardCopied', (_event, payload) => callback(payload));
  },
  onRhythmReaction: (callback) => {
    ipcRenderer.on('pet:rhythmReaction', (_event, payload) => callback(payload));
  },
  onCursorNear: (callback) => {
    ipcRenderer.on('pet:cursorNear', callback);
  },
  onCursorNearbyPulse: (callback) => {
    ipcRenderer.on('pet:cursorNearbyPulse', callback);
  },
  onCursorLeft: (callback) => {
    ipcRenderer.on('pet:cursorLeft', callback);
  },
  onSystemIdleYawn: (callback) => {
    ipcRenderer.on('pet:systemIdleYawn', callback);
  },
  onSystemIdleSleep: (callback) => {
    ipcRenderer.on('pet:systemIdleSleep', callback);
  },
  onUserActive: (callback) => {
    ipcRenderer.on('pet:userActive', callback);
  },
});
