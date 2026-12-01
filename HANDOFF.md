# HANDOFF — nlsql (text-to-SQL chatbot + Semantic Layer for PTIT `qldt`)

Snapshot date: 2026-11-12. Branch: `DungDQ` (main branch: `main`). **All work below is uncommitted** (see §6).

This file is a handoff for continuing the work in Claude Code CLI. Everything here was observed in the repo, the running
containers, or decided in the previous conversation. Where something is unknown it is marked as such.

---

## 1. Project overview and objectives

- **What it is:** a Vietnamese natural-language → SQL chatbot over the training-management data of Học viện Công nghệ
  Bưu chính Viễn thông (PTIT), domain `qldt` (a second domain `tcns` exists in config). Data lives in **ClickHouse**
  (`ACTIVE_DB=clickhouse`).
- **Approach:** a **Semantic Layer** (data dictionary maintained by admins in a web UI) and a **LangGraph** pipeline. The
  LLM fills a structured "phiếu" (query plan); **code** validates and corrects the plan, and where possible **compiles the SQL
  itself** ("nhánh B"), so the LLM does not write SQL.
- **Admin UI:** a customised fork of Wren AI's UI (`wren-ui/`, Next.js) with pages: Semantic Layer, Quy định nghiệp vụ
  (business rules), FAQ, and the chat with an explanation popup ("Vì sao ra kết quả này?").
- **Current goal:** a stable demo. Answers must be correct against the DB, and the fixes must be **generic** (they must
  work for all tables, not be prompt patches for one table).

---

## 2. Technical architecture and technology stack

### 2.1 Stack

- **Backend:** Python, FastAPI, uvicorn, SQLAlchemy 2 (async, asyncpg), Alembic, Pydantic v2 / pydantic-settings.
- **LLM orchestration:** LangChain, `langchain-openai`, LangGraph.
- **Models:**
  - LLM: `OPENAI_MODEL=gpt-4o-mini` (router, schema, answer, chart, knowledge) and `SQL_GEN_MODEL=gpt-4o-mini`.
  - Embeddings: `text-embedding-3-small` (1536 dims).
- **SQL tooling:** `sqlglot==25.24.0` (parsing and qualifying) and `clickhouse-sqlalchemy`.
- **Vector DB:** Qdrant. Collections known to be used:
  - `knowledge_collection`: text business rules;
  - `metric_collection_qldt`: metric embeddings;
  - schema / few-shot collections, built by `scripts/index_*.py`.
- **Internal DB:** Postgres (dictionary, rules, FAQ, chat history).
- **Cache:** Redis.
- **Frontend:** `wren-ui/` (Next.js, React, antd 4-style API (`visible=` on Modal), TypeScript).

### 2.2 Running services (docker, on this host)

| Container | Port (host) | Notes |
|---|---|---|
| `nlsql_app` | 8388 | Mounts the repo at `/app`. `APP_ENV=development`, so it runs `uvicorn --reload`: **editing a .py file reloads the app.** |
| `nlsql_wren_ui` | 3003 → 3000 | Mounts `wren-ui/` at `/app`, runs `yarn dev` (hot reload). |
| `nlsql_postgres` | 8389 → 5432 | Internal DB. |
| `nlsql_qdrant` | 63332 → 6333 | The project's own Qdrant. |
| `nlsql_redis` | 6379 | |

The host also runs **other projects' Qdrant / uvicorn containers**. Do not touch them (§8).

### 2.3 LangGraph pipeline (`graph/builder.py`)

```
START → faq ─(hit)→ END
          └→ router → schema ∥ knowledge → retrieval_join
                                              → compile (branch B) ─┬→ sql_check
                                                                    └→ sql_gen (branch A, LLM) → sql_check
             sql_check ─(reject)→ inc_retry → sql_gen        (max retries)
             sql_check ─(ok)→ execute → data_check ─(issue)→ inc_data_retry → sql_gen
                                         data_check ─(ok)→ chart → answer → END
```

- `schema`, `sql_check` and `data_check` are wrapped with `with_fixes` (`utils/trace.py`). Every log line they emit that matches
  `_KEEP` (lines starting with `bỏ `, `đổi `, `suy `, `thêm `, `quét câu hỏi`, …) is collected into the popup's "fixes" list.
