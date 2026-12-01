# Quy trình: từ đề xuất của người nghiệp vụ đến semantic layer (YAML)

> Cập nhật: **2026-10-19**.
>
> Tài liệu liên quan:
> - [LUONG_DE_XUAT_SEMANTIC_LAYER.md](LUONG_DE_XUAT_SEMANTIC_LAYER.md) — semantic layer được các node trong pipeline hỏi đáp dùng thế nào
> - [plan_semantic_layer.md](plan_semantic_layer.md) — định dạng YAML, bảy quy tắc kiểm tra, vòng đời duyệt ở giai đoạn có đăng nhập
>
> Tài liệu này mô tả phần **trước** đó: kiến thức nghiệp vụ được thu thập và chuyển thành YAML như thế nào.

## Mục lục

1. [Tóm tắt](#1-tóm-tắt)
2. [Ai làm gì](#2-ai-làm-gì)
3. [Luồng tổng](#3-luồng-tổng)
4. [Trang nhập đề xuất](#4-trang-nhập-đề-xuất)
5. [Chuyển đề xuất sang YAML: bốn lớp](#5-chuyển-đề-xuất-sang-yaml-bốn-lớp)
6. [Ví dụ chạy thật trên DB qldt](#6-ví-dụ-chạy-thật-trên-db-qldt)
7. [Ô trên form ứng với trường YAML nào](#7-ô-trên-form-ứng-với-trường-yaml-nào)
8. [Đã làm và chưa làm](#8-đã-làm-và-chưa-làm)
9. [Lưu ý vận hành](#9-lưu-ý-vận-hành)

---

## 1. Tóm tắt

- Hệ thống hỏi đáp thiếu nhất là **nghĩa nghiệp vụ**: "tổng số sinh viên" chỉ tính người đang học, "lượt học" đếm trên bảng điểm, "CNTT" là ngành nào. Kiến thức này không có trong DB mà nằm trong đầu người Phòng Đào tạo.
- Người nghiệp vụ nhập kiến thức đó **bằng lời** trên trang `/manage_semantic`. Họ không cần biết DB có bảng hay cột nào.
- Kỹ thuật chuyển đề xuất thành YAML qua **bốn lớp**: so khớp từ → LLM chọn → hỏi DB → người duyệt. Không lớp nào đủ tin cậy một mình; mỗi lớp bắt một loại lỗi mà lớp khác bỏ sót.
- Đề xuất **không có hiệu lực** với câu trả lời cho tới khi đã vào YAML. Vì vậy trang nhập chưa cần đăng nhập.

---

## 2. Ai làm gì

| Vai trò | Biết gì | Làm gì |
|---|---|---|
| **Người nghiệp vụ** | Con số tính thế nào, tính ai, gọi bằng tên gì, hay hỏi câu gì | Nhập đề xuất bằng lời; trả lời khi kỹ thuật hỏi lại |
| **Máy** | Danh sách bảng, cột, giá trị thật trong DB | Ghép chữ vào khung YAML, tìm ứng viên, chạy SQL kiểm tra |
| **Kỹ thuật** | Cấu trúc DB, cách hệ thống dùng YAML | Chọn ứng viên đúng, điền YAML, đổi trạng thái đề xuất |

Người nghiệp vụ và kỹ thuật gặp nhau ở trạng thái **"Cần hỏi thêm"**: kỹ thuật tra DB thấy chỗ không khớp thì hỏi lại bằng lời thường.

---

## 3. Luồng tổng

```mermaid
flowchart TD
  U["Người nghiệp vụ<br/>nhập trên /manage_semantic"] --> T[("Bảng semantic_proposal<br/>Postgres nội bộ<br/>trạng thái: Mới")]
  T --> S["scripts/proposals_to_yaml.py<br/>ghép chữ vào khung YAML"]
  S --> L1["Lớp 1 · So khớp từ<br/>tìm RỘNG mọi ứng viên"]
  L1 --> L2["Lớp 2 · LLM<br/>chọn trong ứng viên, hiểu nghĩa câu"]
  L2 --> L3["Lớp 3 · Hỏi DB<br/>chạy SQL, đối chiếu số liệu"]
  L3 --> L4{"Lớp 4 · Kỹ thuật duyệt"}
  L4 -->|"khớp"| Y["config/semantic/qldt.yml"]
  Y --> D["Đổi trạng thái:<br/>Đã đưa vào hệ thống"]
  L4 -->|"không khớp / chưa rõ"| Q["Đổi trạng thái: Cần hỏi thêm<br/>+ câu hỏi bằng lời"]
  Q --> U2["Người nghiệp vụ sửa đề xuất"]
  U2 -->|"tự quay về Mới"| T
  L4 -->|"không dùng"| B["Đổi trạng thái: Bỏ<br/>+ lý do"]

  classDef done fill:#e6f4ea,stroke:#1e8e3e,color:#000
  classDef manual fill:#e8f0fe,stroke:#1a73e8,color:#000
  classDef todo fill:#fff4e5,stroke:#e8710a,stroke-dasharray:5 3,color:#000
  class U,T,S,D,Q,U2,B done
  class L4 manual
  class L1,L2,L3,Y todo
```

Ô xanh lá là đã có. Ô xanh dương là đang làm tay. Ô cam viền đứt là chưa làm, mới có bản thử, hoặc chưa tạo (xem §8).

Bản ASCII:

```
 Người nghiệp vụ ──nhập──► semantic_proposal (Mới)
                                   │
                                   ▼
                     proposals_to_yaml.py  (ghép chữ vào khung, phần kỹ thuật để TODO)
                                   │
                                   ▼
   Lớp 1 So khớp từ  ──►   Lớp 2 LLM chọn   ──►   Lớp 3 Hỏi DB
   (tìm ứng viên)          (hiểu nghĩa câu)        (chạy SQL kiểm chứng)
                                                         │
                                                         ▼
                                              Lớp 4 Kỹ thuật duyệt
                                    ┌────────────────┼────────────────┐
                                  khớp          chưa rõ / lệch      không dùng
                                    │                │                 │
                              ghi YAML         Cần hỏi thêm          Bỏ
                         Đã đưa vào hệ thống        │
                                                    ▼
                                    người nghiệp vụ sửa → tự về Mới
```

---

## 4. Trang nhập đề xuất

**Địa chỉ:** `http://192.168.30.28:8388/manage_semantic` (cũng mở được qua `/static/manage_semantic.html`).

### 4.1. Bốn tab nhập liệu và tab hướng dẫn

| Tab | Người nghiệp vụ nhập | Ô bắt buộc |
|---|---|---|
| **Chỉ tiêu** | Một con số hay cần xem | Chủ đề, Tên, Cách tính, Tính những ai, Không tính những ai, ít nhất 2 câu hỏi mẫu, Người nhập |
| **Viết tắt, tên gọi** | Cách gọi khác của một giá trị (CNTT → Công nghệ thông tin) | Chủ đề, Loại, Tên đầy đủ, ít nhất 1 cách gọi khác, Người nhập |
| **Thuật ngữ dễ nhầm** | Từ hai người có thể hiểu khác nhau ("học lực") | Chủ đề, Thuật ngữ, Cách hiểu đúng, Người nhập |
| **Câu hỏi hay hỏi** | Câu thật sự cần hỏi, kèm kết quả mong đợi | Chủ đề, Câu hỏi, Câu trả lời mong đợi, Người nhập |
| **Hướng dẫn** | — | Mục đích, phạm vi, trạng thái; bảng "nên viết / không nên" cho tab Chỉ tiêu và Viết tắt; ví dụ cho hai tab còn lại |

Thiết kế có chủ ý:

- **Hỏi bằng lời thường.** Form không dùng chữ "dimension", "segment", "measure". Ô "Tính những ai" và "Có thể xem theo" được kỹ thuật dịch sang segment và dimension.
- **Xin cả câu hỏi mẫu, không xin từ khoá.** Alias được rút từ câu thật, tránh alias quá chung như "sinh viên".
- **"Số liệu tham khảo"** để đối chiếu ở lớp 3. Đây là cách nhanh nhất phát hiện định nghĩa sai.

### 4.2. Trạng thái

| Trạng thái | Nghĩa | Ai đổi |
|---|---|---|
| `moi` — Mới | Đã gửi, chờ kỹ thuật xem | Tự động khi tạo |
| `can_hoi_them` — Cần hỏi thêm | Kỹ thuật có câu hỏi, ghi ở "Phản hồi của kỹ thuật" | Kỹ thuật |
| `da_dua_vao` — Đã đưa vào hệ thống | Đã chép vào YAML | Kỹ thuật |
| `bo` — Bỏ | Không dùng, lý do ghi ở phản hồi | Kỹ thuật |

Quy tắc trong API:

- Người nhập sửa một đề xuất đang `can_hoi_them` thì đề xuất **tự quay về `moi`**.
- Đề xuất `da_dua_vao` hoặc `bo` **không sửa được nội dung nữa**: `PUT` trả 409; muốn đổi thì tạo đề xuất mới.
- Vì chưa có đăng nhập, `PATCH /review` vẫn đổi được trạng thái của mọi đề xuất (kể cả đưa đề xuất đã khoá về `moi`), và `DELETE` vẫn xoá được.

### 4.3. API

Tiền tố `/api/v1/semantic-proposals`:

| Phương thức | Đường dẫn | Việc |
|---|---|---|
| GET | `/options` | Danh sách chọn cho form: domain, chủ đề, chiều, loại viết tắt, mức độ, trạng thái |
| GET | (gốc tiền tố) | Danh sách đề xuất, lọc `kind`, `status`, `domain` |
| POST | (gốc tiền tố) | Tạo đề xuất; kiểm tra payload theo `kind` |
| PUT | `/{id}` | Người nhập sửa nội dung |
| PATCH | `/{id}/review` | Kỹ thuật đổi trạng thái, ghi phản hồi |
| DELETE | `/{id}` | Xoá |
| GET | `/export` | Gom đề xuất theo loại, phẳng hoá payload. Mặc định chỉ `moi`; `?status=tat_ca` để lấy tất cả |

### 4.4. File

| File | Vai trò |
|---|---|
| [api/models/semantic_proposal.py](../../api/models/semantic_proposal.py) | Bảng `semantic_proposal`; nội dung riêng từng loại nằm trong cột `payload` (JSONB) nên đổi ô trên form không cần migration |
| [api/schemas/semantic_proposal.py](../../api/schemas/semantic_proposal.py) | Kiểm tra payload theo loại, thông báo lỗi tiếng Việt; danh sách chọn (chủ đề, chiều…) |
| [api/routers/semantic_proposal.py](../../api/routers/semantic_proposal.py) | API ở §4.3 |
| [db/migrations/versions/b7d2e4a91c3f_add_semantic_proposal.py](../../db/migrations/versions/b7d2e4a91c3f_add_semantic_proposal.py) | Migration, nối sau `a3c9e5f1d2b7` |
| [static/manage_semantic.html](../../static/manage_semantic.html) | Trang nhập liệu |
| [scripts/proposals_to_yaml.py](../../scripts/proposals_to_yaml.py) | Sinh bản nháp YAML từ đề xuất |
| `main.py`, `db/migrations/env.py` | Đăng ký router, route `/manage_semantic`, import model cho alembic |

Dòng import model trong `env.py` là bắt buộc. Thiếu nó, `alembic revision --autogenerate` sẽ sinh lệnh xoá bảng, giống lỗi từng xảy ra ở revision `fc74da33ac26`.

---

## 5. Chuyển đề xuất sang YAML: bốn lớp

```mermaid
flowchart LR
  P["Đề xuất bằng lời<br/>'Đếm số sinh viên,<br/>không tính thôi học'"] --> L1
  L1["Lớp 1 · So khớp từ<br/>tìm RỘNG"] -->|"ứng viên:<br/>bảng, cột, giá trị"| L2
  L2["Lớp 2 · LLM<br/>chọn trong ứng viên"] -->|"lựa chọn + lý do<br/>+ chỗ chưa chắc"| L3
  L3["Lớp 3 · Hỏi DB<br/>chạy SQL kiểm chứng"] -->|"kết quả + số liệu"| L4
  L4["Lớp 4 · Kỹ thuật duyệt"] --> Y["YAML"]
```

| Lớp | Giỏi | Dở | Bắt được lỗi gì |
|---|---|---|---|
| 1. So khớp từ | Tìm hết chỗ có thể khớp, rẻ, tất định | Không hiểu nghĩa | Bỏ sót ứng viên |
| 2. LLM | Hiểu phủ định, đồng nghĩa, vai trò của từ | Hay bịa tên bảng, cột, giá trị | Hiểu sai nghĩa câu |
| 3. Hỏi DB | Sự thật về dữ liệu | Không biết ý người nhập | Giá trị không tồn tại, con số lệch, đếm trùng |
| 4. Người duyệt | Quyết định nghiệp vụ | Chậm, tốn công | Mọi thứ còn lại |

### 5.1. Lớp 0 — Ghép chữ vào khung (đã có)

`scripts/proposals_to_yaml.py` chép các ô trên form vào đúng trường YAML: tên → `label`; tính ai, không tính ai và dễ nhầm với → ghép thành `description`; không tính ai → `answer_note` (thêm tiền tố "Không tính: "); hỏi tiếp → `suggest`; số liệu tham khảo → `expected_value_hint`. Phần cần DB để `TODO(...)`.

Bản nháp in ra theo tên trường của script; khi chép sang YAML chính thức, kỹ thuật viết lại theo định dạng của [plan_semantic_layer.md §4](plan_semantic_layer.md#4-định-dạng-định-nghĩa) (ví dụ ở §6.1). `expected_value_hint` chỉ dùng để đối chiếu ở lớp 3, không vào YAML chính thức.

```bash
docker exec -w /app nlsql_app python -m scripts.proposals_to_yaml
docker exec -w /app nlsql_app python -m scripts.proposals_to_yaml --status tat_ca --out config/semantic/qldt.draft.yml
```

### 5.2. Lớp 1 — So khớp từ (mới có bản thử, chưa đưa vào script)

Bản thử được chạy tay trong container ngày 2026-10-19, **chưa lưu vào repo**; ngưỡng 50 giá trị là giá trị dùng khi thử. Gồm bốn hàm nhỏ, chạy trên câu ở ô "Cách tính" sau khi đã bỏ dấu (`utils/text_norm.normalize`):

| Bước | Cách làm | Ví dụ "Đếm số sinh viên thôi học" |
|---|---|---|
| Phép tính | Tra từ điển: đếm, bao nhiêu → `count`; trung bình → `avg`; tổng → `sum`; tỉ lệ → đếm có điều kiện ÷ đếm tất cả | `count` |
| Bảng | So với tên tiếng Việt của bảng trong `QLDT_FINAL.xlsx` (`utils/excel_metadata.load_excel_metadata`) | `SinhVien`, `ThoiHoc` |
| Điều kiện lọc | So với **giá trị thật** của các cột chuỗi có tối đa 50 giá trị phân biệt | `trangThaiHoc = 'Thôi học'`, `trangThaiHocNganh1 = 'Thôi học'` |
| Kiểu đếm | Chạy `SELECT count(), uniqExact(<khoá>) FROM <bảng>`: bằng nhau → `count(*)`, khác → `count(DISTINCT <khoá>)` | `count(*)` |

**So khớp từ đáng tin khi** so với danh sách nhỏ, đóng: giá trị enum lấy từ DB, alias đã duyệt, mẫu năm và học kỳ.

**So khớp từ sai khi** hiểu câu văn tự do:

| Trường hợp | Ví dụ | So khớp từ làm | Đúng ra |
|---|---|---|---|
| Phủ định | "không tính thôi học" | `= 'Thôi học'` | `!= 'Thôi học'` |
| Đồng nghĩa | "bỏ học" | không khớp gì | có thể là `'Thôi học'`, phải hỏi nghiệp vụ |
| Bỏ dấu thành trùng | "năm 2023" | khớp giới tính `'Nam'` | năm = 2023 |
| Trùng chữ, khác vai trò | "sinh viên thôi học" | khớp bảng `ThoiHoc` | "thôi học" là điều kiện |

Vì vậy lớp này chỉ **tìm ứng viên**, không quyết định.

Lớp 1 phải lọc bảng ứng viên theo **danh sách bảng có thật trong DB** (`db/introspect.fetch_all_tables`), không tin riêng Excel. Xem ví dụ ở §6.2.

### 5.3. Lớp 2 — LLM chọn trong ứng viên (chưa làm)

Mỗi đề xuất một lượt LLM, chạy lúc kỹ thuật chuyển YAML, **không phải lúc người dùng hỏi**, nên không ảnh hưởng độ trễ của hệ thống.

**Đầu vào:** toàn bộ đề xuất cộng danh sách ứng viên **đã được DB xác nhận**:

```
Đề xuất:
  Cách tính:      Đếm số sinh viên, không tính thôi học
  Tính những ai:  Tất cả sinh viên trừ người đã thôi học

Ứng viên:
  bảng:  SinhVien (Sinh viên)
  cột:   trangThaiHoc (Trạng thái học), trangThaiHocNganh1 (Trạng thái học ngành 1)
  giá trị trangThaiHoc: Đang học, Đã tốt nghiệp, Thôi học, Chưa phân lớp, Bảo lưu
```

**Đầu ra:** structured output, mọi tên đều là `enum` dựng từ danh sách ứng viên, nên LLM chỉ được **chọn**, không tự đặt tên:

```json
{
  "phep_tinh": "count",
  "bang": "SinhVien",
  "dieu_kien": [{"cot": "trangThaiHoc", "phep_so_sanh": "!=", "gia_tri": "Thôi học"}],
  "ly_do": "Câu ghi 'không tính thôi học' nên là loại trừ",
  "cho_khong_chac": ["trangThaiHocNganh1 cũng có giá trị Thôi học; chọn trangThaiHoc vì là trạng thái chính"]
}
```

Nếu để LLM tự viết YAML không giới hạn, nó sẽ lặp lại đúng các lỗi mà semantic layer muốn loại bỏ: bịa tên cột, viết `'DANG_HOC'`, chọn bảng không tồn tại. Giới hạn bằng `enum` giữ phần LLM giỏi (hiểu nghĩa) và bỏ phần LLM dở (nhớ tên trong DB).

`ly_do` và `cho_khong_chac` là để người duyệt ở lớp 4 đọc.

### 5.4. Lớp 3 — Hỏi DB (đang làm tay)

Bốn kiểm tra đầu trong bảng trùng với quy tắc 1–3 của validator trong [plan_semantic_layer.md §4](plan_semantic_layer.md#4-định-dạng-định-nghĩa). Ba kiểm tra còn lại (một dòng là gì, đối chiếu số liệu tham khảo, một tên gọi ứng với mấy giá trị) là **phần mới**, cần bổ sung vào validator khi viết.

| Kiểm tra | Câu SQL mẫu | Ví dụ phát hiện |
|---|---|---|
| Bảng có thật | `system.tables` / `fetch_all_tables` | `ThoiHoc` có trong Excel nhưng không có trong DB |
| Cột có thật | `SELECT name, type FROM system.columns WHERE table = '…'` | — |
| Giá trị viết đúng | `SELECT <cột>, count() FROM <bảng> GROUP BY <cột>` | `'Đang học'`, không phải `'DANG_HOC'` |
| Một dòng là gì | `SELECT count(), uniqExact(<khoá>) FROM <bảng>` | `DiemHocPhan`: 304.478 dòng nhưng chỉ 23.408 sinh viên |
| JOIN khớp | `SELECT countIf(<fk> IN (SELECT <pk> FROM <bảng cha>)) / count() FROM <bảng con>` | `SinhVien.maNganh → Nganh.ma` khớp 100% |
| Số liệu tham khảo | chạy SQL theo định nghĩa, so với số người nhập ghi | 32.423 so với "khoảng 12.000" |
| Một tên gọi ứng với mấy giá trị | `SELECT … WHERE positionCaseInsensitiveUTF8(<cột>, '…') > 0` | "Công nghệ thông tin" khớp 6 mã ngành, 5 tên khác nhau |

### 5.5. Lớp 4 — Kỹ thuật duyệt

- **Khớp hết** → chép vào `config/semantic/<domain>.yml`, đặt đề xuất `da_dua_vao`.
- **Lệch hoặc mơ hồ** → đặt `can_hoi_them`, ghi câu hỏi **bằng lời thường**, không dùng tên cột. Ví dụ: *"Có 6 mã ngành mang chữ Công nghệ thông tin (bản chính, chất lượng cao, Việt - Nhật, liên kết, định hướng ứng dụng), CNTT tính những ngành nào?"*
- **Hai ô trên form nói ngược nhau** (Cách tính "đếm SV thôi học", Tính những ai "tất cả SV") → không tự chọn, hỏi lại.
- **Chỉ khác điều kiện lọc so với chỉ tiêu đã có** (ví dụ "Số sinh viên thôi học" so với "Số sinh viên đang học") → không tạo chỉ tiêu mới, chỉ thêm segment.

---

## 6. Ví dụ chạy thật trên DB qldt

Số liệu dưới đây lấy từ DB ngày 2026-10-19.

### 6.1. Chỉ tiêu "Số sinh viên đang học"

**Đề xuất:** Cách tính "Đếm số sinh viên"; Tính những ai "Chỉ sinh viên có trạng thái Đang học"; Có thể xem theo Ngành, Khoá, Giới tính; Số liệu tham khảo "Khoảng 12.000".

**Lớp 3 tra ra:**

| Kiểm tra | Kết quả |
|---|---|
| Giá trị `trangThaiHoc` | Đang học 32.423 · Đã tốt nghiệp 17.394 · Thôi học 1.198 · Chưa phân lớp 105 · Bảo lưu 5 |
| Đối chiếu số liệu tham khảo | **32.423, không phải khoảng 12.000** → `can_hoi_them` |
| Một dòng `SinhVien` là gì | 51.125 dòng = 51.125 `ssoId` khác nhau → `count(*)` |
| JOIN sang ngành | `SinhVien.maNganh → Nganh.ma` khớp 51.125 / 51.125 |
| Giới tính | Nam 29.802 · Nữ 12.461 · trống 8.862 |

**Viết tắt "CNTT → Công nghệ thông tin"**: chữ "Công nghệ thông tin" khớp 6 mã ngành với 5 tên khác nhau; riêng tên đúng "Công nghệ thông tin" có 2 mã (`7480201`, `7480201_SCU`). Số sinh viên đang học, gom theo tên ngành:

| Ngành | SV đang học |
|---|---|
| Công nghệ thông tin (`7480201`: 10.101 + `7480201_SCU`: 20) | 10.121 |
| Công nghệ Thông tin định hướng ứng dụng | 761 |
| Công nghệ thông tin (chất lượng cao) | 305 |
| Công nghệ thông tin Việt - Nhật | 213 |
| Công nghệ thông tin liên kết | 18 |

"CNTT" gồm những ngành nào là quyết định nghiệp vụ → `can_hoi_them`.

**YAML dự kiến sau khi tra DB** — **chưa duyệt**, vì đề xuất còn ở `can_hoi_them`; ⚠ là chỗ chờ nghiệp vụ trả lời. Viết theo định dạng của [plan_semantic_layer.md §4](plan_semantic_layer.md#4-định-dạng-định-nghĩa):

```yaml
entities:
  sinh_vien:
    table: SinhVien
    key: ssoId
    columns:
      trangThaiHoc:
        values: [Đang học, Đã tốt nghiệp, Thôi học, Chưa phân lớp, Bảo lưu]
      gioiTinh: { values: [Nam, Nữ] }               # 8.862 dòng trống
  nganh:
    table: Nganh
    key: ma
    columns:
      ten:
        value_aliases:
          Công nghệ thông tin: [cntt, it]           # ⚠ có gồm CLC, Việt - Nhật, liên kết…?

relationships:
  - { name: sv_nganh, from: sinh_vien.maNganh, to: nganh.ma, type: many_to_one }

dimensions:
  nganh:        { label: Ngành,        entity: nganh,     column: ten, via: [sv_nganh] }
  nam_nhap_hoc: { label: Năm nhập học, entity: sinh_vien, column: namNhapHoc, type: year }   # ⚠ "Khoá" = năm nhập học hay KhoaNganh?
  gioi_tinh:    { label: Giới tính,    entity: sinh_vien, column: gioiTinh }

segments:
  sv_dang_hoc:
    label: Sinh viên đang học
    entity: sinh_vien
    filter: "trangThaiHoc = 'Đang học'"
    aliases: [đang học, sv đang học]

metrics:
  so_sinh_vien:                                     # script gợi ý khoá so_sinh_vien_dang_hoc; đổi về khoá đã chốt trong plan
    label: Số sinh viên đang học
    description: >                                  # trường đề xuất thêm vào plan §4 (xem dưới)
      Chỉ sinh viên có trạng thái Đang học. Không tính: bảo lưu, chưa phân lớp,
      đã tốt nghiệp, thôi học. Khác "Số sinh viên nhập học": cái đó tính cả người đã thôi học.
    entity: sinh_vien
    expr: count(*)                                  # 1 dòng SinhVien = 1 sinh viên
    default_segments: [sv_dang_hoc]
    dimensions: [nganh, nam_nhap_hoc, gioi_tinh]
    aliases: [bao nhiêu sinh viên, bao nhiêu sv, tổng số sinh viên]
    answer_note: "Không tính: bảo lưu, chưa phân lớp, đã tốt nghiệp, thôi học"
    suggest:                                        # bắt buộc khi có default_segments (quy tắc 6)
      - Có bao nhiêu sinh viên đã tốt nghiệp?
      - Có bao nhiêu sinh viên thôi học?
    # ⚠ đối chiếu: DB ra 32.423, người nhập ghi khoảng 12.000
```

Hai điểm so với định dạng trong plan §4:

- **`description` là trường đề xuất thêm.** Plan chưa có, nhưng `metric_plan` ở nhánh compile cần nó để chọn đúng giữa hai chỉ tiêu cùng nằm trong danh sách ứng viên ([LUONG_DE_XUAT_SEMANTIC_LAYER.md §6](LUONG_DE_XUAT_SEMANTIC_LAYER.md#6-nhánh-compile--mức-b)). Nên cập nhật plan §4 khi chốt định dạng.
- **Chưa tách `measures`.** Có thể tách cách tính dùng chung cho nhiều chỉ tiêu (như cách dbt MetricFlow làm) khỏi `metrics`, nhưng đó là đề xuất mở rộng chưa có trong plan, nên ví dụ trên không dùng.

### 6.2. Câu "Đếm số sinh viên thôi học" qua lớp 1

```
Phép tính : count
Bảng      : SinhVien ("Sinh viên"), ThoiHoc ("Thôi học")                 ← 2 ứng viên
Điều kiện : trangThaiHoc = 'Thôi học', trangThaiHocNganh1 = 'Thôi học'   ← 2 ứng viên
Kiểu đếm  : count(*)   (51.125 dòng = 51.125 ssoId)
```

Cả hai chỗ có hai ứng viên đều là bẫy thật:

- **Bảng `ThoiHoc` có trong Excel nhưng không có trong DB.** ClickHouse báo `Unknown table expression identifier 'ThoiHoc'`. Lớp 1 phải lọc theo danh sách bảng có thật.
- **Hai cột trạng thái:** `trangThaiHoc` có 1.198 sinh viên thôi học, `trangThaiHocNganh1` có 1.201. Cột sau là trạng thái theo từng ngành của sinh viên học nhiều ngành. Chọn `trangThaiHoc`, trạng thái chính, là quyết định của người hiểu nghiệp vụ.

Kết quả: không tạo chỉ tiêu mới, chỉ thêm segment:

```yaml
segments:
  sv_thoi_hoc:
    label: Sinh viên thôi học
    entity: sinh_vien
    filter: "trangThaiHoc = 'Thôi học'"
    aliases: [thôi học]        # "bỏ học" chưa thêm — chờ nghiệp vụ xác nhận
```

Khi người dùng hỏi "có bao nhiêu sinh viên thôi học", segment `sv_thoi_hoc` thay cho segment mặc định `sv_dang_hoc` vì cùng lọc trên cột `trangThaiHoc` ([plan_semantic_layer.md §7.3](plan_semantic_layer.md)).

---

## 7. Ô trên form ứng với trường YAML nào

### Tab Chỉ tiêu

| Ô trên form | Trường YAML | Ai điền | Cách điền |
|---|---|---|---|
| Tên chỉ tiêu | `label` | Máy | Chép |
| Tên chỉ tiêu | khoá chỉ tiêu | Máy gợi ý | Bỏ dấu, nối `_`; kỹ thuật đổi về khoá đã có nếu trùng nghĩa (ví dụ `so_sinh_vien`) |
| Cách tính | `entity`, `expr` | Kỹ thuật | Lớp 1 → 2 → 3 |
| Tính những ai | `default_segments` + khai `segments` | Kỹ thuật | Tìm cột và giá trị thật (lớp 3) |
| Tính / Không tính / Dễ nhầm với | `description` | Máy | Ghép; phải đủ để LLM ở `metric_plan` phân biệt các chỉ tiêu gần giống |
| Không tính những ai | `answer_note` | Máy gợi ý | Ghép tiền tố "Không tính: "; kỹ thuật viết lại cho gọn nếu cần |
| Có thể xem theo | `dimensions` + khai `dimensions` | Kỹ thuật | Tìm cột; "Khoá" có thể là `namNhapHoc` hoặc bảng `KhoaNganh` |
| Người ta hay hỏi | `aliases` | Kỹ thuật | Giữ cụm gọi tên con số; phần điều kiện ("đang học") thành alias của segment |
| Hỏi tiếp | `suggest` | Máy | Chép; bắt buộc có ít nhất một khi chỉ tiêu có `default_segments` |
| Số liệu tham khảo | `expected_value_hint` (chỉ ở bản nháp) | Máy chép, kỹ thuật đối chiếu | Chạy SQL theo định nghĩa, so với số này; không vào YAML chính thức |

### Các tab khác

| Tab | Thành phần YAML |
|---|---|
| Viết tắt | `entities.<e>.columns.<cột>.value_aliases` — kỹ thuật xác định bảng và cột chứa giá trị |
| Thuật ngữ dễ nhầm | `glossary` |
| Câu hỏi hay hỏi | Không vào YAML; là nguồn câu hỏi cho benchmark (người làm benchmark viết gold SQL) |

---

## 8. Đã làm và chưa làm

| Phần | Trạng thái | Ghi chú |
|---|---|---|
| Trang nhập, API, bảng, migration | ✅ Đã chạy | Kiểm tra API trên Postgres tạm; trang trả 200 trên server |
| Lớp 0: `proposals_to_yaml.py` ghép chữ vào khung | ✅ Đã có | Phần kỹ thuật để `TODO` |
| Lớp 1: so khớp từ | 🟡 Bản thử | Đã chạy trên DB thật (§6.2), chưa đưa vào script; cần lọc bảng theo DB |
| Lớp 2: LLM chọn trong ứng viên | ⬜ Chưa làm | Thiết kế ở §5.3 |
| Lớp 3: tự động hoá kiểm tra DB | ⬜ Chưa làm | Hiện tra tay; gộp vào validator của plan và bổ sung ba kiểm tra mới ở §5.4 |
| `config/semantic/qldt.yml` | ⬜ Chưa tạo | Thư mục `config/semantic/` chưa có; ví dụ ở §6 chưa được ghi vào file nào |
| Gợi ý giá trị thật trên form (trạng thái, tên ngành) | ⬜ Chưa làm | Giúp người nhập viết đúng tên ngay từ đầu |
| Đăng nhập, phân quyền đổi trạng thái | ⬜ Chưa làm | Có chủ ý; cần khi định nghĩa có hiệu lực trực tiếp (plan GĐ3–4) |

Thứ tự đề xuất:

1. Đưa lớp 1 vào script, có lọc bảng theo DB.
2. Lớp 2 (LLM), kèm bộ câu thử: phủ định, đồng nghĩa, nhiều cột cùng giá trị, hai ô mâu thuẫn.
3. Lớp 3 tự động, gộp vào validator.

---

## 9. Lưu ý vận hành

- **Tạo bảng:** môi trường dev hiện tại (container `nlsql_app`, `APP_ENV=development`) tự tạo bảng khi khởi động qua `init_internal_db()`. Production (`APP_ENV=production`, container `nlsql_app_prod` theo `docker-compose.prod.yml`) không tự tạo; chạy `docker exec nlsql_app_prod alembic upgrade head`.
- **Môi trường hiện tại** chạy `uvicorn --reload` với thư mục code mount vào container, nên mỗi lần sửa file `.py` app tự khởi động lại vài giây.
- **Chưa có đăng nhập:** ai mở trang cũng đổi được trạng thái. Chấp nhận được vì đề xuất không ảnh hưởng câu trả lời; không đưa trang ra ngoài mạng nội bộ.
- **Đề xuất demo:** hai đề xuất có người nhập "Demo (Claude) — xoá được" (chỉ tiêu "Số sinh viên đang học", viết tắt CNTT) đang ở trạng thái Cần hỏi thêm. Xoá trên trang khi không cần nữa.
- **Excel và DB lệch nhau:** `QLDT_FINAL.xlsx` mô tả bảng không có trong DB (`ThoiHoc`). Mọi gợi ý lấy từ Excel phải đối chiếu với DB.
