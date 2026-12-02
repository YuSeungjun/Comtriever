# 개발과 빌드

[소개로 돌아가기](../README.md)

## 개발 환경

macOS, Node.js·npm, Xcode Command Line Tools가 필요합니다. 일반 사용자는 이 도구 없이 [DMG 설치 파일](https://github.com/YuSeungjun/Comtriever/releases/latest/download/comtrierver.dmg)만 내려받으면 됩니다.

```bash
npm ci
npm start
```

`npm start`는 필요할 때 창 감지용 네이티브 프로그램을 빌드합니다. 도트 그림은 `src/assets/`, 리본트리버의 완성된 사진과 전환 프레임은 `local-assets/ribbontriever/`에서 읽습니다. 두 외형 모두 저장소에 포함되어 있습니다.

## 검사

```bash
npm run check
npm test
npm run test:electron
```

Electron 검사는 임시 저장 폴더와 테스트 창을 사용합니다. 실제 사용자 데이터와 로그인 자동 실행 설정은 변경하지 않습니다. 창이 화면에 나타나므로 다른 GUI 테스트와 동시에 실행하지 마세요. macOS 이벤트 전송 권한이 없는 환경에서는 일부 실제 마우스 클릭 검사를 건너뜁니다.

## DMG 만들기

```bash
npm run dist
```

Apple Silicon과 Intel Mac 공용 `dist/comtrierver.dmg`를 생성합니다. 기본 배포 명령은 ad-hoc 서명을 사용하며 Apple Developer ID 서명·공증을 하지 않습니다.

일반 DMG에는 도트 그림과 리본트리버가 함께 들어갑니다. 별도로 편집한 리본트리버 팩과 그 옆의 `poses/`로 개인용 DMG를 만들려면 `COMTRIEVER_RIBBON_PACK=/path/to/ribbontriever.pack npm run dist:personal`을 실행하세요. 결과물은 `dist/personal/`에 저장됩니다.

정식 서명 배포는 Developer ID Application 인증서와 공증 환경을 준비한 뒤 실행합니다.

```bash
export APPLE_API_KEY=/absolute/path/AuthKey_XXXXXXXXXX.p8
export APPLE_API_KEY_ID=XXXXXXXXXX
export APPLE_API_ISSUER=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
npm run dist:mac
```

Apple ID 방식을 사용하는 경우 `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`를 설정합니다. 인증서, API 키와 비밀번호는 저장소에 넣지 마세요.

## 이미지 관리

| 경로 | 역할 | Git 포함 여부 |
| --- | --- | --- |
| `src/assets/retriever/` | 앱이 직접 사용하는 프레임과 애니메이션 정의 | 포함 |
| `local-assets/ribbontriever/` | DMG에 들어가는 사진 팩, 연결 프레임과 클릭 윤곽 | 포함 |
| `local-assets/ribbon-design/` | 리본 이미지, 프레임별 목 위치와 걸음 전환 제작 자료 | 포함 |
| `logo/` | 앱 아이콘과 메뉴 막대 아이콘 원본 | 포함 |
| `docs/images/` | README 소개 이미지와 실제 화면 | 포함 |
| `new_img/` | 스프라이트 가공용 원본·작업 이미지 | 로컬 전용 |
| `img/` | 현재 사용하지 않는 이전 이미지 | 로컬 전용 |
| `docs/analysis/` | 개발 중 조사 자료 | 로컬 전용 |
| `build/`, `dist/` | 빌드 결과물. `build/`의 서명 설정 파일은 예외 | 로컬 전용 |

### 원본 그림을 다시 가공할 때만

일반 실행·테스트·DMG 빌드에는 `assets:prepare`가 필요하지 않습니다. 원본 그림을 직접 수정할 때만 아래 명령을 사용합니다.

```bash
COMTRIEVER_SPRITE_SOURCE_DIR=/absolute/path/to/artwork npm run assets:prepare
```

환경 변수를 생략하면 로컬 `new_img/`를 사용합니다. 입력 폴더 아래의 `무제 폴더`, `무제 폴더 2` 구조와 파일 이름은 `scripts/prepare-retriever-assets.js`에 정의되어 있습니다. 원본이 없거나 형식이 맞지 않으면 기존 앱 이미지를 바꾸기 전에 중단합니다.

아이콘만 다시 만들려면:

```bash
npm run icons:prepare
```

## README 이미지

소개 장면은 앱의 원래 캐릭터 이미지와 애니메이션 코드로 렌더링했습니다. 설정 화면은 사용자 데이터와 분리한 예시 저장 데이터로 실제 앱을 실행해 캡처했습니다. 자세한 원본과 갱신 방법은 [소개 이미지 설명](images/README.md)을 참고하세요.

macOS에서 실제 입력자리 비켜주기를 확인하려면 `npm run test:typing:native`를 실행하세요. 손쉬운 사용 권한이 있는 환경에서 테스트용 AppKit 입력창과 Chromium 편집기를 잠시 활성화하고, 두 외형 모두 커서에서 벗어나며 입력창의 포커스가 유지되는지 검사합니다.

### 픽셀과 리본트리버의 추가 프레임

픽셀 프레임은 `src/assets/retriever/`와 `src/assets/poses/pixel/`에 있습니다. 리본트리버는 `local-assets/ribbontriever/`의 팩과 `poses/`의 완성 PNG를 사용합니다. `npm run assets:geometry`는 이 PNG에서 클릭 마스크와 화면 배치용 윤곽을 다시 만듭니다. `src/retriever-art.js`가 행동별 프레임을 연결합니다.

사진 합성 자체를 다시 할 때는 리본을 달기 전 PNG를 `local-assets/ribbon-source/poses/`에 두고 `node scripts/extract-sunny-motions.cjs /path/to/sunny.pack`으로 편집용 촬영 팩을 준비한 뒤 `npx electron scripts/prepare-ribbon.cjs`를 실행하세요. 합성에는 ImageMagick의 `magick`과 `jpegtran`이 필요합니다.

<details>
<summary>추가 프레임 제작에 사용한 내장 ImageGen 프롬프트</summary>

**픽셀 동작**

One production animation sprite sheet of the EXACT golden puppy with red bow in the supplied reference, matching block-pixel edges, palette, black eyes, proportions. Exactly 4 columns and 4 rows of isolated full body sprites on transparent background. Every sprite centered, separated by ample clear gutters in a regular square cell, no text outlines grid or shadows, facing right in 3/4 view; all feet and tails visible. Row 1: seated paw wave over four successive poses, paw down, lifted, wave out, wave back. Row 2: jump cycle: gather legs, push off, airborne with bent hind feet, land. Row 3: transition from standing to seated over four poses. Row 4: lower from seated to lying with head resting over four poses. Fixed camera and consistent scale of the dog. No hearts, motion lines or extra accessories.

**써니의 회수·탐색·안기**

Produce a photorealistic 4-column by 4-row animation sprite sheet on genuine transparent background: the same adult golden retriever from the reference, identical face and fur, natural soft light, real lean adult anatomy, no collar. EXACTLY 16 separated complete dogs arranged in four equal rows of four equal square cells, centered, generous clear margin around every tail and paws. Each row is four distinct consecutive keyframes, dog generally facing right in 3/4 view. Row 1: fetch sequence while standing: lean toward object on floor, muzzle fully lowered, lightly close jaws, raise head with mouth ready to hold a prop; no drawn prop. Row 2: standing nose-to-ground sniff sequence with slight side-to-side nose movement and wagging tail. Row 3: seated reactions: head tilting gently, nodding low, yawning, relaxed wagging smile. Row 4: safely being held in the air upright, front view naturally dangling loose paws with no person visible: settled, leaning left, leaning right, resting neutral. No lettering, no shadows on ground, no frames, no props, no scene, never crop an extremity. Consistency between frames is critical.

**써니 동작 시트의 투명 배경 정리**

Background extraction only, sprite sheet cleanup. Preserve all sixteen photographic dogs, in exactly the same poses and places in the existing 4x4 grid. Remove every background and floor/shadow pixel to real alpha=0, so only the sixteen cutout dogs remain. Keep the dogs fully opaque, include every tail, paw and hair. Neutral transparent pixels between every dog and all around edges, no replacement backdrop, no floor. Do not add or alter a dog.

**써니의 꼬리 흔들기·고개 갸웃하기·끄덕이기·하품**

Four by four transparent PNG production sprite sheet, 16 isolated photorealistic sprites of the same adult golden retriever from the reference. Show the complete body seated, same scale, camera, face and 3/4 right-facing orientation in every cell. Match the reference dog's face and medium-gold coat precisely. Row 1 is a tail wag from far left to center to right to center, calm smiling mouth, tail clearly visible beside its body. Row 2 is four progressions of a gentle curious head tilt. Row 3 is four phases of a friendly head nod: level, halfway down, down, up. Row 4 is four phases of yawning: closed, slightly open, big yawn, closing. Consistent baseline, full silhouettes, transparent gutters, alpha zero background, no ground or floor shadows, no grid, no text. Each entire dog including tail and ears fits completely inside its cell; avoid spilling between cells.

**써니의 쓰다듬기와 착지**

`local-assets/ribbon-source/poses/motion/`의 PNG 48장은 원본 앉기, 안긴 자세, 걷기 사진을 참고해 내장 ImageGen으로 제작했습니다. 각 시트의 투명 프레임을 840×840 화면에 맞춰 분리했습니다. 쓰다듬기와 일반 착지의 마지막 프레임은 가져온 팩의 기본 앉기 사진입니다.

**앉아서 웃는 표정과 좌우로 고개 갸웃하기**

정면 미소 네 장과 좌우 기울기 각 네 장을 한 시트로 제작했습니다. 머리를 쓰다듬을 때는 혀를 내민 미소를 양쪽 기울기에 연결합니다. 배를 쓰다듬을 때는 정면에서 미소 짓는 표정을 꼬리 동작에 맞췄습니다.

Edit the reference into a high-resolution transparent production sprite atlas of Sunny the same adult golden retriever. EXACTLY FOUR COLUMNS and THREE ROWS (12 separate portraits on truly transparent alpha). Front-view photographic head + chest portraits from crown down to mid-chest only, with the top of both shoulders visible. Identical fixed camera and focal length, same shoulder width, same golden coat and markings, realistic dog anatomy, soft original light. Leave clear alpha gutters around every isolated portrait. Level unmoving shoulders and chest, head pivots naturally at the neck. Do not draw captions, lines, hands, human teeth or props. No floor or gray/white backdrop.
Read each row LEFT to RIGHT. TOP ROW: four different stages of the mouth opening, all four have a perfectly LEVEL head, both ears at same height, looks at camera. (1) reference expression with mouth barely parted, (2) cheeks lift and mouth opens a little in a content smile, (3) warmer dog smile with pink tongue starting to peek over bottom lip, (4) happy gentle open-mouth smile with natural pink tongue resting visibly well past lower lip, bright relaxed eyes.
MIDDLE ROW: keep the delighted open-mouth smile and visible pink tongue from top-right in ALL FOUR cells. Front-facing dog tilts its head progressively toward image LEFT: 4 degrees, 10 degrees, 16 degrees, 22 degrees sideways; crown clearly leans to the left, image-left ear drops toward image-left shoulder and opposite ear rises. Soft eyes engaged in being petted.
BOTTOM ROW: same happy dog, same tongue and same framing. This time head tilts progressively toward image RIGHT: 4 degrees, 10 degrees, 16 degrees, 22 degrees sideways; crown leans to right, image-right ear drops toward image-right shoulder. The two rows must show opposite distinct tilts. Keep the nose pointing at the viewer in both directions. Every dog smiles like a real retriever enjoying a gentle head rub. Absolute identity continuity across cells, no change of body angle or chest location, no change of apparent size.

**belly**

Create a production transparent PNG sprite atlas, true photographic stop-motion frames of this EXACT golden retriever. Match this reference photo's face, caramel coat, short-haired muzzle, long feathering, paws, camera, soft light and exposure precisely. No collar, hand, text, graphic, shadow or backdrop. One complete isolated dog per cell on transparent alpha with generous gutters. All cells same dimensions, no separators, a rigid equal-spaced invisible grid. Read row-major like a filmstrip. Full detail fur. Feet and optical scale fixed, keep every tail intact. 4 columns × 3 rows, exactly 12 seated dogs, full body front view. A single motion sequence of a seated golden retriever enjoying a chest rub. Head faces straight ahead, chin very slightly lifts, chest leans forward just a little. Forepaws rooted. The long tail on IMAGE LEFT of the dog is the main motion, gently swishing twice. 1 identical to reference, 2 tail begins lifting from floor, 3 broad left outward sweep lifted, 4 first wag at apex, 5 tail returns, 6 crosses near neutral, 7 tail starts a smaller wag, 8 smallest secondary apex, 9 chest returns, 10 tail tip descends, 11 almost neutral with tip lag only, 12 exactly original. Same size, face, stance, paw spacing, light, slightly parted lips in all frames; never sit sideways. Leave ample margins for tail.

**fall**

Create a production transparent PNG sprite atlas, true photographic stop-motion frames of this EXACT golden retriever. Match this reference photo's face, caramel coat, short-haired muzzle, long feathering, paws, camera, soft light and exposure precisely. No collar, hand, text, graphic, shadow or backdrop. One complete isolated dog per cell on transparent alpha with generous gutters. All cells same dimensions, no separators, a rigid equal-spaced invisible grid. Read row-major like a filmstrip. Full detail fur. Feet and optical scale fixed, keep every tail intact. 4 columns × 4 rows, exactly 16 frames of ONE forward facing dog, smooth single straight-on landing and sitting motion. First photo shows vertical suspended airborne body, second photo is exact final sitting posture. Keep same dog, camera lens/light, identical scale of head throughout; face continuously front. First row frames 1–4: dangling midair then toes gather and forelegs extend down to anticipate touch. Second row 5–8: toes meet floor → elbows bend gently as weight loads → hindfeet come down → chest stabilizes. Third row 9–12: hindquarters lower into the sit, forelegs plant shoulder-width apart, feathered tail starts resting to the LEFT of screen. Last row 13–16: seated chest rises slightly to neutral, head lifts to original, ears and tail settle, last frame exactly the reference seated photo. Physical anatomy, hind legs lower behind chest, no hands, no blur, no goofy expressions; real dog photographed at 16 successive instants.

**play**

Create a production transparent PNG sprite atlas, true photographic stop-motion frames of this EXACT golden retriever. Match this reference photo's face, caramel coat, short-haired muzzle, long feathering, paws, camera, soft light and exposure precisely. No collar, hand, text, graphic, shadow or backdrop. One complete isolated dog per cell on transparent alpha with generous gutters. All cells same dimensions, no separators, a rigid equal-spaced invisible grid. Read row-major like a filmstrip. Full detail fur. Feet and optical scale fixed, keep every tail intact. 3 columns x 2 rows, exactly SIX whole dogs. Horizontal photographic filmstrip of a right-facing golden retriever coming down from a small hop and going straight into a forward trot. Same right-facing side profile as photo in every frame. 1 airborne with four paws tucked loosely and forelegs in front, 2 forefeet reach, 3 toes stretch almost to floor, 4 leading paw touches, 5 shoulder and hock compress on contact, 6 immediately pushes into exact right-facing stride from reference photo. The tail stays stretched out left. All shots must use identical head and body scale, detailed full dog left tail to right nose.

배와 놀이 착지 시트는 마지막에 다음 지시로 배경을 정리했습니다.

This is a precise production alpha-matte extraction edit. Keep every dog in the attached 4x3 atlas, exactly the original twelve photographed poses, tail shapes, head positions, color, framing, layout. The current sheet has a translucent white/gray studio background. REMOVE all of the white and gray studio backdrop and any ground shadows around every dog to genuine fully INVISIBLE RGBA alpha zero. Keep actual puppies fully opaque; preserve every hair in the feathered tail. No framing, no new marks, no new pose, no replacement white or grey. Isolated clean cutouts over total transparency.

Extract the exact 6 photographic dogs in this precise 3-column 2-row atlas. Background removal only. Preserve scale, shapes, all poses, paws, face, color and placement exactly as supplied. Erase the entire white studio background to genuine transparent alpha zero. Each dog fully opaque with soft antialiased fur edge. No replacement background, no shadow, no light gray pixels in the space between dogs. Six transparent PNG cutouts on a single transparent sheet.

</details>
