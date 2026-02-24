# 멀티 에이전트 의견 수집 + 최종 선택 MVP

Node(Express) 백엔드 + React(Vite) 프론트엔드로 구성된 MVP.

## 목표

- 서버에서 Codex CLI 또는 Gemini CLI를 직접 스폰하여 5개 에이전트(`backend`, `frontend`, `devops`, `qa`, `reviewer`) 의견 수집
- SSE로 브라우저 실시간 스트리밍
- 사용자가 채택한 의견만 받아서 최종 결과를 템플릿 형식으로 렌더링

## 프로젝트 구조

- `server/` : Express + TypeScript API
- `web/` : React + Vite + TypeScript UI
- `scripts/dev.mjs` : 루트에서 웹/서버 동시 실행

## 설치

```bash
cd /home/fenrir/01.fenrir/issue-agent
npm install
```

## 실행

```bash
npm run dev
```

- 웹: `http://localhost:5173`
- 서버: `http://localhost:3001`

## CLI 설치 체크

CLI가 없어도 앱은 예외 처리하며 카드에 에러 메시지를 표시한다.

```bash
command -v gemini && echo "gemini installed"
command -v codex && echo "codex installed"
```

또는

```bash
which gemini
which codex
```

### 동작 모드

- 기본값: `gemini`
- `Run` 요청 시 드롭다운에서 `codex` 선택 시 codex 사용
- `gemini` 사용 시 `--output-format stream-json`을 먼저 시도하고, 실패하면 `--output-format json`, 마지막으로 텍스트 모드로 fallback
- `codex`는 `codex exec` 하위명령으로 실행되며, `Run`/`Build` 모두 `--skip-git-repo-check`를 기본 전달해 신뢰 디렉터리 이슈를 우선 회피합니다.

### CLI 실행 로그 확인

- `npm run dev`로 서버를 띄운 터미널(백엔드 프로세스 콘솔)에서 실시간 확인.
- 서버 출력 주요 태그:
  - `[cli-start]` CLI 스폰 시작
  - `[cli-stdout]`, `[cli-stderr]` 스트림 수신 샘플
  - `[cli-done]` 프로세스 종료 요약(종료코드/길이/preview)
  - `[agent-run]` 에이전트별 실행 로그
- 미리보기 길이는 환경변수로 조정 가능:
  - `CLI_LOG_PREVIEW_LEN=300 npm run dev`
- Build 단계는 브라우저 UI에서도 확인 가능:
  - `Build 프로젝트` 실행 후 하단의 `Build 진행 로그`/`Build 결과` 패널에서 `build_delta`/`build_error` 스트림 출력이 실시간 반영됩니다.
  - `stderr` 메시지는 `[stderr] ...` 접두사와 함께 표시되어 신뢰 이슈/권한 오류도 화면에서 확인할 수 있습니다.

## API

### POST `/api/run`

요청:

```json
{
  "prompt": "실행할 프롬프트"
}
```

응답:

```json
{
  "runId": "uuid"
}
```

요청 직후 5개 에이전트 병렬 실행 시작.

### GET `/api/stream/:runId` (SSE)

이벤트:

- `agent_start`: `{ "agentId": "backend" }`
- `agent_delta`: `{ "agentId": "backend", "delta": "..." }`
- `agent_done`: `{ "agentId": "backend", "content": "..." }`
- `agent_error`: `{ "agentId": "backend", "error": "..." }`
- `done`: `{ "runId": "uuid" }`

### POST `/api/finalize`

요청:

```json
{
  "prompt": "원본 입력",
  "selected": [
    { "agentId": "backend", "content": "..." }
  ]
}
```

응답:

```json
{ 
  "final": "결정 요약/근거/리스크/실행 체크리스트/실행 브리프 형식 텍스트",
  "artifact": {
    "id": "uuid",
    "request": "원본 입력",
    "generatedAt": "2026-02-23T12:00:00.000Z",
    "markdown": "server/.sandbox/artifacts/<id>.md",
    "json": "server/.sandbox/artifacts/<id>.json"
  }
}
```

`/api/finalize` 결과는 바로 작업으로 내려갈 수 있도록 7개 파트로 구성되며, 산출물 파일도 같이 생성됩니다.

- 1) 결정 요약
- 2) 근거
- 3) 리스크
- 4) 실행 체크리스트
- 5) 실행 브리프(과업/산출물/완료 기준)
- 6) 실행 완료 기준
- 7) 실행 산출물(자동 생성 파일/산출물 목록)

`artifact` 필드는 생성된 산출물 파일 경로입니다.

### POST `/api/build`

`Finalize`로 만든 최종 텍스트 기반으로 실제 파일을 생성합니다.

요청:

```json
{
  "prompt": "원본 입력",
  "finalText": "최종 합성 텍스트(최종 요약 결과)",
  "selected": [
    { "agentId": "backend", "content": "..." }
  ],
  "tool": "gemini"
}
```

`tool`은 `gemini`(기본) 또는 `codex`입니다.

응답(비동기 시작):

```json
{
  "buildId": "uuid"
}
```

빌드 진행은 SSE로 수신합니다.

### GET `/api/build-stream/:buildId`

이벤트:

- `build_start`: `{ "buildId": "uuid", "output": "..." }`
- `build_delta`: `{ "buildId": "uuid", "delta": "..." }`
- `build_done`: `{ "buildId": "uuid", "build": {...}, "output": "..." }`
- `build_error`: `{ "buildId": "uuid", "error": "...", "output": "..." }`

서버는 아래 경로에 빌드 결과를 저장합니다.

- `server/.sandbox/builds/<id>/` : 실제 생성된 파일
- `server/.sandbox/builds/<id>/build-output.txt` : CLI 원문 응답

빌드 결과를 보고 즉시 실행할 프로젝트로 이동해 바로 `npm i`/실행할 수 있습니다.

## 에러 및 제한 정책

- 동시 실행은 run 단위로 최대 2개(`MAX_CONCURRENT_RUNS` 기본값 2)
- CLI 타임아웃: 120초(기본값)
- 유저 prompt는 쉘 문자열로 전달하지 않음. `spawn` args 배열로 실행
- 에이전트에 대한 시스템 프롬프트에 "쉘 실행/파일 변경 금지"를 고정 삽입

### codex 실행 실패 처리

- `codex`가 설치되지 않은 경우:
  - 카드/빌드 단계 모두 `codex CLI를 실행할 수 없습니다. PATH에 codex가 없습니다.`로 표시되며 진행되지 않습니다.
  - 카드 단계에서는 해당 에이전트가 `error` 상태가 되며, `gemini`로 전환 시 테스트가 가능합니다.
- `Not inside a trusted directory ... --skip-git-repo-check`:
  - 현재는 `--skip-git-repo-check`를 기본 전달하고 있으며, 동일 메시지 반복 시 실행 위치가 `.sandbox` 경로가 맞는지 확인하거나 `server/.sandbox`의 권한을 확인하세요.
