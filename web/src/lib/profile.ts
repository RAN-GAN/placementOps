import { CandidateProfile } from '../types';

export const KNOWN_TOP_LEVEL = new Set([
  'name',
  'email',
  'phone',
  'location',
  'linkedin',
  'github',
  'portfolio',
  'coding_profiles',
  'education',
  'preferences',
  'skills',
  'projects',
  'experience',
  'certifications',
  'resume',
  'onboarding_completed',
]);

export const SKILL_LABELS: Record<string, string> = {
  languages: 'Languages',
  frontend: 'Frontend',
  backend: 'Backend',
  databases: 'Databases',
  tools_and_devops: 'Tools & DevOps',
  systems_networking: 'Systems & Networking',
  security: 'Security',
  core_cs: 'Core CS',
};

export const EMPTY_PROFILE_TEMPLATE: CandidateProfile = {
  name: '',
  email: '',
  phone: '',
  location: '',
  linkedin: '',
  github: '',
  portfolio: '',
  coding_profiles: {
    leetcode: '',
    codeforces: '',
    hackerrank: '',
  },
  education: {
    college: '',
    degree: '',
    branch: '',
    branch_code: '',
    graduation_year: new Date().getFullYear() + 1,
    current_semester: undefined,
    cgpa: undefined as unknown as number,
    tenth_percentage: undefined,
    twelfth_percentage: undefined,
    active_backlogs: undefined as unknown as number,
    history_of_backlogs: undefined,
  },
  preferences: {
    target_roles: [],
    min_ctc_lpa: undefined,
    preferred_locations: [],
    job_types: [],
  },
  skills: {
    languages: [],
    frontend: [],
    backend: [],
    databases: [],
    tools_and_devops: [],
    core_cs: [],
  },
  projects: [],
  experience: [],
  certifications: [],
};

export const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

export function withPath(obj: any, path: (string | number)[], value: unknown): any {
  const next = clone(obj ?? {});
  let cur: any = next;
  for (let i = 0; i < path.length - 1; i += 1) {
    const key = path[i];
    if (cur[key] == null || typeof cur[key] !== 'object') {
      cur[key] = typeof path[i + 1] === 'number' ? [] : {};
    }
    cur = cur[key];
  }
  cur[path[path.length - 1]] = value;
  return next;
}

export const asString = (value: unknown): string =>
  typeof value === 'string' ? value : value == null ? '' : String(value);

export const asNumber = (value: unknown): number | '' =>
  typeof value === 'number' && Number.isFinite(value)
    ? value
    : value === '' || value == null
      ? ''
      : Number.isFinite(Number(value))
        ? Number(value)
        : '';

export const asStringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.map(asString) : [];

export const asObjectList = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? (value.filter((entry) => entry && typeof entry === 'object' && !Array.isArray(entry)) as Record<string, unknown>[])
    : [];

export const prettyKey = (key: string) =>
  key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

export function validateProfile(payload: any): string {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return 'Profile must be a JSON object.';
  }
  if (!asString(payload.name).trim()) return 'Name is required.';
  const email = asString(payload.email).trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return 'Email address looks invalid.';
  }
  if (!payload.education || typeof payload.education !== 'object') {
    return 'Education section is required.';
  }
  if (!payload.skills || typeof payload.skills !== 'object') {
    return 'Skills section is required.';
  }
  const cgpa = asNumber(payload.education.cgpa);
  if (cgpa !== '' && (cgpa < 0 || cgpa > 10)) {
    return 'CGPA must be between 0 and 10.';
  }
  const tenth = asNumber(payload.education.tenth_percentage);
  if (tenth !== '' && (tenth < 0 || tenth > 100)) {
    return '10th percentage must be between 0 and 100.';
  }
  const twelfth = asNumber(payload.education.twelfth_percentage);
  if (twelfth !== '' && (twelfth < 0 || twelfth > 100)) {
    return '12th percentage must be between 0 and 100.';
  }
  const year = asNumber(payload.education.graduation_year);
  if (year === '' || !Number.isInteger(year) || year < 1950 || year > 2100) {
    return 'Graduation year must be a four-digit year.';
  }
  const backlogs = asNumber(payload.education.active_backlogs);
  if (backlogs !== '' && backlogs < 0) {
    return 'Active backlogs cannot be negative.';
  }
  return '';
}

export interface MissingFieldItem {
  path: string;
  label: string;
  group: 'identity' | 'education' | 'preferences' | 'skills';
  required: boolean;
}

const isBlankOrPlaceholder = (value: unknown, placeholder?: string): boolean => {
  const s = asString(value).trim();
  if (!s) return true;
  if (placeholder && s.toLowerCase() === placeholder.toLowerCase()) return true;
  if (s.includes('your-handle') || s.toLowerCase() === 'city, country') return true;
  return false;
};

const hasExplicitNumber = (value: unknown): boolean =>
  typeof value === 'number' && Number.isFinite(value);

