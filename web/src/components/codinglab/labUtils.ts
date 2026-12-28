import { ChallengeManifest, CodingSession } from './api';

export type DifficultyKey = 'beginner' | 'intermediate' | 'advanced';

export const DIFFICULTY_RANK: Record<string, number> = {
  beginner: 0,
  intermediate: 1,
  advanced: 2,
};

export interface DifficultyMeta {
  label: string;
  dot: string;
  text: string;
  bg: string;
  border: string;
}

export function getDifficultyMeta(difficulty: string): DifficultyMeta {
  const key = (difficulty || '').toLowerCase();
  if (key === 'beginner') {
    return {
      label: 'Beginner',
      dot: 'bg-ok',
      text: 'text-ok',
      bg: 'bg-ok-bg',
      border: 'border-ok-line',
    };
  }
  if (key === 'advanced') {
    return {
      label: 'Advanced',
      dot: 'bg-bad',
      text: 'text-bad',
      bg: 'bg-bad-bg',
      border: 'border-bad-line',
    };
  }
  return {
    label: difficulty ? difficulty.charAt(0).toUpperCase() + difficulty.slice(1) : 'Intermediate',
    dot: 'bg-warn',
    text: 'text-warn',
    bg: 'bg-warn-bg',
    border: 'border-warn-line',
  };
}

export interface RepoPresentation {
  name: string;
  shortTag: string;
  monogram: string;
  stack: string[];
  accentBg: string;
  accentText: string;
  accentBorder: string;
}

const KNOWN_REPOS: Record<string, RepoPresentation> = {
  'node-express-boilerplate': {
    name: 'Node Express API',
    shortTag: 'Express · MongoDB',
    monogram: 'EX',
    stack: ['JavaScript', 'Express', 'MongoDB'],
    accentBg: 'bg-ok-bg',
    accentText: 'text-ok',
    accentBorder: 'border-ok-line',
  },
  'node-express-postgres-boilerplate': {
    name: 'Node Express + Postgres',
    shortTag: 'TypeScript · PostgreSQL',
    monogram: 'PG',
    stack: ['TypeScript', 'Express', 'PostgreSQL'],
    accentBg: 'bg-info-bg',
    accentText: 'text-info',
    accentBorder: 'border-info-line',
  },
  'react-shopping-cart': {
    name: 'React Shopping Cart',
    shortTag: 'TypeScript · React',
    monogram: 'RC',
    stack: ['TypeScript', 'React', 'Redux'],
    accentBg: 'bg-warn-bg',
    accentText: 'text-warn',
    accentBorder: 'border-warn-line',
  },
  'spring-boot-tasks': {
    name: 'Spring Boot Task API',
    shortTag: 'Java 21 · Spring Boot · H2',
    monogram: 'SB',
    stack: ['Java', 'Spring Boot', 'JPA', 'Maven'],
    accentBg: 'bg-ok-bg',
    accentText: 'text-ok',
    accentBorder: 'border-ok-line',
  },
};

export function getRepoPresentation(ch: ChallengeManifest): RepoPresentation {
  const known = KNOWN_REPOS[ch.id];
  if (known) return known;

  const words = ch.id
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1));
  const name = words.join(' ') || ch.title;
  const mono = words.slice(0, 2).map((w) => w[0]).join('').toUpperCase() || 'CL';
  const svcNames = Object.keys(ch.services || {}).filter((s) => s !== 'app');
  const stack = [
    ch.language ? ch.language.charAt(0).toUpperCase() + ch.language.slice(1) : 'Code',
    ...svcNames.map((s) => s.charAt(0).toUpperCase() + s.slice(1)),
  ];
  return {
    name,
    shortTag: stack.join(' · '),
    monogram: mono,
    stack,
    accentBg: 'bg-card',
    accentText: 'text-ink-2',
    accentBorder: 'border-hair-strong',
  };
}

/** Strips the redundant repository prefix from a challenge title for display inside a grouped track. */
export function shortChallengeTitle(title: string, repoName: string): string {
  const parts = title.split(/\s[—–-]\s/);
  if (parts.length > 1) return parts.slice(1).join(' — ').trim();
  if (title.toLowerCase() === repoName.toLowerCase()) return 'Core Defects';
  return title;
}

export interface ChallengeStats {
  attempts: number;
  solved: boolean;
  bestPassed: number;
  bestTotal: number;
  bestEvalScore: number | null;
  lastRunAt: string | null;
  lastSessionId: string | null;
}

export function buildChallengeStatsMap(history: CodingSession[]): Record<string, ChallengeStats> {
  const map: Record<string, ChallengeStats> = {};
  for (const run of history) {
    const key = `${run.challenge_id}@${run.challenge_version}`;
    const existing = map[key] || {
      attempts: 0,
      solved: false,
      bestPassed: 0,
      bestTotal: 0,
      bestEvalScore: null,
      lastRunAt: null,
      lastSessionId: null,
    };
    existing.attempts += 1;
    if (run.total_tests > 0 && run.failed_tests === 0) {
      existing.solved = true;
    }
    if (
      run.total_tests > 0 &&
      (run.passed_tests > existing.bestPassed ||
        (run.passed_tests === existing.bestPassed && run.total_tests > existing.bestTotal))
    ) {
      existing.bestPassed = run.passed_tests;
      existing.bestTotal = run.total_tests;
    }
    if (run.eval_status === 'ready' && typeof run.eval_score === 'number') {
      existing.bestEvalScore =
        existing.bestEvalScore === null
          ? run.eval_score
          : Math.max(existing.bestEvalScore, run.eval_score);
    }
    if (!existing.lastRunAt || Date.parse(run.created_at) > Date.parse(existing.lastRunAt)) {
      existing.lastRunAt = run.created_at;
      existing.lastSessionId = run.id;
    }
    map[key] = existing;
  }
  return map;
}

export function formatUsedDuration(startedAt?: string, endedAt?: string): string {
  if (!startedAt || !endedAt) return '—';
  const sec = Math.max(0, Math.floor((Date.parse(endedAt) - Date.parse(startedAt)) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    return `${h}h ${m % 60}m`;
  }
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

export function flattenFilePaths(nodes: { path: string; is_dir: boolean; children?: any[] }[]): string[] {
  const out: string[] = [];
  const walk = (list: { path: string; is_dir: boolean; children?: any[] }[]) => {
    for (const n of list) {
      if (n.is_dir) {
        if (n.children) walk(n.children);
      } else {
        out.push(n.path);
      }
    }
  };
  walk(nodes);
  return out.sort((a, b) => a.localeCompare(b));
}

export function getFileAccentClass(filePath: string): string {
  const low = filePath.toLowerCase();
  if (low.endsWith('.tsx') || low.endsWith('.jsx')) return 'text-info';
  if (low.endsWith('.ts')) return 'text-[#6ba3e8]';
  if (low.endsWith('.js') || low.endsWith('.mjs') || low.endsWith('.cjs')) return 'text-warn';
  if (low.endsWith('.json')) return 'text-ok';
  if (low.endsWith('.css') || low.endsWith('.scss') || low.endsWith('.html')) return 'text-[#d497b8]';
  if (low.endsWith('.md')) return 'text-ink-2';
  if (low.endsWith('.yml') || low.endsWith('.yaml')) return 'text-bad';
  return 'text-ink-3';
}

export function scoreColorHex(score: number): string {
  if (score >= 80) return '#4cc38a';
  if (score >= 60) return '#8ab0ec';
  if (score >= 40) return '#e5b55c';
  return '#e57b7b';
}
