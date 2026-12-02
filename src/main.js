const { app, BrowserWindow, Menu, Tray, clipboard, dialog, ipcMain, nativeImage, powerMonitor, protocol, screen, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { execFile } = require('node:child_process');
const model = require('./companion-model');
const { throwVelocity, movementBounds } = require('./physics');
const { CompanionController } = require('./companion-controller');
const { WindowSurfaces } = require('./window-surfaces');
const { WindowPerch } = require('./window-perch');
const { exposedSurfaces, groundInset } = require('./surfaces');
const { Presence } = require('./pet-behavior');
const { InteractionMonitor, overlapsTyping, dodgeOptions } = require('./typing-avoidance');
const { attachPetMouse } = require('./pet-mouse');
const { loadSunny, importSunny, packedFrame, sunnyPoseInfo } = require('./sunny-pack');
const { packagedFrame } = require('./packaged-frame');
const { ART_WIDTH, buildGait, createChaseGait, distanceAt, walkingLimits } = require('./sunny-gait');
const { pixelManifest, sunnyManifest } = require('./retriever-art');

protocol.registerSchemesAsPrivileged([{ scheme: 'retriever-art', privileges: { standard: true, secure: true, corsEnabled: true, supportFetchAPI: true } }]);
const nameSegments = new Intl.Segmenter('ko', { granularity: 'grapheme' });
let sunny;
let sunnyCachePath;
let sunnySeat;

const DEFAULT_STATE = {
  profileVersion: 1,
  adopted: false,
  appearance: 'pixel',
  petName: '',
  petVisible: true,
  displayMode: 'alwaysOnTop',
  petPosition: null,
  petSize: 'medium',
  wanderEnabled: true,
  typingAvoidance: true,
  launchAtLogin: true,
  windowWalking: true,
  welcomeBack: true,
};

const WANDER_DELAY_MIN_MS = 3000;
const WANDER_DELAY_MAX_MS = 7000;
const WANDER_DURATION_MIN_MS = 2000;
const WANDER_DURATION_MAX_MS = 4000;
const WANDER_DISTANCE_MIN_PX = 70;
const WANDER_DISTANCE_MAX_PX = 340;
const PET_EDGE_MARGIN_PX = 14;
const PET_SIZE_OPTIONS = {
  small: { pixel: 156, sunnyFraction: 0.2 },
  medium: { pixel: 188, sunnyFraction: 0.3 },
  large: { pixel: 220, sunnyFraction: 0.4 },
};
const WORK_APP_CHECK_INTERVAL_MS = 3500;
const WORK_APP_REACTION_COOLDOWN_MS = 15000;
const WORK_APP_LONG_SESSION_MS = 20 * 60 * 1000;
const CLIPBOARD_CHECK_INTERVAL_MS = 800;
const CLIPBOARD_REACTION_COOLDOWN_MS = 2000;
const CLIPBOARD_PREVIEW_MAX_CHARS = 18;
const FILE_DROP_MAX_ITEMS = 30;
const RHYTHM_REACTION_COOLDOWN_MS = 3 * 60 * 1000;
const RHYTHM_FOCUS_SESSION_MS = 15 * 60 * 1000;
const RHYTHM_COPY_WINDOW_MS = 60 * 1000;
const RHYTHM_COPY_THRESHOLD = 3;
const RHYTHM_APP_SWITCH_WINDOW_MS = 2 * 60 * 1000;
const RHYTHM_APP_SWITCH_THRESHOLD = 5;
const SYSTEM_IDLE_CHECK_INTERVAL_MS = 1000;
const SYSTEM_IDLE_YAWN_AFTER_SECONDS = 60;
const SYSTEM_IDLE_SLEEP_AFTER_SECONDS = 75;
const CURSOR_PROXIMITY_CHECK_INTERVAL_MS = 250;
const CURSOR_PROXIMITY_ENTER_PADDING_PX = 72;
const CURSOR_PROXIMITY_LEAVE_PADDING_PX = 120;
const CURSOR_NEARBY_PULSE_MIN_MS = 4000;
const CURSOR_NEARBY_PULSE_MAX_MS = 8000;
const CURSOR_NEAR_RETRY_INTERVAL_MS = 900;
const CURSOR_NEAR_RETRY_WINDOW_MS = 2500;
const LOGIN_LAUNCH_ARG = '--comtriever-login-launch';
const LOGIN_LAUNCH_ARGS = [LOGIN_LAUNCH_ARG];
const WORK_APP_REACTIONS = {
  coding: ['코딩 중이야?', '버그 잡는 중?', '좋은 코드 냄새나'],
  browsing: ['자료 찾는 중?', '뭐 보고 있어?', '탭이 많아졌어'],
  writing: ['정리 중이야?', '생각 모으는 중?', '기록은 중요해'],
  design: ['디자인 중이야?', '색 고르는 중?', '멋지게 만들자'],
  presentation: ['발표 준비?', '슬라이드 다듬는 중?', '한 장씩 가보자'],
  music: ['음악 듣는 중?', '좋은 노래다멍', '리듬 타는 중이야'],
};
const LONG_WORK_APP_REACTIONS = [
  '오래 집중했네. 잠깐 쉬어도 좋아.',
  '물 한 모금 마실 시간?',
  '눈도 조금 쉬게 해줘.',
];
const RHYTHM_REACTIONS = {
  focus: [
    '계속 집중 중이네. 내가 옆에 있을게.',
    '흐름 좋다멍. 차분히 가자.',
    '집중하는 소리 들려.',
  ],
  copyBurst: [
    '자료 많이 모았다멍!',
    '클립보드가 바쁘네. 잘 모으고 있어.',
    '복사 척척이다멍!',
  ],
  appSwitchBurst: [
    '왔다 갔다 바쁘네. 천천히 해도 돼.',
    '탭 사이를 열심히 뛰는 중이네.',
    '정신없을 땐 한 번 숨 쉬자.',
  ],
};

if (process.platform === 'darwin') {
  app.setActivationPolicy('accessory');
}

let settingsWindow;
let petWindow;
let fullnessWindow;
let windowAppearance;
let tray;
let state = { ...DEFAULT_STATE };
let appReactionTimer;
let clipboardTimer;
let systemIdleTimer;
let cursorProximityTimer;
let sendHomeTimer;
let wanderTimer;
let wanderMoveTimer;
let isWandering = false;
let isSleeping = false;
let petDrag;
let petWindowUsesPanel = false;
let appliedPetWindowFloating = null;
let stateFilePath;
let lastFrontmostAppName = "";
let activeWorkAppName = "";
let activeWorkAppStartedAt = 0;
let longWorkAppReactionSent = false;
let lastWorkAppReactionAt = 0;
let pendingWorkAppReaction = null;
let lastClipboardText = "";
let lastClipboardReactionAt = 0;
let focusRhythmReactionSent = false;
let lastRhythmReactionAt = 0;
let recentClipboardCopies = [];
let recentAppSwitches = [];
let systemIdleStage = "active";
let lastWanderDirection = 0;
let cursorNearby = false;
let cursorNearbyReactionSent = false;
let nextCursorNearbyPulseAt = 0;
let cursorNearRetryUntil = 0;
let lastCursorNearAttemptAt = 0;
let companion;
let interactionMonitor;
let typingPermission;
let nativeFileDrag = false;
let bodyReport;
let typingZone;
let dodgeWalking = false;
let rendererActivity = 'idle';
let quitting = false;
let windowSurfaces;
let perch;
const presence = new Presence();
let pendingWelcome = null;
let lastSurfaceStatus = 'off';

function createSettingsWindow() {
  if (isUsableWindow(settingsWindow)) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }

  settingsWindow = new BrowserWindow({
    width: 480,
    height: 820,
    minWidth: 360,
    minHeight: 580,
    title: 'Comtriever',
    backgroundColor: '#f8f7f2',
    resizable: true,
    maximizable: false,
    fullscreenable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  settingsWindow.loadFile(path.join(__dirname, 'settings.html'));
  settingsWindow.on('closed', () => {
    settingsWindow = null;
    updateTrayMenu();
  });
}

function createTray() {
  if (tray || process.platform !== 'darwin') return;

  const trayIcon = nativeImage.createFromPath(getTrayIconPath());
  if (!trayIcon.isEmpty()) trayIcon.setTemplateImage(true);

  tray = new Tray(trayIcon);
  tray.setToolTip('Comtriever');
  updateTrayMenu();
}

function getTrayIconPath() {
  const developmentTrayIconPath = path.join(__dirname, '..', 'build', 'trayTemplate.png');
  if (!app.isPackaged && fs.existsSync(developmentTrayIconPath)) return developmentTrayIconPath;

  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'trayTemplate.png');
  }
  return path.join(__dirname, '..', 'logo', 'MenuBarIcon_RetrieverFace.png');
}

function updateTrayMenu() {
  if (!tray) return;

  tray.setContextMenu(Menu.buildFromTemplate([
    {
      label: '설정 열기',
      click: openSettingsWindow,
    },
    { type: 'separator' },
    {
      label: state.petVisible ? '집으로 보내기' : '다시 부르기',
      enabled: state.adopted,
      click: state.petVisible ? sendPetHome : callPetBack,
    },
    { type: 'separator' },
    {
      label: 'Comtriever 종료',
      click: quitFromMenu,
    },
  ]));
}

function openSettingsWindow() {
  createSettingsWindow();
}

function quitFromMenu() {
  app.quit();
}

function getPetWindowOptions(initialPosition, windowSize) {
  const options = {
    width: windowSize.width,
    height: windowSize.height,
    x: initialPosition.x,
    y: initialPosition.y,
    frame: false,
    transparent: true,
    acceptFirstMouse: true,
    resizable: false,
    hasShadow: false,
    skipTaskbar: true,
    focusable: false,
    show: false,
    fullscreenable: false,
    hiddenInMissionControl: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
    },
  };

  // Electron panels always join all Spaces. Desktop mode uses a normal,
  // non-focusable window and temporarily changes only its level while perching.
  if (process.platform === 'darwin' && state.displayMode === 'alwaysOnTop') options.type = 'panel';
  return options;
}