export function detectMissingProfileFields(profile: any): MissingFieldItem[] {
  const p = profile || {};
  const edu = p.education || {};
  const prefs = p.preferences || {};
  const skills = p.skills || {};
  const missing: MissingFieldItem[] = [];

  if (isBlankOrPlaceholder(p.name, 'Your Name')) {
    missing.push({ path: 'name', label: 'Full name', group: 'identity', required: true });
  }
  const email = asString(p.email).trim();
  if (isBlankOrPlaceholder(email, 'you@example.com') || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    missing.push({ path: 'email', label: 'Email', group: 'identity', required: true });
  }
  if (isBlankOrPlaceholder(p.phone)) {
    missing.push({ path: 'phone', label: 'Phone', group: 'identity', required: false });
  }
  if (isBlankOrPlaceholder(p.location)) {
    missing.push({ path: 'location', label: 'Location', group: 'identity', required: false });
  }
  if (isBlankOrPlaceholder(p.linkedin)) {
    missing.push({ path: 'linkedin', label: 'LinkedIn', group: 'identity', required: false });
  }
  if (isBlankOrPlaceholder(p.github)) {
    missing.push({ path: 'github', label: 'GitHub', group: 'identity', required: false });
  }

  if (isBlankOrPlaceholder(edu.college, 'Your College')) {
    missing.push({ path: 'education.college', label: 'College', group: 'education', required: true });
  }
  if (isBlankOrPlaceholder(edu.degree)) {
    missing.push({ path: 'education.degree', label: 'Degree', group: 'education', required: true });
  }
  if (isBlankOrPlaceholder(edu.branch)) {
    missing.push({ path: 'education.branch', label: 'Branch', group: 'education', required: true });
  }
  if (isBlankOrPlaceholder(edu.branch_code)) {
    missing.push({ path: 'education.branch_code', label: 'Branch code', group: 'education', required: true });
  }
  if (!(typeof edu.cgpa === 'number' && edu.cgpa > 0 && edu.cgpa <= 10)) {
    missing.push({ path: 'education.cgpa', label: 'CGPA', group: 'education', required: true });
  }
  if (!(typeof edu.graduation_year === 'number' && Number.isInteger(edu.graduation_year) && edu.graduation_year >= 1950 && edu.graduation_year <= 2100)) {
    missing.push({ path: 'education.graduation_year', label: 'Graduation year', group: 'education', required: true });
  }
  if (!(typeof edu.tenth_percentage === 'number' && edu.tenth_percentage > 0 && edu.tenth_percentage <= 100)) {
    missing.push({ path: 'education.tenth_percentage', label: '10th %', group: 'education', required: true });
  }
  if (!(typeof edu.twelfth_percentage === 'number' && edu.twelfth_percentage > 0 && edu.twelfth_percentage <= 100)) {
    missing.push({ path: 'education.twelfth_percentage', label: '12th %', group: 'education', required: true });
  }
  if (!hasExplicitNumber(edu.active_backlogs) || edu.active_backlogs < 0) {
    missing.push({ path: 'education.active_backlogs', label: 'Active backlogs', group: 'education', required: true });
  }

  if (asStringList(prefs.target_roles).length === 0) {
    missing.push({ path: 'preferences.target_roles', label: 'Target roles', group: 'preferences', required: true });
  }
  if (asStringList(prefs.job_types).length === 0) {
    missing.push({ path: 'preferences.job_types', label: 'Job types', group: 'preferences', required: true });
  }
  if (asStringList(prefs.preferred_locations).length === 0) {
    missing.push({ path: 'preferences.preferred_locations', label: 'Preferred locations', group: 'preferences', required: false });
  }

  const totalSkills = Object.values(skills).reduce<number>((sum, list) => sum + asStringList(list).length, 0);
  if (totalSkills === 0) {
    missing.push({ path: 'skills', label: 'At least 1 skill', group: 'skills', required: true });
  }

  return missing;
}

export function validateOnboardingProfile(payload: any): string {
  const baseErr = validateProfile(payload);
  if (baseErr) return baseErr;
  const missingRequired = detectMissingProfileFields(payload).filter((m) => m.required);
  if (missingRequired.length > 0) {
    return `Please fill all required details: ${missingRequired.map((m) => m.label).join(', ')}.`;
  }
  return '';
}

export function normalizeDraftProfile(raw: any): CandidateProfile {
  const base = clone(EMPTY_PROFILE_TEMPLATE) as any;
  if (!raw || typeof raw !== 'object') return base;
  const merged = { ...base, ...clone(raw) };
  merged.coding_profiles = { ...base.coding_profiles, ...(raw.coding_profiles || {}) };
  merged.education = { ...base.education, ...(raw.education || {}) };
  merged.preferences = { ...base.preferences, ...(raw.preferences || {}) };
  merged.skills = { ...base.skills, ...(raw.skills || {}) };
  merged.projects = Array.isArray(raw.projects) ? raw.projects : [];
  merged.experience = Array.isArray(raw.experience) ? raw.experience : [];
  merged.certifications = Array.isArray(raw.certifications) ? raw.certifications : [];
  return merged as CandidateProfile;
}

