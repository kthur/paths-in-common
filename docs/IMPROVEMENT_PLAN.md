# 『우리의 발자국 (`paths-in-common` v0.2.0)』 제품 고도화 기획·아키텍처 설계서

- **대상 코드베이스**: `paths-in-common` (`v0.2.0`)
- **문서 성격**: 프로덕트 수준 고도화를 위한 전 영역 현황 진단, 개선안, 아키텍처 설계, 우선순위 로드맵 및 검증 지표 정의서
- **기준 문서**: `README.md` (v0.2.0 변경점 및 1~7장), 실제 소스 코드 (`App.tsx`, `src/`, `scripts/`, `server/index.mjs`, `tests/`, `package.json`)

---

## 0. 설계 원칙 및 호환성 제약

본 기획·설계서는 기존 프로토타입을 실제 서비스 수준으로 끌어올리되, 현재 기술 스택과 공개 계약(Contract)을 훼손하지 않기 위해 아래 5대 불변 원칙을 준수합니다.

1. **신규 외부 npm 패키지 추가 금지**: `package.json`의 기존 의존성(`expo ~54.0.0`, `react-native 0.81.5`, `maplibre-gl ^5.12.0`, `leaflet 1.9.4`, `expo-sqlite ~16.0.10`, `expo-print ~15.0.8` 등)만 사용합니다.
2. **비교 서버의 Node.js 내장 모듈 기반 유지**: `server/` 코드는 단기 단계에서 외부 DB·프레임워크 없이 `node:http`, `node:crypto`, `node:url` 등 Node.js 내장 모듈과 `src/` 순수 JS 모듈만 사용합니다. 영속 DB 전환은 `RoomStore` 추상화를 통해 분리합니다.
3. **앱-서버 공용 순수 JS 모듈 규율**: `src/*.mjs` 공용 로직(`compare.mjs`, `history.mjs`, `privacy.mjs`, `poster.mjs`, `album-html.mjs`, `vault-logic.mjs`)은 Metro/React Native 호환을 위해 `node:*` 내장 모듈을 import하지 않으며, TypeScript `strict: true` 검증을 통과할 수 있도록 짝을 이루는 `.d.mts` 타입 선언 파일을 유지합니다.
4. **100% 하위 호환성 보장**:
   - 기존 함수 시그니처(`distanceMeters`, `compare`, `nearestTime`, `summary`, `posterHtml`, `thumbnail`, `makePoster`, `makeAlbum`, `cachedPage`/`savePage`/`saveList`/`loadList`/`removeList`)와 기존 React 컴포넌트 필수 Props(`MapPanel`, `Friends`, `Journey`, `VisitBrowser`, `Vault`)를 유지하여 `App.tsx` 수정 없이 즉시 동작합니다.
   - `server/index.mjs`의 `makeServer()` 무인자 호출, 기존 `/rooms` REST 경로, 상태 코드(`201`, `200`, `400`, `403`, `404`, `409`, `413`, `503`), 한국어 오류 문구, 응답 필드를 유지하고 신규 헤더(`ETag`) 및 필드(`version`, `privacy`)는 순수 가산(Additive)으로만 추가합니다.
5. **프라이버시 불변식(Privacy Invariant)**: `GET /rooms/:id` 응답 JSON에는 어떤 경우에도 `"latitude"` 또는 `"longitude"` 문자열/좌표 필드가 노출되지 않아야 합니다.

---

## 1. 현황 진단 요약 (`v0.2.0`)

### 1.1 실제 모듈 구조 및 데이터 흐름

현재 `v0.2.0` 코드베이스는 **온디바이스 사진 분석·지도 탐색**, **타임라인 보완**, **임시 방 기반 친구 비교**, **PDF 포스터·앨범·보관함**의 4개 축으로 구성되어 있습니다.

```text
[기기 사진첩 (expo-media-library)]
   │  readPhotos() (150장 단위 페이지네이션, 8장 병렬 EXIF/위치 읽기)
   ▼
[src/cache.ts (SQLite photos.db)] ── cache / chunks 테이블 ──▶ [App.tsx (Journal)]
   │                                                               │
   ├─(내 지도 탭)─▶ [src/Journey.tsx] ◀── [src/history.mjs] (nearestTime, summary)
   │                    └─▶ [src/MapPanel.tsx] ◀── [src/map-html.ts] (scripts/map.cjs + terrain.js + heat.js)
   │                [src/VisitBrowser.tsx] ◀── [src/timeline.mjs] (parseVisits, visits.json)
   │
   ├─(친구 비교 탭)─▶ [src/Friends.tsx] ──(원좌표 업로드)──▶ [server/index.mjs (makeServer)]
   │                                                             ├─ [src/compare.mjs] (compare, 201m 3D 셀)
   │                                                             └─ [src/discovery.mjs] (discoveries: 취향·3곳 코스)
   │
   └─(기념 앨범 탭)─▶ [src/album.ts] (thumbnail, makePoster, makeAlbum) ◀── [src/poster.mjs] (posterHtml)
                      [src/Vault.tsx] ── AsyncStorage("keepsakes")
```

### 1.2 모듈별 현황 및 4대 영역 핵심 병목 진단