- **Steps inside `schema`** (`agents/schema_agent.py::_select_with_dictionary`):
  1. **Metric candidates** (`_metric_candidates`): lexical match plus 5 vector hits from Qdrant `metric_collection_qldt`, at most 8.
  2. **One LLM call** fills the plan (`DictSelection`: tables, metric, values, rule, group_by, order, top_n). On errors, one retry.
  3. **Code checks** (`_check_selection`, `_reconcile_scan`, `_check_shape`, `_drop_unasked_rule`, `_unasked_sibling_base`,
     ambiguity handling, …).
  4. **Time phrases** (`_apply_timeframe`, NEW): see §5.
  5. **Subject + default filters + drop extra tables** (`Dictionary.subject_defaults`, NEW): see §5.
  6. **Bridge tables** (`d.bridge`).
- **Branch B** (`semantic/compile.py::compile_plan`, `agents/compile_agent.py`) uses one generic template:
  `SELECT [group], [metric expr] FROM fact JOIN (many→one only) WHERE metric defaults AND values GROUP BY … ORDER BY … LIMIT n WITH TIES`.
  It falls back to the LLM (branch A) when:
  - there is no metric;
  - there is a rule;
  - a table is unreachable many→one;
  - the engine is not ClickHouse.

  Config: `semantic_compile_enabled` (env `SEMANTIC_COMPILE_ENABLED`, default true).

### 2.4 Plan (`state["semantic_plan"]`) fields

- **Query parts:** `tables`, `metric`, `values`, `invalid_values`, `rule`, `rule_mode`, `group_by`, `order`, `top_n`, `bridges`.
- **Metadata:** `metric_candidates`, `reason`, `warnings`.
- **New fields:**
  - `subject`: label of the chosen subject area;
  - `subject_released`: reasons the default filter was released;
  - `time_note`: a note when the table has no period column.
- **Each item in `values`:** `{phrase, table, column, value, match?, any_order?, source?}`.
  - `source` is one of:
    - `"question"` (default): from the user's words;
    - `"default"`: a subject default; also carries `filter` and `subject`;
    - `"time"`: a relative time phrase; also carries `time_note`.

### 2.5 Semantic-layer storage (Postgres)

| Table | Model | Content |
|---|---|---|
| `dataset_dictionary` | `api/models/data_dictionary.py` | One row per declared table: display name, synonyms, grain, `time_column`, **`period_table`, `period_column`, `period_kind` (NEW)**, plus JSONB `filters` and `metrics`. |
| `column_dictionary` | same | One row per column: role (key/label/measure/dimension/time/attribute), synonyms, `value_aliases`, PII flag, enum, … |
| `relationship_contract` | same | Relationships with a candidate → approved → revoked lifecycle, verified on the data. |
| `expert_rule` | `api/models/expert_rule.py` | Conditional rules with thresholds ("Quy tắc có điều kiện"). |
| `subject_area` | `api/models/subject_area.py` (**NEW**) | Subject areas and default filters. |
| `QuyDinhNghiepVu` | `api/models/business_rule.py` | Text business rules, indexed to Qdrant `knowledge_collection`. |
| FAQ | `api/models/faq.py` | |

The dictionary is loaded by `semantic/dictionary.py::load_dictionary(domain)`:
- it caches for 120 s in `_cache`;
- the save endpoints clear `semantic.dictionary._cache[domain]`;
- on load it also reads label aliases (real names from the DB) and the **semester calendar** (`semantic/timeframe.py`).

**Declared tables (11):** SinhVien, DiemHocPhan, KqhtHocKy, KqhtTichLuy, HocPhan, LopHanhChinh, LopHanhChinhSinhVien,
KhoaNganh, HocKy, Nganh, TrinhDoDaoTao.

**Metrics per table** (from the API on 2026-11-11):

| Table | Metrics |
|---|---|
| SinhVien | 22 |
| DiemHocPhan | 14 |
| KqhtHocKy | 8 |
| KqhtTichLuy | 10 |
| HocPhan | 5 |
| LopHanhChinh | 4 |
| LopHanhChinhSinhVien | 4 |
| KhoaNganh | 6 |
| HocKy | 3 |
| Nganh | 5 |
| TrinhDoDaoTao | 1 |

There are about 40 text rules.

---

## 3. Important files and folders

