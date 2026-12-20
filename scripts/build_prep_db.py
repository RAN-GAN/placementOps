#!/usr/bin/env python3
"""
Build a self-contained, read-only SQLite prep pack (prep.db) for PlacementOps
from the four local AlgoTutor scrape directories.

Usage:
  python3 scripts/build_prep_db.py --out ~/placementOps/prep.db
"""

import argparse
import html
import json
import os
import re
import sqlite3
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

TAG_RE = re.compile(r"<[^>]+>")
WS_RE = re.compile(r"\s+")
SVG_URL_RE = re.compile(r"https://[^\s\"']+?\.svg", re.IGNORECASE)

LANGUAGE_ID_MAP = {
    1: "c",
    2: "cpp",
    4: "java",
    10: "python",
    14: "c_alt",
    22: "csharp",
}

TAG_DISPLAY_FIX = {
    "Apptitude": "Aptitude",
    "cloud": "Cloud",
    "UI/Ux": "UI/UX",
    "Web UI": "Web UI",
}


def strip_html(raw: Optional[str]) -> str:
    if not raw:
        return ""
    text = TAG_RE.sub(" ", raw)
    text = html.unescape(text)
    return WS_RE.sub(" ", text).strip()


def slugify(text: str) -> str:
    s = strip_html(text).lower()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s or "item"


def normalize_company_key(name: str) -> str:
    s = strip_html(name).lower()
    s = re.sub(r"\b(pvt|ltd|inc|corp|co|llc|llp|limited|private|india|technologies|tech|solutions|services)\b", "", s)
    return re.sub(r"[^a-z0-9]+", "", s)


def normalize_difficulty(raw: Optional[str]) -> str:
    v = (raw or "").strip().lower()
    if v in ("easy", "beginner", "foundation"):
        return "Easy"
    if v in ("hard", "difficult", "advanced"):
        return "Hard"
    if v in ("medium", "intermediate", "moderate"):
        return "Medium"
    return "Medium" if not v else v.title()


