import { CandidateProfile, EligibilityVerdict } from '../types';

export interface EligibilityCriteria {
  min_cgpa?: number;
  min_tenth_percentage?: number;
  min_twelfth_percentage?: number;
  max_active_backlogs?: number | null;
  graduation_year?: number;
  allowed_degrees?: string[];
  allowed_branches?: string[];
  required_skills?: string[];
  raw_notice?: string;
}

export interface EligibilityCheck {
  label: string;
  status: 'pass' | 'warn' | 'fail' | 'unknown';
  detail: string;
}

export interface EligibilityEvaluation {
  verdict: EligibilityVerdict;
  reasons: string[];
  checks: EligibilityCheck[];
  matchScore: number;
  matchingSkills: string[];
  missingSkills: string[];
}

export function inferTierFromCTC(ctcNumeric: number): string {
  if (!Number.isFinite(ctcNumeric) || ctcNumeric <= 0) return 'Dream';
  if (ctcNumeric > 20) return 'Super Dream';
  if (ctcNumeric >= 10) return 'Dream';
  if (ctcNumeric >= 6) return 'Core';
  return 'Mass';
}

const KNOWN_SKILLS = [
  'Go', 'Golang', 'Python', 'Java', 'C++', 'C', 'C#', 'JavaScript', 'TypeScript', 'Rust', 'Kotlin', 'Swift',
  'React', 'Next.js', 'Angular', 'Vue', 'Tailwind', 'HTML', 'CSS', 'Node.js', 'Express', 'FastAPI', 'Django',
  'Spring Boot', 'Flask', 'PostgreSQL', 'MySQL', 'SQL', 'MongoDB', 'Redis', 'SQLite', 'Docker', 'Kubernetes',
  'AWS', 'GCP', 'Azure', 'Git', 'Linux', 'GraphQL', 'REST', 'Microservices', 'DSA', 'System Design',
  'DBMS', 'OS', 'CN', 'OOP', 'Machine Learning', 'Deep Learning', 'PyTorch', 'TensorFlow',
];

