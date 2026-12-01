# Luồng đề xuất: đưa semantic layer vào pipeline nlsql

> Cập nhật: **2026-10-12**.
>
> Tài liệu liên quan:
> - [TRANG_THAI_HIEN_TAI.md](TRANG_THAI_HIEN_TAI.md) — luồng đang chạy, §9 các lỗi đã đo
> - [plan_semantic_layer.md](plan_semantic_layer.md) — định dạng file, vòng đời duyệt, giao diện. Tài liệu này **không** thay kế hoạch đó, chỉ chốt luồng và đề xuất đổi thứ tự triển khai
> - [NGHIEN_CUU_CAI_TIEN_THEO_TUNG_BUOC.md](NGHIEN_CUU_CAI_TIEN_THEO_TUNG_BUOC.md) — khảo sát nghiên cứu theo từng node
> - [architecture.md](architecture.md) — **đã lỗi thời**, mô tả luồng trước hai đợt refactor

## Mục lục

1. [Tóm tắt](#1-tóm-tắt)
2. [Luồng hiện tại](#2-luồng-hiện-tại)
3. [Luồng đề xuất](#3-luồng-đề-xuất)
4. [Semantic layer là một file, không phải một node](#4-semantic-layer-là-một-file-không-phải-một-node)
5. [Thay đổi ở từng node — mức A](#5-thay-đổi-ở-từng-node--mức-a)
6. [Nhánh compile — mức B](#6-nhánh-compile--mức-b)
7. [Số lượt gọi LLM](#7-số-lượt-gọi-llm)
8. [Thứ tự triển khai](#8-thứ-tự-triển-khai)
9. [Bằng chứng](#9-bằng-chứng)
10. [Rủi ro](#10-rủi-ro)

---

## 1. Tóm tắt

- Semantic layer **không phải một node** chen vào graph. Nó là một file định nghĩa (`config/semantic/<domain>.yml`) mà các node hiện có cùng đọc.
- `TABLE_RULES` trong `config.py` thực chất là semantic layer sơ khai viết bằng văn xuôi. Nó đã đưa benchmark từ 11/12 lên 12/12 ở Đợt 4. Semantic layer là bản có cấu trúc, có kiểm tra, mở rộng được và người nghiệp vụ sửa được của chính thứ đó.
- Làm theo hai mức:
  - **Mức A — grounding.** Định nghĩa đi vào chọn bảng, tra giá trị, prompt sinh SQL, kiểm tra SQL và câu trả lời. Không thêm lượt LLM nào.
  - **Mức B — compile.** Với câu khớp một chỉ tiêu đã duyệt, LLM chỉ chọn chỉ tiêu, chiều và bộ lọc; code ghép SQL. Chỉ làm cho 10–20 chỉ tiêu ổn định, sau khi mức A đã đo xong.
- **Việc phải làm trước tiên là mở rộng benchmark.** Bộ 12 câu đang đạt 12/12 nên không đo được bất kỳ cải tiến nào.

Ký hiệu dùng trong toàn tài liệu:

| Ký hiệu | Nghĩa |
|---|---|
| ★ | Mức A và các sửa nhỏ — làm trước |
| ◆ | Mức B — làm sau khi mức A đã đo |

---

## 2. Luồng hiện tại

Đối chiếu với [graph/builder.py](../../graph/builder.py) ở nhánh `DungDQ`.

```mermaid
flowchart TD
  Q["Câu hỏi + lịch sử"] --> FAQ["faq<br/>vector, ngưỡng 0.70"]
  FAQ -->|"khớp"| X1(("Kết thúc"))
  FAQ --> R["router · LLM<br/>intent + domain"]
  R -->|"mơ hồ, chào hỏi"| A0["trả lời ngay"]
  R --> S["schema · LLM<br/>vector + từ vựng + TABLE_RULES"]
  R --> K["knowledge<br/>vector top-5, ngưỡng 0.01"]
  S --> G["sql_gen · LLM<br/>plan rồi sql, 3 few-shot"]
  K --> G
  G --> C["sql_check<br/>regex + EXPLAIN"]
  C -->|"lỗi, ≤3"| G
  C --> E["execute<br/>cache Redis, LIMIT 1000"]
  E --> DC["data_check<br/>0 dòng / NULL"]
  DC -->|"≤1"| G
  DC --> CH["chart · luật"]
  CH --> AN["answer · LLM<br/>10 dòng preview"]
  AN --> X2(("Kết thúc"))
```

Ba điều cần biết về luồng hiện tại:

- **Một câu hỏi dữ liệu tốn 4 lượt LLM**, không phải 3 như các tài liệu trước ghi: router, bước chọn bảng trong `schema` ([schema_agent.py:223](../../agents/schema_agent.py#L223)), `sql_gen` và `answer`. Bước chọn bảng bằng LLM được thêm ở Đợt 4, sau lần đo "3 lượt".
- **Tri thức nghiệp vụ nằm rải rác ở bốn nơi:** `TABLE_RULES` ([config.py:156](../../config.py#L156)), bảng `QuyDinhNghiepVu` đồng bộ sang `knowledge_collection`, 10 few-shot, và tên tiếng Việt trong `QLDT_FINAL.xlsx`.
- **`TABLE_RULES` được đọc ở ba chỗ, mỗi chỗ một kiểu:** ép bảng có rule vào danh sách ứng viên ([schema_agent.py:198](../../agents/schema_agent.py#L198)), đưa toàn bộ rule vào prompt chọn bảng ([schema_agent.py:224](../../agents/schema_agent.py#L224)), và gắn nhãn "Quy tắc (BẮT BUỘC)" vào schema cho `sql_gen` ([schema_format.py:49](../../utils/schema_format.py#L49)).

---

## 3. Luồng đề xuất

Ô xanh là node có thay đổi ở mức A. Ô tím viền đứt là node mới của mức B. Ô trắng giữ nguyên.

```mermaid
flowchart TD
  Q["Câu hỏi + lịch sử"] --> FAQ["faq"]
  FAQ -->|"khớp FAQ"| X1(("Kết thúc"))
  FAQ --> R["router · LLM<br/>intent + domain<br/>★ standalone_query<br/>◆ answer_shape"]
  R -->|"mơ hồ, chào hỏi"| A0["trả lời ngay"]
  R --> SM["◆ semantic_match · không LLM<br/>dò alias trong YAML + vector"]

  subgraph BB["Nhánh B — SQL ghép từ định nghĩa đã duyệt"]
    MP["◆ metric_plan · LLM<br/>chỉ chọn trong enum:<br/>chỉ tiêu · chiều · bộ lọc"]
    CP["◆ compile<br/>ghép SQL từ YAML, không LLM"]
    CB["◆ sql_check<br/>EXPLAIN 1 lần"]
  end

  subgraph BA["Nhánh A — LLM tự viết SQL"]
    NA(("vào nhánh A"))
    S["schema · LLM<br/>★ alias → bảng<br/>★ tra giá trị lọc"]
    K["knowledge<br/>★ ngưỡng thật"]
    G["sql_gen · LLM<br/>★ định nghĩa đã duyệt"]
    C["sql_check<br/>EXPLAIN<br/>★ lint: enum, JOIN, PII"]
  end

  SM -->|"có chỉ tiêu khớp alias<br/>VÀ cần con số"| MP
  SM -->|"còn lại"| NA
  MP -->|"chọn được + qua chốt chặn"| CP
  MP -->|"NONE / chốt chặn fail"| NA
  CP --> CB
  CB -->|"lỗi: định nghĩa hỏng"| NA

  NA --> S
  NA --> K
  S --> G
  K --> G
  G --> C
  C -->|"lỗi, ≤3, ★ kèm SQL cũ"| G

  C --> E["execute"]
  CB --> E
  E --> DC["data_check<br/>★ thăm dò từng điều kiện"]
  DC -->|"chỉ nhánh A: 0 dòng / lỗi, ≤1"| G
  DC --> CH["chart"]
  CH --> AN["answer · LLM<br/>★ nêu điều kiện + giả định<br/>◆ nhãn Chỉ tiêu đã duyệt"]
  AN --> X2(("Kết thúc"))

  classDef a fill:#e6f4ea,stroke:#1e8e3e,color:#000
  classDef b fill:#f3e8fd,stroke:#8e24aa,stroke-dasharray:5 3,color:#000
  class R,S,K,G,C,DC,AN a
  class SM,MP,CP,CB b
```

Bản ASCII cho chỗ không hiển thị được mermaid:

```
 Câu hỏi + lịch sử
                │
                ▼
 ┌─────────────────────────────┐
 │ faq                         │──── khớp FAQ ────► END
 └──────────────┬──────────────┘
                ▼
 ┌─────────────────────────────┐
 │ router                [LLM] │──── mơ hồ, chào hỏi ──► trả lời ngay
 │ intent + domain             │
 │ ★ standalone_query          │
 │ ◆ answer_shape              │
 └──────────────┬──────────────┘
                ▼
 ┌─────────────────────────────┐   chỉ tiêu (alias)
 │ ◆ semantic_match   (no LLM) │──── + con số ─────┐
 └──────────────┬──────────────┘                   ▼
                │ còn lại           ┌─────────────────────────────┐
                │                   │ ◆ metric_plan         [LLM] │
                │◄── NONE / fail ───│ chỉ chọn trong enum:        │
                │                   │ chỉ tiêu · chiều · bộ lọc   │
                │                   └──────────────┬──────────────┘
        ┌───────┴────────┐                         │
        ▼                ▼                         ▼
 ┌──────────────┐ ┌──────────────┐  ┌─────────────────────────────┐
 │ schema [LLM] │ │ knowledge    │  │ ◆ compile  SQLGlot, no LLM  │
 │ ★ alias→bảng │ │ ★ ngưỡng thật│  │ + EXPLAIN 1 lần             │
 │ ★ tra giá trị│ │              │  │   lỗi → về nhánh A          │
 └──────┬───────┘ └──────┬───────┘  └──────────────┬──────────────┘
        └───────┬────────┘                         │
                ▼                                  │
 ┌─────────────────────────────┐                   │
 │ sql_gen               [LLM] │◄─────┐            │
 │ ★ định nghĩa đã duyệt       │      │ ≤3         │
 └──────────────┬──────────────┘      │ ★ kèm      │
                ▼                     │   SQL cũ   │
 ┌─────────────────────────────┐      │            │
 │ sql_check                   │──────┘            │
 │ EXPLAIN                     │                   │
 │ ★ lint: enum, JOIN, PII     │                   │
 └──────────────┬──────────────┘                   │
                ▼                                  │
 ┌─────────────────────────────┐                   │
 │ execute                     │◄──────────────────┘
 └──────────────┬──────────────┘
                ▼
 ┌─────────────────────────────┐
 │ data_check                  │──── chỉ nhánh A: 0 dòng / lỗi (≤1) ──► sql_gen
 │ ★ thăm dò từng điều kiện    │
 └──────────────┬──────────────┘
                ▼
 ┌─────────────────────────────┐
 │ chart                       │
 └──────────────┬──────────────┘
                ▼
 ┌─────────────────────────────┐
 │ answer                [LLM] │
 │ ★ nêu điều kiện + giả định  │
 │ ◆ nhãn "Chỉ tiêu đã duyệt"  │
 └──────────────┬──────────────┘
                ▼
               END
```

Cách đọc sơ đồ:

- **Điều kiện vào nhánh B** gồm cả hai: trong `semantic_hits` có chỉ tiêu khớp **bằng alias** (khớp bằng vector không tính), **và** `answer_shape` do router trả là `number` hoặc `breakdown`. Mọi trường hợp khác vào nhánh A.
- **`knowledge` chỉ chạy ở nhánh A**, song song với `schema`. Nhánh B không cần, vì định nghĩa đã duyệt trong YAML chứa đủ nghĩa nghiệp vụ.
- **Mọi đường rơi đều về cùng một điểm "vào nhánh A"**: không khớp ở `semantic_match`, `metric_plan` trả `NONE` hoặc trượt chốt chặn, và SQL do `compile` ghép bị lỗi EXPLAIN (khi đó ghi log để sửa định nghĩa).
- **`sql_check` của nhánh B** là cùng node `sql_check`, nhưng với SQL có `sql_source = metric` thì chỉ EXPLAIN một lần, không lint và không nhờ LLM sửa.
- **`data_check` chỉ retry ở nhánh A.** Với định nghĩa đã duyệt, 0 dòng là câu trả lời thật nên được chấp nhận.

Những điểm sơ đồ chưa thể hiện:

- **Khi chưa làm mức B**, các node ◆ chưa tồn tại. Router đi thẳng xuống `schema ∥ knowledge` như hiện tại.
- **Các nhánh `knowledge_query` và `schema_question` giữ nguyên**, sơ đồ lược đi cho gọn.
- **Rơi từ nhánh B về nhánh A tốn 5 lượt LLM** (xem §7). Vì vậy `semantic_match` chỉ mở nhánh B khi khớp alias rõ ràng và câu hỏi cần con số.

---

## 4. Semantic layer là một file, không phải một node

```mermaid
flowchart LR
  F[("config/semantic/qldt.yml<br/>entity · alias · values · join chuẩn<br/>glossary · metric · segment · verified_queries")]
  F -->|"alias chỉ tiêu, segment"| SM["◆ semantic_match"]
  F -->|"alias → bảng, values"| S["★ schema"]
  F -->|"grain, values, join, định nghĩa,<br/>verified_queries làm few-shot"| G["★ sql_gen"]
  F -->|"values, relationships, PII"| C["★ sql_check"]
  F -->|"biểu thức chỉ tiêu, segment"| CP["◆ compile"]
  F -->|"answer_note, câu hỏi gợi ý"| AN["★ answer"]

  classDef a fill:#e6f4ea,stroke:#1e8e3e,color:#000
  classDef b fill:#f3e8fd,stroke:#8e24aa,stroke-dasharray:5 3,color:#000
  class S,G,C,AN a
  class SM,CP b
```

| Node đọc | Phần của file | Thay cho | Mức |
|---|---|---|---|
| `semantic_match` | `metrics[].aliases`, `segments[].aliases` | — (node mới) | ◆ |
| `schema` | `entities[].aliases`, `glossary`, `columns[].values`, `value_aliases` | Ép bảng của `TABLE_RULES`; 1 dòng `Sample` | ★ |
| `sql_gen` | `grain`, `values`, `relationships`, metric/segment liên quan, `verified_queries` | "Quy tắc (BẮT BUỘC)"; 10 few-shot rời | ★ |
| `sql_check` | `values`, `relationships`, `pii` | Regex chặn lệnh ghi (giữ làm lớp phụ) | ★ |
| `compile` | `metrics[].expr`, `default_segments`, `dimensions[].via` | — (node mới) | ◆ |
| `answer` | `answer_note`, `suggest` | — | ★ |

Định dạng file, bảy quy tắc kiểm tra và vòng đời duyệt đã có trong [plan_semantic_layer.md §4–5](plan_semantic_layer.md#4-định-dạng-định-nghĩa). Ba điều chỉnh đề xuất:

1. **Đặt tên trường theo chuẩn đã có**, thay vì tự đặt "MDL-lite". OSI ra spec v1 tháng 1/2026 và nay là Apache Ossie (incubating). Semantic model của Snowflake Cortex Analyst có sẵn đúng những trường nlsql cần: `synonyms`, `sample_values`, `is_enum`, `verified_queries`. Đổi bây giờ thì rẻ, để sau mới đổi thì đắt. Wren GenBI đã ngừng phát triển.
2. **Không mô hình hoá cả 253 bảng.** Snowflake khuyên bắt đầu với 5–10 bảng; Databricks Genie khuyên tối đa 5 bảng mỗi không gian. Bắt đầu từ khoảng 20 bảng hay được hỏi nhất. Các bảng còn lại vẫn dùng metadata từ Excel như hiện nay.
3. **Gộp FAQ có số liệu, few-shot và `table_questions_collection` thành `verified_queries`** trong cùng file. Ba node cùng đọc một nguồn có người duyệt.

Phần nào sinh tự động, phần nào phải người viết:

| Sinh tự động | Phải người viết |
|---|---|
| Khung entity từ Excel + `db/introspect.py` | Alias thật lấy từ câu hỏi trong log |
| `values` cho cột chuỗi dưới khoảng 30–50 giá trị phân biệt (profiling) | Định nghĩa chỉ tiêu, điều kiện mặc định |
| Đường JOIN từ 502 khoá ngoại trong Excel | Glossary phân biệt nghĩa, ví dụ "học lực" theo kỳ hay tích luỹ |

Không dùng LLM sinh từ đồng nghĩa hàng loạt. Tài liệu best practice của Snowflake ghi rõ synonym sinh tự động thường làm giảm chất lượng.

---

## 5. Thay đổi ở từng node — mức A

Mọi thay đổi ở mức này đều **không thêm lượt LLM nào**.

### 5.1. `router` — viết lại câu hỏi

| | |
|---|---|
| Hiện trạng | `RouteSchema` trả `intent`, `domain`, `clarification_question`. `faq`, `schema`, `knowledge` và few-shot đều embed nguyên văn `user_query` |
| Vấn đề | Câu nối tiếp như "còn khoa Điện tử thì sao?" không chứa thực thể nào. Cả bốn bước truy xuất đều tìm sai |
| Thay đổi | Thêm trường `standalone_query` vào `RouteSchema`: câu hỏi viết lại đầy đủ thực thể và thời gian. Các bước truy xuất dùng trường này; `answer` vẫn dùng `user_query` gốc |
| File | `agents/router_agent.py`, `prompts/router.py`, `graph/state.py`, các agent truy xuất |

### 5.2. `schema` — alias và tra giá trị

| | |
|---|---|
| Hiện trạng | Bảng có `TABLE_RULES` luôn được ép vào ứng viên. LLM chỉ thấy 1 dòng mẫu mỗi bảng ([index_schema.py:160](../../scripts/index_schema.py#L160)) |
| Thay đổi 1 | Khớp alias của entity và glossary trên câu đã bỏ dấu (`utils/text_norm.normalize`). Bảng có alias khớp thì vào ứng viên, kèm định nghĩa |
| Thay đổi 2 | Cột ít giá trị: đưa đủ `values` vào schema. Cột nhiều giá trị (tên ngành, đơn vị, lớp): tra bằng `ngramSearchCaseInsensitive` của ClickHouse hoặc `pg_trgm` của PostgreSQL trên các cột đã chọn, lấy top-5 giá trị thật đưa vào prompt |
| Bắt được | Lỗi `'DANG_HOC'` thay cho `'Đang học'` ([TRANG_THAI §9.3](TRANG_THAI_HIEN_TAI.md#93-llm-không-biết-giá-trị-enum-thật)) |

### 5.3. `knowledge` — ngưỡng thật

Ngưỡng hiện là 0.01 ([knowledge_agent.py:28](../../agents/knowledge_agent.py#L28)), nên câu nào cũng nhận đủ 5 đoạn dù không liên quan. Đặt ngưỡng theo thứ hạng hoặc dùng reranker. Quy tắc dạng SQL chuyển sang semantic layer; `knowledge_collection` chỉ còn giữ văn bản quy chế.

### 5.4. `sql_gen` — định nghĩa đã duyệt và SQL cũ khi sửa lỗi

- **Thay "Quy tắc (BẮT BUỘC)" bằng khối "ĐỊNH NGHĨA NGHIỆP VỤ ĐÃ DUYỆT".** Chỉ render phần liên quan tới bảng đã chọn và cụm từ đã khớp, không đưa cả file. Ghi rõ thứ tự ưu tiên: khi có định nghĩa, định nghĩa thắng quy tắc "không tự thêm điều kiện lọc".
- **Đưa `generated_sql` của lần trước vào gợi ý sửa lỗi**, cùng thông báo lỗi, và yêu cầu sửa tối thiểu. Hiện `retry_hint` chỉ có danh sách lỗi ([sql_gen_agent.py:74](../../agents/sql_gen_agent.py#L74)), nên model phải viết lại từ đầu.

### 5.5. `sql_check` — lint ngữ nghĩa

Parse SQL bằng SQLGlot theo dialect của domain, rồi chạy các luật tĩnh. Mỗi luật vi phạm trả về một thông báo cụ thể cho `sql_gen`:

| Luật | Ví dụ thông báo trả về |
|---|---|
| Giá trị lọc không có trong `values` của cột enum | "`trangThaiHoc = 'DANG_HOC'` không hợp lệ. Giá trị có: 'Đang học', 'Bảo lưu', …" |
| JOIN không theo `relationships` đã khai báo, hoặc JOIN trên `_id` | "JOIN `SinhVien._id` không hợp lệ, dùng `ssoId`" |
| SELECT cột trong `pii` | "Cột `cccd` bị cấm" |
| Chia hai số nguyên trên ClickHouse | "Ép `toFloat64` trước khi chia" |
| Gốc cây không phải SELECT/WITH, hoặc dùng hàm bảng `url()`, `file()`, `remote()` | Chặn, thay cho regex hiện tại |

### 5.6. `data_check` — thăm dò từng điều kiện

Thông báo hiện tại khi ra 0 dòng là một đoạn chung chung ([data_check_agent.py:73](../../agents/data_check_agent.py#L73)). Thay bằng thăm dò: tách WHERE thành từng điều kiện, chạy `SELECT count() … WHERE <điều kiện>` cho mỗi cái. Điều kiện nào ra 0 thì lấy thêm `SELECT DISTINCT <cột> … LIMIT 20`, rồi gửi về `sql_gen` đúng điều kiện đó kèm giá trị thật.

### 5.7. `answer` — nêu điều kiện đã áp dụng

- Đưa `sql_reasoning` và `answer_note` của chỉ tiêu (nếu có) vào prompt. Câu trả lời phải nêu điều kiện đã dùng, ví dụ "Hiện có 12.345 sinh viên **đang học**".
- `suggest` của chỉ tiêu đi vào `recommend_questions`.
- Tính tổng, trung bình, min, max bằng code (`data_profiler` đã có) thay vì để LLM đọc 10 dòng preview rồi đoán ([answer_agent.py:24](../../agents/answer_agent.py#L24)).

---

## 6. Nhánh compile — mức B

### 6.1. Ba node mới

| Node | Gọi LLM | Việc |
|---|:---:|---|
| `semantic_match` | không | Khớp alias dài nhất trên `standalone_query` đã bỏ dấu, lấy thêm top-k bằng vector trên nhãn chỉ tiêu. Trả danh sách ngắn các chỉ tiêu có khả năng khớp. **Chỉ mở nhánh B khi có chỉ tiêu khớp alias và router trả `answer_shape` là `number` hoặc `breakdown`**; vector chỉ dùng để bổ sung ứng viên (nên có ngưỡng tối thiểu, ví dụ 0,45) |
| `metric_plan` | có | Structured output với JSON schema dựng riêng cho từng câu: `enum` chỉ chứa các chỉ tiêu trong danh sách ngắn, chiều và segment được phép của chúng, giá trị lọc lấy từ `values`, cộng lựa chọn `NONE`. LLM không thấy tên bảng hay cột nên không thể gọi sai |
| `compile` | không | Ghép SQL từ định nghĩa. Biểu thức viết một lần theo SQL chuẩn, SQLGlot dịch sang dialect của domain; ghi đè bằng `expr_by_dialect` khi cần |

### 6.2. Chốt chặn bằng Python

Lấy từ [plan_semantic_layer.md §7.3](plan_semantic_layer.md#73-chế-độ-b--nhánh-compile). Vi phạm bất kỳ điều nào thì rơi về nhánh A:

- Chỉ tiêu, chiều, segment phải có trong phiên bản semantic model đang có hiệu lực.
- Giá trị lọc phải khớp `values` hoặc `value_aliases` sau khi bỏ dấu, hoặc đúng kiểu dữ liệu.
- Câu có ràng buộc không biểu diễn được bằng chiều hay bộ lọc đã khai báo thì `metric_plan` phải trả `NONE`.
- Người hỏi nêu segment khác trên cùng cột với `default_segments` (ví dụ "sinh viên đã tốt nghiệp") thì segment của người hỏi thay cho segment mặc định.

### 6.3. Vì sao tách `metric_plan` khỏi `router`

Plan hiện tại đề xuất gộp việc chọn chỉ tiêu vào structured output của router, để nhánh B chỉ tốn 2 lượt LLM. Tài liệu này đề xuất **tách riêng trước**, vì ba lý do:

- Đo được riêng tỉ lệ gán nhầm chỉ tiêu, là rủi ro lớn nhất của mức B và chưa nghiên cứu nào định lượng.
- Router không phải nhận danh mục chỉ tiêu cho mọi câu, kể cả câu chào hỏi.
- Khi endpoint chưa gán domain, router chưa biết domain nên chưa biết lấy danh mục nào.

Khi tỉ lệ gán nhầm đã đo được và ổn định, có thể gộp vào router để bớt một lượt.

### 6.4. State và API thêm

| Trường | Ý nghĩa |
|---|---|
| `standalone_query` | Câu hỏi đã viết lại (mức A) |
| `sql_source` | `metric` hoặc `generated` |
| `metric_spec` | Chỉ tiêu, chiều, segment, bộ lọc đã chọn |
| `semantic_version` | Phiên bản semantic model đã dùng (commit git ở giai đoạn đầu, `release_no` khi đã lưu DB) |
| `assumptions` | Các cách hiểu đã chọn, để `answer` nêu ra |

`ChatResponse` trả thêm `sql_source`, `metric_spec` để màn hình chat hiện nhãn "Chỉ tiêu đã duyệt".

---

## 7. Số lượt gọi LLM

| Đường đi | Lượt LLM | Gồm |
|---|:---:|---|
| Hiện tại | 4 | router, schema, sql_gen, answer |
| Nhánh A sau cải tiến | 4 | không đổi |
| Nhánh B, khớp chỉ tiêu | 3 | router, metric_plan, answer |
| Nhánh B thất bại, rơi về A | 5 | router, metric_plan, schema, sql_gen, answer |

Dòng cuối là lý do `semantic_match` phải chặt: chỉ mở nhánh B khi khớp alias rõ ràng. Cần theo dõi tỉ lệ rơi về A trong log; nếu cao thì danh mục alias đang quá rộng.

---

## 8. Thứ tự triển khai

Công sức là ước lượng thô của một lập trình viên, chưa gồm thời gian chờ nghiệp vụ.

| Bước | Việc | Ứng với plan | Công sức | Đo bằng |
|---|---|---|---|---|
| 0 | **Benchmark 50–100 câu**: enum, thuật ngữ nghiệp vụ, câu nối tiếp, câu mơ hồ, câu không trả lời được, nhiều JOIN, viết không dấu hoặc viết tắt. Chấm cả theo từng node | GĐ0 | 2–3 ngày | Là nền đo cho mọi bước sau |
| 1 | `standalone_query`; SQL cũ trong gợi ý sửa lỗi; ngưỡng `knowledge` | — | 1–2 ngày | Recall bảng trên câu nối tiếp; tỉ lệ retry thành công |
| 2 | **Mức A, phần đầu**: YAML + pydantic + validator; profiling `values`; chuyển 6 rule của `TABLE_RULES`; nối vào `schema`, `sql_gen`, `sql_check`, `answer`; xoá `TABLE_RULES` | GĐ1, một phần GĐ5, GĐ6 | 1–1,5 tuần | EX tổng không giảm; số câu enum đúng |
| 3 | Tra giá trị cho cột nhiều giá trị; thăm dò từng điều kiện khi 0 dòng | — | ~1 tuần | Tỉ lệ điều kiện lọc dùng đúng giá trị thật |
| 4 | **Mức B** cho 10–20 chỉ tiêu, kèm bộ câu đối chứng gần giống nhưng khác nghĩa | GĐ7 | ~1 tuần | Nhánh metric đúng 100%; 0 câu gán nhầm |
| 5 | Lưu DB, đăng nhập, giao diện duyệt, đồng bộ git tự động | GĐ2–GĐ4, GĐ9 | 2–3 tuần | Thời gian từ soạn tới xuất bản |

**Khác với thứ tự trong plan:** plan xếp lưu DB, đăng nhập và giao diện (GĐ2–GĐ4, khoảng 13–17 ngày công) trước phần làm tăng độ chính xác (GĐ6–GĐ7). Ở đây đảo lại:

- Quyết định 10.1 của plan (duyệt trên giao diện, lưu cả DB và git) vẫn là **trạng thái đích**. Chỉ đổi thứ tự.
- Trước khi có giao diện, YAML trong git cộng merge request đã đủ cho vòng duyệt: có phiên bản, có diff, quy tắc approval của GitLab buộc người duyệt khác người soạn, quay lại bản cũ bằng revert.
- Định dạng YAML không đổi, nên khi xong bước 5, `semantic_sync import` nạp vào DB mà không mất gì.
- Bước 5 chỉ nên làm khi đã có người nghiệp vụ thật sự sẽ tự soạn định nghĩa.

**Chưa nên làm lúc này:**

- Sinh nhiều ứng viên rồi bỏ phiếu. Một nghiên cứu đo được self-consistency chỉ thêm 0,13 điểm cho khoảng 5 lần token.
- Fine-tune, huấn luyện RL, đổi model. Hai nghiên cứu ở §9 cho thấy khi đã có nội dung ngữ nghĩa thì khác biệt giữa các model không còn ý nghĩa thống kê.
- Lấy bảng xếp hạng BIRD hay Spider làm kim chỉ nam. Ước tính 37–53% nhãn của BIRD có lỗi (SALUS, CIDR 2026), và các điểm trên 90% ở Spider 2.0-Snow đều tự báo cáo, không có paper.

---

## 9. Bằng chứng

Đối chiếu với trang gốc ngày 2026-10-12.

| Nguồn | Kết quả | Độ tin cậy |
|---|---|---|
| Chính nlsql, Đợt 4 | `TABLE_RULES` cho 6 bảng đưa benchmark từ 11/12 lên 12/12 | Nội bộ; mạnh nhất vì cùng hệ thống, nhưng chỉ 12 câu |
| [Rumiantsau & Fokeev, 2026](https://arxiv.org/abs/2604.25149) | Trên ClickHouse, thêm 4 KB định nghĩa làm 3 model tăng 17–23 điểm (45,5–50,5% lên 67,7–68,7%). Trong cùng điều kiện, các model không khác nhau có ý nghĩa thống kê | Preprint. Tác giả làm ở Cube, công ty bán semantic layer. 25 bảng, chạy một lượt |
| [Ye, 2026](https://arxiv.org/abs/2609.22259) | Nội dung ngữ nghĩa đưa câu khó từ 13,9–37,0% lên 55,1–77,4% trên 4 model. Quy tắc cấp qua contract có cấu trúc được áp dụng 39–98%, dán vào prompt chỉ 3–9% | Preprint. 5 bảng, miền phí thanh toán, không chạy lặp |
| [Painter et al., JAMIA Open](https://arxiv.org/abs/2406.10690) | GPT-4 từ 8,3% lên 78,3% khi có tài liệu nghiệp vụ | Có bình duyệt |
| [Sequeda et al., GRADES-NDA 2024](https://arxiv.org/abs/2311.07509) | GPT-4 từ 16% lên 54% khi hỏi qua ontology thay vì schema SQL | Có bình duyệt |
| [Ai, 2026 (SPC)](https://arxiv.org/abs/2608.16663) | Compile: 37/38 so với 21/38; 114 lần chạy, 0 lần ra kết quả sai | Preprint. Baseline chỉ có DDL, nên không phải so grounding với compile. Một miền, 38 câu |
| [dbt Labs, 2026](https://docs.getdbt.com/blog/semantic-layer-vs-text-to-sql-2026) | Câu trong phạm vi đã mô hình: semantic layer 100%, text-to-SQL 51–62%. Câu nhiều bước JOIN ngoài phạm vi: semantic layer **0%** | Vendor; 11 câu × 20 lần chạy |
| [FLINT, EMNLP 2026 Industry](https://arxiv.org/abs/2610.03524) | Bỏ agent tra giá trị: độ đúng ID tham chiếu rơi từ 94% xuống 10%. 64–96% lỗi của baseline có ID sai | Đã nhận đăng; đang chạy production |

**Sửa hai chỗ trong [NGHIEN_CUU_CAI_TIEN_THEO_TUNG_BUOC.md](NGHIEN_CUU_CAI_TIEN_THEO_TUNG_BUOC.md):**

- "Agent lấy đúng quy tắc 98% số lần, so với 4%" — thực ra 98% chỉ là model tốt nhất, và đo tỉ lệ SQL chứa đủ 6 mệnh đề, không phải "lấy đúng quy tắc". Dải đầy đủ là 39–98% so với 3–9%.
- QueryProof "giảm từ 75,4% xuống 35,1%" — đó là cả hệ thống so với baseline 32B không có hỗ trợ gì. Bài nói rõ không có ablation riêng cho cổng kiểm tra.

---

## 10. Rủi ro

| Rủi ro | Hậu quả | Giảm thiểu |
|---|---|---|
| Vách phạm vi của mức B | Câu nằm ngoài danh mục bị trả lời sai hoặc từ chối (dbt đo 0% với câu nhiều bước JOIN) | Nhánh A luôn là đường lui; mức B chỉ cho chỉ tiêu ổn định |
| Gán nhầm chỉ tiêu gần giống | Sai âm thầm. Chưa nghiên cứu nào định lượng tỉ lệ này | Bộ câu đối chứng ở bước 4; `metric_plan` tách riêng để đo; câu trả lời luôn nêu định nghĩa |
| Khoảng cách tiếng Việt | Không nghiên cứu semantic layer nào làm trên tiếng Việt. SemPlan thấy tiếng Bồ Đào Nha kém tiếng Anh 5–12 điểm ở mọi kiến trúc | Đầu tư vào alias, viết tắt và khớp không dấu; benchmark có câu không dấu, viết tắt |
| Chi phí soạn và bảo trì | Định nghĩa lỗi thời khi schema đổi | Validator chạy lúc startup và trong CI; chỉ mô hình hoá khoảng 20 bảng hay hỏi |
| Synonym làm nhiễu | Alias quá rộng làm `semantic_match` mở nhánh B sai | Không sinh synonym hàng loạt; alias lấy từ log thật |
| Rơi về A tốn 5 lượt LLM | Độ trễ tăng ở câu gần khớp | Chỉ mở nhánh B khi khớp alias; theo dõi tỉ lệ rơi về A |

---

*Ghi chú: Tài liệu được soạn với sự hỗ trợ của công cụ AI (Claude) để đọc code, tìm và đối chiếu nguồn. Số liệu nghiên cứu đã được đối chiếu với trang gốc ngày 2026-10-12, nhưng cần kiểm lại trước khi trích dẫn chính thức.*
