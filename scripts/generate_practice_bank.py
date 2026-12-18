#!/usr/bin/env python3
"""
Generate a large, diverse, non-repeating pre-built bank of Soft Skills topics and
structured PracticeBrief scenarios across all 8 modules and 18 activities.

Enforces stricter near-duplicate filtering (<0.70 token containment) than
internal/practice/prompts.go (0.75) so every scenario within an activity is
distinct and natural.

Output: internal/practice/topic_bank.json.gz
"""

from __future__ import annotations

import gzip
import hashlib
import json
import re
from pathlib import Path
from typing import Any

DIFFICULTIES = ["Foundation", "Standard", "Challenging"]

STOP_WORDS = {
    "a", "an", "the", "and", "or", "for", "to", "of",
    "in", "on", "with", "your", "you", "how", "when",
    "should", "about", "vs", "after", "during", "before",
}


def normalize_key(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()


def token_set(norm: str) -> set[str]:
    return {w for w in norm.split() if len(w) > 2 and w not in STOP_WORDS}


def is_near_duplicate(norm: str, seen_token_sets: list[set[str]]) -> bool:
    wa = token_set(norm)
    if len(wa) < 3:
        return False
    for wb in seen_token_sets:
        if len(wb) < 3:
            continue
        overlap = len(wa & wb)
        min_len = min(len(wa), len(wb))
        if overlap / min_len >= 0.70:
            return True
    return False


PERSONAS = [
    ("Priya Nair", "Engineering Manager"),
    ("Arjun Kulkarni", "Staff Engineer"),
    ("Sneha Iyer", "Product Manager"),
    ("Vikram Rao", "QA & Release Lead"),
    ("Meera Shah", "Product Operations Lead"),
    ("Siddharth Verma", "Tech Lead"),
    ("Neha Joshi", "Design Lead"),
    ("Karthik Subramanian", "Data & Analytics Lead"),
    ("Anjali Deshmukh", "Senior HR Business Partner"),
    ("Raghavendra Menon", "Director of Engineering"),
    ("Divya Kapoor", "Customer Success Lead"),
    ("Nikhil Bansal", "Security & Compliance Lead"),
    ("Tanvi Deshpande", "Program Manager"),
    ("Harish Krishnan", "Platform Lead"),
    ("Shreya Chatterjee", "Campus Placement Coordinator"),
    ("Aditya Saxena", "Operations Manager"),
    ("Pooja Malhotra", "VP of Product"),
    ("Manish Tiwari", "Backend Lead"),
    ("Ishita Roy", "Frontend Lead"),
    ("Gaurav Patel", "DevOps & Reliability Lead"),
    ("Kavita Krishnan", "Engineering Director"),
    ("Rohan Deshpande", "Solutions Architect"),
    ("Deepak Nair", "Talent Acquisition Lead"),
    ("Ananya Sengupta", "Growth Product Lead"),
]


def pick_persona(idx: int) -> tuple[str, str]:
    return PERSONAS[idx % len(PERSONAS)]


def diff_for(idx: int) -> str:
    return DIFFICULTIES[idx % len(DIFFICULTIES)]


def make_id(mod: str, act: str, idx: int, title: str) -> str:
    h = hashlib.sha1(f"{mod}:{act}:{idx}:{title}".encode()).hexdigest()[:8]
    return f"{mod[:4]}-{act[:4]}-{idx:03d}-{h}"


# ---------------------------------------------------------------------------
# 1. COMMUNICATION
# ---------------------------------------------------------------------------

def gen_voice_conversation() -> list[dict[str, Any]]:
    actions = [
        (
            "Reporting a two-day slip on",
            "Take ownership without blaming QA or tooling",
            "Propose a realistic recovery date and interim milestone",
            "Hey, quick check—are we still hitting Friday's target?",
            "You hit an unexpected edge case while integrating the {artifact} ({team}), pushing completion from Friday to Tuesday. Core functionality works locally, but final testing and review still need two extra days.",
        ),
        (
            "Clarifying vague specs for",
            "Ask three high-signal questions",
            "Propose a sensible default rather than asking open-endedly",
            "I've got ten minutes—what part of the spec feels unclear?",
            "You were assigned to update the {artifact} ({team}), but the ticket lacks details on error handling, edge cases, and final sign-off. You have 10 minutes with {persona} ({role}) to lock down sensible defaults before starting.",
        ),
        (
            "Explaining a sudden glitch in",
            "Translate impact into plain customer terms",
            "Avoid hiding behind acronyms or vague phrasing",
            "Support tickets just spiked—what happened and is it safe now?",
            "A recent change to the {artifact} ({team}) caused a brief spike in support tickets before you rolled it back. Users are unblocked now, and {persona} ({role}) wants a plain-English explanation of what happened and how you'll prevent a repeat.",
        ),
        (
            "Requesting candid feedback on",
            "Ask about concrete behaviors instead of fishing for praise",
            "Commit to one measurable follow-up",
            "You asked for five minutes on your recent work—what's up?",
            "You recently wrapped up a sprint on the {artifact} ({team}) and booked 5 minutes with {persona} ({role}) to get honest, actionable feedback on how you communicated progress and handled handoffs.",
        ),
        (
            "Declining rush scope on",
            "Say no cleanly without sounding defensive",
            "Offer a practical workaround or next-sprint slot",
            "Could you squeeze this extra export in tonight?",
            "Late in the day, {persona} ({role}) asks you to add an unscheduled extra feature to the {artifact} ({team}) tonight. Squeezing it in risks breaking tomorrow's planned demo, though a simple manual workaround or next-sprint slot is realistic.",
        ),
        (
            "Answering an unprepped question about",
            "Admit unmeasured areas cleanly without bluffing",
            "Explain current rationale and commit to a quick test",
            "Quick demo question—why didn't you benchmark Option B first?",
            "During a live review of the {artifact} ({team}), {persona} ({role}) puts you on the spot asking why you chose your current approach instead of Option B, which you haven't measured yet.",
        ),
        (
            "Reconciling rival directions for",
            "Surface the conflict neutrally without politics",
            "Recommend a sequenced plan and ask for sign-off",
            "I thought we wanted a fast prototype—why add extra checks now?",
            "Two leads gave conflicting directions for the {artifact} ({team}): one asked for a quick prototype this week, while the other expects full safeguards before demo. You are aligning with {persona} ({role}) on a practical sequence.",
        ),
        (
            "Sharing a negative test readout on",
            "Lead with the honest outcome cleanly",
            "Highlight what the team learned and the next check",
            "How did yesterday's staging test hold up under traffic?",
            "Yesterday's staging run on the {artifact} ({team}) showed slower response times and two failure cases under heavy load. You need to brief {persona} ({role}) honestly on what failed, what passed, and the next fix.",
        ),
        (
            "Taking over an undocumented",
            "Identify the three biggest unknowns before handoff",
            "Summarize expectations back to confirm alignment",
            "It's my last day—here is the repo link. Need anything else?",
            "A teammate rotating off the {artifact} ({team}) just sent you a repo link with almost no documentation on their last day. You have a quick call with {persona} ({role}) to uncover key dependencies, active issues, and immediate priorities.",
        ),
        (
            "Defending your fair share of",
            "Clarify deliverables calmly with facts and impact",
            "Keep tone collaborative rather than petty",
            "Sounds like your partner built the core and you handled cleanup—right?",
            "In a check-in on the {artifact} ({team}), {persona} ({role}) assumes your teammate built the core feature while you only did cleanup, overlooking the API integration and testing work you led.",
        ),
        (
            "Breaking vendor drop-out news for",
            "State the issue and two vetted fallbacks immediately",
            "Skip rambling apologies or panic",
            "You flagged an urgent issue with tomorrow's setup—what broke?",
            "An external tool/vendor needed for tomorrow's {artifact} ({team}) rollout just dropped out. You already lined up two fallbacks—a partial workaround for tomorrow and a full replacement in two days—and need {persona}'s ({role}) decision.",
        ),
        (
            "Resetting week-one goals on",
            "Show eagerness while flagging real setup blockers",
            "Propose a crisp sequence for days one to five",
            "I dropped four starter tickets in your queue—ready by Friday?",
            "It's your first week on the {team} team, and {persona} ({role}) assigned four starter tasks on the {artifact} due Friday—while your repo access and test credentials are still waiting on IT approval.",
        ),
        (
            "Flagging hidden complexity in",
            "Give a 30-second update on scope discovery",
            "Ask for an explicit split-PR vs delay decision",
            "Morning! Quick update—is that fix ready for QA at noon?",
            "A 'small fix' on the {artifact} ({team}) turned out to require changes across three shared modules instead of one. Noon QA is two hours away, so you need {persona} ({role}) to choose between shipping a smaller safe slice now or moving QA to tomorrow.",
        ),
        (
            "Unblocking a stalled decision on",
            "Present both trade-offs and your clear pick",
            "Respect their 3-minute window with a direct ask",
            "I've got three minutes between calls—what's blocking you?",
            "The {team} team has been stuck for two days choosing between a quick temporary patch and a cleaner two-day refactor on the {artifact}. You have 3 minutes with {persona} ({role}) to lay out both trade-offs and get a clear call.",
        ),
        (
            "Handling blunt critique on",
            "Acknowledge valid points before defending constraints",
            "Probe to find the simplest viable compromise",
            "Honestly, this proposal feels overbuilt for current traffic. Why?",
            "During review, {persona} ({role}) calls your proposal for the {artifact} ({team}) overbuilt for current traffic. You agree parts can be simplified, but want to protect the one reliability guard that prevents data loss.",
        ),
        (
            "Explaining queue risk behind",
            "Validate the customer goal before explaining risk",
            "Offer a safe rate-capped alternative",
            "This client wants instant auto-retries—why can't we enable it?",
            "A key client wants unlimited instant auto-retries enabled on the {artifact} ({team}). If an upstream outage hits, unlimited retries could flood the queue and slow down all users, so you are proposing a safe rate-capped retry to {persona} ({role}).",
        ),
        (
            "Handing off partial debugging for",
            "State what's ruled out, suspicious, and next",
            "Keep the verbal handoff under 45 seconds",
            "Jumping onto the flaky build now—where did you leave off?",
            "You spent two hours debugging an intermittent issue in the {artifact} ({team}) before getting pulled onto another urgent task. {persona} ({role}) is taking over and needs a crisp 45-second handoff of what you ruled out, what looks suspicious, and what to check next.",
        ),
        (
            "Questioning an unsafe shortcut in",
            "Frame risk in terms of blast radius, not dogma",
            "Offer a 15-minute minimal safety compromise",
            "It's just an internal tool—let's skip input checks today.",
            "To ship faster today, {persona} ({role}) wants to skip basic input validation on the {artifact} ({team}). Even though it is an internal tool, bad input could break shared downstream records for everyone using it, whereas a minimal 15-minute sanity check would keep the release safe.",
        ),
        (
            "Orienting a lost new joiner on",
            "Explain end-to-end flow without acronym soup",
            "Verify understanding warmly without condescension",
            "I got lost halfway through standup—what does this piece do?",
            "{persona} ({role}) just joined the {team} team and got lost in standup jargon around the {artifact}. Give a clear, plain-language overview of what it does end-to-end and check that it makes sense.",
        ),
        (
            "Repairing trust after a mix-up on",
            "Acknowledge concisely without over-apologizing",
            "Confirm exact revised times and written follow-up",
            "Yesterday's mix-up threw off our panel—let's lock tomorrow cleanly.",
            "A scheduling and handoff miscommunication around the {artifact} ({team}) threw off yesterday's review with {persona} ({role}). Own the mix-up concisely without over-apologizing and confirm exact times and written follow-up for tomorrow.",
        ),
    ]
    artifacts = [
        ("UPI payment webhook", "fintech payments", ["fintech", "payments"]),
        ("mobile checkout flow", "e-commerce", ["ecommerce", "mobile"]),
        ("campus placement portal", "university placements", ["campus", "product"]),
        ("monthly billing batch", "SaaS billing", ["saas", "backend"]),
        ("analytics export job", "enterprise reporting", ["data", "analytics"]),
        ("clinic booking queue", "healthtech ops", ["healthtech", "ops"]),
        ("CI runner cluster", "developer infra", ["cloud", "devops"]),
        ("AI triage assistant", "support automation", ["ai", "product"]),
        ("parcel tracking feed", "last-mile logistics", ["logistics", "api"]),
        ("SSO login gateway", "identity security", ["security", "enterprise"]),
        ("exam timer module", "edtech assessments", ["edtech", "frontend"]),
        ("warehouse scanner sync", "supply fulfillment", ["ops", "backend"]),
        ("tech fest sponsor deck", "campus events", ["campus", "club"]),
        ("payroll deduction script", "HR operations", ["hr", "enterprise"]),
        ("ride ETA service", "urban mobility", ["mobility", "data"]),
        ("video caption pipeline", "media streaming", ["media", "frontend"]),
        ("crop alert bot", "agritech advisory", ["agritech", "mobile"]),
        ("claims intake form", "insurtech triage", ["insurtech", "ops"]),
        ("CLI release script", "open-source tooling", ["devtools", "oss"]),
        ("mentor booking calendar", "career mentorship", ["campus", "career"]),
    ]
    entries = []
    idx = 0
    for act in actions:
        for art in artifacts:
            title = f"{act[0]} {art[0]}"
            p_name, p_role = pick_persona(idx)
            diff = diff_for(idx)
            entries.append({
                "id": make_id("communication", "voice_conversation", idx, title),
                "module_id": "communication",
                "activity_id": "voice_conversation",
                "difficulty": diff,
                "tags": art[2] + ["spoken", "clarity"],
                "brief": {
                    "title": title,
                    "setting": act[4].format(
                        artifact=art[0],
                        team=art[1],
                        persona=p_name,
                        role=p_role,
                    ),
                    "persona_name": p_name,
                    "persona_role": p_role,
                    "candidate_role": "Engineering Intern / Applicant",
                    "stakes": f"Crisp, calm communication keeps the {art[1]} rollout credible and avoids expensive misunderstandings.",
                    "constraints": [act[1], act[2]],
                    "opening_line": act[3],
                },
            })
            idx += 1
    return entries


def gen_pronunciation_fluency() -> list[dict[str, Any]]:
    drill_frames = [
        ("Deliver a 25-second standup on", "Front-load the blocker instead of burying it at the end."),
        ("Give an executive summary of", "Use active verbs and pause cleanly between cause and fix."),
        ("Pitch your ownership story on", "Eliminate hedging phrases like 'kind of' or 'sort of'."),
        ("Explain a tough trade-off in", "Use crisp signposts: 'First, reliability... Second, speed...'."),
        ("Brief non-technical leads about", "Articulate numbers and timelines deliberately with zero fillers."),
        ("Give a calm status pause notice for", "Keep tone steady and avoid nervous repetition."),
        ("Deliver a crisp Q&A clarification on", "Lead directly with yes/no or the metric before adding context."),
        ("Summarize a 3-point postmortem for", "Pause one full second between each numbered takeaway."),
        ("Reframe a defensive excuse around", "Own the gap directly and state the next concrete step."),
        ("Answer 'Walk me through' regarding", "Keep sentences under 15 words and finish with impact."),
        ("Announce a schedule shift affecting", "Maintain steady downward inflection on key dates."),
        ("Present a 30-second risk callout on", "Avoid run-on clauses linked by 'and so like'."),
        ("Run a concise code-review debrief for", "Sound collaborative and specific without rambling apologies."),
        ("Deliver a sharp closing pitch tied to", "End on a decisive sentence rather than trailing off."),
        ("Translate a dense policy update on", "Stress key verbs and constraints clearly for listeners."),
    ]
    subjects = [
        ("checkout latency spikes", ["ecommerce", "backend"], "Checkout times jumped from 1.2s to 4.5s after yesterday's image-resize update; rolling back restored normal speed while you investigate."),
        ("campus placement registration drops", ["campus", "product"], "Student sign-ups fell 28% after the new three-step mobile verification form launched; a simpler single-screen fallback is ready to test."),
        ("webhook retry queue backlogs", ["api", "backend"], "A downstream partner outage caused 12,000 queued webhook retries to pile up for 20 minutes; adding backoff cleared the backlog."),
        ("Android image-upload crashes", ["mobile", "frontend"], "Uploading photos over 5MB crashes the Android app for 8% of users due to memory limits; client-side compression fixes it."),
        ("billing invoice rounding drift", ["fintech", "payments"], "Multi-currency tax totals were off by 1–2 cents on ~300 invoices due to mid-step rounding; affected invoices will be credited automatically."),
        ("clinic appointment reminder delays", ["healthtech", "ops"], "Morning SMS appointment reminders went out 40 minutes late because a batch job stalled; switching to a staggered schedule prevents repeats."),
        ("CI runner queue saturation", ["cloud", "devops"], "Pull request checks slowed from 4 minutes to 22 minutes during peak afternoon merges; caching dependencies cuts build time in half."),
        ("AI summary accuracy regressions", ["ai", "ml"], "A prompt tweak cut summary length but caused key dates to be dropped in 10% of test cases; reverting and adding date checks fixes it."),
        ("warehouse barcode sync errors", ["logistics", "ops"], "Offline handheld scanners lost 2% of morning scan updates when reconnecting to Wi-Fi; adding local retry receipts fixes the sync gap."),
        ("OAuth token refresh failures", ["security", "enterprise"], "Enterprise users were unexpectedly logged out after 1 hour because silent token refresh failed on older browser tabs; a patch is verified in staging."),
        ("live classroom video buffering", ["edtech", "media"], "Students on slower 4G connections hit buffering during peak evening classes; turning on lower-bitrate adaptive streams resolves it."),
        ("weekend staging cost overruns", ["cloud", "finops"], "Idle load-test servers left running over the weekend added $1,400 in extra cloud spend; auto-shutdown rules now stop them at 8 PM Friday."),
        ("hackathon team API mismatch", ["campus", "fullstack"], "The frontend expected camelCase JSON fields while the backend returned snake_case two hours before demo; adding a thin adapter aligns both sides."),
        ("search zero-result rate jumps", ["search", "data"], "Zero-result searches rose from 4% to 11% after removing plural synonyms; restoring the synonym list recovers normal match rates."),
        ("partner sandbox quota throttling", ["devtools", "api"], "A partner integration test script hit our 60-requests-per-minute sandbox cap and blocked other testers; isolating per-partner keys fixes it."),
        ("payroll tax batch timeouts", ["hr", "backend"], "Monthly payroll calculation timed out at 90% because all region files ran sequentially; splitting by region finishes in 6 minutes."),
        ("ride-matching surge anomalies", ["mobility", "data"], "Rainy-evening demand triggered brief 3x surge spikes in two zones due to stale driver counts; smoothing the 5-minute window stabilizes pricing."),
        ("internship capstone architecture", ["general", "career"], "You built a placement tracker with local SQLite storage and live AI coaching, cutting notice triage time from 10 minutes to 30 seconds."),
        ("accessibility keyboard navigation bugs", ["frontend", "ux"], "Keyboard users couldn't tab past the date picker in the application modal; fixing focus order restores full keyboard navigation."),
        ("enterprise onboarding checklist gaps", ["saas", "product"], "Three new enterprise teams stalled during setup because SSO instructions were buried in an appendix; a 4-step checklist cuts onboarding to one day."),
    ]
    entries = []
    idx = 0
    for df in drill_frames:
        for subj in subjects:
            title = f"{df[0]} {subj[0]}"
            p_name, p_role = pick_persona(idx + 3)
            diff = diff_for(idx)
            entries.append({
                "id": make_id("communication", "pronunciation_fluency", idx, title),
                "module_id": "communication",
                "activity_id": "pronunciation_fluency",
                "difficulty": diff,
                "tags": subj[1] + ["articulation", "pacing"],
                "brief": {
                    "title": title,
                    "setting": f"Background: {subj[2]} {p_name} ({p_role}) will coach you on crisp phrasing, steady pacing, and cutting filler words.",
                    "persona_name": p_name,
                    "persona_role": p_role,
                    "candidate_role": "Speaker / Candidate",
                    "stakes": "Crisp pacing without verbal fillers signals immediate confidence in HR and engineering interviews.",
                    "constraints": [df[1], "Keep your first pass under 30 seconds and tighten by 20% on retry."],
                    "opening_line": f"Let's run a pacing drill: {title}. Give me your tightest 25-second explanation right now—watch your fillers.",
                },
            })
            idx += 1
    return entries


def gen_technical_clarity() -> list[dict[str, Any]]:
    concepts = [
        ("database indexing trade-offs", "reports load slowly and stakeholders want every column indexed"),
        ("TTL cache staleness", "a merchant updated pricing and still saw old values for 90 seconds"),
        ("API rate limiting", "marketing fears request caps are blocking launch traffic"),
        ("eventual consistency", "wallet balance updated immediately in one screen while history lagged 3 seconds"),
        ("OAuth token expiration", "enterprise admins ask why users must re-authenticate periodically"),
        ("p99 tail latency", "average speed looks fast at 110ms while 1% of VIP users wait 4 seconds"),
        ("A/B test sample size", "growth wants to ship a winner after just four hours and 55 clicks"),
        ("webhooks vs polling", "a partner team queries our status endpoint every two seconds"),
        ("canary rollouts", "leadership asks why a verified hotfix takes two hours to reach all users"),
        ("compounding tech debt", "finance questions why a cleanup sprint is needed before new features"),
        ("encryption at rest", "compliance auditors ask how records stay safe on disk and over Wi-Fi"),
        ("vector vs keyword search", "legal wants contracts matched by intent even when phrasing differs"),
        ("stateless scaling", "a founder asks why simply buying a larger server hits limits"),
        ("precision vs recall", "risk ops complains either false alarms block good users or fraud slips through"),
        ("idempotency keys", "users tapping Pay twice on spotty networks worry about double charges"),
        ("blue-green deploys", "enterprise buyers fear a two-hour Sunday maintenance outage"),
        ("serverless cold starts", "sales noticed the first morning call takes 2.2s while later calls take 70ms"),
        ("dead-letter queues", "operations asks what happens when malformed events fail five times"),
        ("smoke regression tests", "a co-founder wants to skip tests completely to demo three days earlier"),
        ("API backward compatibility", "partners demand field renames without breaking older mobile apps"),
    ]
    listeners = [
        ("Finance Controller", "cost & risk impact", ["fintech", "enterprise"]),
        ("Product Marketing Lead", "customer messaging", ["product", "saas"]),
        ("Hospital Ops Director", "patient reliability", ["healthtech", "ops"]),
        ("Enterprise Client Admin", "trust & predictability", ["saas", "security"]),
        ("Campus Dean", "student fairness & uptime", ["campus", "edtech"]),
        ("Customer Support Lead", "ticket handling", ["ops", "support"]),
        ("VP of Sales", "deal guarantees", ["enterprise", "sales"]),
        ("Legal Compliance Officer", "auditability", ["security", "compliance"]),
        ("Growth Marketing Lead", "funnel accuracy", ["growth", "ecommerce"]),
        ("Logistics Hub Manager", "dispatch continuity", ["logistics", "ops"]),
        ("University Recruiter", "plain-English fluency", ["campus", "career"]),
        ("Merchandising Head", "flash-sale stability", ["ecommerce", "product"]),
        ("Startup Co-founder", "speed vs reliability", ["startup", "general"]),
        ("HR People Partner", "onboarding clarity", ["hr", "enterprise"]),
        ("Client Delivery Manager", "SLA expectations", ["consulting", "enterprise"]),
    ]
    entries = []
    idx = 0
    for c in concepts:
        for l in listeners:
            title = f"Explaining {c[0]} to a {l[0]}"
            p_name = PERSONAS[(idx + 5) % len(PERSONAS)][0]
            diff = diff_for(idx)
            entries.append({
                "id": make_id("communication", "technical_clarity", idx, title),
                "module_id": "communication",
                "activity_id": "technical_clarity",
                "difficulty": diff,
                "tags": l[2] + ["technical-translation", "clarity"],
                "brief": {
                    "title": title,
                    "setting": f"Situation: {c[1]}. Translate {c[0]} for {p_name} ({l[0]}), who cares primarily about {l[1]}.",
                    "persona_name": p_name,
                    "persona_role": l[0],
                    "candidate_role": "Engineer / Technical Partner",
                    "stakes": f"If {p_name} misreads the trade-off, they may push for a risky operational decision.",
                    "constraints": ["Avoid unexplained acronyms or code-level jargon.", "Use one everyday analogy tied directly to their goal."],
                    "opening_line": f"Quick question—I heard {c[1]}. Can you explain {c[0]} in plain English?",
                },
            })
            idx += 1
    return entries


# ---------------------------------------------------------------------------
# 2. PUBLIC SPEAKING
# ---------------------------------------------------------------------------

def gen_impromptu_speech() -> list[dict[str, Any]]:
    # 180 completely distinct, natural impromptu speaking prompts across 6 themes (30 each)
    theme_prompts = [
        # Theme 1: Engineering craft & habits
        ("Why clear writing beats raw coding speed", "Engineering All-Hands"),
        ("Lessons from a project that missed its launch target", "Startup Demo Night"),
        ("Why admitting ignorance builds trust faster than bluffing", "Placement Bootcamp Jury"),
        ("One daily habit that quietly ruins deep focus", "Toastmasters Critique Circle"),
        ("Specialist depth vs broad adaptability for new grads", "Alumni Career Mixer"),
        ("Why boring reliability outperforms flashy launches", "Engineering All-Hands"),
        ("How tight constraints spark sharper design choices", "Startup Demo Night"),
        ("Why active listening is an underrated engineering skill", "Toastmasters Critique Circle"),
        ("Separating busy sprint motion from real user impact", "Engineering All-Hands"),
        ("Why good documentation multiplies async team velocity", "Engineering All-Hands"),
        ("When shipping fast helps—and when it quietly hurts", "Startup Demo Night"),
        ("How vanity metrics mislead well-meaning product teams", "Startup Demo Night"),
        ("Why shadowing customer support transforms how you build", "Engineering All-Hands"),
        ("Why removing complexity demands deeper skill than adding features", "Engineering All-Hands"),
        ("How tiny accessibility defaults affect millions daily", "Toastmasters Critique Circle"),
        ("Why celebrating near-misses prevents major outages", "Engineering All-Hands"),
        ("The hidden productivity tax of constant Slack switching", "Toastmasters Critique Circle"),
        ("Why side projects stall without five real user chats", "Startup Demo Night"),
        ("How ethical defaults matter even in hackathon prototypes", "Campus Tech Townhall"),
        ("Why low-bandwidth constraints inspire leaner software", "Alumni Career Mixer"),
        ("The danger of premature optimization in early prototypes", "Startup Demo Night"),
        ("Why readable code is an act of teammate empathy", "Engineering All-Hands"),
        ("What debugging teaches you about staying calm under ambiguity", "Placement Bootcamp Jury"),
        ("Why postmortems fail whenever blame sneaks into the room", "Engineering All-Hands"),
        ("Choosing boring proven tools over resume-driven hype", "Alumni Career Mixer"),
        ("Why latency is a user-experience feature, not just ops", "Startup Demo Night"),
        ("How small automated checks save hours of launch stress", "Engineering All-Hands"),
        ("Why prototyping on paper saves weeks of wasted code", "Startup Demo Night"),
        ("Learning to read error logs before guessing causes", "Campus Tech Townhall"),
        ("Why mentoring juniors sharpens your own fundamentals", "Alumni Career Mixer"),

        # Theme 2: Campus, education & placements
        ("Should college grades weigh shipped projects over exams?", "Campus Tech Townhall"),
        ("What student clubs teach that classrooms never cover", "Campus Tech Townhall"),
        ("Should campus job portals publish transparent pay bands?", "Campus Tech Townhall"),
        ("How remote internships reshape early-career mentorship", "Alumni Career Mixer"),
        ("One placement-season myth students outgrow too late", "Placement Bootcamp Jury"),
        ("Should open-source contributions earn university degree credit?", "Campus Tech Townhall"),
        ("Why curiosity outperforms memorized answers in interviews", "Placement Bootcamp Jury"),
        ("Optimizing resumes for humans instead of keyword scanners", "Placement Bootcamp Jury"),
        ("Should universities teach negotiation alongside algorithms?", "Campus Tech Townhall"),
        ("Why tier-2 and tier-3 builders bring underrated grit", "Alumni Career Mixer"),
        ("Handling rejection streaks without losing self-belief", "Placement Bootcamp Jury"),
        ("Why teaching a concept proves whether you truly grasp it", "Toastmasters Critique Circle"),
        ("How peer mock interviews beat solo preparation", "Placement Bootcamp Jury"),
        ("Why CGPA tells half the story—and what completes it", "Placement Bootcamp Jury"),
        ("Turning a failed hackathon into your best interview story", "Campus Tech Townhall"),
        ("Why asking smart questions flips an interview dynamic", "Placement Bootcamp Jury"),
        ("Balancing semester academics with real-world internships", "Campus Tech Townhall"),
        ("Why cold outreach works when backed by genuine proof", "Alumni Career Mixer"),
        ("How campus tech fests teach real vendor negotiation", "Campus Tech Townhall"),
        ("Why comparing offer timelines ruins clarity on personal fit", "Placement Bootcamp Jury"),
        ("Building a public portfolio when NDA work stays private", "Alumni Career Mixer"),
        ("Why small-town resourcefulness translates into startup grit", "Startup Demo Night"),
        ("Should final-year capstones solve real local civic problems?", "Campus Tech Townhall"),
        ("How imposter syndrome hides behind perfectionism", "Toastmasters Critique Circle"),
        ("Why a gap semester spent building can beat passive classes", "Alumni Career Mixer"),
        ("Preparing for behavioral rounds with the rigor of DSA", "Placement Bootcamp Jury"),
        ("Why alumni networks run on generosity before requests", "Alumni Career Mixer"),
        ("How study groups succeed when roles stay explicit", "Campus Tech Townhall"),
        ("Why learning in public beats polishing drafts forever", "Startup Demo Night"),
        ("Staying grounded after landing an early dream offer", "Campus Tech Townhall"),

        # Theme 3: Teamwork, leadership & communication
        ("Disagreeing calmly in a room of louder voices", "Toastmasters Critique Circle"),
        ("What sports or music teach about high-pressure teamwork", "Toastmasters Critique Circle"),
        ("Building confidence as the youngest person in the room", "Placement Bootcamp Jury"),
        ("What makes an apology credible after a missed deadline", "Toastmasters Critique Circle"),
        ("Why cross-functional empathy rivals technical depth", "Engineering All-Hands"),
        ("Separating personal identity from blunt code critique", "Engineering All-Hands"),
        ("Why great leads absorb blame down and share credit up", "Alumni Career Mixer"),
        ("Saying no to good ideas to protect time for great ones", "Startup Demo Night"),
        ("How clear signposting rescues restless executive audiences", "Toastmasters Critique Circle"),
        ("Why silent teammates often hold the sharpest observations", "Engineering All-Hands"),
        ("Handling public credit disputes without turning petty", "Placement Bootcamp Jury"),
        ("Why crisp 3-bullet updates earn more trust than long essays", "Engineering All-Hands"),
        ("Delivering bad news early before small slips snowball", "Startup Demo Night"),
        ("Why psychological safety starts with how leaders react to errors", "Engineering All-Hands"),
        ("Bridging the language gap between engineers and finance", "Alumni Career Mixer"),
        ("How to ask a busy mentor for help in ninety seconds", "Placement Bootcamp Jury"),
        ("Why team rituals decay unless someone guards their purpose", "Engineering All-Hands"),
        ("Managing energy—not just calendar hours—during launch weeks", "Startup Demo Night"),
        ("Turning heated design debates into shared experiments", "Engineering All-Hands"),
        ("Why follow-through matters more than charisma in student leads", "Campus Tech Townhall"),
        ("Giving tough feedback to a close friend without losing trust", "Toastmasters Critique Circle"),
        ("Why listening to understand beats waiting for your turn to speak", "Toastmasters Critique Circle"),
        ("Resetting expectations gracefully when estimates go wrong", "Placement Bootcamp Jury"),
        ("How transparent handoffs eliminate hero-engineer bottlenecks", "Engineering All-Hands"),
        ("Why humor diffuses tension—and when it crosses the line", "Toastmasters Critique Circle"),
        ("Leading without authority in volunteer student organizations", "Campus Tech Townhall"),
        ("Why over-communicating beats assuming alignment in remote pods", "Engineering All-Hands"),
        ("Knowing when to escalate upward instead of struggling silently", "Placement Bootcamp Jury"),
        ("How concise openings win skeptical decision-makers fast", "Toastmasters Critique Circle"),
        ("Why reliability in tiny promises builds outsized reputation", "Alumni Career Mixer"),

        # Theme 4: AI, society, product & future of work
        ("How AI copilots shift junior engineers toward review skill", "Alumni Career Mixer"),
        ("Why human judgment grows pricier as code generation gets cheap", "Startup Demo Night"),
        ("Designing voice-first products for first-time smartphone users", "Startup Demo Night"),
        ("When friction in UX intentionally protects users from mistakes", "Engineering All-Hands"),
        ("Why privacy policies fail nobody reads beyond scroll one", "Toastmasters Critique Circle"),
        ("How recommendation feeds shape curiosity vs echo chambers", "Toastmasters Critique Circle"),
        ("Why offline-first software still matters in fast-growing cities", "Startup Demo Night"),
        ("The hidden environmental energy bill behind casual AI prompts", "Campus Tech Townhall"),
        ("Why explainability matters more in healthcare than in music apps", "Alumni Career Mixer"),
        ("How micro-payments changed everyday trust in small commerce", "Alumni Career Mixer"),
        ("Why open-source maintainers burn out—and how firms can help", "Engineering All-Hands"),
        ("Designing notifications that respect human attention", "Startup Demo Night"),
        ("Why hardware-software co-design is returning in edge AI", "Campus Tech Townhall"),
        ("The promise and limits of gamification in adult learning", "Toastmasters Critique Circle"),
        ("Why local public transit data unlocks massive urban time", "Campus Tech Townhall"),
        ("How deepfakes raise the bar for cryptographic provenance", "Alumni Career Mixer"),
        ("Why digital inclusion requires designing for older adults too", "Toastmasters Critique Circle"),
        ("Balancing personalization magic against creeping surveillance", "Startup Demo Night"),
        ("Why small focused SaaS tools outlast bloated all-in-one suites", "Startup Demo Night"),
        ("How continuous unlearning defines long-term tech careers", "Alumni Career Mixer"),
        ("Why crisis tools must degrade gracefully when networks drop", "Engineering All-Hands"),
        ("Should public digital infrastructure always stay open-standard?", "Campus Tech Townhall"),
        ("How remote work redistributes opportunity beyond metro hubs", "Alumni Career Mixer"),
        ("Why trust takes years to earn and one careless breach to lose", "Engineering All-Hands"),
        ("What makes an everyday tool feel genuinely respectful of users", "Toastmasters Critique Circle"),
        ("Why small daily compounding beats bursts of heroic crunch", "Toastmasters Critique Circle"),
        ("How cross-cultural teams avoid subtle idiom misunderstandings", "Alumni Career Mixer"),
        ("Why clear problem framing solves half of every hard bug", "Engineering All-Hands"),
        ("The courage to kill a pet feature users ignore", "Startup Demo Night"),
        ("What lifelong curiosity looks like five years after graduation", "Alumni Career Mixer"),

        # Theme 5: Personal growth, resilience & ethics
        ("Saying 'I changed my mind' gracefully when data shifts", "Toastmasters Critique Circle"),
        ("Why comparison on social feeds distorts early career pacing", "Campus Tech Townhall"),
        ("One book, talk, or paper that permanently rewired your thinking", "Toastmasters Critique Circle"),
        ("How boredom sparks ideas constant scrolling smothers", "Toastmasters Critique Circle"),
        ("Why saying 'I need help' early is strength, not weakness", "Placement Bootcamp Jury"),
        ("Dealing fairly when a group member carries less weight", "Placement Bootcamp Jury"),
        ("Why sleep and recovery sharpen analytical reasoning", "Campus Tech Townhall"),
        ("What happens when everyone optimizes only their own KPI", "Engineering All-Hands"),
        ("Why deliberate silence after a question commands the room", "Toastmasters Critique Circle"),
        ("Recovering poise within five seconds after forgetting your line", "Toastmasters Critique Circle"),
        ("Why integrity under zero supervision defines character", "Placement Bootcamp Jury"),
        ("Turning vague self-criticism into concrete weekly experiments", "Alumni Career Mixer"),
        ("Why patience during slow mastery pays off in year three", "Alumni Career Mixer"),
        ("How volunteering outside tech sharpens product empathy", "Toastmasters Critique Circle"),
        ("Why clarity of thought shows up first in spoken structure", "Placement Bootcamp Jury"),
        ("Navigating family expectations vs unconventional career paths", "Campus Tech Townhall"),
        ("Why protecting uninterrupted morning hours changes output", "Toastmasters Critique Circle"),
        ("What makes a mentorship relationship mutually rewarding", "Alumni Career Mixer"),
        ("Why honest self-audits beat chasing external validation", "Toastmasters Critique Circle"),
        ("One assumption you held two years ago that proved completely wrong", "Toastmasters Critique Circle"),
        ("Why stories stick ten times longer than raw bullet lists", "Toastmasters Critique Circle"),
        ("Handling conflicting advice from ten smart people at once", "Placement Bootcamp Jury"),
        ("Why finishing the last 10% separates builders from dreamers", "Startup Demo Night"),
        ("How small thank-you notes compound goodwill over a decade", "Alumni Career Mixer"),
        ("Why staying calm in emergencies is contagious for a whole team", "Engineering All-Hands"),
        ("Recognizing burnout before cynicism creeps into your craft", "Alumni Career Mixer"),
        ("Why structured constraints liberate beginner speakers", "Toastmasters Critique Circle"),
        ("How learning a non-tech hobby improves engineering creativity", "Toastmasters Critique Circle"),
        ("Why every career leap starts with an uncomfortable conversation", "Alumni Career Mixer"),
        ("Leaving every team healthier than you found it", "Placement Bootcamp Jury"),
    ]
    aud_roles = {
        "Placement Bootcamp Jury": "Hiring & Communication Evaluators",
        "Campus Tech Townhall": "200 Engineering Students & Faculty",
        "Toastmasters Critique Circle": "Peer Speakers & Evaluators",
        "Startup Demo Night": "Founders & Early-Stage Mentors",
        "Engineering All-Hands": "Cross-Functional Product Team",
        "Alumni Career Mixer": "Visiting Industry Alumni",
    }
    entries = []
    for idx, (title, aud) in enumerate(theme_prompts):
        diff = diff_for(idx)
        entries.append({
            "id": make_id("public_speaking", "impromptu_speech", idx, title),
            "module_id": "public_speaking",
            "activity_id": "impromptu_speech",
            "difficulty": diff,
            "tags": ["impromptu", "speaking", "structure"],
            "brief": {
                "title": title,
                "setting": f"You have 1 minute to read and prepare, then 2 minutes to speak to the {aud} ({aud_roles[aud]}), followed by speech-driven audience Q&A if warranted.",
                "persona_name": aud,
                "persona_role": aud_roles[aud],
                "candidate_role": "Lightning Speaker",
                "stakes": "Winning the room in the first 15 seconds and fielding Q&A calmly decides audience engagement.",
                "constraints": ["Open with a vivid hook, contrast, or micro-story—never 'Today my topic is...'", "Use clear 2-to-3-point signposting and end with a crisp takeaway."],
                "opening_line": f"Your impromptu topic for the {aud} is: \"{title}\". Take a breath and start whenever you're ready.",
            },
        })
    return entries


def gen_structured_presentation() -> list[dict[str, Any]]:
    topics = [
        ("Capstone Architecture Pitch", "present problem urgency, design trade-offs, benchmarks, and next milestones"),
        ("Post-Incident Review Briefing", "walk through outage timeline, root cause, customer impact, and three guardrails"),
        ("Build vs Buy Auth Proposal", "compare managed identity costs, migration risk, and security maintenance"),
        ("Internship Impact Readout", "demonstrate production ownership, measurable gains, and cross-team lessons"),
        ("Accessibility Audit Remediation", "highlight critical keyboard/screen-reader gaps and a two-sprint fix plan"),
        ("AI Feature Go-Live Review", "present hallucination rate, latency budget, human fallback, and go/no-go call"),
        ("Campus Portal UX Redesign", "justify mobile-first fixes cutting student missed-deadline complaints"),
        ("Cloud Cost Optimization Plan", "show idle cluster waste and caching savings worth 28% monthly burn"),
        ("Mobile Crash Recovery Plan", "diagnose 4GB device startup crashes and pitch staged rollout gates"),
        ("Hackathon Finals Demo Pitch", "frame real user pain, live prototype validation, and 90-day roadmap"),
        ("Privacy Compliance Migration", "map PII log cleanup across services with zero analytics downtime"),
        ("Developer Onboarding Overhaul", "cut new-hire time-to-first-PR from 9 days to 2 days"),
        ("Legacy API Sunset Roadmap", "transition enterprise partners off v1 endpoints cleanly in 90 days"),
        ("Tech Fest Sponsor Proposal", "present attendance projections, sponsor ROI tiers, and contingency plan"),
        ("Search Relevance Experiment", "weigh offline ranking gains against live click-through lift"),
        ("Onboarding Drop-Off Recovery", "pitch progressive disclosure steps to fix Step-3 funnel abandonment"),
        ("Regression Testing Strategy", "add contract and smoke coverage before refactoring legacy billing"),
        ("Open-Source Campus Cohort", "launch an 8-week senior-to-junior mentorship program"),
        ("Latency SLO Enforcement", "introduce automated p95 regression gates across checkout APIs"),
        ("Support Ticket Deflection Demo", "roll out self-serve diagnostics cutting repetitive Tier-1 load"),
    ]
    rooms = [
        ("Industry Jury", "Technical & Business Evaluators", ["general", "career"]),
        ("VP Engineering & Platform Leads", "Executive Infra Panel", ["cloud", "backend"]),
        ("Product & Design Steering", "Cross-Functional Leads", ["product", "ux"]),
        ("Return-Offer Hiring Committee", "Engineering Managers", ["career", "internship"]),
        ("Enterprise Client Stakeholders", "External Account Panel", ["enterprise", "saas"]),
        ("University Dean & Placement Cell", "Academic Administration", ["campus", "edtech"]),
        ("Seed Startup Mentors", "Product & Growth Judges", ["startup", "growth"]),
        ("Security & Compliance Council", "Risk Reviewers", ["security", "compliance"]),
        ("Finance & Operations Leaders", "Budget Owners", ["fintech", "ops"]),
        ("Mobile & QA Release Leads", "Release Readiness Board", ["mobile", "qa"]),
        ("Data & AI Product Council", "ML & Analytics Leads", ["ai", "data"]),
        ("Logistics & Ops Directors", "Fulfillment Stakeholders", ["logistics", "ops"]),
    ]
    entries = []
    idx = 0
    for tp in topics:
        for rm in rooms:
            title = f"{tp[0]} to {rm[0]}"
            p_name = PERSONAS[(idx + 1) % len(PERSONAS)][0]
            diff = diff_for(idx)
            entries.append({
                "id": make_id("public_speaking", "structured_presentation", idx, title),
                "module_id": "public_speaking",
                "activity_id": "structured_presentation",
                "difficulty": diff,
                "tags": rm[2] + ["presentation", "executive-speaking"],
                "brief": {
                    "title": title,
                    "setting": f"You have 60s prep and a 3-minute presentation slot before {p_name} ({rm[0]} — {rm[1]}). Goal: {tp[1]}.",
                    "persona_name": p_name,
                    "persona_role": rm[0],
                    "candidate_role": "Lead Presenter",
                    "stakes": f"{rm[0]} will approve or block your proposal based on executive clarity and Q&A composure.",
                    "constraints": ["Deliver the headline recommendation inside the first 20 seconds.", "Use 3 signposted sections and close with an explicit decision ask."],
                    "opening_line": f"We have three minutes for your {tp[0]}—walk us through your core recommendation first, then we'll dig into Q&A.",
                },
            })
            idx += 1
    return entries


# ---------------------------------------------------------------------------
# 3. GROUP DISCUSSION
# ---------------------------------------------------------------------------

def gen_gd_campus() -> list[dict[str, Any]]:
    # Rich, distinct campus placement GD motions across tech, society, policy, campus, economics
    raw_motions = [
        ("AI coding assistants in university lab exams", "Nearly 70% of CS students use AI helpers daily while lab exams remain strictly offline.", "Does banning AI tools preserve debugging instincts or merely reward syntax recall?"),
        ("Remote internships vs in-office mentorship for freshers", "Remote tracks widen access beyond metros, yet managers see slower junior ramp-up.", "Should fresh graduates prioritize in-office cohorts despite higher living costs?"),
        ("CGPA cutoffs vs portfolio hiring in campus drives", "Recruiters filter thousands of applicants via GPA while risking false negatives on builders.", "Can high-volume campus placements replace GPA cutoffs with project reviews?"),
        ("Gig-platform affordability vs mandatory worker benefits", "Ten-minute delivery creates flexible jobs amid intense debate over safety and insurance.", "Where should regulation balance consumer convenience against gig-worker security?"),
        ("Four-day workweeks in high-growth tech firms", "Mature software firms report steady output in pilots while startups fear lost speed.", "Does a shorter week boost sustainable focus or quietly spill work into weekends?"),
        ("Regional language UI vs English-first product launches", "Most new internet users outside metros prefer native-language voice and UI.", "Should startups localize from day one or prove fit in English first?"),
        ("Deep-tech R&D funding vs immediate skilling programs", "Deep-tech breakthroughs take 8–10 years while vocational skilling creates jobs inside months.", "How should public budgets split between frontier labs and immediate jobs?"),
        ("Real-ID verification on social platforms vs anonymity", "Bot networks spread scams and deepfakes while mandatory KYC threatens whistleblowers.", "Does identity verification clean discourse or chill legitimate speech?"),
        ("Single-branch engineering degrees vs flexible minors", "Modern roles blend software, domain data, and product sense while core systems anchor depth.", "Should rigid branch silos give way to modular interdisciplinary degrees?"),
        ("Private EV subsidies vs expanding electric city buses", "EV tax breaks favor higher-income buyers first while clean buses serve daily commuters.", "Which transit investment cuts congestion and emissions faster?"),
        ("Open-weight AI models vs licensed proprietary releases", "Open weights speed academic auditing while closed APIs claim tighter misuse guardrails.", "Should frontier AI models stay open to researchers or require safety licensing?"),
        ("Strict hostel curfews in professional colleges", "Administrations cite safety and discipline while adult students ask for trust and autonomy.", "Do rigid campus curfews prepare students or delay self-governance?"),
        ("Cashless UPI ubiquity vs offline payment resilience", "Digital rails eliminate friction yet telecom blackouts can stall neighborhood trade.", "What safeguards keep digital payment systems fast and failure-tolerant?"),
        ("Early startup profitability vs venture blitzscaling", "Zero-rate capital rewarded growth at massive burn; tighter markets demand unit economics.", "Does early profitability build endurance or cede scale to global rivals?"),
        ("App engagement streaks: healthy habit or dark pattern?", "Gamified streaks lift retention 20% while fueling compulsive screen dependency.", "Where does helpful nudging cross into unethical manipulation?"),
        ("Global tech migration vs domestic innovation ecosystems", "Graduates leave for research budgets abroad while diaspora networks mentor founders back home.", "Should policy curb talent outflow or harness global alumni bridges?"),
        ("Strict data localization vs cross-border SaaS scaling", "Sovereignty laws protect citizen jurisdiction while raising cloud cost for small SaaS.", "Do localization mandates strengthen security or handicap startups?"),
        ("Mandatory peer code review vs rapid solo shipping", "Reviews catch subtle defects yet over-process stalls tiny urgent fixes.", "How much ceremony helps juniors grow without creating bottlenecks?"),
        ("Universal basic income vs targeted reskilling vouchers", "Clerical automation moves faster than traditional college retraining programs adapt.", "Is direct cash support realistic or are targeted upskilling grants smarter?"),
        ("Influencer career roadmaps vs institutional mentorship", "Short-form tech creators reach millions while oversimplifying craft for clicks.", "How should students filter real signal from viral career hype?"),
        ("Mandatory industry internships vs academic theses", "Internships teach real team git workflows; theses build deep research rigor.", "Which requirement prepares undergraduates better for modern tech careers?"),
        ("Algorithmic surge pricing during city emergencies", "Higher payouts bring drivers out in storms while sparking outrage over exploitation.", "Should price caps hold during crises even if supply drops?"),
        ("Anonymous peer ratings in university group projects", "Free-riding plagues group grades yet peer scoring can trigger campus politics.", "Do peer ratings improve fairness or poison collaboration?"),
        ("Consumer AI apps vs modernizing municipal civic tech", "Flashy consumer bots draw VC headlines while transit, water, and clinics lack basics.", "Where can young engineers create higher lasting impact this decade?"),
        ("Banning laptops and phones in lecture halls", "Devices split attention while digital notes and code sandboxes aid visual learners.", "Do device bans improve focus or treat university adults like kids?"),
        ("Should companies drop DSA whiteboard rounds for take-home tasks?", "Take-homes reflect real work better yet face AI cheating and time-burden critiques.", "Which screening format balances fairness, scale, and signal?"),
        ("Mandatory open-book engineering exams vs closed memorization", "Real engineering allows docs; critics fear students skip foundational mental models.", "Would open-book exams raise conceptual rigor or lower baseline fluency?"),
        ("Rise of one-person AI-leveraged micro-startups", "Solo builders ship SaaS with AI agents while traditional teams debate defensibility.", "Can solo micro-firms sustain enterprise reliability over five years?"),
        ("Should social feeds turn off infinite scroll for minors?", "Autoplay and endless feeds maximize ad minutes amid rising teen attention concerns.", "Should regulators mandate friction or leave controls to parents?"),
        ("Corporate campus bonds and two-year retention clauses", "Training freshers costs months of mentoring; lock-in bonds trap unhappy juniors.", "Are training clawback clauses fair protection or anti-worker lock-in?"),
        ("Hyper-personalized edtech tutors vs peer classroom learning", "AI tutors pace individually while classrooms build debate, grit, and social cohesion.", "What role should human teachers own once adaptive tutors proliferate?"),
        ("Mandatory ESG reporting for fast-growing tech startups", "Climate disclosures promote accountability yet add heavy compliance overhead early.", "When should sustainability audits become mandatory by company size?"),
        ("Using satellite and drone monitoring for urban zoning", "Automated imagery spots illegal construction fast while raising neighborhood privacy alarms.", "How should cities govern aerial civic monitoring?"),
        ("Subscription fatigue vs one-time software ownership", "Recurring SaaS funds continuous updates while consumers resent paying forever for utilities.", "Will one-time local-first software stage a comeback?"),
        ("Should campus placement cells limit offers per student?", "One-offer caps spread jobs across batches while limiting top performers' upside.", "Do placement caps protect equity or penalize consistent effort?"),
        ("Automated shortlisting video interviews vs human screens", "Async AI video screens handle 10,000 applicants while risking accent and lighting bias.", "Where should human judgment stay mandatory in hiring?"),
        ("Nuclear small modular reactors vs solar-plus-battery grids", "Industrial AI data centers demand 24/7 baseload power renewables struggle to steady alone.", "How should energy grids balance clean baseload with public risk perception?"),
        ("Public digital DPI rails vs private super-app ecosystems", "Open protocols lower entry barriers for small merchants; super-apps optimize UX speed.", "Which model drives healthier competition long term?"),
        ("Should employers monitor remote work via keystroke telemetry?", "Activity trackers claim accountability while destroying trust and encouraging fake motion.", "How should remote teams measure output without surveillance?"),
        ("Right-to-repair laws vs sealed waterproof hardware design", "Modular replaceable batteries cut e-waste while sealed designs enable thinner phones.", "Should governments enforce user-replaceable parts across consumer tech?"),
        ("Should universities abolish attendance mandates for senior years?", "Final-year students juggle projects and placements while professors warn of empty classrooms.", "Does removing mandatory attendance build self-discipline or hurt academic rigor?"),
        ("Public funding for esports vs traditional college athletics", "Competitive gaming draws huge student audiences while physical sports promote lifelong health.", "Should university sports budgets allocate equal grants to esports teams?"),
        ("Autonomous delivery robots vs urban pedestrian sidewalk space", "Last-mile bots ease traffic while crowding narrow sidewalks for wheelchair users and seniors.", "Should cities restrict sidewalk bots until dedicated lanes exist?"),
        ("Banning unpaid research internships at prestigious labs", "Top labs attract eager undergrads unpaid while pricing out financially constrained students.", "Should universities prohibit unpaid academic assistantships?"),
        ("Mandatory mental-health break weeks in engineering colleges", "Intense semester sprints drive burnout while extra breaks compress lab schedules.", "Do mid-semester wellness pauses boost retention or squeeze exam prep?"),
        ("Should public transit be completely fare-free in major metros?", "Free buses shift commuters off private cars while straining municipal maintenance budgets.", "Is zero-fare transit economically sustainable for fast-growing Indian cities?"),
        ("Micro-credentials and bootcamps vs four-year CS degrees", "Focused 6-month cohorts teach current stacks fast while degrees anchor math and systems.", "Will skill-verified portfolios erode degree premiums inside five years?"),
        ("Banning targeted political ads on short-video platforms", "Micro-targeted reels sway young voters silently while broad bans hurt grassroots campaigns.", "Should platforms ban micro-targeted civic ads before elections?"),
        ("Mandatory cybersecurity audits for campus student apps", "Student-built fest and mess apps collect thousands of emails with zero pentesting.", "Should colleges require security sign-off before hosting student-run portals?"),
        ("Dynamic congestion pricing for peak-hour city bridges", "Peak tolls cut gridlock 25% while hitting daily working-class commuters hardest.", "Can congestion fees stay fair when paired with transit rebates?"),
        ("Should AI-generated art and music require mandatory watermarks?", "Provenance tags protect human creators while open editing tools strip metadata easily.", "Can mandatory AI watermarking work technically and legally?"),
        ("Year-round co-op programs vs summer-only internships", "Six-month co-ops let interns own real launches while delaying graduation timelines.", "Should Indian engineering degrees adopt mandatory 6-month co-op semesters?"),
        ("Banning single-use packaging on university campuses", "Reusable mealware cuts landfill plastic while stressing hostel washing logistics.", "How can campuses eliminate disposable packaging without hurting vendor economics?"),
        ("Should fintech apps block late-night impulsive stock trading?", "Cool-off friction protects retail investors while users resent paternalistic app locks.", "Where does consumer protection cross into overreach?"),
        ("Open-access academic journals vs commercial publisher paywalls", "Taxpayer-funded research sits behind steep paywalls while open journals face APC cost issues.", "How should public grants mandate open scientific publishing?"),
        ("Mandatory civic volunteering credits for engineering graduates", "Community field work builds real empathy while overloaded syllabi leave thin hours.", "Does compulsory service create genuine engagement or checkbox cynicism?"),
        ("Should companies disclose layoff history on campus hiring portals?", "Students commit career plans without knowing recent churn; firms fear unfair stigma.", "What pre-offer transparency should placement cells require from recruiters?"),
        ("Hyper-local neighborhood delivery dark stores vs local kiranas", "10-minute dark stores offer sharp convenience while squeezing neighborhood grocers.", "Can quick-commerce platforms partner with local stores instead of displacing them?"),
        ("Mandatory multilingual safety labels on consumer AI hardware", "Voice smart devices enter non-English homes with English-only privacy settings.", "Should regulators enforce local-language setup and privacy controls?"),
        ("Using generative AI tutors in rural government schools", "Vernacular voice tutors scale personalized practice while risking uneven device access.", "What infrastructure must precede AI classroom rollouts?"),
        ("Should tech conferences cap ticket prices for students?", "High-fee summits price out self-funded learners while sponsors cover steep venue costs.", "Are tiered student scholarships better than flat price caps?"),
        ("Banning algorithmic autoplay on educational video platforms", "Autoplay encourages passive binge-watching instead of active recall and note-taking.", "Should learning apps disable autoplay by default?"),
        ("Public bug bounties for municipal government portals", "Citizen portals handle sensitive IDs yet lack modern vulnerability disclosure programs.", "How can city governments safely run legal white-hat bounty programs?"),
        ("Should freshers negotiate first offers or accept standard bands?", "Negotiating shows confidence in startups yet risks friction in rigid campus parity rules.", "When does salary negotiation help vs backfire for new grads?"),
        ("Standardizing USB-C and universal chargers across IoT hardware", "Common connectors slash e-waste while tiny wearable sensors cite space constraints.", "Should universal charging mandates expand beyond phones and laptops?"),
        ("Replacing annual performance ratings with continuous feedback", "Yearly bell curves create political fear while uncalibrated feedback lacks promotion clarity.", "Can large companies run fair compensation without numerical ratings?"),
        ("Should cities convert idle office floors into student housing?", "Hybrid work left commercial vacancies while university towns face steep rent spikes.", "Are office-to-dorm conversions practical or overly expensive?"),
        ("Mandating human customer support escalation paths by law", "Infinite chatbot loops trap consumers during urgent billing disputes.", "Should consumer law guarantee one-click human escalation?"),
        ("Using blockchain credentials vs centralized university registries", "Tamper-proof digital degrees ease global verification while key-loss recovery remains clumsy.", "Do decentralized academic credentials solve real friction over signed PDFs?"),
        ("Should coding contests ban pre-written template libraries?", "Strict from-scratch rules test raw fluency while templates mirror real library reuse.", "What rules make competitive programming fair and relevant today?"),
        ("Investing in high-speed intercity rail vs regional airport subsidies", "Rail moves high commuter volume cleanly while regional flights link remote hubs fast.", "Which transport backbone delivers higher economic return per rupee?"),
        ("Mandatory sabbatical or mental-health leave after major launches", "Post-crunch recovery prevents silent attrition while small teams fear coverage gaps.", "Should rest weeks after intense launches be company policy?"),
        ("Should campus clubs elect leads by peer vote or faculty interview?", "Student votes favor popularity while faculty selection risks safe conformity.", "What hybrid selection model picks accountable student leaders?"),
        ("Taxing automated warehouse robotics to fund worker transition", "Automation boosts logistics speed while displacing manual sorting jobs.", "Does an automation tax protect workers or slow domestic competitiveness?"),
        ("Should healthcare wearables share raw telemetry with insurers?", "Healthy-habit discounts lower premiums while penalizing chronic conditions raises alarm.", "How should wearable health data be walled off from insurance pricing?"),
        ("Encouraging gap years before university vs straight-through entry", "Real-world work clarifies motivation while families fear losing academic momentum.", "Does a structured pre-college gap year improve engineering outcomes?"),
        ("Should open-source licenses restrict military or surveillance use?", "Ethical clauses reflect maintainer values while breaking OSI open-source definitions.", "Can ethical software licensing stay practical without fragmenting ecosystems?"),
        ("Mandatory local internship quotas for state-funded tech parks", "Tax-subsidized tech hubs gain land perks while surrounding colleges seek hiring pipelines.", "Do regional hiring quotas build ecosystems or distort merit hiring?"),
        ("Designing social platforms without public like and follower counts", "Hiding vanity counts lowers teen anxiety while creators rely on visible reach metrics.", "Would removing public popularity counters make online communities healthier?"),
        ("Should autonomous vehicles prioritize passenger or pedestrian safety?", "Edge-case trolley dilemmas spark ethics debates even when 99% of gains come from fewer crashes.", "How should regulators certify safety trade-offs in self-driving software?"),
        ("Replacing paper textbooks with tablet rentals in colleges", "Digital texts update live and cut weight while screen fatigue and battery access hurt focus.", "Are all-digital campus libraries equitable across student budgets?"),
        ("Should SaaS companies be fined for dark-pattern cancellation flows?", "Making users call support to cancel boosts short-term retention while eroding brand trust.", "Should 'one-click cancel' laws enforce strict parity with sign-up?"),
        ("Building sovereign regional cloud regions vs global hyperscalers", "Local clouds ensure data control while struggling to match global economies of scale.", "When is regional cloud infrastructure worth the higher unit cost?"),
        ("Should university admissions reserve seats for Olympiad/hackathon winners?", "Exceptional builders sometimes miss rote entrance cutoffs while seats remain zero-sum.", "How can admissions reward verified real-world building fairly?"),
        ("Banning work emails and Slack pings after 8pm by company policy", "Quiet hours protect recovery while global remote teams work across staggered zones.", "How do distributed teams protect downtime without hurting flexibility?"),
        ("Using synthetic patient data to accelerate medical AI startups", "Synthetic datasets bypass privacy roadblocks while risking subtle distribution blind spots.", "Where is synthetic data safe enough vs real clinical records?"),
        ("Should colleges grade communication skills in technical labs?", "Demo clarity predicts workplace success while technical graders fear subjective bias.", "Can structured rubrics make spoken demos fair in engineering courses?"),
        ("Subsidizing public community maker-spaces and hardware labs", "Shared 3D printers and oscilloscopes unlock invention beyond wealthy campuses.", "Do public maker-spaces justify municipal funding over school basics?"),
        ("Mandating offline-capable banking apps for rural reliability", "USSD and offline fallback save transactions during weak signal while raising fraud surface.", "How should fintech balance rural accessibility with transaction security?"),
        ("Should AI companions carry explicit relationship-boundary disclosures?", "Always-agreeable chat companions ease loneliness while fostering unhealthy emotional dependence.", "What design guardrails should govern consumer companion AI?"),
        ("Promoting generalist product engineers vs strict frontend/backend silos", "Full-ownership engineers ship faster in small pods while deep specialists master scale.", "Which team topology works best for a 20-person startup?"),
        ("Should public transit apps open real-time GPS feeds to third-party devs?", "Open transit APIs spawn helpful commuter apps while agencies worry about server load.", "Why should civic transit data remain open by default?"),
        ("Mandatory financial literacy workshops during college orientation", "Fresh graduates sign leases, loans, and stock grants without understanding tax or compound debt.", "Should practical finance be a required credit before graduation?"),
        ("Evaluating engineering managers through anonymous skip-level health scores", "Upward feedback catches toxic management early while small teams fear retaliation.", "How can skip-level reviews stay candid and safe?"),
    ]
    lenses = [
        ("Open Debate", "Frame concrete criteria, cite real-world trade-offs, and build on peers."),
        ("Policy & Governance Angle", "Evaluate enforcement feasibility and unintended second-order incentives."),
    ]
    entries = []
    idx = 0
    for m in raw_motions:
        for l_i, ln in enumerate(lenses):
            title = (m[0][0].upper() + m[0][1:]) if l_i == 0 else f"{ln[0]}: {m[0]}"
            diff = diff_for(idx)
            opening = (
                f"[Moderator] Welcome everyone. Today's GD topic is \"{title}\". {ln[1]}\n"
                f"[Ananya] Grounding this in evidence: {m[1]} If we define clear decision criteria first, where does the balance land?\n"
                f"[Rohan] Hold on—clean frameworks rarely survive real-world incentives. {m[2]}"
            )
            entries.append({
                "id": make_id("group_discussion", "gd_campus", idx, title),
                "module_id": "group_discussion",
                "activity_id": "gd_campus",
                "difficulty": diff,
                "tags": ["gd", "campus", "debate"],
                "brief": {
                    "title": title,
                    "setting": f"{m[1]} Core debate: {m[2]} ({ln[0]}).",
                    "persona_name": "Moderator, Ananya & Rohan",
                    "persona_role": "GD Panel",
                    "candidate_role": "GD Participant",
                    "stakes": "Panels evaluate calm framing, evidence, active listening, and constructive disagreement.",
                    "constraints": ["Reference or build on Ananya's or Rohan's point before adding a new angle.", "Keep each turn crisp (3-5 sentences) with clear logic."],
                    "opening_line": opening,
                },
            })
            idx += 1
    return entries


def gen_gd_case_debate() -> list[dict[str, Any]]:
    dilemmas = [
        ("Behavioral games replacing early resume filters", "Cognitive mini-games cut CV pedigree bias and screen 60% faster while raising neurodiversity fairness concerns."),
        ("Training support copilots on historical user chats", "Ticket-trained drafts cut wait times 40% while privacy counsel warns rare PII leaks slip past scrubbers."),
        ("Surge incentives for emergency medical transport", "Monsoon surge pay lifts ambulance availability 50% while critics condemn higher crisis fares."),
        ("Unmonitored AI mental-health listener on campus", "Counselor waitlists hit 3 weeks; a 24/7 bot scales access unless it misses acute crisis cues."),
        ("Open-sourcing an internal vulnerability scanner", "Publishing earns community fixes and trust while giving attackers a blueprint of past checks."),
        ("Shipping a major release before full accessibility parity", "Delaying 4 weeks risks an anchor enterprise deal; shipping now locks out screen-reader users."),
        ("Replacing seasonal QA internships with E2E AI agents", "Test agents cut regression cycles from 2 days to 40 minutes while eliminating six junior slots."),
        ("Tying hybrid office privileges to team velocity metrics", "Conditional RTO invites story-point gaming and erodes psychological safety across pods."),
        ("Ad-supported free student tier vs paid privacy tier", "Behavioral ads cover cloud bills while paid privacy widens a two-tier campus divide."),
        ("Public Slack leaderboards of weekly PR merges", "Output boards spotlight stalled branches while tempting engineers to split trivial commits."),
        ("Five-day unpaid work trials for off-campus hiring", "Real work trials beat puzzle interviews in signal while excluding students needing paid hours."),
        ("Silently throttling top 2% free-tier compute users", "Heavy power users burn 45% of free margin; silent throttling breaks trust vs transparent caps."),
        ("Gaze-tracking proctoring cameras in online exams", "Automated emotion/gaze flags cut cheating 30% while creating false positives for anxious students."),
        ("Anonymous campus offer and CTC comparison boards", "Public pay sheets aid negotiation yet fuel toxic peer anxiety during placement drives."),
        ("Rural 2MB offline mode vs flagship 5G AI video", "Single-quarter engineering bandwidth forces choosing emerging-market inclusion over metro ARPU."),
        ("Disclosing a patched zero-impact vulnerability", "Bug was fixed in 4 hours with no access evidence; Legal fears needless enterprise panic."),
        ("Enforcing mixed-discipline rules on hackathon finals", "All-backend squads skip usability while team quotas trigger fairness backlash."),
        ("Purging inactive student capstone containers after 90 days", "Abandoned cloud sandboxes spike bills 35%, yet deletion breaks live placement portfolio links."),
        ("Granting bank clients 30-day persistent login sessions", "Anchor enterprise buyer demands weaker session timeouts contradicting OWASP guidance."),
        ("Paying bug bounties for staging-only exploits", "Staging bugs reveal architectural patterns while draining limited security budgets."),
        ("Auto-rejecting AI-polished cover letters in campus apps", "Detectors catch copy-paste spam yet falsely flag non-native English writers using grammar aids."),
        ("Monetizing anonymized aggregate mobility heatmaps", "City planners value traffic insights while privacy advocates warn re-identification remains possible."),
        ("Allowing one-click account deletion vs 30-day cool-off", "Instant wipe honors user control while accidental or hacked deletions cause irreversible data loss."),
        ("Shipping AI medical intake summaries with 1% hallucination", "Doctors save 10 minutes per visit while rare dropped allergies carry severe liability."),
        ("Prioritizing dark-mode UI polish over RTL localization", "Vocal power users demand dark mode while international expansion depends on right-to-left layouts."),
        ("Publishing postmortem blame-free summaries publicly", "Radical openness builds developer credibility while competitors and sales exploit outage details."),
        ("Using location GPS checks for remote internship attendance", "Verify-location policies enforce tax compliance while feeling intrusive to remote interns."),
        ("Dropping phone support completely for AI chat triage", "Self-serve cuts support cost 55% while frustrating elderly or panicked urgent users."),
        ("Rewarding top campus ambassadors with referral fast-tracks", "Ambassador perks boost event turnout yet risk perceived cronyism in hiring loops."),
        ("Bundling telemetry opt-in by default in open-source CLI", "Usage telemetry guides bug fixes cleanly while developer communities revolt over silent tracking."),
        ("Introducing paid fast-track lanes in public college counseling", "Premium career coaching raises placement funds while widening wealth gaps on campus."),
        ("Using employee Slack tone sentiment for attrition alerts", "Early burnout detection helps HR intervene while feeling like invasive surveillance."),
        ("Accepting defense-tech sponsorship for a university robotics lab", "Multi-year grants buy world-class hardware while sparking student ethical protests."),
        ("Deploying dynamic exam difficulty based on live student pace", "Adaptive tests pinpoint mastery faster while students feel unfairly compared on different questions."),
        ("Forcing passwordless passkey login on non-tech clinic patients", "Passkeys eliminate phishing while older patients lock themselves out without hardware backup."),
        ("Sharing anonymized student weakness heatmaps with recruiters", "Skill heatmaps help hiring matches while exposing students' private learning struggles."),
        ("Replacing printed event badges with facial-recognition entry", "Hands-free check-in cuts fest queues 80% while storing biometric embeddings on campus servers."),
        ("Auto-closing stale bug reports on GitHub after 14 days", "Bot housekeeping keeps triage sane while alienating volunteer users reporting real edge cases."),
        ("Paying influencers to promote a fintech student credit card", "Creator reels drive cheap signups while tempting undergraduates into revolving credit debt."),
        ("Giving VIP paying users priority access to shared GPU clusters", "Paid tiers subsidize free student GPUs while starving thesis deadlines during crunch week."),
        ("Blocking ad-blockers on a free developer documentation site", "Ad revenue keeps docs free while core developers abandon platforms that block extensions."),
        ("Training hiring rubric models on past high-performer reviews", "Historical promo data embeds past leadership style biases into future screening."),
        ("Launching gamified daily streak alerts in a mental-wellness app", "Reminders boost check-in consistency while guilt-tripping missed days spikes user anxiety."),
        ("Using automated code-plagiarism flags to auto-fail lab submissions", "AST similarity flags save TA hours while falsely accusing students who follow starter templates."),
        ("Outsourcing campus placement mock interviews to an AI avatar", "AI practice scales to 2,000 students overnight while missing nuanced empathy coaching."),
        ("Charging a nominal refundable deposit for free tech workshops", "₹100 deposits drop no-shows from 55% to 8% while adding friction for casual attendees."),
        ("Allowing enterprise buyers to opt out of security patches for 90 days", "Legacy stability prevents client breakage while leaving known CVEs exposed in production."),
        ("Publishing anonymous teammate 360 scores openly inside squads", "Openness accelerates accountability while turning minor friction into permanent resentment."),
        ("Prioritizing voice-only WhatsApp workflows over building a native app", "Meeting rural merchants on WhatsApp hits 10x adoption while risking platform lock-in."),
        ("Using predictive dropout scores to assign mandatory tutoring", "Early alerts save struggling students while labeling cohorts risks self-fulfilling stigma."),
        ("Offering equity-only founding roles to graduating campus seniors", "Zero-cash equity builds skin-in-the-game while shutting out grads with student loans."),
        ("Running covert A/B pricing tests for identical SaaS plans", "Willingness-to-pay experiments optimize revenue while eroding trust when users compare screenshots."),
        ("Mandating camera-on rules during remote internship standups", "Visible faces build team warmth while invading crowded shared student housing privacy."),
        ("Letting an AI copilot auto-merge minor dependency bump PRs", "Automated merges cut CVE exposure lag while risking subtle breaking runtime surprises."),
        ("Retiring legacy offline SMS alerts in favor of push notifications", "Cutting SMS saves $12K/month while dropping critical alerts for rural low-signal users."),
        ("Hosting a hackathon sponsored by a firm facing labor lawsuits", "Generous prize pools draw student builders while risking campus reputational alignment."),
        ("Introducing real-time typing indicators in async code reviews", "Live presence speeds quick fixes while pressuring teammates into performative instant replies."),
        ("Allowing recruiters to filter candidates by GitHub commit streaks", "Green squares reward daily side-coding while penalizing students doing offline labs or family work."),
        ("Implementing strict 24-hour 'no meeting' blackout days weekly", "Maker days lift deep output while delaying urgent cross-team unblocking by a day."),
        ("Defaulting all new campus portal profiles to public recruiter search", "Opt-out visibility boosts interview invites while exposing student contact details unexpectedly."),
        ("Replacing manual travel expense receipts with card-feed AI audits", "Automated audits catch fraud fast while rejecting legitimate local cash vendor bills."),
        ("Enforcing strict English-only channel policy in global remote pods", "Shared channels keep docs searchable while dampening informal bonding among regional peers."),
        ("Selling aggregated course-difficulty benchmarks to edtech firms", "Course telemetry improves textbook tooling while monetizing student struggle logs."),
        ("Using synthetic voices cloned from consenting alumni mentors", "Scalable mentor voices answer late-night doubts while blurring authentic human mentorship."),
        ("Setting aggressive 60-second response SLAs on internal IT helpdesk", "Fast SLAs look great on dashboards while pushing staff toward shallow copy-paste closes."),
        ("Requiring signed NDAs before students can view capstone briefs", "Industry partners share real datasets under NDA while blocking students from showing GitHub proof."),
        ("Giving top bug-reporters early access to unreleased beta features", "Beta perks reward QA community while leaking half-baked UI expectations publicly."),
        ("Auto-muting non-contributing silent attendees after 10 minutes", "Anti-lurker policies aim for focus while punishing thoughtful observers taking notes."),
        ("Offering instant cash payouts for peer referrals before probation ends", "Fast payouts spike candidate volume while incentivizing low-signal spam referrals."),
    ]
    angles = [
        "Product Ethics Panel",
        "Executive Risk Review",
    ]
    entries = []
    idx = 0
    for d in dilemmas:
        for a_i, ang in enumerate(angles):
            title = d[0] if a_i == 0 else f"{ang}: {d[0]}"
            diff = diff_for(idx)
            opening = (
                f"[Moderator] Welcome to this {ang} on \"{title}\". Weigh concrete criteria and realistic safeguards.\n"
                f"[Ananya] Looking at the trade-off: {d[1]} With strict operational guardrails, we can manage downside responsibly.\n"
                f"[Rohan] Guardrails sound neat until quarterly targets hit—where do you actually draw a hard non-negotiable line?"
            )
            entries.append({
                "id": make_id("group_discussion", "gd_case_debate", idx, title),
                "module_id": "group_discussion",
                "activity_id": "gd_case_debate",
                "difficulty": diff,
                "tags": ["gd", "ethics", "case-debate"],
                "brief": {
                    "title": title,
                    "setting": f"{ang}. Dilemma: {d[1]}",
                    "persona_name": "Moderator, Ananya & Rohan",
                    "persona_role": "GD Panel",
                    "candidate_role": "Case Panelist",
                    "stakes": "Avoid fence-sitting—propose explicit decision thresholds and concrete mitigations.",
                    "constraints": ["Acknowledge one valid tension raised by Ananya or Rohan.", "Recommend one actionable policy or product safeguard."],
                    "opening_line": opening,
                },
            })
            idx += 1
    return entries


# ---------------------------------------------------------------------------
# 4. INTERVIEW ETIQUETTE
# ---------------------------------------------------------------------------

def gen_hr_behavioral() -> list[dict[str, Any]]:
    themes = [
        ("owning a quiet mistake early", "Tell me about a time you caught your own mistake before anyone else noticed and how you fixed it."),
        ("disagreeing tactfully with a lead", "Describe a time you disagreed with a manager or faculty mentor—how did you handle it?"),
        ("rescuing a stalled group project", "Walk me through a team project falling behind and what you did to turn it around."),
        ("adapting to late requirement flips", "Tell me about a time core specs changed right before delivery."),
        ("absorbing blunt critique calmly", "Describe the hardest feedback you received and what changed afterward."),
        ("triaging impossible deadlines", "Tell me about a week with too many P0 tasks—what did you cut or negotiate?"),
        ("ramping fast on unfamiliar stacks", "Give an example of learning an unfamiliar toolset under a tight deadline."),
        ("de-escalating a defensive teammate", "Tell me about collaborating with someone who pushed back defensively."),
        ("choosing integrity over shortcuts", "Describe a moment when cutting corners was easy, yet you held the line."),
        ("your proudest ownership story", "Tell me about a project where your personal judgment—not just hours—changed the result."),
        ("stepping into ambiguous gaps", "Describe a time nobody owned a critical gap and you took charge."),
        ("handling unexpected team shifts", "How would you approach being matched to an adjacent team after onboarding?"),
        ("sharing a genuine growth edge", "What is a real work habit you struggled with, and what system fixed it?"),
        ("protecting credit without pettiness", "Tell me about a time shared work wasn't credited fairly—how did you respond?"),
        ("pivoting cleanly from a commitment", "Explain why you stepped back from a past club, role, or track."),
        ("juggling exams with release work", "Describe a time academic exams collided directly with team delivery."),
        ("persuading skeptical partners", "Tell me about convincing someone who initially rejected your recommendation."),
        ("repairing trust after a slip", "Walk me through a deadline you missed and how you rebuilt trust."),
        ("why this role fits your two-year arc", "How does this specific team's work connect to your next two years?"),
        ("asking sharp closing questions", "What two questions would you ask our panel to evaluate mutual fit?"),
    ]
    contexts = [
        ("SDE Intern Loop", "Engineering HR Panel", ["career", "sde"]),
        ("Full-Stack Grad Drive", "Product Engineering Panel", ["fullstack", "product"]),
        ("Tech Lead Club Candidate", "Leadership Fit Panel", ["campus", "leadership"]),
        ("Data & ML Intern Loop", "Analytics Hiring Panel", ["data", "analytics"]),
        ("Cloud & SRE Candidate", "Reliability Hiring Panel", ["cloud", "devops"]),
        ("Fintech Platform Drive", "Compliance & Fit Panel", ["fintech", "payments"]),
        ("Backend Systems Loop", "Systems Behavioral Panel", ["backend", "scale"]),
        ("Applied AI Intern", "AI Product Panel", ["ai", "ml"]),
        ("Solutions Consulting Loop", "Client Fit Panel", ["consulting", "client"]),
        ("PPO Return-Offer Panel", "Executive HR Review", ["hr", "career"]),
    ]
    entries = []
    idx = 0
    for t in themes:
        for c in contexts:
            title = f"{c[0]}: {t[0]}"
            p_name, _ = pick_persona(idx + 4)
            diff = diff_for(idx)
            entries.append({
                "id": make_id("interview_etiquette", "hr_behavioral", idx, title),
                "module_id": "interview_etiquette",
                "activity_id": "hr_behavioral",
                "difficulty": diff,
                "tags": c[2] + ["hr", "behavioral", "star"],
                "brief": {
                    "title": title,
                    "setting": f"Final HR & Hiring Manager interview ({c[0]} — {c[1]}). Theme: {t[0]}.",
                    "persona_name": p_name,
                    "persona_role": c[1],
                    "candidate_role": "Interview Candidate",
                    "stakes": "Strong technical candidates lose final offers when STAR answers sound scripted, vague, or defensive.",
                    "constraints": ["Keep STAR answers under 90 seconds with clear 'I' vs 'we' ownership.", "Land on a concrete measurable outcome or lesson."],
                    "opening_line": f"Welcome! I'm {p_name} from the {c[1]}. Let's start right away—{t[1]}",
                },
            })
            idx += 1
    return entries


def gen_body_language_conduct() -> list[dict[str, Any]]:
    curveballs = [
        ("low semester GPA dip", "I noticed an SGPA drop in semester four—what happened there?"),
        ("six-month resume gap", "Walk me through the six-month gap before graduation."),
        ("tier-1 peer comparison", "We have plenty of applicants from top-tier campuses—why pick you?"),
        ("blanking out mid-answer", "You seemed to lose your thread halfway through—want to reset?"),
        ("interviewer interruptions", "Give me the 20-second headline—skip the background setup."),
        ("premature CTC pressure", "Give me an exact salary number you won't go below right now."),
        ("broken demo link on resume", "Your flagship GitHub live link 404s right now—what's going on?"),
        ("past drive rejections", "You reached finals at three companies without converting—what went wrong?"),
        ("60-second camera pitch", "Camera's on—give us a crisp 60-second intro without reading notes."),
        ("ninety-second rushed closing", "We ran over time and have ninety seconds left—what should we remember?"),
        ("short six-week internship", "Why did your summer internship wrap up in six weeks with no return offer?"),
        ("core branch to software pivot", "You studied Mechanical/ECE—how do we know you won't pivot again?"),
        ("ethical shortcut hypothetical", "If a friend shared a competitor's internal test cases, would you peek?"),
        ("five-second audio glitch recovery", "Your mic dropped for five seconds—pick back up smoothly."),
        ("QA tooling vs feature dev pitch", "What if your first six months are internal QA tooling instead of product features?"),
        ("challenging a resume metric", "Your resume claims '40% latency drop'—walk through exact baseline and sample size."),
        ("stone-faced silent panelist", "Your interviewer gives zero nods or facial cues—keep steady warmth."),
        ("sudden relocation ask", "Can you relocate on two weeks' notice or cover US-overlap shifts?"),
        ("leading teammate-blame trap", "Be honest—your capstone partner clearly carried less weight, didn't they?"),
        ("final 45-second hook", "We're interviewing twelve people today—leave us one memorable proof point."),
    ]
    tracks = [
        ("Virtual HR Screen", ["hr", "virtual"]),
        ("Stress Probe Loop", ["composure", "curveball"]),
        ("Campus Final Panel", ["campus", "etiquette"]),
        ("Founder Rapid Chat", ["startup", "pitch"]),
        ("Consulting Fit Round", ["consulting", "conduct"]),
        ("Fintech Integrity Check", ["fintech", "ethics"]),
        ("Product Engineering Loop", ["product", "behavioral"]),
        ("Off-Campus Screen", ["career", "composure"]),
        ("Leadership Calibration", ["leadership", "etiquette"]),
        ("Executive Poise Drill", ["executive", "conduct"]),
    ]
    entries = []
    idx = 0
    for cb in curveballs:
        for tr in tracks:
            title = f"{tr[0]} on {cb[0]}"
            p_name = PERSONAS[(idx + 7) % len(PERSONAS)][0]
            diff = diff_for(idx)
            entries.append({
                "id": make_id("interview_etiquette", "body_language_conduct", idx, title),
                "module_id": "interview_etiquette",
                "activity_id": "body_language_conduct",
                "difficulty": diff,
                "tags": tr[1] + ["composure", "etiquette"],
                "brief": {
                    "title": title,
                    "setting": f"{tr[0]} scenario testing camera presence, vocal steadiness, and tact while navigating: {cb[0]}.",
                    "persona_name": p_name,
                    "persona_role": f"Panelist ({tr[0]})",
                    "candidate_role": "Interview Candidate",
                    "stakes": "Composure under unexpected curveballs separates poised hires from flustered or defensive candidates.",
                    "constraints": ["Keep answers under 50 seconds with steady tone and zero excuses.", "Use the camera mirror & conduct checklist to verify posture and eye-line."],
                    "opening_line": f"Hi, I'm {p_name}. Let's test your composure right now: {cb[1]}",
                },
            })
            idx += 1
    return entries


# ---------------------------------------------------------------------------
# 5. CRITICAL THINKING
# ---------------------------------------------------------------------------

def gen_situational_judgement() -> list[dict[str, Any]]:
    dilemmas = [
        ("PII leaked in staging demo", "Real phone numbers sit inside staging fixtures 3 hours before client demo", "Cannot expose real PII or miss demo without VP sign-off", "I saw your security ping—tell me we don't have to wipe staging before the 3pm demo?"),
        ("GPL code copied into PR", "Teammate pasted incompatible licensed code hours before release freeze", "Cannot ship incompatible code or miss freeze silently", "Code freeze is in three hours—why did you block Sam's PR?"),
        ("rival VP P0 demands", "Two VPs expect mutually exclusive features from your 3-person pod by Friday", "Cannot burn out team or silently drop a VP commitment", "I already promised Acme Corp that export Friday—where is it on your board?"),
        ("flash-sale rounding undercharge", "A 1.5% billing defect loses $1,200/day while mid-sale fixes risk double charges", "Cannot overcharge receipts or leave daily leakage open", "You want to touch checkout billing mid-flash-sale over a 1.5% quirk?"),
        ("biased screening pilot", "Resume ranker penalizes Tier-2 colleges 22% ahead of Monday's campus fair", "Cannot deploy biased scoring or stall Monday screening", "We promised faster screening Monday—do we really pull the ranking pilot?"),
        ("client admin backdoor demand", "$180K deal waits on UAT sign-off today while client SSO isn't ready", "Cannot ship shared plaintext backdoors", "Their IT won't finish SSO till next month—just make a temporary super-admin login."),
        ("regional SMS OTP drop", "Vendor drops 35% of OTPs in two states, cutting signups in half", "Cannot disable auth checks completely and invite bot fraud", "Signups cratered in Chennai—do we turn off OTP checks for 24 hours?"),
        ("late regulatory vendor feed", "External feed is 12h late; manual CSV covers 92% with moderate error risk", "Filing must remain accurate and auditable", "The vendor feed is stuck—patch manually or request an emergency extension?"),
        ("wiped shared QA fixtures", "An intern accidentally dropped shared QA seed data before afternoon testing", "Restore QA velocity inside 2 hours without shaming the intern", "Shared QA just vanished and #eng-general is panicking—what's our move?"),
        ("unreviewed contractor hotfixes", "Top contractor pushes directly to main after hours while Security threatens freeze", "Enforce branch checks without alienating Product", "Alex ships twice as fast as anyone—why escalate his after-hours pushes?"),
        ("split CSAT vs retention metrics", "CSAT rose to 4.6 after redesign while 7-day repeat usage fell 14%", "Diagnose by user segment before calling rollback", "CSAT hit an all-time high—why is Growth screaming for rollback?"),
        ("double-offer placement pressure", "Coordinator urges you to sit for marquee drive despite an accepted off-campus offer", "Uphold ethical commitments without burning institutional ties", "Sitting tomorrow boosts batch placement stats—nobody outside needs to know."),
        ("runaway weekend cloud spike", "Load test burned 60% of quarterly infra budget; killing clusters aborts client test", "Stop runaway spend while protecting active client migration", "Finance flagged a $19K weekend spike—can I kill every staging cluster now?"),
        ("unapproved sales discount leaks", "Reps promised unreleased billing tiers to save Q4 renewals", "Stop unapproved promises without stalling deals", "Sales already put those discounts in three emails—how do we clean this up?"),
        ("LLM allergy omission edge case", "Clinical summary drops buried allergy flags 1 in 80 runs; doctors push launch", "Zero tolerance for silent clinical safety omissions", "Doctors beg us not to pull it—can't we just add a footer disclaimer?"),
        ("sunset clash over 3% VIP feature", "Legacy exporter eats 30% of sprint capacity while 4 loud accounts depend on it", "Quantify renewal risk and build a clean migration path", "If we sunset v1 export, three big accounts escalate to the CEO—still sure?"),
        ("leaked stipend memo on Discord", "Unannounced intern stipend draft leaked 24 hours before cohort onboarding", "Calm speculation factually without conducting a witch hunt", "Incoming interns are flooding Discord asking about cuts—wait till Friday?"),
        ("keyboard trap pre-press-release", "Accessibility bug spotted 50 minutes before co-announced launch blog", "Assess true severity vs quick surgical hotfix cleanly", "The PR wire goes out in 50 minutes—do we hold the announcement?"),
        ("board demo vs reliability debt", "Execs ask for a 4-day flashy AI showcase while two user bugs remain open", "Negotiate scope honestly without faking demo metrics", "The board wants something flashy Thursday—pause reliability work till Friday?"),
        ("forged manual QA sign-off", "Peer ticked regression checkboxes unrun before a quiet Friday deploy", "Require real verification and address integrity directly", "Relax, barely anything changed—I checked off QA so we hit the cutoff."),
    ]
    arenas = [
        ("Fintech Payments", ["fintech", "payments"]),
        ("Healthtech Ops", ["healthtech", "ops"]),
        ("Enterprise SaaS", ["saas", "enterprise"]),
        ("E-Commerce Store", ["ecommerce", "product"]),
        ("Campus Placement", ["campus", "career"]),
        ("Cloud DevTools", ["cloud", "devtools"]),
        ("Edtech Platform", ["edtech", "product"]),
        ("Logistics Hub", ["logistics", "ops"]),
        ("Mobile Consumer", ["mobile", "growth"]),
        ("AI Support Suite", ["ai", "ml"]),
    ]
    entries = []
    idx = 0
    for dl in dilemmas:
        for ar in arenas:
            title = f"{ar[0]}: {dl[0]}"
            p_name, p_role = pick_persona(idx + 2)
            diff = diff_for(idx)
            entries.append({
                "id": make_id("critical_thinking", "situational_judgement", idx, title),
                "module_id": "critical_thinking",
                "activity_id": "situational_judgement",
                "difficulty": diff,
                "tags": ar[1] + ["sjt", "trade-offs", "judgement"],
                "brief": {
                    "title": title,
                    "setting": f"In {ar[0]}, you face an urgent dilemma ({dl[0]}): {dl[1]}.",
                    "persona_name": p_name,
                    "persona_role": p_role,
                    "candidate_role": "Decision Owner / Lead",
                    "stakes": "An impulsive or lopsided call risks operational harm, compliance breach, or lost stakeholder trust.",
                    "constraints": [dl[2], "Propose containment, clear stakeholder communication, and a preventive guardrail."],
                    "opening_line": dl[3],
                },
            })
            idx += 1
    return entries


def gen_root_cause_case() -> list[dict[str, Any]]:
    symptoms = [
        ("checkout conversion fell 19% overnight", "traffic is flat at 42K visits/day yet completed orders dropped since 02:00 UTC", "Daily revenue is down ~$38K."),
        ("onboarding completion plunged to 48%", "signups match last week while profile completion collapsed in 72 hours", "Quarterly activation target is at risk."),
        ("APAC mobile p99 latency tripled", "US and EU latency stayed flat at 140ms while APAC mobile jumped to 1.9s", "App store ratings dropped from 4.6 to 3.8."),
        ("warehouse dispatch lag hit 7 hours", "order intake is steady while packed boxes stall on loading docks", "Same-day SLA penalties kick in at 4 hours."),
        ("OTP email deliverability fell to 61%", "OTPs and password resets land in spam or silently bounce", "New user signups stall at Step 1."),
        ("mentor booking acceptance fell 32%", "mentors log in at normal rates yet accepted session requests plunged", "Placement prep capacity is drying up."),
        ("CI build wait spiked to 29 minutes", "commit volume hasn't risen yet PRs sit idle all afternoon", "Forty engineers are blocked before release freeze."),
        ("support tickets surged 240% post-release", "crash rates stayed under 0.4% while login and billing confusion exploded", "Support SLA breached 16 hours."),
        ("paid search CPA doubled suddenly", "clicks and landing bounce rate look flat while trial-to-paid halved", "Quarter marketing budget runs out in 11 days."),
        ("DB CPU pegs 98% daily at 09:15", "user traffic rises smoothly yet CPU pegs for 22 minutes sharp", "Morning dashboards freeze across three teams."),
        ("mid-tier Android crashes hit 3.8%", "flagship devices run cleanly while 4GB RAM phones crash on upload", "Store featuring warnings triggered."),
        ("zero-result searches jumped to 17%", "users type normal queries and hit empty pages since Wednesday", "Search-driven cart additions fell 28%."),
        ("renewal dispute tickets tripled", "auto-renewals processed normally yet chargeback tickets flooded Finance", "Merchant dispute ratio hit 0.92%."),
        ("exam portal 504s in first 8 minutes", "5,000-user load test passed last week yet 1,800 students timed out at 10am", "Mid-term exams had to be rescheduled."),
        ("enterprise webhook bursts drop 22%", "small clients get 99.9% delivery while top accounts drop bursts", "Two anchor accounts threatened SLA credits."),
        ("3-month churn doubled after exports", "churning power users spiked CSV export activity days before cancelling", "Net dollar retention dipped below 100%."),
        ("cache hit ratio dropped to 38%", "no backend deploy happened yesterday yet DB reads quadrupled", "Read replicas are nearing connection limits."),
        ("AI summary acceptance fell to 34%", "model speed improved while users click Dismiss two-thirds of the time", "Leadership questions continuing model spend."),
        ("ECE drive signups lagged at 18%", "CSE signups hit 92% while eligible ECE candidates drop off mid-form", "Recruiter expects at least 80 interdisciplinary applicants."),
        ("Sunday settlement batch drifts $14K", "Monday–Saturday ledgers match to the cent; only Sunday night drifts", "Finance freezes Monday payouts manually."),
    ]
    contexts = [
        ("Payments & Billing", ["fintech", "payments"]),
        ("E-Commerce Store", ["ecommerce", "scale"]),
        ("Enterprise SaaS", ["saas", "data"]),
        ("Campus Portal", ["campus", "product"]),
        ("Healthtech Ops", ["healthtech", "ops"]),
        ("Logistics Dispatch", ["logistics", "ops"]),
        ("Developer API", ["devtools", "api"]),
        ("Edtech Classroom", ["edtech", "mobile"]),
        ("AI Support", ["ai", "ml"]),
        ("Cloud Infra", ["cloud", "devops"]),
    ]
    entries = []
    idx = 0
    for sy in symptoms:
        for cx in contexts:
            title = f"{cx[0]}: {sy[0]}"
            p_name, p_role = pick_persona(idx + 5)
            diff = diff_for(idx)
            entries.append({
                "id": make_id("critical_thinking", "root_cause_case", idx, title),
                "module_id": "critical_thinking",
                "activity_id": "root_cause_case",
                "difficulty": diff,
                "tags": cx[1] + ["rca", "diagnostics", "metrics"],
                "brief": {
                    "title": title,
                    "setting": f"At {cx[0]}, {sy[1]}. {p_name} (Data & Ops Partner) holds segmented telemetry, deploy logs, and cohort breakdowns—ask diagnostic questions to isolate the root cause.",
                    "persona_name": p_name,
                    "persona_role": f"Data & Ops Partner ({p_role})",
                    "candidate_role": "Incident / RCA Investigator",
                    "stakes": sy[2],
                    "constraints": ["Slice by segment, timeline, and recent changes before guessing.", "Propose both immediate mitigation and a permanent detection guardrail."],
                    "opening_line": f"Hey, {sy[0]} even though baseline demand looks normal. What breakdown or signal do you want to inspect first?",
                },
            })
            idx += 1
    return entries


# ---------------------------------------------------------------------------
# 6. TEAMWORK
# ---------------------------------------------------------------------------

def gen_conflict_resolution() -> list[dict[str, Any]]:
    conflicts = [
        ("terse PR rejections", "leaves one-word 'messy' comments stalling merges for 3 days", "I left review notes three times—just clean it up so it meets standards."),
        ("ghosted pre-jury commits", "promised Monday integration, went silent 3 days, and now blames coursework", "I've been slammed with other submissions—I'll catch up tonight, stop stressing."),
        ("overwritten demo slides", "deleted your agreed architecture slides overnight right before demo", "I tightened the deck so it flows better for execs—no time to ping you."),
        ("stolen outage fix credit", "framed a 2-day shared debugging effort as 'my patch' in standup", "Glad we got that outage behind us—pretty cool how clean my patch was, right?"),
        ("MVP vs refactor deadlock", "insists on rewriting the folder before shipping a flagged pilot", "We are not shipping duct-tape code—if we don't refactor now, we'll regret it."),
        ("public Slack blame", "accused you in #dev of dumping untested payloads on them", "Next time check your API payload before tossing it over—I wasted two hours."),
        ("unbalanced hackathon split", "two members polished charts while zero work happened on auth or deploy", "Why should I switch to deployment now after spending six hours on these charts?"),
        ("dismissed race-condition bug", "waved off your concurrency bug report ahead of tomorrow's load test", "It's a one-in-a-million race—please don't slow down the merge over paranoia."),
        ("skipped unit-test rules", "merges straight without tests despite last week's retro rule", "The retro rule was a guideline—tests were slowing down tight feature delivery."),
        ("post-vote passive silence", "gives one-word replies and skips pairing since their RFC lost", "Whatever works for your design—just send the final schema when you decide."),
        ("API blame finger-pointing", "told your manager 'Backend broke our UI' after renaming a field quietly", "The form worked Monday and broke after your deploy—obvious where the bug is."),
        ("meeting interruptions", "interrupts junior contributors repeatedly during prioritization", "I was just keeping the meeting moving—nobody else was getting to the point."),
        ("late-night ping pressure", "pings at 11pm expecting instant answers despite no on-call agreement", "I'm working late to hit our goal—frustrating when messages sit unread till Monday."),
        ("uneven bug-triage resentment", "same two engineers absorb support fixes while others take greenfield work", "Why am I on bug triage again while you guys build the new dashboard?"),
        ("conflicting style demands", "demands abstract helpers while your mentor asked for plain readable code", "I already reviewed this—unless you extract those helpers, I'm not approving."),
        ("unvetted sponsor promises", "promised sponsors a custom app in 14 days without asking the dev team", "We needed the sponsorship money so I said yes—we'll figure out the app somehow."),
        ("hoarded deploy runbooks", "gets defensive when others document deployment steps before their leave", "It's faster if people just ping me—writing docs takes longer than deploying."),
        ("hiding a schedule slip", "wants to stay quiet and pull an all-nighter rather than warn QA early", "Why raise alarms early? If we grind tomorrow night, maybe nobody notices."),
        ("doc vs call style clash", "refuses 10-minute alignment calls and writes 4-page critiques", "I don't do vague chats—put every edge case in a formal doc for my sign-off."),
        ("post-retro tension reset", "yesterday's retro turned personal before today's joint rollout", "Look, yesterday got heated—let's just stay strictly transactional today."),
    ]
    settings = [
        ("Capstone Engineering", ["campus", "fullstack"]),
        ("Fintech Core Pod", ["fintech", "backend"]),
        ("Checkout Squad", ["ecommerce", "frontend"]),
        ("Tech Society", ["campus", "club"]),
        ("SaaS Product Pod", ["saas", "product"]),
        ("Healthtech App", ["healthtech", "mobile"]),
        ("AI Incubation Pod", ["ai", "ml"]),
        ("DevTools Team", ["devtools", "infra"]),
        ("Hackathon Finalists", ["campus", "hackathon"]),
        ("Analytics Pod", ["data", "analytics"]),
    ]
    entries = []
    idx = 0
    for cf in conflicts:
        for st in settings:
            title = f"{st[0]}: {cf[0]}"
            p_name, p_role = pick_persona(idx + 1)
            diff = diff_for(idx)
            entries.append({
                "id": make_id("teamwork", "conflict_resolution", idx, title),
                "module_id": "teamwork",
                "activity_id": "conflict_resolution",
                "difficulty": diff,
                "tags": st[1] + ["conflict", "empathy", "teamwork"],
                "brief": {
                    "title": title,
                    "setting": f"Inside {st[0]}, your teammate {p_name} ({p_role}) {cf[1]}. Both of you have an upcoming milestone depending on alignment.",
                    "persona_name": p_name,
                    "persona_role": f"Teammate ({p_role})",
                    "candidate_role": "Peer Collaborator",
                    "stakes": "Unresolved interpersonal friction will derail delivery and erode trust before evaluation.",
                    "constraints": ["De-escalate defensiveness while holding clear standards.", "End with a concrete mutual working agreement (who does what by when)."],
                    "opening_line": cf[2],
                },
            })
            idx += 1
    return entries


def gen_cross_team_collab() -> list[dict[str, Any]]:
    clashes = [
        ("unvetted feature at QA freeze", "Hey, the prospect asked for multi-tag filtering—we need this in Friday's build."),
        ("Figma mocks breaking APIs", "We got leadership sign-off on these mocks yesterday—can Backend match them by Wednesday?"),
        ("overbroad OAuth token scopes", "Sorry, we cannot approve production OAuth keys requesting full mailbox write access."),
        ("column drop breaking ML jobs", "Those legacy columns double table bloat—we're dropping them in Tuesday's migration."),
        ("unbuilt webhook sold in deal", "Great news—we closed the deal! Only catch is I promised ERP webhook sync in two weeks."),
        ("flaky sandbox blocking QA", "I'm holding the release gate—if staging payment mocks flake out, I'm not signing off."),
        ("Friday launch vs Ops freeze", "4pm Friday is a hard no unless you walk me through a tested 2-minute rollback right now."),
        ("cookie banner Legal split", "Compliance isn't optional—your simplified banner fails consent audit requirements."),
        ("manual refund admin backlog", "My support team is drowning in manual refunds—we need an internal override screen this sprint."),
        ("slow page blame ping-pong", "Honestly, the API sends 8MB of unused nested objects—fix your payload and the page gets fast."),
        ("unbudgeted SOC2 audit logs", "If immutable audit trails slip past this month, we fail the enterprise security questionnaire."),
        ("hardcoded localization copy", "We changed onboarding headlines yesterday—why are old strings still showing in staging?"),
        ("Friday workshop slot clash", "We announced our mock-drive slot three weeks ago—your club should move to Sunday."),
        ("silent tracking key rename", "Your release renamed 'checkout_done' without warning Analytics—our board report is broken."),
        ("whale-client 15-min SLA ask", "This client makes up 18% of ARR—can't Engineering guarantee 15-minute triage for them?"),
        ("firmware vs weekly API pace", "We can't flash devices every Friday like a web app—freeze the protocol schema for 60 days."),
        ("3-year cloud commit vs pivot", "Locking a 3-year compute commit saves $90K this year—why are you hesitant?"),
        ("UI kit sunset during crunch", "We warned everyone two months ago—v1 components lose support next Monday."),
        ("14GB ML model for 1GB prod", "Our notebook gets 94% accuracy—making it fit in 1GB is a deployment detail, right?"),
        ("80% partner sandbox rate cut", "Our infra team tightened sandbox limits globally—you'll have to batch your test suite."),
    ]
    pairings = [
        ("Product & Eng", ["product", "backend"]),
        ("Design & Mobile", ["ux", "mobile"]),
        ("Security & Growth", ["security", "growth"]),
        ("Backend & Data", ["backend", "data"]),
        ("Sales & Platform", ["enterprise", "api"]),
        ("QA & Release", ["qa", "release"]),
        ("Ops & Feature", ["devops", "product"]),
        ("Legal & Marketing", ["compliance", "growth"]),
        ("Support & Core", ["support", "fullstack"]),
        ("Frontend & API", ["frontend", "backend"]),
    ]
    entries = []
    idx = 0
    for cl in clashes:
        for pr in pairings:
            title = f"{pr[0]}: {cl[0]}"
            p_name, p_role = pick_persona(idx + 6)
            diff = diff_for(idx)
            entries.append({
                "id": make_id("teamwork", "cross_team_collab", idx, title),
                "module_id": "teamwork",
                "activity_id": "cross_team_collab",
                "difficulty": diff,
                "tags": pr[1] + ["cross-functional", "alignment"],
                "brief": {
                    "title": title,
                    "setting": f"Cross-team sync ({pr[0]}) resolving {cl[0]} before a shared launch commitment.",
                    "persona_name": p_name,
                    "persona_role": f"Partner Lead ({p_role})",
                    "candidate_role": "Cross-Team Lead",
                    "stakes": "Without shared compromise, one team ships broken work or misses an irreversible launch date.",
                    "constraints": ["Uncover the partner's underlying constraint before proposing options.", "Lock concrete scope, owners, and handoff dates."],
                    "opening_line": cl[1],
                },
            })
            idx += 1
    return entries


# ---------------------------------------------------------------------------
# 7. LEADERSHIP
# ---------------------------------------------------------------------------

def gen_ownership_under_risk() -> list[dict[str, Any]]:
    crises = [
        ("orphaned alert service outage", "Graduated builder left zero docs; alerts stopped firing 48h before 2,000 students onboard.", "Nobody officially owns that notification repo anymore, and alerts just stopped—what are you proposing?"),
        ("wiped staging seed fixtures", "A junior ran a destructive script on shared staging right before a 3pm walkthrough.", "The whole staging DB is empty and the client call is in three hours—whose fault is this?"),
        ("skipped cross-pod E2E tests", "Everyone assumed another squad ran final E2E checks; leadership meets in 60 minutes.", "Wait—nobody ran the end-to-end suite yet? Why did three teams assume someone else owned it?"),
        ("lead hospitalized pre-finals", "Deployment keys and pitch notes sit with an absent teammate while 4 features remain partial.", "With Sam out until next week, should we just withdraw or scale down our demo?"),
        ("title sponsor pullout threat", "Title sponsor claims promised branding slipped; $8,000 venue backing hangs in balance.", "We were promised headline posts all week and saw nothing—we're pulling our sponsorship."),
        ("triple billing email misfire", "1,400 customers received duplicate charge alerts and support is flooded.", "Customers are furious about triple billing emails—how did this happen and what's our first move?"),
        ("stalled 52% schema migration", "Half of accounts sit on new records while half stay on legacy format.", "The migration script timed out at 52%—do we push forward blindly or roll back?"),
        ("ten-day architecture stalemate", "Zero merged integration code with faculty failing warning this Friday.", "We've argued for ten days with zero working screens—how do we break this stalemate today?"),
        ("sunset third-party API 410", "External evaluators arrive in 18 hours while primary data source vanished.", "The API half our demo relies on just shut down—what do we build in the next 18 hours?"),
        ("inflated board retention chart", "Yesterday's board preview overstated growth by 9%; board convenes tomorrow morning.", "You're saying yesterday's celebrated retention numbers were off by 9%? Should we correct it before the board?"),
        ("twelve proctor cancellations", "Sudden lab exams pulled 12 volunteers out 36 hours before 500-student contest.", "Twelve proctors just backed out for Saturday—do we shrink capacity or cancel?"),
        ("silent client pilot drop-off", "Users stopped logging in on day 3; renewal checkpoint lands in 10 days.", "Usage dropped to zero at the pilot site—engineering says zero bugs, so what's the plan?"),
        ("tweeted test dashboard leak", "Security researcher posted screenshots before notifying your team.", "That tweet is gaining traction—what do we verify first and who owns the response?"),
        ("untested agency legacy portal", "Zero tests and global state mutations with fixed stakeholder demo next Friday.", "This inherited repo has zero tests—do we rewrite from scratch or stabilize?"),
        ("post-rejection squad slump", "Six weeks of work got shelved in a 10-minute review; peers are checked out.", "Everyone feels deflated after yesterday's rejection—how do we regroup for Monday?"),
        ("viral 12x signup 503 storm", "Half of visitors hit 503 errors with zero dedicated on-call rotation.", "Traffic just went 12x from a viral post and signups are timing out—what's your triage order?"),
        ("missed quarterly access audit", "Routine access review lapsed two weeks ago; external auditors start Monday.", "Nobody signed off last quarter's access audit—how do we remediate cleanly before Monday?"),
        ("exec ping storm during outage", "Sales and Leadership ask for custom ETAs every 5 minutes during active recovery.", "The CEO wants an ETA every ten minutes while you're still diagnosing—how do you manage comms?"),
        ("live jury demo dependency crash", "A junior forgot a runtime dependency; panel watches the error screen.", "The live setup is failing in front of the panel—what's going on and who checked this?"),
        ("day-3 invalidated sprint bets", "Continuing wastes 7 days; pivoting requires resetting stakeholder roadmap expectations.", "User tests just invalidated our core assumption—do we finish the sprint or call a pivot?"),
    ]
    arenas = [
        ("Engineering Delivery", ["backend", "ops"]),
        ("Campus Tech Fest", ["campus", "club"]),
        ("Fintech Rollout", ["fintech", "payments"]),
        ("Enterprise Pilot", ["enterprise", "saas"]),
        ("Healthtech Ops", ["healthtech", "ops"]),
        ("Edtech Exam Week", ["edtech", "scale"]),
        ("Product Release", ["product", "fullstack"]),
        ("Security Desk", ["security", "cloud"]),
        ("Logistics Tower", ["logistics", "data"]),
        ("Founding Pod", ["startup", "general"]),
    ]
    entries = []
    idx = 0
    for cr in crises:
        for ar in arenas:
            title = f"{ar[0]}: {cr[0]}"
            p_name, p_role = pick_persona(idx + 2)
            diff = diff_for(idx)
            entries.append({
                "id": make_id("leadership", "ownership_under_risk", idx, title),
                "module_id": "leadership",
                "activity_id": "ownership_under_risk",
                "difficulty": diff,
                "tags": ar[1] + ["leadership", "ownership", "risk"],
                "brief": {
                    "title": title,
                    "setting": f"In {ar[0]}, an ambiguous high-risk moment hits ({cr[0]}): {cr[1]}",
                    "persona_name": p_name,
                    "persona_role": p_role,
                    "candidate_role": "Acting Lead / DRI",
                    "stakes": "Clear ownership, calm triage, and zero scapegoating determine whether the team recovers trust.",
                    "constraints": ["Claim accountability without blaming juniors or departed peers.", "Assign concrete roles, triage order, and update cadence."],
                    "opening_line": cr[2],
                },
            })
            idx += 1
    return entries


def gen_mentoring_pushback() -> list[dict[str, Any]]:
    situations = [
        ("5-day VP billing demand", "We announced the new billing launch for next Friday—just tell me your squad will make it happen."),
        ("hidden Friday blockers", "Hey, I know it's Friday, I hit a weird snag Wednesday and thought I could solve it solo..."),
        ("mid-sprint Slack scope creep", "Quick add—just swap the icon and add an export button before QA, it's super small!"),
        ("1,800-line mega-PR", "Why is nobody reviewing my PR? I stayed up late to finish the whole feature in one shot!"),
        ("unsafe TLS skip request", "Just set verify=false for today's partner test—we'll flip it back right after the call."),
        ("intern imposter freeze", "Sorry to bother you again—I feel like everyone else picks this up way faster than me."),
        ("pet AI widget push", "Every competitor has an AI assistant on the homepage—let's prioritize that this month."),
        ("micromanaging sub-lead", "If I don't double-check everyone's slides myself, things look sloppy—why are they complaining?"),
        ("weekend polish crunch", "Let's all pull together this weekend so Monday's internal review looks super crisp."),
        ("post-outage deploy fear", "I'd rather wait until you double-check every line before I push anything else to staging."),
        ("ticket-count KPI pressure", "Tickets closed doubled in Team B—why isn't your squad hitting the same numbers?"),
        ("lone-wolf review avoidance", "Honestly, pairing and writing docs just slow me down—my deliverables are always on time."),
        ("omitting failed pilot runs", "Those three failed runs were user error—let's leave them out of the exec deck."),
        ("vague gut-feel hiring notes", "I just got a gut feeling they weren't strong—isn't a short 'no' enough?"),
        ("skipping user validation", "Talking to five users takes three days we don't have—let's just build and ship."),
        ("stage-fright demo plea", "Can you present my part on Thursday? I always freeze when directors ask questions."),
        ("revolt over CI test gates", "These strict CI checks are bureaucracy—we used to push hotfixes in two minutes."),
        ("chronic deadline over-promising", "I didn't want to disappoint the PM so I said Wednesday—I'll figure something out."),
        ("unbilled free pilot scope", "Since you're already in billing, could you add custom PDF invoicing by Friday?"),
        ("missed promotion debrief", "Be real with me—why didn't I get the team lead slot when I've been here longer?"),
        ("silent meeting withdrawal", "I didn't speak up in architecture review because everyone else sounded way more certain."),
        ("rushed intern onboarding neglect", "Nobody has time to pair with the new intern this week—let them read the wiki."),
        ("blame-heavy postmortem draft", "Shouldn't the postmortem explicitly name who merged the bad config?"),
        ("rushed Friday prod deploy", "It passed locally on my laptop—let's push to prod at 4:30pm and check Monday."),
        ("over-engineered RFC pushback", "Why build a simple cron script when we could design an event-driven microservice mesh?"),
    ]
    roles = [
        ("Engineering Pod Lead", ["leadership", "backend"]),
        ("Product Squad Mentor", ["product", "mentoring"]),
        ("Campus Club President", ["campus", "club"]),
        ("Fintech Tech Lead", ["fintech", "pushback"]),
        ("Startup Lead", ["startup", "leadership"]),
        ("Delivery Manager", ["enterprise", "client"]),
        ("Platform Mentor", ["qa", "devops"]),
        ("AI Team Lead", ["ai", "leadership"]),
        ("Frontend Lead", ["frontend", "ux"]),
        ("Ops Coordinator", ["ops", "mentoring"]),
    ]
    entries = []
    idx = 0
    for st in situations:
        for rl in roles:
            title = f"{rl[0]}: {st[0]}"
            p_name, p_role = pick_persona(idx + 7)
            diff = diff_for(idx)
            entries.append({
                "id": make_id("leadership", "mentoring_pushback", idx, title),
                "module_id": "leadership",
                "activity_id": "mentoring_pushback",
                "difficulty": diff,
                "tags": rl[1] + ["mentoring", "pushback", "leadership"],
                "brief": {
                    "title": title,
                    "setting": f"As {rl[0]}, you navigate: {st[0]} with {p_name} ({p_role}).",
                    "persona_name": p_name,
                    "persona_role": p_role,
                    "candidate_role": rl[0],
                    "stakes": "Weak pushback causes burnout or defects; harsh pushback breaks psychological safety and trust.",
                    "constraints": ["Use firm, non-defensive framing backed by outcomes or trade-offs.", "Close with an explicit next step or empowering coaching question."],
                    "opening_line": st[1],
                },
            })
            idx += 1
    return entries


# ---------------------------------------------------------------------------
# 8. PROFESSIONAL WRITING
# ---------------------------------------------------------------------------

def gen_outreach_referral() -> list[dict[str, Any]]:
    outreach_types = [
        ("alumni referral note", "Email", "You share an alma mater and spotted an open role matching your flagship shipped project.", "Avoid generic 'please refer me' pleas—lead with one concrete shipped proof and job ID.", "Keep under 130 words with a crisp subject line."),
        ("hiring manager cold DM", "LinkedIn DM", "The EM posted yesterday about hiring interns/grads and your project solves a related problem.", "Hiring managers skim DMs in 8 seconds on mobile.", "Keep under 85 words with one clean link."),
        ("OSS contributor pitch", "Email", "You merged three fixes in their public repo and want to apply for their engineering team.", "Convert open-source track record into an interview screen cleanly.", "Cite exact merged PR impact without entitlement."),
        ("post-blog founder note", "Email", "You read their engineering post on scaling queues and reproduced a clean benchmark.", "Stand out from hundreds of generic job emails.", "Lead with genuine technical insight before mentioning availability."),
        ("15-min coffee chat DM", "LinkedIn DM", "You want honest team context before applying next month without sneaking in a demand.", "Respect their calendar and keep the ask lightweight.", "Offer 2 time windows and an easy no-pressure out."),
        ("hackathon judge reconnect", "Email", "They praised your prototype six months ago and you've since shipped v2 with real users.", "Warm up a dormant judge connection naturally.", "Remind them briefly of the event and share one fresh metric."),
        ("GPA-cutoff portfolio appeal", "Email", "Your GPA sits 0.08 below campus cutoff while your internships and OSS work are strong.", "Ask respectfully for a portfolio review without sounding bitter.", "Stay dignified, factual, and under 140 words."),
        ("unadvertised intern pitch", "Email", "A growing team lists only senior roles while their changelog hints at QA/tooling bottlenecks.", "Propose concrete 8-week value you can own from week 1.", "Focus strictly on problems you can take off their plate."),
        ("career-fair booth follow-up", "Email", "You spoke briefly at a campus booth about observability and want to send your resume.", "Keep memory fresh while avoiding fluff.", "Reference one specific detail from your chat."),
        ("past mentor referral DM", "LinkedIn DM", "Your former internship mentor moved to a Series B firm and praised your work last summer.", "Make saying yes effortless.", "Include exact job link, 2-line impact reminder, and zero pressure."),
        ("security-thanks job inquiry", "Email", "You responsibly reported a minor bug earlier and now want to apply for a backend/security role.", "Keep the job inquiry strictly separate from the disclosure.", "Maintain humble professionalism."),
        ("six-month post-reject retry", "Email", "You reached final round last season and shipped two production projects since.", "Ask thoughtfully for a fresh look in the new hiring cycle.", "Highlight measurable growth rather than rehashing old rounds."),
        ("applied-online peer DM", "LinkedIn DM", "You submitted an application three days ago and have one genuine question about their team workflow.", "Build authentic rapport without demanding a referral cold.", "Keep under 75 words."),
        ("final-sem part-time pitch", "Email", "Light final-semester coursework allows 25 hrs/week before converting full-time.", "Be transparent about schedule and timezone overlap.", "State availability clearly upfront."),
        ("speaker talk benchmark note", "Email", "You implemented ideas from their conference talk in your capstone and found a trade-off.", "Open a peer conversation that naturally introduces your work.", "Share concise benchmark results."),
        ("7-day no-reply polite bump", "Email", "Your initial referral note got buried during sprint release week.", "Nudge briefly without guilt-tripping.", "Reply in-thread under 55 words with role ID."),
        ("professor intro blurb", "Email", "Your advisor offered to forward a short blurb to an industry research partner.", "Make forwarding effortless for your professor.", "Include a self-contained 4-line forwardable paragraph."),
        ("boutique consulting cold note", "Email", "Firm prizes sharp written client clarity alongside full-stack delivery.", "Demonstrate concise consulting-grade prose in the email itself.", "Zero fluff, crisp bullets, clear call to action."),
        ("webinar Q&A LinkedIn note", "LinkedIn DM", "The speaker answered your live question and invited attendees to connect.", "Turn passive attendance into a memorable connection.", "Reference your exact question and one takeaway."),
        ("seed startup direct email", "Email", "Founders read jobs@ directly and ignore robotic cover letters.", "Show authentic builder initiative with two concrete demo links.", "State what you'd tackle in your first two weeks."),
    ]
    targets = [
        ("Go Backend Role", ["backend", "go"]),
        ("Full-Stack Product", ["fullstack", "product"]),
        ("Fintech Infra", ["fintech", "payments"]),
        ("Applied AI Track", ["ai", "ml"]),
        ("Cloud & DevOps", ["cloud", "devops"]),
        ("Data Engineering", ["data", "analytics"]),
        ("Mobile Frontend", ["mobile", "frontend"]),
        ("Security Systems", ["security", "enterprise"]),
        ("Developer Tools", ["devtools", "api"]),
        ("Early-Career SDE", ["career", "sde"]),
    ]
    entries = []
    idx = 0
    for ot in outreach_types:
        for tg in targets:
            title = f"{tg[0]}: {ot[0]}"
            p_name, p_role = pick_persona(idx + 8)
            diff = diff_for(idx)
            entries.append({
                "id": make_id("professional_writing", "outreach_referral", idx, title),
                "module_id": "professional_writing",
                "activity_id": "outreach_referral",
                "difficulty": diff,
                "tags": tg[1] + ["writing", "outreach", ot[1].lower().replace(" ", "-")],
                "brief": {
                    "title": title,
                    "setting": f"Target track: {tg[0]}. {ot[2]}",
                    "persona_name": p_name,
                    "persona_role": p_role,
                    "candidate_role": "Applicant / Final-Year Student",
                    "recipient": f"{p_name}, {p_role} ({ot[1]})",
                    "stakes": ot[3],
                    "constraints": [ot[4], "Avoid clichés like 'I hope this email finds you well' or 'passionate go-getter'."],
                },
            })
            idx += 1
    return entries


def gen_interview_followup() -> list[dict[str, Any]]:
    scenarios = [
        ("post-final thank-you", "Email", "Just completed a 45-minute architecture & fit round discussing cache invalidation.", "Reinforce thoughtful engagement without sounding templated.", "Reference one concrete discussion point under 140 words."),
        ("missed edge-case fix note", "Email", "Realized right after hanging up that you omitted idempotency keys on retries.", "Show rigor calmly without sounding desperate.", "Acknowledge briefly, share the clean 3-line fix, and thank them."),
        ("10-day silence status check", "Email", "Recruiter promised an update within a week; 10 business days have passed.", "Nudge professionally without sounding impatient.", "Reaffirm interest and ask cleanly for updated timeline."),
        ("competing offer deadline ping", "Email", "You hold a real offer expiring Friday while this role is your #1 choice.", "Accelerate review fairly without issuing an ultimatum.", "Share exact expiry date calmly and ask if an expedited update is possible."),
        ("offer team-match clarification", "Email", "Offer letter says 'SDE — Location TBD' instead of the Bengaluru platform team discussed.", "Lock written clarity before signing without creating friction.", "Ask politely for written confirmation of team match and start window."),
        ("relocation aid tactful ask", "Email", "Fresh-grad base pay is standardized, yet moving cities costs high upfront deposit.", "Ask constructively with clear rationale and zero entitlement.", "Express enthusiasm for the offer first before asking about relocation aid."),
        ("declining an offer warmly", "Email", "You accepted another role closer to your systems focus and need to decline warmly.", "Leave bridges wide open for future paths.", "Thank panelists sincerely, state decision clearly, and keep brief."),
        ("P0-shortened round reschedule", "Email", "Your interviewer got paged into an outage and the round ended after 15 minutes.", "Confirm reschedule availability while showing operational empathy.", "Keep warm, flexible, and concise."),
        ("post-rejection feedback ask", "Email", "Made final 2 out of 400 candidates and received a polite rejection call.", "Invite honest growth advice without arguing the outcome.", "Thank them gracefully and ask one specific skill question."),
        ("offer acceptance onboarding note", "Email", "Signed offer and want to align smoothly with your manager before graduation.", "Set an organized, proactive first impression.", "Confirm start date and ask for recommended pre-reading."),
        ("mid-loop award update", "Email", "Between rounds, your capstone won best systems demo or shipped major traffic.", "Add fresh signal cleanly without spamming.", "Keep to 3 crisp sentences with one link."),
        ("pre-sign manager chat request", "Email", "Offer arrived without meeting your day-to-day engineering manager yet.", "Ensure mutual alignment before committing.", "Frame as excitement to learn about their 90-day roadmap."),
        ("test portal outage report", "Email", "Test portal froze on question 2 during a verified platform outage.", "Share timestamped facts calmly without venting.", "Ask neutrally for reset options or next steps."),
        ("HR panel tailored thank-you", "Email", "Discussed conflict handling and ownership expectations with two senior panelists.", "Tailor the note specifically to the cultural themes raised.", "Keep under 130 words with zero copy-paste filler."),
        ("bounced-email LinkedIn ping", "LinkedIn DM", "Your follow-up email bounced from an agency address while results are due.", "Switch channels smoothly without sounding intrusive.", "Keep under 70 words and share your email."),
    ]
    tracks = [
        ("Campus SDE-1", ["campus", "sde"]),
        ("Intern Conversion", ["internship", "career"]),
        ("Systems Backend", ["backend", "scale"]),
        ("Product Full-Stack", ["product", "fullstack"]),
        ("Fintech Drive", ["fintech", "payments"]),
        ("Applied AI Loop", ["ai", "ml"]),
        ("Cloud & SRE", ["cloud", "devops"]),
        ("Data Analytics", ["data", "analytics"]),
        ("Startup Loop", ["startup", "career"]),
        ("Enterprise SaaS", ["saas", "enterprise"]),
        ("Security Loop", ["security", "enterprise"]),
        ("Mobile Frontend", ["mobile", "frontend"]),
        ("DevTools Role", ["devtools", "api"]),
        ("Tech Consulting", ["consulting", "client"]),
    ]
    entries = []
    idx = 0
    for sc in scenarios:
        for tr in tracks:
            title = f"{tr[0]}: {sc[0]}"
            p_name, p_role = pick_persona(idx + 9)
            diff = diff_for(idx)
            entries.append({
                "id": make_id("professional_writing", "interview_followup", idx, title),
                "module_id": "professional_writing",
                "activity_id": "interview_followup",
                "difficulty": diff,
                "tags": tr[1] + ["writing", "followup", "interview"],
                "brief": {
                    "title": title,
                    "setting": f"Hiring track: {tr[0]}. {sc[2]}",
                    "persona_name": p_name,
                    "persona_role": p_role,
                    "candidate_role": "Interview Candidate",
                    "recipient": f"{p_name}, {p_role} ({sc[1]})",
                    "stakes": sc[3],
                    "constraints": [sc[4], "Maintain warm, self-respecting professionalism—never grovel or demand."],
                },
            })
            idx += 1
    return entries


def gen_workplace_update() -> list[dict[str, Any]]:
    updates = [
        ("48h release slip & fix plan", "Email", "Integration tests caught a concurrency bug in 4% of bulk imports; release shifts Wednesday to Friday.", "Leadership hates surprises and excuses.", "Put new date and impact in line 1, then root cause and mitigation."),
        ("weekly exec RAG digest", "Email", "Three milestones shipped, one security audit blocked, one API partner slipped.", "Execs scan in 30 seconds for red/yellow/green status.", "Use crisp Shipped / At Risk / Need Decision headings under 180 words."),
        ("blocked vendor key escalation", "Email", "External sandbox keys haven't arrived in 5 days despite two polite nudges.", "Launch slips unless your manager escalates the vendor lead today.", "Include exact dates, launch impact, and specific manager ask."),
        ("plain-English incident summary", "Email", "28-minute morning outage hit notifications due to an expired API secret.", "Cross-functional leads need plain clarity on impact and prevention.", "Zero blame; state duration, % affected, fix, and 2 safeguards."),
        ("Slack #launch-ops rollback", "Slack DM / Channel", "Canary error rate hit 1.5% on Safari; rolling back cleanly to previous build.", "Keep 25 stakeholders calm and aligned in real time.", "Use scannable bullets: What happened, Current state, Next update."),
        ("4-day leave handoff memo", "Email", "Leaving tomorrow evening with two active PRs and one watch alert.", "Backup peer must run smoothly without pinging you away.", "List exact links, known risks, and 'if X, do Y' steps."),
        ("reduced MVP to save launch", "Email", "Deferring bulk PDF export keeps core dashboard shipping Friday with zero crunch.", "PM and CS need crystal clarity on Friday vs v1.1 scope.", "Lead with what ships Friday, what moves out, and why reliability wins."),
        ("async architecture sign-off", "Email", "Two viable schema paths exist; waiting past Thursday stalls three engineers.", "Force a fast async decision without calling a 1-hour meeting.", "State recommendation, 2-line trade-off, and clear approval cutoff."),
        ("planned maintenance notice", "Email", "Index migration needs a 20-minute read-only window Sunday 11pm.", "Users panic if deadlines collide with unexpected downtime.", "State exact timezone window, unaffected pages, and help contact."),
        ("flat A/B test objective readout", "Email", "Two-week onboarding redesign yielded zero activation lift and slight drop-off.", "Design invested heavy effort; keep tone curious and factual.", "Lead with metrics cleanly, propose 2 hypotheses, and suggest next step."),
        ("36h stalled PR Slack nudge", "Slack DM / Channel", "Your blocking migration PR waits on review while QA stands idle.", "Nudge cleanly while respecting reviewer workload.", "Give 2-sentence context, test proof, and deadline impact."),
        ("client ticket backfill closeout", "Email", "VIP client's export timeout is patched and backfilled completely.", "Restore confidence and verify no lingering issue.", "Confirm backfill verified, explain safeguard added, invite check."),
        ("mid-sprint priority swap memo", "Email", "Leadership swapped Feature B ahead of Feature A after an urgent partner ask.", "Prevent confusion over why Feature A paused.", "State who approved, new target dates, and paused status."),
        ("broken schema handoff escalation", "Email", "Twice this month partner schema edits arrived unannounced and broke CI.", "Fix process without starting an inter-team blame war.", "Focus strictly on shared launch reliability and propose a pre-merge check."),
        ("final internship transition memo", "Email", "10-week internship ends Friday with three tracks in flight.", "Leave complete continuity and strong final impression.", "Summarize shipped status, open branches, gotchas, and next owners."),
    ]
    teams = [
        ("Payments Platform", ["fintech", "payments"]),
        ("Checkout Core", ["ecommerce", "backend"]),
        ("Enterprise SaaS", ["saas", "enterprise"]),
        ("Healthtech Ops", ["healthtech", "ops"]),
        ("Logistics Control", ["logistics", "ops"]),
        ("Campus Placement", ["campus", "product"]),
        ("Edtech Classroom", ["edtech", "frontend"]),
        ("AI Copilot", ["ai", "ml"]),
        ("Cloud CI Infra", ["cloud", "devops"]),
        ("Mobile Consumer", ["mobile", "frontend"]),
        ("Developer API", ["devtools", "api"]),
        ("Data Analytics", ["data", "analytics"]),
        ("Security Identity", ["security", "enterprise"]),
        ("Growth Funnel", ["growth", "product"]),
    ]
    entries = []
    idx = 0
    for up in updates:
        for tm in teams:
            title = f"{tm[0]}: {up[0]}"
            p_name, p_role = pick_persona(idx + 10)
            diff = diff_for(idx)
            entries.append({
                "id": make_id("professional_writing", "workplace_update", idx, title),
                "module_id": "professional_writing",
                "activity_id": "workplace_update",
                "difficulty": diff,
                "tags": tm[1] + ["writing", "workplace", "status"],
                "brief": {
                    "title": title,
                    "setting": f"In {tm[0]}, {up[2]}",
                    "persona_name": p_name,
                    "persona_role": p_role,
                    "candidate_role": "Project Owner / Engineer",
                    "recipient": f"{p_name}, {p_role} ({up[1]})",
                    "stakes": up[3],
                    "constraints": [up[4], "Make the status or decision needed unmistakable in the first 3 lines."],
                },
            })
            idx += 1
    return entries


GENERATORS = [
    ("communication", "voice_conversation", gen_voice_conversation),
    ("communication", "pronunciation_fluency", gen_pronunciation_fluency),
    ("communication", "technical_clarity", gen_technical_clarity),
    ("public_speaking", "impromptu_speech", gen_impromptu_speech),
    ("public_speaking", "structured_presentation", gen_structured_presentation),
    ("group_discussion", "gd_campus", gen_gd_campus),
    ("group_discussion", "gd_case_debate", gen_gd_case_debate),
    ("interview_etiquette", "hr_behavioral", gen_hr_behavioral),
    ("interview_etiquette", "body_language_conduct", gen_body_language_conduct),
    ("critical_thinking", "situational_judgement", gen_situational_judgement),
    ("critical_thinking", "root_cause_case", gen_root_cause_case),
    ("teamwork", "conflict_resolution", gen_conflict_resolution),
    ("teamwork", "cross_team_collab", gen_cross_team_collab),
    ("leadership", "ownership_under_risk", gen_ownership_under_risk),
    ("leadership", "mentoring_pushback", gen_mentoring_pushback),
    ("professional_writing", "outreach_referral", gen_outreach_referral),
    ("professional_writing", "interview_followup", gen_interview_followup),
    ("professional_writing", "workplace_update", gen_workplace_update),
]


def main() -> None:
    all_entries: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    counts: dict[str, int] = {}
    dropped_dups = 0

    for mod_id, act_id, fn in GENERATORS:
        items = fn()
        seen_titles: set[str] = set()
        seen_token_sets: list[set[str]] = []
        kept = 0
        for item in items:
            t_norm = normalize_key(item["brief"]["title"])
            if not t_norm or t_norm in seen_titles or item["id"] in seen_ids:
                dropped_dups += 1
                continue
            if is_near_duplicate(t_norm, seen_token_sets):
                dropped_dups += 1
                continue
            seen_titles.add(t_norm)
            seen_token_sets.append(token_set(t_norm))
            seen_ids.add(item["id"])
            all_entries.append(item)
            kept += 1
        counts[f"{mod_id}/{act_id}"] = kept

    out_path = Path(__file__).resolve().parent.parent / "internal" / "practice" / "topic_bank.json.gz"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps({"version": 1, "count": len(all_entries), "entries": all_entries}, separators=(",", ":"))
    with gzip.open(out_path, "wb", compresslevel=9) as fh:
        fh.write(payload.encode("utf-8"))

    size_kb = out_path.stat().st_size / 1024.0
    print(f"Generated {len(all_entries)} distinct entries (dropped {dropped_dups} near-dups) across {len(counts)} activities -> {out_path} ({size_kb:.1f} KB gzipped)")
    for k, v in counts.items():
        print(f"  {k}: {v}")


if __name__ == "__main__":
    main()
