import { ReactNode, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

type PlanSection = {
  title: string;
  content: string[];
};

type AgentId = 'backend' | 'frontend' | 'devops' | 'qa' | 'reviewer';
type AgentTool = 'gemini' | 'codex';
type AgentStatus = 'idle' | 'running' | 'done' | 'error';

type Agent = {
  id: AgentId;
  label: string;
  status: AgentStatus;
  content: string;
  selected: boolean;
  error?: string;
};

type State = {
  prompt: string;
  selectedTool: AgentTool;
  buildTool: AgentTool;
  runId: string | null;
  isRunning: boolean;
  isFinalizing: boolean;
  agents: Record<AgentId, Agent>;
  finalOutput: string;
  errorMessage: string;
  isBuilding: boolean;
  buildError: string;
  buildOutput: string;
  buildArtifact: {
    id: string;
    request: string;
    generatedAt: string;
    projectDir: string;
    fileCount: number;
    files: string[];
    summary: string;
    notes: string[];
    warnings: string[];
  } | null;
};

type Action =
  | { type: 'PROMPT'; value: string }
  | { type: 'TOOL'; value: AgentTool }
  | { type: 'BUILD_TOOL'; value: AgentTool }
  | { type: 'RESET_RUN'; prompt: string }
  | { type: 'RUN_OK'; runId: string }
  | { type: 'SOCKET_CONNECTED' }
  | { type: 'AGENT_START'; agentId: AgentId }
  | { type: 'AGENT_DELTA'; agentId: AgentId; delta: string }
  | { type: 'AGENT_DONE'; agentId: AgentId; content: string }
  | { type: 'AGENT_ERROR'; agentId: AgentId; error: string }
  | { type: 'DONE' }
  | { type: 'ERROR'; message: string }
  | { type: 'TOGGLE_SELECT'; agentId: AgentId }
  | { type: 'FINAL_START' }
  | { type: 'FINAL_OK'; final: string }
  | { type: 'BUILD_START' }
  | { type: 'BUILD_LOG'; output: string }
  | { type: 'BUILD_OK'; build: State['buildArtifact']; output: string }
  | { type: 'BUILD_ERROR'; message: string };

const AGENTS: Omit<Agent, 'status' | 'content' | 'selected' | 'error'>[] = [
  { id: 'backend', label: 'Backend' },
  { id: 'frontend', label: 'Frontend' },
  { id: 'devops', label: 'DevOps' },
  { id: 'qa', label: 'QA' },
  { id: 'reviewer', label: 'Reviewer' },
];

const initialAgentState = (ids: typeof AGENTS): Record<AgentId, Agent> => {
  return ids.reduce((acc, agent) => {
    acc[agent.id] = {
      id: agent.id,
      label: agent.label,
      status: 'idle',
      content: '',
      selected: false,
    };
    return acc;
  }, {} as Record<AgentId, Agent>);
};

const initialState: State = {
  prompt: '',
  selectedTool: 'gemini',
  buildTool: 'codex',
  runId: null,
  isRunning: false,
  isFinalizing: false,
  agents: initialAgentState(AGENTS),
  finalOutput: '',
  errorMessage: '',
  isBuilding: false,
  buildError: '',
  buildOutput: '',
  buildArtifact: null,
};

const PLAN_SECTION_TITLES = [
  '결정 요약',
  '근거',
  '리스크',
  '실행 체크리스트',
  '체크리스트',
  '실행 산출물',
  '실행 브리프',
  '실행 완료 기준',
];

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'PROMPT':
      return { ...state, prompt: action.value };
    case 'TOOL':
      return { ...state, selectedTool: action.value };
    case 'BUILD_TOOL':
      return { ...state, buildTool: action.value };
    case 'RESET_RUN':
      return {
        ...state,
        runId: null,
        isRunning: true,
        isFinalizing: false,
        isBuilding: false,
        buildError: '',
        finalOutput: '',
        buildTool: state.buildTool,
        buildOutput: '',
        buildArtifact: null,
        errorMessage: '',
        prompt: action.prompt,
        agents: initialAgentState(AGENTS),
      };
    case 'RUN_OK':
      return { ...state, runId: action.runId };
    case 'AGENT_START':
      return {
        ...state,
        agents: {
          ...state.agents,
          [action.agentId]: {
            ...state.agents[action.agentId],
            status: 'running',
            content: '',
            error: undefined,
          },
        },
      };
    case 'AGENT_DELTA':
      return {
        ...state,
        agents: {
          ...state.agents,
          [action.agentId]: {
            ...state.agents[action.agentId],
            content: `${state.agents[action.agentId].content}${action.delta}`,
          },
        },
      };
    case 'AGENT_DONE':
      return {
        ...state,
        agents: {
          ...state.agents,
          [action.agentId]: {
            ...state.agents[action.agentId],
            status: 'done',
            content: action.content,
          },
        },
      };
    case 'AGENT_ERROR':
      return {
        ...state,
        agents: {
          ...state.agents,
          [action.agentId]: {
            ...state.agents[action.agentId],
            status: 'error',
            error: action.error,
          },
        },
      };
    case 'DONE':
      return { ...state, isRunning: false };
    case 'ERROR':
      return { ...state, isRunning: false, isFinalizing: false, errorMessage: action.message };
    case 'FINAL_START':
      return { ...state, isFinalizing: true, finalOutput: '' };
    case 'SOCKET_CONNECTED':
      return state;
    case 'TOGGLE_SELECT':
      return {
        ...state,
        agents: {
          ...state.agents,
          [action.agentId]: {
            ...state.agents[action.agentId],
            selected: !state.agents[action.agentId].selected,
          },
        },
      };
    case 'FINAL_OK':
      return { ...state, isFinalizing: false, finalOutput: action.final };
    case 'BUILD_START':
      return {
        ...state,
        isBuilding: true,
        buildError: '',
        buildOutput: '',
        buildArtifact: null,
      };
    case 'BUILD_LOG':
      return { ...state, isBuilding: true, buildOutput: `${state.buildOutput}${action.output}` };
    case 'BUILD_OK':
      return {
        ...state,
        isBuilding: false,
        buildError: '',
        buildOutput: action.output,
        buildArtifact: action.build,
      };
    case 'BUILD_ERROR':
      return {
        ...state,
        isBuilding: false,
        buildError: action.message,
        buildOutput: `${state.buildOutput || '빌드 로그가 없습니다.'}\n[ERROR] ${action.message}`,
        errorMessage: action.message,
      };
    default:
      return state;
  }
}