| 영역 | 현재 파일 및 주요 Export | 현재 동작 | 진단된 핵심 병목 / 제품 한계 |
| :--- | :--- | :--- | :--- |
| **영역 1: 친구 비교 핵심 경험** | `src/compare.mjs` (`distanceMeters`, `compare`), `src/discovery.mjs` (`categories`, `discoveries`), `src/Friends.tsx` (`Friends`), `src/PhotoSlider.tsx` | 3D 지구 중심 201m 셀 해싱으로 10만 장도 $O(N)$ 비교 가능. `Friends.tsx`에서 초대 생성/수락 후 매칭 목록을 `pos` 인덱스로 1장씩 넘기며 사진 공개 및 `PhotoSlider` 비교 제공. | ① **장소 그룹핑 부재**: 같은 장소에서 찍은 사진이 여러 장이면 장소 단위가 아니라 사진 1장씩(`pos`) 넘겨야 해 전체 공통 장소 파악이 어려움.<br>② **지도 시각화 부재**: `Friends.tsx`에 `<MapPanel>`이 없어 공통 장소들의 지리적 분포를 볼 수 없음.<br>③ **서사 문구 부재**: `README` 3장이 강조한 `"6년 차이"`, `"같은 오후"` 같은 감성적 시간 차이 문구 누락.<br>④ **수동 새로고침 & 스크롤 충돌**: 자동 폴링/조건부 요청(`304`)이 없고, 내장 `<ScrollView>`에 지도 터치 잠금(`scrollEnabled={!movingMap}`)이 없음.<br>⑤ **정밀도 선택권 부재**: 항상 정확한 GPS 좌표를 서버에 전송. |
| **영역 2: 내 지도·동선 탐색** | `scripts/terrain.js`, `scripts/map.cjs`, `scripts/heat.js`, `src/map-html.ts`, `src/MapPanel.tsx` (`MapPanel`), `src/history.mjs` (`nearestTime`, `summary`), `src/Journey.tsx`, `src/VisitBrowser.tsx` | MapLibre GL 3D 지형/위성·OSM 전환/히트맵 + Leaflet 폴백 지원. `Journey.tsx`는 전체 화면, 0.5x~4x 재생, 시간 막대 스크럽, 인생 통계를 제공. `VisitBrowser.tsx`는 구글 방문 구간별 매칭 사진 버튼 표시. | ① **이동 경로선 부재**: `window.setRoute` 브리지가 없어 지도 위 이동 동선(Polyline)이 전혀 그려지지 않음.<br>② **동선 단절 로직 부재**: `history.mjs`에 같은 날 연속 촬영 지점만 잇고 날짜 경계·GPS 결측을 끊는 세그먼트 생성 함수 없음.<br>③ **재생/탐색 미세 조작 부족**: `Journey.tsx`에 이동 경로 토글, 이전/다음 사진·날짜 점프, 속도 칩, 드래그 중 실시간 시각·장소 미리보기 부재.<br>④ **방문지 UX 미흡**: `VisitBrowser.tsx`에 사진 유무 필터, 체류 시간 표시, 방문 경로선, 빈 필터 방어 로직 부재. |
| **영역 3: 비교 서버·프라이버시·안정성** | `server/index.mjs` (`makeServer`) | `node:http` 기반 무의존성 서버. 인메모리 `Map`에 최대 500개 방, 24시간 TTL로 보관. 요청 본문 64MiB 제한, 1인당 공유 사진 12장(180KB base64 JPEG) 제한. | ① **메모리 OOM 위험**: 스트림을 다 읽기 전 `Content-Length` 사전 검사가 없고, 인당·전체 레코드 수 상한이 없어 500개 방에 대용량 배열이 쌓이면 프로세스 붕괴 가능.<br>② **중복 연산 및 트래픽 낭비**: `GET /rooms/:id` 호출마다 `compare()`+`discoveries()`를 매번 재계산하고 `ETag`/`304`를 지원하지 않음.<br>③ **모니터링 부재**: `/health` 엔드포인트 부재.<br>④ **영속성·수평 확장 한계**: 단일 프로세스 `Map`에 결합되어 재시작 시 초대 소멸, 다중 인스턴스 확장 불가.<br>⑤ **신뢰 모델 한계**: 서버가 두 사람의 원좌표를 평문 수신. |
| **영역 4: 기념 앨범·포스터·보관함** | `src/poster.mjs` (`posterHtml`), `src/album.ts` (`thumbnail`, `makePoster`, `makeAlbum`), `src/cache.ts`, `src/Vault.tsx` | `posterHtml`은 30px 격자 SVG 위에 번호 원만 배치. `makeAlbum`은 단순 `<section><figure>` HTML 출력. `Vault.tsx`는 `AsyncStorage("keepsakes")` 단일 JSON 키에 보관 목록 전체 저장. | ① **포스터 완성도 부족**: 이동 경로선, 장소 라벨(겹침 회피), 지리적 축척 막대, 날짜/거리 요약 통계가 빠져 기념품 가치가 낮음.<br>② **PDF 앨범 레이아웃 빈약**: 표지 요약, 메시지 카드, 장소별 그룹핑, 시간 차이 배지, 미니 경로 SVG 없이 사진만 나열됨(유료 전환 가설 검증 불가).<br>③ **보관함 확장성·UX 한계**: `AsyncStorage` 단일 키 직렬화는 사진 누적 시 성능 저하·크기 제한 위험이 있고, 연도별 통계(위치/장소 수) 및 썸네일 미리보기가 없음. |

---

## 2. 4개 개선 영역별 상세 진단 · 개선안 · 아키텍처 설계

---

### 영역 1: 친구 비교 핵심 경험 (`src/compare.mjs`, `src/compare.d.mts`, `src/Friends.tsx`)

#### 1.1 상세 문제 진단
- **평면적 매칭 구조**: `compare(mine, theirs, filter)`가 반환하는 `Match[]`는 내 사진 1장당 가장 시각이 가까운 상대 사진 1장을 1:1로 매핑한 평면 배열입니다. 한 여행지(예: 첨성대)에서 15장을 찍으면 `Friends.tsx`에서 `다음` 버튼을 14번 눌러야 비로소 다른 장소를 볼 수 있습니다.
- **공간 맥락 단절**: `App.tsx`의 내 지도에는 `MapPanel`이 있지만 `Friends.tsx`에는 지도가 없어, 공통 장소가 부산·경주·서울 중 어디에 모여 있는지 한눈에 파악하기 어렵습니다.
- **감성적 서사 결여**: 현재 UI는 `{mine.place} 근처 · 내 사진 기준 1 / N · 반경 200m`처럼 기계적인 메타정보만 출력합니다. `README.md` 3장의 핵심 가치인 *"6년 차이로 같은 첨성대를 찍었어요"* 같은 시간 간격 서사가 드러나지 않습니다.
- **수동 갱신과 폴링 부재**: 친구가 초대를 수락하거나 사진을 공개해도 상대방 화면이 자동 갱신되지 않으며, 백그라운드에서 새로고침할 때 `busy` 상태가 잠기거나 일시적 네트워크 오류로 `Alert.alert`가 뜰 위험이 있습니다.
- **스크롤 제스처 간섭**: `Friends.tsx`의 루트 `<ScrollView>`에 `scrollEnabled` 제어가 없어 내부에 지도를 넣으면 지도 패닝/줌 시 화면 전체가 위아래로 스크롤됩니다.

#### 1.2 개선안 및 데이터/컴포넌트 설계

1. **공통 장소 그룹핑 (`groupMatchesByPlace`) & `PlaceGroup` 모델**
   - `src/compare.mjs`의 기존 `distanceMeters`, `compare` 시그니처와 $O(N)$ 성능은 **100% 보존**하고, 순수 함수 `groupMatchesByPlace(matches, minePhotos, radiusMeters = 200)`를 추가합니다.
   - **그룹핑 규칙**:
     1. `minePhotos`를 `id` 기준 맵(`byId`)으로 색인화합니다.
     2. 정규화된 장소명(`place.trim().normalize("NFC")`)이 비어 있지 않고 일치하면 동일 `PlaceGroup`으로 병합합니다.
     3. 장소명이 없는 매칭은 클러스터 앵커 좌표(`center`)와의 `distanceMeters <= radiusMeters`(기본 200m) 이내면 같은 그룹으로 묶습니다.
     4. 결과 배열은 각 그룹의 `firstMineTime` 오름차순(시간순)으로 정렬합니다.
   - **표준 반환 구조 (`PlaceGroup`)**:
     ```ts
     export type PlaceGroup = {
       id: string;
       title: string;              // 장소명 또는 대표 사진 제목 / "두 사람이 다녀간 근처"
       samePlace: boolean;         // 그룹 내 samePlace 매칭 존재 여부
       center?: { latitude: number; longitude: number };
       count: number;
       matches: Match[];
       firstMineTime: number;
       lastMineTime: number;
       representative: Match;      // 가장 대표성 있는 매칭 (첫 매칭 또는 samePlace 우선)
       narrative: string;          // describePlaceComparison() 결과 문구
     };
     ```
   - `Friends.tsx` 상태 설계:
     - `groupIndex`(현재 선택된 장소 그룹)와 `subPos`(해당 장소 내 사진 인덱스)의 2단계 탐색으로 재구성합니다.
     - `result.route`("같은 순서로 방문한 곳") 버튼 클릭 시, 해당 `mine` 사진 ID가 속한 `(groupIndex, subPos)`를 역추적하여 즉시 점프합니다.
     - `session`이나 `filter`가 바뀔 때만 `(0, 0)`으로 초기화하고, 폴링 등으로 `result`만 갱신될 때는 기존 선택 위치가 유실되지 않도록 유효 범위 내로 클램프(clamp)합니다.

