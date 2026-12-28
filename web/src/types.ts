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
  archived?: boolean;
  report_path: string;
  uploaded_files_path?: string;
  created_at: string;
  updated_at: string;
  _uiKey?: string;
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

export type InterviewState =
  | 'starting'
  | 'connecting_voice'
  | 'voice_live'
  | 'active'
  | 'auth_required'
  | 'stopping'
  | 'stopped'
  | 'error';

export type InterviewTurnState = 'listening' | 'thinking' | 'speaking' | '';

export interface DefaultResumeInfo {
  exists: boolean;
  source_label?: string;
  name?: string;
  path?: string;
  is_binary?: boolean;
}

export interface MemoryDetails {
  tech_stack?: string[];
  architecture?: string;
  user_ownership?: string;
  metrics?: string[];
  trade_offs?: string[];
  bugs_or_challenges?: string[];
}

export type MemoryCategory =
  | 'project'
  | 'experience'
  | 'story'
  | 'technical_claim'
  | 'weakness_gap'
  | 'fact';

export interface CandidateMemory {
  id: string;
  category: MemoryCategory;
  subject: string;
  normalized_subject?: string;
  summary: string;
  details: MemoryDetails;
  follow_ups: string[];
  weak_spots: string[];
  source_type: 'mock_interview' | 'practice' | 'manual' | string;
  source_id?: string;
  pinned: boolean;
  archived: boolean;
  last_discussed_at?: string;
  created_at: string;
  updated_at: string;
}

export interface MemoryStats {
  total: number;
  projects: number;
  follow_ups: number;
  weak_spots: number;
  pinned: number;
}

export interface SessionMemorySnapshot {
  learned_memories: CandidateMemory[];
  pinned_facts: string[];
  live_memory_file?: string;
}

export interface InterviewStatus {
  available: boolean;
  pty_supported: boolean;
  path?: string;
  version?: string;
  authenticated?: boolean;
  auth_detail?: string;
  error?: string;
  active_session_id?: string;
  active_state?: string;
  default_resume?: DefaultResumeInfo;
  memory_stats?: MemoryStats;
}

export interface InterviewSetupRequest {
  placement_id?: number;
  include_profile: boolean;
  include_resume: boolean;
  include_report: boolean;
  include_memory?: boolean;
  interview_focus: string;
  mode?: 'voice' | 'recorded' | 'text';
  custom_company?: string;
  custom_role?: string;
  pasted_context?: string;
  attachments?: UploadedFile[];
  authorize_files?: boolean;
  authorized_paths?: string[];
}

export interface InterviewSessionResponse {
  session_id: string;
  state: InterviewState;
  mode?: 'voice' | 'recorded' | 'text';
}

export interface InterviewTurn {
  seq?: number;
  speaker: 'interviewer' | 'candidate' | 'system' | string;
  text: string;
  timestamp: number;
}

export interface MockInterviewRecord {
  id: string;
  placement_id?: number | null;
  company_name: string;
  role: string;
  interview_focus: string;
  mode?: 'voice' | 'recorded' | 'text';
  status: string;
  end_reason: string;
  started_at: string;
  ended_at?: string;
  duration_seconds: number;
  transcript: InterviewTurn[];
  raw_log: string;
  feedback_status: 'pending' | 'generating' | 'ready' | 'failed' | string;
  overall_score: number;
  subscores?: PracticeSubscore[];
  verdict: string;
  feedback_markdown: string;
  workspace_text?: string;
  created_at: string;
  updated_at: string;
}

export type VoiceInputMode = 'open_mic' | 'push_to_talk';

export interface InterviewWSEvent {
  type: 'output' | 'status' | 'warning' | 'error' | 'transcript';
  state?: InterviewState;
  turn_state?: InterviewTurnState;
  muted?: boolean;
  code?: string;
  message?: string;
  data_b64?: string;
  turn?: InterviewTurn;
  timestamp: number;
}

export interface AppVersionStatus {
  current_version: string;
  latest_version?: string;
  update_available: boolean;
  is_dev: boolean;
  release_url?: string;
  published_at?: string;
  checked_at?: string;
  error?: string;
}

export interface AppVersionUpdateResult {
  ok: boolean;
  installed: boolean;
  restarting: boolean;
  current_version: string;
  latest_version?: string;
  skipped?: string;
}

export type PracticeModuleID =
  | 'communication'
  | 'public_speaking'
  | 'group_discussion'
  | 'interview_etiquette'
  | 'critical_thinking'
  | 'teamwork'
  | 'leadership'
  | 'professional_writing';

