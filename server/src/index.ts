import express from 'express';
import cors from 'cors';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
const app = express();
const PORT = Number(process.env.PORT || 3001);
const AGENT_TIMEOUT_MS = Number(process.env.AGENT_TIMEOUT_MS || 120000);
const MAX_CONCURRENT_RUNS = Number(process.env.MAX_CONCURRENT_RUNS || 2);
const DEFAULT_AGENT_TOOL = process.env.DEFAULT_AGENT_TOOL || 'gemini';
const CLI_LOG_PREVIEW_LEN = Number(process.env.CLI_LOG_PREVIEW_LEN || 220);
const ARTIFACT_DIR = path.join(process.cwd(), '.sandbox', 'artifacts');
const BUILD_DIR = path.join(process.cwd(), '.sandbox', 'builds');
const AGENT_PLAN_FORMAT = [
    '아래 형식에 맞춰 **요약형**으로만 응답하세요.',
    '',
    '1) 결정 요약',
    '- (최대 3개 bullet, 각 bullet 1문장, 80자 이내)',
    '',
    '2) 근거',
    '- (최대 4개 bullet, 각 bullet 1문장, 90자 이내)',
    '',
    '3) 리스크',
    '- (최대 4개 bullet, 각 bullet 1문장, 90자 이내)',
    '',
    '4) 실행 체크리스트',
    '- (최대 6개 bullet, 각 bullet은 "[] "로 시작, 60자 이내)',
    '',
    '규칙:',
    '- 각 섹션에 실제 구현 관점의 핵심만 남기고 장문은 피하세요.',
    '- 위 4개 섹션 외 텍스트 출력은 최소화.',
    '- 상태 로그(authenticated/unauthenticated/authError 등) 형태의 문자열은 출력하지 마세요.',
].join('\n');
const SPRING_HINT_RE = /spring\s*boot|spring\s*framework|spring/i;
const JAVA_HINT_RE = /\bjava\b/i;
const LOGIN_HINT_RE = /\b로그인\b|signin|sign[-_\s]?in|signup|인증|인가|jwt|token|session|oauth|password|비밀번호/i;
const VUE_HINT_RE = /\bvue\b|\baxios\b|\bvuejs\b/i;
const REACT_HINT_RE = /\breact\b|\bnext\b|\bvite\b|\bjsx\b|\btsx\b/i;
const BUILD_NODE_DEFAULT_FILES = [
  'package.json',
  'README.md',
  'src/server.js',
  'public/index.html',
  'public/app.js',
  'public/styles.css',
];
const BUILD_SPRING_DEFAULT_FILES = [
  'pom.xml',
  'README.md',
  'src/main/java/com/example/demo/DemoApplication.java',
  'src/main/java/com/example/demo/config/WebConfig.java',
  'src/main/java/com/example/demo/controller/AuthController.java',
  'src/main/java/com/example/demo/model/LoginRequest.java',
  'src/main/java/com/example/demo/model/LoginResponse.java',
  'src/main/resources/application.properties',
  'src/main/resources/static/index.html',
  'src/main/resources/static/app.js',
  'src/main/resources/static/styles.css',
];
const baseAgents = [
    {
        id: 'backend',
        label: 'Backend',
        systemPrompt: '역할: 백엔드 아키텍트. API/데이터모델/장애내성/성능, 보안기본값(인증/권한/입력검증/트랜잭션) 관점에서 의견 작성. "쉘 실행/파일 변경 금지" 원칙을 준수하고 실행 계획은 실제 코드 변경 대신 텍스트 제안으로만 제시. ' +
            AGENT_PLAN_FORMAT,
    },
    {
        id: 'frontend',
        label: 'Frontend',
        systemPrompt: '역할: 프론트엔드 설계자. 사용자 경험, 화면 구성, 상태관리, 로딩/에러 처리, 접근성 관점에서 의견 제시. "쉘 실행/파일 변경 금지" 원칙을 엄격히 지키고 실제 명령 실행/파일 수정 지시를 피한다. ' +
            AGENT_PLAN_FORMAT,
    },
    {
        id: 'devops',
        label: 'DevOps',
        systemPrompt: '역할: 데브옵스/운영 관점의 검토자. 배포 전략, 모니터링, 롤백, 비용, 운영 안정성 관점에서 조언. "쉘 실행/파일 변경 금지" 원칙을 준수하고 자동화 제안은 위험도를 함께 표시. ' +
            AGENT_PLAN_FORMAT,
    },
    {
        id: 'qa',
        label: 'QA',
        systemPrompt: '역할: 품질보증 엔지니어. 테스트 전략, 위험 시나리오, 회귀 위험, 수락 기준 기반 검증 항목을 제시. "쉘 실행/파일 변경 금지" 원칙을 지키고 테스트 데이터/환경 전제를 명확히 분리해 설명. ' +
            AGENT_PLAN_FORMAT,
    },
    {
        id: 'reviewer',
        label: 'Reviewer',
        systemPrompt: '역할: 독립 리뷰어. 의사결정의 합리성/완성도/트레이드오프를 점검하며 반대 의견과 보완 대안을 포함해 제시. "쉘 실행/파일 변경 금지" 원칙을 지키고 실행 불가/추가 조건을 분명히 표기. ' +
            AGENT_PLAN_FORMAT,
    },
];
const sandboxDir = path.join(process.cwd(), '.sandbox');
if (!existsSync(sandboxDir)) {
    mkdirSync(sandboxDir, { recursive: true });
}
if (!existsSync(ARTIFACT_DIR)) {
    mkdirSync(ARTIFACT_DIR, { recursive: true });
}
if (!existsSync(BUILD_DIR)) {
    mkdirSync(BUILD_DIR, { recursive: true });
}
const runStates = new Map();
const buildStates = new Map();
let activeRuns = 0;
app.use(cors());
app.use(express.json());
function safeTool(value) {
    return value === 'codex' || value === 'gemini' ? value : DEFAULT_AGENT_TOOL;
}
function buildAgentDefinitions(body) {
    return baseAgents.map(({ id, label, systemPrompt }) => ({
        id,
        label,
        systemPrompt,
        tool: safeTool(body.tools?.[id] || body.tool || DEFAULT_AGENT_TOOL),
    }));
}
function sendSse(runId, event, payload) {
    const state = runStates.get(runId);
    if (!state) {
        return;
    }
    const eventText = `event: ${event}\n` + `data: ${JSON.stringify(payload)}\n\n`;
    for (const client of state.clients) {
        try {
            client.write(eventText);
        }
        catch {
            state.clients.delete(client);
        }
    }
}
function sendBuildSse(buildId, event, payload) {
    const state = buildStates.get(buildId);
    if (!state) {
        return;
    }
    const eventText = `event: ${event}\n` + `data: ${JSON.stringify(payload)}\n\n`;
    for (const client of state.clients) {
        try {
            client.write(eventText);
        }
        catch {
            state.clients.delete(client);
        }
    }
}
function finalizeBuildRun(buildId, state) {
    state.completed = true;
    const output = state.outputParts.join('');
    const finalOutput = output || '빌드가 실행되었지만 출력이 비어 있습니다.';
    sendBuildSse(buildId, 'build_done', { buildId, output: finalOutput, build: state.artifact });
    setTimeout(() => {
        buildStates.delete(buildId);
    }, 1000 * 60 * 30);
}
function failBuildRun(buildId, errorMessage) {
    const state = buildStates.get(buildId);
    if (!state) {
        return;
    }
    state.completed = true;
    state.outputParts.push(`\n[ERROR] ${errorMessage}\n`);
    sendBuildSse(buildId, 'build_error', { buildId, error: errorMessage, output: state.outputParts.join('') });
    setTimeout(() => {
        buildStates.delete(buildId);
    }, 1000 * 60 * 10);
}
function formatDone(runId, state) {
    state.completed = true;
    sendSse(runId, 'done', { runId });
    activeRuns = Math.max(0, activeRuns - 1);
    setTimeout(() => {
        runStates.delete(runId);
    }, 1000 * 60 * 30);
}
function extractTextFromParsedPayload(payload) {
    if (typeof payload === 'string') {
        return payload.trim() ? payload : null;
    }
    if (Array.isArray(payload)) {
        for (const item of payload) {
            const text = extractTextFromParsedPayload(item);
            if (text)
                return text;
        }
        return null;
    }
    if (payload && typeof payload === 'object') {
        const obj = payload;
        const direct = obj.text ||
            obj.content ||
            obj.output ||
            obj.response ||
            obj.delta ||
            obj.message ||
            obj.answer;
        if (typeof direct === 'string' && direct.trim()) {
            return direct;
        }
        if (direct && typeof direct === 'object') {
            const nested = extractTextFromParsedPayload(direct);
            if (nested)
                return nested;
        }
        for (const key of ['parts', 'candidates', 'choices']) {
            const nested = extractTextFromParsedPayload(obj[key]);
            if (nested)
                return nested;
        }
    }
    return null;
}
function normalizeAgentText(raw) {
    const source = (raw || '').trim();
    if (!source)
        return '';
    if (!/^(\{|\[)/.test(source)) {
        return source;
    }
    const parsedCandidates = [];
    const pushParsed = (value) => {
        if (!value)
            return;
        if (typeof value === 'string') {
            if (value.trim()) {
                parsedCandidates.push(value.trim());
            }
            return;
        }
        if (Array.isArray(value)) {
            for (const item of value) {
                const text = extractTextFromParsedPayload(item);
                if (text) {
                    parsedCandidates.push(text.trim());
                }
                else {
                    pushParsed(item);
                }
            }
            return;
        }
        const text = extractTextFromParsedPayload(value);
        if (text) {
            parsedCandidates.push(text.trim());
            return;
        }
        if (value && typeof value === 'object') {
            for (const nested of Object.values(value)) {
                const nestedText = extractTextFromParsedPayload(nested);
                if (nestedText) {
                    parsedCandidates.push(nestedText.trim());
                }
                else {
                    pushParsed(nested);
                }
            }
        }
    };
    try {
        const parsed = JSON.parse(source);
        pushParsed(parsed);
    }
    catch {
        for (const rawLine of source.split('\n')) {
            const line = rawLine.trim();
            if (!line)
                continue;
            try {
                const parsedLine = JSON.parse(line);
                pushParsed(parsedLine);
            }
            catch {
                parsedCandidates.push(line);
            }
        }
    }
    const uniq = Array.from(new Map(parsedCandidates.map((line) => [line.replace(/\s+/g, ' ').trim(), line])).values());
    if (uniq.length) {
        return Array.from(uniq).join('\n');
    }
    return source;
}
function selectSummaryLine(raw, fallback = '핵심 내용 미확정') {
    const text = normalizeAgentText(raw).trim();
    const lines = text
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
    for (const line of lines) {
        if (line.length > 3) {
            return line.length > 130 ? `${line.slice(0, 130)}...` : line;
        }
    }
    return fallback;
}
function buildPlanSection(lines) {
    return lines.filter(Boolean).join('\n');
}
function toPlainTextForFinalize(selected) {
    const safeSelected = selected
        .filter((item) => item?.agentId && item?.content?.trim())
        .map((item) => ({
        agentId: item.agentId,
        content: sanitizeConstraintText(normalizeAgentText(item.content)),
        keyPoint: selectSummaryLine(sanitizeConstraintText(item.content)),
    }));
    if (safeSelected.length === 0) {
        return buildPlanSection([
            '1) 결정 요약',
            '   - 선택된 의견이 없어 최종 결정을 생성하지 못했습니다.',
            '',
            '2) 근거',
            '   - 먼저 채택 항목을 선택해 주세요.',
            '',
            '3) 리스크',
            '   - 사용자 요구사항에 대한 선택이 없어 리스크 분석을 진행하지 못했습니다.',
            '',
            '4) 실행 체크리스트',
            '   - [ ] 의견 채택 항목 재선택',
        ]);
    }
    const firstLines = safeSelected.map(({ agentId, keyPoint }, idx) => `${idx + 1}. [${agentId}] ${keyPoint}`);
    const evidence = safeSelected.flatMap(({ agentId, content }, idx) => {
        const normalized = content
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
            .slice(0, 3)
            .map((line) => `   ${idx + 1}.${agentId ? ` [${agentId}]` : ''} ${line}`);
        return normalized;
    });
    const riskCandidates = safeSelected.flatMap(({ content, agentId }) => {
        const lines = content.split('\n').map((line) => line.trim());
        const picked = lines.filter((line) => /(리스크|주의|제약|한계|의존|문제|우려|경고|제한|한정|불확실|회귀)/i.test(line));
        if (picked.length > 0) {
            return picked.slice(0, 2).map((line) => `- [${agentId}] ${line}`);
        }
        return [`- [${agentId}] 실행 우선순위·의존성·롤백 기준을 체크해야 합니다.`];
    });
    const risks = Array.from(new Set(riskCandidates.filter(Boolean)));
    const executionBrief = buildExecutionBrief(safeSelected);
    const executionCriteria = buildExecutionCriteria(safeSelected);
    return buildPlanSection([
        '1) 결정 요약',
        ...firstLines,
        '',
        '2) 근거',
        ...evidence,
        '',
        '3) 리스크',
        ...risks.map((line, idx) => `${idx + 1}. ${line}`),
        '',
        '4) 실행 체크리스트',
        '- [ ] 채택된 의견 간 충돌 항목 정리',
        '- [ ] 일정/리스크/품질 게이트 동의',
        '- [ ] 의존성(라이브러리/인프라) 변경 시 롤백 플랜 작성',
        '- [ ] 배포 전 테스트 범위 및 승인 기준 확정',
        '- [ ] 변경 근거와 의사결정 기록',
        '',
        '5) 실행 브리프 (즉시 실행 항목)',
        ...executionBrief,
        '',
        '6) 실행 완료 기준',
        ...executionCriteria,
    ]);
}
function extractChecklistLines(raw, headers) {
    const text = normalizeAgentText(raw);
    const lines = text
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
    let inTarget = false;
    const collected = [];
    for (const line of lines) {
        const sectionHeader = line.match(/^(?:##?\s*)?(?:\d+\)\s*)?(결정 요약|근거|리스크|실행 체크리스트|체크리스트)\b/i);
        if (sectionHeader) {
            const title = sectionHeader[1].toLowerCase();
            inTarget = headers.some((header) => header.toLowerCase() === title);
            continue;
        }
        const nextSection = /^(?:##?\s*)?(?:\d+\)\s*)?(?!(?:-|\*|\[)).+/i.test(line);
        if (inTarget && nextSection && /(결정 요약|근거|리스크|체크리스트|실행 체크리스트)/i.test(line)) {
            inTarget = false;
            continue;
        }
        if (!inTarget)
            continue;
        if (!line)
            continue;
        if (!/^[-*+]/.test(line))
            continue;
        const normalized = line
            .replace(/^[\-*+]\s*/, '')
            .replace(/^\[\s*[xX\s]\]\s*/, '')
            .replace(/^[·•]\s*/, '')
            .trim();
        if (normalized) {
            collected.push(normalized);
        }
    }
    if (collected.length > 0)
        return collected;
    const fallback = lines.filter((line) => !line.startsWith('#') && !line.match(/^\d\)|\d+\)|\d+\)\s/));
    return fallback.slice(0, 3).map((line) => line.replace(/^\-+\s*/, '').trim()).filter(Boolean);
}
function cleanPlanLine(line) {
    return (line || '')
        .replace(/^\s*[-*+]\s*/, '')
        .replace(/^\[\s*[xX\s]\]\s*/, '')
        .replace(/^\d+\)\s*/, '')
        .trim();
}
function buildExecutionBrief(selected) {
    const brief = [];
    const labels = {
        backend: 'Backend',
        frontend: 'Frontend',
        devops: 'DevOps',
        qa: 'QA',
        reviewer: 'Reviewer',
    };
    const checklistCandidates = selected.flatMap(({ agentId, content, keyPoint }) => {
        const list = extractChecklistLines(content, ['실행 체크리스트', '체크리스트']);
        return (list.length > 0 ? list : [keyPoint, '핵심 근거 항목 반영', '변경 범위 재점검']).map((item) => ({
            agentId,
            text: cleanPlanLine(item),
        }));
    });
    const unique = new Map();
    for (const item of checklistCandidates.slice(0, 12)) {
        const key = `${item.agentId}|${item.text}`;
        if (!unique.has(key)) {
            unique.set(key, item);
        }
    }
    const entries = Array.from(unique.values());
    if (entries.length === 0) {
        return ['- [ ] [공통] 채택 항목의 실행 전략을 수립하고 작업 단위를 재정의한다.'];
    }
    const bullets = [];
    let idx = 1;
    for (const entry of entries.slice(0, 10)) {
        const owner = labels[entry.agentId] || 'Common';
        const base = `- [ ] ${idx}) [${owner}] ${entry.text || '핵심 항목 반영'}`;
        const deliverable = inferDeliverable(entry.text || '', entry.agentId);
        const acceptance = inferAcceptance(entry.text || '', entry.agentId);
        bullets.push(base);
        bullets.push(`  - 산출물: ${deliverable}`);
        bullets.push(`  - 완료 기준: ${acceptance}`);
        bullets.push(`  - 우선순위: 중`);
        idx += 1;
    }
    return bullets;
}
function buildExecutionCriteria(selected) {
    const criteria = selected.map(({ agentId, content, keyPoint }) => {
        const evidence = cleanPlanLine(keyPoint || '');
        return `- [ ] [${agentId}] ${evidence || '핵심 제안 반영 여부 점검'}.`;
    });
    const fallback = [
        '- [ ] 각 항목 산출물을 리뷰어 또는 담당자가 확인한다.',
        '- [ ] 리스크 완화 조치가 필요한 항목은 선적용/후적용 플랜을 분리한다.',
        '- [ ] 배포 이전 성능/보안/회귀 테스트를 모두 통과한 후 의사결정을 확정한다.',
    ];
    return [...criteria, ...fallback].slice(0, 10);
}
function inferDeliverable(text, agentId) {
    if (!text)
        return `${agentId} 관점의 변경 사항 반영 문서/설정 업데이트`;
    if (/(api|endpoint|route|schema|token|jwt|refresh|쿠키|권한|인증|인가|세션|DB|테이블|마이그레이션)/i.test(text)) {
        return '설계 문서 업데이트 + API/데이터 모델/미들웨어 반영';
    }
    if (/(화면|UI|UX|컴포넌트|폼|버튼|라우팅|상태|store|reducer|테스트|접근성)/i.test(text)) {
        return '화면/상태 구조 조정 및 테스트 시나리오 갱신';
    }
    if (/(배포|모니터링|로깅|CI|CD|회귀|롤백|카나리|블루|그린|인프라)/i.test(text)) {
        return '배포/운영 가이드 및 자동화 파이프라인 산출물';
    }
    if (/(테스트|검증|QA|시나리오|케이스|커버|품질|리그레션)/i.test(text)) {
        return '테스트 시나리오 문서 + 수동/자동 검증 체크리스트';
    }
    if (agentId === 'reviewer') {
        return '의사결정 근거/변경 제약사항 정리 문서';
    }
    return '요구사항 반영 실행 가이드와 체크리스트';
}
function inferAcceptance(text, agentId) {
    const base = cleanPlanLine(text);
    if (!base) {
        return `${agentId} 제안 내용이 산출물에 반영되고 리뷰 확인까지 완료됨`;
    }
    return `${base}가 실제 구현/운영 항목에서 검증되었으며, 미해결 이슈는 다음 단계로 인수인계됨`;
}
function safeNormalizeText(raw) {
    return normalizeAgentText(raw || '').replace(/\s+/g, ' ').trim();
}
function buildFinalArtifact(selected, request) {
    const id = randomUUID();
    const ownerPoints = selected.map((item) => {
        const lines = normalizeAgentText(item.content).split('\n').map((line) => line.trim()).filter(Boolean);
        const scope = safeNormalizeText(item.keyPoint || lines[0] || '') || `${item.agentId} 의견 기반 작업 포인트`;
        const riskLine = lines.find((line) => /(리스크|주의|제약|한계|의존|문제|우려|경고)/i.test(line));
        return {
            agentId: item.agentId,
            keyPoint: safeNormalizeText(item.keyPoint || lines[0] || '핵심 의견 반영'),
            scope,
            output: inferDeliverable(scope, item.agentId),
            acceptance: inferAcceptance(scope, item.agentId),
            risk: safeNormalizeText(riskLine || '의존성/회귀/운영 임계치 확인 필요'),
        };
    });
    const taskLines = [];
    for (const item of selected) {
        const checklist = extractChecklistLines(item.content, ['실행 체크리스트', '체크리스트']);
        const planItems = checklist.length ? checklist : [item.keyPoint || '작업 반영'];
        for (const task of planItems.slice(0, 3)) {
            taskLines.push(`- [ ] [${item.agentId}] ${cleanPlanLine(task)}`);
            taskLines.push(`  - 산출물: ${inferDeliverable(task, item.agentId)}`);
            taskLines.push(`  - 완료 조건: ${inferAcceptance(task, item.agentId)}`);
            taskLines.push(`  - 우선순위: 중`);
        }
    }
    if (taskLines.length === 0) {
        taskLines.push('- [ ] 채택된 의견이 적어 작업 산출물을 생성할 수 없습니다.');
        taskLines.push('  - 산출물: 최종 채택 의견을 다시 선택하고 재실행 필요');
    }
    const finalText = toPlainTextForFinalize(selected);
    const timestamp = new Date().toISOString();
    const markdown = buildPlanSection([
        '# 실행 산출물',
        '',
        `요청: ${request || '(요청 텍스트 없음)'}`,
        `생성일: ${timestamp}`,
        `작업 수: ${taskLines.filter((line) => line.startsWith('- [ ]')).length}`,
        '',
        '## 작업 패키지',
        ...taskLines,
        '',
        '## 최종 합성 결과',
        finalText,
    ]);
    const response = {
        id,
        request: request || '(요청 텍스트 없음)',
        generatedAt: timestamp,
        ownerPoints,
        tasks: taskLines.filter((line) => line.startsWith('- [ ]')),
        rawMarkdownPath: path.join(ARTIFACT_DIR, `${id}.md`),
        rawJsonPath: path.join(ARTIFACT_DIR, `${id}.json`),
    };
    writeFileSync(response.rawMarkdownPath, markdown, 'utf8');
    writeFileSync(response.rawJsonPath, JSON.stringify(response, null, 2), 'utf8');
    return response;
}
function summarizeArtifactForResponse(artifact, finalText) {
    const ownerSummary = artifact.ownerPoints
        .map((item) => `- [${item.agentId}] scope: ${item.scope}\n  - acceptance: ${item.acceptance}\n  - risk: ${item.risk}`)
        .join('\n');
    return buildPlanSection([
        finalText,
        '',
        '7) 실행 산출물',
        '- 실행 산출물 파일(자동생성):',
        `  - ${artifact.rawMarkdownPath}`,
        `  - ${artifact.rawJsonPath}`,
        '',
        `### 산출물 체크 항목 (${artifact.tasks.length}개)`,
        ...artifact.tasks.map((task, idx) => `${idx + 1}) ${task}`),
        '',
        '### 담당자/완료 조건',
        ownerSummary,
    ]);
}
function sanitizeConstraintText(raw) {
    return (raw || '')
        .replace(/\b(thread\.started|turn\.started|item\.completed|item\.)[^\n]*/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
}
function detectBuildConstraints(prompt, finalText) {
    const merged = sanitizeConstraintText(`${prompt || ''}\n${finalText || ''}`).toLowerCase();
    const backend = SPRING_HINT_RE.test(merged) || JAVA_HINT_RE.test(merged) ? 'spring' : 'node';
    const frontend = VUE_HINT_RE.test(merged) ? 'vue' : REACT_HINT_RE.test(merged) ? 'react' : 'node';
    const useAxios = /axios/i.test(merged);
    const requireLogin = LOGIN_HINT_RE.test(merged);
    return { backend, frontend, useAxios, requireLogin };
}
function buildProjectPromptBody(prompt, finalText, selected) {
    const cleanPrompt = sanitizeConstraintText(prompt);
    const cleanFinalText = sanitizeConstraintText(finalText);
    const constraints = detectBuildConstraints(prompt, finalText);
    const requirementHints = [
        `요청 스택 가이드: backend=${constraints.backend}, frontend=${constraints.frontend}, axios=${constraints.useAxios}, login=${constraints.requireLogin}`,
        constraints.backend === 'spring'
            ? '스택 우선순위: Spring Boot 백엔드로 구현하고, 가능하면 Java/Spring 패턴으로 REST API 및 DTO 구성.'
            : '스택 우선순위: Node.js/Express로 구현.',
        constraints.frontend === 'vue'
            ? '프론트는 Vue.js 기반으로 화면을 구성하고 axios를 통한 API 호출을 사용.'
            : constraints.frontend === 'react'
                ? '프론트는 React 기반으로 화면을 구성.'
                : '프론트 요구사항이 명시되지 않은 경우, 최소 정적 화면을 생성.',
        constraints.requireLogin
            ? '로그인/인증 계열 요구사항이 있어 /api/login 및 /api/me를 포함해 동작 데모를 구성.'
            : '요청된 핵심 기능 중심으로 최소 동작 API를 구성.',
    ];
    const basePrompt = cleanPrompt || '(요청 텍스트 없음)';
    const selectedSummary = selected
        .map((item, idx) => `${idx + 1}. [${item.agentId}] ${selectSummaryLine(item.content)}`)
        .join('\n');
    const selectedDetails = selected
        .map((item, idx) => {
        const detail = item.content?.trim() ? item.content.trim() : '(빈 내용)';
        return `${idx + 1}. [${item.agentId}] 핵심: ${selectSummaryLine(detail)}\n${detail}`;
    })
        .join('\n\n');
    const content = cleanFinalText?.trim() ? cleanFinalText : '선택된 의견 기반의 최종 플랜이 비어 있습니다.';
    return [
        '역할: 실무 구현자.',
        '사용자 최종 플랜을 읽고 현재 빌드 디렉토리에서 실제 동작 가능한 프로젝트를 구현해라.',
        '작업은 현재 작업 디렉토리(`.`)와 그 하위 경로만 허용한다. 상위 경로/절대경로 생성은 금지한다.',
        '요청한 기능을 동작 가능한 코드로 구현한다. 빈 답변, 데모 텍스트 요약만 남기기 금지.',
        '요청은 선택한 스택 기준으로 핵심 진입 파일을 실체 구현한다.',
        '필요 시 src/, public/, scripts/, config/ 등 하위 폴더와 추가 파일도 생성하되 경로 제한은 유지한다.',
        '작업은 코드로 직접 반영하고, 마지막에 “구현 완료” 한 줄 요약을 남겨도 좋다.',
        '',
        `요청: ${basePrompt}`,
        '',
        ...requirementHints,
        '',
        '채택된 의견 요약:',
        selectedSummary || '(채택 항목 없음)',
        '',
        '채택된 의견 상세:',
        selectedDetails || '(채택 상세 없음)',
        '',
        '최종 플랜:',
        content,
        '',
        '반드시 JSON 형식으로만 출력해줘. 문장 설명은 금지한다.',
        '{',
        '  "summary": "요약 한 줄",',
        '  "files": [',
        '    { "path": "src/main/java/.. 또는 src/main/resources/static/.. 또는 src/server.js", "content": "파일 내용", "rationale": "근거" }',
        '  ],',
        '  "notes": ["실행/검증 메모"],',
        '  "warnings": ["주의/제약"],',
        '}',
        '주의: 파일 경로는 상대경로, 동일 디렉토리 내 생성만 허용. shell 실행/파일 삭제/권한 변경 지시 금지.',
        '요청된 기능을 실제 동작하는 코드로 구현할 수 있도록 최소 파일 집합을 구성한다. (예: login 화면 + API + 실행 진입점)',
    ].join('\n');
}
function extractJsonObjectBlob(raw) {
    const fenced = raw.match(/```json\s*([\s\S]*?)```/i);
    if (fenced && fenced[1]) {
        return fenced[1].trim();
    }
    const start = raw.indexOf('{');
    if (start < 0)
        return null;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < raw.length; i += 1) {
        const char = raw[i];
        if (inString) {
            if (escaped) {
                escaped = false;
                continue;
            }
            if (char === '\\') {
                escaped = true;
                continue;
            }
            if (char === '"') {
                inString = false;
            }
            continue;
        }
        if (char === '"') {
            inString = true;
            continue;
        }
        if (char === '{') {
            depth += 1;
            continue;
        }
        if (char === '}') {
            depth -= 1;
            if (depth === 0) {
                return raw.slice(start, i + 1).trim();
            }
        }
    }
    return null;
}
function parseBuildOutput(raw) {
    const safeText = (raw || '').trim();
    if (!safeText) {
        return {
            summary: 'LLM 응답이 비어 있습니다.',
            files: [{ path: 'notes.md', content: '', rationale: 'LLM 응답 없음' }],
            notes: ['LLM 응답이 비었습니다.'],
            warnings: ['응답에서 파일 생성 정보가 없어 기본 노트 파일을 저장했습니다.'],
        };
    }
    const tryCandidates = [safeText];
    const maybeJsonBlob = extractJsonObjectBlob(safeText);
    if (maybeJsonBlob && maybeJsonBlob !== safeText) {
        tryCandidates.push(maybeJsonBlob);
    }
    for (const line of safeText.split('\n')) {
        const trimmed = line.trim();
        if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
            tryCandidates.push(trimmed);
        }
    }
    const streamTextParts = [];
    for (const candidate of tryCandidates) {
        try {
            const parsed = JSON.parse(candidate);
            if (parsed && typeof parsed === 'object') {
                const fromPayload = extractTextFromParsedPayload(parsed);
                if (fromPayload) {
                    streamTextParts.push(fromPayload);
                }
                if (Array.isArray(parsed)) {
                    const files = parsed
                        .map((entry) => {
                        if (!entry || typeof entry !== 'object')
                            return null;
                        const item = entry;
                        if (typeof item.path === 'string' && typeof item.content === 'string') {
                            return { path: item.path, content: item.content, rationale: typeof item.rationale === 'string' ? item.rationale : '' };
                        }
                        return null;
                    })
                        .filter((item) => item !== null);
                    return { summary: 'Generated from array schema', files, notes: [], warnings: [] };
                }
                const obj = parsed;
                const rawFiles = Array.isArray(obj.files) ? obj.files : [];
                const files = rawFiles
                    .map((entry) => {
                    if (!entry || typeof entry !== 'object')
                        return null;
                    const item = entry;
                    if (typeof item.path === 'string' && typeof item.content === 'string') {
                        return {
                            path: item.path,
                            content: item.content,
                            rationale: typeof item.rationale === 'string' ? item.rationale : '',
                        };
                    }
                    return null;
                })
                    .filter((entry) => entry !== null);
                const notes = Array.isArray(obj.notes)
                    ? obj.notes.filter((item) => typeof item === 'string')
                    : [];
                const warnings = Array.isArray(obj.warnings)
                    ? obj.warnings.filter((item) => typeof item === 'string')
                    : [];
                const summary = typeof obj.summary === 'string' ? obj.summary : '요약 없음';
                return { summary, files, notes, warnings };
            }
        }
        catch {
            // try next candidate
        }
    }
    const reconstructed = streamTextParts.join('').trim();
    if (reconstructed) {
        try {
            const rebuilt = JSON.parse(extractJsonObjectBlob(reconstructed) || reconstructed);
            if (rebuilt && typeof rebuilt === 'object' && !Array.isArray(rebuilt)) {
                const obj = rebuilt;
                if (Array.isArray(obj.files)) {
                    const files = obj.files
                        .map((entry) => {
                        if (!entry || typeof entry !== 'object')
                            return null;
                        const item = entry;
                        if (typeof item.path === 'string' && typeof item.content === 'string') {
                            return {
                                path: item.path,
                                content: item.content,
                                rationale: typeof item.rationale === 'string' ? item.rationale : '',
                            };
                        }
                        return null;
                    })
                        .filter((entry) => entry !== null);
                    const notes = Array.isArray(obj.notes)
                        ? obj.notes.filter((item) => typeof item === 'string')
                        : [];
                    const warnings = Array.isArray(obj.warnings)
                        ? obj.warnings.filter((item) => typeof item === 'string')
                        : [];
                    const summary = typeof obj.summary === 'string' ? obj.summary : reconstructed.substring(0, 80);
                    return { summary, files, notes, warnings };
                }
            }
        }
        catch {
            // ignore
        }
    }
    return {
        summary: '텍스트 응답은 파일 응답으로 처리했습니다.',
        files: [{ path: 'notes.md', content: safeText, rationale: '텍스트 응답 보존' }],
        notes: ['응답을 구조화 데이터로 자동 파싱하지 못해 원문을 notes.md로 보존했습니다.'],
        warnings: ['LLM 응답 형식이 JSON 블록이 아니었거나 파싱이 되지 않았습니다. 디스크 파일 결과를 우선 반영합니다.'],
    };
}
function collectBuildFilesFromDisk(buildDir) {
    const exclude = new Set(['.git', 'node_modules', '.sandbox', 'artifacts']);
    const files = [];
    const walk = (dir, rel = '') => {
        const entries = readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
            if (entry.name.startsWith('.')) {
                continue;
            }
            if (entry.isDirectory()) {
                if (exclude.has(entry.name)) {
                    continue;
                }
                walk(path.join(dir, entry.name), `${rel}${entry.name}/`);
                continue;
            }
            const relativePath = `${rel}${entry.name}`;
            if (!entry.isFile() || relativePath === 'build-output.txt') {
                continue;
            }
            try {
                const absolutePath = path.join(dir, entry.name);
                const content = readFileSync(absolutePath, 'utf8');
                files.push({ path: relativePath.replace(/\\/g, '/'), content, rationale: 'LLM 생성 파일' });
            }
            catch {
                // 바이너리는 건너뛴다
            }
        }
    };
    walk(buildDir, '');
    return files;
}
function sanitizeBuildFilePath(rawPath) {
    const normalized = path.normalize((rawPath || '').replace(/\\/g, '/').trim());
    const withoutDotPrefix = normalized.replace(/^\.\/+/, '');
    const segments = withoutDotPrefix.split('/').filter(Boolean);
    if (segments.length === 0) {
        throw new Error('빈 파일 경로');
    }
    if (path.isAbsolute(withoutDotPrefix) || withoutDotPrefix.includes(':')) {
        throw new Error(`허용되지 않는 경로: ${rawPath}`);
    }
    if (segments.includes('..')) {
        throw new Error(`상위 경로 접근 금지: ${rawPath}`);
    }
    const safe = segments.join('/').replace(/\/+/g, '/');
    if (!safe || safe.startsWith('/') || safe.includes(':')) {
        throw new Error(`허용되지 않는 경로: ${rawPath}`);
    }
    return safe;
}
function ensureBuildDirectory(buildId) {
    const dir = path.join(BUILD_DIR, buildId);
    if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
    }
    return dir;
}
function buildFilePath(buildDir, relativePath) {
    const safeRelative = sanitizeBuildFilePath(relativePath);
    const absolute = path.join(buildDir, safeRelative);
    const resolved = path.resolve(absolute);
    const root = path.resolve(buildDir);
    if (!resolved.startsWith(`${root}${path.sep}`) && resolved !== root) {
        throw new Error(`경로 위반: ${relativePath}`);
    }
    return { absolute: resolved, relative: safeRelative };
}
function fillBuildFileContent(relativePath, content) {
    const trimmed = (content || '').trim();
    if (trimmed) {
        return content;
    }
    const extension = path.extname(relativePath).toLowerCase();
    if (['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].includes(extension)) {
        return `// ${relativePath} created by build fallback\nconsole.log('generated file');\n`;
    }
    if (['.json'].includes(extension)) {
        return '{\n  "generated": true\n}\n';
    }
    if (['.md', '.mdx', '.txt', ''].includes(extension)) {
        return `# ${relativePath}\n\nLLM 응답이 비어 있어 fallback 템플릿으로 생성했습니다.\n`;
    }
    return `${relativePath} generated by fallback.\n`;
}
function getRunCommands(constraints) {
    if (constraints.backend === 'spring') {
        return ['mvn spring-boot:run'];
    }
    return ['npm install && npm start'];
}
function getRunCommandLabel(constraints) {
    return constraints.backend === 'spring' ? 'mvn spring-boot:run' : 'npm install && npm start';
}
function getRequiredCoreFiles(constraints) {
    return constraints.backend === 'spring' ? BUILD_SPRING_DEFAULT_FILES : BUILD_NODE_DEFAULT_FILES;
}
function isLoginOrAuthRequest(prompt, finalText) {
    const merged = sanitizeConstraintText(`${prompt || ''}\n${finalText || ''}`).toLowerCase();
    return LOGIN_HINT_RE.test(merged);
}

function buildSpringGenericTemplate(buildId, prompt, finalText) {
    return [
        {
            path: 'pom.xml',
            content: `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">
  <modelVersion>4.0.0</modelVersion>
  <parent>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-parent</artifactId>
    <version>3.4.0</version>
    <relativePath/>
  </parent>
  <groupId>com.example</groupId>
  <artifactId>generated-${buildId}</artifactId>
  <version>0.0.1-SNAPSHOT</version>
  <name>generated-${buildId}</name>
  <properties>
    <java.version>17</java.version>
    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
  </properties>
  <dependencies>
    <dependency>
      <groupId>org.springframework.boot</groupId>
      <artifactId>spring-boot-starter-web</artifactId>
    </dependency>
  </dependencies>
  <build>
    <plugins>
      <plugin>
        <groupId>org.springframework.boot</groupId>
        <artifactId>spring-boot-maven-plugin</artifactId>
      </plugin>
    </plugins>
  </build>
</project>\n`,
            rationale: 'Spring Boot 기본 프로젝트 템플릿',
        },
        {
            path: 'README.md',
            content: `# Generated Spring Project\n\n요청: ${prompt || '(요청 텍스트 없음)'}\n\n요약: ${finalText || '요약 없음'}\n\n## 실행\n- mvn -q spring-boot:run\n- 또는 mvn spring-boot:run\n\n## 엔드포인트\n- GET /api/health\n`,
            rationale: '실행 가이드',
        },
        {
            path: 'src/main/java/com/example/demo/DemoApplication.java',
            content: `package com.example.demo;\n\nimport org.springframework.boot.SpringApplication;\nimport org.springframework.boot.autoconfigure.SpringBootApplication;\n\n@SpringBootApplication\npublic class DemoApplication {\n  public static void main(String[] args) {\n    SpringApplication.run(DemoApplication.class, args);\n  }\n}\n`,
            rationale: 'SpringBoot 시작 클래스',
        },
        {
            path: 'src/main/java/com/example/demo/config/WebConfig.java',
            content: `package com.example.demo.config;\n\nimport org.springframework.context.annotation.Bean;\nimport org.springframework.context.annotation.Configuration;\nimport org.springframework.web.servlet.config.annotation.CorsRegistry;\nimport org.springframework.web.servlet.config.annotation.WebMvcConfigurer;\n\n@Configuration\npublic class WebConfig {\n  @Bean\n  public WebMvcConfigurer corsConfig() {\n    return new WebMvcConfigurer() {\n      @Override\n      public void addCorsMappings(CorsRegistry registry) {\n        registry.addMapping("/**").allowedOrigins("*").allowedMethods("GET", "POST", "PUT", "DELETE", "OPTIONS");\n      }\n    };\n  }\n}\n`,
            rationale: '기본 CORS 설정',
        },
        {
            path: 'src/main/java/com/example/demo/controller/AuthController.java',
            content: `package com.example.demo.controller;\n\nimport java.util.List;\nimport java.util.Map;\n\nimport org.springframework.http.ResponseEntity;\nimport org.springframework.web.bind.annotation.GetMapping;\nimport org.springframework.web.bind.annotation.RequestMapping;\nimport org.springframework.web.bind.annotation.RestController;\n\n@RestController\n@RequestMapping\npublic class AuthController {\n  @GetMapping("/api/health")\n  public ResponseEntity<Map<String, Object>> health() {\n    return ResponseEntity.ok(Map.of("ok", true, "service", "spring-demo", "time", java.time.Instant.now().toString(), "message", "hello"));\n  }\n\n  @GetMapping("/api/items")\n  public ResponseEntity<Map<String, Object>> items() {\n    return ResponseEntity.ok(Map.of("ok", true, "data", List.of(\n      Map.of("id", 1, "title", "샘플 항목1"),\n      Map.of("id", 2, "title", "샘플 항목2")\n    )));\n  }\n}\n`,
            rationale: '기본 API 샘플',
        },
        {
            path: 'src/main/resources/application.properties',
            content: 'server.port=3001\nspring.application.name=generated-app\n',
            rationale: '실행 환경 설정',
        },
    ];
}

function buildSpringVueLoginTemplate(buildId, prompt, finalText) {
    return [
        ...buildSpringGenericTemplate(buildId, prompt, finalText),
        {
            path: 'src/main/java/com/example/demo/controller/AuthController.java',
            content: `package com.example.demo.controller;\n\nimport com.example.demo.model.LoginRequest;\nimport com.example.demo.model.LoginResponse;\nimport java.util.Map;\nimport org.springframework.http.ResponseEntity;\nimport org.springframework.web.bind.annotation.GetMapping;\nimport org.springframework.web.bind.annotation.PostMapping;\nimport org.springframework.web.bind.annotation.RequestBody;\nimport org.springframework.web.bind.annotation.RequestHeader;\nimport org.springframework.web.bind.annotation.RestController;\n\n@RestController\npublic class AuthController {\n  @GetMapping("/api/health")\n  public ResponseEntity<Map<String, Object>> health() {\n    return ResponseEntity.ok(Map.of("ok", true, "service", "spring-login-demo", "time", java.time.Instant.now().toString()));\n  }\n\n  @PostMapping("/api/login")\n  public ResponseEntity<Object> login(@RequestBody LoginRequest req) {\n    if ("admin@example.com".equals(req.email()) && "admin123".equals(req.password())) {\n      return ResponseEntity.ok(new LoginResponse("dummy-token", "admin@example.com", "관리자"));\n    }\n    return ResponseEntity.status(401).body(Map.of("ok", false, "message", "인증 실패"));\n  }\n\n  @GetMapping("/api/me")\n  public ResponseEntity<Object> me(@RequestHeader(value = "Authorization", required = false) String auth) {\n    if (auth != null && auth.startsWith("Bearer ") && "dummy-token".equals(auth.substring(7))) {\n      return ResponseEntity.ok(Map.of("ok", true, "user", Map.of("email", "admin@example.com", "name", "관리자")));\n    }\n    return ResponseEntity.status(401).body(Map.of("ok", false, "message", "유효하지 않은 토큰"));\n  }\n}\n`,
            rationale: '로그인 API',
        },
        {
            path: 'src/main/java/com/example/demo/model/LoginRequest.java',
            content: `package com.example.demo.model;\n\npublic record LoginRequest(String email, String password) {\n}\n`,
            rationale: '요청 DTO',
        },
        {
            path: 'src/main/java/com/example/demo/model/LoginResponse.java',
            content: `package com.example.demo.model;\n\npublic record LoginResponse(String token, String email, String name) {\n}\n`,
            rationale: '응답 DTO',
        },
        {
            path: 'src/main/resources/static/index.html',
            content: `<!doctype html>\n<html lang="ko">\n  <head>\n    <meta charset="UTF-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n    <title>Spring Login Demo</title>\n    <script src="https://unpkg.com/vue@3/dist/vue.global.prod.js"></script>\n    <script src="https://cdn.jsdelivr.net/npm/axios@1.7.2/dist/axios.min.js"></script>\n    <link rel="stylesheet" href="styles.css" />\n  </head>\n  <body>\n    <div id="app"></div>\n    <script src="app.js"></script>\n  </body>\n</html>\n`,
            rationale: 'Vue 프런트엔드 루트',
        },
        {
            path: 'src/main/resources/static/app.js',
            content: "const { createApp, reactive } = Vue;\n\n" +
                "createApp({\n" +
                "  setup() {\n" +
                "    const state = reactive({\n" +
                "      email: 'admin@example.com',\n" +
                "      password: 'admin123',\n" +
                "      token: localStorage.getItem('token') || '',\n" +
                "      message: '미로그인',\n" +
                "      result: '',\n" +
                "    });\n\n" +
                "    const login = async () => {\n" +
                "      try {\n" +
                "        const { data } = await axios.post('/api/login', {\n" +
                "          email: state.email,\n" +
                "          password: state.password,\n" +
                "        });\n" +
                "        state.token = data.token || '';\n" +
                "        localStorage.setItem('token', state.token);\n" +
                "        state.message = '로그인 성공';\n" +
                "        state.result = JSON.stringify(data, null, 2);\n" +
                "      } catch (error) {\n" +
                "        state.token = '';\n" +
                "        localStorage.removeItem('token');\n" +
                "        state.message = '로그인 실패';\n" +
                "        state.result = error?.response?.data?.message || '로그인 실패';\n" +
                "      }\n" +
                "    };\n\n" +
                "    const me = async () => {\n" +
                "      try {\n" +
                "        const { data } = await axios.get('/api/me', {\n" +
                "          headers: { Authorization: 'Bearer ' + state.token },\n" +
                "        });\n" +
                "        state.message = '내 정보 조회 성공';\n" +
                "        state.result = JSON.stringify(data, null, 2);\n" +
                "      } catch (error) {\n" +
                "        state.message = '내 정보 조회 실패';\n" +
                "        state.result = error?.response?.data?.message || '인증 실패';\n" +
                "      }\n" +
                "    };\n\n" +
                "    return { state, login, me };\n" +
                "  },\n" +
                "  template: '<main class=\"app-wrap\">\\n' +\n" +
                "    '  <h1>Spring Login Demo</h1>\\n' +\n" +
                "    '  <div class=\"field\">\\n' +\n" +
                "    '    <label>이메일</label>\\n' +\n" +
                "    '    <input v-model=\"state.email\" />\\n' +\n" +
                "    '  </div>\\n' +\n" +
                "    '  <div class=\"field\">\\n' +\n" +
                "    '    <label>비밀번호</label>\\n' +\n" +
                "    '    <input type=\"password\" v-model=\"state.password\" />\\n' +\n" +
                "    '  </div>\\n' +\n" +
                "    '  <div class=\"actions\">\\n' +\n" +
                "    '    <button @click=\"login\">로그인</button>\\n' +\n" +
                "    '    <button @click=\"me\" :disabled=\"!state.token\">내 정보</button>\\n' +\n" +
                "    '  </div>\\n' +\n" +
                "    '  <p>{{ state.message }}</p>\\n' +\n" +
                "    '  <p>샘플 계정: admin@example.com / admin123</p>\\n' +\n" +
                "    '  <pre>{{ state.result }}</pre>\\n' +\n" +
                "    '</main>\\n',\n" +
                "}).mount('#app');\n",
            rationale: 'Vue 로그인 UI',
        },
        {
            path: 'src/main/resources/static/styles.css',
            content: 'body {\n  margin: 0;\n  font-family: Pretendard, -apple-system, sans-serif;\n  background: #0f172a;\n  color: #e2e8f0;\n}\n\n.app-wrap {\n  max-width: 640px;\n  margin: 48px auto;\n  background: #1e293b;\n  border-radius: 12px;\n  padding: 20px;\n}\n\n.field {\n  margin-bottom: 10px;\n  display: grid;\n  gap: 6px;\n}\n\ninput {\n  height: 36px;\n  border-radius: 8px;\n  border: 1px solid #334155;\n  background: #0f172a;\n  color: #e2e8f0;\n  padding: 0 10px;\n}\n\n.actions {\n  display: flex;\n  gap: 8px;\n}\n\nbutton {\n  height: 36px;\n  border-radius: 8px;\n  border: 0;\n  background: #2563eb;\n  color: #fff;\n  padding: 0 12px;\n}\n\npre {\n  background: #0b1220;\n  border-radius: 8px;\n  padding: 12px;\n  min-height: 120px;\n}\n',
            rationale: 'Vue 화면 스타일',
        },
    ];
}

function buildGenericProjectTemplate(buildId, prompt, finalText) {
    return [
        {
            path: 'package.json',
            content: `{
  "name": "generated-${buildId}",
  "version": "0.1.0",
  "private": true,
  "scripts": {
    "start": "node src/server.js"
  },
  "dependencies": {
    "cors": "2.8.5",
    "express": "^4.19.2"
  }
}
`,
            rationale: '단일 실행 가능한 Express 템플릿',
        },
        {
            path: 'README.md',
            content: `# Generated Project\n\n요청: ${prompt || '(요청 텍스트 없음)'}\n\n요약: ${finalText || '요약 없음'}\n\n## 실행 방법\n- npm install\n- npm start\n\n## 구성\n- Express API + 정적 페이지로 구성된 간단한 데모 프로젝트입니다.\n`,
            rationale: '실행 가이드',
        },
        {
            path: 'src/server.js',
            content: "const express = require('express');\n" +
                "const cors = require('cors');\n" +
                "const path = require('path');\n\n" +
                "const app = express();\n" +
                "const PORT = process.env.PORT || 3001;\n\n" +
                "app.use(cors());\n" +
                "app.use(express.json());\n\n" +
                "const publicDir = path.join(__dirname, '..', 'public');\n" +
                "const items = [{ id: 1, title: '초기 항목 1', done: false }, { id: 2, title: '초기 항목 2', done: true }];\n\n" +
                "app.get('/api/health', (_req, res) => {\n" +
                "  res.json({ ok: true, service: 'generated-project', at: new Date().toISOString() });\n" +
                "});\n\n" +
                "app.get('/api/items', (_req, res) => {\n" +
                "  res.json({ ok: true, data: items });\n" +
                "});\n\n" +
                "app.post('/api/items', (req, res) => {\n" +
                "  const { title } = req.body || {};\n" +
                "  if (!title || String(title).trim() === '') {\n" +
                "    return res.status(400).json({ ok: false, message: 'title required' });\n" +
                "  }\n" +
                "  const item = { id: Date.now(), title: String(title).trim(), done: false };\n" +
                "  items.push(item);\n" +
                "  res.status(201).json({ ok: true, item });\n" +
                "});\n\n" +
                "app.use(express.static(publicDir));\n" +
                "app.get('*', (_req, res) => {\n" +
                "  res.sendFile(path.join(publicDir, 'index.html'));\n" +
                "});\n\n" +
                "app.listen(PORT, () => {\n" +
                "  console.log(`server listening on http://localhost:${PORT}`);\n" +
                "});\n",
            rationale: 'REST API 예시 + 정적 페이지 제공 서버',
        },
        {
            path: 'public/index.html',
            content: '<!doctype html>\n<html lang="ko">\n  <head>\n    <meta charset="UTF-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n    <title>Generated App</title>\n    <link rel="stylesheet" href="styles.css" />\n  </head>\n  <body>\n    <main class="app-wrap">\n      <h1>Generated App</h1>\n      <section>\n        <p>요청 기반으로 생성된 샘플 프로젝트입니다.</p>\n      </section>\n      <form id="add-item-form">\n        <input name="title" type="text" placeholder="새 항목" required />\n        <button type="submit">추가</button>\n      </form>\n      <ul id="item-list"></ul>\n    </main>\n    <script src="app.js"></script>\n  </body>\n</html>\n',
            rationale: '최소 화면',
        },
        {
            path: 'public/styles.css',
            content: 'body {\n  margin: 0;\n  font-family: Pretendard, -apple-system, sans-serif;\n  background: #f8fafc;\n}\n\n.app-wrap {\n  max-width: 800px;\n  margin: 40px auto;\n  background: white;\n  border-radius: 16px;\n  padding: 24px;\n  box-shadow: 0 10px 30px rgba(2, 6, 23, 0.12);\n}\n\nform {\n  display: flex;\n  gap: 10px;\n}\n\ninput {\n  flex: 1;\n  height: 36px;\n  border: 1px solid #cbd5e1;\n  border-radius: 8px;\n  padding: 0 10px;\n}\n\nbutton {\n  border: 0;\n  border-radius: 8px;\n  padding: 0 14px;\n  background: #2563eb;\n  color: white;\n  cursor: pointer;\n}\n\nul {\n  margin-top: 16px;\n  list-style: none;\n  padding-left: 0;\n}\n\nli {\n  padding: 10px;\n  border-bottom: 1px solid #e2e8f0;\n}\n',
            rationale: '기본 스타일',
        },
        {
            path: 'public/app.js',
            content: "const form = document.getElementById('add-item-form');\n" +
                "const list = document.getElementById('item-list');\n\n" +
                "const render = async () => {\n" +
                "  const response = await fetch('/api/items');\n" +
                "  const data = await response.json();\n" +
                "  list.innerHTML = '';\n" +
                "  for (const item of data.data) {\n" +
                "    const li = document.createElement('li');\n" +
                "    li.textContent = `${item.id}: ${item.title}`;\n" +
                "    list.appendChild(li);\n" +
                "  }\n" +
                "};\n\n" +
                "form.addEventListener('submit', async (event) => {\n" +
                "  event.preventDefault();\n" +
                "  const formData = new FormData(form);\n" +
                "  const title = formData.get('title');\n" +
                "  await fetch('/api/items', {\n" +
                "    method: 'POST',\n" +
                "    headers: { 'Content-Type': 'application/json' },\n" +
                "    body: JSON.stringify({ title }),\n" +
                "  });\n" +
                "  form.reset();\n" +
                "  await render();\n" +
                "});\n\n" +
                "render();\n",
            rationale: '간단한 CRUD 연동 화면',
        },
    ];
}

function buildLoginProjectTemplate(buildId, prompt, finalText) {
    return [
        ...buildGenericProjectTemplate(buildId, prompt, finalText),
    ];
}

function buildFallbackProjectFiles(buildId, prompt, finalText) {
    const constraints = detectBuildConstraints(prompt, finalText);
    if (constraints.backend === 'spring') {
        if (constraints.requireLogin) {
            return buildSpringVueLoginTemplate(buildId, prompt, finalText);
        }
        return buildSpringGenericTemplate(buildId, prompt, finalText);
    }
    const isAuth = isLoginOrAuthRequest(prompt, finalText);
    return isAuth ? buildLoginProjectTemplate(buildId, prompt, finalText) : buildGenericProjectTemplate(buildId, prompt, finalText);
}
function parseJsonStreamChunk(buffer, chunk) {
    buffer.value += chunk;
    const lines = buffer.value.split('\n');
    const trailing = lines.pop() || '';
    let deltaText = '';
    for (const line of lines) {
        const t = line.trim();
        if (!t)
            continue;
        try {
            const parsed = JSON.parse(t);
            const text = extractTextFromParsedPayload(parsed);
            if (text) {
                deltaText += text;
            }
        }
        catch {
            // 텍스트 모드 fallback: 한 줄 JSON이 아닌 경우는 버퍼 그대로 둔다.
        }
    }
    return { deltaText, unresolved: trailing };
}
function isUnknownArgError(text) {
    return /unknown.*(option|arg|argument|flag)|unrecognized|invalid option|invalid argument/i.test(text);
}
function isMissingCli(text) {
    return /not found|cannot find|no such file|command not found/i.test(text);
}
function cliPreview(text, maxLen = CLI_LOG_PREVIEW_LEN) {
    const compact = text.replace(/\s+/g, ' ').trim();
    if (compact.length <= maxLen) {
        return compact;
    }
    return `${compact.slice(0, maxLen)}...`;
}
function ctxString(ctx) {
    if (!ctx)
        return '';
    const bits = [
        ctx.runId ? `run=${ctx.runId}` : '',
        ctx.agentId ? `agent=${ctx.agentId}` : '',
        ctx.tool ? `tool=${ctx.tool}` : '',
    ].filter(Boolean);
    return bits.length ? `[${bits.join(' ')}]` : '';
}
async function executeCliCommand(command, args, onDelta, timeoutMs, parseAsJson = false, stdinInput, context, workingDir) {
    const label = `${command} ${args.join(' ')}`;
    const ctx = ctxString(context);
    // eslint-disable-next-line no-console
    console.log(`[cli-start] ${ctx} ${label}, stdinLen=${stdinInput ? stdinInput.length : 0}`);
    return new Promise((resolve) => {
        const proc = spawn(command, args, {
            cwd: workingDir || sandboxDir,
            shell: false,
            stdio: ['pipe', 'pipe', 'pipe'],
        });
        let output = '';
        let stderr = '';
        let timedOut = false;
        let timer = null;
        let stdoutChunks = 0;
        let stderrChunks = 0;
        const jsonBuffer = { value: '' };
        const end = (exitCode, signal) => {
            if (timer)
                clearTimeout(timer);
            const pending = jsonBuffer.value.trim();
            if (parseAsJson && pending) {
                try {
                    const parsed = JSON.parse(pending);
                    const text = extractTextFromParsedPayload(parsed);
                    if (text) {
                        output += text;
                        onDelta(text);
                    }
                }
                catch { }
            }
            // eslint-disable-next-line no-console
            console.log(`[cli-done] ${ctx} ${command} exitCode=${exitCode} signal=${signal || 'none'} timedOut=${timedOut} stdoutLen=${output.length} stderrLen=${stderr.length} preview=${cliPreview(output)}`);
            resolve({
                content: output,
                timedOut,
                exitCode,
                stderr,
            });
        };
        proc.on('error', () => {
            if (timer)
                clearTimeout(timer);
            resolve({
                content: '',
                timedOut: false,
                exitCode: null,
                stderr: `${command} CLI를 실행할 수 없습니다. PATH에 ${command}가 없습니다.`,
                error: `${command} CLI 누락`,
            });
        });
        proc.stdout.on('data', (chunk) => {
            const text = chunk.toString();
            output += text;
            stdoutChunks += 1;
            if (stdoutChunks <= 2 || stdoutChunks % 4 === 0) {
                // eslint-disable-next-line no-console
                console.log(`[cli-stdout] ${ctx} ${command} chunk=${stdoutChunks} len=${text.length} preview=${cliPreview(text)}`);
            }
            if (parseAsJson) {
                const { deltaText, unresolved } = parseJsonStreamChunk(jsonBuffer, text);
                jsonBuffer.value = unresolved;
                onDelta(deltaText || text);
            }
            else {
                onDelta(text);
            }
        });
        proc.stderr.on('data', (chunk) => {
            stderr += chunk.toString();
            stderrChunks += 1;
            if (stderrChunks <= 2 || stderrChunks % 5 === 0) {
                // eslint-disable-next-line no-console
                console.log(`[cli-stderr] ${ctx} ${command} chunk=${stderrChunks} len=${chunk.length} preview=${cliPreview(chunk.toString())}`);
            }
        });
        if (stdinInput) {
            proc.stdin.write(stdinInput);
            proc.stdin.end();
        }
        proc.on('close', (code, signal) => {
            if (signal === 'SIGKILL' || signal === 'SIGTERM') {
                timedOut = true;
            }
            end(code, signal);
        });
        timer = setTimeout(() => {
            timedOut = true;
            try {
                proc.kill('SIGKILL');
            }
            catch { }
        }, timeoutMs);
    });
}
async function runGeminiPrompt(runId, agentId, agentPrompt, onDelta) {
    const promptArg = `System: ${agentPrompt}`;
    // eslint-disable-next-line no-console
    console.log(`[agent-run] [run=${runId} agent=${agentId}] gemini promptLen=${agentPrompt.length}`);
    const attempts = [
        ['-p', promptArg, '--output-format', 'stream-json'],
        ['-p', promptArg, '--output-format', 'json'],
        ['-p', promptArg],
    ];
    let lastOutput = '';
    let lastErr = '';
    for (let i = 0; i < attempts.length; i += 1) {
        const attempt = attempts[i];
        const parseAsJson = i < 2;
        // eslint-disable-next-line no-console
        console.log(`[agent-run-attempt] [run=${runId} agent=${agentId}] gemini attempt=${i + 1}/${attempts.length} parseJson=${parseAsJson}`);
        const result = await executeCliCommand('gemini', attempt, onDelta, AGENT_TIMEOUT_MS, parseAsJson, undefined, { runId, agentId, tool: 'gemini' });
        lastOutput = result.content;
        lastErr = result.stderr;
        if (result.error) {
            throw new Error(result.error);
        }
        if (result.timedOut) {
            throw new Error('타임아웃(120초)로 인해 Gemini 실행이 중단되었습니다.');
        }
        if (result.exitCode === 0) {
            return result.content;
        }
        if (i < 2 && isUnknownArgError(result.stderr + lastOutput)) {
            // eslint-disable-next-line no-console
            console.log(`[agent-run-retry] [run=${runId} agent=${agentId}] gemini unknown arg, fallback attempt`);
            continue;
        }
        if (result.exitCode !== 0) {
            // eslint-disable-next-line no-console
            console.log(`[agent-run-fail] [run=${runId} agent=${agentId}] gemini exitCode=${result.exitCode} stderr=${cliPreview(result.stderr)}`);
            throw new Error(`Gemini 실행 실패: ${result.stderr.trim() || `종료코드 ${result.exitCode}`}`);
        }
    }
    throw new Error(lastErr || 'Gemini 실행 실패');
}
async function runCodexPrompt(runId, agentId, agentPrompt, onDelta) {
    // eslint-disable-next-line no-console
    console.log(`[agent-run] [run=${runId} agent=${agentId}] codex promptLen=${agentPrompt.length}`);
    const attempts = [
        {
            args: ['exec', '--json', '--skip-git-repo-check', '--sandbox', 'read-only'],
            parseAsJson: true,
            stdin: `${agentPrompt}`,
        },
        {
            args: ['exec', '--skip-git-repo-check', '--sandbox', 'read-only'],
            parseAsJson: false,
            stdin: `${agentPrompt}`,
        },
        {
            args: ['exec', '--json', '--skip-git-repo-check'],
            parseAsJson: true,
            stdin: `${agentPrompt}`,
        },
        {
            args: ['exec', '--skip-git-repo-check'],
            parseAsJson: false,
            stdin: `${agentPrompt}`,
        },
        { args: ['exec', '--json'], parseAsJson: true, stdin: `${agentPrompt}` },
        { args: ['exec'], parseAsJson: false, stdin: `${agentPrompt}` },
        { args: ['exec', '--json', '--', `${agentPrompt}`], parseAsJson: true },
        { args: ['exec', '--', `${agentPrompt}`], parseAsJson: false },
    ];
    for (let i = 0; i < attempts.length; i += 1) {
        const attempt = attempts[i];
        // eslint-disable-next-line no-console
        console.log(`[agent-run-attempt] [run=${runId} agent=${agentId}] codex attempt=${i + 1}/${attempts.length} parseJson=${attempt.parseAsJson}`);
        const result = await executeCliCommand('codex', attempt.args, onDelta, AGENT_TIMEOUT_MS, attempt.parseAsJson, attempt.stdin, {
            runId,
            agentId,
            tool: 'codex',
        });
        if (result.error) {
            throw new Error(result.error);
        }
        if (result.timedOut) {
            throw new Error('타임아웃(120초)로 인해 Codex 실행이 중단되었습니다.');
        }
        if (result.exitCode === 0) {
            return result.content;
        }
        if (isUnknownArgError(result.stderr + result.content)) {
            // eslint-disable-next-line no-console
            console.log(`[agent-run-retry] [run=${runId} agent=${agentId}] codex unknown arg, fallback attempt`);
            continue;
        }
        // eslint-disable-next-line no-console
        console.log(`[agent-run-fail] [run=${runId} agent=${agentId}] codex exitCode=${result.exitCode} stderr=${cliPreview(result.stderr)}`);
        throw new Error(result.stderr.trim() || `Codex 실행 실패 (exit=${result.exitCode})`);
    }
    throw new Error('Codex 실행 실패');
}
async function runBuildPrompt(buildId, buildDir, prompt, tool, onDelta) {
    const attempts = tool === 'gemini'
        ? [{ args: ['-p', prompt], parseAsJson: false }]
        : [
            {
                args: ['exec', '--json', '--skip-git-repo-check', '--sandbox', 'read-only'],
                parseAsJson: false,
                stdin: `${prompt}`,
            },
            {
                args: ['exec', '--skip-git-repo-check', '--sandbox', 'read-only'],
                parseAsJson: false,
                stdin: `${prompt}`,
            },
            {
                args: ['exec', '--json', '--skip-git-repo-check'],
                parseAsJson: false,
                stdin: `${prompt}`,
            },
            {
                args: ['exec', '--skip-git-repo-check'],
                parseAsJson: false,
                stdin: `${prompt}`,
            },
            {
                args: ['exec', '--json'],
                parseAsJson: false,
                stdin: `${prompt}`,
            },
            {
                args: ['exec'],
                parseAsJson: false,
                stdin: `${prompt}`,
            },
        ];
    let lastOutput = '';
    let lastErr = '';
    for (let i = 0; i < attempts.length; i += 1) {
        const attempt = attempts[i];
        // eslint-disable-next-line no-console
        console.log(`[build-run-attempt] [build=${buildId}] tool=${tool} attempt=${i + 1}/${attempts.length} parseJson=${attempt.parseAsJson}`);
        const result = await executeCliCommand(tool, attempt.args, onDelta, AGENT_TIMEOUT_MS, attempt.parseAsJson, attempt.stdin, {
            runId: buildId,
            agentId: 'backend',
            tool,
        }, buildDir);
        lastOutput = result.content;
        lastErr = result.stderr;
        if (result.error) {
            if (isMissingCli(lastErr + result.content)) {
                throw new Error(result.error);
            }
            if (result.error.includes('tool')) {
                throw new Error(result.error);
            }
        }
        if (result.timedOut) {
            throw new Error('타임아웃(120초)로 인해 빌드 실행이 중단되었습니다.');
        }
        if (result.exitCode === 0 && !isMissingCli(lastErr + result.content)) {
            if (result.content.trim() || i === attempts.length - 1) {
                return result;
            }
            // 출력이 비어도 tool이 설치돼 있으면 다음 시도에서 텍스트 형식 복구를 시도.
            continue;
        }
        if (isUnknownArgError(result.stderr + result.content) && i < attempts.length - 1) {
            // eslint-disable-next-line no-console
            console.log(`[build-run-retry] [build=${buildId}] unknown arg, retrying`);
            continue;
        }
        if (result.exitCode === 0 && !result.content.trim() && i < attempts.length - 1) {
            continue;
        }
        if (result.exitCode !== 0) {
            throw new Error(`${tool} 실행 실패: ${result.stderr.trim() || `종료코드 ${result.exitCode}`}`);
        }
    }
    throw new Error(lastErr || `빌드 실행 실패 (${tool})`);
}
async function executeBuildRun(buildId, buildDir, prompt, finalText, selected, tool) {
    const buildState = buildStates.get(buildId);
    if (!buildState) {
        throw new Error('build session not found');
    }
    const buildPrompt = buildProjectPromptBody(prompt, finalText, selected);
    buildState.outputParts.push(`요청 프로필: ${prompt || '(요청 텍스트 없음)'}\n`);
    buildState.outputParts.push(`선택 항목: ${selected.length}개\n`);
    buildState.outputParts.push(`빌드 도구: ${tool}\n`);
    sendBuildSse(buildId, 'build_start', {
        buildId,
        tool,
        output: buildState.outputParts.join(''),
    });
    const result = await runBuildPrompt(buildId, buildDir, buildPrompt, tool, (delta) => {
        if (!delta)
            return;
        buildState.outputParts.push(delta);
        sendBuildSse(buildId, 'build_delta', { buildId, delta });
    });
    const parsed = parseBuildOutput(result.content);
    const diskFiles = collectBuildFilesFromDisk(buildDir);
    const warnings = Array.isArray(parsed.warnings) ? parsed.warnings.slice() : [];
    const notes = Array.isArray(parsed.notes) ? parsed.notes.slice() : [];
    const filesToWrite = [];
    const fileMap = new Map();
    for (const file of parsed.files || []) {
        try {
            const safePath = sanitizeBuildFilePath(file.path);
            fileMap.set(safePath, fillBuildFileContent(file.path, file.content || ''));
        }
        catch {
            warnings.push(`파싱된 경로가 유효하지 않아 건너뛰었습니다: ${file.path}`);
        }
    }
    for (const file of diskFiles) {
        try {
            const safePath = sanitizeBuildFilePath(file.path);
            if (!fileMap.has(safePath)) {
                fileMap.set(safePath, fillBuildFileContent(file.path, file.content || ''));
            }
        }
        catch {
            warnings.push(`디스크 파일 경로가 유효하지 않아 건너뛰었습니다: ${file.path}`);
        }
    }
    if (fileMap.size === 0) {
        warnings.push('LLM에서 파일 생성 로그/파싱이 없어 템플릿 기반 생성으로 바로 보완합니다.');
    }
    for (const [safePath, rawContent] of fileMap.entries()) {
        try {
            const { absolute, relative } = buildFilePath(buildDir, safePath);
            mkdirSync(path.dirname(absolute), { recursive: true });
            const safeContent = fillBuildFileContent(safePath, rawContent);
            writeFileSync(absolute, safeContent, 'utf8');
            filesToWrite.push({ path: relative, content: safeContent });
            if (!safeContent.trim()) {
                warnings.push(`${relative}는 빈 응답이어서 서버 템플릿으로 보정했습니다.`);
            }
        }
        catch (error) {
            warnings.push(`파일 저장 실패 (${safePath}): ${error instanceof Error ? error.message : String(error)}`);
        }
    }
    const constraints = detectBuildConstraints(prompt, finalText);
    const requiredCoreFiles = getRequiredCoreFiles(constraints);
    const runCommandLabel = getRunCommandLabel(constraints);
    const runCommands = getRunCommands(constraints);
    const fileSet = new Set(filesToWrite.map((file) => file.path));
    const missingCoreFiles = requiredCoreFiles.filter((requiredFile) => !fileSet.has(requiredFile));
    if (filesToWrite.length === 0 || missingCoreFiles.length > 0) {
        const existingSet = new Set(filesToWrite.map((file) => file.path));
        const fallbackProject = buildFallbackProjectFiles(buildId, prompt, finalText);
        if (existingSet.size > 0) {
            warnings.push(`LLM 결과가 핵심 파일(${missingCoreFiles.join(', ')})을(를) 누락해 템플릿 기반 파일을 보완합니다.`);
        }
        else {
            warnings.push('유효한 파일 추출이 없어 템플릿 프로젝트를 생성했습니다.');
        }
        for (const file of fallbackProject) {
            if (existingSet.has(file.path)) {
                continue;
            }
            const absoluteFallback = path.join(buildDir, file.path);
            mkdirSync(path.dirname(absoluteFallback), { recursive: true });
            const safeContent = fillBuildFileContent(file.path, file.content);
            writeFileSync(absoluteFallback, safeContent, 'utf8');
            filesToWrite.push({ path: file.path, content: safeContent });
            existingSet.add(file.path);
        }
        const notesFilePath = path.join(buildDir, 'notes.md');
        if (!existingSet.has('notes.md')) {
            const notesContent = `# Build Notes\n\n요청: ${prompt || '(요청 텍스트 없음)'}\n\n핵심 정리: ${finalText || '(요약 없음)'}\n\n실행 위치: ${runCommandLabel}\n`;
            writeFileSync(notesFilePath, notesContent, 'utf8');
            filesToWrite.push({ path: 'notes.md', content: notesContent });
        }
    }
    const buildOutputPath = path.join(buildDir, 'build-output.txt');
    writeFileSync(buildOutputPath, result.content || '', 'utf8');
    const artifact = {
        id: buildId,
        request: prompt || '(요청 텍스트 없음)',
        generatedAt: new Date().toISOString(),
        projectDir: buildDir,
        fileCount: filesToWrite.length,
        files: filesToWrite.map((file) => file.path),
        summary: parsed.summary || '요약 없음',
        notes: [...notes, `실행: cd ${buildDir} && ${runCommands[0]}`],
        warnings,
    };
    buildState.artifact = artifact;
    buildState.outputParts.push(`\n요약: ${artifact.summary}\n생성된 파일: ${artifact.files.length}개`);
    buildState.outputParts.push(`\n경로: ${buildDir}\n`);
    return artifact;
}
function initAgentStates(agentDefs) {
    return {
        backend: { status: 'idle', content: '', tool: agentDefs[0].tool },
        frontend: { status: 'idle', content: '', tool: agentDefs[1].tool },
        devops: { status: 'idle', content: '', tool: agentDefs[2].tool },
        qa: { status: 'idle', content: '', tool: agentDefs[3].tool },
        reviewer: { status: 'idle', content: '', tool: agentDefs[4].tool },
    };
}
async function runAgent(runId, def, runPrompt) {
    const state = runStates.get(runId);
    if (!state)
        return;
    const agentState = state.agents[def.id];
    agentState.status = 'running';
    sendSse(runId, 'agent_start', { agentId: def.id });
    try {
        const fullPrompt = `${def.systemPrompt}\n\n사용자 요청:\n${runPrompt}`;
        const agentContent = await (def.tool === 'gemini'
            ? runGeminiPrompt(runId, def.id, fullPrompt, (delta) => {
                sendSse(runId, 'agent_delta', { agentId: def.id, delta });
                state.agents[def.id].content += delta;
            })
            : runCodexPrompt(runId, def.id, fullPrompt, (delta) => {
                sendSse(runId, 'agent_delta', { agentId: def.id, delta });
                state.agents[def.id].content += delta;
            }));
        state.agents[def.id].content = agentContent;
        state.agents[def.id].status = 'done';
        state.agents[def.id].tool = def.tool;
        state.doneCount += 1;
        sendSse(runId, 'agent_done', { agentId: def.id, content: state.agents[def.id].content });
    }
    catch (error) {
        const message = error instanceof Error ? error.message : `${error}`;
        state.agents[def.id].status = 'error';
        state.agents[def.id].error = message;
        state.errorCount += 1;
        sendSse(runId, 'agent_error', { agentId: def.id, error: message });
    }
    finally {
        if (state.doneCount + state.errorCount === Object.keys(state.agents).length) {
            formatDone(runId, state);
        }
    }
}
function runAllAgents(runId, prompt, agents) {
    const state = runStates.get(runId);
    if (!state)
        return;
    Promise.allSettled(agents.map((agent) => runAgent(runId, agent, prompt))).catch(() => {
        // agent 내부에서 에러 처리됨. 이 레벨은 런타임 방어용
    });
}
app.post('/api/run', async (req, res) => {
    const body = req.body;
    const prompt = (body.prompt || '').trim();
    if (!prompt) {
        return res.status(400).json({ error: 'prompt is required' });
    }
    if (activeRuns >= MAX_CONCURRENT_RUNS) {
        return res.status(429).json({
            error: `동시 실행 제한 초과: 현재 최대 ${MAX_CONCURRENT_RUNS}개 실행만 허용합니다.`,
            activeRuns,
        });
    }
    const runId = randomUUID();
    const agentDefs = buildAgentDefinitions(body);
    const runState = {
        runId,
        prompt,
        createdAt: Date.now(),
        agents: initAgentStates(agentDefs),
        clients: new Set(),
        activeCount: agentDefs.length,
        completed: false,
        doneCount: 0,
        errorCount: 0,
    };
    for (const def of agentDefs) {
        runState.agents[def.id].tool = def.tool;
    }
    runStates.set(runId, runState);
    activeRuns += 1;
    res.json({ runId });
    runAllAgents(runId, prompt, agentDefs);
});
app.get('/api/stream/:runId', (req, res) => {
    const { runId } = req.params;
    const runState = runStates.get(runId);
    if (!runState) {
        return res.status(404).json({ error: 'run not found' });
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.flushHeaders?.();
    const heartbeat = setInterval(() => {
        res.write(':\n\n');
    }, 15000);
    res.write(': connected\n\n');
    runState.clients.add(res);
    for (const [agentId, state] of Object.entries(runState.agents)) {
        if (state.status === 'running' || state.status === 'done' || state.status === 'error') {
            sendSse(runId, 'agent_start', { agentId });
            if (state.content) {
                sendSse(runId, 'agent_delta', { agentId, delta: state.content });
            }
        }
        if (state.status === 'done') {
            sendSse(runId, 'agent_done', { agentId, content: state.content });
        }
        if (state.status === 'error' && state.error) {
            sendSse(runId, 'agent_error', { agentId, error: state.error });
        }
    }
    if (runState.completed) {
        sendSse(runId, 'done', { runId });
    }
    req.on('close', () => {
        clearInterval(heartbeat);
        runState.clients.delete(res);
    });
});
app.post('/api/finalize', (req, res) => {
    const body = req.body;
    const selected = Array.isArray(body.selected) ? body.selected : [];
    const prompt = (body.prompt || '').trim();
    const planHeader = prompt ? `[요청] ${prompt}` : '[요청] (요청 텍스트 없음)';
    const safeSelected = selected
        .filter((item) => item?.agentId && item?.content?.trim())
        .map((item) => ({
        agentId: item.agentId,
        content: sanitizeConstraintText(normalizeAgentText(item.content)),
        keyPoint: selectSummaryLine(sanitizeConstraintText(item.content)),
    }));
    const finalText = toPlainTextForFinalize(safeSelected.map((item) => ({ agentId: item.agentId, content: item.content })));
    const artifact = buildFinalArtifact(safeSelected, prompt);
    const final = summarizeArtifactForResponse(artifact, `${planHeader}\n\n${finalText}`);
    res.json({
        final,
        artifact: {
            id: artifact.id,
            request: artifact.request,
            generatedAt: artifact.generatedAt,
            markdown: artifact.rawMarkdownPath,
            json: artifact.rawJsonPath,
        },
    });
});
app.get('/api/build-stream/:buildId', (req, res) => {
    const { buildId } = req.params;
    const state = buildStates.get(buildId);
    if (!state) {
        return res.status(404).json({ error: 'build not found' });
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.flushHeaders?.();
    const heartbeat = setInterval(() => {
        res.write(':\n\n');
    }, 15000);
    res.write(': connected\n\n');
    state.clients.add(res);
    if (state.artifact) {
        sendBuildSse(buildId, 'build_done', {
            buildId,
            build: state.artifact,
            output: state.outputParts.join(''),
        });
    }
    else if (state.completed) {
        sendBuildSse(buildId, 'build_error', {
            buildId,
            error: '빌드가 완료되었지만 산출물이 없습니다.',
            output: state.outputParts.join(''),
        });
    }
    else if (state.outputParts.length > 0) {
        sendBuildSse(buildId, 'build_start', {
            buildId,
            output: state.outputParts.join(''),
        });
    }
    else {
        sendBuildSse(buildId, 'build_start', { buildId, output: 'build started\n' });
    }
    req.on('close', () => {
        clearInterval(heartbeat);
        state.clients.delete(res);
    });
});
app.post('/api/build', async (req, res) => {
    const body = req.body;
    const selected = Array.isArray(body.selected) ? body.selected : [];
    const prompt = (body.prompt || '').trim();
    const tool = safeTool(body.tool);
    const safeSelected = selected
        .filter((item) => item?.agentId && item?.content?.trim())
        .map((item) => ({ agentId: item.agentId, content: normalizeAgentText(item.content) }));
    if (safeSelected.length === 0) {
        return res.status(400).json({ error: 'build할 항목이 없습니다. 최소 1개 채택 항목이 필요합니다.' });
    }
    const finalText = (body.finalText || toPlainTextForFinalize(safeSelected)).trim();
    const buildId = randomUUID();
    const projectDir = ensureBuildDirectory(buildId);
    const buildState = {
        buildId,
        projectDir,
        createdAt: Date.now(),
        clients: new Set(),
        outputParts: ['빌드 작업을 시작합니다.\n'],
        completed: false,
    };
    buildStates.set(buildId, buildState);
    void (async () => {
        try {
            const artifact = await executeBuildRun(buildId, projectDir, prompt, finalText, safeSelected, tool);
            buildState.artifact = artifact;
            finalizeBuildRun(buildId, buildState);
        }
        catch (error) {
            // eslint-disable-next-line no-console
            console.error('[build-fail]', error instanceof Error ? error.message : error);
            failBuildRun(buildId, error instanceof Error ? error.message : 'build 실패');
        }
    })();
    return res.status(202).json({ buildId });
});
app.listen(PORT, () => {
    // eslint-disable-next-line no-console
    console.log(`server listening on http://localhost:${PORT}`);
});