2. **`README.md` 3장 톤 기반 시간 차이 서사 문구 (`describeTimeGap`, `describePlaceComparison`)**
   - `describeTimeGap(mineTime, otherTime, mineDay?, otherDay?)` 반환값:
     `{ label, years, days, minutes, sameDay, sameMoment }`
   - **서사 규칙표**:
     | 시간 간격 조건 | `label` 배지 문구 | `describePlaceComparison` 서사 문구 (`title` 유무 분기) |
     | :--- | :--- | :--- |
     | `diffMs <= 60,000` (1분 이내) | `"거의 같은 시각"` | `"그날 비슷한 시간대, 두 사람 모두 {title} 근처에 있었어요."` |
     | `diffMs <= 3,600,000` (1시간 이내) | `"같은 시간대 · N분 차이"` | 위와 동일 (`sameMoment = true`) |
     | `mineDay === otherDay` (같은 날) | `"같은 날 · N시간 차이"` | `"{label}로 {title} 근처에 다녀갔어요."` |
     | `days < 30` | `"N일 차이"` | `"{label}로 {title} 근처에 다녀갔어요."` |
     | `days < 365` | `"N개월 차이"` | `"{label}로 {title} 근처에 다녀갔어요."` |
     | `days >= 365` (`years >= 1`) | `"N년 차이"` (예: `"6년 차이"`) | `"{years}년 차이로 같은 {title} 근처를 걸었어요."` (장소명 없으면 `"같은 동네를 걸었어요."`) |

3. **지도 위 공통 장소 핀·마커 연동**
   - `Friends.tsx`에 `movingMap` 상태를 두고 `<ScrollView scrollEnabled={!movingMap}>`를 연결합니다.
   - `groups.length > 0`일 때 각 그룹의 `center` 좌표를 가상 `Photo[]`(`placeMapPhotos`)로 투영해 `<MapPanel height={240} showRoute={false} onTouch={setMovingMap} photos={placeMapPhotos} index={groupIndex} onMarker={(i) => { setGroupIndex(i); setSubPos(0); }} />`를 렌더링합니다.
   - 지도 마커를 탭하면 하단 장소 카드와 비교 사진이 즉시 해당 장소로 동기화되고, 장소 그룹 버튼을 탭하면 지도가 해당 좌표로 이동(`focusPhoto`)합니다.

4. **`ETag`/`304` 기반 격리된 자동 폴링 & Opt-in 좌표 정밀도 선택**
   - **자동 폴링 아키텍처**:
     - `api()` 헬퍼가 응답 `ETag`를 읽고 요청 시 `If-None-Match` 헤더를 전송합니다. `304 Not Modified` 수신 시 `r.json()`을 호출하지 않고 `{ notModified: true }`를 반환하여 기존 `result` 및 스크롤/선택 상태를 그대로 유지합니다.
     - `(session.id, filter)` 키별로 `etagRef`를 관리하며, 활성 세션 중 `autoPoll` 토글(기본 `true`)이 켜져 있고 `AppState === "active"`일 때만 6,000ms 주기로 폴링합니다.
     - **격리 규칙**: 백그라운드 폴링은 `busy` 스피너를 켜지 않으며, 일시적 네트워크 오류 시 `Alert.alert`를 띄우지 않습니다. 또한 사진 공유/삭제 등 사용자 변이 요청과 경쟁 상태(Race Condition)가 나지 않도록 `mutationEpoch` 카운터를 두어 변이 중이거나 epoch가 바뀐 폴링 응답은 폐기합니다.
   - **Opt-in 좌표 정밀도 선택**:
     - 초대 생성(`POST /rooms`) 또는 수락(`POST /rooms/:id/join`) 전에 사용자가 `"정확한 좌표"`(`exact`, 기본값), `"약 100m"`(`approx_100m`), `"약 1km"`(`approx_1km`) 중 선택할 수 있습니다.
     - 업로드 직전 `src/privacy.mjs`의 `minimizeRecords(records, privacyMode)`로 클라이언트 측에서 좌표를 반올림한 뒤 `{ records, privacy: { mode: privacyMode } }` 본문을 전송합니다.

---

### 영역 2: 내 지도·동선 탐색 (`src/history.mjs`, `scripts/*`, `src/MapPanel.tsx`, `src/Journey.tsx`, `src/VisitBrowser.tsx`)

#### 2.1 상세 문제 진단
- **이동 경로(Polyline) 부재**: `scripts/terrain.js`(MapLibre GL)와 `scripts/map.cjs`(Leaflet) 모두 점 마커(`addPoints`)와 밀도 히트맵(`heat.js`)만 렌더링하며, 시간순 이동 경로를 그리는 인터페이스가 없습니다.
- **기록 범위 제한 준수 필요**: `README.md` 3장은 *"지도에 방문 순서를 표시할 때도 중간 이동 경로는 기록이 있는 범위에서만 보여줍니다"*라고 명시합니다. 단순히 GPS 있는 사진을 전부 하나의 선으로 이으면, 몇 달 간격이나 다른 날 촬영 지점 사이를 가로질러 바다나 대륙을 관통하는 잘못된 직선이 생깁니다.
- **재생·스크럽 피드백 부족**: `Journey.tsx`에서 `speed` 버튼 하나로 순환(`0.5× → 1× → 2× → 4×`)만 가능하고 이전/다음 사진 스텝, 날짜 단위 점프, 드래그 중 실시간 시각·장소 미리보기 강조가 약합니다.
- **방문지 탐색 기능 미흡**: `VisitBrowser.tsx`는 전체 방문 목록을 앞뒤로 넘길 뿐, 사진이 매칭된 방문지만 모아보거나 얼마나 머물렀는지(체류 시간) 직관적으로 파악할 수 없습니다. 필터 결과가 0건일 때 컴포넌트 자체가 `null`을 반환해 UI가 사라지는 위험도 존재합니다.

#### 2.2 개선안 및 아키텍처 설계

1. **기록 범위 기반 이동 경로 세그먼트 생성 (`src/history.mjs`)**
   - 기존 `nearestTime`, `summary`를 보존하고, 두 순수 함수를 추가합니다.
   - **`buildRouteSegments(photos, options = { maxGapMs: 12 * 3600 * 1000 })`**:
     - `photos`를 순회하며 `point`가 없는 사진(GPS 결측)은 건너뜁니다.
     - 이전 지점이 없거나, **날짜가 바뀌었거나(`p.day !== prev.day`)**, **촬영 시각 차이가 `maxGapMs`(기본 12시간)를 초과**하면 기존 세그먼트를 종료하고 새 세그먼트를 시작합니다.
     - 점이 2개 이상(`points.length >= 2`)인 세그먼트만 반환하여 1점짜리 무의미한 선을 제거합니다.
   - **`dayStarts(photos)`**:
     - 날짜가 처음 등장하는 순서대로 `{ day, first, count, located }[]` 요약을 생성해 `Journey.tsx`의 날짜 점프 기능에 제공합니다.

2. **WebView `window.setRoute` 브리지 & 날짜변경선(Antimeridian) 언래핑**
   - **`MapPanel.tsx` Contract 확장**:
     - `showRoute?: boolean` (기본 `false`로 기존 호출자 영향 없음), `height?: number` (비확장 시 기본 `390`).
     - `showRoute`가 활성일 때 `buildRouteSegments(photos)` 결과를 `{ lat, lon }[][]`로 변환해 WebView에 `window.setRoute(...)`를 주입하고, 비활성 시 `window.setRoute([])`로 지웁니다.
   - **MapLibre GL (`scripts/terrain.js`)**:
     - `style.load` 완료 여부를 `styleLoaded` 플래그로 추적하고, 스타일 로드 전 호출된 `setRoute`는 `pendingRoute`에 대기시켰다가 로드 완료 즉시 반영합니다.
     - GeoJSON Source(`"journey-route"`)와 외곽선/중심선 2중 레이어(`"journey-route-casing"`, `"journey-route-line"`)를 추가해 위성 지도·일반 지도 모두에서 경로 가독성을 확보합니다.
   - **Leaflet 폴백 (`scripts/map.cjs`)**:
     - 마커 전용 `layer`와 완전히 독립된 `routeLayer = L.layerGroup().addTo(map)`를 생성해 지도 이동(`moveend` → `draw()`) 시 마커를 다시 그려도 경로선이 지워지지 않도록 분리합니다.
   - **연속 경도 언래핑**:
     - 두 엔진 모두 각 세그먼트의 연속 좌표를 순회할 때 `lon += 360 * Math.round((prevLon - lon) / 360)` 보정을 적용해, 태평양(±180°)을 횡단하는 경로가 지구 반대편으로 감기지 않게 합니다.
   - 변경 후 `node scripts/map.cjs`로 `src/map-html.ts`를 재빌드합니다.