export function mergeParsedProfile(
  existing: CandidateProfile | null,
  parsed: any,
  mode: 'merge' | 'overwrite',
): CandidateProfile {
  const normalizedParsed = normalizeDraftProfile(parsed);
  if (!existing || mode === 'overwrite') {
    if (existing?.resume && !normalizedParsed.resume) {
      normalizedParsed.resume = existing.resume;
    }
    return normalizedParsed;
  }

  const base = normalizeDraftProfile(existing) as any;
  const pickString = (cur: unknown, incoming: unknown, placeholder?: string) =>
    isBlankOrPlaceholder(cur, placeholder) ? asString(incoming) : asString(cur);
  const pickPositiveNum = (cur: unknown, incoming: unknown) =>
    typeof cur === 'number' && cur > 0 ? cur : typeof incoming === 'number' && incoming > 0 ? incoming : 0;
  const mergeLists = (cur: unknown, incoming: unknown) => {
    const out = [...asStringList(cur)];
    for (const item of asStringList(incoming)) {
      if (item && !out.includes(item)) out.push(item);
    }
    return out;
  };

  base.name = pickString(base.name, normalizedParsed.name, 'Your Name');
  base.email = pickString(base.email, normalizedParsed.email, 'you@example.com');
  base.phone = pickString(base.phone, normalizedParsed.phone);
  base.location = pickString(base.location, normalizedParsed.location);
  base.linkedin = pickString(base.linkedin, normalizedParsed.linkedin);
  base.github = pickString(base.github, normalizedParsed.github);
  base.portfolio = pickString(base.portfolio, normalizedParsed.portfolio);

  for (const k of ['leetcode', 'codeforces', 'hackerrank', 'codechef']) {
    base.coding_profiles[k] = pickString(base.coding_profiles[k], (normalizedParsed.coding_profiles as any)?.[k]);
  }

  base.education.college = pickString(base.education.college, normalizedParsed.education.college, 'Your College');
  base.education.degree = pickString(base.education.degree, normalizedParsed.education.degree);
  base.education.branch = pickString(base.education.branch, normalizedParsed.education.branch);
  base.education.branch_code = pickString(base.education.branch_code, normalizedParsed.education.branch_code);
  base.education.cgpa = pickPositiveNum(base.education.cgpa, normalizedParsed.education.cgpa);
  base.education.tenth_percentage = pickPositiveNum(base.education.tenth_percentage, normalizedParsed.education.tenth_percentage);
  base.education.twelfth_percentage = pickPositiveNum(base.education.twelfth_percentage, normalizedParsed.education.twelfth_percentage);
  base.education.current_semester = pickPositiveNum(base.education.current_semester, normalizedParsed.education.current_semester);
  if (!hasExplicitNumber(base.education.active_backlogs) && hasExplicitNumber(normalizedParsed.education.active_backlogs)) {
    base.education.active_backlogs = normalizedParsed.education.active_backlogs;
  }
  if (
    !(typeof base.education.graduation_year === 'number' && base.education.graduation_year >= 1950 && base.education.graduation_year <= 2100) &&
    typeof normalizedParsed.education.graduation_year === 'number' &&
    normalizedParsed.education.graduation_year >= 1950
  ) {
    base.education.graduation_year = normalizedParsed.education.graduation_year;
  }

  base.preferences.target_roles = mergeLists(base.preferences.target_roles, normalizedParsed.preferences?.target_roles);
  base.preferences.preferred_locations = mergeLists(base.preferences.preferred_locations, normalizedParsed.preferences?.preferred_locations);
  base.preferences.job_types = mergeLists(base.preferences.job_types, normalizedParsed.preferences?.job_types);
  base.preferences.min_ctc_lpa = pickPositiveNum(base.preferences.min_ctc_lpa, normalizedParsed.preferences?.min_ctc_lpa);

  const skillKeys = new Set([
    ...Object.keys(base.skills || {}),
    ...Object.keys(normalizedParsed.skills || {}),
  ]);
  for (const key of skillKeys) {
    base.skills[key] = mergeLists(base.skills[key], (normalizedParsed.skills as any)?.[key]);
  }

  if (base.projects.length === 0 && (normalizedParsed.projects?.length ?? 0) > 0) {
    base.projects = normalizedParsed.projects;
  }
  if (base.experience.length === 0 && (normalizedParsed.experience?.length ?? 0) > 0) {
    base.experience = normalizedParsed.experience;
  }
  base.certifications = mergeLists(base.certifications, normalizedParsed.certifications);

  return base as CandidateProfile;
}
