export type EligibilityVerdict = 'ELIGIBLE' | 'BORDERLINE' | 'INELIGIBLE';

export type PlacementStatus =
  | 'Discovered'
  | 'Applied'
  | 'OA Scheduled'
  | 'Interview'
  | 'Offer'
  | 'Rejected';

export interface Placement {
  id: number;
  report_number: number;
  company_name: string;
  role: string;
  job_type: string;
  tier: string;
  location: string;
  ctc: string;
  ctc_numeric: number;
  stipend: string;
  eligibility_verdict: EligibilityVerdict;
  eligibility_reasons: string[];
  min_cgpa: number;
  allowed_branches: string[];
  graduation_year: number;
  match_score: number;
  matching_skills: string[];
  missing_skills: string[];
  prep_insights: string[];
  selection_rounds: string[];
  deadline: string;
  oa_date: string;
  interview_date: string;
  apply_url: string;
  raw_message: string;
  status: PlacementStatus;
  notes: string;
  report_path: string;
  created_at: string;
  updated_at: string;
}

export interface SkillFrequency {
  skill: string;
  count: number;
}

export interface PlacementMetrics {
  total_drives: number;
  eligible_count: number;
  applied_count: number;
  oa_count: number;
  interview_count: number;
  offer_count: number;
  rejected_count: number;
  avg_ctc: number;
  max_ctc: number;
  top_skills: SkillFrequency[];
}

export interface CandidateProfile {
  name: string;
  email: string;
  education: {
    college: string;
    degree: string;
    branch: string;
    branch_code: string;
    graduation_year: number;
    cgpa: number;
    active_backlogs: number;
  };
  skills: {
    languages: string[];
    frontend: string[];
    backend: string[];
    databases: string[];
    tools_and_devops: string[];
    core_cs: string[];
  };
}