3. **`Journey.tsx` 타임라인·재생·스크럽 고도화**
   - `showRoute` 상태(기본 `true`) 및 `"이동 경로"` 토글 버튼 추가.
   - 빠른 탐색 버튼: 사진 1장 단위 `"← 이전"` / `"다음 →"`, `dayStarts(photos)` 기반 `"이전 날"` / `"다음 날"` 점프 버튼.
   - 속도 선택 칩(`0.5×`, `1×`, `2×`, `4×`) 명시적 제공으로 원하는 배속 1탭 전환.
   - **실시간 스크럽 미리보기**: 시간 막대를 드래그(`preview !== null`)하는 동안 정확한 날짜(`photo.day`), `HH:MM` 시각, 장소명/제목 배지를 표시해 원하는 순간을 정확히 찾을 수 있습니다.

4. **`VisitBrowser.tsx` 방문지 필터·체류 시간·빈 필터 안전성**
   - **필터 칩**: `"전체"`, `"사진 있음"`, `"사진 없음"` 3종 필터를 제공해 타임라인에서 사진과 연결된 방문지 또는 사진이 비어 있는 방문지를 선별 탐색합니다.
   - **체류 시간 & 매칭 배지**: `visit.end - visit.start`를 계산해 `"45분 머무름"`, `"1시간 20분 머무름"` 형식으로 표시하고 매칭 사진 수 배지를 제공합니다.
   - **방문 경로선 토글**: `"방문 경로"` 토글을 `<MapPanel showRoute={showVisitRoute} ... />`에 연결해 방문지 순서 동선을 지도 위에 겹쳐 볼 수 있습니다.
   - **빈 필터 방어(Empty-Filter Safety)**: `visits.length === 0`일 때만 `null`을 반환합니다. 필터링 결과(`filteredVisits`)가 0건일 때는 필터 버튼과 `"가져온 방문 기록 지우기"` 버튼을 유지한 채 안내 문구를 보여주며, `active` 인덱스를 `filteredVisits.length` 범위로 안전하게 클램프합니다.

---

### 영역 3: 비교 서버·프라이버시·안정성 (`src/privacy.mjs`, `server/store.mjs`, `server/index.mjs`)

> **핵심 설계 방향**: 기존 모바일 클라이언트와 테스트가 의존하는 `/rooms` REST 계약의 **100% 하위 호환을 유지하는 단기 안정화**와, 서버가 사용자의 원좌표를 전혀 알지 못한 채 비교할 수 있는 **중장기 영지식·영속화 아키텍처**를 명확히 분리해 설계합니다.

#### 3.1 상세 문제 진단
- **요청/메모리 보호 취약점**: `server/index.mjs`의 `body(req, limit)`가 HTTP `Content-Length` 헤더를 사전 검사하지 않고 스트림을 읽으며 임계치를 판단합니다. 또한 `rooms` 개수는 500개로 제한하지만 방 1개에 10만~50만 건의 레코드가 들어올 때 전체 프로세스 레코드 총량을 제어하는 예산(Budget)이 없어 OOM 위험에 노출됩니다.
- **불필요한 CPU 연산 및 대역폭 낭비**: `GET /rooms/:id`가 호출될 때마다 `compare(me.list, friend.list, filter)`와 `discoveries()`를 매번 새로 돌립니다. 자동 폴링이 도입되면 동일한 상태에 대해 매 6초마다 10만 건 비교를 반복하게 됩니다.
- **단일 프로세스 메모리 한계**: `rooms`가 지역 변수 `new Map()`에 묶여 있어 Render 등 PaaS 재시작/배포 시 진행 중인 모든 초대가 즉시 증발하고, 2대 이상의 인스턴스로 수평 확장할 수 없습니다.
- **원좌표 신뢰 모델**: `README.md`에서도 *"서버 운영자는 두 사람이 선택한 자료의 좌표·시각·장소 유형을 처리하므로, 신뢰하는 서버 주소만 사용하세요"*라고 경고하듯, 현재는 서버가 양쪽 원좌표를 평문으로 보유합니다.

#### 3.2 [단기 개선안] 기존 `/rooms` API 100% 하위 호환 안정화

단기 개선은 **기존 엔드포인트(`POST /rooms`, `POST /rooms/:id/join`, `DELETE /rooms/:id`, `GET /rooms/:id`, `POST /rooms/:id/photo`)와 응답 스키마를 깨뜨리지 않고** 즉시 배포 가능한 수준으로 서버를 단단하게 만듭니다.

1. **다층 메모리 보호 및 사전 차단**
   - **`Content-Length` 사전 검사**: `body(req, limit)` 진입 시 `Number(req.headers["content-length"]) > limit`이면 스트림을 소비하기 전에 즉시 `413`(`"파일이 너무 큽니다."`)을 반환하고, 청크 누적 검사도 병행해 chunked 전송 우회를 차단합니다.
   - **이중 레코드 상한**:
     - 인당 상한: `maxRecordsPerPerson` (기본 `120,000`건) 초과 시 `413` 반환.
     - 전역 메모리 예산: `maxRooms` (기본 `500`개) 또는 활성 방 전체 합산 `maxTotalRecords` (기본 `500,000`건) 초과 시 `503` (`"잠시 후 다시 시도해 주세요."`) 반환.
2. **헬스 체크 엔드포인트 (`GET /health`)**
   - PaaS(Render 등) 로드밸런서·무중단 배포 점검을 위해 `200 { ok: true, rooms, totalRecords, uptimeSec }`를 반환합니다.
3. **방 버전 관리, 매칭 결과 캐싱 및 `ETag`/`304` 조건부 응답**
   - 각 방 객체에 `version` (초기값 `1`, `join` 및 `/photo` 변경 시 `+1`)과 `cache: Map<string, { matches, extras }>`를 추가합니다.
   - `GET /rooms/:id?filter=...` 요청 시 `role:filter` 키로 `compare()` + `discoveries()` 결과를 1회만 계산해 캐싱하고, `join` 시 캐시를 무효화합니다.
   - 응답 헤더에 `ETag: "v{version}-{filter}-{role}"`와 `Cache-Control: no-store`를 포함합니다. 클라이언트가 보낸 `If-None-Match`가 일치하면 본문 없이 `304 Not Modified`를 반환해 폴링 시 CPU 연산과 JSON 직렬화 비용을 사실상 `0`으로 줄입니다.
4. **Opt-in 좌표 최소화 (`src/privacy.mjs` + `privacy.mode`)**
   - 클라이언트가 `"exact"`, `"approx_100m"`, `"approx_1km"` 중 선택해 `minimizeRecords`로 반올림한 좌표를 보내면, 서버는 `normalizePrivacyMode`로 모드를 검증·기록하고 응답에 `privacy` 메타데이터만 요약 포함합니다(기존 무좌표 불변식 엄수).
   - **정밀도 트레이드오프**:
     - `approx_100m` (소수점 3자리 반올림): 위도 기준 ±55.6m, 경도(한국 위도 37° 기준) ±44.5m 오차 → 기존 200m 반경 비교와 거의 동일한 재현율 유지, 정확한 건물/집 주소 식별 방지.
     - `approx_1km` (소수점 2자리 반올림): 위도 기준 ±556m, 경도 ±445m 오차 → 동네 단위 비교만 허용해 거주지 노출 위험을 대폭 낮추되 200m 정밀 비교 대비 인접 경계 누락 증가.

