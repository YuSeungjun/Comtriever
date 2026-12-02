// Run twice with one isolated directory to exercise migration and real restarts.
const { app, BrowserWindow, dialog } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DEVELOPMENT_PACK } = require('../src/sunny-pack');
const directory = process.env.COMTRIEVER_ADOPTION_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'comtriever-adoption-'));
const restore = process.env.COMTRIEVER_ADOPTION_RESTORE === '1';
const withoutSource = process.env.COMTRIEVER_ADOPTION_EMPTY === '1';
app.setPath('userData', directory);
process.env.COMTRIEVER_TEST_MODE = '1';
if (!restore && !withoutSource) fs.writeFileSync(path.join(directory, 'state.json'), JSON.stringify({
  petPosition: { x: 89, y: 33 }, progress: { xp: 87 }, reminders: [{ id: 'old' }], petSize: 'large',
}));
if (withoutSource || restore) {
  const source = require('../src/sunny-pack');
  const load = source.loadSunny;
  source.loadSunny = cache => load(cache, [], withoutSource ? null : DEVELOPMENT_PACK);
}
require('../src/main');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(condition, label) {
  const end = Date.now() + 16000;
  while (Date.now() < end) { if (await condition()) return; await delay(40); }
  const win = find('pet');
  if (win) console.error(await win.webContents.executeJavaScript('({name:animator?.currentName,frame:animator?.frame,hidden:document.hidden,activity:companionState.activity,visible:companionState.petVisible,welcome:companionState.welcomeBack,images:animator?.images.slice(-3).map(i=>[i.src,i.complete,i.naturalWidth]),busy,airborne,playingWithToy})'));
  throw Error('Timed out: ' + label);
}
const find = page => BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('/' + page + '.html'));
app.whenReady().then(async () => {
  try {
    await waitFor(() => find('settings'), 'settings');
    const ui = source => find('settings').webContents.executeJavaScript(source);
    await waitFor(() => ui('typeof profileState !== "undefined" && !!profileState').catch(() => false), 'profile');
    const state = await ui('window.comtriever.getState()');
    if (withoutSource) {
      assert.equal(state.sunnyAvailable, false);
      assert.equal(await ui('skinChoices[1].disabled && skinChoices[0].checked && importSunny.checkVisibility()'), true);
      dialog.showOpenDialog = async () => ({ canceled: true });
      assert.equal(await ui('window.comtriever.importSunny().then(result => result.canceled)'), true);
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] });
      await ui('importSunny.click()');
      await waitFor(() => ui('profileFeedback.textContent.includes("Bisqit 앱을 선택해 주세요")'), 'import error in the profile');
      find('settings').close();
      await waitFor(() => !find('settings'), 'closed before adoption');
      app.emit('activate');
      await waitFor(() => find('settings') && ui('typeof profileState !== "undefined" && !!profileState').catch(() => false), 'return to adoption');
      assert.equal(find('pet'), undefined);
    }
    if (restore) {
      assert.equal(state.adopted, true); assert.equal(state.petName, '누리🐶');
      assert.equal(state.petSize, 'small'); assert.equal(state.reminders.length, 1);
      assert.equal(await ui('profilePanel.hidden'), true);
      await waitFor(() => find('pet')?.isVisible(), 'saved profile shows the desktop dog on restart');
      const cached = fs.existsSync(path.join(directory, 'retrievers', 'sunny.pack'));
      assert.equal(state.sunnyAvailable, cached || fs.existsSync(DEVELOPMENT_PACK), 'local artwork survives removal of Bisqit');
    } else {
      assert.equal(state.adopted, false); assert.equal(state.petSize, 'medium');
      assert.equal(state.bond.xp, 0); assert.deepEqual(state.reminders, []);
      assert.equal(find('pet'), undefined);
      assert.equal(await ui('profilePanel.hidden'), false);
      assert.equal(await ui('dogNameInput.value'), '', 'the user names their dog');
      assert.equal(await ui('dogNameInput.placeholder'), '이름을 지어주세요');
      assert.equal(await ui('nameError.textContent'), '');
      assert.deepEqual(await ui('skinChoices.map(input => input.labels[0].querySelector(".skin-label").firstChild.textContent)'), ['도트 그림', state.sunnyAppearanceLabel]);
      const photoAvailable = fs.existsSync(path.join(directory, 'retrievers', 'sunny.pack')) || (!withoutSource && fs.existsSync(DEVELOPMENT_PACK));
      assert.equal(state.sunnyAvailable, photoAvailable);
      await ui('saveProfileButton.click()');
      await waitFor(() => ui('nameError.textContent === "강아지 이름을 입력해 주세요."'), 'inline error for empty name');
      assert.ok(await ui('dogNameInput.getAttribute("aria-invalid") === "true" && document.activeElement === dogNameInput'));
      assert.equal(await ui('getComputedStyle(dogNameInput).borderTopColor'), 'rgb(176, 62, 53)');
      assert.equal(await ui('nameShake?.effect.getTiming().duration ?? 0'), await ui('matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 240'));
      const settingsContents = find('settings').webContents;
      settingsContents.debugger.attach('1.3');
      try {
        await settingsContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
        await ui('dogNameInput.value = "도담"; dogNameInput.dispatchEvent(new Event("input")); dogNameInput.value = "   "; dogNameInput.dispatchEvent(new Event("input")); dogNameInput.focus()');
        assert.equal(await ui('nameError.textContent'), '');
        const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
        await settingsContents.debugger.sendCommand('Input.dispatchKeyEvent', { ...enter, type: 'keyDown', text: '\r' });
        await settingsContents.debugger.sendCommand('Input.dispatchKeyEvent', { ...enter, type: 'keyUp' });
        await waitFor(() => ui('nameError.textContent && !dogNameInput.getAnimations().length && !submittingProfile'), 'reduced-motion submit keeps the inline error');
        assert.equal(await ui('dogNameInput.getAttribute("aria-invalid")'), 'true');
      } finally { settingsContents.debugger.detach(); }
      assert.equal(find('pet'), undefined);
      await ui('dogNameInput.value = "누리🐶"; dogNameInput.dispatchEvent(new Event("input")); skinChoices[0].click()');
      assert.ok(await ui('!nameError.textContent && !dogNameInput.hasAttribute("aria-invalid")'));
      if (photoAvailable) {
        assert.ok(await ui('document.querySelector("#importHelp").hidden && !skinChoices[1].disabled'), 'real appearance is ready without importing');
        await ui('skinChoices[1].click()');
        assert.equal(await ui('dogNameInput.value'), '누리🐶');
        await waitFor(() => ui('sunnyPreview.complete && sunnyPreview.naturalWidth > 0'), 'photographic preview');
      }
      await delay(150);
      if (process.env.COMTRIEVER_QA_DIR) fs.writeFileSync(path.join(process.env.COMTRIEVER_QA_DIR, 'adoption.png'), (await find('settings').webContents.capturePage()).toPNG());
      await ui('saveProfileButton.click()');
      await waitFor(() => find('pet'), 'adoption creates pet');
      const pet = source => find('pet').webContents.executeJavaScript(source);
      await waitFor(() => pet('typeof animator !== "undefined" && !!animator?.image?.naturalWidth').catch(() => false), 'pet art decoded');
      const selected = photoAvailable ? 'sunny' : 'pixel';
      assert.equal(await ui('profileSummary.textContent'), '누리🐶 · ' + (photoAvailable ? state.sunnyAppearanceLabel : '도트 그림'));
      await waitFor(() => ui(`[...modePets].every(img => img.dataset.skin === "${selected}" && img.complete && img.naturalWidth > 0)`), 'both display modes show the selected dog');
      for (const [width, height] of [[360, 580], [480, 820]]) {
        find('settings').setSize(width, height);
        await waitFor(() => ui(`innerWidth === ${width}`), 'window resized');
        await ui('selectTab("today")');
        assert.ok(await ui('[snackButton, ballButton].every(b => b.getBoundingClientRect().top >= 0 && b.getBoundingClientRect().bottom <= innerHeight)'), 'play actions visible at ' + width);
        if (width === 360) {
          await ui('document.querySelector(".guide").scrollIntoView()');
          assert.ok(await ui('document.querySelector(".tabs").getBoundingClientRect().top === 0 && document.querySelector(".header").getBoundingClientRect().bottom < 0'), 'only the tabs stay pinned');
          await ui('window.scrollTo(0, 0)');
        }
      }
      find('settings').hide();
      find('pet').webContents.setBackgroundThrottling(false);
      await ui('window.comtriever.setWanderEnabled(false); window.comtriever.setCompanionOption("windowWalking", false)');
      const errors = [];
      find('pet').webContents.on('console-message', (_event, level, message) => {
        if (level >= 3) errors.push(message);
      });
      assert.equal(await pet('animator.manifest.skin'), selected);
      if (photoAvailable) {
        assert.equal(await pet(`(() => { const c=document.createElement('canvas'); c.width=c.height=360; const ctx=c.getContext('2d'); ctx.drawImage(animator.image,0,0,360,360); const a=ctx.getImageData(0,0,360,360).data; return !a[3] && a.some((v,i)=>i%4===3 && v>245); })()`), true);
        await waitFor(() => pet('!airborne && !playingWithToy'), 'ready for a greeting');
        await pet('showWelcome({seconds:42,level:1})');
        await waitFor(() => pet('animator.currentName === "greet" && animator.frame > 0'), 'Sunny greeting');
        const dropped = path.join(directory, '산책.txt');
        fs.writeFileSync(dropped, '산책');
        const inspector = find('pet').webContents.debugger;
        inspector.attach('1.3');
        try {
          for (const type of ['dragEnter', 'dragOver', 'drop']) {
            await inspector.sendCommand('Input.dispatchDragEvent', { type, x: 4, y: 4, data: { items: [], files: [dropped], dragOperationsMask: 1 } });
          }
          assert.equal(await pet('isFileInteractionActive() || stage.classList.contains("file-dragging")'), false, 'transparent margin declines the file');
          await pet('layout.update()');
          const point = await pet('({ x: Math.round((layout.body.left + layout.body.right) / 2), y: Math.round((layout.body.top + layout.body.bottom) / 2) })');
          for (const type of ['dragEnter', 'dragOver', 'drop']) {
            await inspector.sendCommand('Input.dispatchDragEvent', { type, ...point, data: { items: [], files: [dropped], dragOperationsMask: 1 } });
          }
          await waitFor(() => pet('fileMenuOpen && droppedItems.length === 1'), 'Sunny file recovery');
        } finally { inspector.detach(); }
        if (process.env.COMTRIEVER_QA_DIR) fs.writeFileSync(path.join(process.env.COMTRIEVER_QA_DIR, 'sunny-on-desktop.png'), (await find('pet').webContents.capturePage()).toPNG());
      }
      await pet('endFileInteraction()');
      await ui('window.comtriever.setPetSize("small"); window.comtriever.addReminder({title:"산책", at:Date.now()+600000})');
      await ui('editProfile.click(); skinChoices[0].click(); saveProfileButton.click()');
      await waitFor(() => pet('animator?.manifest.skin === "pixel"'), 'switch to pixel');
      await pet('showWelcome({seconds:42,level:1})');
      await waitFor(() => pet('animator.currentName === "greet" && animator.frame > 0'), 'pixel greet');
      assert.deepEqual(errors, []);
    }
    const scenario = withoutSource ? 'fresh install without Bisqit' : restore ? 'restart' : 'migration and skin selection';
    console.log('Adoption ' + scenario + ' passed.');
    app.quit();
  } catch (error) { console.error(error); app.exit(1); }
});
