# Ultrasonic Signal Analysis Dashboard

하이드로겔 초음파 펄스-에코(pulse-echo) 실험의 오실로스코프 CSV 데이터를 **브라우저 안에서만** 분석·시각화하는 연구용 웹 애플리케이션입니다.
ZIP 파일 하나를 업로드하면 폴더 구조를 재귀적으로 인식하고, 첫 번째 반사파(First Echo) 검출, 신호 특성 추출, 반복 측정 통계, 농도별 비교, 내보내기까지 자동으로 수행합니다.

- 서버 없음 · 외부 API 없음 · 분석 추적(analytics) 없음
- 실험 데이터는 저장소/배포 파일에 포함되지 않음 (테스트는 모두 가상 데이터)
- 정적 사이트로 Vercel / GitHub Pages 배포 가능

---

## 1. 데이터 보호 (필수 원칙)

| 항목 | 구현 |
|---|---|
| 브라우저 내부 처리 | ZIP 해제·CSV 파싱·분석은 Web Worker(`dist/worker.js`)에서 수행. 서버 코드 없음 |
| 외부 전송 차단 | `Content-Security-Policy: connect-src 'none'` (vercel.json 헤더 + index.html meta). 페이지가 fetch/XHR/WebSocket/sendBeacon으로 **어디에도 연결할 수 없음** |
| 외부 리소스 없음 | CDN·웹폰트·외부 스크립트 미사용 (`script-src 'self'`) |
| 추적 없음 | analytics, 쿠키, 원격 로깅 코드 없음 |
| 저장 | 실험 기록·원본 ZIP·메타데이터는 사용자 브라우저 IndexedDB에만 저장 |
| 삭제 | Experiments 화면(개별/전체 삭제), Settings → "Delete all stored data"(DB 전체 삭제) |
| 저장소 보호 | `.gitignore`가 `*.zip, *.csv, *.txt, *.xlsx, data/` 등을 제외 |