function attachFullnessWindow(owner) {
  owner.webContents.setWindowOpenHandler(({ url, features }) => {
    if (url !== 'about:blank' || features !== 'popup,comtriever-fullness=1' || owner !== petWindow
        || !owner.isVisible() || effectiveAppearance() !== 'sunny') return { action: 'deny' };
    return { action: 'allow', overrideBrowserWindowOptions: {
      ...getPetWindowOptions(owner.getContentBounds(), { width: 128, height: 128 }),
      title: '배부름', backgroundColor: '#00000000', roundedCorners: false,
      webPreferences: { sandbox: true, contextIsolation: true },
    } };
  });
  owner.webContents.on('did-create-window', (window) => {
    const bounds = owner.getContentBounds();
    const body = bodyReport?.skin === 'sunny' && bodyReport.width === bounds.width ? bodyReport : null;
    // Sample the hindquarters once so pose changes and turns cannot move the meter.
    const rear = body ? (body.flip ? body.right + 25 : body.left - 25) : bounds.width * .22;
    const top = body ? body.top + (body.bottom - body.top) * .52 : bounds.height * .58;
    const followOwner = () => {
      const current = owner.getContentBounds();
      const area = screen.getDisplayMatching(current).workArea;
      // The visible meter is 42 × 75 inside a 128pt transparent surface.
      const cx = clamp(current.x + rear, area.x + 25, area.x + area.width - 25);
      const cy = clamp(current.y + top + 37.5, area.y + 42, area.y + area.height - 42);
      const x = Math.round(cx - 64) || 0, y = Math.round(cy - 64) || 0;
      const [currentX, currentY] = window.getPosition();
      if (currentX !== x || currentY !== y) window.setPosition(x, y, false);
    };
    fullnessWindow = window;
    window.setIgnoreMouseEvents(true);
    setPetLevel(window, appliedPetWindowFloating);
    if (state.displayMode === 'alwaysOnTop') window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    owner.on('move', followOwner);
    owner.on('resize', followOwner);
    followOwner();
    window.showInactive();
    window.once('closed', () => {
      owner.off('move', followOwner);
      owner.off('resize', followOwner);
      if (fullnessWindow === window) fullnessWindow = null;
    });
  });
  owner.on('hide', () => { if (isUsableWindow(fullnessWindow)) fullnessWindow.hide(); });
}

function createPetWindow({ restorePerch = false } = {}) {
  if (!state.adopted || isUsableWindow(petWindow)) return;
  const windowSize = getPetWindowSize();
  const saved = state.petPosition;
  const display = saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)
    ? screen.getDisplayMatching({ x: saved.x, y: saved.y, ...windowSize }) : screen.getPrimaryDisplay();
  const workArea = display.workArea;
  const initialPosition = clampWindowPosition(
    state.petPosition?.x ?? workArea.x + Math.round(workArea.width * 0.62),
    state.petPosition?.y ?? workArea.y + Math.round(workArea.height * 0.68),
    windowSize,
    workArea,
  );

  bodyReport = null;
  const options = getPetWindowOptions(initialPosition, windowSize);
  petWindow = new BrowserWindow(options);
  windowAppearance = effectiveAppearance();
  petWindowUsesPanel = options.type === 'panel';
  appliedPetWindowFloating = null;
  const createdPetWindow = petWindow;

  attachPetMouse(createdPetWindow, screen, ipcMain);
  attachFullnessWindow(createdPetWindow);
  createdPetWindow.webContents.on('did-finish-load', () => sendToWindow(createdPetWindow, 'pet:fileDrag', nativeFileDrag));
  createdPetWindow.loadFile(path.join(__dirname, 'pet.html'));
  createdPetWindow.on('closed', () => {
    companion?.stop({ silent: true });
    perch?.detach();
    windowSurfaces?.stop();
    interactionMonitor?.stop();
    stopCursorProximityWatcher();
    stopSendHomeAnimation();
    stopWander();
    petDrag = null;
    if (petWindow === createdPetWindow) petWindow = null;
  });
  createdPetWindow.once('ready-to-show', () => {
    if (petWindow !== createdPetWindow) return;
    applyDisplayMode();
    if (restorePerch && !perch?.nearby()) companion.drop({ vx: 0, vy: 0 });
    scheduleWander();
    startWorkAppWatcher();
    startClipboardWatcher();
    startSystemIdleWatcher();
    startCursorProximityWatcher();
  });
}

function recreatePetWindowForDisplayMode() {
  const restorePerch = Boolean(perch?.current);
  companion?.stop({ silent: true });
  perch?.detach();
  rendererActivity = 'idle';
  if (!isUsableWindow(petWindow)) return createPetWindow();
  const previousWindow = petWindow;
  const bounds = previousWindow.getBounds();
  state.petPosition = { x: bounds.x, y: bounds.y };
  saveState();
  stopCursorProximityWatcher();
  stopSendHomeAnimation();
  stopWander({ notifyRenderer: true });
  petDrag = null;
  petWindow = null;
  previousWindow.removeAllListeners('closed');
  previousWindow.destroy();
  createPetWindow({ restorePerch });
}

function broadcastState() {
  syncWindowTracking();
  syncPetWindowLevel();
  const payload = normalizeStateForRenderer();
  sendToWindow(settingsWindow, 'state:changed', payload);
  sendToWindow(petWindow, 'state:changed', payload);
  updateTrayMenu();
}

function isUsableWindow(targetWindow) {
  return Boolean(targetWindow && !targetWindow.isDestroyed() && !targetWindow.webContents.isDestroyed());
}

function sendToWindow(targetWindow, channel, payload) {
  if (!isUsableWindow(targetWindow)) return false;
  if (arguments.length >= 3) {
    targetWindow.webContents.send(channel, payload);
  } else {
    targetWindow.webContents.send(channel);
  }
  return true;
}

function sendToPet(channel, payload) {
  return arguments.length >= 2
    ? sendToWindow(petWindow, channel, payload)
    : sendToWindow(petWindow, channel);
}

function showPetInactive() {
  if (isUsableWindow(petWindow)) petWindow.showInactive();
}

function hidePetWindow() {
  if (isUsableWindow(petWindow)) petWindow.hide();
}

function loadState() {
  stateFilePath = path.join(app.getPath('userData'), 'state.json');
  try {
    const saved = JSON.parse(fs.readFileSync(stateFilePath, 'utf8'));
    // The adoption release starts one new profile on existing installations.
    const parsedState = saved?.profileVersion === DEFAULT_STATE.profileVersion ? saved : {};
    state = {
      ...DEFAULT_STATE,
      ...parsedState,
      petName: validName(parsedState.petName) || '',
      adopted: parsedState.adopted === true && Boolean(validName(parsedState.petName)),
      appearance: parsedState.appearance === 'sunny' ? 'sunny' : 'pixel',
      displayMode: ['alwaysOnTop', 'desktopOnly'].includes(parsedState.displayMode)
        ? parsedState.displayMode
        : DEFAULT_STATE.displayMode,
      petSize: Object.hasOwn(PET_SIZE_OPTIONS, parsedState.petSize)
        ? parsedState.petSize
        : DEFAULT_STATE.petSize,
      wanderEnabled: typeof parsedState.wanderEnabled === 'boolean'
        ? parsedState.wanderEnabled
        : DEFAULT_STATE.wanderEnabled,
      launchAtLogin: typeof parsedState.launchAtLogin === 'boolean'
        ? parsedState.launchAtLogin
        : DEFAULT_STATE.launchAtLogin,
    };
  } catch {
    state = { ...DEFAULT_STATE };
  }
  state.progress = model.normalizeProgress(state.progress);
  setPetVisible(state.petVisible !== false);
  if (!state.adopted) model.setFullnessPaused(state.progress, true);
  state.reminders = model.normalizeReminders(state.reminders);
  // These interactions are built in now; discard legacy opt-out preferences.
  for (const key of ['throwEnabled', 'smoothMotion', 'heldReactions']) delete state[key];
  for (const key of ['windowWalking', 'welcomeBack', 'typingAvoidance']) state[key] = typeof state[key] === 'boolean' ? state[key] : true;
  saveState();
}

function saveState() {
  if (!stateFilePath) return false;
  try {
    fs.mkdirSync(path.dirname(stateFilePath), { recursive: true });
    const temporary = stateFilePath + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(state, null, 2));
    fs.renameSync(temporary, stateFilePath);
    return true;
  } catch {
    // Settings persistence should never break the pet window itself.
    return false;
  }
}

function setPetVisible(visible) {
  model.setFullnessPaused(state.progress, !visible);
  state.petVisible = visible;
}

function normalizeStateForRenderer() {
  const petSizePx = getPetArtSize();
  return {
    adopted: state.adopted, petName: state.petName, appearance: effectiveAppearance(), sunnyAvailable: Boolean(sunny),
    sunnyPhotoHost: sunny?.photoHost,
    sunnyAppearanceLabel: sunny?.poseDirectory ? '리본트리버' : '실제 모습',
    sunnyGreetFrames: sunny?.clips.greet.frames.length ?? 0, sunnyRestFrame: sunny?.asleep ?? 0,
    petSizePx, petBottom: groundInset(petSizePx, effectiveAppearance()) - petSizePx * 0.09,
    petVisible: state.petVisible,
    displayMode: state.displayMode,
    petPosition: state.petPosition,
    petSize: state.petSize,
    wanderEnabled: state.wanderEnabled, typingAvoidance: state.typingAvoidance, typingPermission,
    launchAtLogin: state.launchAtLogin,
    windowWalking: state.windowWalking,
    welcomeBack: state.welcomeBack,
    windowTrackingStatus: windowSurfaces?.status ?? 'off',
    bond: model.bond(state.progress),
    reminders: state.reminders,
    activity: companion?.activity ?? '',
  };
}