export interface PracticeActivity {
  id: string;
  title: string;
  description: string;
  modes: ('voice' | 'text' | 'writing')[];
  default_mode: 'voice' | 'text' | 'writing';
  prompt_style?: string;
  prep_seconds?: number;
  speak_seconds?: number;
}

export interface PracticeBrief {
  title: string;
  setting: string;
  persona_name?: string;
  persona_role?: string;
  candidate_role?: string;
  recipient?: string;
  stakes?: string;
  constraints?: string[];
  opening_line?: string;
}

export interface PracticeModuleMeta {
  id: PracticeModuleID;
  title: string;
  subtitle: string;
  category: 'spoken' | 'interpersonal' | 'reasoning' | 'written';
  supported_modes: ('voice' | 'text' | 'writing')[];
  default_mode: 'voice' | 'text' | 'writing';
  has_audio_replay?: boolean;
  has_webcam_mirror?: boolean;
  has_checklist?: boolean;
  rubric_criteria: string[];
  activities: PracticeActivity[];
}

export interface ModuleProgressSummary {
  module_id: PracticeModuleID;
  total_sessions: number;
  evaluated_count: number;
  avg_score: number;
  best_score: number;
  latest_score: number;
  last_practiced?: string;
}

export interface PracticeTurn {
  seq?: number;
  speaker: string;
  label?: string;
  text: string;
  timestamp: number;
  audio_url?: string;
  audio_duration_seconds?: number;
}

export interface PracticeSubscore {
  criterion: string;
  score: number;
  note: string;
}

export interface TranscriptMetrics {
  candidate_turns: number;
  total_words: number;
  avg_words_per_turn: number;
  filler_count: number;
  fillers_found?: string[];
}

export interface PracticeSession {
  id: string;
  module_id: PracticeModuleID;
  activity_type: string;
  mode: 'voice' | 'text' | 'writing';
  placement_id?: number | null;
  voice_session_id?: string;
  conversation_id?: string;
  topic: string;
  brief?: PracticeBrief;
  prompt_context: string;
  difficulty: string;
  tone?: string;
  status: string;
  duration_seconds: number;
  turns: PracticeTurn[];
  metrics?: TranscriptMetrics;
  submission_text: string;
  feedback_status: 'pending' | 'generating' | 'ready' | 'failed' | string;
  overall_score: number;
  subscores: PracticeSubscore[];
  verdict: string;
  feedback_markdown: string;
  improved_draft?: string;
  created_at: string;
  updated_at: string;
}

export interface PracticeModulesResponse {
  modules: PracticeModuleMeta[];
  stats: Partial<Record<PracticeModuleID, ModuleProgressSummary>>;
  voice_status: InterviewStatus;
  agent_available?: boolean;
  memory_stats?: MemoryStats;
}

// ── Prep Hub (loaded dynamically when prep.db is present) ──────────────────

export interface PrepUserProgress {
  mcq_attempts: number;
  coding_solved: number;
  coding_attempted: number;
  sql_solved: number;
  lessons_completed: number;
}

export interface PrepStatus {
  available: boolean;
  db_path?: string;
  schema_version?: string;
  built_at?: string;
  counts?: Record<string, number>;
  user_progress?: PrepUserProgress;
  error?: string;
}

export interface PrepRuntime {
  language: string;
  label: string;
  available: boolean;
  command?: string;
  version?: string;
  install_command: string;
  install_note: string;
}

export interface RuntimeInstallResult {
  installed: boolean;
  needs_terminal: boolean;
  command: string;
  message: string;
  output?: string;
  runtimes: PrepRuntime[];
}

export interface MCQTag {
  id: number;
  slug: string;
  name: string;
  description: string;
  assessment_count: number;
  question_count: number;
}

export interface MCQAssessment {
  id: number;
  name: string;
  tag_name: string;
  category_name: string;
  complexity: string;
  duration_minutes: number;
  is_negative_marking: boolean;
  negative_weightage: number;
  weightage: number;
  is_featured: boolean;
  company_slug?: string;
  question_count: number;
  best_score?: number;
  max_score?: number;
  attempts_count?: number;
}

export interface MCQOption {
  seq: number;
  text: string;
  isCorrect?: number;
}

export interface MCQQuestion {
  id: number;
  question_html: string;
  question_text: string;
  type: 'single' | 'multi' | string;
  weightage: number;
  options: MCQOption[];
  correct_seqs: number[];
  correct_option: string;
  answer_missing: boolean;
  tags: string[];
}