function parseEventData<T>(event: MessageEvent): T {
  return JSON.parse(event.data) as T;
}

function isLikelyJsonText(text: string) {
  const trimmed = text.trim();
  return (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
    /^(\{|\[)/.test(trimmed)
  );
}

function isNoiseSummaryLine(line: string): boolean {
  const normalized = (line || '').trim();
  if (!normalized) return true;

  const lower = normalized.toLowerCase();
  if (/^(unauthenticated|authenticated|authenticating|autherror|auth_error|logging in|log in|error)$/i.test(lower)) {
    return true;
  }
  if (/^(ok|done|start|started|success|failed)$/i.test(lower)) {
    return true;
  }
  if (
    !/[ㄱ-ㅎ가-힣]/.test(normalized) &&
    normalized.length <= 24 &&
    !/[():]/.test(normalized) &&
    !/[{}[\]"]/.test(normalized) &&
    /^[a-z][a-z0-9._-]+$/i.test(normalized)
  ) {
    return true;
  }
  return false;
}

function normalizeAgentText(raw: string): string {
  const source = (raw || '').trim();
  if (!source) return '';
  if (!isLikelyJsonText(source)) {
    return source;
  }

  const collected: string[] = [];
  const pushValue = (value: unknown) => {
    if (!value) return;
    if (typeof value === 'string') {
      const s = value.trim();
      if (s) collected.push(s);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        const text = extractTextFromParsedPayload(item);
        if (text) {
          collected.push(text.trim());
        } else {
          pushValue(item);
        }
      }
      return;
    }
    const text = extractTextFromParsedPayload(value);
    if (text) {
      collected.push(text.trim());
      return;
    }
    if (value && typeof value === 'object') {
      for (const nested of Object.values(value as Record<string, unknown>)) {
        const nestedText = extractTextFromParsedPayload(nested);
        if (nestedText) {
          collected.push(nestedText.trim());
        } else {
          pushValue(nested);
        }
      }
    }
  };

  try {
    const parsed = JSON.parse(source);
    pushValue(parsed);
  } catch {
    for (const rawLine of source.split('\n')) {
      const line = rawLine.trim();
      if (!line) continue;
      try {
        const parsedLine = JSON.parse(line);
        pushValue(parsedLine);
      } catch {
        collected.push(line);
      }
    }
  }

  const normalized = Array.from(
    new Map(collected.map((line) => [line.replace(/\s+/g, ' ').trim(), line])),
  );
  return normalized.length ? normalized.join('\n') : source;
}

function normalizePlanText(raw: string): string {
  return (raw || '')
    .replace(/\r\n?/g, '\n')
    .replace(/(^|\s)([1-4]\)\s*(?:결정 요약|근거|리스크|실행 체크리스트|체크리스트)\b)/g, '\n$2')
    .replace(/(^|[^\n])\s-\s(?=[^\n])/g, '$1\n- ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractTextFromParsedPayload(payload: unknown): string {
  if (typeof payload === 'string') {
    return payload.trim() ? payload : '';
  }
  if (Array.isArray(payload)) {
    for (const item of payload) {
      const nested = extractTextFromParsedPayload(item);
      if (nested) return nested;
    }
    return '';
  }
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    const candidates = ['text', 'content', 'output', 'response', 'message', 'delta', 'answer', 'result'];
    for (const key of candidates) {
      const nested = extractTextFromParsedPayload(obj[key]);
      if (nested) return nested;
    }
    for (const key of ['parts', 'candidates', 'choices', 'messages']) {
      const nested = extractTextFromParsedPayload(obj[key]);
      if (nested) return nested;
    }
  }
  return '';
}

function extractReadableText(raw: string): string {
  if (!raw) return raw;
  if (!isLikelyJsonText(raw)) return raw;

  try {
    const normalized = normalizeAgentText(raw);
    if (normalized) {
      return normalized;
    }
    const parsed = JSON.parse(raw);
    return extractTextFromParsedPayload(parsed);
  } catch {
    return normalizeAgentText(raw);
  }
}

function summarizeForCard(raw: string, maxLines = 4) {
  const readable = normalizePlanText(extractReadableText(raw)).trim();
  if (!readable) return '아직 응답이 없습니다.';

  const lines = readable
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => !isNoiseSummaryLine(line))
    .filter(Boolean);
  if (lines.length === 0) {
    return '아직 응답이 없습니다.';
  }

  const priority = lines.filter(
    (line) =>
      /^(##|#|\d+\)|-\s|\*|\[|요약|핵심|권고|결정|리스크|체크|실행|근거|필요|주의|제안|우선|의존|보안|성능)/i.test(
        line,
      ),
  );
  const selected = (priority.length > 0 ? priority : lines).slice(0, maxLines).filter(Boolean);
  return selected.join('\n');
}