function validName(value) {
  if (typeof value !== 'string') return '';
  const name = value.trim();
  return name && !/[\r\n\t]/u.test(name) && [...nameSegments.segment(name)].length <= 20 ? name : '';
}

function effectiveAppearance() {
  return state.appearance === 'sunny' && sunny ? 'sunny' : 'pixel';
}

function saveProfile(input) {
  const name = validName(input?.name);
  const appearance = input?.appearance;
  if (!name) {
    const hasText = typeof input?.name === 'string' && input.name.trim();
    return { ok: false, field: 'name', message: hasText ? '이름을 1~20자로 입력해 주세요.' : '강아지 이름을 입력해 주세요.' };
  }
  if (appearance !== 'pixel' && !(appearance === 'sunny' && sunny)) return { ok: false, message: '실제 모습을 불러오려면 Bisqit 앱을 선택해 주세요.' };
  const previous = state;
  state = { ...state, petName: name, appearance, adopted: true };
  if (!previous.adopted) {
    state.progress = model.normalizeProgress();
    setPetVisible(true);
  }
  if (!saveState()) {
    state = previous;
    return { ok: false, message: '저장하지 못했어요. 다시 시도해 주세요.' };
  }
  if (!previous.adopted) {
    createPetWindow();
    companion.start();
    applyLaunchAtLoginSetting();
  } else if (previous.appearance !== appearance) {
    sunnySeat = undefined;
    if (isWandering) stopWander({ notifyRenderer: true, reschedule: true });
    resizePetWindow();
    saveState();
  }
  broadcastState();
  return { ok: true, state: normalizeStateForRenderer() };
}

function applyLaunchAtLoginSetting() {
  if (process.platform !== 'darwin' || !app.isPackaged) return;

  try {
    app.setLoginItemSettings({
      openAtLogin: state.launchAtLogin,
      args: LOGIN_LAUNCH_ARGS,
    });
  } catch {
    // Login item registration should not block the desktop pet itself.
  }
}

function showPetAfterLoginLaunch() {
  if (!process.argv.includes(LOGIN_LAUNCH_ARG) || state.launchAtLogin === false) return;
  setPetVisible(true);
  saveState();
}

function setPetLevel(win, floating) {
  if (floating) win.setAlwaysOnTop(true, 'floating');
  else if (process.platform === 'darwin') {
    // setAlwaysOnTop(false) keeps the pet in front of other normal windows.
    // Electron requires flag=true to honor relativeLevel; -1 is below apps,
    // above the desktop. Its isAlwaysOnTop() also returns true for this level,
    // so cache the intended presentation instead of using that boolean.
    win.setAlwaysOnTop(true, 'normal', -1);
  } else win.setAlwaysOnTop(false);
}

function syncPetWindowLevel() {
  if (!isUsableWindow(petWindow)) return;
  // Never overwrite the user's saved mode for this temporary presentation.
  // Lift during dragging too, so the pet can reach a ledge without disappearing
  // behind its target window. Falling restores the level below normal app windows.
  const alwaysOnTop = state.displayMode === 'alwaysOnTop';
  const onWindow = state.windowWalking && state.petVisible && !presence.locked && !presence.suspended
    && Boolean(perch?.current || petDrag);
  const floating = alwaysOnTop || onWindow;
  if (appliedPetWindowFloating !== floating) {
    setPetLevel(petWindow, floating);
    if (isUsableWindow(fullnessWindow)) setPetLevel(fullnessWindow, floating);
    appliedPetWindowFloating = floating;
  }
  // Temporary elevation belongs to the current desktop, like the support window.
  if (petWindow.isVisibleOnAllWorkspaces() !== alwaysOnTop) {
    petWindow.setVisibleOnAllWorkspaces(alwaysOnTop, {
      visibleOnFullScreen: alwaysOnTop,
      skipTransformProcessType: true,
    });
  }
}

function applyDisplayMode() {
  if (!isUsableWindow(petWindow)) return;
  syncWindowTracking();
  syncPetWindowLevel();
  if (state.petVisible) showPetInactive();
  scheduleWander();
}

function startWorkAppWatcher() {
  if (process.env.COMTRIEVER_TEST_MODE === '1') return;
  if (appReactionTimer || process.platform !== "darwin") return;
  appReactionTimer = setInterval(checkWorkAppReaction, WORK_APP_CHECK_INTERVAL_MS);
  checkWorkAppReaction();
}

function stopWorkAppWatcher() {
  if (!appReactionTimer) return;
  clearInterval(appReactionTimer);
  appReactionTimer = null;
}

function startClipboardWatcher() {
  if (process.env.COMTRIEVER_TEST_MODE === '1') return;
  if (clipboardTimer) return;
  lastClipboardText = normalizeClipboardText(clipboard.readText());
  clipboardTimer = setInterval(checkClipboardCopy, CLIPBOARD_CHECK_INTERVAL_MS);
}

function stopClipboardWatcher() {
  if (!clipboardTimer) return;
  clearInterval(clipboardTimer);
  clipboardTimer = null;
}

function startSystemIdleWatcher() {
  if (process.env.COMTRIEVER_TEST_MODE === '1') return;
  if (systemIdleTimer) return;
  systemIdleTimer = setInterval(checkSystemIdleState, SYSTEM_IDLE_CHECK_INTERVAL_MS);
  checkSystemIdleState();
}

function stopSystemIdleWatcher() {
  if (!systemIdleTimer) return;
  clearInterval(systemIdleTimer);
  systemIdleTimer = null;
}

function startCursorProximityWatcher() {
  if (process.env.COMTRIEVER_TEST_MODE === '1') return;
  if (cursorProximityTimer) return;
  cursorProximityTimer = setInterval(checkCursorProximity, CURSOR_PROXIMITY_CHECK_INTERVAL_MS);
  checkCursorProximity();
}

function stopCursorProximityWatcher() {
  if (!cursorProximityTimer) return;
  clearInterval(cursorProximityTimer);
  cursorProximityTimer = null;
  cursorNearby = false;
  cursorNearbyReactionSent = false;
  nextCursorNearbyPulseAt = 0;
  cursorNearRetryUntil = 0;
  lastCursorNearAttemptAt = 0;
}

function checkCursorProximity() {
  if (!petWindow || petWindow.isDestroyed()) return;

  const padding = cursorNearby
    ? CURSOR_PROXIMITY_LEAVE_PADDING_PX
    : CURSOR_PROXIMITY_ENTER_PADDING_PX;
  const isNear = isCursorWithinPetProximity(padding);

  if (!isNear) {
    if (cursorNearby) {
      cursorNearby = false;
      cursorNearbyReactionSent = false;
      nextCursorNearbyPulseAt = 0;
      cursorNearRetryUntil = 0;
      lastCursorNearAttemptAt = 0;
      sendToPet("pet:cursorLeft");
    }
    return;
  }

  if (!cursorNearby) {
    cursorNearby = true;
    cursorNearbyReactionSent = false;
    nextCursorNearbyPulseAt = 0;
    cursorNearRetryUntil = 0;
    lastCursorNearAttemptAt = 0;
  }

  if (!canShowCursorProximityReaction()) return;

  const now = Date.now();
  if (!cursorNearbyReactionSent) {
    if (!cursorNearRetryUntil) {
      cursorNearRetryUntil = now + CURSOR_NEAR_RETRY_WINDOW_MS;
    }

    if (now <= cursorNearRetryUntil) {
      if (now - lastCursorNearAttemptAt >= CURSOR_NEAR_RETRY_INTERVAL_MS) {
        lastCursorNearAttemptAt = now;
        sendToPet("pet:cursorNear");
      }
      return;
    }

    cursorNearbyReactionSent = true;
    nextCursorNearbyPulseAt = now + randomInt(CURSOR_NEARBY_PULSE_MIN_MS, CURSOR_NEARBY_PULSE_MAX_MS);
    return;
  }

  if (now < nextCursorNearbyPulseAt) return;

  nextCursorNearbyPulseAt = now + randomInt(CURSOR_NEARBY_PULSE_MIN_MS, CURSOR_NEARBY_PULSE_MAX_MS);
  sendToPet("pet:cursorNearbyPulse");
}

function isCursorWithinPetProximity(padding) {
  const cursor = screen.getCursorScreenPoint();
  const bounds = petWindow.getBounds();
  return cursor.x >= bounds.x - padding
    && cursor.x <= bounds.x + bounds.width + padding
    && cursor.y >= bounds.y - padding
    && cursor.y <= bounds.y + bounds.height + padding;
}

function canShowCursorProximityReaction() {
  if (companion?.busy || rendererActivity !== 'idle') return false;
  if (!petWindow || !state.petVisible || sendHomeTimer || isWandering || isSleeping || petDrag) return false;
  if (state.displayMode === "desktopOnly" && !petWindow.isVisible()) return false;
  return true;
}

function checkSystemIdleState() {
  const idleSeconds = powerMonitor.getSystemIdleTime();
  updatePresence(idleSeconds);
  if (presence.locked || presence.suspended) return;

  if (idleSeconds < SYSTEM_IDLE_YAWN_AFTER_SECONDS) {
    if (systemIdleStage !== "active") {
      systemIdleStage = "active";
      handleSystemUserActive();
    }
    return;
  }

  if (idleSeconds >= SYSTEM_IDLE_SLEEP_AFTER_SECONDS) {
    if (systemIdleStage !== "sleep") {
      if (handleSystemIdleSleep()) systemIdleStage = "sleep";
    }
    return;
  }

  if (systemIdleStage === "active") {
    if (handleSystemIdleYawn()) systemIdleStage = "yawn";
  }
}

function handleSystemUserActive() {
  const wasSleeping = isSleeping;
  isSleeping = false;
  if (state.petVisible) sendToPet("pet:userActive");
  if (wasSleeping) scheduleWander();
  flushWelcome();
}