#### 3.3 [중장기 아키텍처] 영지식 프라이버시 비교 및 외부 영속화 전환

중장기 단계에서는 **"서버가 원좌표를 아예 받지 않는 구조"**와 **"무상태(Stateless) 수평 확장 구조"**로 진화합니다.

```text
[단기 (v0.2.x 호환)]
  Client ──(원좌표 or 100m/1km 반올림 좌표)──▶ Server(MemoryRoomStore) ──▶ compare()

[중장기 Phase 1: 버킷 비교 (v0.3)]
  Client ──(지오해시7 / 3D그리드 버킷 + 인접셀 ID)──▶ Server(RoomStore) ──▶ bucketCompare()
             * 원좌표(latitude, longitude) 서버 미전송!

[중장기 Phase 2: 솔트·블라인드 토큰 + 외부 영속 DB (v0.4+)]
  Client A/B ◀──(roomSalt 공유, E2E)──▶ Server(Stateless API) ──▶ Redis / Postgres RoomStore
  Client ──(HMAC-SHA256(roomSalt, bucketId))──▶ Server (토큰 교차만 수행, 지역 자체도 불투명)
```

1. **원좌표 비전송 버킷 비교 (`src/privacy.mjs`)**
   - **방식 A — 지오해시(`encodeGeohash`, `precision = 7`) + 인접 8셀(`geohashNeighbors`)**:
     - precision 7 지오해시 셀은 적도 기준 약 `153m × 153m` 크기입니다. 경계선 바로 양쪽에 선 두 사람이 놓치지 않도록 상대방(또는 조회 측)의 중심 셀 + 주변 8개 인접 셀을 함께 생성해 교차 비교(`bucketCompare`)합니다.
     - 장점은 문자열 prefix/해시로 취급하기 쉽다는 점이며, 본 모듈에서는 날짜변경선(±180° wrap)과 극지방(±90° clamp) 경계 처리를 내장합니다.
   - **방식 B — 지구 중심 3D 그리드 버킷(`gridBucketId`, `cellMeters = 200`) + 인접 26셀**:
     - 고위도에서 지오해시 경도 폭이 좁아지는 왜곡과 극점 특이점을 원천 회피하기 위해, 기존 `compare.mjs`와 동일한 구면 3D 정수 격자 `(x, y, z)` ID 문자열을 생성하고 `neighbors`로 26개 인접 `(x±1, y±1, z±1)` 셀을 생성합니다.
   - **완전한 좌표 제거**: `prepareBucketedRecords(records, { mode })`는 출력에서 `latitude`와 `longitude`를 완전히 삭제하며, `bucketCompare`는 원좌표 없이 `bucket`/`neighbors` 교집합과 시간 필터(`all`, `day`, `hour`)만으로 매칭을 결정합니다.
   - **2단계 고도화(블라인드 토큰 / PSI-lite)**: 두 클라이언트가 초대 URL 프래그먼트(`#salt=...`, 서버 미전송)로 `roomSalt`를 공유하고, 각 `bucket` 및 `neighbors`를 `HMAC-SHA256(roomSalt, cellId)`로 단방향 토큰화해 전송하면, 서버 운영자조차 두 사람이 어느 도시·어느 동네에 있었는지 역추적할 수 없는 영지식 교집합 비교가 완성됩니다.

2. **`RoomStore` 인터페이스 추상화 및 외부 영속 DB·수평 확장 설계**
   - `server/store.mjs`에 저장소 계약 `RoomStore`를 분리합니다:
     - `get(id)`, `set(id, room)`, `delete(id)`, `has(id)`, `size()`, `totalRecords()`, `sweep(now)`, `stats()`
   - 단기에는 `createMemoryRoomStore` 구현체를 주입하고, 중장기에는 비동기 `AsyncRoomStore`로 확장해 아래 저장소로 무중단 교체합니다.
     | 저장소 후보 | 적합 규모 | TTL 만료 처리 | 동시 `join` 원자성 보장 | 이미지(180KB×24장) 처리 |
     | :--- | :--- | :--- | :--- | :--- |
     | **SQLite (WAL)** | 단일 인스턴스 영속화 (소규모 무료 호스팅) | `expires` 컬럼 인덱스 + 주기적 `DELETE` | `BEGIN IMMEDIATE` 트랜잭션 내 `people_count = 1` 검사 | `room_photos` 테이블 분리 저장 |
     | **Redis** | 다중 인스턴스, 초고속 임시 방(24h TTL) | 네이티브 `EX 86400` 자동 만료 | Lua 스크립트로 `HLEN == 1` 원자적 참여 검증 | Hash 분리 또는 TTL 연동 |
     | **PostgreSQL** | 영구 계정/과거 비교 이력 확장 시 | 파티셔닝 또는 배치 `DELETE` | `UPDATE rooms SET ... WHERE id = $1 AND guest_key IS NULL` | 외부 Object Storage(S3/R2) Presigned URL 전환 |
   - **수평 확장 시 고려사항**:
     - 방 상태를 외부 스토어로 이관하면 API 서버는 완전 무상태(Stateless)가 되어 Sticky Session이 필요 없습니다.
     - 매칭 캐시(`room.cache`)는 Redis Hash 또는 로컬 LRU + `room.version` 기반 무효화로 분리하고, 180KB base64 썸네일은 JSON 본문에서 분리해 오브젝트 스토리지 또는 별도 바이너리 키로 저장해 DB 대역폭 병목을 방지합니다.

---

### 영역 4: 기념 앨범·포스터·보관함 (`src/poster.mjs`, `src/album-html.mjs`, `src/album.ts`, `src/vault-logic.mjs`, `src/cache.ts`, `src/Vault.tsx`)

#### 4.1 상세 문제 진단
- **포스터의 정보량 부족**: 현재 `src/poster.mjs`는 좌표 최소/최대 범위로 투영한 SVG 격자 위에 번호 원(`circle`)만 찍어, 어느 도시인지, 어떤 동선으로 이동했는지, 총 몇 km를 이동했는지 알 수 없습니다. 사진이 1장만 있을 때 `Math.max(0.005, ...)`로 분모 방어는 되어 있으나 축척 기준이 없어 지도로서의 완성도가 떨어집니다.
- **선물용 PDF 앨범의 디자인 한계**: `src/album.ts`의 `makeAlbum`은 `<h1>`, `<p>`, `<section><figure>`만 출력하는 개발용 프로토타입 수준입니다. `README.md` 6장의 핵심 유료 검증 상품인 *"우리가 만나기 전에 다녀온 부산"* 같은 선물용 디지털 앨범(4,900원 가설)으로 사용자에게 구매 의향을 묻기에는 표지, 메시지 카드, 장소 묶음, 시간 차이 배지, 미니 지도 등이 모두 부족합니다.
- **보관함 저장소 구조적 한계**: `src/Vault.tsx`는 `AsyncStorage.getItem("keepsakes")` 단일 문자열에 모든 연도의 사진을 JSON 직렬화해 넣고 뺍니다. 연도별 통계(위치 있는 사진 수, 방문 장소 수)나 썸네일 미리보기 없이 텍스트와 버튼만 나열되어 재방문 동기가 약합니다.

#### 4.2 개선안 및 아키텍처 설계

