# Luồng hiện tại của chatbot và chỗ cắm nhánh B

> Cập nhật **2026-11-13** (thêm bước dịch thời gian và bước chủ đề vào ④; trước đó 2026-11-09 thêm nhánh B). Mô tả đúng code đang chạy (`graph/builder.py`, `agents/`, `semantic/`). Nhánh B là "mức B — compile" trong [LUONG_DE_XUAT_SQL.md §6](../../LUONG_DE_XUAT_SQL.md#6-nhánh-compile--mức-b).

## Mục lục

1. [Tóm tắt](#1-tóm-tắt)
2. [Sơ đồ](#2-sơ-đồ)
3. [Từng bước](#3-từng-bước)
4. [Kế hoạch truy vấn (`semantic_plan`)](#4-kế-hoạch-truy-vấn-semantic_plan)
5. [Code kiểm những gì](#5-code-kiểm-những-gì)
6. [Dữ liệu dùng ở các bước](#6-dữ-liệu-dùng-ở-các-bước)
7. [Lỗi đã gặp và cách vá](#7-lỗi-đã-gặp-và-cách-vá)
8. [Nhánh B — code dịch phiếu ra SQL](#8-nhánh-b--code-dịch-phiếu-ra-sql)
9. [Việc còn mở](#9-việc-còn-mở)

---

## 1. Tóm tắt

- Một câu hỏi số liệu đi qua 10 bước. Gọi LLM (gpt-4o-mini) **3 lượt nếu đi nhánh B** (router, schema, answer), **4 lượt nếu đi nhánh A** (thêm sql_gen), cộng lượt viết lại khi SQL bị chặn.
- Từ điển nghiệp vụ (Semantic Layer) lưu trong Postgres, sửa trên giao diện: 11 bảng, 16 quan hệ đã duyệt, 82 chỉ tiêu, 41 điều kiện lọc, 5 cột kỳ / năm, 5 chủ đề, 5 quy tắc có điều kiện, 40 quy định chữ.
- Nguyên tắc: **LLM đề xuất, code kiểm theo luật chung**. Code không gọi LLM, chỉ đối chiếu với từ điển và cấu trúc SQL (sqlglot). Luật xét theo loại cột và dạng SQL, không viết riêng cho bảng nào.
- **Nhánh B** (từ 2026-11-09): câu có chỉ tiêu thì code dịch phiếu ra SQL, không qua LLM viết SQL (§8). Còn lại LLM viết SQL như cũ (nhánh A).
- **Bước ④ có thêm hai việc do code làm** (từ 2026-11-11): dịch "năm nay / kỳ này / kỳ trước / năm ngoái" thành điều kiện lọc (§4.3), và áp điều kiện mặc định theo chủ đề, ví dụ Hồ sơ sinh viên mặc định chỉ tính sinh viên đang học (§4.2).

## 2. Sơ đồ

```mermaid
flowchart TD
  Q["Câu hỏi + lịch sử chat"] --> FAQ["① faq<br/>tìm trong kho FAQ (Qdrant)"]
  FAQ -->|"giống ≥ 70%"| E1(("Kết thúc"))
  FAQ --> R["② router · LLM 1<br/>loại câu hỏi + domain<br/>+ câu đã làm rõ"]
  R -->|"chào hỏi / ngoài phạm vi"| AN0["câu soạn sẵn"] --> E2(("Kết thúc"))
  R -->|"mơ hồ hẳn"| ASK1["hỏi lại"] --> E3(("Kết thúc"))
  R -->|"hỏi quy định"| KQ["③ knowledge + LLM<br/>trả lời từ tài liệu"] --> E4(("Kết thúc"))
  R -->|"số liệu / biểu đồ"| P{{"chạy song song"}}
  P --> K["③ knowledge<br/>quy định chữ liên quan"]
  P --> S

  subgraph S["④ schema — lập phiếu"]
    direction TB
    S1["a. chỉ tiêu ứng viên<br/>khớp chữ + 5 gần nghĩa (Qdrant), ≤ 8"]
    S2["b. LLM 2 điền phiếu<br/>bảng · chỉ tiêu · lọc · chia nhóm · quy tắc"]
    S3["c. code soát phiếu<br/>cách gọi → mã, giá trị có căn cứ,<br/>sai thì LLM chọn lại 1 lần"]
    S4["d. dịch thời gian (MỚI)<br/>năm nay / kỳ này / kỳ trước / năm ngoái<br/>→ cột kỳ / năm của bảng"]
    S5["e. chủ đề + mặc định (MỚI)<br/>vd. Hồ sơ SV → đang học, tự nhả;<br/>bỏ bảng thừa ngoài chủ đề"]
    S6["f. bảng cầu nối"]
    S1 --> S2 --> S3 --> S4 --> S5 --> S6
  end

  S3 -->|"chỉ tiêu mơ hồ"| ASK2["hỏi lại kèm nút"] --> E5(("Kết thúc"))
  K --> J["retrieval_join"]
  S6 --> J
  J --> CP{"compile · nhánh B<br/>có chỉ tiêu, không quy tắc,<br/>nối được nhiều → một?"}
  CP -->|"có: code ghép SQL"| C
  CP -->|"không"| G["⑤ sql_gen · LLM 3 · nhánh A<br/>phiếu + từ điển + few-shot"]
  G --> C["⑥ sql_check<br/>EXPLAIN + lint theo phiếu<br/>tự sửa GROUP BY / JOIN thừa / WITH TIES"]
  C -->|"sai, ≤ 3 lần<br/>kèm SQL bị chặn + lý do"| G
  C -->|"hết lượt"| AN2["⑩ báo không tạo được SQL"]
  C --> X["⑦ execute<br/>ClickHouse"]
  X --> DC["⑧ data_check<br/>0 dòng + tên người → đảo thứ tự tên"]
  DC -->|"bất thường, 1 lần"| G
  DC --> CH["⑨ chart<br/>code chọn kiểu"]
  CH --> AN["⑩ answer · LLM 4 (LLM 3 nếu nhánh B)<br/>phạm vi + mặc định + mốc thời gian"]
  AN --> OUT["Giao diện: câu trả lời · SQL · bảng · biểu đồ<br/>· popup “Vì sao ra kết quả này?”"]

  classDef llm fill:#fbeeed,stroke:#bc2626,color:#000
  classDef ask fill:#fff3dc,stroke:#c98a00,color:#000
  classDef new fill:#eef6ee,stroke:#3b7d3b,color:#000
  class R,S2,G,AN,KQ llm
  class ASK1,ASK2 ask
  class S4,S5 new
```

Ô đỏ nhạt là bước gọi LLM, ô vàng là chỗ dừng để hỏi lại người dùng, ô xanh là phần mới thêm ngày 2026-11-11.

## 3. Từng bước

| # | Node | LLM | Đầu vào chính | Đầu ra chính | Ghi chú |
|---|---|:---:|---|---|---|
| ① | `faq` | | câu hỏi | câu trả lời FAQ nếu giống ≥ 70% | `agents/faq_agent.py`, `FAQ_THRESHOLD = 0.70` |
| ② | `router` | 1 | câu hỏi, lịch sử | `intent`, `domain`, `standalone_query` | Câu đã làm rõ thay "người này / ngành đó", giữ phạm vi câu trước |
| ③ | `knowledge` | (chỉ khi hỏi quy định) | câu đã làm rõ | `knowledge_context` | 40 quy định chữ trên Qdrant |
| ④ | `schema` | 2 | câu đã làm rõ, câu gốc, câu trước, phiếu từ điển (chỉ in ≤ 8 chỉ tiêu ứng viên) | `semantic_plan` | Trước khi gọi LLM: chọn chỉ tiêu ứng viên = khớp chữ (code) + 5 gần nghĩa (Qdrant `metric_collection_qldt`), tối đa 8. LLM chọn; code soát (§5.1). Giới hạn 1.500 token, quá dài thì gọi lại 1 lần. Sau đó code dịch cụm thời gian (§4.3), áp chủ đề + điều kiện mặc định và bỏ bảng thừa (§4.2), thêm bảng cầu nối |
| ⑤B | `compile` | | kế hoạch | `generated_sql` | Nhánh B: phiếu có chỉ tiêu, không quy tắc, nối được nhiều → một thì code ghép SQL (§8); không thì sang ⑤ |
| ⑤ | `sql_gen` | 3 | kế hoạch, từ điển đủ cột, quy định chữ, few-shot | `generated_sql` | Nhánh A. `_clean_sql` bỏ `\n` dạng chữ, dấu `;` |
| ⑥ | `sql_check` | | SQL, kế hoạch | hợp lệ / danh sách lỗi | EXPLAIN rồi lint (§5.2). Tự sửa GROUP BY thiếu cột, JOIN thừa, thêm `WITH TIES`. Sai thì về ⑤, tối đa 3 lần |
| ⑦ | `execute` | | SQL | dòng dữ liệu | ClickHouse, `LIMIT 1000`, cache Redis |
| ⑧ | `data_check` | | kết quả | hợp lệ / lỗi | 0 dòng khi tra tên người thì thử đảo thứ tự tên. Lỗi hoặc bất thường thì về ⑤ đúng 1 lần |
| ⑨ | `chart` | (hiếm) | kết quả | cấu hình biểu đồ | Chỉ hỏi LLM khi người dùng xin biểu đồ và dữ liệu có nhiều cách vẽ |
| ⑩ | `answer` | 4 (3 nếu nhánh B) | câu gốc, 10 dòng đầu + tổng số dòng, phạm vi (gồm điều kiện mặc định), cách hiểu từng cụm (gồm mốc thời gian), ghi chú bắt buộc | câu trả lời | Nêu phạm vi, nêu mốc thời gian, nêu đủ mọi dòng, không bịa tên |

Sau ⑩, `utils/explain.py` dựng popup "Vì sao ra kết quả này?" từ state, không gọi LLM.

**Chỗ dừng hỏi lại:**
- ② thấy câu mơ hồ hẳn ("cho tôi xem số liệu").
- ④ thấy câu khớp nhiều chỉ tiêu khác nghĩa ("điểm trung bình" mà không nói loại nào): trả câu hỏi kèm 2–4 nút.

Câu nêu giá trị không có trong dữ liệu thì **không** dừng: vẫn chạy và câu trả lời nói rõ "chưa có dữ liệu".

## 4. Kế hoạch truy vấn (`semantic_plan`)

Đầu ra của ④, đầu vào của ⑤ ⑥ ⑩. Đây là phần nhánh B sẽ dùng lại.

```json
{
  "tables": ["SinhVien", "Nganh", "KhoaNganh"],
  "metric": "so_sinh_vien",
  "values": [
    {"phrase": "cntt udu", "table": "Nganh",     "column": "ma",        "value": "7480201_UDU"},
    {"phrase": "khóa d23", "table": "KhoaNganh", "column": "namBatDau", "value": "2023"},
    {"phrase": "Nam",      "table": "SinhVien",  "column": "gioiTinh",  "value": "Nam"},
    {"phrase": "Nữ",       "table": "SinhVien",  "column": "gioiTinh",  "value": "Nữ"},
    {"phrase": "minh quang", "table": "SinhVien", "column": "ten", "value": "minh quang", "match": "contains"}
  ],
  "invalid_values": [],
  "rule": null, "rule_mode": null,
  "bridges": [],
  "reason": "…",
  "warnings": [],
  "clarification": null, "clarification_options": []
}
```

| Trường | Ý nghĩa |
|---|---|
| `metric` | Tên chỉ tiêu đã khai, hoặc `null` (LLM tự viết phép tính). Câu liệt kê ("ai…", "danh sách…") thì code bỏ chỉ tiêu |
| `values` | Điều kiện lọc đã kiểm. `match: "contains"` là cột chữ tự do, lọc ILIKE. Nhiều dòng **cùng một cột** nghĩa là "một trong các giá trị" (IN) hoặc "chia theo" |
| `invalid_values` | Giá trị đúng cột nhưng không có trong dữ liệu ("khoá 2011"): giữ để SQL vẫn lọc và câu trả lời nói "chưa có dữ liệu" |
| `rule`, `rule_mode` | Quy tắc có điều kiện. `count` thì SQL lọc đúng ngưỡng; `entity` thì SQL lấy cột để code tự so ngưỡng |
| `bridges` | Bảng cầu nối code tự thêm để JOIN được |

Phiếu từ điển ở bước ④ là **bản hướng dẫn đọc dữ liệu**, không phải dữ liệu: ý nghĩa cột, cách gọi → mã, chỉ tiêu, điều kiện lọc. Danh sách thật (ví dụ 17 ngành) luôn lấy bằng SQL.

Định nghĩa một chỉ tiêu (bảng `Nganh`):

```json
{
  "name": "so_nganh", "label": "Số ngành đại học", "aggregation": "COUNT_ROWS", "expr": "COUNT(*)",
  "default_filters": ["nganh_dai_hoc", "ma_nganh_chuan"],
  "synonyms": ["bao nhiêu ngành", "số ngành", "số lượng ngành", "có những ngành nào"],
  "answer_note": "Chỉ đếm ngành đại học theo mã ngành chuẩn, …"
}
```

Điều kiện lọc có hai dạng: `builder` (cột / phép so / giá trị, lint kiểm được) và `raw` (biểu thức tự viết, ví dụ `position(ma, '_') = 0`, lint không kiểm).

### 4.1. Chỉ tiêu ứng viên

Từ điển có 81 chỉ tiêu (~7.700 token). Đưa hết thì phiếu vượt ngân sách 20.000 token (phải cắt bảng) và LLM hay chọn nhầm
chỉ tiêu "anh em" (đang học / tốt nghiệp / thôi học). Node schema chỉ đưa ứng viên (`agents/schema_agent.py::_metric_candidates`):

- **khớp chữ**: chỉ tiêu có cách gọi nằm trong câu hỏi (cụm dài trước) + chỉ tiêu mơ hồ ("điểm trung bình") — luôn có mặt;
- **gần nghĩa**: 5 chỉ tiêu gần câu hỏi nhất trên Qdrant (`semantic/metric_index.py`). Mỗi chỉ tiêu nhúng từ tên hiển thị,
  cách gọi, mô tả, tên bảng (không nhúng công thức SQL). Sửa chỉ tiêu trên Semantic Layer thì lần tìm kế tiếp tự nhúng lại;
- tối đa 8; Qdrant lỗi thì đưa cả danh mục như cũ.

Đo trên 43 câu có chỉ tiêu đúng (2026-11-09): chỉ khớp chữ 41/43; khớp chữ + 3 / 5 / 8 gần nghĩa đều 43/43 (trung bình 4,3 / 6,3 / 9,3 ứng viên).
Phiếu giảm từ 22.545 xuống ~15.600 token. Các luật code vẫn soát trên đủ danh mục.

### 4.2. Chủ đề và điều kiện mặc định

Khai ở trang **Quy định nghiệp vụ → tab Chủ đề** (bảng `subject_area`, API `/api/v1/subject-areas`). Giống explore của
Looker / view của Cube: gom bảng hay hỏi cùng nhau, khai điều kiện mặc định một lần cho cả nhóm.

| Chủ đề | Bảng chính | Điều kiện mặc định |
|---|---|---|
| Hồ sơ sinh viên | SinhVien | `trangThaiHoc = 'Đang học'` (miễn: tổng số mọi trạng thái, nhập học, điểm trúng tuyển, xét tuyển thẳng) |
| Điểm học phần | DiemHocPhan | — |
| Kết quả học tập | KqhtHocKy, KqhtTichLuy | — |
| Lớp hành chính | LopHanhChinh, LopHanhChinhSinhVien | — |
| Danh mục đào tạo | Nganh, KhoaNganh, HocPhan, HocKy, TrinhDoDaoTao | — |

Code làm ở cuối node schema (`Dictionary.subject_defaults`), sau mọi luật soát, trước khi tính bảng cầu nối:

1. **Chọn chủ đề:** có chỉ tiêu → chủ đề nhận bảng của chỉ tiêu làm bảng chính. Câu liệt kê → chủ đề có bảng chính trong
   phiếu và chứa đủ các bảng của phiếu; nhiều chủ đề cùng thoả thì giữ chủ đề có bảng chính được lọc / chia nhóm thật.
2. **Nhả mặc định** (kiểu `conditionally_filter … unless`) khi: câu có từ nhả ("toàn bộ", "tất cả", "từ trước đến nay",
   "mọi trạng thái"); chỉ tiêu được miễn; phiếu đã nói về cột đó (lọc / chia nhóm theo `trangThaiHoc`, chỉ tiêu tự lọc
   hoặc tự tính trên cột đó như `so_sv_thoi_hoc`, `ty_le_thoi_hoc`); câu tra một đối tượng cụ thể (lọc theo mã / tên
   sinh viên).
3. **Áp:** thêm vào `values` với `source: "default"` — cả nhánh A (LLM viết SQL, lint bắt phải có) lẫn nhánh B dùng như
   điều kiện thường. Câu trả lời được báo "hệ thống mặc định chỉ tính … vì câu hỏi không nói rõ"; popup hiện dòng
   Chủ đề và lý do nhả.
4. **Bỏ bảng thừa:** câu tính chỉ tiêu mà LLM chọn bảng ngoài chủ đề, không lọc / chia nhóm theo bảng đó → bỏ.

Ví dụ (2026-11-11): "tỉ lệ sinh viên nam và nữ" → 73,17 / 26,83 (đang học, mặc định); "tỉ lệ nam nữ của toàn bộ sinh
viên" → 70,52 / 29,48; "ngành nào nhiều sinh viên thôi học nhất" → nhả mặc định, CNTT 284.

### 4.3. Thời gian tương đối ("năm nay", "kỳ này", "kỳ trước", "năm ngoái")

Code dịch, AI không đoán (`semantic/timeframe.py`, `agents/schema_agent.py::_apply_timeframe`, chạy trước bước chủ đề).

- **Bây giờ là kỳ nào:** đọc bảng lịch khai ở `config.py::SEMANTIC_CALENDARS` — học kỳ có `HocKy.kyHienTai = 1` (hiện
  20252, năm học 2025–2026). Phần mềm đào tạo đổi cờ khi sang kỳ mới → hệ thống tự theo. Không kỳ nào có cờ thì lấy
  kỳ có ngày bắt đầu gần nhất trước hôm nay.
- **Lọc cột nào:** mỗi bảng khai một **cột kỳ / năm** ở trang Semantic Layer → tab *Thời gian và grain* (có thể là cột
  của bảng nối tới), kèm loại *Năm* hoặc *Mã học kỳ*. Chỉ tiêu dùng cột của bảng nó.

| Bảng | Cột kỳ / năm | Loại |
|---|---|---|
| SinhVien | KhoaNganh.namBatDau (`namNhapHoc` trống ~40k dòng) | Năm |
| KhoaNganh, HocKy | namBatDau | Năm |
| KqhtHocKy | maHocKy | Mã học kỳ |
| DiemHocPhan | maHocKyKeHoach (kỳ đạt trống khi trượt) | Mã học kỳ |
| KqhtTichLuy, Nganh, HocPhan, … | — (cộng dồn / danh mục) | câu trả lời nói rõ "không tách theo năm" |

- **Dịch:** năm → "năm nay" = 2025, "năm ngoái" = 2024; mã học kỳ → "kỳ này" = 20252, "kỳ trước" = kỳ chính liền trước
  (20251), "năm nay" = 20251–20253. Hai mốc ("kỳ này so với kỳ trước") hoặc mốc + kỳ người dùng tự nêu → lọc cả hai và
  chia nhóm theo cột kỳ / năm.
- **Bỏ điều kiện AI tự đoán** cho cụm thời gian (từng lọc học kỳ 20251–20253 cho câu "mới nhập học năm nay", từng tự
  thêm "khoá 2023").
- Câu trả lời nhận ghi chú "năm nay được hiểu là … (mốc hiện tại là …)" và phải nói rõ mốc.

Đã bỏ các chỗ ghi cứng "năm nay = 2025-2026": cách gọi "năm nay / năm học này / năm học hiện tại" ở `HocKy.ma`, mô
tả `DiemHocPhan.maHocKyKeHoach`, mô tả chỉ tiêu `gpa_hoc_ky`, hai quy định chữ ("Năm nay…", "Sinh viên năm nhất…").

Kèm theo: bộ quét cách gọi không còn khớp "năm" (người dùng gõ có dấu) với cách gọi "sinh viên nam" (`_tone_clash`).

Kết quả (2026-11-11): "mới nhập học năm nay" 9.344 (khoá 2025, đúng; trước đó 21.212 sai); "năm ngoái bao nhiêu lượt
trượt" 11.566 (đúng); "điểm trung bình học kỳ năm nay" 2,73 (đúng); "nợ tín chỉ kỳ này so với kỳ trước" 298 / 10.794
(đúng 298 / 10.795 — lệch do LLM gắn thêm quy tắc nợ tín chỉ tích luỹ, chưa sửa).

### 4.4. Luồng view — chọn chỉ tiêu trước (thử nghiệm, công tắc `SEMANTIC_VIEW_FIRST`, mặc định tắt)

Theo kiểu explore của Looker / view của Cube: AI chỉ làm việc trong "view" của một chỉ tiêu; view không trả lời được thì
quay về luồng cũ (Cube cũng không sinh query khi view không đủ). Code: `agents/schema_agent.py::_pick_metric_first`,
`_metric_view`, `_plan_with_dictionary(view=…)`.

```mermaid
flowchart TD
  A["a. chỉ tiêu ứng viên (≤ 8)"] --> F["loại ứng viên có view không chứa bảng câu hỏi nhắc tới<br/>(cntt udu → Nganh, d23 → KhoaNganh)"]
  F -->|"không còn ứng viên / câu liệt kê / câu mơ hồ"| OLD["luồng cũ (§3 ④)"]
  F --> P{"đúng 1 ứng viên khớp nguyên văn dài nhất?"}
  P -->|"có"| V["code chọn chỉ tiêu"]
  P -->|"không"| L["AI chọn trong danh sách (lượt nhỏ)"]
  L -->|"null"| OLD
  L --> V
  V --> W["view = bảng chỉ tiêu + bảng nối được nhiều → một<br/>AI điền lọc / chia nhóm CHỈ trên view"]
  W -->|"cần bảng ngoài view / outside_view / chỉ tiêu mâu thuẫn"| OLD
  W --> C["c–f như cũ → nhánh B"]
```

| Bảng chỉ tiêu | View |
|---|---|
| SinhVien | + Nganh, KhoaNganh, TrinhDoDaoTao, KqhtTichLuy |
| DiemHocPhan | + SinhVien, HocPhan, HocKy, Nganh, KhoaNganh, TrinhDoDaoTao, KqhtTichLuy |
| KqhtHocKy | + SinhVien, HocKy, Nganh, KhoaNganh, TrinhDoDaoTao, KqhtTichLuy |
| KqhtTichLuy | + SinhVien, Nganh, KhoaNganh, TrinhDoDaoTao |
| LopHanhChinhSinhVien | + LopHanhChinh, SinhVien, Nganh, KhoaNganh, TrinhDoDaoTao, KqhtTichLuy |

Xem trực quan: trang Semantic Layer → tab **Sơ đồ** (`wren-ui/src/components/pages/semanticLayer/GraphTab.tsx`, API
`GET /api/v1/dictionary/{domain}/graph`). Bảng xếp tầng theo chiều mũi tên (bảng sự kiện trên, danh mục dưới); bấm một
bảng hoặc chọn một chỉ tiêu thì sáng view của nó; bật "quan hệ chưa duyệt" để xem ứng viên (nét đứt), ứng viên tạo đường
nối thứ hai bị gắn cảnh báo; bấm một dây để xem chi tiết và duyệt.

Đo 7 câu (2026-11-13, bật công tắc):

| Câu | Luồng view | Kết quả |
|---|---|---|
| tỉ lệ thôi học của khóa d23 cntt udu | code chọn, view 5 bảng (~8.800 token), nhánh B | 4,92% ✔ |
| sinh viên cntt udu trượt nhiều nhất ngành khóa d23 là ai | code chọn, view 8 bảng (~12.500), nhánh B | B23DCCC036, 7 ✔ |
| ngành nào có nhiều sinh viên thôi học nhất | code chọn, nhánh B | CNTT 284 ✔ |
| Có bao nhiêu sinh viên mới nhập học trong năm nay? | code chọn, nhánh B | 9.344 ✔ |
| số sinh viên nợ tín chỉ trong kỳ này so với kỳ trước | code chọn, nhánh B (sau khi thêm luật bỏ quy tắc nằm trong cụm chỉ tiêu) | 10.795 / 298 ✔ |
| ngành cntt udu có bao nhiêu nam và nữ khóa d23 | ứng viên thiếu chỉ tiêu đếm sinh viên → AI chọn nhầm số khoá - ngành → view thiếu SinhVien → quay về luồng cũ | 162 / 21 (mọi trạng thái; đúng theo mặc định là 150 / 21) |
| bao nhiêu sinh viên chuyên ngành công nghệ phần mềm | code chọn, nhánh B | 1.524 ✔ |

Từ điển trong phiếu: ~8.800–12.500 token thay vì ~15.800. 6/7 câu code tự chọn chỉ tiêu (không thêm lượt AI).

Kèm theo (chạy ở cả hai luồng): `_drop_rule_inside_metric` — chữ của quy tắc nằm gọn trong cụm đã khớp chỉ tiêu thì bỏ
quy tắc ("nợ tín chỉ" trong "số sinh viên nợ tín chỉ trong kỳ").

Còn mở: chỉ tiêu ứng viên thiếu khi câu không nói tên đối tượng ("bao nhiêu nam và nữ" — ngầm là sinh viên); cột kỹ
thuật vẫn in trong view (Looker khuyên ẩn khoá / cột kỹ thuật).

## 5. Code kiểm những gì

### 5.1. Soát kế hoạch ở ④ (`agents/schema_agent.py::_check_selection`)

| Luật | Ví dụ |
|---|---|
| Bỏ giá trị rỗng | `diemTrungTuyen = ''` |
| Bỏ điều kiện câu hỏi không nhắc | LLM tự thêm "Đang học" khi chỉ hỏi điểm trung bình |
| **Cụm chỉ là tên bảng / cột thì không sinh điều kiện** | "bao nhiêu **ngành**" → `Nganh.ma = "7480201, 7340101, …"` bị bỏ |
| Cách gọi đã khai thắng cách LLM cắt | LLM cắt "cntt" + "udu" → code dùng "cntt udu" = `7480201_UDU` |
| Chữ người dùng gõ thắng câu viết lại | Router đổi "cntt udu" thành "Công nghệ thông tin UDU" → vẫn dùng mã của "cntt udu" |
| Cột không tồn tại thì bỏ; giá trị ngoài danh sách đóng thì giữ ở `invalid_values` | "khoá 2011" |
| LLM ghi cách gọi thay cho mã thì đổi sang mã | `tenVietTat = 'CNTT'` → `ma = '7480201'` |
| **Cột chữ tự do: giá trị phải nằm trong chữ người dùng gõ** | Có trong câu → giữ; LLM viết dài "Nguyễn Minh Quang" → cắt về "Minh Quang"; không chữ nào có trong câu (`"['CNTT', 'QTKD', …]"`) → bỏ |
| Chỉ tiêu mâu thuẫn với giá trị câu hỏi thì bắt chọn lại | `so_sinh_vien` luôn lọc "Đang học" mà câu hỏi hỏi "Thôi học" |
| Chỉ tiêu mơ hồ → hỏi lại hoặc chọn theo ngữ cảnh | "điểm trung bình" |
| Câu liệt kê → bỏ chỉ tiêu; bỏ quy tắc trùng dữ liệu hoặc không được nhắc | |

### 5.2. Lint SQL ở ⑥ (`semantic/lint.py`)

Chỉ chặn khi chắc chắn sai. Lỗi gửi lại cho ⑤ **kèm câu SQL bị chặn**.

| # | Luật | Ví dụ bị chặn |
|---|---|---|
| 1 | Mỗi giá trị trong kế hoạch phải có trong SQL (cột nối tương đương cũng tính) | Thiếu `Nganh.ma = '7480201_UDU'` |
| 1b | **Nhiều giá trị trên cùng một cột** là IN; cột danh sách đóng thì `GROUP BY` cột đó cũng được | `gioiTinh` Nam + Nữ: qua với `IN`, `GROUP BY gioiTinh`, `countIf` từng giá trị; chặn khi quên hẳn giới tính |
| 2 | Điều kiện "luôn lọc" của chỉ tiêu phải có | `so_nganh` thiếu `maTrinhDo = '7'` |
| 3 | Giá trị lọc trên cột danh sách đóng phải thuộc danh sách | |
| 4 | JOIN giữa hai bảng có quan hệ đã duyệt phải dùng đúng quan hệ | |
| 5 | SUM / AVG / MIN / MAX phải là phép gộp cho phép của cột | |
| 6 | Không SELECT cột cá nhân ra từng dòng (đang tắt theo yêu cầu, `semantic_pii_protection = False`) | |
| 7 | Quy tắc có điều kiện: đúng cột, phép so, ngưỡng | |
| 8 | **Không JOIN bảng mà không dùng cột nào của nó** | `INNER JOIN KqhtTichLuy` không lấy cột nào → mất 48 sinh viên |
| 9 | **Không vừa `GROUP BY X` vừa gộp có điều kiện trên X** | `countIf(gioiTinh = 'Nam') … GROUP BY gioiTinh` → "0 nam" |

## 6. Dữ liệu dùng ở các bước

| Dữ liệu | Sửa ở trang | Bước dùng |
|---|---|---|
| Từ điển 11 bảng, 16 quan hệ đã duyệt, 82 chỉ tiêu, 41 điều kiện lọc (Postgres; chỉ tiêu nhúng thêm lên Qdrant `metric_collection_qldt`) | Semantic Layer | ④ ⑤ ⑥ ⑩ |
| Cột kỳ / năm của 5 bảng (SinhVien, KhoaNganh, HocKy, KqhtHocKy, DiemHocPhan) | Semantic Layer → Thời gian và grain | ④ (dịch thời gian) |
| 5 chủ đề + điều kiện mặc định (bảng `subject_area`) | Quy định nghiệp vụ → Chủ đề | ④ ⑩ |
| Học kỳ hiện tại (`HocKy.kyHienTai = 1`, phần mềm đào tạo tự đổi khi sang kỳ) | không sửa từ app | ④ (dịch thời gian) |
| Cách gọi từ tên thật trong DB (bảng khoá ≤ 5.000 dòng) | tự nạp khi tải từ điển | ④ |
| 40 quy định chữ (Postgres, đồng bộ Qdrant) | Quy định nghiệp vụ → Quy định chữ | ③ ⑤ |
| 5 quy tắc có điều kiện | Quy định nghiệp vụ → Quy tắc có điều kiện | ④ ⑥ ⑩ |
| FAQ (Qdrant) | FAQ | ① |
| Câu ví dụ few-shot (Qdrant) | | ⑤ |
| Dữ liệu đào tạo thật (ClickHouse, chỉ đọc) | | ④ ⑦ |

## 7. Lỗi đã gặp và cách vá

Đợt 2026-11-08. Bài học chung: **lỗi gốc phần lớn do LLM, chỗ sửa là code kiểm**. Thêm câu dặn vào prompt không bảo đảm và dễ làm lệch câu khác.

| Câu hỏi | Triệu chứng | Lỗi của | Vá |
|---|---|---|---|
| học viện có bao nhiêu ngành, là những ngành gì | Báo lỗi; có lần "59 ngành" | LLM bịa bộ lọc từ ví dụ trong phiếu; code soát lỏng | §5.1 cụm là tên bảng, giá trị phải có nguồn → **17 ngành** |
| cntt udu có bao nhiêu nam và nữ khóa d23 | SQL đúng mà bị chặn 3 lần | **Code kiểm sai** (đòi `= 'Nam' AND = 'Nữ'`) | §5.2 luật 1b → 150 nam, 21 nữ |
| …và nữ thì gồm những ai | "0 nam" | LLM viết SQL sai logic | §5.2 luật 9 → 162 nam, 21 nữ + danh sách |
| sinh viên tên minh quang có điểm đầu vào bao nhiêu | 81 người (đúng 129) | LLM JOIN thừa bảng | §5.2 luật 8 |
| (câu ngành, một lần chạy) | Viết lại y hệt SQL lỗi 4 lần | Vòng thử lại không đưa SQL cũ | Retry hint kèm SQL bị chặn |
| (câu ngành, một lần chạy) | Chạy 70 giây rồi rơi về đường cũ | LLM viết lan man tới 4.096 token | Giới hạn 1.500 token + gọi lại 1 lần |
| có bao nhiêu ngành | 76 | Định nghĩa chỉ tiêu trong từ điển sai | `so_nganh` = 17 ngành đại học mã chuẩn; thêm `so_chuong_trinh_dai_hoc` = 36 |

## 8. Nhánh B — code dịch phiếu ra SQL

> Đã làm **2026-11-09**. Bật / tắt: `SEMANTIC_COMPILE_ENABLED` trong `.env` (mặc định bật).

### 8.1. Ý tưởng

Theo cách dbt Semantic Layer (MetricFlow) và Cube làm: LLM **không viết SQL** mà điền **một phiếu chung**, code dịch phiếu ra SQL. Không có nhiều khuôn theo dạng câu hỏi — mọi dạng (đếm, chia theo, xếp hạng, so sánh giữa các nhóm) là cùng một phiếu, chỉ khác ô nào có giá trị.

| Ô trong phiếu | Trường trong `semantic_plan` | Ai điền / soát |
|---|---|---|
| Đo cái gì | `metric` | LLM chọn trong danh sách chỉ tiêu đã khai; code soát (mơ hồ, mâu thuẫn, câu liệt kê) |
| Lọc | `values`, `invalid_values` | LLM; code soát (§5.1) |
| Chia theo | `group_by` | LLM; code soát (dưới) |
| Sắp xếp | `order` (`desc` / `asc`) | LLM |
| Lấy mấy nhóm | `top_n` | LLM; thiếu thì code đọc "top 5" / "… nhất" trong câu |

### 8.2. Luồng

```mermaid
flowchart LR
  S["④ schema<br/>→ phiếu đã soát"] --> CP{"compile<br/>dịch được?"}
  CP -->|"có"| C["⑥ sql_check<br/>(vẫn chạy)"]
  CP -->|"không"| G["⑤ sql_gen · LLM"]
  G --> C
  C -->|"SQL ghép bị chặn → để LLM viết"| G
```

Node `compile` (`agents/compile_agent.py`) gọi `semantic/compile.py::compile_plan`. Đường B: 3 lượt LLM (router, schema, answer); không dịch được thì như cũ, 4 lượt.

### 8.3. Khuôn duy nhất (`semantic/compile.py`)

```sql
SELECT [chia theo], [công thức chỉ tiêu] AS [tên chỉ tiêu]
FROM [bảng chỉ tiêu] JOIN …                        -- theo quan hệ đã duyệt, chỉ chiều nhiều → một
WHERE [điều kiện luôn lọc của chỉ tiêu] AND [lọc]   -- nhiều giá trị cùng cột → IN
GROUP BY [chia theo]
ORDER BY [tên chỉ tiêu] DESC|ASC
LIMIT [top_n] WITH TIES                             -- lấy cả nhóm bằng số
```

- Công thức, điều kiện luôn lọc lấy từ định nghĩa chỉ tiêu; cột không ghi bảng được gắn bí danh bảng chỉ tiêu.
- JOIN chỉ đi chiều nhiều → một (điểm → sinh viên → ngành) nên mỗi dòng của bảng chỉ tiêu không bị nhân lên.
- Không dịch (trả None, để LLM viết): không có chỉ tiêu, có quy tắc có điều kiện, cột không có trong từ điển, bảng không nối được theo chiều nhiều → một, engine không phải ClickHouse.

### 8.4. Soát ba ô mới (`agents/schema_agent.py::_check_shape`)

| Luật | Ví dụ |
|---|---|
| Cột chia nhóm phải có trong từ điển | cột sai thì bỏ |
| Chia theo đối tượng thì lấy cả **mã + tên** (cột Khoá, Nhãn) | `SinhVien.ten` → `SinhVien.ma, SinhVien.ten`: người trùng tên không bị gộp |
| Cột mã trỏ sang bảng khác thì đổi sang mã + tên của bảng đó | `DiemHocPhan.maHocPhan` → `HocPhan.ma, HocPhan.ten`: hiện "Đại số" chứ không "BAS1201" |
| Câu xếp hạng: cột chi tiết của bảng khác chỉ giữ khi câu hỏi nhắc tới bảng đó | "ai trượt nhiều nhất" → chỉ chia theo sinh viên; "… và là những **môn** nào" → thêm môn |
| Nhiều giá trị cùng một cột danh sách đóng là chia theo cột đó | "nam và nữ" → `GROUP BY gioiTinh` |
| Sắp xếp / lấy mấy nhóm chỉ có nghĩa khi có chia nhóm | |
| Có chia nhóm mà thiếu chỉ tiêu: điều kiện lọc trùng đúng điều kiện luôn lọc của **một** chỉ tiêu thì dùng chỉ tiêu đó | "trượt" → `diemChu = 'F'` → `so_luot_truot` |

Câu xếp hạng + chi tiết ("ai trượt nhiều nhất và những môn nào") ghép ra GROUP BY sinh viên + môn, mọi nhóm bằng 1; `sql_check` thăm dò rồi viết lại thành "người đứng đầu theo tổng + từng môn" (`semantic/ranking.py::rewrite_top_entity`, số nhóm lấy theo `top_n` của phiếu). Hướng tiếp: hai phiếu nối nhau thay cho bước viết lại này.

### 8.5. Kết quả đo (2026-11-09)

| Câu | Đường | Kết quả | Thời gian |
|---|---|---|---|
| học viện có bao nhiêu ngành | B | 17 | 6,5 s |
| cntt udu có bao nhiêu nam và nữ khoá d23 | B | 162 / 21 | 8,9 s |
| sinh viên cntt udu trượt nhiều nhất khoá d23 là ai | B | B23DCCC036, 7 | 8,5 s |
| tỉ lệ thôi học khoá d23 cntt udu | B | 4,92 % | 6,7 s |
| top 3 môn trượt nhiều nhất khoá d23 cntt udu | B | 4 môn (đồng hạng 3) | 8,2 s |
| … là ai và là những môn nào | B | B23DCCC036, đủ 7 môn | 9,3 s |
| số sinh viên trượt môn dsa của d23 cntt udu | A (có quy tắc) | 0 | 28 s |
| sinh viên tên minh quang có điểm đầu vào bao nhiêu | A (câu liệt kê) | 129 người | 21 s |

Cả 8 câu khớp đáp án đối chiếu DB. Đường A cùng câu trước đây mất 25–45 s và hay bị chặn 2–4 lần.

### 8.6. Còn làm tiếp

- Dịch cả câu có **quy tắc có điều kiện** ở chế độ đếm (điều kiện quy tắc thành WHERE) — câu "trượt môn dsa" sẽ đi nhánh B.
- **Câu liệt kê** (không có chỉ tiêu): SELECT các cột chia nhóm, không gộp.
- **Câu gộp hai ý**: router tách thành hai phiếu nối nhau, bỏ bước viết lại ở `sql_check`.
- **Bộ câu đã kiểm** chạy tự động (như Verified Query Repository của Snowflake): mỗi lần sửa luật / từ điển thì chạy lại.
- Tab **"Dạng câu hỏi"** trên Semantic Layer: xem phiếu + SQL ghép ra cho một câu thử, bật / tắt nhánh B.

## 9. Việc còn mở

- **Phạm vi mặc định của "bao nhiêu sinh viên"**: cùng câu "có bao nhiêu nam và nữ", có lần chọn `so_sinh_vien` (chỉ đang học, 150 nam), có lần không chọn chỉ tiêu (tất cả, 162 nam). Cần chốt một mặc định; nhánh B sẽ làm con số cố định theo mặc định đó.
- **Câu gộp hai ý** (vừa đếm vừa liệt kê): một câu SQL khó trả lời gọn, đang chạy được nhưng chậm (46 giây, bị chặn 3 lần). Hướng dài hạn: tách thành câu con ở router.
- Giới hạn của luật "cụm là tên bảng": dựa trên tên hiển thị và từ đồng nghĩa đã khai, nên từ đồng nghĩa của bảng cần khai đủ.