function handleSystemIdleYawn() {
  if (!canShowSystemIdleReaction()) return false;
  sendToPet("pet:systemIdleYawn");
  return true;
}

function handleSystemIdleSleep() {
  if (!canShowSystemIdleReaction()) return false;
  isSleeping = true;
  stopWander({ notifyRenderer: true });
  sendToPet("pet:systemIdleSleep");
  return true;
}

function canShowSystemIdleReaction() {
  if (companion?.busy || rendererActivity !== 'idle') return false;
  if (!petWindow || !state.petVisible || sendHomeTimer || petDrag) return false;
  if (state.displayMode === "desktopOnly" && !petWindow.isVisible()) return false;
  return true;
}

function checkClipboardCopy() {
  const clipboardText = normalizeClipboardText(clipboard.readText());
  if (!clipboardText || clipboardText === lastClipboardText) return;

  lastClipboardText = clipboardText;
  if (!canShowClipboardReaction()) return;

  const now = Date.now();
  if (recordClipboardCopy(now)) return;
  if (now - lastClipboardReactionAt < CLIPBOARD_REACTION_COOLDOWN_MS) return;

  lastClipboardReactionAt = now;
  sendToPet("pet:clipboardCopied", {
    preview: getClipboardPreview(clipboardText),
  });
}

function normalizeClipboardText(text) {
  if (typeof text !== "string") return "";
  return text.replace(/\s+/g, " ").trim();
}

function getClipboardPreview(text) {
  if (text.length <= CLIPBOARD_PREVIEW_MAX_CHARS) return text;
  return text.slice(0, CLIPBOARD_PREVIEW_MAX_CHARS).trimEnd() + "...";
}

function inspectDroppedItems(paths) {
  const validPaths = getValidDroppedPaths(paths);
  const items = [];

  for (const itemPath of validPaths) {
    try {
      const stat = fs.statSync(itemPath);
      items.push({
        path: itemPath,
        name: path.basename(itemPath),
        kind: stat.isDirectory() ? "folder" : "file",
        size: stat.isFile() ? stat.size : null,
      });
    } catch {
      // A dragged item can disappear before the renderer finishes the drop flow.
    }
  }

  return {
    ok: items.length > 0,
    items,
    rejectedCount: Math.max(0, validPaths.length - items.length),
    summary: getDroppedItemsSummary(items),
  };
}

async function openDroppedItem(itemPath) {
  const [validPath] = getValidDroppedPaths([itemPath]);
  if (!validPath) return { ok: false, message: "열 수 있는 파일이 없다멍." };

  const errorMessage = await shell.openPath(validPath);
  if (errorMessage) {
    return { ok: false, message: "열기에 실패했다멍." };
  }

  return { ok: true, message: `"${path.basename(validPath)}" 열었다멍!` };
}

function copyDroppedItemPaths(paths) {
  const validPaths = getValidDroppedPaths(paths);
  if (!validPaths.length) return { ok: false, message: "복사할 경로가 없다멍." };

  clipboard.writeText(validPaths.join("\n"));
  lastClipboardText = normalizeClipboardText(clipboard.readText());
  return {
    ok: true,
    message: getPathCopiedMessage(validPaths),
  };
}

async function trashDroppedItems(paths) {
  const validPaths = getValidDroppedPaths(paths);
  if (!validPaths.length) return { ok: false, message: "휴지통으로 보낼 파일이 없다멍." };

  const failed = [];
  for (const validPath of validPaths) {
    try {
      await shell.trashItem(validPath);
    } catch {
      failed.push(path.basename(validPath));
    }
  }

  if (failed.length) {
    return {
      ok: false,
      message: failed.length === validPaths.length
        ? "휴지통으로 못 보냈다멍."
        : `${validPaths.length - failed.length}개만 휴지통에 보냈다멍.`,
    };
  }

  return {
    ok: true,
    message: validPaths.length === 1
      ? `"${path.basename(validPaths[0])}" 휴지통에 보냈다멍!`
      : `${validPaths.length}개 항목 휴지통에 보냈다멍!`,
  };
}

function getValidDroppedPaths(paths) {
  if (!Array.isArray(paths)) return [];

  const seen = new Set();
  const validPaths = [];
  for (const itemPath of paths) {
    if (typeof itemPath !== "string" || !itemPath.trim()) continue;
    const resolvedPath = path.resolve(itemPath);
    if (seen.has(resolvedPath)) continue;
    seen.add(resolvedPath);
    if (!fs.existsSync(resolvedPath)) continue;
    validPaths.push(resolvedPath);
    if (validPaths.length >= FILE_DROP_MAX_ITEMS) break;
  }

  return validPaths;
}

function getDroppedItemsSummary(items) {
  if (!items.length) return "";
  if (items.length === 1) return items[0].name;

  const folderCount = items.filter((item) => item.kind === "folder").length;
  const fileCount = items.length - folderCount;
  if (folderCount && fileCount) return `파일 ${fileCount}개, 폴더 ${folderCount}개`;
  if (folderCount) return `폴더 ${folderCount}개`;
  return `파일 ${fileCount}개`;
}

function getPathCopiedMessage(paths) {
  if (paths.length === 1) return `"${path.basename(paths[0])}" 경로 복사 완료다멍!`;
  return `${paths.length}개 경로 복사 완료다멍!`;
}

function canShowClipboardReaction() {
  if (!petWindow || !state.petVisible || companion?.busy || rendererActivity !== 'idle') return false;
  if (state.displayMode === "desktopOnly" && !petWindow.isVisible()) return false;
  return true;
}

function recordClipboardCopy(now) {
  recentClipboardCopies = pruneRecentTimestamps(
    [...recentClipboardCopies, now],
    now,
    RHYTHM_COPY_WINDOW_MS,
  );

  if (recentClipboardCopies.length < RHYTHM_COPY_THRESHOLD) return false;
  recentClipboardCopies = [];
  return sendRhythmReaction({
    message: randomChoice(RHYTHM_REACTIONS.copyBurst),
    motion: "celebrate",
    type: "copyBurst",
  });
}

function recordAppSwitch(now, appName) {
  if (isIgnoredApp(appName)) return false;

  recentAppSwitches = pruneRecentTimestamps(
    [...recentAppSwitches, now],
    now,
    RHYTHM_APP_SWITCH_WINDOW_MS,
  );

  if (recentAppSwitches.length < RHYTHM_APP_SWITCH_THRESHOLD) return false;
  recentAppSwitches = [];
  return sendRhythmReaction({
    message: randomChoice(RHYTHM_REACTIONS.appSwitchBurst),
    motion: "headTilt",
    type: "appSwitchBurst",
  });
}

function pruneRecentTimestamps(timestamps, now, windowMs) {
  return timestamps.filter((timestamp) => now - timestamp <= windowMs);
}

function sendRhythmReaction(payload) {
  if (!canShowRhythmReaction()) return false;

  const now = Date.now();
  if (now - lastRhythmReactionAt < RHYTHM_REACTION_COOLDOWN_MS) return false;

  lastRhythmReactionAt = now;
  sendToPet("pet:rhythmReaction", payload);
  return true;
}

function canShowRhythmReaction() {
  if (!petWindow || !state.petVisible || sendHomeTimer || companion?.busy || rendererActivity !== 'idle') return false;
  if (state.displayMode === "desktopOnly" && !petWindow.isVisible()) return false;
  return true;
}

function checkWorkAppReaction() {
  if (!petWindow || !state.petVisible) return;

  getFrontmostAppName((frontmostAppName) => {
    if (!frontmostAppName) return;
    handleFrontmostAppForReaction(frontmostAppName);
  });
}

function handleFrontmostAppForReaction(frontmostAppName) {
  const now = Date.now();
  const appChanged = frontmostAppName !== lastFrontmostAppName;
  if (appChanged) {
    lastFrontmostAppName = frontmostAppName;
    activeWorkAppName = frontmostAppName;
    activeWorkAppStartedAt = now;
    longWorkAppReactionSent = false;
    focusRhythmReactionSent = false;
    recordAppSwitch(now, frontmostAppName);
  }

  const reaction = getWorkAppReaction(frontmostAppName);
  if (!reaction) return;

  if (pendingWorkAppReaction && pendingWorkAppReaction.appName === frontmostAppName
    && canShowWorkAppReaction()
    && now - lastWorkAppReactionAt >= WORK_APP_REACTION_COOLDOWN_MS) {
    sendWorkAppReaction(pendingWorkAppReaction);
    pendingWorkAppReaction = null;
    return;
  }

  if (!canShowWorkAppReaction()) {
    if (appChanged) {
      pendingWorkAppReaction = {
        ...reaction,
        appName: frontmostAppName,
        type: "appChanged",
      };
    }
    return;
  }

  if (!focusRhythmReactionSent && activeWorkAppName === frontmostAppName
    && now - activeWorkAppStartedAt >= RHYTHM_FOCUS_SESSION_MS) {
    if (sendRhythmReaction({
      message: randomChoice(RHYTHM_REACTIONS.focus),
      motion: "cheerSit",
      type: "focus",
    })) {
      focusRhythmReactionSent = true;
      return;
    }
  }

  if (appChanged && now - lastWorkAppReactionAt >= WORK_APP_REACTION_COOLDOWN_MS) {
    pendingWorkAppReaction = null;
    sendWorkAppReaction({ ...reaction, appName: frontmostAppName, type: "appChanged" });
    return;
  }

  if (!longWorkAppReactionSent && activeWorkAppName === frontmostAppName
    && now - activeWorkAppStartedAt >= WORK_APP_LONG_SESSION_MS) {
    longWorkAppReactionSent = true;
    sendWorkAppReaction({
      appName: frontmostAppName,
      message: randomChoice(LONG_WORK_APP_REACTIONS),
      type: "longSession",
    });
  }
}