export function extractSkillsFromNotice(text: string): string[] {
  if (!text.trim()) return [];
  const found: string[] = [];
  const seen = new Set<string>();
  for (const skill of KNOWN_SKILLS) {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(^|[^a-zA-Z0-9+#.])${escaped}([^a-zA-Z0-9+#.]|$)`, 'i');
    if (re.test(text)) {
      const key = skill.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        found.push(skill);
      }
    }
  }
  return found;
}

function normalizeToken(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9+#]/g, '');
}

function degreeMatches(candidateDegree: string, allowedDegrees: string[]): boolean {
  const normCand = normalizeToken(candidateDegree);
  if (!normCand) return false;
  const aliases = (d: string): string[] => {
    const n = normalizeToken(d);
    if (n === 'btech' || n === 'be' || n === 'btechbe' || n === 'bebtech') return ['btech', 'be', 'bacheloroftechnology', 'bachelorofengineering'];
    if (n === 'mtech' || n === 'me') return ['mtech', 'me', 'masteroftechnology', 'masterofengineering'];
    if (n === 'mca') return ['mca', 'masterofcomputerapplications'];
    if (n === 'bca') return ['bca', 'bachelorofcomputerapplications'];
    if (n === 'bsc') return ['bsc', 'bachelorofscience'];
    if (n === 'msc') return ['msc', 'masterofscience'];
    return [n];
  };
  const candSet = new Set(aliases(candidateDegree));
  return allowedDegrees.some((deg) => {
    const n = normalizeToken(deg);
    if (n === 'all' || n === 'any') return true;
    return aliases(deg).some((a) => candSet.has(a) || normCand.includes(a) || a.includes(normCand));
  });
}

function branchMatches(candidateBranch: string, candidateCode: string, allowedBranches: string[]): boolean {
  const normBranch = normalizeToken(candidateBranch);
  const normCode = normalizeToken(candidateCode);
  return allowedBranches.some((allowed) => {
    const n = normalizeToken(allowed);
    if (!n) return false;
    if (n === 'all' || n === 'any' || n === 'allbranches') return true;
    if (normCode && (n === normCode || n.includes(normCode) || normCode.includes(n))) return true;
    if (normBranch && (n.includes(normBranch) || normBranch.includes(n))) return true;
    // Common CSE/CS aliases
    if ((normCode === 'cse' || normCode === 'cs') && (n === 'cs' || n === 'cse' || n === 'computerscience' || n === 'csai' || n === 'csds')) {
      return true;
    }
    return false;
  });
}

export function evaluateEligibility(criteria: EligibilityCriteria, profile: CandidateProfile | null): EligibilityEvaluation {
  const checks: EligibilityCheck[] = [];
  const reasons: string[] = [];

  if (!profile) {
    return {
      verdict: 'BORDERLINE',
      reasons: ['Candidate profile not loaded — verify cutoffs once profile.json is configured.'],
      checks: [{ label: 'Profile', status: 'warn', detail: 'profile.json missing' }],
      matchScore: 0,
      matchingSkills: [],
      missingSkills: criteria.required_skills || [],
    };
  }

  const edu = profile.education;
  let hasFail = false;
  let hasWarn = false;

  // 1. CGPA
  if ((criteria.min_cgpa || 0) > 0) {
    const ok = edu.cgpa >= (criteria.min_cgpa || 0);
    if (!ok) hasFail = true;
    const detail = `CGPA ${edu.cgpa.toFixed(2)} ${ok ? '>=' : '<'} ${criteria.min_cgpa!.toFixed(2)}`;
    checks.push({ label: 'CGPA', status: ok ? 'pass' : 'fail', detail });
    reasons.push(detail);
  }

  // 2. 10th percentage
  if ((criteria.min_tenth_percentage || 0) > 0) {
    const tenth = edu.tenth_percentage ?? 0;
    if (tenth <= 0) {
      hasWarn = true;
      const detail = `10th % not set in profile (cutoff ${criteria.min_tenth_percentage}%)`;
      checks.push({ label: '10th %', status: 'unknown', detail });
      reasons.push(detail);
    } else {
      const ok = tenth >= (criteria.min_tenth_percentage || 0);
      if (!ok) hasFail = true;
      const detail = `10th ${tenth.toFixed(1)}% ${ok ? '>=' : '<'} ${criteria.min_tenth_percentage!.toFixed(1)}%`;
      checks.push({ label: '10th %', status: ok ? 'pass' : 'fail', detail });
      reasons.push(detail);
    }
  }

  // 3. 12th percentage
  if ((criteria.min_twelfth_percentage || 0) > 0) {
    const twelfth = edu.twelfth_percentage ?? 0;
    if (twelfth <= 0) {
      hasWarn = true;
      const detail = `12th % not set in profile (cutoff ${criteria.min_twelfth_percentage}%)`;
      checks.push({ label: '12th %', status: 'unknown', detail });
      reasons.push(detail);
    } else {
      const ok = twelfth >= (criteria.min_twelfth_percentage || 0);
      if (!ok) hasFail = true;
      const detail = `12th ${twelfth.toFixed(1)}% ${ok ? '>=' : '<'} ${criteria.min_twelfth_percentage!.toFixed(1)}%`;
      checks.push({ label: '12th %', status: ok ? 'pass' : 'fail', detail });
      reasons.push(detail);
    }
  }

  // 4. Active backlogs
  if (criteria.max_active_backlogs !== undefined && criteria.max_active_backlogs !== null) {
    const active = edu.active_backlogs ?? 0;
    const ok = active <= criteria.max_active_backlogs;
    if (!ok) hasFail = true;
    const detail = `Active backlogs ${active} ${ok ? '<=' : '>'} ${criteria.max_active_backlogs}`;
    checks.push({ label: 'Backlogs', status: ok ? 'pass' : 'fail', detail });
    reasons.push(detail);
  }

  // 5. Graduation year
  if ((criteria.graduation_year || 0) > 0 && (edu.graduation_year || 0) > 0) {
    const ok = edu.graduation_year === criteria.graduation_year;
    if (!ok) hasFail = true;
    const detail = `Batch ${edu.graduation_year} ${ok ? '==' : '!='} ${criteria.graduation_year}`;
    checks.push({ label: 'Batch', status: ok ? 'pass' : 'fail', detail });
    reasons.push(detail);
  }

  // 6. Allowed degrees
  if ((criteria.allowed_degrees?.length || 0) > 0) {
    const ok = degreeMatches(edu.degree || '', criteria.allowed_degrees!);
    if (!ok) hasFail = true;
    const detail = ok
      ? `Degree ${edu.degree} allowed (${criteria.allowed_degrees!.join(', ')})`
      : `Degree ${edu.degree || 'Unknown'} not in ${criteria.allowed_degrees!.join(', ')}`;
    checks.push({ label: 'Degree', status: ok ? 'pass' : 'fail', detail });
    reasons.push(detail);
  }

  // 7. Allowed branches
  if ((criteria.allowed_branches?.length || 0) > 0) {
    const ok = branchMatches(edu.branch || '', edu.branch_code || '', criteria.allowed_branches!);
    if (!ok) hasFail = true;
    const detail = ok
      ? `Branch ${edu.branch_code || edu.branch} allowed`
      : `Branch ${edu.branch_code || edu.branch || 'Unknown'} not in ${criteria.allowed_branches!.join(', ')}`;
    checks.push({ label: 'Branch', status: ok ? 'pass' : 'fail', detail });
    reasons.push(detail);
  }

  // 8. Skill fit
  const profileSkillsRaw = [
    ...(profile.skills?.languages || []),
    ...(profile.skills?.frontend || []),
    ...(profile.skills?.backend || []),
    ...(profile.skills?.databases || []),
    ...(profile.skills?.tools_and_devops || []),
    ...(profile.skills?.core_cs || []),
  ];
  const profileSkillSet = new Set(profileSkillsRaw.map((s) => s.trim().toLowerCase()).filter(Boolean));
  const reqSkills = (criteria.required_skills?.length ? criteria.required_skills : extractSkillsFromNotice(criteria.raw_notice || ''))
    .map((s) => s.trim())
    .filter(Boolean);

  const matchingSkills: string[] = [];
  const missingSkills: string[] = [];
  for (const sk of reqSkills) {
    const key = sk.toLowerCase();
    const matched = profileSkillSet.has(key) ||
      Array.from(profileSkillSet).some((ps) => ps.includes(key) || key.includes(ps));
    if (matched) matchingSkills.push(sk);
    else missingSkills.push(sk);
  }

  let matchScore = 0;
  if (reqSkills.length > 0) {
    matchScore = Math.round((matchingSkills.length / reqSkills.length) * 100);
  } else if (profileSkillSet.size > 0) {
    matchScore = hasFail ? 35 : 65;
  }

  const verdict: EligibilityVerdict = hasFail ? 'INELIGIBLE' : hasWarn ? 'BORDERLINE' : 'ELIGIBLE';
  if (reasons.length === 0) {
    reasons.push('No hard cutoffs specified; defaults to ELIGIBLE against current profile.');
  }

  return { verdict, reasons, checks, matchScore, matchingSkills, missingSkills };
}