| Path | Responsibility |
|---|---|
| `main.py` | FastAPI app, router registration (includes `subject_areas_router`). |
| `config.py` | Settings. Includes `SEMANTIC_CALENDARS` (NEW), `TABLE_RULES`, `semantic_*` flags, model names, ports. |
| `.env` | Runtime env. Holds secrets: do not print. Notable flags: `SEMANTIC_DICTIONARY_ENABLED=true`, `ACTIVE_DB=clickhouse`. |
| `graph/builder.py`, `graph/state.py` | Pipeline wiring and state (`sql_source`, `fixes`, `semantic_plan`, …). |
| `agents/faq_agent.py` | FAQ hit check. |
| `agents/router_agent.py` + `prompts/router.py` | Intent and domain; rewrites follow-ups into a standalone question. |
| `agents/schema_agent.py` + `prompts/schema_select.py` | Builds and validates the plan (core logic, ~1.3k lines). Includes `_apply_timeframe`, `_surface`, subject step. |
| `agents/knowledge_agent.py` | Retrieves text rules. |
| `agents/compile_agent.py`, `semantic/compile.py` | Branch B: plan → SQL. |
| `agents/sql_gen_agent.py` + `prompts/sql_gen.py` | Branch A: LLM writes SQL (`RETRY_HINT` includes `{previous_sql}`). |
| `agents/sql_check_agent.py`, `semantic/lint.py`, `semantic/ranking.py` | Lint and EXPLAIN. Auto-fixes: GROUP BY, unused JOIN removal, `WITH TIES`, all-ones probe → rewrite top entity. |
| `agents/executor_agent.py` | Runs the SQL. |
| `agents/data_check_agent.py` | Result sanity: 0 rows + person name → `any_order` retry; all-ones issue. |
| `agents/chart_agent.py` | Chart config. |
| `agents/answer_agent.py` + `prompts/answer.py` | Final answer. Adds the scope note (`_scope_note`), interpretation lines (`_interpretation`), metric labels instead of column names, and the distinct-entity note. |
| `semantic/dictionary.py` | Dictionary model and loader, plus the main helpers: `scan`, `alias_lookup`, `render`, `render_plan`, `metric_ambiguity`, `default_conditions`, `entity_columns`, `subject_for`, `subject_defaults`, `_tone_clash` (NEW). |
| `semantic/metric_index.py` | Qdrant metric index (`sync`, `search`), hash-diff upserts. |
| `semantic/timeframe.py` (NEW) | Semester calendar, relative time phrases → values. |
| `utils/dictionary_queries.py` | Safe DB helpers (`run`, `ident`, `build_condition`, `count_where`, …). |
| `utils/explain.py` | Builds the explanation popup payload (`_plan_section`, `_summary`). |
| `utils/trace.py` | `with_fixes` log collector for the popup. |
| `utils/text_norm.py` | `normalize` (strip accents, lowercase). |
| `api/routers/data_dictionary.py` | `/api/v1/dictionary/{domain}/tables[/{table}]` GET/PUT, column stats/values, test-filter/metric, grain profile, relationships verify/approve/revoke. Includes `_check_period` (NEW). |
| `api/routers/expert_rules.py` | `/api/v1/expert-rules`. |
| `api/routers/subject_areas.py` (NEW) | `/api/v1/subject-areas` (`GET` list, `GET /options`, `POST`, `PUT /{id}`, `DELETE /{id}`), `?domain=qldt`. |
| `api/routers/knowledge.py` | `/api/v1/knowledge` CRUD (updates Qdrant on PUT), `/knowledge/reindex`, `/knowledge/index-status`. |
| `api/routers/chat.py` | `/api/v1/chat`. Builds `node_counts` and `fix_log` for the explanation. |
| `db/migrations/versions/` | Alembic. New: `f7a3d9c1b5e2_add_subject_area.py`, `a8e4c2f6d1b9_add_dataset_period.py` (both skip if the table or columns already exist). |
| `wren-ui/src/pages/semantic-layer.tsx` | Semantic Layer page. Tabs: Thông tin chung / Cột / Thời gian và grain / Quan hệ / Điều kiện lọc / Chỉ tiêu. |
| `wren-ui/src/components/pages/semanticLayer/*` | Tabs. `GrainTab.tsx` has the new "Cột kỳ / năm" selector. `api.ts` holds the `DatasetDict` type. |
| `wren-ui/src/pages/business-rules.tsx` | Quy định nghiệp vụ page. Tabs: Quy định chữ / Quy tắc có điều kiện / **Chủ đề (NEW)**. |
| `wren-ui/src/components/pages/knowledgeBase/SubjectAreasTab.tsx` (NEW), `ExpertRulesTab.tsx` | |
| `wren-ui/src/components/chat/AnswerExplanation.tsx` | Explanation popup. The summary shows Chủ đề, filters with source (default / time), path (branch A/B), fixes, and LLM calls. |
| `wren-ui/src/utils/listTable.tsx` | `usePager` pagination used by all list tables. |
| `docs/md/LUONG_HIEN_TAI.md` | **Current-flow document** (Vietnamese). §4.1 metric candidates, §4.2 subjects / defaults, §4.3 time, §8 branch B. Keep it updated. |
| `scripts/` | Indexing scripts (`index_knowledge.py`, `index_schema.py`, `index_few_shot.py`, …) and `run_benchmark_semantic.py`. |