function isJsonOnlyResponse(raw: string) {
  const trimmed = raw.trim();
  return isLikelyJsonText(trimmed) && extractReadableText(trimmed) === trimmed;
}

function syntaxHighlight(raw: string, language: string): ReactNode[] {
  const text = (raw || '').replace(/\n$/, '');
  const lang = (language || '').toLowerCase();

  const rulesByLang: Record<string, Array<{ regex: RegExp; className: string }>> = {
    json: [
      { regex: /"(?:[^"\\]|\\.)*"\s*:/g, className: 'hl-key' },
      { regex: /"(?:[^"\\]|\\.)*"/g, className: 'hl-string' },
      { regex: /\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/g, className: 'hl-number' },
      { regex: /\b(true|false|null)\b/g, className: 'hl-literal' },
      { regex: /[{}\[\]:,]/g, className: 'hl-punct' },
    ],
    js: [
      { regex: /\/\/.*$/gm, className: 'hl-comment' },
      { regex: /"(?:[^"\\]|\\.)*"/g, className: 'hl-string' },
      { regex: /'(?:[^'\\]|\\.)*'/g, className: 'hl-string' },
      {
        regex: /`(?:[^`\\]|\\.)*`/g,
        className: 'hl-string',
      },
      {
        regex: /\b(const|let|var|function|return|if|else|for|while|switch|case|break|continue|class|extends|new|import|from|export|try|catch|finally|throw|async|await|true|false|null|undefined)\b/g,
        className: 'hl-keyword',
      },
      { regex: /\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/g, className: 'hl-number' },
      { regex: /\b(true|false|null|undefined)\b/g, className: 'hl-literal' },
    ],
    ts: [
      { regex: /\/\/.*$/gm, className: 'hl-comment' },
      { regex: /"(?:[^"\\]|\\.)*"/g, className: 'hl-string' },
      { regex: /'(?:[^'\\]|\\.)*'/g, className: 'hl-string' },
      {
        regex: /\b(interface|type|enum|namespace|implements|readonly|private|public|protected|string|number|boolean|unknown|any)\b/g,
        className: 'hl-keyword',
      },
      { regex: /\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/g, className: 'hl-number' },
      { regex: /\b(true|false|null|undefined)\b/g, className: 'hl-literal' },
    ],
    bash: [
      { regex: /^\s*#.*$/gm, className: 'hl-comment' },
      { regex: /\b(cd|ls|cat|npm|node|pnpm|yarn|git|curl|export|mkdir|rm|cp|mv|grep|awk|sed)\b/g, className: 'hl-keyword' },
      { regex: /"(?:[^"\\]|\\.)*"/g, className: 'hl-string' },
    ],
    shell: [
      { regex: /^\s*#.*$/gm, className: 'hl-comment' },
      { regex: /\b(cd|ls|cat|npm|node|pnpm|yarn|git|curl|export|mkdir|rm|cp|mv|grep|awk|sed)\b/g, className: 'hl-keyword' },
      { regex: /"(?:[^"\\]|\\.)*"/g, className: 'hl-string' },
    ],
    tsx: [
      { regex: /<\/?[A-Za-z][A-Za-z0-9-]*[^>]*>/g, className: 'hl-tag' },
      {
        regex: /\b(?:import|from|const|let|function|return|type|interface|class|props|React|useEffect|useState)\b/g,
        className: 'hl-keyword',
      },
      { regex: /"(?:[^"\\]|\\.)*"/g, className: 'hl-string' },
      { regex: /'(?:[^'\\]|\\.)*'/g, className: 'hl-string' },
      { regex: /\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/g, className: 'hl-number' },
    ],
    yaml: [{ regex: /:\s/g, className: 'hl-punct' }, { regex: /\b(true|false|null)\b/g, className: 'hl-literal' }],
  };

  const rules =
    rulesByLang[lang] ||
    rulesByLang[lang.startsWith('ts') ? 'ts' : lang === 'javascript' ? 'js' : 'json'];

  const groups = rules.map((rule) => `(${rule.regex.source})`);
  const combined = new RegExp(groups.join('|'), 'gm');
  const nodes: ReactNode[] = [];
  let last = 0;
  let tokenIndex = 0;

  while (true) {
    const match = combined.exec(text);
    if (!match) break;

    const token = match[0];
    if (match.index > last) {
      nodes.push(text.slice(last, match.index));
    }

    let ruleIndex = 0;
    for (let i = 1; i < match.length; i += 1) {
      if (match[i] !== undefined) {
        ruleIndex = i - 1;
        break;
      }
    }
    nodes.push(
      <span key={`hl-${tokenIndex}`} className={rules[ruleIndex]?.className}>
        {token}
      </span>,
    );
    last = match.index + token.length;
    tokenIndex += 1;
  }

  if (last < text.length) {
    nodes.push(text.slice(last));
  }

  return nodes.length ? nodes : [text];
}

function parsePlanSections(raw: string): { header: string; sections: PlanSection[] } {
  const lines = normalizePlanText(raw).split('\n').map((line) => line.trim()).filter(Boolean);
  let header = '';
  const sections: PlanSection[] = [];
  let current: PlanSection | null = null;

  const flush = () => {
    if (current && current.content.length > 0) {
      sections.push(current);
    }
    current = null;
  };

  const parseSectionTitle = (line: string): string | null => {
    if (line.startsWith('[요청]')) {
      header = line;
      return null;
    }

    const match = line.match(
      /^(?:##?\s*)?(?:\d+\)\s*)?(결정 요약|근거|리스크|실행 체크리스트|체크리스트)\b/i,
    );
    if (match) {
      return match[1] === '체크리스트' ? '실행 체크리스트' : match[1];
    }

    const numbered = line.match(/^\d+\)\s*(.+)$/);
    if (numbered) {
      const rawTitle = numbered[1].trim();
      const normalizedTitles = PLAN_SECTION_TITLES.map((title) =>
        title === '체크리스트' ? '실행 체크리스트' : title,
      );
      const knownTitle = normalizedTitles.find((title) => rawTitle.includes(title));
      return knownTitle ? knownTitle : rawTitle;
    }

    return null;
  };

  for (const line of lines) {
    const sectionTitle = parseSectionTitle(line);
    if (sectionTitle) {
      flush();
      current = { title: sectionTitle, content: [] };
      continue;
    }
    if (!current) {
      current = { title: '요약', content: [] };
    }
    current.content.push(line);
  }

  flush();

  return { header, sections };
}

function hasPlanFormat(raw: string) {
  return /(^|\n)\s*(\d+\)|\b결정 요약\b|\b근거\b|\b리스크\b|\b실행 체크리스트\b|\b실행 산출물\b|\b실행 완료 기준\b|\[요청\])/i.test(
    normalizePlanText(raw),
  );
}

function MarkdownBlock({ text, fallback, className }: {
  text: string;
  fallback: string;
  className?: string;
}): ReactNode {
  const safeText = text || fallback;
  return (
    <div className={`markdown-content ${className || ''}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          code(props: { inline?: boolean; className?: string; children?: ReactNode }) {
            const inline = props.inline || false;
            const className = props.className || '';
            const children = props.children || '';
            if (inline) {
              return (
                <code className={`md-inline-code ${className}`.trim()}>
                  {children}
                </code>
              );
            }
            const language = (className || '').replace(/^language-/, '');
            const highlighted = syntaxHighlight(String(children), language);
            return (
              <pre className={`md-code-block ${language ? `md-lang-${language}` : ''}`}>
                <code className={className || ''}>{highlighted}</code>
              </pre>
            );
          },
        }}
      >
        {safeText}
      </ReactMarkdown>
    </div>
  );
}