function getWorkAppReaction(appName) {
  const lowerAppName = appName.toLowerCase();
  if (isIgnoredApp(appName)) return null;

  if (["code", "visual studio code", "cursor", "xcode", "terminal", "iterm"].includes(lowerAppName)) {
    return { message: randomChoice(WORK_APP_REACTIONS.coding), motion: "nod" };
  }

  if (["google chrome", "chrome", "safari", "arc", "firefox", "microsoft edge", "brave browser", "whale"].includes(lowerAppName)) {
    return { message: randomChoice(WORK_APP_REACTIONS.browsing), motion: "sniffSearch" };
  }

  if (["notion", "obsidian", "microsoft word", "pages"].includes(lowerAppName)) {
    return { message: randomChoice(WORK_APP_REACTIONS.writing), motion: "nod" };
  }

  if (["figma", "sketch", "adobe photoshop", "adobe illustrator"].includes(lowerAppName)) {
    return { message: randomChoice(WORK_APP_REACTIONS.design), motion: "nod" };
  }

  if (["keynote", "microsoft powerpoint"].includes(lowerAppName)) {
    return { message: randomChoice(WORK_APP_REACTIONS.presentation), motion: "nod" };
  }

  if (["music", "spotify", "melon", "bugs", "flo", "youtube music", "vlc", "iina"].includes(lowerAppName)) {
    return { message: randomChoice(WORK_APP_REACTIONS.music), motion: "tailWag" };
  }

  return null;
}

function isIgnoredApp(appName) {
  return ["finder", "comtriever", "electron", "codex"].includes(appName.toLowerCase());
}

function canShowWorkAppReaction() {
  if (!petWindow || !state.petVisible || sendHomeTimer || isWandering || isSleeping || petDrag || companion?.busy || rendererActivity !== 'idle') return false;
  if (state.displayMode === "desktopOnly" && !petWindow.isVisible()) return false;
  return true;
}

function sendWorkAppReaction(payload) {
  lastWorkAppReactionAt = Date.now();
  sendToPet("pet:workAppReaction", payload);
}

function getFrontmostAppName(callback) {
  execFile(
    'osascript',
    ['-e', 'tell application "System Events" to get name of first application process whose frontmost is true'],
    { timeout: 1200 },
    (error, stdout) => {
      if (error) {
        callback('');
        return;
      }
      callback(stdout.trim());
    },
  );
}

function setDisplayMode(displayMode) {
  if (!['alwaysOnTop', 'desktopOnly'].includes(displayMode)) return;
  if (state.displayMode === displayMode) return;
  companion?.stop();
  petDrag = null;
  stopSendHomeAnimation();
  stopWander({ notifyRenderer: true });
  sendToPet('pet:companionEnd', { cancelPointer: true });
  state.displayMode = displayMode;
  saveState();
  if (process.platform === 'darwin' && petWindowUsesPanel !== (displayMode === 'alwaysOnTop')) {
    recreatePetWindowForDisplayMode();
  } else applyDisplayMode();
  broadcastState();
}

function setPetSize(petSize) {
  if (!Object.hasOwn(PET_SIZE_OPTIONS, petSize)) return;
  if (state.petSize === petSize) return;
  stopCompanionActivity();
  const supported = Boolean(perch?.current);
  perch?.detach();
  petDrag = null;
  sendToPet('pet:companionEnd', { cancelPointer: true });

  stopSendHomeAnimation();
  stopWander({ notifyRenderer: true });
  state.petSize = petSize;
  resizePetWindow();

  saveState();
  broadcastState();
  if (supported && !perch.nearby()) companion.drop({ vx: 0, vy: 0 });
  scheduleWander();
}

function setWanderEnabled(wanderEnabled) {
  if (typeof wanderEnabled !== 'boolean') return;
  if (state.wanderEnabled === wanderEnabled) return;

  state.wanderEnabled = wanderEnabled;
  if (wanderEnabled) {
    scheduleWander();
  } else {
    stopWander({ notifyRenderer: true, save: true });
  }

  saveState();
  broadcastState();
}

function setLaunchAtLogin(launchAtLogin) {
  if (typeof launchAtLogin !== 'boolean') return;
  if (state.launchAtLogin === launchAtLogin) return;

  state.launchAtLogin = launchAtLogin;
  saveState();
  applyLaunchAtLoginSetting();
  broadcastState();
}

function callPetBack() {
  if (!state.adopted) return openSettingsWindow();
  companion?.stop();
  perch?.detach();
  pendingWelcome = null;
  petDrag = null;
  markPetAwake();
  stopSendHomeAnimation();
  stopWander({ notifyRenderer: true });
  setPetVisible(true);
  const display = screen.getPrimaryDisplay();
  const workArea = display.workArea;
  const windowSize = getPetWindowSize();
  const position = clampWindowPosition(
    workArea.x + Math.round(workArea.width * 0.18),
    workArea.y + Math.round(workArea.height * 0.7),
    windowSize,
    workArea,
  );
  movePetWindow(position.x, position.y);
  sendToPet('pet:calledBack');
  saveState();
  applyDisplayMode();
  broadcastState();
  scheduleWander();
}

function sendPetHome() {
  if (!petWindow || !state.petVisible) return;
  const needsHomeTransition = isSleeping || isWandering || companion?.busy || rendererActivity !== 'idle';
  companion?.stop();
  perch?.detach();
  pendingWelcome = null;
  petDrag = null;
  syncPetWindowLevel();
  markPetAwake();
  stopWander();
  stopSendHomeAnimation();

  const currentBounds = petWindow.getBounds();
  const display = screen.getDisplayMatching(currentBounds);
  const workArea = display.workArea;
  const home = chooseHomePosition(currentBounds, workArea);
  const distance = Math.hypot(home.x - currentBounds.x, home.y - currentBounds.y);
  const gait = planSunnyTravel(distance, Infinity, 1.6, true);
  // When the door is already within a few steps, disappear on arrival. A full
  // rise, walk and sit would carry the paws past the edge of the screen.
  if (gait && gait.distance > distance + getPetArtSize() / ART_WIDTH * 2) {
    const arrival = gait.frames.findIndex(frame => frame.distance >= distance);
    gait.durationMs = gait.frames[arrival + 1]?.at ?? gait.durationMs;
    gait.frames.length = arrival + 1;
    gait.distance = distance;
  }
  // A command from sleep or another action has a stationary lead before the first travelling frame.
  if (gait && needsHomeTransition) gait.startedAt += 900;
  sendToPet('pet:goingHome', { direction: home.x < currentBounds.x ? 'left' : 'right', gait });

  const durationMs = gait?.durationMs ?? 1500;
  const frameMs = 16;
  const startedAt = gait ? gait.startedAt : performance.now();
  const startX = currentBounds.x;
  const startY = currentBounds.y;

  sendHomeTimer = setInterval(() => {
    const elapsed = (gait ? Date.now() : performance.now()) - startedAt;
    const progress = clamp(elapsed / durationMs, 0, 1);
    const eased = gait ? Math.min(1, distanceAt(gait, elapsed) / (gait.distance || 1)) : 1 - Math.pow(1 - progress, 3);
    const x = Math.round(startX + (home.x - startX) * eased);
    const y = Math.round(startY + (home.y - startY) * eased);
    movePetWindow(x, y);

    if (progress >= 1) {
      stopSendHomeAnimation();
      setPetVisible(false);
      sendToPet('pet:arrivedHome');
      saveState();
      setTimeout(() => {
        if (!state.petVisible) hidePetWindow();
      }, 180);
      broadcastState();
    }
  }, frameMs);
}

function chooseHomePosition(bounds, workArea) {
  const limits = petScreenLimits(bounds, workArea, true);
  const leftHome = {
    x: limits.left + PET_EDGE_MARGIN_PX,
    y: workArea.y + workArea.height - bounds.height - 18,
  };
  const rightHome = {
    x: limits.right - PET_EDGE_MARGIN_PX,
    y: workArea.y + workArea.height - bounds.height - 18,
  };

  const leftDistance = Math.abs(bounds.x - leftHome.x);
  const rightDistance = Math.abs(bounds.x - rightHome.x);
  return leftDistance <= rightDistance ? leftHome : rightHome;
}

function stopSendHomeAnimation() {
  if (!sendHomeTimer) return;
  clearInterval(sendHomeTimer);
  sendHomeTimer = null;
}

function scheduleWander() {
  if (quitting || companion?.busy || rendererActivity !== 'idle') return;
  if (state.wanderEnabled === false) return;
  if (wanderTimer || isWandering || petDrag) return;
  if (!petWindow || !state.petVisible || sendHomeTimer || isSleeping) return;

  wanderTimer = setTimeout(startWander, randomInt(WANDER_DELAY_MIN_MS, WANDER_DELAY_MAX_MS));
}

function planSunnyTravel(distance, room, rate, reach = false) {
  if (effectiveAppearance() !== 'sunny' || !sunny?.gait) return null;
  const gait = buildGait(sunny.gait, { artWidth: getPetArtSize(), distance, room, seat: sunnySeat, rate, reach });
  if (gait) gait.startedAt = Date.now();
  return gait;
}