**Test and helper scripts used in the last session (NOT in the repo).** They live in the session scratchpad
`/tmp/claude-1009/-home-ubuntu-Desktop-quangnm-nlsql/314fd0a9-8606-4c9c-99bb-f4ae900bb3c1/scratchpad/` and may be deleted:
- `run_subj.py`: runs questions through `/api/v1/chat` and prints the subject, filters, path and fixes; masks names and phones.
- `metric_recall.py`: 43 gold questions for metric recall.
- `seed_subjects.py`: seeds the 5 subjects.
- `fill_period.py`: fills the period columns.
- `clean_now.py`: removes hard-coded "năm nay" text.
- `fill_full.py`, `fill_more2.py`: filled the dictionary.

Copy them into `scripts/` if they should be kept.

---

## 4. Requirements and decisions

### 4.1 User principles

1. **Generic fixes, not prompt patches.** The user's words: "cứ sửa prompt như này thì lại ảnh hưởng đến mấy bảng khác". Every
   rule must work for any table. Prefer declaring things in the Semantic Layer (data) over code, and code over prompt text.
2. **Nothing hard-coded that goes stale.** For example, "năm nay = 2025" must not be written anywhere; it is computed from the DB.
3. Explanations to the user should be in **Vietnamese, simple, with concrete examples**. The user found abstract
   explanations hard to follow.

### 4.2 Design decisions already made

- **Branch B (luồng B):** code compiles the plan into SQL with **one** generic template. The metric choice is the critical
  extraction.
- **Metric retrieval:** lexical plus 5 vector hits, at most 8 candidates. Embedding text = label | synonyms | description |
  table (no SQL formula). Approved.
- **Popup summary:** shows tables, metric, dimensions, path (A or B), fixes and LLM calls. Approved and done.
- **STEM** is declared as `value_aliases` on `Nganh.ma` (16 codes) plus a column description. Done.
- **maChuyenNganh:** handled with aliases ("chuyên ngành …" → 22 codes), not with a new relationship. None of the
  13 relationship candidates were approved (no data, redundant, or would create shortcut paths).