function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [detailAgent, setDetailAgent] = useState<AgentId | null>(null);
  const [detailViewMode, setDetailViewMode] = useState<'summary' | 'raw'>('raw');
  const buildEventSourceRef = useRef<EventSource | null>(null);

  const detailContentAgent = detailAgent ? state.agents[detailAgent] : null;
  const detailContentText = detailContentAgent
    ? extractReadableText(detailContentAgent.error || detailContentAgent.content)
    : '';
  const detailRawText = detailContentAgent ? detailContentAgent.error || detailContentAgent.content : '';
  const detailReadableText = detailContentText ? normalizePlanText(detailContentText) : '';
  const detailSummary = detailContentText ? summarizeForCard(detailContentText, 8) : '표시할 내용이 없습니다.';
  const finalPlan = parsePlanSections(state.finalOutput);
  const finalHasPlan = hasPlanFormat(state.finalOutput);

  const openDetail = (agentId: AgentId) => {
    setDetailAgent(agentId);
    setDetailViewMode('raw');
  };

  const closeBuildEventSource = () => {
    if (buildEventSourceRef.current) {
      buildEventSourceRef.current.close();
      buildEventSourceRef.current = null;
    }
  };

  useEffect(() => {
    if (!state.runId) return;

    const eventSource = new EventSource(`/api/stream/${state.runId}`);
    eventSource.addEventListener('agent_start', (e) => {
      const data = parseEventData<{ agentId: AgentId }>(e as MessageEvent);
      dispatch({ type: 'AGENT_START', agentId: data.agentId });
    });

    eventSource.addEventListener('agent_delta', (e) => {
      const data = parseEventData<{ agentId: AgentId; delta: string }>(e as MessageEvent);
      dispatch({ type: 'AGENT_DELTA', agentId: data.agentId, delta: data.delta });
    });

    eventSource.addEventListener('agent_done', (e) => {
      const data = parseEventData<{ agentId: AgentId; content: string }>(e as MessageEvent);
      dispatch({ type: 'AGENT_DONE', agentId: data.agentId, content: data.content });
    });

    eventSource.addEventListener('agent_error', (e) => {
      const data = parseEventData<{ agentId: AgentId; error: string }>(e as MessageEvent);
      dispatch({ type: 'AGENT_ERROR', agentId: data.agentId, error: data.error });
    });

    eventSource.addEventListener('done', () => {
      dispatch({ type: 'DONE' });
      eventSource.close();
    });

    eventSource.onerror = () => {
      if (eventSource.readyState === EventSource.CONNECTING) {
        dispatch({ type: 'ERROR', message: 'SSE 연결이 중단되었습니다. 서버 상태를 확인하세요.' });
        eventSource.close();
      }
    };

    return () => {
      eventSource.close();
    };
  }, [state.runId]);

  useEffect(() => {
    return () => {
      closeBuildEventSource();
    };
  }, []);

  const selectedCount = useMemo(
    () => Object.values(state.agents).filter((agent) => agent.selected).length,
    [state.agents],
  );
  const buildRunHint = useMemo(() => {
    if (!state.buildArtifact) {
      return 'cd <projectDir> && npm install && npm start';
    }
    const fromNotes = state.buildArtifact.notes.find((item) => item.startsWith('실행:'));
    if (fromNotes) {
      return fromNotes.replace('실행:', '').trim();
    }
    return `cd ${state.buildArtifact.projectDir} && npm install && npm start`;
  }, [state.buildArtifact]);

  const onRun = async () => {
    if (!state.prompt.trim() || state.isRunning) return;
    dispatch({ type: 'RESET_RUN', prompt: state.prompt });
    try {
      const response = await fetch('/api/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: state.prompt, tool: state.selectedTool }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || '실행 요청 실패');
      }
      dispatch({ type: 'RUN_OK', runId: data.runId });
    } catch (error) {
      dispatch({ type: 'ERROR', message: error instanceof Error ? error.message : '실행 요청 실패' });
    }
  };

  const onFinalize = async () => {
    const selected = Object.values(state.agents)
      .filter((agent) => agent.selected)
      .filter((agent) => agent.status === 'done')
      .map((agent) => ({ agentId: agent.id, content: agent.content }));
    if (selected.length === 0) {
      dispatch({
        type: 'ERROR',
        message: '최소 1개 이상의 완료된 에이전트를 채택해 주세요.',
      });
      return;
    }

    try {
      dispatch({ type: 'FINAL_START' });
      const response = await fetch('/api/finalize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: state.prompt, selected }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'finalize 실패');
      }
      dispatch({ type: 'FINAL_OK', final: data.final });
    } catch (error) {
      dispatch({
        type: 'ERROR',
        message: error instanceof Error ? error.message : 'finalize 실패',
      });
    }
  };

  const onBuild = async () => {
    const selected = Object.values(state.agents)
      .filter((agent) => agent.selected)
      .filter((agent) => agent.status === 'done')
      .map((agent) => ({ agentId: agent.id, content: agent.content }));
    if (selected.length === 0) {
      dispatch({ type: 'BUILD_ERROR', message: 'build할 에이전트를 먼저 채택해 주세요.' });
      return;
    }
    if (!state.finalOutput.trim()) {
      dispatch({ type: 'BUILD_ERROR', message: '먼저 Finalize를 완료한 뒤 Build를 실행해 주세요.' });
      return;
    }

    try {
      dispatch({ type: 'BUILD_START' });
      closeBuildEventSource();
      const response = await fetch('/api/build', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: state.prompt,
          finalText: state.finalOutput,
          selected,
          tool: state.buildTool,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'build 실패');
      }

      const buildId = (data as { buildId: string }).buildId;
      if (!buildId) {
        throw new Error('buildId가 없습니다.');
      }

      const eventSource = new EventSource(`/api/build-stream/${buildId}`);
      buildEventSourceRef.current = eventSource;
      let completed = false;

      eventSource.addEventListener('build_start', (event) => {
        const data = parseEventData<{
          buildId: string;
          output?: string;
        }>(event as MessageEvent);
        if (data.output) {
          dispatch({ type: 'BUILD_LOG', output: data.output });
        }
      });

      eventSource.addEventListener('build_delta', (event) => {
        const data = parseEventData<{
          buildId: string;
          delta: string;
        }>(event as MessageEvent);
        if (data.delta) {
          dispatch({ type: 'BUILD_LOG', output: data.delta });
        }
      });

      eventSource.addEventListener('build_done', (event) => {
        const data = parseEventData<{
          build?: State['buildArtifact'];
          output?: string;
        }>(event as MessageEvent);
        if (!data.build) {
          completed = true;
          dispatch({
            type: 'BUILD_ERROR',
            message: '빌드가 완료되었지만 산출물을 받지 못했습니다.',
          });
          eventSource.close();
          buildEventSourceRef.current = null;
          return;
        }
        dispatch({
          type: 'BUILD_OK',
          build: data.build,
          output: data.output || '빌드가 완료되었습니다.',
        });
        completed = true;
        eventSource.close();
        buildEventSourceRef.current = null;
      });

      eventSource.addEventListener('build_error', (event) => {
        const data = parseEventData<{ error: string; output?: string }>(event as MessageEvent);
        if (data.output) {
          dispatch({ type: 'BUILD_LOG', output: data.output });
        }
        dispatch({
          type: 'BUILD_ERROR',
          message: data.error || 'build 실패',
        });
        completed = true;
        eventSource.close();
        buildEventSourceRef.current = null;
      });

      eventSource.onerror = () => {
        if (!completed) {
          dispatch({ type: 'BUILD_ERROR', message: '빌드 스트림 연결이 중단되었습니다.' });
        }
        eventSource.close();
        buildEventSourceRef.current = null;
      };
    } catch (error) {
      dispatch({
        type: 'BUILD_ERROR',
        message: error instanceof Error ? error.message : 'build 실패',
      });
    }
  };

  const statusClass = (status: AgentStatus) =>
    status === 'running' ? 'agent-card running' : status === 'done' ? 'agent-card done' : status === 'error' ? 'agent-card error' : 'agent-card';

  return (
    <div className="page">
      <section className="panel">
        <h1>멀티 에이전트 의견 수집</h1>
        <label htmlFor="prompt">프로젝트 목표/요구사항</label>
        <textarea
          id="prompt"
          value={state.prompt}
          onChange={(event) => dispatch({ type: 'PROMPT', value: event.target.value })}
          placeholder="예: 신규 API를 추가할 때 보안, 테스트, 배포 전략까지 반영한 의견을 모아줘."
          rows={5}
        />
        <div className="toolbar">
          <label htmlFor="tool">기본 CLI</label>
          <select
            id="tool"
            value={state.selectedTool}
            onChange={(event) => dispatch({ type: 'TOOL', value: event.target.value as AgentTool })}
          >
            <option value="gemini">gemini (기본)</option>
            <option value="codex">codex (옵션)</option>
          </select>
          <button onClick={onRun} disabled={state.isRunning || !state.prompt.trim()}>
            {state.isRunning ? '실행 중...' : 'Run'}
          </button>
        </div>
        {state.errorMessage && <p className="error-line">{state.errorMessage}</p>}
      </section>

      <section className="panel card-grid">
        {AGENTS.map((agent) => {
          const current = state.agents[agent.id];
          const canSelect = current.status === 'done';
          const cardSummary = summarizeForCard(extractReadableText(current.error || current.content), 5);
          return (
            <article key={agent.id} className={statusClass(current.status)}>
              <header>
                <h2>{agent.label}</h2>
                <span className="status-pill">
                  {current.status}
                  {current.status === 'running' && <span className="dot" />}
                </span>
              </header>
              <div className="agent-summary">
                <MarkdownBlock text={cardSummary} fallback="아직 응답이 없습니다." />
              </div>
              <div className="agent-body-meta">
                {isJsonOnlyResponse(current.error || current.content)
                  ? '구조화 응답입니다. 상세 보기에서 원문 확인 권장'
                  : `${current.error || current.content ? '요약 표시 중' : '응답 대기 중'}`}
              </div>
              <div className="agent-actions">
                <button
                  className="detail-btn"
                  onClick={() => openDetail(agent.id)}
                  disabled={current.status !== 'done' && current.status !== 'error'}
                >
                  상세 보기
                </button>
                <label>
                  <input
                    type="checkbox"
                    checked={current.selected}
                    disabled={!canSelect}
                    onChange={() => dispatch({ type: 'TOGGLE_SELECT', agentId: agent.id })}
                  />
                  채택
                </label>
              </div>
            </article>
          );
        })}
      </section>

      {detailContentAgent && (
        <div className="agent-modal-backdrop" onClick={() => setDetailAgent(null)}>
          <div className="agent-modal" onClick={(event) => event.stopPropagation()}>
            <header className="agent-modal-header">
              <h3>{detailContentAgent.label} 상세 의견</h3>
              <button onClick={() => setDetailAgent(null)} className="detail-btn">
                닫기
              </button>
            </header>
            <div className="agent-modal-toolbar">
              <button
                onClick={() => setDetailViewMode('summary')}
                className={detailViewMode === 'summary' ? 'detail-btn active' : 'detail-btn'}
              >
                정리 보기
              </button>
              <button
                onClick={() => setDetailViewMode('raw')}
                className={detailViewMode === 'raw' ? 'detail-btn active' : 'detail-btn'}
              >
                원본 보기
              </button>
            </div>
            <div className="agent-modal-body">
              {detailViewMode === 'summary' ? (
                <MarkdownBlock text={detailSummary} fallback="표시할 내용이 없습니다." />
              ) : (
                <MarkdownBlock
                  text={detailReadableText || detailRawText || '표시할 내용이 없습니다.'}
                  fallback="표시할 내용이 없습니다."
                />
              )}
            </div>
          </div>
        </div>
      )}

      <section className="panel">
        <div className="toolbar">
          <label htmlFor="build-tool">빌드 CLI</label>
          <select
            id="build-tool"
            value={state.buildTool}
            onChange={(event) => dispatch({ type: 'BUILD_TOOL', value: event.target.value as AgentTool })}
          >
            <option value="gemini">gemini</option>
            <option value="codex">codex</option>
          </select>
          <button onClick={onFinalize} disabled={state.isRunning || state.isFinalizing || selectedCount === 0}>
            {state.isFinalizing ? '최종 반영 중...' : 'Finalize'}
          </button>
          <button onClick={onBuild} disabled={state.isRunning || state.isFinalizing || state.isBuilding || selectedCount === 0 || !state.finalOutput}>
            {state.isBuilding ? 'Build 생성 중...' : 'Build 프로젝트'}
          </button>
        </div>
        <div className="final-output">
          {finalHasPlan ? (
            <div className="final-plan">
              {finalPlan.header && <div className="final-plan-header">{finalPlan.header}</div>}
              {finalPlan.sections.map((section, index) => (
                <article key={`${section.title}-${index}`} className="final-plan-section">
                  <h3>{section.title}</h3>
                  <MarkdownBlock text={section.content.join('\n') || '내용이 비어 있습니다.'} fallback="내용이 비어 있습니다." />
                </article>
              ))}
            </div>
          ) : (
            <MarkdownBlock text={state.finalOutput} fallback="최종 결과가 여기에 표시됩니다." />
          )}
        </div>
      </section>

      {(state.isBuilding || state.buildArtifact || state.buildOutput || state.buildError) && (
        <section className="panel">
          <h2>{state.isBuilding ? 'Build 진행 로그' : 'Build 결과'}</h2>
          <p className="meta-line">상태: {state.isBuilding ? '진행 중' : '완료'}</p>
          {state.buildError && <p className="error-line">실패: {state.buildError}</p>}
          <div className="build-log-view">
            <MarkdownBlock
              text={state.buildOutput || '빌드 로그가 없습니다.'}
              fallback="빌드 로그가 없습니다."
              className="build-log-markdown"
            />
          </div>
          {!state.isBuilding && state.buildArtifact && (
            <>
              <p className="meta-line">
                프로젝트: {state.buildArtifact.request} / 생성: {state.buildArtifact.generatedAt}
              </p>
              <p className="meta-line">저장 경로: {state.buildArtifact.projectDir}</p>
              <p className="meta-line">
                실행 예시: <code>{buildRunHint}</code>
              </p>
              <p className="meta-line">파일 개수: {state.buildArtifact.fileCount}</p>
              <div className="build-files">
                <h3>생성 파일</h3>
                <ul>
                  {state.buildArtifact.files.map((file) => (
                    <li key={file}>{file}</li>
                  ))}
                </ul>
              </div>
              {(state.buildArtifact.notes.length > 0 || state.buildArtifact.warnings.length > 0) && (
                <div className="build-notes">
                  {state.buildArtifact.notes.length > 0 && (
                    <>
                      <h3>Notes</h3>
                      <ul>
                        {state.buildArtifact.notes.map((note) => (
                          <li key={note}>{note}</li>
                        ))}
                      </ul>
                    </>
                  )}
                  {state.buildArtifact.warnings.length > 0 && (
                    <>
                      <h3>Warnings</h3>
                      <ul>
                        {state.buildArtifact.warnings.map((warning) => (
                          <li key={warning}>{warning}</li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      )}

      </div>
    );
  }

export default App;
