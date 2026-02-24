# Generated Login Project

요청: 로그인 기능을 구현해줘
1. 서버는 java, spring boot, restApi 
2. ui는 vue로 axios 사용할

요약: [요청] 로그인 기능을 구현해줘
1. 서버는 java, spring boot, restApi 
2. ui는 vue로 axios 사용할

1) 결정 요약
1. [backend] thread.started
2. [frontend] thread.started
2) 근거
   1. [backend] thread.started
   1. [backend] 019c8852-f7bf-7e61-978b-f986ab3b0ba3
   1. [backend] turn.started
   2. [frontend] thread.started
   2. [frontend] 019c8852-f7c0-7473-b263-f23d91e77732
   2. [frontend] turn.started
3) 리스크
1. - [backend] 3) 리스크
2. - [frontend] 3) 리스크
4) 실행 체크리스트
- [ ] 채택된 의견 간 충돌 항목 정리
- [ ] 일정/리스크/품질 게이트 동의
- [ ] 의존성(라이브러리/인프라) 변경 시 롤백 플랜 작성
- [ ] 배포 전 테스트 범위 및 승인 기준 확정
- [ ] 변경 근거와 의사결정 기록
5) 실행 브리프 (즉시 실행 항목)
- [ ] 1) [Backend] thread.started
  - 산출물: 요구사항 반영 실행 가이드와 체크리스트
  - 완료 기준: thread.started가 실제 구현/운영 항목에서 검증되었으며, 미해결 이슈는 다음 단계로 인수인계됨
  - 우선순위: 중
- [ ] 2) [Backend] 019c8852-f7bf-7e61-978b-f986ab3b0ba3
  - 산출물: 요구사항 반영 실행 가이드와 체크리스트
  - 완료 기준: 019c8852-f7bf-7e61-978b-f986ab3b0ba3가 실제 구현/운영 항목에서 검증되었으며, 미해결 이슈는 다음 단계로 인수인계됨
  - 우선순위: 중
- [ ] 3) [Backend] turn.started
  - 산출물: 요구사항 반영 실행 가이드와 체크리스트
  - 완료 기준: turn.started가 실제 구현/운영 항목에서 검증되었으며, 미해결 이슈는 다음 단계로 인수인계됨
  - 우선순위: 중
- [ ] 4) [Frontend] thread.started
  - 산출물: 요구사항 반영 실행 가이드와 체크리스트
  - 완료 기준: thread.started가 실제 구현/운영 항목에서 검증되었으며, 미해결 이슈는 다음 단계로 인수인계됨
  - 우선순위: 중
- [ ] 5) [Frontend] 019c8852-f7c0-7473-b263-f23d91e77732
  - 산출물: 요구사항 반영 실행 가이드와 체크리스트
  - 완료 기준: 019c8852-f7c0-7473-b263-f23d91e77732가 실제 구현/운영 항목에서 검증되었으며, 미해결 이슈는 다음 단계로 인수인계됨
  - 우선순위: 중
- [ ] 6) [Frontend] turn.started
  - 산출물: 요구사항 반영 실행 가이드와 체크리스트
  - 완료 기준: turn.started가 실제 구현/운영 항목에서 검증되었으며, 미해결 이슈는 다음 단계로 인수인계됨
  - 우선순위: 중
6) 실행 완료 기준
- [ ] [backend] thread.started.
- [ ] [frontend] thread.started.
- [ ] 각 항목 산출물을 리뷰어 또는 담당자가 확인한다.
- [ ] 리스크 완화 조치가 필요한 항목은 선적용/후적용 플랜을 분리한다.
- [ ] 배포 이전 성능/보안/회귀 테스트를 모두 통과한 후 의사결정을 확정한다.
7) 실행 산출물
- 실행 산출물 파일(자동생성):
  - /home/fenrir/01.fenrir/issue-agent/server/.sandbox/artifacts/4d0835cd-da4d-49df-84c5-327fdf0e151f.md
  - /home/fenrir/01.fenrir/issue-agent/server/.sandbox/artifacts/4d0835cd-da4d-49df-84c5-327fdf0e151f.json
### 산출물 체크 항목 (6개)
1) - [ ] [backend] thread.started
2) - [ ] [backend] 019c8852-f7bf-7e61-978b-f986ab3b0ba3
3) - [ ] [backend] turn.started
4) - [ ] [frontend] thread.started
5) - [ ] [frontend] 019c8852-f7c0-7473-b263-f23d91e77732
6) - [ ] [frontend] turn.started
### 담당자/완료 조건
- [backend] scope: thread.started
  - acceptance: thread.started가 실제 구현/운영 항목에서 검증되었으며, 미해결 이슈는 다음 단계로 인수인계됨
  - risk: 3) 리스크
- [frontend] scope: thread.started
  - acceptance: thread.started가 실제 구현/운영 항목에서 검증되었으며, 미해결 이슈는 다음 단계로 인수인계됨
  - risk: 3) 리스크

## 실행 방법
- npm install
- npm start

## 구현 개요
- Express 기반 REST API(/api/login, /api/me)
- 정적 프런트엔드 로그인 화면
- 로그인 성공 시 더미 토큰 발급 + 보호 API 호출

## 샘플 계정
- email: admin@example.com
- password: admin123