function startWander(avoid) {
  const dodging = Boolean(avoid);
  clearTimeout(wanderTimer);
  wanderTimer = null;

  if (!canWanderNow({ dodging, allowCurrentWander: dodging })) {
    scheduleWander();
    return;
  }

  const currentBounds = petWindow.getBounds();
  const workArea = screen.getDisplayMatching(currentBounds).workArea;
  const support = perch?.current;
  const native = effectiveAppearance() === 'sunny' && sunny?.gait;
  const artWidth = native ? getPetArtSize() : 0;
  const platformLimits = native ? walkingLimits(support, perch?.limits(), artWidth) : perch?.limits();
  const limits = petScreenLimits(currentBounds, workArea, true);
  const minX = platformLimits?.left ?? limits.left + PET_EDGE_MARGIN_PX;
  const maxX = platformLimits?.right ?? limits.right - PET_EDGE_MARGIN_PX;
  if (maxX <= minX && !dodging) return scheduleWander();
  let direction, targetX;
  if (dodging) {
    const mirrorAxis = 30 + getPetArtSize() / 2;
    const forwardLeft = native ? 30 + artWidth * .25
      : bodyReport.flip ? 2 * mirrorAxis - bodyReport.right : bodyReport.left;
    const options = dodgeOptions(currentBounds.x, forwardLeft, 2 * mirrorAxis - forwardLeft, avoid, { left: minX, right: maxX });
    if (!options.length) {
      if (support) companion.drop({ vx: 0, vy: 0 }, false, true);
      return;
    }
    ({ direction, x: targetX } = options[0]);
  } else {
    const scale = native ? artWidth / ART_WIDTH : 1;
    const minDistance = native ? (native.riseDistance + native.sitDistance + 20) * scale : WANDER_DISTANCE_MIN_PX;
    const maxDistance = native ? minDistance + 100 * scale : WANDER_DISTANCE_MAX_PX;
    const distance = getRandomWanderDistance(minX, maxX, currentBounds, minDistance, maxDistance);
    direction = chooseWanderDirection(currentBounds.x, distance, minX, maxX);
    targetX = clamp(currentBounds.x + direction * distance, minX, maxX);
    if (typingZone && Date.now() < typingZone.until && bodyReport) {
      const swept = screenBody(currentBounds);
      swept.x = Math.min(swept.x, targetX + bodyReport.left);
      swept.width += Math.abs(currentBounds.x - targetX);
      if (overlapsTyping(swept, typingZone.target)) return scheduleWander();
    }
  }

  if (targetX === currentBounds.x) {
    scheduleWander();
    return;
  }

  const room = direction > 0 ? maxX - currentBounds.x : currentBounds.x - minX;
  const gait = native && planSunnyTravel(Math.abs(targetX - currentBounds.x), room, dodging ? 1.7 : 1, dodging);
  if (native && !gait && !dodging) {
    scheduleWander();
    return;
  }
  const durationMs = gait?.durationMs ?? (dodging ? Math.max(350, Math.abs(targetX - currentBounds.x) * 5) : randomInt(WANDER_DURATION_MIN_MS, WANDER_DURATION_MAX_MS));
  const frameMs = 16;
  const riseMs = dodging ? 220 : 650;
  const startedAt = gait ? gait.startedAt : performance.now() + riseMs;
  const startX = currentBounds.x;
  const startY = currentBounds.y;
  const supportStartX = support?.windowX ?? 0;

  isWandering = true;
  dodgeWalking = dodging;
  lastWanderDirection = targetX < startX ? -1 : 1;
  sendToPet('pet:wanderStarted', { riseMs, direction: targetX < startX ? 'left' : 'right', speed: Math.abs(targetX - startX) / (durationMs / 1000), gait });

  wanderMoveTimer = setInterval(() => {
    if (!canWanderNow({ allowCurrentWander: true, dodging })) {
      stopWander({ notifyRenderer: true });
      return;
    }

    const elapsed = (gait ? Date.now() : performance.now()) - startedAt;
    const progress = clamp(elapsed / durationMs, 0, 1);
    const eased = progress < 0.5
      ? 2 * progress * progress
      : 1 - Math.pow(-2 * progress + 2, 2) / 2;
    if (support && perch?.current?.id !== support.id) return stopWander({ notifyRenderer: true });
    const shiftX = support ? perch.current.windowX - supportStartX : 0;
    const x = startX + shiftX + (gait ? lastWanderDirection * distanceAt(gait, elapsed) : (targetX - startX) * eased);
    const currentLimits = gait ? walkingLimits(perch?.current, perch?.limits(), artWidth) : perch?.limits();
    // A seated dog may begin closer to an edge than a walking dog. Let it
    // move inward from that position without snapping the window at takeoff.
    if (currentLimits) {
      const left = gait ? Math.min(currentLimits.left, startX + shiftX) : currentLimits.left;
      const right = gait ? Math.max(currentLimits.right, startX + shiftX) : currentLimits.right;
      movePetWindow(clamp(x, left, right), currentLimits.y);
      if (gait && (x < left - 1 || x > right + 1)) {
        stopWander({ notifyRenderer: true, reschedule: true, save: true });
        return;
      }
    } else movePetWindow(x, startY);

    if (progress >= 1) {
      stopWander({ notifyRenderer: true, reschedule: true, settled: Boolean(gait), save: true });
    }
  }, frameMs);
}

function stopWander(options = {}) {
  if (wanderTimer) clearTimeout(wanderTimer);
  wanderTimer = null;

  if (wanderMoveTimer) clearInterval(wanderMoveTimer);
  wanderMoveTimer = null;

  const wasWandering = isWandering;
  dodgeWalking = false;
  isWandering = false;

  if (wasWandering && options.notifyRenderer) {
    sendToPet('pet:wanderEnded', Boolean(options.reschedule && !options.settled));
  }

  if (wasWandering && options.save) {
    saveState();
  }

  if (options.reschedule) {
    scheduleWander();
  }
}

function canWanderNow(options = {}) {
  if (companion?.busy || (rendererActivity !== 'idle' && !(options.allowCurrentWander && rendererActivity === 'walk'))) return false;
  if (options.dodging ? !state.typingAvoidance : !state.wanderEnabled) return false;
  if (!petWindow || !state.petVisible || sendHomeTimer || isSleeping || petDrag) return false;
  if (isWandering && !options.allowCurrentWander) return false;
  if (state.displayMode === 'desktopOnly' && !petWindow.isVisible()) return false;
  return true;
}

function handlePetIdleReady() {
  rendererActivity = 'idle';
  markPetAwake();
  if (!petDrag && !sendHomeTimer && state.petVisible) companion?.resumeAfterInteraction();
  flushWelcome();
  scheduleWander();
}

function handlePetSleepStarted() {
  isSleeping = true;
  stopWander({ notifyRenderer: true });
}

function stopPetMotionForInteraction() {
  companion?.pauseForInteraction();
  petDrag = null;
  markPetAwake();
  stopSendHomeAnimation();
  stopWander({ notifyRenderer: true });
  setPetVisible(true);
  syncPetWindowLevel();
}

function markPetAwake() {
  const wasSleeping = isSleeping;
  isSleeping = false;
  if (wasSleeping) scheduleWander();
}

function getRandomWanderDistance(minX, maxX, bounds, min, max) {
  const availableLeft = Math.max(0, bounds.x - minX);
  const availableRight = Math.max(0, maxX - bounds.x);
  const maxAvailable = Math.max(availableLeft, availableRight);
  const minDistance = Math.min(min, maxAvailable);
  const maxDistance = Math.max(minDistance, Math.min(max, maxAvailable));
  return randomInt(minDistance, maxDistance);
}

function handlePetDragStart(pointerPayload) {
  const pointer = getValidPointer(pointerPayload);
  if (!pointer || !petWindow || !state.petVisible) return;

  stopPetMotionForInteraction();
  petDrag = {
    startPointer: pointer,
    startBounds: petWindow.getBounds(),
    samples: [{ x: pointer.screenX, y: pointer.screenY, t: performance.now() }],
  };
  perch?.detach();
  syncPetWindowLevel();
}

function handlePetDragMove(pointerPayload) {
  const pointer = getValidPointer(pointerPayload);
  if (!pointer || !petDrag || !petWindow) return;
  const now = performance.now();
  petDrag.samples.push({ x: pointer.screenX, y: pointer.screenY, t: now });
  petDrag.samples = petDrag.samples.filter((p) => now - p.t < 180);

  const deltaX = pointer.screenX - petDrag.startPointer.screenX;
  const deltaY = pointer.screenY - petDrag.startPointer.screenY;
  const target = clampPetPosition(
    petDrag.startBounds.x + deltaX,
    petDrag.startBounds.y + deltaY,
    petDrag.startBounds,
    pointer,
  );
  movePetWindow(target.x, target.y);
}

function handlePetDragEnd(pointerPayload) {
  // Cancellation events can have zero/missing screen coordinates. Keep the last
  // valid drag position and release without adding any throwing impulse.
  if (!pointerPayload?.cancelled) handlePetDragMove(pointerPayload);
  if (!petDrag) {
    companion?.resumeAfterInteraction();
    return;
  }
  const velocity = pointerPayload?.cancelled ? { vx: 0, vy: 0 } : throwVelocity(petDrag.samples, performance.now());
  petDrag = null;
  // A careful placement can end a few pixels below the ledge. Catch it before
  // starting one-way falling physics, but preserve deliberate throws.
  const placedOnWindow = Math.hypot(velocity.vx, velocity.vy) < 280 && perch?.nearby();
  if (placedOnWindow) {
    companion.stop({ silent: true });
    sendToPet('pet:companionEnd', {});
  } else companion.drop(velocity);
  saveState();
  scheduleWander();
  broadcastState();
}

function getValidPointer(pointer) {
  if (!pointer || !Number.isFinite(pointer.screenX) || !Number.isFinite(pointer.screenY)) return null;
  return {
    screenX: pointer.screenX,
    screenY: pointer.screenY,
  };
}

function clampPetPosition(x, y, bounds, pointer) {
  const display = screen.getDisplayNearestPoint({
    x: Math.round(pointer.screenX),
    y: Math.round(pointer.screenY),
  });
  return clampWindowPosition(x, y, bounds, display.workArea);
}

function getPetArtSize() {
  const option = PET_SIZE_OPTIONS[state.petSize] ?? PET_SIZE_OPTIONS.medium;
  if (effectiveAppearance() === 'pixel') return option.pixel;
  // Bisqit places the 840px-wide pack in 140 design units and sizes the seated dog in points.
  return Math.round(140 * screen.getPrimaryDisplay().bounds.height * option.sunnyFraction / sunny.seated);
}

function getPetWindowSize() {
  const size = getPetArtSize();
  const height = effectiveAppearance() === 'sunny' ? Math.ceil(size * 0.91 + groundInset(size, 'sunny') + 12) : size + 74;
  return { width: size + 66, height };
}