export interface MCQAttempt {
  id?: number;
  assessment_id: number;
  mode: 'exam' | 'practice' | 'drill';
  title: string;
  tag: string;
  total_questions: number;
  correct_count: number;
  wrong_count: number;
  skipped_count: number;
  score: number;
  max_score: number;
  duration_seconds: number;
  answers: Record<string, number[]>;
  created_at?: string;
}

export interface CodingTestCase {
  id: number;
  name: string;
  input: string;
  output: string;
  hidden: boolean;
}

export interface CodingProblemSummary {
  id: number;
  title: string;
  difficulty: string;
  tags: string[];
  companies: string[];
  test_case_count: number;
  user_status?: 'unsolved' | 'attempted' | 'solved' | string;
  bookmarked?: boolean;
}

export interface CodingProgress {
  question_id: number;
  status: 'unsolved' | 'attempted' | 'solved' | string;
  language: string;
  code: string;
  passed_cases: number;
  total_cases: number;
  bookmarked: boolean;
  notes: string;
  updated_at?: string;
}

export interface CodingProblem extends CodingProblemSummary {
  description_html: string;
  description_text: string;
  constraints_html: string;
  examples_html: string;
  driver_code: Record<string, string>;
  test_cases: CodingTestCase[];
  progress?: CodingProgress | null;
}

export interface CodingTestCaseResult {
  index: number;
  name: string;
  hidden: boolean;
  input: string;
  expected: string;
  actual: string;
  stderr?: string;
  passed: boolean;
  timed_out?: boolean;
  runtime_ms: number;
}

export interface CodingRunResponse {
  language: string;
  compiled: boolean;
  compile_error?: string;
  passed_count: number;
  total_count: number;
  all_passed: boolean;
  results: CodingTestCaseResult[];
}

export interface SQLProgress {
  sql_question_id: number;
  status: 'unsolved' | 'attempted' | 'solved' | string;
  query_text: string;
  bookmarked: boolean;
  notes: string;
  updated_at?: string;
}

export interface SQLProblem {
  id: number;
  title: string;
  details_text: string;
  database_name: string;
  difficulty: string;
  tags: string[];
  assignment_titles: string[];
  user_status?: string;
  bookmarked?: boolean;
  progress?: SQLProgress | null;
}

export interface PrepCourse {
  slug: string;
  course_id: number;
  title: string;
  subtitle: string;
  description: string;
  category: string;
  difficulty: string;
  estimated_hours: number;
  total_chapters: number;
  total_lessons: number;
  total_quizzes: number;
  total_challenges: number;
  tags: string[];
  completed_count?: number;
}

export interface PrepLessonStub {
  id: string;
  chapter_id: string;
  chapter_number: number;
  lesson_number: number;
  title: string;
  subtitle: string;
  pattern_tag: string;
  read_time_minutes: number;
  asked_at: string[];
  completed?: boolean;
  bookmarked?: boolean;
}

export interface PrepChapterQuiz {
  id: string;
  course_slug: string;
  chapter_id: string;
  chapter_title: string;
  title: string;
  subtitle: string;
  duration_minutes: number;
  passing_score_pct: number;
  questions?: any[];
  question_count: number;
}

export interface PrepChapter {
  id: string;
  course_slug: string;
  chapter_number: number;
  title: string;
  description: string;
  lesson_count: number;
  lessons?: PrepLessonStub[];
  quiz?: PrepChapterQuiz | null;
}

export interface PrepLesson extends PrepLessonStub {
  course_slug: string;
  chapter_title: string;
  svg_keys: string[];
  content: any;
}

export interface PrepProject {
  id: number;
  title: string;
  short_desc_html: string;
  long_desc_html: string;
}

export interface PrepCompany {
  slug: string;
  name: string;
  norm_key: string;
  description: string;
  about?: string;
  is_curated: boolean;
  coding_count: number;
  curated_coding_sets_count: number;
  curated_mcq_sets_count: number;
}

export interface CompanyPrepSet {
  id: string;
  company_slug: string;
  kind: 'coding' | 'mcq' | string;
  external_id: number;
  title: string;
  item_ids: number[];
  item_count: number;
}

export interface CompanyPrepPack {
  company: PrepCompany;
  coding_sets: CompanyPrepSet[];
  mcq_sets: CompanyPrepSet[];
  coding_problems: CodingProblemSummary[];
  mcq_assessments: MCQAssessment[];
}
