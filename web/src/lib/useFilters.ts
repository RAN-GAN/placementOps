import { useCallback, useEffect, useState } from 'react';
import { Placement, PracticeModuleID } from '../types';

export type ViewId =
  | 'today'
  | 'pipeline'
  | 'table'
  | 'insights'
  | 'resumes'
  | 'mock-interview'
  | 'soft-skills'
  | 'coding-lab'
  | 'prep-mcq'
  | 'prep-coding'
  | 'prep-courses'
  | 'prep-companies'
  | 'onboarding';
export type SortKey = 'recent' | 'deadline' | 'fit' | 'package' | 'company';

export interface Filters {
  q: string;
  verdict: string; // ALL | ELIGIBLE | BORDERLINE | INELIGIBLE
  status: string;  // ALL or specific
  sort: SortKey;
}

const DEFAULT: Filters = { q: '', verdict: 'ALL', status: 'ALL', sort: 'recent' };

function parseHash(): {
  view: ViewId;
  driveId: number | null;
  resumeId: number | null;
  moduleId: PracticeModuleID | null;
  prepId: number | null;
  prepSlug: string | null;
  prepLesson: string | null;
  prepMode: string | null;
  modal: string | null;
  filters: Filters;
} {
  const raw = window.location.hash.replace(/^#/, '');
  const [pathPart, queryPart] = raw.split('?');
  const path = (pathPart || '').toLowerCase();
  const params = new URLSearchParams(queryPart || '');
  const idMatch = raw.match(/[?&]id=(\d+)/);
  const driveId = params.get('drive') ? parseInt(params.get('drive')!, 10) : (!path.startsWith('prep-') && idMatch ? parseInt(idMatch[1], 10) : null);
  const resumeParam = params.get('resume');
  const resumeId = resumeParam ? parseInt(resumeParam, 10) : null;
  const moduleParam = params.get('module') as PracticeModuleID | null;
  const prepIdParam = params.get('prepId') || (path.startsWith('prep-') ? params.get('id') : null);
  const prepId = prepIdParam ? parseInt(prepIdParam, 10) : null;
  const prepSlug = params.get('slug');
  const prepLesson = params.get('lesson');
  const prepMode = params.get('mode');
  const modal = raw.includes('modal=add') ? 'add' : params.get('modal');

  let view: ViewId = 'pipeline';
  if (path.includes('onboarding') || path === 'setup') view = 'onboarding';
  else if (path === 'prep-mcq') view = 'prep-mcq';
  else if (path === 'prep-coding') view = 'prep-coding';
  else if (path === 'prep-courses') view = 'prep-courses';
  else if (path === 'prep-companies') view = 'prep-companies';
  else if (path.includes('today')) view = 'today';
  else if (path.includes('resume')) view = 'resumes';
  else if (path.includes('mock-interview') || path.includes('interview')) view = 'mock-interview';
  else if (path.includes('soft-skills') || path.includes('readiness') || path.includes('practice')) view = 'soft-skills';
  else if (path.includes('coding-lab') || path.includes('codinglab')) view = 'coding-lab';
  else if (path.includes('pipeline') || path === 'kanban' || path === '') view = 'pipeline';
  else if (path.includes('table')) view = 'table';
  else if (path.includes('insights') || path === 'analytics') view = 'insights';

  const filters: Filters = {
    q: params.get('q') || '',
    verdict: params.get('verdict') || 'ALL',
    status: params.get('status') || 'ALL',
    sort: (params.get('sort') as SortKey) || 'recent',
  };
  return {
    view,
    driveId: driveId && Number.isFinite(driveId) ? driveId : null,
    resumeId: resumeId && Number.isFinite(resumeId) ? resumeId : null,
    moduleId: moduleParam || null,
    prepId: prepId && Number.isFinite(prepId) ? prepId : null,
    prepSlug: prepSlug || null,
    prepLesson: prepLesson || null,
    prepMode: prepMode || null,
    modal,
    filters,
  };
}

function buildHash(
  view: ViewId,
  filters: Filters,
  driveId?: number | null,
  modal?: string | null,
  resumeId?: number | null,
  moduleId?: PracticeModuleID | null,
  prepOpts?: { prepId?: number | null; prepSlug?: string | null; prepLesson?: string | null; prepMode?: string | null },
): string {
  const params = new URLSearchParams();
  if (filters.q) params.set('q', filters.q);
  if (filters.verdict !== 'ALL') params.set('verdict', filters.verdict);
  if (filters.status !== 'ALL') params.set('status', filters.status);
  if (filters.sort !== 'recent') params.set('sort', filters.sort);
  if (driveId) params.set('drive', String(driveId));
  if (resumeId) params.set('resume', String(resumeId));
  if (moduleId) params.set('module', moduleId);
  if (prepOpts?.prepId) params.set('prepId', String(prepOpts.prepId));
  if (prepOpts?.prepSlug) params.set('slug', prepOpts.prepSlug);
  if (prepOpts?.prepLesson) params.set('lesson', prepOpts.prepLesson);
  if (prepOpts?.prepMode) params.set('mode', prepOpts.prepMode);
  if (modal) params.set('modal', modal);
  const qs = params.toString();
  return `#${view}${qs ? `?${qs}` : ''}`;
}

export function useHashRoute() {
  const [state, setState] = useState(parseHash);

  useEffect(() => {
    const onHash = () => setState(parseHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const navigate = useCallback((
    view: ViewId,
    filters?: Partial<Filters>,
    opts?: {
      driveId?: number | null;
      resumeId?: number | null;
      moduleId?: PracticeModuleID | null;
      prepId?: number | null;
      prepSlug?: string | null;
      prepLesson?: string | null;
      prepMode?: string | null;
      modal?: string | null;
      replace?: boolean;
    },
  ) => {
    const nextFilters = { ...(filters ? { ...DEFAULT, ...state.filters, ...filters } : state.filters) };
    const hash = buildHash(
      view,
      nextFilters,
      opts?.driveId ?? null,
      opts?.modal ?? null,
      opts?.resumeId ?? null,
      opts?.moduleId ?? null,
      {
        prepId: opts?.prepId ?? null,
        prepSlug: opts?.prepSlug ?? null,
        prepLesson: opts?.prepLesson ?? null,
        prepMode: opts?.prepMode ?? null,
      },
    );
    if (opts?.replace) {
      history.replaceState(null, '', hash);
      setState(parseHash());
    } else {
      window.location.hash = hash;
    }
  }, [state.filters]);

  const setFilters = useCallback((patch: Partial<Filters>) => {
    navigate(state.view, patch, {
      driveId: state.driveId,
      resumeId: state.resumeId,
      moduleId: state.moduleId,
      prepId: state.prepId,
      prepSlug: state.prepSlug,
      prepLesson: state.prepLesson,
      prepMode: state.prepMode,
      modal: state.modal,
      replace: true,
    });
  }, [navigate, state.view, state.driveId, state.resumeId, state.moduleId, state.prepId, state.prepSlug, state.prepLesson, state.prepMode, state.modal]);

  const openDrive = useCallback((id: number) => {
    navigate(state.view, state.filters, { driveId: id, modal: null });
  }, [navigate, state.view, state.filters]);

  const closeDrive = useCallback(() => {
    navigate(state.view, state.filters, { driveId: null, modal: null, replace: true });
  }, [navigate, state.view, state.filters]);

  const openResume = useCallback((resumeId?: number | null) => {
    navigate('resumes', state.filters, { driveId: null, resumeId: resumeId ?? null, modal: null });
  }, [navigate, state.filters]);

  const openMockInterview = useCallback((driveId?: number | null, opts?: { prepProblemId?: number | null }) => {
    navigate('mock-interview', state.filters, {
      driveId: driveId ?? null,
      prepId: opts?.prepProblemId ?? null,
      resumeId: null,
      modal: null,
    });
  }, [navigate, state.filters]);

  const openSoftSkills = useCallback((moduleId?: PracticeModuleID | null, driveId?: number | null) => {
    navigate('soft-skills', state.filters, {
      driveId: driveId ?? null,
      resumeId: null,
      moduleId: moduleId ?? null,
      modal: null,
    });
  }, [navigate, state.filters]);

  const openPrepMCQ = useCallback((opts?: { assessmentId?: number | null; slug?: string | null }) => {
    navigate('prep-mcq', state.filters, {
      prepId: opts?.assessmentId ?? null,
      prepSlug: opts?.slug ?? null,
    });
  }, [navigate, state.filters]);

  const openPrepCoding = useCallback((opts?: { questionId?: number | null; companySlug?: string | null; mode?: 'dsa' | 'sql' }) => {
    navigate('prep-coding', state.filters, {
      prepId: opts?.questionId ?? null,
      prepSlug: opts?.companySlug ?? null,
      prepMode: opts?.mode ?? null,
    });
  }, [navigate, state.filters]);

  const openPrepCourses = useCallback((opts?: { slug?: string | null; lessonId?: string | null; mode?: string | null }) => {
    navigate('prep-courses', state.filters, {
      prepSlug: opts?.slug ?? null,
      prepLesson: opts?.lessonId ?? null,
      prepMode: opts?.mode ?? null,
    });
  }, [navigate, state.filters]);

  const openPrepCompanies = useCallback((slug?: string | null) => {
    navigate('prep-companies', state.filters, {
      prepSlug: slug ?? null,
    });
  }, [navigate, state.filters]);

  const openAdd = useCallback(() => navigate(state.view, state.filters, { driveId: state.driveId, modal: 'add' }), [navigate, state.view, state.filters, state.driveId]);
  const closeAdd = useCallback(() => navigate(state.view, state.filters, { driveId: state.driveId, modal: null, replace: true }), [navigate, state.view, state.filters, state.driveId]);

  return {
    ...state,
    navigate,
    setFilters,
    openDrive,
    closeDrive,
    openResume,
    openMockInterview,
    openSoftSkills,
    openPrepMCQ,
    openPrepCoding,
    openPrepCourses,
    openPrepCompanies,
    openAdd,
    closeAdd,
  };
}

export function applyFilters(placements: Placement[], filters: Filters): Placement[] {
  const q = filters.q.trim().toLowerCase();
  const parse = (s?: string) => {
    if (!s) return null;
    const d = new Date(s.trim().replace(' ', 'T'));
    return isNaN(d.getTime()) ? null : d;
  };

  return placements.filter((p) => {
    if (filters.verdict !== 'ALL' && p.eligibility_verdict !== filters.verdict) return false;
    if (filters.status !== 'ALL' && p.status !== filters.status) return false;
    if (q) {
      const hay = `${p.company_name} ${p.role} ${p.ctc} ${p.location} ${p.tier}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }).sort((a, b) => {
    switch (filters.sort) {
      case 'deadline': {
        const da = parse(a.deadline)?.getTime() ?? Number.POSITIVE_INFINITY;
        const db = parse(b.deadline)?.getTime() ?? Number.POSITIVE_INFINITY;
        return da - db;
      }
      case 'fit': return (b.match_score || 0) - (a.match_score || 0);
      case 'package': return (b.ctc_numeric || 0) - (a.ctc_numeric || 0);
      case 'company': return a.company_name.localeCompare(b.company_name);
      default: return b.id - a.id;
    }
  });
}

export function formatRelativeDeadline(value?: string): { label: string; state: 'none' | 'past' | 'urgent' | 'soon' | 'later' } {
  if (!value || !value.trim()) return { label: 'No deadline', state: 'none' };
  const d = new Date(value.trim().replace(' ', 'T'));
  if (isNaN(d.getTime())) return { label: value, state: 'later' };
  const diffMs = d.getTime() - Date.now();
  const abs = Math.abs(diffMs);
  const mins = Math.round(abs / 60000);
  const hrs = Math.round(abs / 3600000);
  const days = Math.round(abs / 86400000);
  const fmt = (n: number, u: string) => `${n}${u}`;
  const span = days >= 1 ? fmt(days, 'd') : hrs >= 1 ? fmt(hrs, 'h') : fmt(Math.max(1, mins), 'm');
  if (diffMs < 0) return { label: `${span} ago`, state: 'past' };
  if (diffMs <= 48 * 3600000) return { label: `in ${span}`, state: 'urgent' };
  if (diffMs <= 7 * 86400000) return { label: `in ${span}`, state: 'soon' };
  return { label: `in ${span}`, state: 'later' };
}
