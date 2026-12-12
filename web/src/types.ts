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
  min_tenth_percentage?: number;
  min_twelfth_percentage?: number;
  max_active_backlogs?: number | null;
  allowed_degrees?: string[];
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
  source?: string;
  contact_person?: string;
  contact_email?: string;
  follow_up_date?: string;
  rejection_reason?: string;
  round_notes?: string;
  needs_reverify?: boolean;
  report_path: string;
  uploaded_files_path?: string;
  created_at: string;
  updated_at: string;
}

export interface SkillFrequency {
  skill: string;
  count: number;
}

export interface FunnelStageMetric {
  stage: PlacementStatus | string;
  reached_count: number;
  conversion_pct: number;
  step_conversion_pct: number;
  median_days?: number;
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
  matched_skills?: SkillFrequency[];
  missing_skills?: SkillFrequency[];
  funnel_stages?: FunnelStageMetric[];
}

export interface UploadedFile {
  name: string;
  path: string;
  size: number;
  type: string;
}

export type AgentRole = 'user' | 'assistant' | 'tool' | 'system';

export interface AgentConversation {
  id: string;
  title: string;
  message_count: number;
  created_at: string;
  updated_at: string;
}

export interface AgentMessage {
  id: number;
  conversation_id: string;
  role: AgentRole | string;
  content: string;
  tool_name?: string;
  tool_input?: string;
  tool_output?: string;
  attachments?: UploadedFile[];
  created_at: string;
}

export interface AgentStatus {
  available: boolean;
  path?: string;
  error?: string;
}

export interface EducationProfile {
  college: string;
  degree: string;
  branch: string;
  branch_code: string;
  graduation_year: number;
  current_semester?: number;
  cgpa: number;
  tenth_percentage?: number;
  twelfth_percentage?: number;
  active_backlogs: number;
  history_of_backlogs?: number;
  [key: string]: unknown;
}

export interface PreferencesProfile {
  target_roles?: string[];
  min_ctc_lpa?: number;
  preferred_locations?: string[];
  job_types?: string[];
  [key: string]: unknown;
}

export interface SkillsProfile {
  languages: string[];
  frontend: string[];
  backend: string[];
  databases: string[];
  tools_and_devops: string[];
  core_cs: string[];
  [key: string]: string[] | unknown;
}

export interface ProfileProject {
  title: string;
  tech_stack?: string[];
  description?: string;
  [key: string]: unknown;
}

export interface ProfileExperience {
  role: string;
  company?: string;
  duration?: string;
  description?: string;
  [key: string]: unknown;
}

export interface CodingProfiles {
  leetcode?: string;
  codeforces?: string;
  hackerrank?: string;
  codechef?: string;
  [key: string]: unknown;
}

export interface ResumeMeta {
  name: string;
  path: string;
  size: number;
  type: string;
  uploaded_at: string;
}

export interface TelemetryStatus {
  enabled: boolean;
  config_enabled: boolean;
  notice_seen: boolean;
  reason: string;
  install_id?: string;
  configured: boolean;
}

export interface OnboardingStatus {
  profile_exists: boolean;
  profile_complete: boolean;
  missing_fields: string[];
  agy: AgentStatus;
  resume: {
    exists: boolean;
    name?: string;
    path?: string;
    size?: number;
    type?: string;
    uploaded_at?: string;
  };
  placements_count: number;
  telemetry?: TelemetryStatus;
}

export interface CandidateProfile {
  name: string;
  email?: string;
  phone?: string;
  location?: string;
  linkedin?: string;
  github?: string;
  portfolio?: string;
  coding_profiles?: CodingProfiles;
  education: EducationProfile;
  preferences?: PreferencesProfile;
  skills: SkillsProfile;
  projects?: ProfileProject[];
  experience?: ProfileExperience[];
  certifications?: string[];
  resume?: ResumeMeta;
  onboarding_completed?: boolean;
  [key: string]: unknown;
}

export interface ResumeRecord {
  id: number;
  placement_id?: number | null;
  company_name?: string;
  role?: string;
  name: string;
  slug: string;
  is_master: boolean;
  template_id: string;
  source_path: string;
  pdf_path: string;
  page_count: number;
  compile_status: string;
  compile_log: string;
  tailor_notes: string;
  last_compiled_at?: string;
  created_at: string;
  updated_at: string;
}

export interface ResumeAssistantMessage {
  id: number;
  resume_id: number;
  role: 'user' | 'assistant' | string;
  content: string;
  proposed_source: string;
  applied: boolean;
  created_at: string;
}

export interface ResumeBundle {
  resume: ResumeRecord;
  source_content: string;
  assistant_messages: ResumeAssistantMessage[];
}
