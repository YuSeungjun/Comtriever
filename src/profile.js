const profilePanel = document.querySelector('#profilePanel');
const profileForm = document.querySelector('#profileForm');
const dogNameInput = document.querySelector('#petName');
const nameError = document.querySelector('#nameError');
const profileFeedback = document.querySelector('#profileFeedback');
const skinChoices = [...profileForm.querySelectorAll('[name=appearance]')];
const saveProfileButton = document.querySelector('#saveProfile');
let editingProfile = false;
let profileState;
let previewTimer;
let previewTick = 0;
let submittingProfile = false;
let nameShake;

function clearNameError() {
  nameShake?.cancel();
  dogNameInput.removeAttribute('aria-invalid');
  nameError.textContent = '';
}

function showNameError(message) {
  dogNameInput.setAttribute('aria-invalid', 'true');
  nameError.textContent = message;
  dogNameInput.focus();
  nameShake?.cancel();
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    nameShake = dogNameInput.animate(
      [0, -3, 3, -2, 0].map(x => ({ transform: `translateX(${x}px)` })),
      { duration: 240, easing: 'ease-in-out' },
    );
  }
}

function previewFrame() {
  if (profilePanel.hidden || document.hidden) return;
  const pixelFrame = [1, 2, 3, 4, 3, 2][previewTick % 6];
  document.querySelector('#pixelPreview').src = './assets/poses/pixel/greet-' + pixelFrame + '.png';
  if (profileState.sunnyAvailable) {
    document.querySelector('#sunnyPreview').src = 'retriever-art://sunny/greet/' + (previewTick * 5 % profileState.sunnyGreetFrames);
  }
  previewTick++;
}

function renderProfile(state) {
  profileState = state;
  const visible = !state.adopted || editingProfile;
  const opening = visible && profilePanel.hidden;
  document.querySelector('#dashboard').hidden = visible;
  profilePanel.hidden = !visible;
  skinChoices[1].labels[0].querySelector('.skin-label').firstChild.textContent = state.sunnyAppearanceLabel;
  document.querySelector('#profileSummary').textContent = state.petName + ' · ' + (state.appearance === 'sunny' ? state.sunnyAppearanceLabel : '도트 그림');
  if (!visible) {
    clearInterval(previewTimer);
    previewTimer = null;
    return;
  }
  skinChoices[1].disabled = !state.sunnyAvailable;
  if (!state.sunnyAvailable && skinChoices[1].checked) skinChoices[0].checked = true;
  document.querySelector('#sunnyPreview').hidden = !state.sunnyAvailable;
  document.querySelector('#sunnyMissing').hidden = state.sunnyAvailable;
  document.querySelector('#importHelp').hidden = state.sunnyAvailable;
  document.querySelector('#cancelProfile').hidden = !state.adopted;
  document.querySelector('#profileHeading').textContent = state.adopted ? '이름과 모습 바꾸기' : '어떤 모습이 좋아요?';
  saveProfileButton.textContent = state.adopted ? '저장하기' : '데려오기';
  if (opening) {
    const initial = state.adopted ? state.appearance : state.sunnyAvailable ? 'sunny' : 'pixel';
    skinChoices.find(choice => choice.value === initial).checked = true;
    dogNameInput.value = state.adopted ? state.petName : '';
    clearNameError();
    profileFeedback.textContent = '';
    previewTick = 0;
    previewFrame();
    previewTimer = setInterval(previewFrame, 190);
  }
}

dogNameInput.addEventListener('input', () => {
  if (dogNameInput.value.trim()) clearNameError();
  profileFeedback.textContent = '';
});
profileForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submittingProfile) return;
  submittingProfile = true;
  saveProfileButton.disabled = true;
  profileFeedback.textContent = '';
  const submittedName = dogNameInput.value;
  try {
    const result = await window.comtriever.saveProfile({ name: submittedName, appearance: profileForm.elements.appearance.value });
    if (result?.ok) {
      editingProfile = false;
      renderState(result.state);
    } else if (result?.field === 'name') {
      if (dogNameInput.value === submittedName) showNameError(result.message);
    } else {
      profileFeedback.textContent = result?.message ?? '프로필을 저장하지 못했어요.';
    }
  } catch { profileFeedback.textContent = '프로필을 저장하지 못했어요. 다시 시도해 주세요.'; }
  finally { submittingProfile = false; saveProfileButton.disabled = false; }
});
document.querySelector('#editProfile').addEventListener('click', () => {
  editingProfile = true;
  renderProfile(profileState);
  dogNameInput.focus();
});
document.querySelector('#cancelProfile').addEventListener('click', () => {
  editingProfile = false;
  renderProfile(profileState);
  document.querySelector('#editProfile').focus();
});
document.querySelector('#importSunny').addEventListener('click', async () => {
  try {
    const result = await window.comtriever.importSunny();
    if (result?.ok) {
      renderProfile(await window.comtriever.getState());
      skinChoices[1].checked = true;
      previewFrame();
    }
    profileFeedback.textContent = result?.message ?? '';
  } catch { profileFeedback.textContent = '실제 모습을 불러오지 못했어요.'; }
});
