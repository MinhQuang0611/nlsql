# Luồng chạy chi tiết: đầu vào và đầu ra của từng bước

> Cập nhật: **2026-10-21**. Số liệu đo trên DB `qldt` (ClickHouse).
>
> Nhãn nguồn dữ liệu:
> - **[THẬT]** chạy bằng node có sẵn trong repo;
> - **[BẢN THỬ]** chạy thật bằng code thử nghiệm của node mới, có gọi LLM và DB thật, chưa có trong repo;
> - **[DỰ KIẾN]** thiết kế, chưa chạy.
>
> Tài liệu liên quan: [BAO_CAO_SEMANTIC_LAYER.md](BAO_CAO_SEMANTIC_LAYER.md) (vấn đề, giải pháp) ·
> [LUONG_DE_XUAT_SEMANTIC_LAYER.md](LUONG_DE_XUAT_SEMANTIC_LAYER.md) (thiết kế luồng) ·
> [QUY_TRINH_DE_XUAT_SANG_YAML.md](QUY_TRINH_DE_XUAT_SANG_YAML.md) (nhập liệu → YAML)

## Mục lục

1. [Sơ đồ tổng](#1-sơ-đồ-tổng)
2. [File YAML mẫu](#2-file-yaml-mẫu)
3. [Khi nào chạy luồng nào](#3-khi-nào-chạy-luồng-nào)
4. [Phần chung: từ lúc gửi câu hỏi tới semantic_match](#4-phần-chung-từ-lúc-gửi-câu-hỏi-tới-semantic_match)
5. [Nhánh B: chỉ tiêu đã duyệt](#5-nhánh-b-chỉ-tiêu-đã-duyệt)
6. [Nhánh A: LLM tự viết SQL](#6-nhánh-a-llm-tự-viết-sql)
7. [Các luồng khác](#7-các-luồng-khác)
8. [Số lượt gọi LLM](#8-số-lượt-gọi-llm)
9. [Những điểm cần biết](#9-những-điểm-cần-biết)

---

## 1. Sơ đồ tổng

```
câu hỏi
   │
   ▼
 faq ──(khớp FAQ ≥ 0,70)──────────────────────────────────────────────► trả câu trả lời có sẵn, KẾT THÚC
   │ không khớp
   ▼
 router (LLM): intent, domain, standalone_query, answer_shape
   │
   ├── knowledge_query ──► knowledge (tìm quy định) ──► LLM trả lời ──► KẾT THÚC
   ├── ambiguous ────────► hỏi lại người dùng ─────────────────────────► KẾT THÚC
   ├── greeting / out_of_scope ──► câu soạn sẵn ──────────────────────► KẾT THÚC
   │
   └── data_query
         │
         ▼
   semantic_match (không LLM): dò câu hỏi trong file YAML
         │
         ├── có chỉ tiêu khớp alias VÀ cần con số ──► NHÁNH B
         │        metric_plan (LLM chỉ chọn) ──► compile (code ghép SQL) ──► sql_check (EXPLAIN)
         │             │ NONE / trượt kiểm tra                                  │ lỗi
         │             ▼                                                        ▼
         └── còn lại ───────────────────────────────────────────────────► NHÁNH A
                  schema ∥ knowledge ──► sql_gen (LLM viết SQL) ──► sql_check (EXPLAIN + lint)
                                                                         │
                         cả hai nhánh ──► execute ──► data_check ──► chart ──► answer (LLM) ──► KẾT THÚC
```

---

## 2. File YAML mẫu

`config/semantic/qldt.yml`, bản rút gọn. Giá trị lấy từ DB thật. Bên cạnh mỗi dòng ghi một trong hai nhãn:

- 🔒 **KHỚP CSDL**: phải viết đúng y như trong database. Kỹ thuật tra DB rồi điền; viết sai một chữ là SQL lỗi hoặc ra 0 dòng.
- 💬 **TÊN GỌI**: cách người dùng hay nói, hoặc chữ mô tả. Người nghiệp vụ điền tự do.

```yaml
entities:
  sinh_vien:
    table: SinhVien                              # 🔒 KHỚP CSDL — tên bảng
    aliases: [sinh viên, sv, học viên]           # 💬 TÊN GỌI
    columns:
      trangThaiHoc:                              # 🔒 KHỚP CSDL — tên cột
        values: [Đang học, Đã tốt nghiệp, Thôi học, Chưa phân lớp, Bảo lưu]   # 🔒 KHỚP CSDL — giá trị trong cột
  nganh:
    table: Nganh                                 # 🔒 KHỚP CSDL — tên bảng
    key: ma                                      # 🔒 KHỚP CSDL — cột khoá
    aliases: [ngành, ngành học]                  # 💬 TÊN GỌI
    columns:
      ma:                                        # 🔒 KHỚP CSDL — lọc theo MÃ vì tên ngành trùng giữa các trình độ
        value_aliases:
          "7480201": [cntt, công nghệ tt]        # bên trái 🔒 mã ngành · bên phải 💬 cách gọi
          "7480202": [attt]                      # bên trái 🔒 mã ngành · bên phải 💬 cách gọi
          "7340101": [qtkd]                      # bên trái 🔒 mã ngành · bên phải 💬 cách gọi

relationships:
  - name: sv_nganh                               # 💬 TÊN GỌI (tên đặt nội bộ)
    from: sinh_vien.maNganh                      # 🔒 KHỚP CSDL — cột khoá ngoại
    to: nganh.ma                                 # 🔒 KHỚP CSDL — cột được trỏ tới (khớp 51.125/51.125)
    type: many_to_one                            # 🔒 đo trên dữ liệu thật

dimensions:
  nganh:
    label: Ngành                                 # 💬 TÊN GỌI
    entity: nganh                                # 🔒 trỏ tới bảng Nganh ở trên
    column: ma                                   # 🔒 KHỚP CSDL — tên cột
    via: [sv_nganh]                              # 🔒 trỏ tới quan hệ ở trên
    aliases: [theo ngành, từng ngành]            # 💬 TÊN GỌI
  nam_nhap_hoc:
    label: Năm nhập học                          # 💬 TÊN GỌI
    entity: sinh_vien                            # 🔒 trỏ tới bảng SinhVien
    column: namNhapHoc                           # 🔒 KHỚP CSDL — tên cột (chỉ có dữ liệu 2022–2024)
    type: year                                   # 🔒 kiểu dữ liệu → bắt được "khoá 2023", "năm 2023"

segments:
  sv_dang_hoc:
    label: Sinh viên đang học                    # 💬 TÊN GỌI
    entity: sinh_vien                            # 🔒 trỏ tới bảng SinhVien
    filter: "trangThaiHoc = 'Đang học'"          # 🔒 KHỚP CSDL — tên cột + giá trị, đúng từng chữ, từng dấu
    aliases: [đang học, còn học, đang theo học]  # 💬 TÊN GỌI
  sv_thoi_hoc:
    label: Sinh viên thôi học                    # 💬 TÊN GỌI
    entity: sinh_vien                            # 🔒 trỏ tới bảng SinhVien
    filter: "trangThaiHoc = 'Thôi học'"          # 🔒 KHỚP CSDL
    aliases: [thôi học]                          # 💬 TÊN GỌI

metrics:
  so_sinh_vien:
    label: Số sinh viên đang học                 # 💬 TÊN GỌI
    description: >                               # 💬 TÊN GỌI — metric_plan đọc để chọn đúng giữa các chỉ tiêu gần giống
      Chỉ sinh viên Đang học. Không tính bảo lưu, chưa phân lớp, đã tốt nghiệp, thôi học.
      Hỏi theo khoá tuyển sinh (khoá X tuyển/nhập học bao nhiêu) thì dùng so_sv_nhap_hoc.
    entity: sinh_vien                            # 🔒 trỏ tới bảng SinhVien
    expr: count(*)                               # 🔒 KHỚP CSDL — công thức SQL (1 dòng SinhVien = 1 sinh viên)
    default_segments: [sv_dang_hoc]              # 🔒 trỏ tới segment ở trên — tự lọc "đang học"
    dimensions: [nganh, nam_nhap_hoc]            # 🔒 trỏ tới các chiều ở trên — chỉ được lọc / nhóm theo những chiều này
    aliases: [bao nhiêu sinh viên, số sinh viên, tổng số sinh viên]   # 💬 TÊN GỌI — semantic_match dò để mở nhánh B
    answer_note: Chỉ tính sinh viên đang học     # 💬 TÊN GỌI — câu bắt buộc nói rõ trong câu trả lời
    suggest: ["Có bao nhiêu sinh viên đã tốt nghiệp?", "Có bao nhiêu sinh viên thôi học?"]   # 💬 TÊN GỌI

  so_sv_nhap_hoc:
    label: Số sinh viên nhập học (mọi trạng thái)   # 💬 TÊN GỌI
    description: >                               # 💬 TÊN GỌI
      Đếm sinh viên theo năm nhập học, tính MỌI trạng thái hiện tại (kể cả đã thôi học).
      Dùng cho câu khoá X tuyển được / nhập học bao nhiêu.
    entity: sinh_vien                            # 🔒
    expr: count(*)                               # 🔒 KHỚP CSDL
    dimensions: [nam_nhap_hoc, nganh]            # 🔒 trỏ tới các chiều ở trên
    aliases: [số sinh viên nhập học, tuyển được bao nhiêu]   # 💬 TÊN GỌI
    answer_note: Tính cả sinh viên hiện đã thôi học hoặc bảo lưu   # 💬 TÊN GỌI
```

### Lúc app khởi động, file trên được dựng thành bảng tra trong bộ nhớ [BẢN THỬ]

| Phần trong YAML | Thành | Ví dụ dòng |
|---|---|---|
| `metrics.*.aliases` | Bảng tra alias, loại `metric` | `"bao nhiêu sinh viên" → metric so_sinh_vien` |
| `segments.*.aliases` | Bảng tra alias, loại `segment`, kèm `filter` | `"đang học" → segment sv_dang_hoc (trangThaiHoc = 'Đang học')` |
| `dimensions.*.aliases` | Bảng tra alias, loại `dimension`, **không có** value | `"theo ngành" → dimension nganh` (để **nhóm**) |
| `value_aliases` | Bảng tra alias, loại `dimension`, **có** value | `"cntt" → dimension nganh, value 7480201` (để **lọc**) |
| `entities.*.aliases` | Bảng tra riêng cho bảng | `"sinh viên" → bảng SinhVien` |
| `label` + `description` + `aliases` của chỉ tiêu | Một vector cho mỗi chỉ tiêu (gọi API embedding một lần) | `so_sinh_vien → [-0.0160, -0.0009, …]` |

Bảng tra alias được xếp **cụm dài trước**, kèm sẵn bản bỏ dấu cho người gõ không dấu. Mỗi câu hỏi chỉ việc tra bảng này, không đọc lại file.

---

## 3. Khi nào chạy luồng nào

### 3.1. Các chỗ rẽ nhánh

| # | Ở bước | Điều kiện | Đi đâu |
|---|---|---|---|
| 1 | `faq` | Câu hỏi giống một FAQ với điểm cosine ≥ 0,70 | Trả câu trả lời có sẵn, **kết thúc** |
| 2 | `router` | `intent = knowledge_query` | `knowledge` → LLM trả lời từ quy định → kết thúc |
| | | `intent = ambiguous` | Hỏi lại người dùng → kết thúc |
| | | `intent = greeting` hoặc `out_of_scope` | Câu soạn sẵn → kết thúc |
| | | `intent = data_query` | **`semantic_match`** |
| 3 | `semantic_match` | **① có chỉ tiêu khớp bằng alias** (dòng `kind = metric`, `via = alias`) **VÀ ② `answer_shape` là `number` hoặc `breakdown`** | **Nhánh B** (`metric_plan`) |
| | | Thiếu ① hoặc ② | **Nhánh A** (`schema ∥ knowledge`) |
| 4 | `metric_plan` | LLM chọn được chỉ tiêu **và** qua chốt chặn Python | `compile` |
| | | LLM trả `NONE`, hoặc trượt chốt chặn | Quay về **nhánh A** |
| 5 | `sql_check` | Nhánh A: lỗi cú pháp hoặc lint | Quay lại `sql_gen`, tối đa 3 lần, kèm SQL lần trước |
| | | Nhánh B: SQL do `compile` ghép bị lỗi | Quay về **nhánh A**, ghi log "định nghĩa hỏng" |
| 6 | `data_check` | Nhánh A: lỗi chạy, 0 dòng, toàn NULL | Quay lại `sql_gen`, tối đa 1 lần |
| | | Nhánh B: 0 dòng | **Chấp nhận**: với định nghĩa đã duyệt, 0 là câu trả lời thật |

### 3.2. Hai điều kiện vào nhánh B, giải thích

| Điều kiện | Vì sao |
|---|---|
| ① Có chỉ tiêu khớp **bằng alias** | Nhánh B ghép SQL từ công thức của chỉ tiêu, nên phải **chắc chắn** câu hỏi nói về chỉ tiêu đó. Khớp bằng vector **không tính**, vì điểm vector không phân biệt được: câu "Danh sách sinh viên ngành CNTT" được 0,554 với chỉ tiêu "số sinh viên", cao hơn một câu đúng là hỏi chỉ tiêu (0,453) |
| ② Cần **con số** (`number`, `breakdown`) | Công thức chỉ tiêu luôn là phép gộp (`count`, `avg`…), nên chỉ ra con số. Câu cần danh sách (`list`) hay tra một bản ghi (`lookup`) thì nhánh B không trả lời được |

### 3.3. Ví dụ

| Câu hỏi | ① | ② | Luồng | Ghi chú |
|---|---|---|---|---|
| "Khoá 2023 ngành CNTT có **bao nhiêu sinh viên**?" | ✅ | ✅ `number` | **B** | §5 |
| "**Số sinh viên** đang học theo ngành" | ✅ | ✅ `breakdown` | **B** | |
| "Có **bao nhiêu sinh viên** thôi học?" | ✅ | ✅ `number` | **B** | Segment "thôi học" thay segment mặc định "đang học" |
| "**Bao nhiêu sinh viên** có GPA trên 3.5?" | ✅ | ✅ | B → **A** | `metric_plan` trả `NONE`: chỉ tiêu chưa khai chiều GPA (§7.4) |
| "Danh sách sinh viên ngành CNTT đang học" | ❌ | `list` | **A** | §6 |
| "Danh sách sinh viên **nhập học** năm 2023" | ✅ | ❌ `list` | **A** | Khớp alias nhưng cần danh sách |
| "Khoá 2023 tuyển được **mấy em**?" | ❌ | `number` | **A** | Chỉ khớp vector; log gợi ý thêm alias "tuyển được" |
| "Giám đốc Học viện là ai?" | — | — | `faq` hoặc `knowledge_query` | Không phải câu hỏi dữ liệu |

---

## 4. Phần chung: từ lúc gửi câu hỏi tới `semantic_match`

Ví dụ: **"Khoá 2023 ngành CNTT có bao nhiêu sinh viên?"**, gửi qua `/qldt/chat`.

### Bước 0 — API tạo state ban đầu

```json
{"user_query": "Khoá 2023 ngành CNTT có bao nhiêu sinh viên?", "session_id": "abc-123", "domain": "qldt", "history": []}
```

### Bước 1 — `faq` (không LLM) [THẬT]

| | |
|---|---|
| Đầu vào | `user_query` |
| Làm gì | Embed câu hỏi, tìm trong `faq_collection`; điểm ≥ 0,70 thì trả câu trả lời có sẵn và kết thúc |
| Đầu ra | `{}`: không khớp, đi tiếp |

### Bước 2 — `router` (LLM, lượt 1)

| | |
|---|---|
| Đầu vào | `user_query`, `history` = `[]`, `domain` = `"qldt"` |
| Làm gì | Một lượt LLM: phân loại câu hỏi, viết lại câu hỏi cho đầy đủ, đoán dạng câu trả lời |

Đầu ra **[THẬT]** 4 trường đầu, **[DỰ KIẾN]** 2 trường cuối:
```json
{
  "intent": "data_query",
  "domain": "qldt",
  "domain_reasoning": "Được chỉ định bởi endpoint.",
  "clarification_question": null,
  "standalone_query": "Khoá 2023 ngành CNTT có bao nhiêu sinh viên?",
  "answer_shape": "number"
}
```

`standalone_query` giống câu gốc vì đây là câu đầu phiên. Với câu nối tiếp như "Còn ngành ATTT thì sao?", trường này thành câu đầy đủ "Có bao nhiêu sinh viên ngành An toàn thông tin nhập học năm 2023?". Lần chạy thật cho thấy nếu không viết lại, `schema` chỉ chọn được bảng `Nganh` và thiếu bảng `SinhVien`.

### Bước 3 — `semantic_match` (không LLM) [BẢN THỬ]

**Đầu vào:**
- Từ state: `standalone_query`, `answer_shape` = `"number"`, `domain` = `"qldt"`.
- Từ bộ nhớ: bảng tra alias, bảng tra alias của bảng, vector chỉ tiêu (đã dựng từ YAML ở §2).

**Làm gì:**
1. Bắt năm bằng mẫu cố định: "khoá 2023" → 2023.
2. Dò alias, cụm dài trước, khớp thì ghi nhận rồi gạch đi:
   ```
   "khoá 2023 ngành cntt có bao nhiêu sinh viên"
   → "# ngành cntt có bao nhiêu sinh viên"     gạch "khoá 2023"          → năm 2023
   → "# ngành cntt có #"                        gạch "bao nhiêu sinh viên" → chỉ tiêu so_sinh_vien
   → "# ngành # có #"                           gạch "cntt"                → ngành 7480201
   ```
3. Dò riêng alias của bảng: "sinh viên" → `SinhVien`, "ngành" → `Nganh`.
4. Embed câu hỏi, so với vector các chỉ tiêu: `so_sv_nhap_hoc` được 0,459, nên thêm vào làm lựa chọn.
5. Kiểm tra hai điều kiện ở §3: ① có (`so_sinh_vien` khớp alias), ② có (`number`), nên đi **nhánh B**.

**Đầu ra:**
```json
{
  "query_vector": [-0.0311, -0.0274, 0.0159, "… 1536 số"],
  "semantic_hits": [
    {"kind": "dimension", "key": "nam_nhap_hoc",   "matched": "khoá 2023",           "via": "regex", "value": 2023},
    {"kind": "metric",    "key": "so_sinh_vien",   "matched": "bao nhiêu sinh viên", "via": "alias"},
    {"kind": "dimension", "key": "nganh",          "matched": "cntt",                "via": "alias", "value": "7480201"},
    {"kind": "entity",    "key": "sinh_vien",      "matched": "sinh viên",           "via": "alias"},
    {"kind": "entity",    "key": "nganh",          "matched": "ngành",               "via": "alias"},
    {"kind": "metric",    "key": "so_sv_nhap_hoc", "matched": "",                    "via": "vector", "score": 0.459}
  ],
  "metric_shortlist": ["so_sinh_vien", "so_sv_nhap_hoc"],
  "semantic_route": "metric_plan",
  "semantic_reason": "khớp alias chỉ tiêu ['so_sinh_vien']; answer_shape=number"
}
```

| Trường | Ý nghĩa | Ai dùng |
|---|---|---|
| `query_vector` | Vector của câu hỏi | `schema`, `knowledge`, few-shot dùng lại, khỏi embed lần nữa |
| `semantic_hits` | Mọi thứ dò được | `metric_plan` (nhánh B); `schema`, `sql_gen`, `sql_check` (nhánh A) |
| `metric_shortlist` | Chỉ tiêu đưa cho `metric_plan`; rỗng nếu đi nhánh A | `metric_plan` |
| `semantic_route` | `"metric_plan"` hoặc `"retrieval"` (nhánh A) | Hàm rẽ nhánh trong `builder.py` |
| `semantic_reason` | Lý do rẽ | Log |

---

## 5. Nhánh B: chỉ tiêu đã duyệt

Tiếp tục câu **"Khoá 2023 ngành CNTT có bao nhiêu sinh viên?"**.

### Bước 4 — `metric_plan` (LLM, lượt 2, chỉ được chọn) [BẢN THỬ]

**Đầu vào:**
- Từ state: `standalone_query`, `metric_shortlist`, `semantic_hits` có giá trị.
- Từ YAML, chỉ phần của 2 chỉ tiêu trong danh sách: `label`, `description`, chiều cho phép, segment mặc định. **Không** có tên bảng, tên cột hay SQL.

**Message 1 (system):**
```
Bạn chọn CHỈ TIÊU đã duyệt để trả lời câu hỏi số liệu. Bạn KHÔNG viết SQL. Chỉ được chọn trong danh sách cho sẵn.
Đọc kỹ mô tả để phân biệt các chỉ tiêu gần giống. Trả metric = "NONE" nếu câu cần danh sách/tra cứu, hoặc có điều kiện/phép tính
không biểu diễn được bằng một chỉ tiêu với các chiều và segment cho phép. Segment người hỏi nêu sẽ THAY THẾ segment mặc định cùng cột.
filters: lọc theo chiều đã có giá trị. group_by: chiều cần chia nhóm. segments: chỉ ghi segment người hỏi NÊU RÕ.
```

**Message 2 (user):**
```
CÂU HỎI: Khoá 2023 ngành CNTT có bao nhiêu sinh viên?

CHỈ TIÊU ĐƯỢC CHỌN:
- so_sinh_vien: Số sinh viên đang học. Chỉ sinh viên Đang học. Không tính bảo lưu, chưa phân lớp, đã tốt nghiệp, thôi học. Hỏi theo khoá tuyển sinh (khoá X tuyển/nhập học bao nhiêu) thì dùng so_sv_nhap_hoc. | chiều cho phép: ['nganh', 'nam_nhap_hoc'] | mặc định lọc: ['sv_dang_hoc']
- so_sv_nhap_hoc: Số sinh viên nhập học (mọi trạng thái). Đếm sinh viên theo năm nhập học, tính MỌI trạng thái hiện tại (kể cả đã thôi học). Dùng cho câu khoá X tuyển được / nhập học bao nhiêu. | chiều cho phép: ['nam_nhap_hoc', 'nganh'] | mặc định lọc: không

CHIỀU:
- nganh: Ngành
- nam_nhap_hoc: Năm nhập học (số nguyên)

SEGMENT:
- sv_dang_hoc: Sinh viên đang học
- sv_thoi_hoc: Sinh viên thôi học

ĐÃ NHẬN RA TRONG CÂU:
- nam_nhap_hoc = 2023 (từ "khoá 2023")
- nganh = '7480201' (từ "cntt")
```

**Khuôn đầu ra bắt buộc (JSON schema):** `metric` ∈ {`so_sinh_vien`, `so_sv_nhap_hoc`, `NONE`}; `segments` ⊆ {`sv_dang_hoc`, `sv_thoi_hoc`}; `filters[].dimension` và `group_by` ⊆ {`nganh`, `nam_nhap_hoc`}; `filters[].op` ∈ {`=`, `in`, `>`, `>=`, `<`, `<=`, `between`}.

**LLM trả về:**
```json
{
  "ly_do": "Câu hỏi hỏi số sinh viên của khóa 2023 ngành CNTT, tức đếm theo năm nhập học và ngành, không nhấn mạnh trạng thái đang học hay thôi học. Vì vậy dùng chỉ tiêu số_sv_nhap_hoc với bộ lọc năm nhập học 2023 và ngành CNTT.",
  "metric": "so_sv_nhap_hoc",
  "segments": [],
  "filters": [
    {"dimension": "nam_nhap_hoc", "op": "=", "value": "2023"},
    {"dimension": "nganh", "op": "=", "value": "7480201"}
  ],
  "group_by": [],
  "order": null,
  "limit": null
}
```

**Chốt chặn bằng Python:**

| Kiểm tra | Kết quả |
|---|---|
| `metric` khác `NONE` | ✅ |
| `nam_nhap_hoc`, `nganh` nằm trong chiều cho phép của `so_sv_nhap_hoc` | ✅ |
| 2023 là số năm hợp lệ | ✅ |
| `7480201` là giá trị có trong `value_aliases` | ✅ |
| Segment người hỏi trùng cột với segment mặc định | Không có; giữ nguyên |

**Đầu ra:**
```json
{
  "metric_choice": {
    "metric": "so_sv_nhap_hoc",
    "filters": [
      {"dimension": "nam_nhap_hoc", "op": "=", "value": "2023"},
      {"dimension": "nganh", "op": "=", "value": "7480201"}
    ],
    "group_by": [],
    "order": null,
    "limit": null,
    "segments_applied": []
  },
  "metric_route": "compile",
  "metric_guard": "qua mọi kiểm tra"
}
```

LLM chọn `so_sv_nhap_hoc` (tính mọi trạng thái), **không** chọn `so_sinh_vien` (chỉ đang học), dù câu hỏi chứa đúng cụm "bao nhiêu sinh viên". Lý do là nó đọc câu *"Hỏi theo khoá tuyển sinh thì dùng so_sv_nhap_hoc"* trong `description`. Nếu chọn nhầm, kết quả sẽ là **976** thay vì **1.005**, và không có lỗi nào được báo.

Ghi chú: lần chạy thử dùng giá trị lọc theo tên ngành ('Công nghệ thông tin'). Ở đây trình bày theo YAML §2 (lọc theo mã). Với câu này, hai cách cho **cùng kết quả 1.005**, vì bản SCU không có sinh viên nhập học năm 2023.

### Bước 5 — `compile` (không LLM) [BẢN THỬ]

**Đầu vào:** `metric_choice`, file YAML (`entity` và `expr` của chỉ tiêu; `column` của chiều; `relationships`).

**Làm gì:** tra YAML từng mảnh rồi ghép:
```
metric so_sv_nhap_hoc → entity sinh_vien → FROM SinhVien AS sinh_vien
                      → expr count(*)    → SELECT count(*)
filter nam_nhap_hoc   → sinh_vien.namNhapHoc, cùng bảng → WHERE sinh_vien.namNhapHoc = 2023
filter nganh          → nganh.ma, khác bảng → via sv_nganh → JOIN Nganh AS nganh ON sinh_vien.maNganh = nganh.ma
                                                         → AND nganh.ma = '7480201'
segments_applied = [] → không thêm điều kiện trạng thái
```

**Đầu ra:**
```json
{
  "generated_sql": "SELECT count(*) AS so_sv_nhap_hoc\nFROM SinhVien AS sinh_vien\nJOIN Nganh AS nganh ON sinh_vien.maNganh = nganh.ma\nWHERE sinh_vien.namNhapHoc = 2023\n  AND nganh.ma = '7480201'",
  "final_sql": "SELECT count(*) AS so_sv_nhap_hoc\nFROM SinhVien AS sinh_vien\nJOIN Nganh AS nganh ON sinh_vien.maNganh = nganh.ma\nWHERE sinh_vien.namNhapHoc = 2023\n  AND nganh.ma = '7480201'",
  "sql_source": "metric",
  "metric_spec": {"metric": "so_sv_nhap_hoc", "filters": [{"dimension": "nam_nhap_hoc", "op": "=", "value": "2023"}, {"dimension": "nganh", "op": "=", "value": "7480201"}], "group_by": [], "order": null, "limit": null, "segments_applied": []},
  "semantic_version": "chưa có (bản thử)"
}
```

### Bước 6 — `sql_check` [THẬT]

| | |
|---|---|
| Đầu vào | `generated_sql`, `domain` |
| Làm gì | Chặn lệnh ghi + `EXPLAIN` một lần |

```json
{
  "sql_correction": {"is_valid": true, "issues": [], "fixed_sql": "SELECT count(*) AS so_sv_nhap_hoc\nFROM SinhVien AS sinh_vien\nJOIN Nganh AS nganh ON sinh_vien.maNganh = nganh.ma\nWHERE sinh_vien.namNhapHoc = 2023\n  AND nganh.ma = '7480201'"},
  "final_sql": "SELECT count(*) AS so_sv_nhap_hoc\nFROM SinhVien AS sinh_vien\nJOIN Nganh AS nganh ON sinh_vien.maNganh = nganh.ma\nWHERE sinh_vien.namNhapHoc = 2023\n  AND nganh.ma = '7480201'"
}
```

### Bước 7 — `execute` [THẬT]

| | |
|---|---|
| Đầu vào | `final_sql`, `domain` |

```json
{"query_result": [{"so_sv_nhap_hoc": 1005}], "row_count": 1, "execution_time_ms": 8.77, "executor_error": null}
```

### Bước 8 — `data_check` [THẬT]

| | |
|---|---|
| Đầu vào | `query_result`, `row_count`, `executor_error`, `data_retry_count`, `final_sql` |

```json
{"data_check_is_valid": true, "data_check_issues": []}
```

### Bước 9 — `chart` [THẬT]

| | |
|---|---|
| Đầu vào | `query_result`, `user_query`, `intent` |

```json
{
  "chart_config": {"chart_type": "number", "x_axis": null, "y_axis": null, "group_by": null, "title": "Khoá 2023 ngành CNTT có bao nhiêu sinh viên?", "x_label": null, "y_label": null},
  "chart_data": [{"so_sv_nhap_hoc": 1005}],
  "column_profiles": [{"col_name": "so_sv_nhap_hoc", "inferred_type": "integer", "role": "measure", "n_unique": 1, "has_nulls": false}]
}
```

### Bước 10 — `answer` (LLM, lượt 3)

| | |
|---|---|
| Đầu vào | `user_query`, `intent`, `query_result`, `row_count`, `chart_config`; **[DỰ KIẾN]** cộng `metric_spec` và `answer_note` của chỉ tiêu |

Đầu ra **[THẬT]**, node hiện tại chưa đọc `answer_note`:
```json
{"answer": "Khóa 2023 ngành CNTT có 1.005 sinh viên.", "answer_format": "text"}
```
Đầu ra **[DỰ KIẾN]**, khi đã đọc `answer_note`:
```json
{"answer": "Khoá 2023 ngành Công nghệ thông tin có 1.005 sinh viên nhập học (tính cả sinh viên hiện đã thôi học hoặc bảo lưu).", "answer_format": "text"}
```

### So với hệ thống hiện tại trên cùng câu hỏi [THẬT]

| | Hệ thống hiện tại | Nhánh B |
|---|---|---|
| "CNTT" được hiểu là | `n.ten ILIKE '%CNTT%'` (đoán) | `nganh.ma = '7480201'` (tra YAML) |
| Kết quả | **0**, hoặc 1.005 tuỳ lần chạy | **1.005**, lần nào cũng vậy |
| Lượt LLM | 4 | 3 |

---

## 6. Nhánh A: LLM tự viết SQL

Ví dụ: **"Danh sách sinh viên ngành CNTT đang học"**. Router trả `answer_shape = list`; `semantic_match` không thấy chỉ tiêu nào khớp alias, nên đi nhánh A. Mỗi bước dưới đây so **hệ thống hiện tại** với **nhánh A khi có mức A**.

### Bước 3 — `semantic_match` [BẢN THỬ]

```json
{
  "semantic_hits": [
    {"kind": "segment",   "key": "sv_dang_hoc", "matched": "đang học",  "via": "alias", "filter": "trangThaiHoc = 'Đang học'"},
    {"kind": "dimension", "key": "nganh",       "matched": "cntt",      "via": "alias", "value": "7480201"},
    {"kind": "entity",    "key": "sinh_vien",   "matched": "sinh viên", "via": "alias"},
    {"kind": "entity",    "key": "nganh",       "matched": "ngành",     "via": "alias"}
  ],
  "metric_shortlist": [],
  "semantic_route": "retrieval",
  "semantic_reason": "không có chỉ tiêu khớp alias; answer_shape=list"
}
```

Không vào `metric_plan`, nhưng `semantic_hits` **vẫn được dùng** ở các bước sau.

### Bước 4 — `schema` ∥ `knowledge` [THẬT]

| Node | Đầu vào | Đầu ra |
|---|---|---|
| `schema` | `standalone_query`, `domain`; **[MỨC A]** cộng `semantic_hits` loại `entity` để ép đúng bảng | `relevant_tables: ["SinhVien", "Nganh"]`; `schema_context`: SinhVien 113 cột, 13 khoá ngoại, 1 dòng mẫu; Nganh 52 cột, 4 khoá ngoại, 1 dòng mẫu |
| `knowledge` | `standalone_query`, `intent` | `{"knowledge_context": "", "business_context": []}` (kho đang trống) |

### Bước 5 — `sql_gen` (LLM)

**Đầu vào:** `user_query`, `schema_context`, `business_context`, `history`, 3 câu few-shot; **[MỨC A]** cộng khối định nghĩa dựng từ `semantic_hits`:
```
### ĐỊNH NGHĨA NGHIỆP VỤ ĐÃ DUYỆT
- "đang học" = SinhVien.trangThaiHoc = 'Đang học'
  (giá trị hợp lệ: 'Đang học', 'Đã tốt nghiệp', 'Thôi học', 'Chưa phân lớp', 'Bảo lưu')
- "cntt" = Nganh.ma = '7480201'. JOIN chuẩn: SinhVien.maNganh = Nganh.ma. Dùng đúng giá trị này, không dùng ILIKE.
```

**Đầu ra, hai lần chạy:**

| | Hiện tại [THẬT] | Có khối định nghĩa [BẢN THỬ] |
|---|---|---|
| `generated_sql` | `SELECT sv.ma AS maSinhVien, sv.ten AS hoTen, n.ten AS tenNganh FROM SinhVien AS sv INNER JOIN Nganh AS n ON sv.maNganh = n.ma WHERE n.ten ILIKE '%CNTT%' AND sv.trangThaiHoc = 'Đang học' ORDER BY sv.ma ASC LIMIT 100` | `SELECT sv.ma AS maSinhVien, sv.ten AS hoTen, n.ten AS tenNganh FROM SinhVien AS sv INNER JOIN Nganh AS n ON sv.maNganh = n.ma WHERE sv.trangThaiHoc = 'Đang học' AND n.ma = '7480201' ORDER BY sv.ma ASC LIMIT 100` |

### Bước 6 — `sql_check`

| | Hiện tại [THẬT] | Mức A [DỰ KIẾN] |
|---|---|---|
| Kiểm tra | Chặn lệnh ghi + `EXPLAIN` | `EXPLAIN` + **lint** theo YAML: giá trị lọc có thật, JOIN theo quan hệ đã khai, không SELECT cột PII |
| Đầu ra | `{"is_valid": true, "issues": []}` cho cả hai câu SQL | Với SQL hiện tại: `is_valid: false`, issue "`n.ten ILIKE '%CNTT%'` không khớp ngành nào; dùng `n.ma = '7480201'`", nên quay lại `sql_gen` **trước khi chạy** |

### Bước 7 — `execute` [THẬT]

| | Hiện tại | Có khối định nghĩa |
|---|---|---|
| Đầu ra | `{"row_count": 0, "execution_time_ms": 35.7, "executor_error": null}` | `{"row_count": 100, "columns": ["maSinhVien", "hoTen", "tenNganh"], "execution_time_ms": 47.83, "executor_error": null}` |

### Bước 8 — `data_check` [THẬT]

| | Hiện tại | Có khối định nghĩa |
|---|---|---|
| Đầu ra | `{"data_check_is_valid": false, "data_check_issues": ["Câu SQL chạy được nhưng trả về 0 dòng. Nguyên nhân thường gặp: JOIN sai khoá …, điều kiện WHERE so sánh với giá trị enum không tồn tại … Hãy rà lại điều kiện JOIN và WHERE …"]}` | `{"data_check_is_valid": true, "data_check_issues": []}` |
| Đi tiếp | Quay lại `sql_gen` lần 2, chỉ với lời nhắc chung chung | `chart` |

**[MỨC A]** khi ra 0 dòng, `data_check` **thăm dò từng điều kiện**: chạy riêng `count()` cho `n.ten ILIKE '%CNTT%'`, thấy ra 0, lấy vài tên ngành thật rồi gửi về `sql_gen` đúng điều kiện sai.

### Bước 9, 10 — `chart` → `answer`

| Node | Đầu ra |
|---|---|
| `chart` [THẬT] | `chart_type: "table"`: danh sách nên hiện dạng bảng |
| `answer` | Câu trả lời tiếng Việt kèm bảng. **[MỨC A]** nêu thêm điều kiện đã áp dụng: "sinh viên đang học, ngành Công nghệ thông tin (mã 7480201)" |

---

## 7. Các luồng khác

### 7.1. Khớp FAQ

```
faq: câu hỏi giống FAQ ≥ 0,70 → {"intent": "faq_answered", "answer": "<câu trả lời đã lưu>", "answer_format": "text", "recommend_questions": [...]} → KẾT THÚC
```
Không gọi LLM. **Hiện không bao giờ xảy ra**: kho `faq_collection` trên Qdrant đang trống, dù DB có 5 FAQ.

### 7.2. `knowledge_query` [THẬT]

Ví dụ "Điểm hệ 10 đổi sang hệ 4 thế nào?":
```
router    → {"intent": "knowledge_query"}
knowledge → tìm 5 đoạn trong knowledge_collection
              có đoạn liên quan → LLM viết câu trả lời theo prompt "chỉ dựa vào tài liệu, không bịa" → KẾT THÚC
              không có          → {"knowledge_context": "", "answer": "Xin lỗi, tôi chưa tìm thấy thông tin liên quan…"} → KẾT THÚC
```
Hiện ra câu "chưa tìm thấy" vì kho `knowledge_collection` trống, dù DB có sẵn quy định "thang điểm 4" trả lời đúng câu này.

### 7.3. `ambiguous`, `greeting`, `out_of_scope` [THẬT]

| Intent | Đầu ra | LLM |
|---|---|---|
| `ambiguous` | `answer` = `clarification_question` do router viết | Chỉ lượt router |
| `greeting` | "Chào bạn! Tôi là trợ lý phân tích dữ liệu…" | Chỉ lượt router |
| `out_of_scope` | "Xin lỗi, câu hỏi này nằm ngoài phạm vi hệ thống…" | Chỉ lượt router |

### 7.4. Nhánh B quay về nhánh A [BẢN THỬ]

Câu "Bao nhiêu sinh viên có GPA trên 3.5?":
```
semantic_match → khớp alias "bao nhiêu sinh viên" → metric_plan
metric_plan    → LLM trả {"ly_do": "Câu hỏi yêu cầu lọc theo GPA > 3.5 nhưng không có chiều GPA trong danh sách cho phép…", "metric": "NONE"}
               → {"metric_choice": null, "metric_route": "retrieval"} → NHÁNH A (schema ∥ knowledge → sql_gen …)
```
Câu hỏi vẫn được trả lời qua nhánh A; chỉ tốn thêm một lượt LLM. Thêm chiều `gpa_tich_luy` vào YAML thì lần sau câu này đi được nhánh B.

---

## 8. Số lượt gọi LLM

| Luồng | Lượt LLM | Gồm |
|---|:---:|---|
| Khớp FAQ | 0 | — |
| `greeting`, `out_of_scope`, `ambiguous` | 1 | router |
| `knowledge_query` | 2 | router, knowledge |
| Nhánh A | 4 | router, schema (chọn bảng), sql_gen, answer |
| Nhánh A, phải sửa SQL | 5–8 | thêm mỗi lần quay lại `sql_gen` |
| **Nhánh B** | **3** | router, metric_plan, answer |
| Nhánh B rồi quay về A | 5 | router, metric_plan, schema, sql_gen, answer |

---

## 9. Những điểm cần biết

| Điểm | Ảnh hưởng | Xử lý |
|---|---|---|
| Router chưa có `standalone_query`, `answer_shape`; chưa có `semantic_match`, `metric_plan`, `compile` | Các bước này là bản thử hoặc dự kiến | Lộ trình mức A rồi mức B |
| Kho `faq_collection`, `knowledge_collection` trên Qdrant đang trống | `faq` không bao giờ khớp; `knowledge` luôn rỗng | Đẩy lại 5 FAQ và 8 quy định từ DB lên Qdrant; sửa đồng bộ Google Sheet (lỗi "Trang tính 1") |
| LLM tự thêm `LIMIT 100` ở nhánh A | `row_count = 100` trong khi thực tế 10.101 sinh viên; `answer` có thể nói sai tổng số | Thêm cờ `truncated` để câu trả lời ghi "hiển thị 100 trong tổng số …" |
| Alias ngắn trùng chữ thường khi bỏ dấu (ví dụ "it" trùng "ít") | "Ngành nào ít sinh viên nhất?" có thể bị hiểu thành lọc ngành CNTT | Không dùng alias dưới 3 ký tự; validator cảnh báo |
| `namNhapHoc` chỉ có dữ liệu 2022–2024 | Hỏi năm cũ hơn ra 0 | Ghi chú ở dimension để câu trả lời nói rõ |
