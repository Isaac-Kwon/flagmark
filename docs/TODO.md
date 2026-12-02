# TODO

필요해지면 하나씩 도입할 후보 목록입니다. 급한 항목은 없습니다. 도입하기 전에 현재 설정에 이미 있는지 먼저
확인하세요(2026-12-02에 대화로만 정리했고, 저장소 설정은 확인하지 않았습니다).

## 개발 도구

### 우선 (실제로 사고가 났던 부분)

- [ ] **세션마다 작업 공간 분리.** 세션마다 별도 clone이나 `npm ci`를 따로 한 worktree를 씁니다.
      같은 폴더와 git 인덱스를 함께 쓰면서 커밋이 섞이고, i18n JSON이 충돌하고, apps/가 삭제된 적이 있습니다.
- [ ] **커밋 전 검사 훅** (lefthook 또는 husky).
  - `samples/` 경로가 커밋에 들어가면 막기
  - 사용자에게 보이는 변경인데 버전이 안 올랐으면 경고
  - `npm run i18n:check` 실행
- [ ] **버전 올리기 자동화.** `package.json`, lockfile, `release-notes.json`(en/ko)을 명령 하나로 맞추는 스크립트를
      만들거나, changesets 방식으로 바꿉니다.

### 리팩토링할 때 (docs/MAINTENANCE.md 참고)

- [ ] **dependency-cruiser.** `packages/*`가 웹 전용·Electron 전용 코드를 가져오지 않는지, 순환 참조가 없는지 CI에서 검사
- [ ] **knip.** 안 쓰는 파일, export, 의존성 찾기
- [ ] **jscpd.** 중복 코드 검사를 CI에 두고 기준치 넘으면 경고
- [ ] **번들 크기 감시** (rollup-plugin-visualizer, size-limit). PWA 다운로드 용량이 늘어나는지 확인

### 분야별

- [ ] **l3build.** `reviewable.sty` 회귀 테스트를 LaTeX 표준 방식으로 정리
- [ ] **Playwright 스크린샷 비교** (`toHaveScreenshot`). 테마 CSS를 리팩토링하기 전에 갖추면 좋음
- [ ] **의존성 보안 점검** (OSV-Scanner, Socket.dev, Dependabot)
- [ ] **i18n Ally** (VS Code 확장). 9개 언어 번역과 빠진 키를 에디터에서 확인

## 검수 도구

- [ ] **Playwright HTML 리포트와 Trace Viewer.** CI 결과물로 올려 두고, 테스트가 실제로 무엇을 눌렀는지 단계별로 보기
- [ ] **컴포넌트 갤러리** (Ladle 또는 Storybook). 테마 × 언어 × 모바일 조합을 한 페이지에서 훑어보기
- [ ] **@axe-core/playwright.** 접근성 검사 (지금 있는 대비 검사 스크립트를 넓히는 방향)
- [ ] **Vitest 커버리지.** 바뀐 줄 중 테스트가 안 닿는 곳 표시
- [ ] **difftastic, GitLens.** diff를 문법 구조로 보기, 줄마다 바뀐 이유 보기 (개인 환경 설정)
- [ ] **AI 리뷰를 1차 필터로** (`/code-review`). 사람 검수를 대신하지는 않음
- [ ] **되돌리기 워크플로.** 배포가 망가졌을 때 버튼 한 번으로 직전 버전으로 돌아가기 (`pages-retain`으로 이전 빌드를 쓸 수 있는지 확인 필요)

## 보류 (혼자 쓰는 도구라 지금은 필요 없음)

혼자 쓰는 동안은 main에 올리면 바로 배포하는 지금 방식으로 충분합니다. 다른 사용자가 생기면 다시 검토합니다.

- [ ] 배포 전 승인 단계 (GitHub Environments의 Required reviewers) 또는 베타 경로(`/pdf-reviewer/next`)
- [ ] 검수 끝난 버전에 태그(`reviewed-x.y.z`)를 붙이고 compare 링크로 다음 검수 범위 보기
- [ ] 배포마다 Actions Job Summary에 버전, 커밋, 테스트 결과, 스크린샷 요약
- [ ] 배포 직후 실제 사이트 smoke test와 실패 알림
- [ ] PR 기반 작업과 미리보기 배포, "확인 방법"이 들어간 PR 템플릿
- [ ] 민감 경로 자동 라벨 (GitHub labeler)