1. **실제 경로·라벨·동적 축척 막대 기반 벡터 지도 포스터 (`src/poster.mjs`)**
   - `posterHtml(photos, message)` 시그니처와 빈 GPS 오류(`"지도 포스터에 담을 위치가 있는 사진을 선택해 주세요."`)를 유지합니다.
   - **시각 요소 고도화**:
     - **같은 날 이동 경로선**: `day`가 같은 연속 위치 사진 사이를 `<polyline>`으로 연결(날짜가 다르거나 하루 경계는 끊어 영역 2의 원칙과 일관성 유지).
     - **겹침 회피 장소 라벨**: `p.place || p.title`을 HTML 이스케이프·길이 제한 후 출력하되, 인접 핀끼리 세로 오프셋을 교차(staggered offset)시켜 라벨 겹침을 완화합니다.
     - **동적 지리 축척 막대**: 뷰포트 좌우 끝 지점의 실제 거리를 `distanceMeters`로 계산해 가장 보기 좋은 미터/킬로미터 단위(`100 m`, `200 m`, `500 m`, `1 km`, `2 km`, `5 km`, `10 km`, `50 km`, `100 km` 등)로 스냅한 축척 막대를 우측 하단에 렌더링합니다.
     - **여행 요약 헤더/범례**: 촬영 기간(`minDay ~ maxDay`), 위치 사진 수, 같은 날 이동 거리 합계(`km`), 번호별 장소 범례(`<ol>`)를 포함합니다. 1장만 있어도 `NaN` 없이 중앙 배치되며 날짜변경선(±180°)을 걸쳐도 `center` 기준 상대 경도로 정상 투영합니다.

2. **선물용 PDF 기념 앨범 레이아웃 분리 (`src/album-html.mjs` + `src/album.ts`)**
   - Expo 네이티브 의존(`expo-print`, `expo-image-manipulator`)과 순수 HTML 조립 로직을 분리해 `src/album-html.mjs`를 신설합니다(Node.js 단위 테스트 및 향후 웹 미리보기 재사용 가능).
   - **레이아웃 계층**:
     1. **표지·요약 배너**: 앨범 제목, 기간(`firstDay ~ lastDay`), 수록 사진 수, 고유 장소 수, 좌표가 있는 항목이 1개 이상일 때 **미니 SVG 경로 미리보기** 자동 삽입.
     2. **메시지 카드**: 사용자가 작성한 `message`가 비어 있지 않으면 인용 카드 스타일로 안전하게 HTML 이스케이프하여 상단 배치.
     3. **장소별 그룹 섹션**: 연속하거나 동일한 정규화 `place` 또는 `day` 기준으로 항목을 묶어 장소 헤더를 표시.
     4. **비교 카드 & 시간 차이 배지**: `otherTime`/`otherDay`/`gapLabel`이 있는 친구 비교 앨범은 시간 차이 배지(예: `"6년 차이"`, `"같은 날 · 2시간 차이"`)와 나/친구 나란히 보기 카드를 렌더링.
     5. **이미지 폴백**: `myImage`(Base64)가 있으면 `data:image/jpeg;base64,...`로, 없으면 `photo.uri` 또는 안전한 플레이스홀더로 렌더링해 순수 테스트와 네이티브 PDF 생성 모두 지원.
   - `src/album.ts`의 `makeAlbum(rows, message, print = false)`는 기존 호출과 100% 호환되며 `rows` 항목에 선택적 `otherTime?: number`, `gapLabel?: string`을 추가 허용합니다.

3. **SQLite `keepsakes` 테이블 기반 연도별 보관함 (`src/vault-logic.mjs`, `src/cache.ts`, `src/Vault.tsx`)**
   - **순수 로직 분리 (`src/vault-logic.mjs`)**: `filterVaultByYear(photos, year)`, `sampleYearAlbum(photos, limit = 12)`(연중 균등 샘플링), `computeVaultYearStats(photos)`(연도 내림차순 `{ year, count, located, places }[]`) 제공.
   - **SQLite 스키마 및 인덱스 (`src/cache.ts`)**:
     ```sql
     CREATE TABLE IF NOT EXISTS keepsakes(
       id TEXT PRIMARY KEY,
       year TEXT NOT NULL,
       time INTEGER NOT NULL,
       data TEXT NOT NULL
     );
     CREATE INDEX IF NOT EXISTS idx_keepsakes_year_time ON keepsakes(year, time);
     ```
     - `loadKeepsakes(year?)`, `saveKeepsakes(items)`, `vaultYearStats()`, `removeKeepsakeYear(year)` 함수 추가.
     - **무손실 자동 마이그레이션**: 최초 조회 시 기존 `AsyncStorage("keepsakes")` 키가 존재하면 단일 트랜잭션으로 `keepsakes` 테이블에 `INSERT OR REPLACE` 이관한 뒤 레거시 키를 삭제하는 1회성 멱등 마이그레이션을 수행합니다.
   - **UI 고도화 (`src/Vault.tsx`)**:
     - 기존 `{ selected, note }` Props는 그대로 유지.
     - 연도 선택 칩과 함께 `"사진 N장 · 위치 M장 · 장소 K곳"` 요약 통계를 표시하고, 선택 연도의 대표 샘플(`sampleYearAlbum`, 최대 12장) 가로 썸네일 미리보기 스트립을 제공합니다.

---

## 3. 우선순위 로드맵 (P0 / P1 / P2) 및 마일스톤

### 3.1 우선순위 분류 기준

| 우선순위 | 개선 항목 | 사용자 임팩트 | 구현 난이도 | 하위 호환 리스크 | 선정 사유 |
| :---: | :--- | :---: | :---: | :---: | :--- |
| **P0** | **서버 메모리 보호 (`Content-Length` + 레코드 상한), `/health`, `ETag`/`304`, 매칭 캐시** | 높음 | 낮음 | 매우 낮음 | 자동 폴링과 다수 사용자 유입 시 서버 다운·CPU 폭주를 막는 선결 필수 조건 |
| **P0** | **친구 비교 공통 장소 그룹핑(`PlaceGroup`), 지도 연동, 시간 차이 서사, `ETag` 폴링** | 매우 높음 | 중간 | 낮음 | `README.md` 7장의 핵심 가설(“몰랐던 공통 장소 발견”)을 사용자가 실제로 체감하게 하는 핵심 루프 |
| **P0** | **지도 위 같은 날 이동 경로선(`setRoute`, `buildRouteSegments`) 및 `Journey` 탐색/미리보기** | 매우 높음 | 중간 | 낮음 | `README.md` 2~3장 핵심 경험(“사진 한 장에서 그날의 동선 따라가기”) 구현 |
| **P1** | **기념 앨범 PDF 레이아웃 고도화(`album-html.mjs`) 및 벡터 지도 포스터(`poster.mjs`)** | 높음 | 중간 | 낮음 | `README.md` 6장 1·2단계 수익 모델(선물용 디지털 앨범·포스터) 검증을 위한 상품성 확보 |
| **P1** | **Opt-in 좌표 반올림(`approx_100m`/`approx_1km`) 및 `VisitBrowser` 필터·체류 시간·빈 필터 안전성** | 중간 | 낮음 | 낮음 | 사용자 프라이버시 자기결정권 확보 및 구글 타임라인 연동 완성도 향상 |
| **P1** | **연도별 보관함 SQLite `keepsakes` 마이그레이션 및 연도별 통계/썸네일 스트립** | 중간 | 낮음 | 낮음 | 다년간 사진 누적 성능 확보 및 6장 3단계(연간 구독) 리텐션 기반 마련 |
| **P2** | **원좌표 비전송 지오해시/3D 그리드 버킷 비교 프로토콜(`bucketCompare`) 서버 API 적용** | 높음 (신뢰) | 높음 | 중간 | 신규 엔드포인트 `/v2/rooms`로 기존 `/rooms` 무파괴 병행 구현 완료 |
| **P2** | **영속 `RoomStore` (`node:sqlite` WAL) + 솔트·블라인드 토큰(HMAC-SHA256) 프로토콜 구현** | 높음 (운영/신뢰) | 높음 | 낮음 | 외부 npm 패키지 없이 구현 완료; 다중 인스턴스 확장 시 Redis/Postgres 어댑터로 교체 |

### 3.3 중장기 아키텍처 구현 명세 (`v2` 프로토콜 & `SqliteRoomStore`)