검증 방법은 [7. 검증](#7-검증) 참고.

> 참고: CSP는 *페이지*의 통신을 막습니다. 브라우저 자체의 백그라운드 통신(예: 브라우저 계정 동기화, 업데이트)은 웹 페이지가 통제할 수 없으며 연구 데이터와 무관합니다.

---

## 2. 설치 및 실행

요구사항: Node.js 22 이상

```bash
npm install          # 의존성 설치
npm run dev          # 개발 모드 (변경 시 자동 재빌드) → http://localhost:5173
npm run build        # 배포용 빌드 → dist/
npm run preview      # dist/를 로컬에서 확인 (배포와 동일한 보안 헤더) → http://localhost:4173
npm test             # 알고리즘 단위 테스트 (가상 데이터)
npm run typecheck    # TypeScript 타입 검사
```

빌드는 **esbuild + Tailwind CSS v4 컴파일 API**(`scripts/build.mjs`)로 수행합니다. Vite/PostCSS는 필요하지 않습니다.

### 배포 — Vercel
1. GitHub 저장소를 Vercel에 Import
2. 설정은 `vercel.json`에 포함되어 있음 (Build: `npm run build`, Output: `dist`, 보안 헤더)
3. Framework Preset은 "Other"

### 배포 — GitHub Pages
`npm run build` 후 `dist/` 내용을 Pages 브랜치(또는 Actions artifact)로 게시합니다. 경로는 모두 상대 경로이고 라우팅은 해시(`#/...`) 방식이므로 하위 경로(`https://<user>.github.io/<repo>/`)에서도 동작합니다. GitHub Pages는 사용자 지정 HTTP 헤더를 지원하지 않지만 `index.html`의 CSP meta 태그가 동일한 연결 차단을 적용합니다(`frame-ancestors`만 meta에서 지원되지 않음).

---

## 3. 입력 데이터 형식

### ZIP 구조
폴더 깊이·이름은 자유입니다. 모든 하위 폴더를 재귀적으로 탐색합니다.

```text
<experiment>.zip
└── <experiment>/              ← 최상위 공통 폴더가 있으면 실험 이름으로 사용
    ├── <condition folder A>/  ← 주파수/게인 등 실험 조건 (예: "2.25", "10_gain 40", "5MHz_gain20dB")
    │   ├── 2.5_00.csv  2.5_00.txt
    │   ├── glass.csv   glass1.csv ...
    │   └── absorber.csv ...
    └── <condition folder B>/ ...
```

- **폴더 → 조건**: 이름의 `…MHz` 또는 앞쪽 숫자를 주파수(MHz)로, `gain 40`/`40dB`를 게인(dB)으로 해석. Settings → Folders에서 수정 가능
- **파일 → 그룹/반복**: `<농도>_<반복>`(예 `2.5_00`), `BIS3.0_02`, `6.0%_3` → 시료 그룹(농도 값 자동 추출) / `glass`, `onlyglass`, `absorber`, `water`, `air`, `ref` (+번호) → 기준 시편 / 그 외 → 이름 기반 그룹(확인 필요 표시)
- 자동 분류가 틀리면 Upload Data 화면에서 그룹 이름을 직접 입력해 재지정
- 같은 폴더의 같은 이름 `.txt`는 오실로스코프 설정으로 자동 연결 (Trigger, Channel scale, Timebase, Acquisition/Averaging 추출 + 원문 표시)
- `__MACOSX`, `._*`, `.DS_Store` 등은 무시. 손상된 CSV는 오류로 표시되고 나머지 파일은 계속 분석

### CSV
```csv
x-axis,1,2
second,Volt,Volt
-28.80000E-06,,
-28.77500E-06,+54.39330405E-03,+28.87029375E-03
```
- 1행: 열 이름, 2행: 단위(있으면 자동 환산: s/ms/µs/ns, V/mV/µV), 이후 데이터
- 시간 열: `x-axis`/`time`/… (없으면 첫 열). CH1(송신 기준) = 열 이름 `1`/`CH1`, CH2(수신) = `2`/`CH2` — Settings에서 열 번호 지정 가능
- 과학적 표기(`+54.39E-03`), 빈 칸(결측), CRLF/LF/CR, UTF-8(BOM)/UTF-16/CP949, 쉼표·세미콜론(소수점 쉼표)·탭 구분자 지원
- 결측 행은 분석에서 제외하고 개수를 보고. 시간축이 단조 증가하지 않으면 정렬·중복 제거 후 경고(원본 파일은 변경하지 않음)

---

## 4. 분석 알고리즘

내부 단위는 항상 SI(s, V, Hz)이며 화면 표시만 µs, mV, MHz로 변환합니다(`src/lib/units.ts`). 모든 값은 **원본 해상도 데이터**로 계산합니다. 그래프 표시용 다운샘플링은 렌더링 단계에서만 적용됩니다.

### 4.1 First Echo 검출 (`src/lib/signal/echo.ts`)
1. **송신 기준 t0**: CH1 기준선(중앙값) + 0.5 × 펄스 높이를 처음 넘는 시점(선형 보간). CH1 펄스가 잡음(10σ)과 구분되지 않으면 t0 = N/A → **TOF = N/A** (임의 생성 안 함)
2. **잡음 구간**: 기록 시작 ~ (t0 − 1 µs) 트리거 이전 구간(사용자 지정 가능). DC offset = 평균, 잡음 RMS = 표본 표준편차
3. **검출 신호**: CH2 − 2 µs 이동평균 (메인뱅 이후의 느린 기준선 이동 제거 — **검출에만 사용**, 진폭 계산에는 사용하지 않음)
4. **메인뱅/링잉 제외**: t0 이후 이동 RMS가 4σ 미만으로 1 µs 이상 유지되는 시점까지, 최소 t0 + 2 µs
5. **포락선**: Hilbert 변환 |analytic signal| + 0.2 µs 평활. Hilbert 변환은 비국소적이어서 수 V 크기의 메인뱅이 수 µs 뒤까지 포락선을 오염시키므로, **메인뱅 구간을 0으로 게이팅한 뒤** 변환합니다
6. **검출 기준**: 포락선 > 잡음 RMS × 10^(20 dB/20) 상태가 누적 0.1 µs 이상 지속되는 **첫 번째** 구간. 없으면 **No Reliable Echo** (잡음을 반사파로 간주하지 않음)
7. **분석 구간**: 포락선이 max(10% × 포락선 피크, 3σ) 아래로 떨어지는 지점까지 확장 (또는 "고정 폭" 모드: 도착 시간 기준 일정 폭 — RMS/에너지 비교 시 권장)
8. **Second Echo**: t0 + 2 × TOF₁ ± 15% TOF₁에서 같은 방식으로 검출 (사용자 지정 범위 가능)
9. **수동 지정**: 파일별 구간 > 폴더 공통 구간 > 자동 검출 순으로 적용. 그래프에서 마우스로 범위를 선택해 지정. 변경 시 모든 특성값·통계 자동 재계산

### 4.2 특성값 (분석 구간 내, 원본 CH2 기준)
기준선(baseline)은 기본적으로 **구간 직전 2 µs의 CH2 평균**(local)입니다. 메인뱅 이후 기준선이 수 mV 이동하는 경우 트리거 이전 기준선으로 보정하면 RMS·에너지가 왜곡되기 때문입니다. Settings에서 "pre-trigger"로 변경할 수 있으며, 두 값 모두 결과에 기록됩니다.

| 항목 | 정의 |
|---|---|
| Vmax / Vmin | 구간 내 원본 CH2 최대/최소 (DC 포함) |
| Vpp | Vmax − Vmin (기준선과 무관) |
| Peak Amplitude | max\|x\|, x = CH2 − baseline |
| RMS | √(mean(x²)) — **구간 길이에 의존** |
| Mean / SD | 구간 내 원본 CH2 평균 / 표본 표준편차 |
| Signal Energy | ∫x²dt (사다리꼴 적분), 단위 **V²·s** (화면 V²·µs). 물리적 음향 에너지(J)가 아님 |
| SNR | 20·log10(RMS_구간 / RMS_잡음) |
| Arrival Time | \|x\|가 max(10% × 피크, 5σ)에 처음 도달하는 시각 (보간) |
| Peak Time | \|x\| 최대 시각 (Arrival Time과 구분) |
| Pulse Width | 포락선 반치폭(−6 dB) |
| TOF | 선택한 방법의 시각 − t0: Threshold arrival(기본) / Envelope peak / Absolute peak / Cross-correlation |
| Cross-correlation | 기준 파형(기본: 폴더의 Onlyglass 평균 파형)과의 정규화 상호상관 최대값 = Correlation Coefficient, 그 지연 = Time Shift(포물선 보간). TOF_xcorr = 기준 포락선 피크 시각 + shift − t0 |
| FFT | Hann 창, 진폭 보정, ≥4배 zero-padding. 분석 대역 0.2–30 MHz(설정 가능). Dominant = 최대(포물선 보간), −6 dB 대역 = 피크 주변 연속 구간(진폭 ≥ 50%), Center = 대역 중앙, Spectral centroid = Σf\|X\|²/Σ\|X\|². 실제 분해능 = 1/구간길이 |

### 4.3 그룹 통계
- 그룹 평균 Vpp = **파일별 Vpp의 평균** (표본 표준편차 n−1, 중앙값, 최소, 최대, CV, 유효 n)
- **평균 파형의 Vpp는 별도 표기** (반복 측정 간 위상 차이가 있으면 평균 파형의 Vpp가 더 작아짐)
- 평균 파형: 공통 시간축으로 선형 보간 후 점별 평균/표준편차, 사용 파일 수 표시
- 정렬 모드(Raw / Peak / Cross-correlation)는 **파형 형태 비교용**이며, 적용된 Time Shift를 표시합니다. TOF 등 측정값은 항상 원시 시간축으로 계산
- 기준 대비 상대 Vpp(%), 상대 Time Shift, First/Second Echo Vpp 비
- 비교: Pearson r, Spearman ρ(동순위 평균), 선형회귀(기울기±SE, 절편, R², p) — 반복값 또는 그룹 평균 기준 선택

### 4.4 데이터 품질
결측값, 시간축, 중복 샘플, 샘플링 간격, 클리핑(구간 내=경고, 메인뱅=정보), 낮은 SNR, 반사파 검출 실패, 송신 기준, 이상치 후보.
이상치는 주요 특성(Vpp, RMS, 에너지, Peak amplitude, TOF, SNR, Dominant f)에 대해 MAD(|modified z| > 3.5) 또는 IQR(1.5×)로 **표시만** 하며 자동 제거하지 않습니다. n≈5에서는 그룹 자체의 MAD/IQR이 우연히 0에 가까울 수 있어, 같은 폴더 그룹들의 MAD/IQR 중앙값을 하한으로 사용합니다. 제외/재포함은 체크박스로 하며 통계·평균 파형·유효 n이 즉시 재계산됩니다. 원본 데이터는 변경되지 않습니다.

---

## 5. 화면 구성
Overview(요약·폴더 카드) · Upload Data(업로드·그룹 지정) · Experiments(기록·메타데이터·실험 간 비교·삭제) · Waveform Analysis(폴더 → 그룹 → 파일 상세) · Group Comparison · Frequency Analysis · Statistical Analysis · Data Quality · Export · Settings

그래프(D3 기반 자체 구현): 드래그 박스 확대(가로 드래그 = 시간축만), Pan, Ctrl/⌘ + 휠 확대, Hover 십자선·툴팁, 범례 클릭 토글, Reset(더블클릭), 범위 선택, PNG(3배 해상도)/SVG 내보내기(흰 배경·축 이름·단위·범례 포함).
대용량 파형은 화면 픽셀 열마다 min/max를 유지하는 방식으로 그릴 때만 축소하므로 피크가 사라지지 않습니다.

## 6. 내보내기
그룹 통계 CSV · 개별 결과 CSV · Excel(.xlsx: Measurements / Group statistics / Provenance) · Markdown 요약 · 설정 JSON · 전체 ZIP(위 파일 + 폴더/그룹별 중첩·평균·평균±SD 그림 SVG/PNG).
모든 결과에 원본 파일명, 실험 조건, 분석 구간, 기준 신호, 전처리 방법, 제외 여부, 이상치 표시, 알고리즘 버전이 포함됩니다.

## 7. 검증

```bash
npm test                                             # 39개 단위 테스트 (가상 데이터)
npm run verify:zip -- /path/to/data.zip --expect-total 80 --expect-per-folder 40 --expect-per-group 5
npm i -D playwright && npm run build && npm run check:network -- /path/to/data.zip --chrome /path/to/chrome
```

- **단위 테스트**: Vpp/RMS/평균/SD/에너지(해석해), 시간·전압 단위 변환, CSV 파서(줄바꿈·인코딩·결측·과학적 표기·구분자), Hilbert 포락선, FFT·−6 dB 대역(가우시안 펄스 해석해), 상호상관 지연 복원, First/Second Echo 검출, 잡음만 있는 경우 No Reliable Echo, 통계(SciPy/NumPy 기준값), 이상치, ZIP 재귀 탐색·그룹화·오류 격리, XLSX/CSV 출력
- **verify:zip**: 실제 ZIP을 웹앱과 동일한 모듈로 분석해 파일 수·그룹·검출 결과를 출력 (데이터는 저장소에 복사되지 않음)
- **check:network**: 배포와 동일한 보안 헤더로 로컬 서버를 띄우고 실제 브라우저에서 업로드·전체 화면·내보내기·상호작용을 수행하면서 페이지와 Worker의 **모든 요청**과 CSP 위반을 기록. 외부 요청 0건·본문이 있는 요청 0건이어야 PASS. 페이지에서 일부러 외부 fetch/sendBeacon을 시도해 CSP가 차단하는지도 확인

## 8. 주의사항 (해석)
- **게인**: Vpp/RMS/에너지는 수신 증폭에 의존합니다. 주파수·게인이 다른 폴더는 기본적으로 분리 분석하며, 함께 비교하면 경고가 표시됩니다. 게인이 폴더명에 없으면 Settings → Folders에 입력하세요.
- **물성값**: TOF나 Vpp만으로 음속·음향 임피던스·감쇠계수를 확정할 수 없습니다. 음속에는 시편 두께와 전·후면 에코 시간차(또는 수온에 따른 물 음속을 이용한 치환법), 임피던스에는 밀도와 음속 또는 기준 반사체로 보정된 반사계수, 감쇠에는 두 개 이상의 전파 거리/에코와 회절·계면 투과·게인 보정이 필요합니다. 이 앱은 이 값을 계산하지 않습니다.
- **RMS/에너지**는 구간 길이에 의존합니다. 그룹 간 비교 시 "고정 폭" 구간 또는 폴더 공통 구간 사용을 권장합니다.
- **Threshold TOF**는 파형 모양이 바뀌면 한 주기(10 MHz에서 100 ns) 단위로 점프할 수 있습니다. 이 경우 Envelope peak 또는 Cross-correlation 방법과 비교하세요.
- **스펙트럼 분해능**은 1/구간길이(수 µs 구간 → 0.25–0.5 MHz)입니다.
- n = 5 정도에서는 p-값과 이상치 판정의 신뢰도가 낮습니다. 반복값 기반 검정은 같은 시편의 반복 측정을 독립 표본으로 취급합니다.
- Absorber 등 기준 시편이라도 실제로 반사파가 측정되면 검출됩니다. 검출 여부는 파일 이름이 아니라 SNR 기준으로 판단합니다.

## 9. 기술 스택과 원래 요청과의 차이
| 요청 | 구현 | 이유 |
|---|---|---|
| React + TypeScript, Tailwind CSS, JSZip, Web Worker, IndexedDB | 동일 | — |
| Plotly.js | **D3.js 기반 자체 차트** (`src/components/charts/`) | 개발 환경에서 Plotly 설치 불가 → 사용자 승인 하에 D3로 대체. 줌/팬/호버/범례/리셋/PNG/SVG 직접 구현 |
| Papa Parse | **자체 CSV 파서** (`src/lib/io/csv.ts`) | 같은 이유. 오실로스코프 형식에 특화된 엄격한 숫자 파싱(16진수·Infinity 거부)과 인코딩 처리 포함, 단위 테스트로 검증 |
| (Vite) | esbuild + Tailwind v4 API | 빌드 도구 의존성 최소화 |

## 10. 프로젝트 구조
```text
src/
  lib/
    io/         csv.ts (파서) · signal.ts (정리·품질) · classify.ts (폴더/파일 분류) · scopeTxt.ts · ingest.ts (ZIP)
    signal/     fft.ts (FFT·Hilbert·창함수) · echo.ts (검출·특성) · spectral.ts · xcorr.ts
    analysis/   pipeline.ts (전체 분석) · group.ts (평균 파형·정렬) · stats.ts · features.ts (특성 정의) · model.ts
    export/     report.ts (CSV/Markdown/provenance) · xlsx.ts · download.ts
    db.ts (IndexedDB) · units.ts · colors.ts · types.ts
  workers/analysis.worker.ts
  components/   charts/ (render.ts: SVG 렌더러, Chart.tsx: 상호작용) · ui.tsx · Dropzone.tsx
  pages/        Overview · Upload · Experiments · Waveform · Measurement · Comparison · Frequency · Statistics · Quality · Export · Settings
  state/        store.tsx · workerClient.ts · router.ts
tests/          가상 데이터 단위 테스트
scripts/        build.mjs · serve.mjs · verify-zip.ts · e2e-network-check.mjs
```

알고리즘 버전: `1.0.0` (`ALGORITHM_VERSION`, 모든 내보내기에 기록)