function resizePetWindow() {
  typingZone = null;
  if (!isUsableWindow(petWindow)) return;
  const current = petWindow.getBounds();
  const next = getPetWindowSize();
  const oldGround = groundInset(current.width - 66, windowAppearance);
  windowAppearance = effectiveAppearance();
  const newGround = groundInset(next.width - 66, windowAppearance);
  const x = current.x + (current.width - next.width) / 2;
  const y = current.y + current.height - next.height + newGround - oldGround;
  const position = clampWindowPosition(x, y, next, screen.getDisplayMatching(current).workArea);
  petWindow.setBounds({ ...position, ...next }, false);
  state.petPosition = position;
}

// Transparent artboard margins may extend past a display. Keep the visible body inside.
function petScreenLimits(bounds, workArea, walking = false) {
  const limits = movementBounds(workArea, bounds.width, bounds.height);
  if (effectiveAppearance() !== 'sunny') return limits;
  const size = bounds.width - 66;
  const measured = bodyReport?.skin === 'sunny' && bodyReport.width === bounds.width && !walking;
  const left = measured ? bodyReport.left : 30 + size * .12;
  const right = measured ? bodyReport.right : 30 + size * .88;
  limits.left = Math.ceil(workArea.x - left + 8);
  limits.right = Math.floor(workArea.x + workArea.width - right - 8);
  return limits;
}

function clampWindowPosition(x, y, bounds, workArea) {
  const limits = petScreenLimits(bounds, workArea);
  const minX = limits.left;
  const minY = workArea.y;
  const maxX = limits.right;
  const maxY = Math.max(minY, workArea.y + workArea.height - bounds.height);

  return {
    x: clamp(Math.round(x), minX, maxX),
    y: clamp(Math.round(y), minY, maxY),
  };
}

function chooseWanderDirection(currentX, distance, minX, maxX) {
  const canMoveLeft = currentX - distance >= minX;
  const canMoveRight = currentX + distance <= maxX;

  if (canMoveLeft && canMoveRight) {
    if (lastWanderDirection && Math.random() < 0.62) return -lastWanderDirection;
    return Math.random() < 0.5 ? -1 : 1;
  }
  if (canMoveLeft) return -1;
  if (canMoveRight) return 1;
  return currentX - minX > maxX - currentX ? -1 : 1;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function randomInt(min, max) {
  return Math.round(min + Math.random() * (max - min));
}

function randomChoice(items) {
  return items[randomInt(0, items.length - 1)];
}

function movePetWindow(x, y) {
  if (!isUsableWindow(petWindow) || !Number.isFinite(x) || !Number.isFinite(y)) return;
  // Crossing the desktop origin can round to -0, which Electron rejects as a native integer.
  const rounded = { x: Math.round(x) || 0, y: Math.round(y) || 0 };
  const current = petWindow.getBounds();
  if (current.x !== rounded.x || current.y !== rounded.y) petWindow.setPosition(rounded.x, rounded.y, false);
  state.petPosition = rounded;
}

function stopCompanionActivity() {
  const wasFalling = Boolean(companion?.flight || companion?.suspendedFlight);
  companion?.stop();
  // Esc/Stop may end play, but must not freeze an unsupported pet in midair.
  if (wasFalling && !petDrag && !sendHomeTimer && state.petVisible) companion.drop({ vx: 0, vy: 0 });
  saveState();
  scheduleWander();
}

function reconcileDisplay() {
  companion?.stop();
  const supported = Boolean(perch?.current);
  perch?.detach();
  petDrag = null;
  stopSendHomeAnimation();
  stopWander({ notifyRenderer: true });
  if (!isUsableWindow(petWindow)) return;
  resizePetWindow();
  sendToPet('pet:companionEnd', { cancelPointer: true });
  saveState();
  broadcastState();
  if (supported && state.petVisible && !perch.nearby()) companion.drop({ vx: 0, vy: 0 });
}

function canUseWindowSurfaces() {
  return process.platform === 'darwin' && state.adopted && state.windowWalking && state.petVisible
    && !presence.locked && !presence.suspended && !quitting;
}

function currentSurfaces() {
  if (!canUseWindowSurfaces() || windowSurfaces?.status !== 'ready') return [];
  return exposedSurfaces(windowSurfaces.windows, screen.getAllDisplays().map((d) => d.workArea));
}

function screenBody(bounds) {
  return { x: bounds.x + bodyReport.left, y: bounds.y + bodyReport.top,
    width: bodyReport.right - bodyReport.left, height: bodyReport.bottom - bodyReport.top };
}

function handleInteractionSample({ trusted, fileDrag, target }) {
  if (typingPermission !== trusted) {
    typingPermission = trusted;
    sendToWindow(settingsWindow, 'state:changed', normalizeStateForRenderer());
  }
  if (nativeFileDrag !== fileDrag) {
    nativeFileDrag = fileDrag;
    sendToPet('pet:fileDrag', fileDrag);
  }
  if (!trusted || !target || ![target.x, target.y, target.width, target.height].every(Number.isFinite)
      || !state.typingAvoidance || !state.petVisible || presence.locked || presence.suspended) return;
  typingZone = { target, until: Date.now() + 1600 };
  if (dodgeWalking || !isUsableWindow(petWindow) || !petWindow.isVisible() || !bodyReport
      || !canWanderNow({ allowCurrentWander: true, dodging: true })) return;
  const bounds = petWindow.getContentBounds();
  if (bodyReport.width !== bounds.width || !overlapsTyping(screenBody(bounds), target)) return;
  if (isWandering) stopWander({ notifyRenderer: true });
  startWander(target);
}

function syncWindowTracking() {
  if (interactionMonitor) {
    interactionMonitor.typing = state.typingAvoidance;
    if (!quitting && state.adopted && state.petVisible && isUsableWindow(petWindow)
        && !presence.suspended && !presence.locked && (state.typingAvoidance || effectiveAppearance() === 'sunny')
        && process.env.COMTRIEVER_TEST_MODE !== '1') interactionMonitor.start();
    else if (interactionMonitor.timer) {
      interactionMonitor.stop();
      nativeFileDrag = false;
      typingZone = null;
      sendToPet('pet:fileDrag', false);
    }
  }
  if (!windowSurfaces) return;
  if (canUseWindowSurfaces() && (process.env.COMTRIEVER_TEST_MODE !== '1' || process.env.COMTRIEVER_TEST_SURFACES === '1')) {
    if (windowSurfaces.status === 'off') windowSurfaces.start();
  } else if (windowSurfaces.status !== 'off') windowSurfaces.stop();
}

function updatePresence(idleSeconds, now = Date.now()) {
  const wasAway = presence.awaySince !== null;
  const returned = presence.sample(idleSeconds, now);
  if (!wasAway && presence.awaySince !== null && state.welcomeBack && state.petVisible) sendToPet('pet:away');
  if (returned) {
    // A queued welcome expires rather than interrupting a long interaction later.
    pendingWelcome = state.welcomeBack && state.petVisible ? { ...returned, expiresAt: now + 30000 } : null;
    handleSystemUserActive();
  }
  flushWelcome(now);
}

function flushWelcome(now = Date.now()) {
  if (!pendingWelcome) return;
  if (now > pendingWelcome.expiresAt || !state.welcomeBack || !state.petVisible) { pendingWelcome = null; return; }
  if (presence.locked || presence.suspended || companion?.busy || petDrag || sendHomeTimer || rendererActivity !== 'idle') return;
  const payload = pendingWelcome;
  pendingWelcome = null;
  stopWander({ notifyRenderer: true });
  rendererActivity = 'busy';
  sendToPet('pet:welcome', { seconds: payload.seconds, level: model.bond(state.progress).level });
}

function pausePresence(kind) {
  presence.pause(kind, Date.now(), powerMonitor.getSystemIdleTime());
  companion?.stop();
  stopWander({ notifyRenderer: true });
  petDrag = null;
  sendToPet('pet:companionEnd', { cancelPointer: true });
  syncWindowTracking();
}

function resumePresence(kind) {
  presence.resume(kind);
  syncWindowTracking();
  checkSystemIdleState();
  companion.checkReminders();
}

const hasInstanceLock = app.requestSingleInstanceLock();
if (!hasInstanceLock) app.quit();
app.on('second-instance', openSettingsWindow);

function sunnyFrameForURL(source, walking = false, metadataOnly = false) {
  const url = new URL(source);
  if (!sunny || url.protocol !== 'retriever-art:') return null;
  if (sunny.poseDirectory && url.hostname === sunny.photoHost) {
    const pose = /^\/assets\/poses\/sunny\/((?:motion\/)?[a-z0-9-]+\.png)$/.exec(url.pathname);
    if (pose) {
      if (metadataOnly) return sunnyPoseInfo(sunny, pose[1]);
      return fs.promises.readFile(path.join(sunny.poseDirectory, pose[1])).then(png => ({ png }));
    }
  }
  const match = /^\/([A-Za-z]+)\/(\d+)$/.exec(url.pathname);
  if (!match) return null;
  const forPet = url.hostname === sunny.photoHost;
  if (!forPet && url.hostname !== 'sunny') return null;
  const body = url.searchParams.get('body');
  return packedFrame(sunny, match[1], Number(match[2]), body === null ? undefined : Number(body), forPet && walking);
}

app.whenReady().then(() => {
  if (!hasInstanceLock) return;
  app.setName('Comtriever');
  sunnyCachePath = path.join(app.getPath('userData'), 'retrievers', 'sunny.pack');
  sunny = loadSunny(sunnyCachePath);
  protocol.handle('retriever-art', async (request) => {
    try {
      const frame = await sunnyFrameForURL(request.url);
      if (frame) return new Response(frame.png, { headers: { 'Content-Type': 'image/png', 'Access-Control-Allow-Origin': '*' } });
    } catch { /* Skip damaged individual frames without interrupting the current pose. */ }
    return new Response(null, { status: 404 });
  });
  loadState();
  windowSurfaces = new WindowSurfaces(app.isPackaged
    ? path.join(process.resourcesPath, 'native', 'window-surfaces')
    : path.join(__dirname, '../build/native/window-surfaces'));
  interactionMonitor = new InteractionMonitor(windowSurfaces.executable, handleInteractionSample);
  windowSurfaces.on('change', () => {
    if (lastSurfaceStatus !== windowSurfaces.status) {
      lastSurfaceStatus = windowSurfaces.status;
      broadcastState();
    }
  });
  companion = new CompanionController({
    pet: () => petWindow, state: () => state,
    petSize: getPetArtSize,
    appearance: effectiveAppearance,
    createChaseGait: () => effectiveAppearance() === 'sunny' ? createChaseGait(sunny?.gait, getPetArtSize()) : null,
    blocked: () => Boolean(petDrag || ['file', 'held'].includes(rendererActivity) || presence.locked || presence.suspended),
    interrupt: stopPetMotionForInteraction, resume: scheduleWander,
    move: movePetWindow, send: sendToPet, save: saveState, broadcast: broadcastState,
    openSettings: openSettingsWindow,
    surfaces: currentSurfaces, detachSupport: () => perch?.detach(), attachSupport: (surface) => perch.attach(surface),
  });
  perch = new WindowPerch({
    appearance: effectiveAppearance,
    tracker: windowSurfaces, enabled: canUseWindowSurfaces, surfaces: currentSurfaces,
    bounds: () => isUsableWindow(petWindow) ? petWindow.getBounds() : null,
    petSize: getPetArtSize,
    screenBounds: (b) => petScreenLimits(b, screen.getDisplayMatching(b).workArea),
    blocked: () => Boolean(petDrag || companion.busy || sendHomeTimer || ['file', 'held'].includes(rendererActivity) || presence.locked || presence.suspended || windowSurfaces.status === 'starting'),
    move: movePetWindow, send: sendToPet, save: saveState,
    supportChanged: syncPetWindowLevel,
    interruptWander: () => stopWander({ notifyRenderer: true }), fall: () => companion.drop({ vx: 0, vy: 0 }),
  });
  createTray();
  createSettingsWindow();
  if (state.adopted) {
    showPetAfterLoginLaunch();
    applyLaunchAtLoginSetting();
    createPetWindow();
    companion.start();
  }
  screen.on('display-removed', reconcileDisplay);
  screen.on('display-metrics-changed', reconcileDisplay);
  powerMonitor.on('suspend', () => pausePresence('suspended'));
  powerMonitor.on('resume', () => resumePresence('suspended'));
  powerMonitor.on('lock-screen', () => pausePresence('locked'));
  powerMonitor.on('unlock-screen', () => resumePresence('locked'));

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createSettingsWindow();
      createPetWindow();
    }
  });
});