- **신규 엔드포인트 (`server/index.mjs`)**: 기존 `/rooms` (`v1`) 계약을 유지하면서 아래 경로를 병행 제공합니다.
  - `POST /v2/rooms` (`bucketMode`: `"geohash" | "grid" | "blinded"`): `latitude`/`longitude` 포함 시 `400` 거부, `blinded` 모드에서는 평문 `place` 포함 시 `400` 거부 및 hex 토큰 검증.
  - `POST /v2/rooms/:id/join`: 초대와 동일한 `bucketMode` 일치 검증, `store.tryJoin` 원자적 참여 처리.
  - `GET /v2/rooms/:id?filter=all|day|hour`: `bucketCompare` + `bucketDiscoveries`(좌표 비의존 취향·3곳 비인접 코스) 실행, `dataVersion` 기준 상한(`maxCacheEntries=500`) 매칭 캐시, `ETag`(`"v2-{version}-{filter}-{role}"`) / `304` 지원. 응답에 `latitude`/`longitude`/`neighbors` 미노출.
  - `POST /v2/rooms/:id/photo`: `bucketRecordsOverlap` 기반 공통 버킷 검증 후 공유/취소(`version`만 증가, 매칭 캐시 유지).
  - `DELETE /v2/rooms/:id`: 방·기록·사진 일괄 삭제 및 캐시 정리.
  - `GET /health`: `store`(`"memory" | "sqlite" | "custom"`), `protocols: ["v1", "v2"]` 가산 반환.
- **영지식 블라인드 토큰 (`src/privacy.mjs`)**:
  - `node:*` 의존성 없는 순수 JS SHA-256 / HMAC-SHA256 (`hmacSha256Hex`, `blindToken`).
  - 도메인 분리: 셀 ID는 `"cell:{cellId}"`, 정규화 장소명은 `"place:{place}"`로 해싱하여 32-hex(128-bit) 토큰 생성. 인접 셀(`neighbors`)은 사전순 정렬해 기하학적 방향 노출을 방지.
  - 초대 링크(`buildInviteLink` / `parseInviteLink`): `paths-in-common://compare?server=...&code=...&protocol=v2&bucketMode=blinded#salt=...` 형식으로 공유 솔트를 URL 프래그먼트(`#salt=`)에만 보관해 서버 미전송 보장. 클라이언트 기기에서는 `expo-secure-store`에 `room-salt`로 분리 저장.
- **SQLite 영속 저장소 (`server/sqlite-store.mjs`)**:
  - `ROOM_STORE=sqlite` 및 `SQLITE_PATH`(기본 `./data/rooms.sqlite`) 환경 변수로 활성화하며, 기본값 `memory`는 `node:sqlite`를 로드하지 않아 Node 22.0~22.12에서도 무오류 기동.
  - `rooms`, `room_records`, `room_photos` 3개 테이블(WAL, `busy_timeout=5000`, `foreign_keys=ON`, `ON DELETE CASCADE`)과 `BEGIN IMMEDIATE` 트랜잭션 기반 `createRoom` / `tryJoin` / `setPhoto` 원자적 연산 구현.
  - 매칭 결과 캐시는 `server/index.mjs` 내 상한 메모리 캐시로 분리해 재시작 시 데이터만 복원하고 매칭은 지연 재계산.
- **향후 다중 인스턴스 확장 단계**: `server/async-store.mjs`에 `PhotoStore`(`createMemoryPhotoStore`), `wrapSyncRoomStore`, 의존성 주입형 `createRedisRoomStore`(원자적 Lua 스크립트 `REDIS_JOIN_LUA` / `REDIS_SET_PHOTO_LUA`), `createPostgresRoomStore`(`POSTGRES_SCHEMA_SQL`, `FOR UPDATE` 트랜잭션 기반) 어댑터 초안을 구현했으며 `server/index.mjs`는 `await` 기반으로 동기·비동기 저장소를 모두 수용합니다.
- **딥링크 및 배포 설정**: `app.config.js`에 `scheme: "paths-in-common"`을 등록하고 `App.tsx` ↔ `Friends.tsx`에서 `paths-in-common://compare?...#salt=...` 수신 시 자동 탭 전환·입력 프리필(HTTPS 검증 포함, 진행 중 세션 보호)을 연동했습니다. `render.yaml`에는 `healthCheckPath: /health` 및 `ROOM_STORE=memory` 기본값(유료 Persistent Disk 전환 가이드 주석 포함)을 반영했습니다.

### 3.2 마일스톤 실행 순서 및 롤백 기준

| 마일스톤 | 범위 및 소유 파일 | 의존 관계 | 검증 및 롤백 기준 |
| :--- | :--- | :--- | :--- |
| **M1 (완료)** | 본 기획·아키텍처 설계서 (`docs/IMPROVEMENT_PLAN.md`) | 없음 | 4개 영역 진단, 단기/중장기 분리, 로드맵, 6~7장 KPI 정합성 검토 |
| **M2** | 친구 비교 UX (`src/compare.mjs`, `src/compare.d.mts`, `src/Friends.tsx`) | M4(`src/privacy.mjs`), M3(`MapPanel` 확장 Props) 계약 소비 | `groupMatchesByPlace`/`describeTimeGap` 단위 테스트 및 `tsc --noEmit` 통과. 문제 시 `Friends.tsx` 내 `groups` 대신 기존 평면 뷰로 즉시 롤백 가능(서버 무수정) |
| **M3** | 내 지도·동선 탐색 (`scripts/terrain.js`, `scripts/map.cjs`, `src/map-html.ts`, `src/MapPanel.tsx`, `src/history.mjs`, `src/history.d.mts`, `src/Journey.tsx`, `src/VisitBrowser.tsx`) | 없음 (병렬 가능) | `buildRouteSegments` 날짜/결측 단절 검증, `node scripts/map.cjs` 빌드 확인. WebView 렌더링 이슈 시 `showRoute={false}` 기본값으로 즉시 경로선 비활성화 |
| **M4** | 비교 서버 안정화 & 프라이버시 모듈 (`src/privacy.mjs`, `src/privacy.d.mts`, `server/store.mjs`, `server/index.mjs`) | 없음 (병렬 가능) | 기존 `tests/compare.test.mjs` 100% 통과, `ETag`/`304`/`413`/`503`/`/health` 통합 테스트 통과. 캐시/ETag 이상 시 `room.cache` 우회 및 `304` 비활성화 플래그로 즉시 복구 |
| **M5** | 포스터·앨범·보관함 (`src/poster.mjs`, `src/poster.d.mts`, `src/album-html.mjs`, `src/album-html.d.mts`, `src/album.ts`, `src/vault-logic.mjs`, `src/vault-logic.d.mts`, `src/cache.ts`, `src/Vault.tsx`) | 없음 (병렬 가능) | `posterHtml`/`albumHtml`/`vault-logic` 테스트 통과. SQLite 마이그레이션은 멱등(`INSERT OR REPLACE`) 설계로 실패 시 기존 `AsyncStorage` 데이터 보존 |
| **M6** | 전 영역 자동화 테스트 (`tests/{compare-ux,history-route,privacy-server,album-poster}.test.mjs`) | M2~M5 | `npm test` (기존 8개 + 신규 테스트 전체) 및 `npm run typecheck` (`tsc --noEmit`) 오류 0건 |

---

## 4. 검증 지표 (`README.md` 6~7장 가설 연계)

`README.md` 7장의 **첫 검증 계획 3대 가설**과 6장의 **수익 모델 4단계**가 실제 제품 지표로 측정·판정될 수 있도록 아래와 같이 정량 KPI와 이벤트 퍼널을 정의합니다.