def init_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        PRAGMA journal_mode = OFF;
        PRAGMA synchronous = OFF;
        PRAGMA temp_store = MEMORY;

        CREATE TABLE prep_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE assets (
            key TEXT PRIMARY KEY,
            mime TEXT NOT NULL,
            content BLOB NOT NULL
        );

        CREATE TABLE courses (
            slug TEXT PRIMARY KEY,
            course_id INTEGER NOT NULL,
            title TEXT NOT NULL,
            subtitle TEXT NOT NULL DEFAULT '',
            description TEXT NOT NULL DEFAULT '',
            category TEXT NOT NULL DEFAULT '',
            difficulty TEXT NOT NULL DEFAULT '',
            estimated_hours REAL NOT NULL DEFAULT 0,
            total_chapters INTEGER NOT NULL DEFAULT 0,
            total_lessons INTEGER NOT NULL DEFAULT 0,
            total_quizzes INTEGER NOT NULL DEFAULT 0,
            total_challenges INTEGER NOT NULL DEFAULT 0,
            tags_json TEXT NOT NULL DEFAULT '[]'
        );

        CREATE TABLE course_chapters (
            id TEXT PRIMARY KEY,
            course_slug TEXT NOT NULL,
            chapter_number INTEGER NOT NULL,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            lesson_count INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX idx_chapters_course ON course_chapters(course_slug, chapter_number);

        CREATE TABLE course_lessons (
            id TEXT PRIMARY KEY,
            course_slug TEXT NOT NULL,
            chapter_id TEXT NOT NULL,
            chapter_number INTEGER NOT NULL,
            chapter_title TEXT NOT NULL,
            lesson_number INTEGER NOT NULL,
            title TEXT NOT NULL,
            subtitle TEXT NOT NULL DEFAULT '',
            pattern_tag TEXT NOT NULL DEFAULT '',
            read_time_minutes INTEGER NOT NULL DEFAULT 5,
            asked_at_json TEXT NOT NULL DEFAULT '[]',
            svg_keys_json TEXT NOT NULL DEFAULT '[]',
            content_json TEXT NOT NULL
        );
        CREATE INDEX idx_lessons_course ON course_lessons(course_slug, chapter_number, lesson_number);
        CREATE INDEX idx_lessons_chapter ON course_lessons(chapter_id, lesson_number);

        CREATE TABLE course_quizzes (
            id TEXT PRIMARY KEY,
            course_slug TEXT NOT NULL,
            chapter_id TEXT NOT NULL,
            chapter_title TEXT NOT NULL,
            title TEXT NOT NULL,
            subtitle TEXT NOT NULL DEFAULT '',
            duration_minutes INTEGER NOT NULL DEFAULT 15,
            passing_score_pct INTEGER NOT NULL DEFAULT 70,
            questions_json TEXT NOT NULL DEFAULT '[]'
        );
        CREATE INDEX idx_quizzes_course ON course_quizzes(course_slug);
        CREATE INDEX idx_quizzes_chapter ON course_quizzes(chapter_id);

        CREATE TABLE projects (
            id INTEGER PRIMARY KEY,
            title TEXT NOT NULL,
            short_desc_html TEXT NOT NULL DEFAULT '',
            long_desc_html TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE mcq_tags (
            id INTEGER PRIMARY KEY,
            slug TEXT NOT NULL,
            name TEXT NOT NULL,
            raw_name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            assessment_count INTEGER NOT NULL DEFAULT 0,
            question_count INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE mcq_assessments (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            tag_name TEXT NOT NULL DEFAULT '',
            category_name TEXT NOT NULL DEFAULT '',
            complexity TEXT NOT NULL DEFAULT '',
            duration_minutes INTEGER NOT NULL DEFAULT 30,
            is_negative_marking INTEGER NOT NULL DEFAULT 0,
            negative_weightage REAL NOT NULL DEFAULT 0,
            weightage INTEGER NOT NULL DEFAULT 0,
            is_featured INTEGER NOT NULL DEFAULT 0,
            company_slug TEXT NOT NULL DEFAULT '',
            question_count INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX idx_mcq_assess_tag ON mcq_assessments(tag_name);
        CREATE INDEX idx_mcq_assess_company ON mcq_assessments(company_slug);

        CREATE TABLE mcq_questions (
            id INTEGER PRIMARY KEY,
            question_html TEXT NOT NULL,
            question_text TEXT NOT NULL,
            qtype TEXT NOT NULL DEFAULT 'single',
            weightage INTEGER NOT NULL DEFAULT 1,
            options_json TEXT NOT NULL DEFAULT '[]',
            correct_seqs_json TEXT NOT NULL DEFAULT '[]',
            correct_option TEXT NOT NULL DEFAULT '',
            answer_missing INTEGER NOT NULL DEFAULT 0,
            tags_json TEXT NOT NULL DEFAULT '[]'
        );

        CREATE TABLE mcq_assessment_questions (
            assessment_id INTEGER NOT NULL,
            seq INTEGER NOT NULL,
            question_id INTEGER NOT NULL,
            PRIMARY KEY (assessment_id, seq, question_id)
        );
        CREATE INDEX idx_maq_question ON mcq_assessment_questions(question_id);

        CREATE TABLE mcq_question_tags (
            question_id INTEGER NOT NULL,
            tag_name TEXT NOT NULL,
            PRIMARY KEY (question_id, tag_name)
        );
        CREATE INDEX idx_mqt_tag ON mcq_question_tags(tag_name);

        CREATE TABLE coding_problems (
            id INTEGER PRIMARY KEY,
            title TEXT NOT NULL,
            description_html TEXT NOT NULL DEFAULT '',
            description_text TEXT NOT NULL DEFAULT '',
            constraints_html TEXT NOT NULL DEFAULT '',
            examples_html TEXT NOT NULL DEFAULT '',
            difficulty TEXT NOT NULL DEFAULT 'Medium',
            tags_json TEXT NOT NULL DEFAULT '[]',
            companies_json TEXT NOT NULL DEFAULT '[]',
            driver_code_json TEXT NOT NULL DEFAULT '{}',
            test_cases_json TEXT NOT NULL DEFAULT '[]',
            test_case_count INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX idx_coding_diff ON coding_problems(difficulty);

        CREATE VIRTUAL TABLE coding_fts USING fts5(
            question_id UNINDEXED,
            title,
            tags,
            companies,
            description_text
        );

        CREATE TABLE coding_company_map (
            question_id INTEGER NOT NULL,
            company_slug TEXT NOT NULL,
            company_name TEXT NOT NULL,
            PRIMARY KEY (question_id, company_slug)
        );
        CREATE INDEX idx_ccm_company ON coding_company_map(company_slug);

        CREATE TABLE sql_database_sets (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            display_name TEXT NOT NULL
        );

        CREATE TABLE sql_problems (
            id INTEGER PRIMARY KEY,
            title TEXT NOT NULL,
            details_text TEXT NOT NULL DEFAULT '',
            database_name TEXT NOT NULL DEFAULT '',
            difficulty TEXT NOT NULL DEFAULT 'Medium',
            tags_json TEXT NOT NULL DEFAULT '[]',
            assignment_titles_json TEXT NOT NULL DEFAULT '[]'
        );
        CREATE INDEX idx_sql_diff ON sql_problems(difficulty);

        CREATE VIRTUAL TABLE sql_fts USING fts5(
            sql_id UNINDEXED,
            title,
            tags,
            details_text
        );

        CREATE TABLE companies (
            slug TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            norm_key TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            about TEXT NOT NULL DEFAULT '',
            is_curated INTEGER NOT NULL DEFAULT 0,
            coding_count INTEGER NOT NULL DEFAULT 0,
            curated_coding_sets_count INTEGER NOT NULL DEFAULT 0,
            curated_mcq_sets_count INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX idx_companies_norm ON companies(norm_key);

        CREATE TABLE company_prep_sets (
            id TEXT PRIMARY KEY,
            company_slug TEXT NOT NULL,
            kind TEXT NOT NULL, -- 'coding' | 'mcq'
            external_id INTEGER NOT NULL,
            title TEXT NOT NULL,
            item_ids_json TEXT NOT NULL DEFAULT '[]',
            item_count INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX idx_cps_company ON company_prep_sets(company_slug, kind);
        """
    )


def import_assets_and_courses(conn: sqlite3.Connection, scrape_dir: Path) -> Dict[str, int]:
    out_dir = scrape_dir / "output"
    img_root = out_dir / "assets" / "images"

    # Build lookup maps from asset files
    asset_by_rel: Dict[str, str] = {}
    asset_by_name: Dict[str, str] = {}
    asset_rows: List[Tuple[str, str, bytes]] = []

    if img_root.is_dir():
        for root, _, files in os.walk(img_root):
            for fname in sorted(files):
                if not fname.lower().endswith(".svg"):
                    continue
                fpath = Path(root) / fname
                rel = fpath.relative_to(img_root).as_posix()
                key = f"svgs/{rel}"
                data = fpath.read_bytes()
                asset_rows.append((key, "image/svg+xml", data))
                asset_by_rel[rel] = key
                asset_by_name.setdefault(fname, key)

    conn.executemany("INSERT OR REPLACE INTO assets (key, mime, content) VALUES (?, ?, ?)", asset_rows)

    def resolve_svg_url(url: str, course_slug: str) -> Optional[str]:
        fname = url.rstrip("/").split("/")[-1]
        for candidate in (f"{course_slug}/{fname}", f"_misc/{fname}"):
            if candidate in asset_by_rel:
                return asset_by_rel[candidate]
        return asset_by_name.get(fname)

    def rewrite_svgs(obj: Any, course_slug: str, collected: Set[str]) -> Any:
        if isinstance(obj, str):
            def _sub(m: re.Match) -> str:
                key = resolve_svg_url(m.group(0), course_slug)
                if key:
                    collected.add(key)
                    return f"/api/prep/assets/{key}"
                return m.group(0)
            return SVG_URL_RE.sub(_sub, obj)
        if isinstance(obj, list):
            return [rewrite_svgs(x, course_slug, collected) for x in obj]
        if isinstance(obj, dict):
            return {k: rewrite_svgs(v, course_slug, collected) for k, v in obj.items()}
        return obj

    idx_path = out_dir / "index.json"
    idx_data = json.loads(idx_path.read_text(encoding="utf-8"))
    meta_by_slug = {c.get("courseSlug"): c for c in idx_data.get("text_courses", []) if c.get("courseSlug")}

    tc_dir = out_dir / "text_courses"
    courses_count = 0
    chapters_count = 0
    lessons_count = 0
    quizzes_count = 0

    for entry in sorted(tc_dir.iterdir()):
        content_file = entry / "content.json"
        if not entry.is_dir() or not content_file.exists():
            continue
        raw_content = json.loads(content_file.read_text(encoding="utf-8"))
        slug = raw_content.get("courseSlug") or entry.name.split("_", 1)[-1]
        meta = meta_by_slug.get(slug, {})
        if not meta and (entry / "course.json").exists():
            meta = json.loads((entry / "course.json").read_text(encoding="utf-8"))

        tags = meta.get("tags") or []
        if isinstance(tags, str):
            tags = [t.strip() for t in tags.split(",") if t.strip()]

        chapters = raw_content.get("chapters") or []
        total_lessons = sum(len(ch.get("lessons") or []) for ch in chapters)
        total_quizzes = sum(1 for ch in chapters if ch.get("quiz"))
        total_challenges = sum(
            1 for ch in chapters for les in (ch.get("lessons") or []) if les.get("challenge") or les.get("webChallenge")
        )

        conn.execute(
            """
            INSERT OR REPLACE INTO courses (
                slug, course_id, title, subtitle, description, category, difficulty,
                estimated_hours, total_chapters, total_lessons, total_quizzes, total_challenges, tags_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                slug,
                int(meta.get("textCourseId") or 0),
                raw_content.get("courseTitle") or meta.get("title") or slug,
                raw_content.get("courseSubtitle") or meta.get("subtitle") or "",
                meta.get("description") or "",
                raw_content.get("category") or meta.get("category") or "General",
                meta.get("difficultyLevel") or "Beginner to Advanced",
                float(meta.get("estimatedHours") or 0),
                len(chapters),
                total_lessons,
                total_quizzes,
                total_challenges,
                json.dumps(tags, ensure_ascii=False),
            ),
        )
        courses_count += 1

        for ch_idx, ch in enumerate(chapters, start=1):
            ch_id = ch.get("id") or f"{slug}-ch-{ch_idx}"
            ch_num = int(ch.get("number") or ch_idx)
            ch_title = ch.get("title") or f"Chapter {ch_num}"
            ch_lessons = ch.get("lessons") or []

            conn.execute(
                """
                INSERT OR REPLACE INTO course_chapters (id, course_slug, chapter_number, title, description, lesson_count)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (ch_id, slug, ch_num, ch_title, ch.get("description") or "", len(ch_lessons)),
            )
            chapters_count += 1

            for les_idx, les in enumerate(ch_lessons, start=1):
                les_id = les.get("id") or f"{ch_id}-l-{les_idx}"
                collected_svgs: Set[str] = set()
                rewritten_les = rewrite_svgs(les, slug, collected_svgs)
                asked_at = rewritten_les.get("askedAt") or []
                if isinstance(asked_at, str):
                    asked_at = [x.strip() for x in asked_at.split(",") if x.strip()]

                conn.execute(
                    """
                    INSERT OR REPLACE INTO course_lessons (
                        id, course_slug, chapter_id, chapter_number, chapter_title,
                        lesson_number, title, subtitle, pattern_tag, read_time_minutes,
                        asked_at_json, svg_keys_json, content_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        les_id,
                        slug,
                        ch_id,
                        ch_num,
                        ch_title,
                        int(rewritten_les.get("lessonNumber") or les_idx),
                        rewritten_les.get("title") or f"Lesson {les_idx}",
                        rewritten_les.get("subtitle") or "",
                        rewritten_les.get("patternTag") or "",
                        int(rewritten_les.get("readTimeMinutes") or 5),
                        json.dumps(asked_at, ensure_ascii=False),
                        json.dumps(sorted(collected_svgs), ensure_ascii=False),
                        json.dumps(rewritten_les, ensure_ascii=False),
                    ),
                )
                lessons_count += 1

            quiz = ch.get("quiz")
            if isinstance(quiz, dict) and quiz.get("questions"):
                q_id = quiz.get("id") or f"quiz-{ch_id}"
                conn.execute(
                    """
                    INSERT OR REPLACE INTO course_quizzes (
                        id, course_slug, chapter_id, chapter_title, title, subtitle,
                        duration_minutes, passing_score_pct, questions_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        q_id,
                        slug,
                        ch_id,
                        ch_title,
                        quiz.get("title") or f"{ch_title} Quiz",
                        quiz.get("subtitle") or "",
                        int(quiz.get("durationMinutes") or 15),
                        int(quiz.get("passingScorePct") or 70),
                        json.dumps(quiz.get("questions") or [], ensure_ascii=False),
                    ),
                )
                quizzes_count += 1

    return {
        "assets": len(asset_rows),
        "courses": courses_count,
        "chapters": chapters_count,
        "lessons": lessons_count,
        "course_quizzes": quizzes_count,
    }


def import_projects(conn: sqlite3.Connection, more_dir: Path) -> int:
    proj_file = more_dir / "output" / "projects" / "projects.json"
    if not proj_file.exists():
        return 0
    projs = json.loads(proj_file.read_text(encoding="utf-8"))
    count = 0
    for p in projs:
        pid = int(p.get("ProjectId") or 0)
        if not pid:
            continue
        detail = p.get("detail") if isinstance(p.get("detail"), dict) else {}
        title = strip_html(p.get("ProjectTitle") or detail.get("ProjectTitle") or f"Project {pid}")
        short_desc = p.get("ProjectShortDesc") or detail.get("ProjectShortDesc") or ""
        long_desc = p.get("ProjectLongDesc") or detail.get("ProjectLongDesc") or ""
        conn.execute(
            "INSERT OR REPLACE INTO projects (id, title, short_desc_html, long_desc_html) VALUES (?, ?, ?, ?)",
            (pid, title, short_desc, long_desc),
        )
        count += 1
    return count


def import_mcqs(conn: sqlite3.Connection, mcq_dir: Path, more_dir: Path, company_dir: Path) -> Dict[str, int]:
    questions_by_id: Dict[int, Dict[str, Any]] = {}
    q_tags_map: Dict[int, Set[str]] = {}
    assessments_by_id: Dict[int, Dict[str, Any]] = {}
    assess_questions: Dict[int, List[Tuple[int, int]]] = {}  # assess_id -> [(seq, qid)]

    def normalize_tag(raw: str) -> str:
        t = (raw or "").strip()
        return TAG_DISPLAY_FIX.get(t, t)

    def upsert_question(q: Dict[str, Any], extra_tags: Optional[List[str]] = None) -> Optional[int]:
        qid = int(q.get("mcQuestionId") or 0)
        if not qid:
            return None
        existing = questions_by_id.get(qid)
        options = q.get("options") or []
        correct_seqs = q.get("correctSeqs") or []
        if not correct_seqs and options:
            correct_seqs = [int(o.get("seq")) for o in options if o.get("isCorrect") == 1 and o.get("seq") is not None]
        correct_opt = q.get("correctOption") or ""
        if not correct_opt and options and correct_seqs:
            cset = set(correct_seqs)
            correct_opt = ", ".join(strip_html(o.get("text") or "") for o in options if o.get("seq") in cset)
        ans_missing = 1 if (q.get("answerMissing") or not correct_seqs) else 0

        qtype = (q.get("type") or "").strip().lower()
        if qtype not in ("single", "multi"):
            qtype = "multi" if len(correct_seqs) > 1 or q.get("questionTypeId") == 2 else "single"

        # Prefer whichever version has valid answer and richer fields
        if existing is None or (existing["answer_missing"] == 1 and ans_missing == 0):
            q_html = q.get("question") or ""
            questions_by_id[qid] = {
                "id": qid,
                "question_html": q_html,
                "question_text": strip_html(q_html),
                "qtype": qtype,
                "weightage": int(q.get("weightage") or 1),
                "options_json": json.dumps(options, ensure_ascii=False),
                "correct_seqs_json": json.dumps(correct_seqs),
                "correct_option": correct_opt,
                "answer_missing": ans_missing,
            }

        tset = q_tags_map.setdefault(qid, set())
        for t in (q.get("tags") or []):
            nt = normalize_tag(str(t))
            if nt:
                tset.add(nt)
        if extra_tags:
            for t in extra_tags:
                nt = normalize_tag(str(t))
                if nt:
                    tset.add(nt)
        return qid

    # 1. Load tags metadata from algotutor-mcq-scrape
    tag_meta_by_name: Dict[str, Dict[str, Any]] = {}
    tags_file = mcq_dir / "output" / "tags.json"
    if tags_file.exists():
        for t in json.loads(tags_file.read_text(encoding="utf-8")):
            raw_name = (t.get("tags") or "").strip()
            disp = normalize_tag(raw_name)
            if disp:
                tag_meta_by_name[disp] = {
                    "id": int(t.get("mcqTagsId") or 0),
                    "slug": slugify(disp),
                    "name": disp,
                    "raw_name": raw_name,
                    "description": t.get("MCQTagsDescription") or "",
                }

    # 2. Load assessment metadata from mcq-scrape/index.json and more-scrape/index_all.json
    idx2_file = mcq_dir / "output" / "index.json"
    if idx2_file.exists():
        for a in json.loads(idx2_file.read_text(encoding="utf-8")):
            aid = int(a.get("MCQAssessmentId") or 0)
            if not aid:
                continue
            tag_disp = normalize_tag(a.get("_tag") or "")
            assessments_by_id[aid] = {
                "id": aid,
                "name": strip_html(a.get("Name") or f"Assessment {aid}"),
                "tag_name": tag_disp,
                "category_name": (a.get("_category") or "").strip(),
                "complexity": normalize_difficulty(a.get("ComplexityLevel")),
                "duration_minutes": int(a.get("Duration") or 30),
                "is_negative_marking": int(a.get("IsNegativeMarking") or 0),
                "negative_weightage": float(a.get("NegativeWeightage") or 0.0),
                "weightage": int(a.get("Weightage") or 0),
                "is_featured": int(a.get("IsFeatured") or 0),
                "company_slug": "",
            }

    idx_all_file = more_dir / "output" / "mcq" / "index_all.json"
    if idx_all_file.exists():
        for a in json.loads(idx_all_file.read_text(encoding="utf-8")):
            aid = int(a.get("MCQAssessmentId") or 0)
            if aid and aid not in assessments_by_id:
                assessments_by_id[aid] = {
                    "id": aid,
                    "name": strip_html(a.get("MCQAssessment") or a.get("Name") or f"Assessment {aid}"),
                    "tag_name": "",
                    "category_name": "",
                    "complexity": "Medium",
                    "duration_minutes": 30,
                    "is_negative_marking": 0,
                    "negative_weightage": 0.0,
                    "weightage": 0,
                    "is_featured": 0,
                    "company_slug": "",
                }

    # 3. Load assessment JSON payloads from both directories
    def ingest_assessment_json(payload: Dict[str, Any], company_slug: str = "") -> None:
        aid = int(payload.get("mcqAssessmentId") or payload.get("MCQAssessmentId") or 0)
        if not aid:
            return
        tag_disp = normalize_tag(payload.get("_tag") or "")
        existing = assessments_by_id.get(aid)
        if existing is None:
            assessments_by_id[aid] = {
                "id": aid,
                "name": strip_html(payload.get("name") or f"Assessment {aid}"),
                "tag_name": tag_disp,
                "category_name": (payload.get("_category") or "").strip(),
                "complexity": normalize_difficulty(payload.get("complexityLevel")),
                "duration_minutes": int(payload.get("duration") or 30),
                "is_negative_marking": int(payload.get("isNegativeMarking") or 0),
                "negative_weightage": float(payload.get("negativeWeightage") or 0.0),
                "weightage": int(payload.get("weightage") or 0),
                "is_featured": 0,
                "company_slug": company_slug,
            }
        else:
            if tag_disp and not existing["tag_name"]:
                existing["tag_name"] = tag_disp
            if payload.get("_category") and not existing["category_name"]:
                existing["category_name"] = payload["_category"].strip()
            if payload.get("duration"):
                existing["duration_minutes"] = int(payload["duration"])
            if payload.get("complexityLevel"):
                existing["complexity"] = normalize_difficulty(payload["complexityLevel"])
            if payload.get("isNegativeMarking") is not None:
                existing["is_negative_marking"] = int(payload["isNegativeMarking"])
            if payload.get("negativeWeightage") is not None:
                existing["negative_weightage"] = float(payload["negativeWeightage"])
            if company_slug and not existing["company_slug"]:
                existing["company_slug"] = company_slug

        qs = payload.get("questions") or []
        seq_list = assess_questions.setdefault(aid, [])
        seen_qids = {q for _, q in seq_list}
        for idx, q in enumerate(qs, start=1):
            if not isinstance(q, dict):
                continue
            extra = [tag_disp] if tag_disp else []
            qid = upsert_question(q, extra)
            if qid and qid not in seen_qids:
                seq_list.append((idx, qid))
                seen_qids.add(qid)

    for root_dir in (mcq_dir / "output" / "assessments", more_dir / "output" / "mcq" / "assessments"):
        if root_dir.is_dir():
            for root, _, files in os.walk(root_dir):
                for fname in sorted(files):
                    if fname.endswith(".json"):
                        data = json.loads((Path(root) / fname).read_text(encoding="utf-8"))
                        if isinstance(data, dict):
                            ingest_assessment_json(data)

    # Also tag company_preparation MCQ assessments
    cp_dir = company_dir / "output" / "company_preparation" / "companies"
    if cp_dir.is_dir():
        for comp_folder in sorted(cp_dir.iterdir()):
            if not comp_folder.is_dir():
                continue
            cjson = comp_folder / "company.json"
            if cjson.exists():
                cdata = json.loads(cjson.read_text(encoding="utf-8"))
                comp_slug = slugify(cdata.get("companyPreparationName") or comp_folder.name)
            else:
                comp_slug = slugify(comp_folder.name)
            mcq_sub = comp_folder / "mcq"
            if mcq_sub.is_dir():
                for fname in sorted(mcq_sub.iterdir()):
                    if fname.suffix == ".json" and not fname.name.startswith("_"):
                        data = json.loads(fname.read_text(encoding="utf-8"))
                        if isinstance(data, dict):
                            ingest_assessment_json(data, company_slug=comp_slug)

    # 4. Ingest flat jsonl files to ensure no question or assessment link is missed
    q2_file = mcq_dir / "output" / "questions.jsonl"
    if q2_file.exists():
        with q2_file.open("r", encoding="utf-8") as fh:
            for line in fh:
                if line.strip():
                    upsert_question(json.loads(line))

    q4_file = more_dir / "output" / "mcq" / "remaining_questions.jsonl"
    if q4_file.exists():
        with q4_file.open("r", encoding="utf-8") as fh:
            for line in fh:
                if not line.strip():
                    continue
                q = json.loads(line)
                qid = upsert_question(q)
                if qid:
                    for aid in (q.get("assessmentIds") or []):
                        aid_int = int(aid)
                        seq_list = assess_questions.setdefault(aid_int, [])
                        if all(eq != qid for _, eq in seq_list):
                            seq_list.append((len(seq_list) + 1, qid))

    # Propagate assessment tag_name down to questions that didn't carry explicit tags
    for aid, seq_list in assess_questions.items():
        a_meta = assessments_by_id.get(aid)
        if a_meta and a_meta["tag_name"]:
            for _, qid in seq_list:
                q_tags_map.setdefault(qid, set()).add(a_meta["tag_name"])

    # Insert questions
    conn.executemany(
        """
        INSERT OR REPLACE INTO mcq_questions (
            id, question_html, question_text, qtype, weightage,
            options_json, correct_seqs_json, correct_option, answer_missing, tags_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            (
                q["id"],
                q["question_html"],
                q["question_text"],
                q["qtype"],
                q["weightage"],
                q["options_json"],
                q["correct_seqs_json"],
                q["correct_option"],
                q["answer_missing"],
                json.dumps(sorted(q_tags_map.get(q["id"], set())), ensure_ascii=False),
            )
            for q in questions_by_id.values()
        ],
    )

    # Insert question-tag lookup
    qt_rows = [(qid, tag) for qid, tags in q_tags_map.items() for tag in tags]
    conn.executemany("INSERT OR IGNORE INTO mcq_question_tags (question_id, tag_name) VALUES (?, ?)", qt_rows)

    # Insert assessments & links
    maq_rows: List[Tuple[int, int, int]] = []
    for aid, a in assessments_by_id.items():
        seq_list = assess_questions.get(aid, [])
        q_count = len(seq_list)
        if q_count == 0:
            continue
        conn.execute(
            """
            INSERT OR REPLACE INTO mcq_assessments (
                id, name, tag_name, category_name, complexity, duration_minutes,
                is_negative_marking, negative_weightage, weightage, is_featured,
                company_slug, question_count
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                aid,
                a["name"],
                a["tag_name"],
                a["category_name"],
                a["complexity"],
                a["duration_minutes"],
                a["is_negative_marking"],
                a["negative_weightage"],
                a["weightage"],
                a["is_featured"],
                a["company_slug"],
                q_count,
            ),
        )
        for seq, qid in seq_list:
            maq_rows.append((aid, seq, qid))

    conn.executemany(
        "INSERT OR IGNORE INTO mcq_assessment_questions (assessment_id, seq, question_id) VALUES (?, ?, ?)",
        maq_rows,
    )

    # Compute tag counts and insert mcq_tags
    all_tag_names = set(tag_meta_by_name.keys()) | {t for tags in q_tags_map.values() for t in tags}
    next_id = 1000
    for tname in sorted(all_tag_names):
        meta = tag_meta_by_name.get(tname)
        if not meta:
            next_id += 1
            meta = {"id": next_id, "slug": slugify(tname), "name": tname, "raw_name": tname, "description": ""}
        acount = conn.execute("SELECT COUNT(*) FROM mcq_assessments WHERE tag_name = ?", (tname,)).fetchone()[0]
        qcount = conn.execute("SELECT COUNT(*) FROM mcq_question_tags WHERE tag_name = ?", (tname,)).fetchone()[0]
        if acount == 0 and qcount == 0:
            continue
        conn.execute(
            """
            INSERT OR REPLACE INTO mcq_tags (id, slug, name, raw_name, description, assessment_count, question_count)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (meta["id"], meta["slug"], meta["name"], meta["raw_name"], meta["description"], acount, qcount),
        )

    assess_inserted = conn.execute("SELECT COUNT(*) FROM mcq_assessments").fetchone()[0]
    return {"mcqs": len(questions_by_id), "mcq_assessments": assess_inserted}


def import_coding_and_companies(
    conn: sqlite3.Connection, company_dir: Path, more_dir: Path
) -> Dict[str, int]:
    problems: Dict[int, Dict[str, Any]] = {}

    def extract_driver_map(driver_list: Any) -> Dict[str, str]:
        out: Dict[str, str] = {}
        if not isinstance(driver_list, list):
            return out
        for dc in driver_list:
            lid = dc.get("languageId")
            code = dc.get("driverCode") or ""
            lang = LANGUAGE_ID_MAP.get(lid)
            if lang and code.strip():
                if lang == "c_alt":
                    out.setdefault("c", code)
                else:
                    out[lang] = code
        return out

    def extract_tests(test_list: Any) -> List[Dict[str, Any]]:
        out: List[Dict[str, Any]] = []
        if not isinstance(test_list, list):
            return out
        for idx, tc in enumerate(test_list, start=1):
            out.append(
                {
                    "id": tc.get("testCaseId") or idx,
                    "name": strip_html(tc.get("testCaseName")) or f"Testcase {idx}",
                    "input": tc.get("testCaseInput") or "",
                    "output": tc.get("testCaseOutput") or "",
                    "hidden": bool(tc.get("isHidden")),
                }
            )
        return out

    # 1. Load all 1,892 questions from algotutor-more-scrape/output/coding/all_questions.jsonl
    all_q_file = more_dir / "output" / "coding" / "all_questions.jsonl"
    if all_q_file.exists():
        with all_q_file.open("r", encoding="utf-8") as fh:
            for line in fh:
                if not line.strip():
                    continue
                q = json.loads(line)
                qid = int(q.get("questionId") or 0)
                if not qid:
                    continue
                detail = q.get("detail") if isinstance(q.get("detail"), dict) else {}

                tags: List[str] = []
                raw_tags = q.get("questionTags") or detail.get("questionTagsList") or []
                if isinstance(raw_tags, str):
                    for part in raw_tags.split(","):
                        p = part.strip()
                        if p and p not in tags:
                            tags.append(p)
                elif isinstance(raw_tags, list):
                    for t in raw_tags:
                        name = t.get("tags") if isinstance(t, dict) else str(t)
                        if name and name.strip() and name.strip() not in tags:
                            tags.append(name.strip())

                companies: List[str] = []
                raw_companies = q.get("companies") or []
                if isinstance(raw_companies, str):
                    for part in raw_companies.split(","):
                        p = part.strip()
                        if p and p not in companies:
                            companies.append(p)
                elif isinstance(raw_companies, list):
                    for c in raw_companies:
                        name = c.get("company") if isinstance(c, dict) else str(c)
                        if name and name.strip() and name.strip() not in companies:
                            companies.append(name.strip())
                for c in (detail.get("questionCompanyTagsList") or []):
                    if isinstance(c, dict) and c.get("company"):
                        name = c["company"].strip()
                        if name and name not in companies:
                            companies.append(name)

                title = strip_html(detail.get("name") or q.get("name") or f"Problem {qid}")
                desc_html = detail.get("description") or ""
                tests = extract_tests(detail.get("test"))
                drivers = extract_driver_map(detail.get("driverCode"))

                problems[qid] = {
                    "id": qid,
                    "title": title,
                    "description_html": desc_html,
                    "description_text": strip_html(desc_html),
                    "constraints_html": detail.get("constraints") or "",
                    "examples_html": detail.get("example") or "",
                    "difficulty": normalize_difficulty(q.get("complexityLevel") or detail.get("complexityLevel")),
                    "tags": tags,
                    "companies": companies,
                    "drivers": drivers,
                    "tests": tests,
                }

    # 2. Load 120 companies from preparation/company_list.json
    companies_meta: Dict[str, Dict[str, Any]] = {}
    clist_file = company_dir / "output" / "preparation" / "company_list.json"
    if clist_file.exists():
        for c in json.loads(clist_file.read_text(encoding="utf-8")):
            name = (c.get("Company") or "").strip()
            if not name:
                continue
            cslug = slugify(name)
            companies_meta[cslug] = {
                "slug": cslug,
                "name": name,
                "norm_key": normalize_company_key(name),
                "description": strip_html(c.get("CompanyDesc") or ""),
                "about": "",
                "is_curated": 0,
            }

    # 3. Load 22 curated company_preparation packs + extra coding problems
    cp_dir = company_dir / "output" / "company_preparation" / "companies"
    prep_sets: List[Tuple[str, str, str, int, str, str, int]] = []
    if cp_dir.is_dir():
        for comp_folder in sorted(cp_dir.iterdir()):
            if not comp_folder.is_dir():
                continue
            cjson_path = comp_folder / "company.json"
            if not cjson_path.exists():
                continue
            cdata = json.loads(cjson_path.read_text(encoding="utf-8"))
            cname = (cdata.get("companyPreparationName") or comp_folder.name).strip()
            cslug = slugify(cname)
            details = cdata.get("companyPreparationDetails") if isinstance(cdata.get("companyPreparationDetails"), dict) else {}
            about = strip_html(details.get("companyPrepAbout") or "")

            existing_c = companies_meta.get(cslug)
            if existing_c is None:
                companies_meta[cslug] = {
                    "slug": cslug,
                    "name": cname,
                    "norm_key": normalize_company_key(cname),
                    "description": f"Curated interview & coding preparation pack for {cname}.",
                    "about": about,
                    "is_curated": 1,
                }
            else:
                existing_c["is_curated"] = 1
                if about:
                    existing_c["about"] = about

            # Curated coding sets
            coding_sub = comp_folder / "coding"
            if coding_sub.is_dir():
                sec_map: Dict[int, str] = {}
                sec_file = coding_sub / "_section.json"
                if sec_file.exists():
                    for s in json.loads(sec_file.read_text(encoding="utf-8")):
                        if s.get("AssignmentId"):
                            sec_map[int(s["AssignmentId"])] = strip_html(s.get("AssessmentName") or "")

                for fpath in sorted(coding_sub.iterdir()):
                    if fpath.suffix != ".json" or fpath.name.startswith("_"):
                        continue
                    ext_id = int(fpath.name.split("_", 1)[0]) if fpath.name.split("_", 1)[0].isdigit() else 0
                    items = json.loads(fpath.read_text(encoding="utf-8"))
                    if not isinstance(items, list):
                        items = [items]
                    qids: List[int] = []
                    for item in items:
                        qid = int(item.get("QuestionId") or item.get("questionId") or 0)
                        if not qid:
                            continue
                        qids.append(qid)
                        if qid not in problems:
                            desc_html = item.get("Description") or ""
                            problems[qid] = {
                                "id": qid,
                                "title": strip_html(item.get("QuestionName") or f"Problem {qid}"),
                                "description_html": desc_html,
                                "description_text": strip_html(desc_html),
                                "constraints_html": "",
                                "examples_html": "",
                                "difficulty": normalize_difficulty(item.get("ComplexityLevel")),
                                "tags": [],
                                "companies": [cname],
                                "drivers": {},
                                "tests": [],
                            }
                        else:
                            if cname not in problems[qid]["companies"]:
                                problems[qid]["companies"].append(cname)
                    if qids:
                        stitle = sec_map.get(ext_id) or f"{cname} Coding Set {ext_id}"
                        prep_sets.append(
                            (f"{cslug}-coding-{ext_id}", cslug, "coding", ext_id, stitle, json.dumps(qids), len(qids))
                        )

            # Curated MCQ sets
            mcq_sub = comp_folder / "mcq"
            if mcq_sub.is_dir():
                sec_map = {}
                sec_file = mcq_sub / "_section.json"
                if sec_file.exists():
                    for s in json.loads(sec_file.read_text(encoding="utf-8")):
                        if s.get("AssignmentId"):
                            sec_map[int(s["AssignmentId"])] = strip_html(s.get("AssessmentName") or "")

                for fpath in sorted(mcq_sub.iterdir()):
                    if fpath.suffix != ".json" or fpath.name.startswith("_"):
                        continue
                    data = json.loads(fpath.read_text(encoding="utf-8"))
                    if not isinstance(data, dict):
                        continue
                    aid = int(data.get("mcqAssessmentId") or 0)
                    qs = data.get("questions") or []
                    if aid and qs:
                        stitle = sec_map.get(aid) or strip_html(data.get("name") or f"{cname} MCQ Set")
                        prep_sets.append(
                            (f"{cslug}-mcq-{aid}", cslug, "mcq", aid, stitle, json.dumps([aid]), len(qs))
                        )

    # Insert coding problems, FTS5, and company mappings
    coding_rows = []
    fts_rows = []
    ccm_rows = []
    for qid, p in problems.items():
        coding_rows.append(
            (
                qid,
                p["title"],
                p["description_html"],
                p["description_text"],
                p["constraints_html"],
                p["examples_html"],
                p["difficulty"],
                json.dumps(p["tags"], ensure_ascii=False),
                json.dumps(p["companies"], ensure_ascii=False),
                json.dumps(p["drivers"], ensure_ascii=False),
                json.dumps(p["tests"], ensure_ascii=False),
                len(p["tests"]),
            )
        )
        fts_rows.append(
            (
                qid,
                p["title"],
                ", ".join(p["tags"]),
                ", ".join(p["companies"]),
                p["description_text"],
            )
        )
        for cname in p["companies"]:
            cslug = slugify(cname)
            if cslug not in companies_meta:
                companies_meta[cslug] = {
                    "slug": cslug,
                    "name": cname,
                    "norm_key": normalize_company_key(cname),
                    "description": f"Coding interview questions asked at {cname}.",
                    "about": "",
                    "is_curated": 0,
                }
            ccm_rows.append((qid, cslug, companies_meta[cslug]["name"]))

    conn.executemany(
        """
        INSERT OR REPLACE INTO coding_problems (
            id, title, description_html, description_text, constraints_html, examples_html,
            difficulty, tags_json, companies_json, driver_code_json, test_cases_json, test_case_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        coding_rows,
    )
    conn.executemany(
        "INSERT INTO coding_fts (question_id, title, tags, companies, description_text) VALUES (?, ?, ?, ?, ?)",
        fts_rows,
    )
    conn.executemany(
        "INSERT OR IGNORE INTO coding_company_map (question_id, company_slug, company_name) VALUES (?, ?, ?)",
        ccm_rows,
    )
    conn.executemany(
        """
        INSERT OR REPLACE INTO company_prep_sets (id, company_slug, kind, external_id, title, item_ids_json, item_count)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        prep_sets,
    )

    for cslug, cm in companies_meta.items():
        coding_count = conn.execute(
            "SELECT COUNT(*) FROM coding_company_map WHERE company_slug = ?", (cslug,)
        ).fetchone()[0]
        cur_coding = sum(1 for s in prep_sets if s[1] == cslug and s[2] == "coding")
        cur_mcq = sum(1 for s in prep_sets if s[1] == cslug and s[2] == "mcq")
        conn.execute(
            """
            INSERT OR REPLACE INTO companies (
                slug, name, norm_key, description, about, is_curated,
                coding_count, curated_coding_sets_count, curated_mcq_sets_count
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                cm["slug"],
                cm["name"],
                cm["norm_key"],
                cm["description"],
                cm["about"],
                cm["is_curated"],
                coding_count,
                cur_coding,
                cur_mcq,
            ),
        )

    return {"coding": len(coding_rows), "companies": len(companies_meta), "company_prep_sets": len(prep_sets)}


def import_sql(conn: sqlite3.Connection, more_dir: Path) -> int:
    sql_dir = more_dir / "output" / "sql"
    if not sql_dir.is_dir():
        return 0

    db_sets_file = sql_dir / "database_sets.json"
    if db_sets_file.exists():
        raw = json.loads(db_sets_file.read_text(encoding="utf-8"))
        for ds in (raw.get("data") or []):
            conn.execute(
                "INSERT OR REPLACE INTO sql_database_sets (id, name, display_name) VALUES (?, ?, ?)",
                (
                    int(ds.get("queryDatabaseSetId") or 0),
                    ds.get("queryDatabaseSetName") or "",
                    ds.get("queryDatabaseSetVisibleName") or ds.get("queryDatabaseSetName") or "",
                ),
            )

    assign_titles_by_qid: Dict[int, List[str]] = {}
    assign_file = sql_dir / "assignments.jsonl"
    if assign_file.exists():
        with assign_file.open("r", encoding="utf-8") as fh:
            for line in fh:
                if not line.strip():
                    continue
                a = json.loads(line)
                atitle = strip_html(a.get("title") or "")
                for sq in (a.get("sqlQuestions") or []):
                    sqid = int(sq.get("sqlQuestionId") or 0)
                    if sqid and atitle:
                        lst = assign_titles_by_qid.setdefault(sqid, [])
                        if atitle not in lst:
                            lst.append(atitle)

    q_file = sql_dir / "sql_questions.jsonl"
    if not q_file.exists():
        return 0

    rows = []
    fts_rows = []
    with q_file.open("r", encoding="utf-8") as fh:
        for line in fh:
            if not line.strip():
                continue
            q = json.loads(line)
            qid = int(q.get("sqlQuestionId") or 0)
            if not qid:
                continue
            title = strip_html(q.get("questionTitle") or f"SQL Question {qid}")
            details = q.get("questionDetails") or ""
            tags = []
            for t in (q.get("sqlTags") or []):
                name = t.get("sqlTagName") if isinstance(t, dict) else str(t)
                if name and name.strip() and name.strip() not in tags:
                    tags.append(name.strip())
            assigns = assign_titles_by_qid.get(qid, [])
            db_raw = q.get("databaseTableName")
            if isinstance(db_raw, dict):
                db_name = str(db_raw.get("dataBaseSetVisibleName") or db_raw.get("dataBaseSetName") or "")
            else:
                db_name = str(db_raw or "")
            rows.append(
                (
                    qid,
                    title,
                    details,
                    db_name,
                    normalize_difficulty(q.get("difficultyLevel")),
                    json.dumps(tags, ensure_ascii=False),
                    json.dumps(assigns, ensure_ascii=False),
                )
            )
            fts_rows.append((qid, title, ", ".join(tags), details))

    conn.executemany(
        """
        INSERT OR REPLACE INTO sql_problems (
            id, title, details_text, database_name, difficulty, tags_json, assignment_titles_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        rows,
    )
    conn.executemany(
        "INSERT INTO sql_fts (sql_id, title, tags, details_text) VALUES (?, ?, ?, ?)",
        fts_rows,
    )
    return len(rows)


def main() -> None:
    parser = argparse.ArgumentParser(description="Build PlacementOps prep.db from scraped AlgoTutor directories")
    parser.add_argument("--scrape-dir", default="/home/rangandale/algotutor-scrape")
    parser.add_argument("--mcq-dir", default="/home/rangandale/algotutor-mcq-scrape")
    parser.add_argument("--company-dir", default="/home/rangandale/algotutor-company-scrape")
    parser.add_argument("--more-dir", default="/home/rangandale/algotutor-more-scrape")
    parser.add_argument("--out", default="/home/rangandale/placement-tracker/prep.db")
    args = parser.parse_args()

    out_path = Path(args.out).expanduser().resolve()
    tmp_path = out_path.with_suffix(".db.tmp")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    if tmp_path.exists():
        tmp_path.unlink()

    t0 = time.time()
    conn = sqlite3.connect(str(tmp_path))
    try:
        init_schema(conn)
        c_stats = import_assets_and_courses(conn, Path(args.scrape_dir))
        proj_count = import_projects(conn, Path(args.more_dir))
        m_stats = import_mcqs(conn, Path(args.mcq_dir), Path(args.more_dir), Path(args.company_dir))
        cc_stats = import_coding_and_companies(conn, Path(args.company_dir), Path(args.more_dir))
        sql_count = import_sql(conn, Path(args.more_dir))

        meta = {
            "schema_version": "1",
            "built_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "courses_count": str(c_stats["courses"]),
            "chapters_count": str(c_stats["chapters"]),
            "lessons_count": str(c_stats["lessons"]),
            "course_quizzes_count": str(c_stats["course_quizzes"]),
            "assets_count": str(c_stats["assets"]),
            "projects_count": str(proj_count),
            "mcqs_count": str(m_stats["mcqs"]),
            "mcq_assessments_count": str(m_stats["mcq_assessments"]),
            "coding_count": str(cc_stats["coding"]),
            "sql_count": str(sql_count),
            "companies_count": str(cc_stats["companies"]),
            "company_prep_sets_count": str(cc_stats["company_prep_sets"]),
        }
        conn.executemany("INSERT OR REPLACE INTO prep_meta (key, value) VALUES (?, ?)", list(meta.items()))
        conn.commit()
        conn.execute("ANALYZE")
        conn.execute("VACUUM")
    finally:
        conn.close()

    if out_path.exists():
        out_path.unlink()
    tmp_path.rename(out_path)
    elapsed = time.time() - t0
    size_mb = out_path.stat().st_size / (1024 * 1024)
    print(f"Built {out_path} ({size_mb:.1f} MB) in {elapsed:.1f}s")
    for k, v in meta.items():
        print(f"  {k}: {v}")


if __name__ == "__main__":
    main()
