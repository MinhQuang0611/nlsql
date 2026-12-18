# Luồng đề xuất: đưa semantic layer vào pipeline nlsql

> Cập nhật: **2026-10-12**.
>
## Mục lục

1. [Tóm tắt](#1-tóm-tắt)
2. [Luồng hiện tại](#2-luồng-hiện-tạlLi)
3. [Luồng đề xuất](#3-luồng-đề-xuất)
4. [Semantic layer là một file, không phải một node](#4-semantic-layer-là-một-file-không-phải-một-node)
5. [Thay đổi ở từng node — mức A](#5-thay-đổi-ở-từng-node--mức-a)
6. [Nhánh compile — mức B](#6-nhánh-compile--mức-b)
7. [Số lượt gọi LLM](#7-số-lượt-gọi-llm)
8. [Thứ tự triển khai](#8-thứ-tự-triển-khai)
9. [Bằng chứng](#9-bằng-chứng)
10. [Rủi ro](#10-rủi-ro)
11. [Phương án chỉ có nhánh A](#11-phương-án-chỉ-có-nhánh-a)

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

Cách đọc sơ đồ:

- **Điều kiện vào nhánh B** gồm cả hai: có chỉ tiêu khớp **bằng alias** (khớp bằng vector không tính), **và** `answer_shape` do router trả là `number` hoặc `breakdown`. Mọi trường hợp khác vào nhánh A.
- **`knowledge` chỉ chạy ở nhánh A**, song song với `schema`. Nhánh B không cần, vì định nghĩa đã duyệt trong YAML chứa đủ nghĩa nghiệp vụ.
- **Mọi đường rơi đều về cùng một điểm "vào nhánh A"**: không khớp ở `semantic_match`, `metric_plan` trả `NONE` hoặc trượt chốt chặn, và SQL do `compile` ghép bị lỗi EXPLAIN.
- **`data_check` chỉ retry ở nhánh A.** Với định nghĩa đã duyệt, 0 dòng là câu trả lời thật nên được chấp nhận.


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

## 11. Phương án chỉ có nhánh A

> Bổ sung **2026-10-23**. Phương án này bỏ nhánh B (§6). File YAML chỉ dùng để **bổ sung dữ liệu cho nhánh A**; mọi câu hỏi dữ liệu vẫn do LLM viết SQL.
>
> Nhãn nguồn: **[THẬT]** chạy bằng node có sẵn · **[BẢN THỬ]** gọi LLM và DB thật với khối định nghĩa chèn tay, code tự dựng khối chưa có · **[DỰ KIẾN]** thiết kế, chưa chạy.

### 11.1. Vì sao cân nhắc

Phần lớn lỗi đã đo là do LLM **thiếu thông tin**, không phải do LLM viết SQL kém. Đưa đủ thông tin là sửa được, không cần code tự ghép SQL:

| Lỗi đã đo [THẬT] | Chỉ nhánh A + YAML sửa bằng |
|---|---|
| "Có bao nhiêu sinh viên?" ra 51.125, đúng là 32.423 sinh viên đang học | Khối định nghĩa ghi điều kiện mặc định của chỉ tiêu; lint bắt SQL thiếu điều kiện đó |
| "Khoá 2023 ngành CNTT có bao nhiêu sinh viên?" ra 0 vì `ILIKE '%CNTT%'` | `value_aliases`: "cntt" → `Nganh.ma` |
| "Sinh viên ngành QTKD" gộp cả thạc sĩ, tiến sĩ, mọi trạng thái | `value_aliases` theo mã ngành |
| "Ngành Kỹ thuật phần mềm" trả lời "không có" | Thêm cách gọi vào `value_aliases` |
| Câu nối tiếp "Còn ngành ATTT thì sao?" chỉ chọn được bảng `Nganh` | `standalone_query` và ép bảng theo `entities` |

So với có nhánh B:

| | Chỉ nhánh A | Có nhánh B |
|---|---|---|
| Cùng câu hỏi ra cùng số | Gần như vậy; LLM vẫn viết SQL nên không bảo đảm 100% | Bảo đảm với câu khớp chỉ tiêu |
| Câu có điều kiện YAML chưa khai ("quê Hà Nội") | An toàn hơn: LLM đọc cả câu nên vẫn tự thêm điều kiện | Có thể bỏ sót điều kiện, ra số sai mà không báo lỗi |
| Số lượt LLM mỗi câu dữ liệu | 4 | 3 (nhánh B), 5 (B rơi về A) |
| Khối lượng code | Sửa 6 node có sẵn, thêm 1 bước dò alias không LLM | Thêm 3 node, trường `answer_shape`, logic rẽ nhánh |
| Công soạn YAML | Định nghĩa, giá trị, cách gọi | Thêm danh sách chiều cho phép của từng chỉ tiêu, công thức phải ghép được tự động |

### 11.2. Luồng chạy

```mermaid
flowchart TD
  Q["Câu hỏi + lịch sử"] --> FAQ["faq"]
  FAQ -->|"khớp FAQ"| X1(("Kết thúc"))
  FAQ --> R["router · LLM<br/>intent + domain<br/>★ standalone_query"]
  R -->|"mơ hồ, chào hỏi, ngoài phạm vi"| A0["trả lời ngay"]
  R -->|"knowledge_query"| KQ["knowledge → LLM trả lời"]
  R -->|"data_query"| SM["★ semantic_match · không LLM<br/>dò alias trong YAML<br/>chỉ ghi semantic_hits, không rẽ nhánh"]
  SM --> S["schema · LLM<br/>★ ép bảng theo entity<br/>★ dòng mẫu che PII"]
  SM --> K["knowledge<br/>★ ngưỡng thật, chỉ quy tắc"]
  S --> G["sql_gen · LLM<br/>★ khối định nghĩa đã duyệt"]
  K --> G
  G --> C["sql_check<br/>EXPLAIN<br/>★ lint theo YAML"]
  C -->|"lỗi, ≤3, ★ kèm SQL cũ"| G
  C --> E["execute"]
  E --> DC["data_check<br/>★ thăm dò từng điều kiện"]
  DC -->|"0 dòng / lỗi, ≤1"| G
  DC --> CH["chart"]
  CH --> AN["answer · LLM<br/>★ nêu điều kiện, answer_note<br/>★ tổng thật khi bị LIMIT"]
  AN --> X2(("Kết thúc"))

  classDef a fill:#e6f4ea,stroke:#1e8e3e,color:#000
  class R,SM,S,K,G,C,DC,AN a
```

Khác với §3:

- **Không có** `answer_shape`, `metric_plan`, `compile`, không có điểm rẽ nhánh.
- **`semantic_match` vẫn chạy** nhưng chỉ dò alias rồi ghi `semantic_hits` cho các node sau. Nó không gọi LLM và không quyết định đường đi. Có thể viết thành hàm gọi trong `schema`; tách thành node riêng thì có `node_finish` trên SSE và log `semantic_hits` riêng cho từng câu.
- **`data_check` retry cho mọi câu dữ liệu**, như hiện tại.

### 11.3. YAML dùng vào đâu

| Phần của YAML | Node đọc | Dùng để |
|---|---|---|
| `entities[].aliases` | semantic_match → schema | Ép bảng có mặt trong `relevant_tables` |
| `columns[].values`, `value_aliases` | semantic_match → sql_gen, sql_check | Đưa giá trị thật vào prompt; lint giá trị lọc |
| `relationships` | sql_gen, sql_check | JOIN chuẩn; lint JOIN |
| `dimensions[].aliases`, `value_patterns` | semantic_match | Nhận "theo ngành" (chia nhóm), "khoá 2023" (lọc) |
| `segments` | semantic_match → sql_gen, sql_check | Điều kiện lọc đặt tên sẵn ("đang học") |
| `metrics[].label`, `description`, `expr`, `default_segments` | semantic_match → sql_gen, sql_check | Định nghĩa chỉ tiêu trong prompt; lint điều kiện mặc định |
| `metrics[].answer_note`, `suggest` | answer | Câu bắt buộc nói; câu hỏi gợi ý |
| `pii` | schema, sql_check | Che cột trong dòng mẫu; chặn SELECT cột cấm |

Trường **không cần** khi chỉ có nhánh A: `metrics[].dimensions` (danh sách chiều cho phép), vì không còn `compile` cần biết chỉ tiêu ghép được với chiều nào.

### 11.4. Đầu vào, đầu ra từng node: câu danh sách

Ví dụ **"Danh sách sinh viên ngành CNTT đang học"**. Mỗi bước so **hiện tại** với **khi có YAML**.

**Bước 0 · API tạo state**

```json
{"user_query": "Danh sách sinh viên ngành CNTT đang học", "session_id": "abc-123", "domain": "qldt", "history": []}
```

**Bước 1 · `faq`** [THẬT]. Đầu vào `user_query`. Không có FAQ nào giống ≥ 0,70, trả `{}`, đi tiếp.

**Bước 2 · `router`.** Đầu vào `user_query`, `history`, `domain`.

```json
{
  "intent": "data_query",
  "domain": "qldt",
  "domain_reasoning": "Được chỉ định bởi endpoint.",
  "clarification_question": null,
  "standalone_query": "Danh sách sinh viên ngành CNTT đang học"
}
```

Bốn trường đầu [THẬT]; `standalone_query` [DỰ KIẾN], giống câu gốc vì là câu đầu phiên.

**Bước 3 · `semantic_match`, không LLM** [BẢN THỬ]. Đầu vào `standalone_query` và bảng tra dựng từ YAML lúc khởi động.

```json
{
  "query_vector": ["… 1536 số, lần chạy thử không ghi lại"],
  "semantic_hits": [
    {"kind": "segment",   "key": "sv_dang_hoc", "matched": "đang học",  "via": "alias", "filter": "trangThaiHoc = 'Đang học'"},
    {"kind": "dimension", "key": "nganh",       "matched": "cntt",      "via": "alias", "value": "7480201"},
    {"kind": "entity",    "key": "sinh_vien",   "matched": "sinh viên", "via": "alias"},
    {"kind": "entity",    "key": "nganh",       "matched": "ngành",     "via": "alias"}
  ]
}
```

Không còn `metric_shortlist`, `semantic_route`, `semantic_reason`, vì không rẽ nhánh.

**Bước 4 · `schema` ∥ `knowledge`** [THẬT]

| Node | Đầu vào | Đầu ra |
|---|---|---|
| `schema` | `standalone_query`, `domain`; ★ cộng `semantic_hits` loại entity | `relevant_tables: ["SinhVien", "Nganh"]`; `schema_context`: SinhVien 113 cột, 13 khoá ngoại, 1 dòng mẫu; Nganh 52 cột, 4 khoá ngoại, 1 dòng mẫu (khoảng 17.900 ký tự) |
| `knowledge` | `standalone_query`, `intent` | `{"knowledge_context": "", "business_context": []}` (kho trên Qdrant đang trống) |

Hai việc ★ ở `schema`:

- **Ép bảng.** Bảng dò được bằng alias bắt buộc có mặt. Lần chạy thật câu nối tiếp "Còn ngành ATTT thì sao?" chỉ chọn được `Nganh`.
- **Che PII trong dòng mẫu.** Dòng mẫu của `SinhVien` hiện là một hồ sơ thật đủ 113 trường (họ tên, ngày sinh, CCCD, số điện thoại, email, tài khoản ngân hàng, địa chỉ, thông tin gia đình), gửi sang OpenAI mỗi lần có bảng này ([schema_format.py:32](utils/schema_format.py#L32)). Chỉ giữ cột không nhạy cảm, hoặc lấy giá trị mẫu từ `values` trong YAML.

**Bước 5 · `sql_gen`, LLM.** Đầu vào `user_query`, `schema_context`, `business_context`, `history`, 3 few-shot; ★ cộng khối định nghĩa dựng từ `semantic_hits`:

```
### ĐỊNH NGHĨA NGHIỆP VỤ ĐÃ DUYỆT
- "đang học" = SinhVien.trangThaiHoc = 'Đang học'
  (giá trị hợp lệ: 'Đang học', 'Đã tốt nghiệp', 'Thôi học', 'Chưa phân lớp', 'Bảo lưu')
- "cntt" = Nganh.ma = '7480201'. JOIN chuẩn: SinhVien.maNganh = Nganh.ma. Dùng đúng giá trị này, không dùng ILIKE.
```

| | Hiện tại [THẬT] | Có khối định nghĩa [BẢN THỬ] |
|---|---|---|
| `generated_sql` | `SELECT sv.ma AS maSinhVien, sv.ten AS hoTen, n.ten AS tenNganh FROM SinhVien AS sv INNER JOIN Nganh AS n ON sv.maNganh = n.ma WHERE n.ten ILIKE '%CNTT%' AND sv.trangThaiHoc = 'Đang học' ORDER BY sv.ma ASC LIMIT 100` | `SELECT sv.ma AS maSinhVien, sv.ten AS hoTen, n.ten AS tenNganh FROM SinhVien AS sv INNER JOIN Nganh AS n ON sv.maNganh = n.ma WHERE sv.trangThaiHoc = 'Đang học' AND n.ma = '7480201' ORDER BY sv.ma ASC LIMIT 100` |

Đồng thời bỏ câu "Dùng ILIKE cho tìm kiếm chuỗi" trong prompt hiện tại; thay bằng "có giá trị đã duyệt thì dùng đúng giá trị đó".

**Bước 6 · `sql_check`**

| | Hiện tại [THẬT] | Có lint theo YAML [DỰ KIẾN] |
|---|---|---|
| Kiểm | Chặn lệnh ghi + EXPLAIN | EXPLAIN + lint (§5.5 và §11.5) |
| Với SQL hiện tại | `{"is_valid": true, "issues": []}` | `{"is_valid": false, "issues": ["n.ten ILIKE '%CNTT%' không khớp ngành nào; dùng n.ma = '7480201'"]}`, quay lại `sql_gen` **trước khi chạy** |

**Bước 7 · `execute`** [THẬT]

| Hiện tại | Có khối định nghĩa |
|---|---|
| `{"row_count": 0, "execution_time_ms": 35.7, "executor_error": null}` | `{"row_count": 100, "columns": ["maSinhVien", "hoTen", "tenNganh"], "execution_time_ms": 47.83, "executor_error": null}` |

**Bước 8 · `data_check`** [THẬT]

| Hiện tại | Có khối định nghĩa |
|---|---|
| `{"data_check_is_valid": false, "data_check_issues": ["Câu SQL chạy được nhưng trả về 0 dòng. Nguyên nhân thường gặp: JOIN sai khoá …"]}`, quay lại `sql_gen` chỉ với lời nhắc chung chung | `{"data_check_is_valid": true, "data_check_issues": []}` |

★ Khi ra 0 dòng: thăm dò từng điều kiện (§5.6), gửi về đúng điều kiện sai kèm giá trị thật.

**Bước 9–10 · `chart` → `answer`**

| Node | Đầu ra |
|---|---|
| `chart` [THẬT] | `chart_type: "table"` |
| `answer` | Câu trả lời kèm bảng. ★ Nêu điều kiện đã áp dụng ("sinh viên đang học, ngành Công nghệ thông tin, mã 7480201") và tổng thật: "hiển thị 100 trong tổng số 10.101". Hiện `row_count = 100` do LLM tự thêm `LIMIT 100`, nên câu trả lời có thể nói sai tổng |

### 11.5. Câu hỏi chỉ tiêu khi không có nhánh B

Đây là chỗ nhánh B làm tốt nhất, nên phương án chỉ có nhánh A phải bù bằng **khối định nghĩa chỉ tiêu** và **một luật lint**.

Ví dụ **"Có bao nhiêu sinh viên?"**. Hiện tại [THẬT] ra **51.125**, đếm cả sinh viên đã tốt nghiệp và thôi học. Số sinh viên đang học là **32.423** [THẬT].

`semantic_match` dò được alias chỉ tiêu [DỰ KIẾN]:

```json
{"kind": "metric", "key": "so_sinh_vien", "matched": "bao nhiêu sinh viên", "via": "alias"}
```

Khối định nghĩa cho `sql_gen` [DỰ KIẾN]:

```
### ĐỊNH NGHĨA NGHIỆP VỤ ĐÃ DUYỆT
- "bao nhiêu sinh viên" = chỉ tiêu "Số sinh viên đang học": count(*) FROM SinhVien
  WHERE trangThaiHoc = 'Đang học'. Điều kiện này là MẶC ĐỊNH dù câu hỏi không nhắc.
  Hỏi theo khoá tuyển sinh (khoá X có/tuyển bao nhiêu) thì dùng chỉ tiêu
  "Số sinh viên nhập học": count(*) theo namNhapHoc, tính mọi trạng thái.
```

Luật lint mới ở `sql_check` [DỰ KIẾN]: câu khớp alias của chỉ tiêu có `default_segments`, câu không nêu segment khác trên cùng cột, mà SQL thiếu điều kiện mặc định, thì trả:

```json
{"is_valid": false, "issues": ["Chỉ tiêu so_sinh_vien mặc định lọc trangThaiHoc = 'Đang học'; SQL đang thiếu điều kiện này."]}
```

`answer` đọc `answer_note`: "Hiện có 32.423 sinh viên **đang học**."

Giới hạn còn lại: với câu "Khoá 2023 ngành CNTT có bao nhiêu sinh viên?", khối định nghĩa có cả hai chỉ tiêu và LLM chọn theo `description`, giống `metric_plan` ở nhánh B. Chọn đúng ra 1.005, chọn nhầm ra 976. Lint không phân biệt được hai cách này, nên `description` phải viết rõ, và bộ benchmark phải có câu đối chứng cho từng cặp chỉ tiêu gần giống.

### 11.6. Thay đổi ở từng node

| Node | Thay đổi | Gọi LLM |
|---|---|:---:|
| `faq` | Giữ code; nạp lại 5 FAQ từ DB lên Qdrant (kho đang trống) | không |
| `router` | ★ Thêm `standalone_query` | có |
| `semantic_match` | ★ Mới: dò alias, bắt năm, ghi `semantic_hits` | không |
| `schema` | ★ Ép bảng theo entity; che PII trong dòng mẫu; sau này chỉ đưa cột liên quan thay vì 113 cột | có |
| `knowledge` | ★ Ngưỡng thật; chỉ còn văn bản quy chế; nạp lại kho | có* |
| `sql_gen` | ★ Khối định nghĩa đã duyệt; bỏ hướng dẫn ILIKE; đưa SQL cũ vào gợi ý sửa | có |
| `sql_check` | ★ Lint: giá trị, JOIN, PII, điều kiện mặc định của chỉ tiêu | không |
| `execute`, `chart` | Giữ nguyên | không |
| `data_check` | ★ Thăm dò từng điều kiện khi 0 dòng | không |
| `answer` | ★ Nêu điều kiện, `answer_note`, tổng thật khi bị LIMIT | có |

\* `knowledge` chỉ gọi LLM với intent `knowledge_query`.

### 11.7. Số lượt LLM

| Đường đi | Lượt | Gồm |
|---|:---:|---|
| Câu dữ liệu | 4 | router, schema, sql_gen, answer (như hiện tại) |
| Có sửa SQL | 5–8 | thêm mỗi lần quay lại `sql_gen` |

### 11.8. Khi nào mới thêm nhánh B

Đo bằng benchmark mở rộng (§8). Thêm nhánh B khi gặp một trong hai:

- Câu hỏi chỉ tiêu chính vẫn ra số khác nhau giữa các lần chạy dù đã có khối định nghĩa và lint.
- Số liệu cần lặp lại chính xác cho báo cáo chính thức.

YAML đã có sẵn nên thêm nhánh B về sau không phải làm lại phần nào; chỉ cần bổ sung `metrics[].dimensions` cho các chỉ tiêu đưa vào nhánh B.

### 11.9. Việc cần chốt trước khi viết YAML

"CNTT" là 1 mã ngành hay cả nhóm 6 mã. DB có 6 mã bắt đầu bằng 7480201; quy định "Các ngành công nghệ thông tin kèm mã ngành" trong `QuyDinhNghiepVu` cũng liệt kê đủ 6 mã [THẬT]:

| Mã | Tên trong DB | Đang học | Nhập học 2023 |
|---|---|--:|--:|
| 7480201 | Công nghệ thông tin | 10.101 | 1.005 |
| 7480201_CLC | Công nghệ thông tin (chất lượng cao) | 305 | 0 |
| 7480201_LK | Công nghệ thông tin liên kết | 18 | 0 |
| 7480201_SCU | Công nghệ thông tin | 20 | 0 |
| 7480201_UDU | Công nghệ Thông tin định hướng ứng dụng | 761 | 183 |
| 7480201_VN | Công nghệ thông tin Việt - Nhật | 213 | 0 |
| **Cả nhóm** | | **11.418** | **1.188** |

Các ví dụ ở §11.4–11.5 đang theo cách "chỉ mã 7480201".

---