> **프라이버시 준수 계측 원칙**: 서버·클라이언트 분석 이벤트에는 **절대 GPS 좌표(`latitude`, `longitude`)나 장소 원문 문자열, 사진 이미지**를 전송하지 않으며, 집계된 카운트, 익명 세션 ID, 정밀도 모드, 소요 시간 등 비식별 메트릭만 기록합니다.

### 4.1 `README.md` 7장 3대 검증 가설 연계 KPI

| 검증 가설 (`README` 7장) | 핵심 질문 | 정량 KPI 및 산식 | 초기 목표치 (Go 기준) | 측정 이벤트 및 실험 방법 |
| :--- | :--- | :--- | :--- | :--- |
| **가설 1: 장소 비교 정확도** | 함께 다녀온 여행의 기억과 앱 결과가 일치하는가? (오탐 및 정밀도 저하폭은 수용 가능한가?) | ① **기지 방문지 재현율(Recall)**: `(탐지된 실제 공통 장소 수) / (사용자 사전 기록 방문지 수)`<br>② **200m 오탐률(False Positive)**: `(서로 다른 가게/장소로 신고·해제된 매칭 비율)`<br>③ **프라이버시 모드별 정확도 저하폭**: `Recall(exact) - Recall(approx_100m \| approx_1km)` | ① `exact` 재현율 **≥ 90%**<br>② 200m 오탐률 **≤ 10%**<br>③ `approx_100m` 재현율 저하 **≤ 8%p** | • **대조 파일럿**: 함께 여행을 다녀온 10쌍(20명)이 기억하는 방문지 체크리스트 작성 후 `exact` / `approx_100m` / `approx_1km` 3조건 비교.<br>• **앱 내 이벤트**: `compare_room_created(privacy_mode)`, `place_group_opened`, `photo_share_toggled`, 사용자 피드백(`"다른 장소예요"` 리포트율). |
| **가설 2: 새로운 발견의 가치** | 서로 따로 다녔던 시기의 앨범을 비교할 때 몰랐던 공통 장소를 발견하고 사진을 공유하는가? | ① **공통 장소 발견율**: `(matches >= 1인 비교 완료 쌍) / (양쪽 join 완료 쌍)`<br>② **미지 장소 발견율(설문/태그)**: 비교 후 `"몰랐던 공통 장소 1곳 이상 발견"` 응답 비율<br>③ **장소 그룹핑 효과**: 그룹핑 도입 전(`v0.2.0`) 대비 도입 후 **평균 열람 장소 그룹 수** 및 **양방향 사진 공개 전환율** | ① 공통 장소 1곳+ 발견율 **≥ 65%**<br>② 몰랐던 장소 발견 응답 **≥ 40%**<br>③ 양쪽 모두 1장 이상 사진 공개 완료율 **≥ 55%** (기존 대비 +20%p) | • **대조군 실험**: 동일 쌍에 대해 서로 알기 전/따로 여행한 기간 앨범 비교.<br>• **앱 내 이벤트**: `compare_joined(group_count, has_route_3stops)`, `place_group_selected(index)`, `photo_shared(total_shared_count)`, `mutual_reveal_completed`. |
| **가설 3: 선물 수요** | 공통 장소를 발견한 사용자가 실제 사진으로 만든 기념 앨범에 선물 가치를 느끼는가? | ① **미리보기 진입률**: `(앨범 생성/미리보기 진입 쌍) / (상호 공개 완료 쌍)`<br>② **구매 의향/결제 전환율**: `(4,900원 결제 또는 구매 확정) / (미리보기 진입 사용자)`<br>③ **수신자 열람률**: `(선물 링크·PDF 열람 완료 친구) / (발송된 선물 건수)` | ① 미리보기 진입률 **≥ 45%**<br>② 미리보기→결제 전환율 **≥ 12%**<br>③ 수신자 열람률 **≥ 80%** | • **퍼널 추적**: `mutual_reveal_completed` → `album_preview_opened(pair_count)` → `album_pdf_exported` / `album_checkout_clicked(price=4900)` → `gift_recipient_opened`.<br>• 4,900원 가격 민감도 테스트(3,900원 / 4,900원 / 6,900원 3분할 랜딩/모달 의향 조사 병행). |

### 4.2 `README.md` 6장 수익 모델 4단계 연계 퍼널 및 사업 검증 게이트

| 수익 모델 단계 (`README` 6장) | 연결 기능 모듈 | 핵심 퍼널 (Funnel) | 핵심 KPI 및 판정 기준 |
| :--- | :--- | :--- | :--- |
| **1단계: 디지털 앨범 건별 결제** (4,900원 검증 가설) | `Friends.tsx` → `album-html.mjs` → `album.ts` (`makeAlbum`) | 공통 장소 발견 → 상호 사진 공개(≥2쌍) → 메시지 입력 → **앨범 미리보기** → **결제(4,900원)** → 친구 무료 열람 | • **결제 전환율 ≥ 12%**, **수신자 열람률 ≥ 80%**<br>• 수신자 열람 후 **7일 내 역초대(신규 비교방 생성) 바이럴 계수 $K \ge 0.25$** 확인 시 2단계 확장 |
| **2단계: 주문형 포토북 · 지도 포스터** | `poster.mjs` (`posterHtml`) + `album.ts` (`makePoster`) + `Vault.tsx` | 내 지도/비교 동선 확인 → **벡터 포스터 PDF 생성** → 인쇄 미리보기 → **실물 주문** | • **포스터 PDF 공유율 ≥ 20%** (동선 탐색 사용자 대비)<br>• 인쇄 의뢰 전환율 **≥ 5%**, 인쇄·배송비 제외 **건당 공헌이익률 ≥ 30%** 검증 |
| **3단계: 가족 · 커플 연간 구독** | `Vault.tsx` + `cache.ts` (`keepsakes` SQLite) + `Journey.tsx` (`summary`) | 연도별 보관함 저장(`saveKeepsakes`) → **2개 연도 이상 누적** → 연말/기념일 알림 → **연간 앨범 재생성·구독** | • **2개 연도 이상 보관함 활성 비율 ≥ 30%**<br>• **D30 리텐션 ≥ 25%**, **연간 리캡 시즌(D365) 재방문율 ≥ 35%** 달성 시 공동 보관함 유료화 |
| **4단계: 여행 예약 제휴** | `App.tsx` / `Friends.tsx` 공통 장소 카드 (`"이 장소로 다시 가기"`) | 공통 장소 또는 과거 사진 열람 → **『이번에는 같이 가기』 / 장소 추천 CTA 클릭** → 제휴 숙소·체험 이동 → **예약 완료** | • 공통 장소 카드 내 **액션 CTR ≥ 8%**<br>• 제휴 링크 아웃바운드 대비 **예약 전환율 ≥ 2%** (단, 기본 탐색 UX를 해치지 않도록 비교 완료 후 하단 카드에만 노출) |

---

## 5. 요약 및 다음 단계

본 설계안은 기존 `paths-in-common v0.2.0`의 강점(10만 장 $O(N)$ 지구 중심 비교, MapLibre 3D/Leaflet 오프라인 HTML 번들, 무의존성 Node.js 서버, 온디바이스 SQLite 캐시)을 그대로 살리면서, **① 장소 그룹핑과 서사로 감성적 비교 경험 완성**, **② 기록 범위 원칙을 지키는 이동 경로선·탐색 고도화**, **③ API 하위 호환을 지키는 서버 보호/캐싱과 원좌표 비전송 중장기 아키텍처 분리**, **④ 상품성 있는 벡터 포스터·PDF 앨범·SQLite 보관함으로 수익 가설 검증 기반 구축**을 달성합니다.

이어지는 마일스톤(M2~M6)은 각 모듈의 배타적 파일 소유권과 Contract A(`src/privacy.mjs`)·Contract B(`src/MapPanel.tsx`) 계약을 기준으로 병렬·순차 구현 및 자동화 테스트 검증을 진행합니다.