- **Subject areas + default filter, Looker/Cube `conditionally_filter … unless` style.** Declared in the Quy định nghiệp vụ
  → Chủ đề tab.
  - Subject choice:
    - with a metric: the subject whose base table holds the metric (computed **after** the LLM's choice, so nothing is guessed);
    - for listings: the subject whose base table is in the plan and that covers all plan tables; ties are broken by the tables
      that are actually filtered or grouped.
  - **Choosing the subject before the LLM (restricting tables) was deliberately NOT done.** Candidates span 3 subjects, so a
    wrong guess would hide the needed table. Revisit when many more tables are declared.
  - **Default "đang học" on subject Hồ sơ sinh viên was chosen provisionally by Claude**, because the user did not pick
    between "đang học" and "tất cả". It is editable in the UI. **Confirm with the user.**
- **Time layer:**
  - "Now" = the semester with `HocKy.kyHienTai = 1`, taken from the DB, not the calendar date. This was Claude's
    recommendation; the user said "làm đi" after it was explained. With this choice, "năm nay" = 2025 (năm học 2025–2026).
  - Each table declares **one** period column (it may be on a many→one joined table) of kind `year` or `semester`.
  - Metrics inherit their table's period column; there is no per-metric configuration.
  - The fallback when no semester is flagged: the latest semester that started before today.
- **Earlier constraints and decisions:**
  - PII protection is off for now (`semantic_pii_protection=False`). The user's words: "t sẽ làm sau".
  - Do not write to other projects' Qdrant. The project's own `nlsql_qdrant` `metric_collection_qldt` is approved.

### 4.3 Pending decisions (ask the user)

- Confirm the default "đang học" for Hồ sơ sinh viên, and the exempt-metric list:
  `so_sv_toan_bo, so_sv_nhap_hoc, diem_trung_tuyen_tb, diem_trung_tuyen_cao_nhat, diem_trung_tuyen_thap_nhat,
  so_sv_xet_tuyen_thang`.
- **Rule 1** (proposed): an institution name ("Học viện…", "PTIT", "toàn trường") never generates a filter.
- **Rule 2** (proposed): an undefined concept or an ungrounded code list → ask the user back.
- How to fix "ngành công nghệ phần mềm" → 0 (§7).
- Scope of "cntt": the standard program only, or also UDU/CLC/LK.
- STEM list additions (Đa phương tiện, Fintech).
- Default for "trình độ đại học".
- Whether and when to commit.

---

## 5. Features implemented

### Before the last session (summary)

- Pagination on all list tables (`usePager`).
- Flow redrawn as an artifact and in `docs/md/LUONG_HIEN_TAI.md`.
- Branch B compile, the metric index, the popup summary, and the STEM aliases.
- Dictionary fill: 81+ metrics, 10 new text rules (40 in total), aliases.
- **Code-check rules (all generic):**
  - value grounding: free text must come from the user's words, known labels, or be a placeholder;
  - drop phrases that are a table name or only filler words;
  - an alias switches the column only when it covers the whole phrase;
  - the reconcile scan;
  - `_check_shape` (evidence words for group / order, entity key + label);
  - `_shape_from_question`, `_infer_metric`, `_drop_unasked_rule`, `_unasked_sibling_base`;
  - ambiguity: the shared span must contain an aggregate word.
- **Lint:**
  - IN / GROUP BY on the same column;
  - unused JOIN (auto-removed);
  - GROUP BY plus a conditional aggregate on the same column;
  - auto-add missing GROUP BY columns;
  - `WITH TIES` for ranking;
  - all-ones probe;
  - `strip_ties` before sqlglot.
- **Answer:**
  - the scope note is computed from the plan ("toàn Học viện" when there are no filters);
  - metric labels replace technical column names;
  - a distinct-entity count note.

### Last session (2026-11-11), all verified by running

1. **Subject areas (Chủ đề).**
   - New table, API and UI tab. 5 subjects seeded:

     | Subject | Base tables | Default |
     |---|---|---|
     | Hồ sơ sinh viên | SinhVien | `sv_dang_hoc` |
     | Điểm học phần | DiemHocPhan | — |
     | Kết quả học tập | KqhtHocKy, KqhtTichLuy | — |
     | Lớp hành chính | LopHanhChinh, LopHanhChinhSinhVien | — |
     | Danh mục đào tạo | Nganh, KhoaNganh, HocPhan, HocKy, TrinhDoDaoTao | — |

   - The default is **released** when:
     - the question has a release word: "toàn bộ", "tất cả", "từ trước đến nay", "mọi trạng thái";
     - the metric is exempt;
     - the plan already talks about the column (filter or group on `trangThaiHoc`, or the metric itself filters or computes on it);
     - the question looks up a specific entity (a value on the key or label of the base table).
   - On metric questions, tables outside the subject that are not referenced are dropped.
   - API validation:
     - tables must be declared;
     - a table can be the base table of only one subject;
     - a default must be a builder filter with `=` / `IN`;
     - exempt metrics must belong to the base tables.
2. **Time layer.**
   - `semantic/timeframe.py`, `config.SEMANTIC_CALENDARS`, and new `dataset_dictionary` columns `period_table`, `period_column`,
     `period_kind`.
   - UI selector "Cột kỳ / năm" plus "Loại" in the Thời gian và grain tab. It lists columns of this table and of referenced
     tables, and auto-guesses the kind.
   - Period columns filled:

     | Table | Period column | Kind |
     |---|---|---|
     | SinhVien | `KhoaNganh.namBatDau` (`SinhVien.namNhapHoc` is NULL for ~40k rows) | year |
     | KhoaNganh | `namBatDau` | year |
     | HocKy | `namBatDau` | year |
     | KqhtHocKy | `maHocKy` | semester |
     | DiemHocPhan | `maHocKyKeHoach` (`maHocKyDat` is empty when failed) | semester |

   - Phrases: năm nay / năm học này / năm học hiện tại, năm ngoái / năm trước / năm học trước, kỳ này / học kỳ này / kỳ hiện
     tại, kỳ trước / học kỳ trước / kỳ vừa rồi.
   - Translation:
     - year kind: năm nay → 2025, năm ngoái → 2024;
     - semester kind: kỳ này → 20252, kỳ trước → the previous **main** semester (20251), năm nay → 20251–20253.
   - Two phrases, or a phrase plus an explicit semester → filter both and GROUP BY the period column. An explicit `HocKy.ma`
     value is moved onto the table's period column.
   - LLM-guessed values for the time phrase are dropped. These are values whose phrase overlaps the time phrase, or digit-free
     values on the period column or the calendar table.
   - A table without a period → `plan.time_note`, and the answer says the figure is not split by time.
   - Answer and popup show "năm nay được hiểu là … (mốc hiện tại là …)".
   - Removed hard-coded "năm nay" data:
     - the aliases "năm nay / năm học này / năm học hiện tại" on `HocKy.ma` 20251–20253;
     - a sentence in the `DiemHocPhan.maHocKyKeHoach` description;
     - the `gpa_hoc_ky` description;
     - text rules "Năm nay, năm học này…" and "Sinh viên năm nhất…", rewritten to relative wording.
   - Added synonyms to `so_sv_nhap_hoc`: "sinh viên mới nhập học", "mới nhập học", "tân sinh viên", "sinh viên nhập học".
3. **Scanner tone clash** (`semantic/dictionary.py::_tone_clash`).
   - If the user typed a word with diacritics and the alias (declared with diacritics) has the same letters but a different
     tone, it is not a match. Example: "sinh viên năm nay" ≠ alias "sinh viên nam".
   - Text typed without accents still matches.
4. **Answer interpretation fix.**
   - `_interpretation` now looks up a label only when the column is the table's own entity key (`d.entity_columns`).
   - It previously looked up `SinhVien`'s label for FK columns such as `maChuyenNganh`, and the LLM wrote "phạm vi các tỉnh
     Thanh Hóa, Hà Tĩnh…".
5. `_entity_columns` in `schema_agent` now delegates to `Dictionary.entity_columns`.
6. Docs: `docs/md/LUONG_HIEN_TAI.md` §4.2 and §4.3 added.

---

## 6. Current development progress / state

- **Git:** a large amount of uncommitted work, both modified and untracked files (agents, semantic/, api routers, models,
  migrations, wren-ui components, docs).
  - Git needs the safe-directory flag: `git -c safe.directory=/home/ubuntu/Desktop/quangnm/nlsql status`.
  - Nothing has been committed. The user must be asked before committing.
- **Alembic:** `alembic current` reports `a3c9e5f1d2b7`, but the chain goes
  `… → d4a1f7c2e9b3 → e5b2c8d1f4a6 → f7a3d9c1b5e2 → a8e4c2f6d1b9`.
  - In development, the tables were created by `create_all` / manual DDL: `subject_area` via `create_all`, and the period
    columns via `ALTER TABLE … ADD COLUMN IF NOT EXISTS`.
  - The two new migrations skip if the objects exist.
  - Check `d4a1f7c2e9b3` / `e5b2c8d1f4a6` before running `alembic upgrade head` on a DB that already has the tables:
    `e5b2c8d1f4a6` skips if the table exists; `d4a1f7c2e9b3` was not checked.
- **Data written through the API** (lives in the internal Postgres, not in git): subjects, period columns, alias and
  description clean-up, text-rule edits, synonyms.

### Verified answers (expected values; use them as the regression set)

| Question | Expected |
|---|---|
| học viện có bao nhiêu ngành | 17 |
| tỉ lệ sinh viên nam và nữ | 73.17 / 26.83 (đang học, by default) |
| tỉ lệ nam nữ của toàn bộ sinh viên | 70.52 / 29.48 |
| ngành cntt udu có bao nhiêu nam và nữ khóa d23 | 150 / 21 (đang học); all statuses 162 / 21 |
| tỉ lệ thôi học của khóa d23 cntt udu | 4.92% |
| ngành nào có nhiều sinh viên thôi học nhất | CNTT (7480201), 284 |
| có bao nhiêu sinh viên đang nợ tín chỉ | 12,981 |
| sinh viên B23DCCC036 trượt bao nhiêu môn | 7 |
| sinh viên cntt udu trượt nhiều nhất ngành khóa d23 là ai | B23DCCC036, 7 |
| bao nhiêu sinh viên chuyên ngành công nghệ phần mềm | 1,524 |
| tuổi trung bình của sinh viên | 22.2 |
| số sinh viên là đoàn viên | 8,271 (đang học) |
| danh sách sinh viên nữ ngành cntt khóa d23 | 100 rows (đang học) |
| có bao nhiêu sinh viên xét tuyển thẳng | 309 (now exempt from the default; **not re-run after the exemption**; was 305 with đang học) |
| Có bao nhiêu sinh viên mới nhập học trong năm nay? | 9,344 (khoá 2025, all statuses) |
| năm ngoái có bao nhiêu lượt trượt môn | 11,566 (semesters 20241–20243) |
| điểm trung bình học kỳ của sinh viên năm nay | 2.73 |
| số sinh viên nợ tín chỉ trong kỳ này so với kỳ trước | 298 (20252) / 10,795 (20251); currently answers 10,794, see §7 |
| Có bao nhiêu sinh viên đang theo học các ngành STEM tại Học viện … | 20,425 expected; **currently 17,067 (wrong)**, see §7 |

---

## 7. Bugs, unresolved issues, unfinished tasks

1. **Rule overlapping a metric.**
   - Example: "số sinh viên nợ tín chỉ trong kỳ này so với kỳ trước". The LLM attaches rule `no_tin_chi`, which is cumulative
     (`KqhtTichLuy.tongSoTinChiNo > 0`), on top of metric `so_sv_no_tin_chi_hoc_ky`.
   - Effects: the question goes to branch A, is blocked twice, and returns 10,794 instead of 10,795.
   - Proposed generic fix: drop the rule when the span its words matched in the question is inside the span the metric
     matched. Not implemented.
2. **"ngành công nghệ phần mềm" → 0.**
   - `Nganh` has a row with `ma` CNPM / CNPMUDU named "Công nghệ phần mềm" (a label alias). Students never have
     `maNganh` = CNPM; CNPM is a `maChuyenNganh`.
   - Two options, both need a user decision:
     - (a) mark those Nganh rows or aliases as specialisations;
     - (b) a generic rule: a code that exists in the dimension but has no rows in the fact → try the equivalent column
       (`maChuyenNganh`).
3. **"cho xin số điện thoại của nam hoàng sinh viên cntt udu d23".**
   - The LLM sometimes reads "nam" as gender and drops "hoàng", so it returns 162 phone numbers of all male students. This
     behaviour is intermittent.
   - Earlier fixes exist: the full-cover alias rule and the `any_order` retry. A grounding check for uncovered name words is
     not done.
4. **STEM question** returns 17,067 instead of 20,425, because "Học viện Công nghệ Bưu chính Viễn thông" is turned into a
   fabricated `maCSDT = CSHN` filter. Needs rule 1 (pending approval).
5. **"Sinh viên năm nhất / năm hai…"** is not translated by code yet. The text rule is now relative ("năm nhất = khoá N";
   N = start year of the current semester), but the LLM must compute it. Should be added to `semantic/timeframe.py`.
6. **Listing ambiguity:** plan tables `LopHanhChinh` + `SinhVien` → both Hồ sơ sinh viên and Lớp hành chính cover them →
   no subject → no default applied.
7. **Data facts to keep in mind:**
   - `KqhtHocKy` has only 299 rows for 20252, so "kỳ này" figures are small.
   - `LopHanhChinhSinhVien.maHocKy` is mostly 20252 or NULL (a snapshot), so it has no period column.
8. **UI not visually verified:** the new Chủ đề tab and the "Cột kỳ / năm" selector. Playwright's browser is missing for
   this user (`~/.cache/ms-playwright` is absent). Only the type-check and an HTTP 200 on `/business-rules` were verified.
9. A pre-existing TypeScript error, not ours: `src/components/settings/index.tsx(66,11)`.
10. **Improvements proposed from the comparison with Looker / Cube / dbt MetricFlow / Snowflake semantic views / Wren MDL**
    (not started):
    - typed ratio / derived / cumulative metrics (numerator / denominator) instead of RAW SQL;
    - a "verified queries" tab that is also an automated regression suite;
    - hierarchies (khoa → ngành → chuyên ngành → lớp; năm học → học kỳ) for drill-down;
    - metric format / units;
    - YAML export / import and change history;
    - a fan-out guard (symmetric-aggregate style) on branch A;
    - choosing the subject before the LLM once there are many tables;
    - access policies (later).
11. **Earlier optional offers, not done:**
    - a listing template for branch B;
    - an automated test suite;
    - splitting compound questions;
    - friendlier fix messages in the popup.

---

## 8. Constraints and coding conventions

### Hard constraints from the user

- Do not use `sudo` or modify other people's files or containers. Repo files are owned by several users
  (`dung`, `tuananh`, `ubuntu`).
- Ask before writing to any **shared** Qdrant. Only `nlsql_qdrant` / `metric_collection_qldt` is pre-approved.
- **Mask PII** (student names, phone numbers) in anything you output or log in reports.
- Do not change code unless asked. **Propose big changes first** and wait for approval.
- Run LLM-calling tests only with permission. Small test runs (a handful of questions) are accepted.
- Do not circumvent classifier or permission blocks.
- **Do not commit** unless asked. Work stays on branch `DungDQ`.
- `utils/ascendant-nova-478100-q0-a825170022ba.json` (gitignored) and `.env` contain credentials. Never print or share them.

### Conventions observed in the code

- Code comments and log messages are in **Vietnamese**. Comments explain *why*, usually citing the concrete failing
  question that motivated the rule.
- Fixes in `schema` / `sql_check` / `data_check` log with prefixes like `bỏ …`, `đổi …`, `thêm …` so they show in the
  popup (`utils/trace.py::_KEEP`).
- Rules must be generic, driven by dictionary metadata: column roles, aliases, metric `default_filters`, subjects,
  period columns. Avoid table-specific branches in code.
- API save endpoints must invalidate `semantic.dictionary._cache[domain]`.
- New Postgres tables: a model in `api/models/`, a schema in `api/schemas/`, a router in `api/routers/`, registration in
  `main.py`, and an idempotent Alembic migration (skip if it exists).
- The UI uses antd components, the `usePager` / `withStt` / `STT_COLUMN` / `listScroll` helpers, and a fetch wrapper with
  Vietnamese error details.

### Useful commands

```bash
# Python import check (the app reloads automatically on save)
docker exec nlsql_app python -c "import agents.schema_agent; print('ok')"

# Run a one-off async snippet against the dictionary / DB inside the app container
docker exec nlsql_app python -c "
import asyncio
from semantic.dictionary import load_dictionary
async def go():
    d = await load_dictionary('qldt'); print(len(d.tables), [s['label'] for s in d.subjects], d.calendar.current.code)
asyncio.run(go())"

# Type-check the UI (host `npx tsc` does not work; run it inside the container)
docker exec nlsql_wren_ui sh -c 'cd /app && npx tsc --noEmit -p . 2>&1 | grep "error TS"'

# Ask a question (response includes explanation.summary: subject, values with source, path, fixes)
curl -s -X POST http://localhost:8388/api/v1/chat -H 'Content-Type: application/json' \
  -d '{"query": "tỉ lệ sinh viên nam và nữ", "session_id": "test-1", "num_recommend": 0}'

# Read / update dictionary metadata
curl -s http://localhost:8388/api/v1/dictionary/qldt/tables/SinhVien
curl -s 'http://localhost:8388/api/v1/subject-areas?domain=qldt'

# App logs (plan line: "[SchemaAgent] chọn (từ điển): …")
docker logs nlsql_app --since 10m 2>&1 | grep -E "SchemaAgent\] (chọn|bỏ|thêm|đổi)"

# Git (safe.directory needed)
git -c safe.directory=/home/ubuntu/Desktop/quangnm/nlsql status --short
```

UI: `http://localhost:3003`. Pages: `/semantic-layer`, `/business-rules` (tab Chủ đề), `/faq`, and the chat home.

---

## 9. Exact next steps

1. **Ask the user** whether to commit the current work on `DungDQ`, and confirm the pending decisions in §4.3. The most
   important is the default "đang học"; then rules 1 and 2.
2. **Fix the rule–metric overlap** (§7.1) in `agents/schema_agent.py`, next to `_drop_unasked_rule` / `_drop_redundant_rule`.
   - Rule: drop the rule when the question span its synonyms matched lies inside the span the chosen metric matched.
   - Verify: "số sinh viên nợ tín chỉ trong kỳ này so với kỳ trước" should give 298 / 10,795 via branch B (`path: compiled`).
3. **Add cohort phrases** to `semantic/timeframe.py`: "sinh viên năm nhất / năm hai / năm ba / năm tư / năm cuối" →
   khoá = N, N−1, … on the table's year period column, where N = current semester's `namBatDau`.
   - Mind `_tone_clash` and the existing alias "sinh viên năm nhất" → `KqhtTichLuy.trinhDo`; the text rule says not to use
     `trinhDo`.
4. **Re-run the regression table** in §6 (small batches, with permission). In particular re-check "xét tuyển thẳng" (expect
   309 after the exemption).
5. **Visually check the new UI**: the Chủ đề tab and the "Cột kỳ / năm" selector. Install the Playwright browser for this
   user only if the user agrees (it is about a 150 MB download).
6. If approved:
   - implement rule 1 (institution name never becomes a filter) → STEM should return 20,425;
   - implement rule 2;
   - fix "ngành công nghệ phần mềm" using the option the user picks.
7. Turn the regression table into a stored, automated suite (the "verified queries" idea). Copy the useful scratchpad
   scripts (§3) into `scripts/` first.
8. Keep `docs/md/LUONG_HIEN_TAI.md` updated with every behaviour change.