app.on('before-quit', () => {
  quitting = true;
  interactionMonitor?.stop();
  perch?.dispose();
  windowSurfaces?.stop();
  companion?.dispose();
  saveState();
});

app.on('window-all-closed', () => {
  stopWorkAppWatcher();
  stopClipboardWatcher();
  stopSystemIdleWatcher();
  stopCursorProximityWatcher();
  stopSendHomeAnimation();
  stopWander();
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('state:get', () => normalizeStateForRenderer());
ipcMain.handle('assets:getRetrieverManifest', (_event, skin) =>
  (skin ?? effectiveAppearance()) === 'sunny' && sunny ? sunnyManifest(sunny) : pixelManifest());
ipcMain.handle('assets:getFrameInfo', async (event, source, walking) => {
  if (event.sender !== petWindow?.webContents || typeof source !== 'string') return null;
  if (!source.startsWith('retriever-art:')) return packagedFrame(source);
  const frame = await sunnyFrameForURL(source, walking === true, walking !== true);
  if (walking === true) return frame;
  return frame && { geometry: frame.geometry, mask: frame.mask };
});
ipcMain.handle('profile:save', (event, input) => event.sender === settingsWindow?.webContents && saveProfile(input));
ipcMain.handle('profile:importSunny', async (event) => {
  if (event.sender !== settingsWindow?.webContents) return { ok: false };
  const result = await dialog.showOpenDialog(settingsWindow, { title: 'Bisqit 앱 선택', properties: ['openFile'], filters: [{ name: 'Mac 앱', extensions: ['app'] }] });
  if (result.canceled) return { canceled: true };
  try {
    sunny = importSunny(result.filePaths[0], sunnyCachePath);
    resizePetWindow();
    broadcastState();
    return { ok: true };
  } catch { return { ok: false, message: '선택한 앱에서 실제 모습을 찾지 못했어요. Bisqit 앱을 선택해 주세요.' }; }
});
ipcMain.handle('fileDrop:inspect', (_event, paths) => inspectDroppedItems(paths));
ipcMain.handle('fileDrop:open', (_event, itemPath) => openDroppedItem(itemPath));
ipcMain.handle('fileDrop:copyPaths', (_event, paths) => copyDroppedItemPaths(paths));
ipcMain.handle('fileDrop:trash', (_event, paths) => trashDroppedItems(paths));
ipcMain.on('pet:sendHome', sendPetHome);
ipcMain.on('settings:open', openSettingsWindow);
ipcMain.on('pet:callBack', callPetBack);
ipcMain.on('pet:setDisplayMode', (_event, displayMode) => setDisplayMode(displayMode));
ipcMain.on('pet:setSize', (_event, petSize) => setPetSize(petSize));
ipcMain.on('pet:setWanderEnabled', (_event, wanderEnabled) => setWanderEnabled(wanderEnabled));
ipcMain.on('pet:setLaunchAtLogin', (_event, launchAtLogin) => setLaunchAtLogin(launchAtLogin));
ipcMain.on('pet:interruptMotion', stopPetMotionForInteraction);
ipcMain.on('pet:sleepStarted', handlePetSleepStarted);
ipcMain.on('pet:awake', markPetAwake);
ipcMain.on('pet:idleReady', handlePetIdleReady);
ipcMain.on('settings:typingPermission', (event) => {
  if (event.sender !== settingsWindow?.webContents || process.platform !== 'darwin') return;
  require('electron').systemPreferences.isTrustedAccessibilityClient(true);
  shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility').catch(() => {});
});
ipcMain.on('pet:body', (event, body) => {
  if (event.sender !== petWindow?.webContents || body?.skin !== effectiveAppearance()
      || ![body.width, body.left, body.right, body.top, body.bottom].every(Number.isFinite)
      || body.right <= body.left || body.bottom <= body.top) return;
  bodyReport = body;
});
ipcMain.on('pet:sunnySeat', (event, index) => {
  if (event.sender === petWindow?.webContents && Number.isInteger(index) && index >= 0 && index < sunny?.gait?.sitCount) sunnySeat = index;
});
ipcMain.on('pet:dragStart', (_event, pointer) => handlePetDragStart(pointer));
ipcMain.on('pet:dragMove', (_event, pointer) => handlePetDragMove(pointer));
ipcMain.on('pet:dragEnd', (_event, pointer) => handlePetDragEnd(pointer));
ipcMain.on('pet:updatePosition', (_event, position) => {
  if (!position || typeof position.x !== 'number' || typeof position.y !== 'number') return;
  state.petPosition = position;
  saveState();
});

ipcMain.on('pet:activity', (event, activity) => {
  if (event.sender !== petWindow?.webContents || !['idle', 'walk', 'busy', 'file', 'held'].includes(activity)) return;
  rendererActivity = activity;
  if (['busy', 'file', 'held'].includes(activity)) stopWander();
  if (activity === 'idle') scheduleWander();
});
ipcMain.handle('companion:play', (_event, kind) => companion.startPlay(kind));
ipcMain.on('companion:stop', stopCompanionActivity);
ipcMain.on('companion:ballMuzzle', (event, payload) => {
  if (payload && event.sender === petWindow?.webContents) companion?.setBallMuzzle(payload.catchId, payload.point, event.sender);
});
ipcMain.on('companion:pet', (event, region) => {
  if (event.sender !== petWindow?.webContents || !['head', 'body', 'belly'].includes(region) || companion.busy) return;
  const xp = model.reward(state.progress, 'pet');
  if (xp) { saveState(); broadcastState(); sendToPet('pet:bondReward', { xp, source: 'stroke' }); }
});
ipcMain.on('companion:option', (_event, payload) => {
  const { key, value } = payload ?? {};
  if (!['windowWalking', 'welcomeBack', 'typingAvoidance'].includes(key) || typeof value !== 'boolean') return;
  state[key] = value;
  if (key === 'typingAvoidance' && !value) {
    typingZone = null;
    if (dodgeWalking) stopWander({ notifyRenderer: true, reschedule: true, save: true });
  }
  if (key === 'windowWalking' && !value && perch?.current) perch.loseSupport();
  if (key === 'welcomeBack' && !value) pendingWelcome = null;
  saveState();
  broadcastState();
});
ipcMain.on('toy:pointer', (event, payload) => {
  const { phase, pointer } = payload ?? {};
  if (['start', 'move', 'end', 'cancel'].includes(phase)) companion.toyPointer(phase, pointer, event.sender);
});
ipcMain.handle('reminders:add', (_event, input) => {
  if (state.reminders.length >= 100) return { ok: false, message: '일정은 100개까지 저장할 수 있어요. 완료한 일정을 지워주세요.' };
  try {
    const reminder = model.createReminder(input);
    state.reminders.push(reminder);
    if (!saveState()) {
      state.reminders.pop();
      return { ok: false, message: '일정을 저장하지 못했어요. 저장 공간을 확인해주세요.' };
    }
    broadcastState();
    return { ok: true, reminder };
  } catch (error) { return { ok: false, message: error.message }; }
});
ipcMain.handle('reminders:action', (_event, payload) => companion.reminderAction(payload?.id, payload?.action));
