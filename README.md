# 오늘의 상민 📅

기업 · 직무 · 데드라인으로 관리하는 나만의 취업 준비 일정표 + 투두리스트.
빌드 도구 없이 순수 HTML/CSS/JS로 만들어져 GitHub Pages에 바로 배포됩니다.

## 주요 기능

- **캘린더 메인 화면** — 월간 달력에서 마감 일정을 한눈에 (중요=빨강, 예정=파랑, 완료=회색, 할 일=보라)
- **공고 관리** — 기업 / 직무 / 내 마감일 / 실제 마감일 / 채용 링크 / 메모
- **중요 공고 토글** — 별표 또는 상세 화면의 스위치로 켜고 끄기
- **진행 상태** — 지원 예정 → 지원 완료 → 서류 합격 → 면접 → 최종 합격 (불합격 / 포기 포함)
- **채용공고 검색** — 사람인 공고를 지역·근무형태·경력으로 검색, 책갈피로 저장함에 모으고 "지원 예정으로 보내기"로 공고 관리에 추가
- **투두리스트** — 기한 설정, 공고 연결, 링크 첨부
- **현황 대시보드** — 3일 내 마감, 이번 주 마감, 전형 현황 그래프
- **기기 간 동기화** — GitHub Gist(비공개)로 노트북 ↔ 폰 자동 동기화
- **PWA** — 폰 홈 화면에 추가하면 앱처럼 사용 가능, 오프라인에서도 열림
- **반응형 + 다크 모드** — 모바일은 하단 탭바, 데스크톱은 사이드바

## 배포 방법 (GitHub Pages)

1. 이 저장소의 **Settings → Pages** 로 이동
2. **Build and deployment → Source** 를 **GitHub Actions** 로 선택
3. `main` 브랜치에 푸시하면 자동 배포 → `https://<계정명>.github.io/job_hunting_for_me/`

## 기기 간 동기화 설정 (1분)

1. [github.com/settings/tokens/new?scopes=gist](https://github.com/settings/tokens/new?scopes=gist) 에서 **gist 권한만** 가진 토큰 생성
2. 앱의 **설정 → GitHub Gist 연결하기** 에 토큰 붙여넣기
3. 폰에서도 같은 토큰을 한 번만 입력하면 끝 — 이후 자동 동기화

토큰은 각 기기의 브라우저(localStorage)에만 저장되며 GitHub API 외부로 전송되지 않습니다.
데이터는 본인 계정의 **비공개 Gist**(`jobhunt-data.json`)에 저장됩니다.

## 채용공고 검색 연결 (사람인 API, 처음 한 번)

사이트가 정적(GitHub Pages)이라 사람인 API 키를 코드에 넣을 수 없어서, 키를 숨겨 주는 작은 서버(Cloudflare Worker, 무료)를 거쳐 검색합니다.

1. **사람인 API 키 발급** — [oapi.saramin.co.kr](https://oapi.saramin.co.kr) 에 로그인 → *API 이용 신청* (승인까지 며칠 걸릴 수 있음)
2. **Worker 배포** — Node.js가 있는 컴퓨터에서
   ```bash
   cd worker
   npx wrangler login                 # Cloudflare 계정으로 로그인 (무료 가입)
   npx wrangler secret put SARAMIN_KEY  # 발급받은 키 붙여넣기
   npx wrangler deploy                # 끝나면 https://saramin-proxy.<계정>.workers.dev 주소가 나옴
   ```
   사이트 주소가 `https://jrmoontown.github.io` 가 아니면 `worker/wrangler.toml` 의 `ALLOWED_ORIGINS` 를 바꿔 주세요.
3. **앱에 연결** — 채용공고 탭(또는 설정 → 채용공고 검색)에서 Worker 주소를 넣고 *연결 확인*. 폰에서도 한 번 넣어 주세요.

키가 없어도 저장함은 바로 쓸 수 있어요. 다른 사이트에서 본 공고는 + 버튼으로 직접 저장하면 됩니다.
같은 검색은 Worker가 10분 동안 캐시해서 사람인 하루 호출 한도를 아껴요.

## 폰 홈 화면에 추가

- **iPhone (Safari)** — 공유 버튼 → *홈 화면에 추가*
- **Android (Chrome)** — 메뉴(⋮) → *앱 설치* 또는 *홈 화면에 추가*

## 데이터 백업

설정 → **JSON으로 내보내기 / 가져오기** 로 언제든 파일 백업·복원이 가능합니다.
