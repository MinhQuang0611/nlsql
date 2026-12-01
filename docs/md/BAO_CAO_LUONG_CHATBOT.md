# Báo cáo: Luồng xử lý của chatbot hỏi đáp số liệu đào tạo

*Cập nhật 15/11/2026*

## 1. Đặt vấn đề

Chatbot trả lời câu hỏi bằng tiếng Việt về dữ liệu quản lý đào tạo (domain `qldt`, lưu trên ClickHouse): số sinh viên,
điểm, kết quả học tập, lớp, danh mục ngành…

Cách làm ban đầu là để mô hình ngôn ngữ (LLM) đọc cấu trúc bảng rồi **tự viết SQL**. Cách này gặp các lỗi lặp lại:

- bịa tên cột, chọn nhầm một trong nhiều cột gần nghĩa (bảng Sinh viên có 113 cột, 3 cột "tỉnh");
- nối bảng sai hoặc đếm trùng (một sinh viên có nhiều dòng điểm);
- hiểu sai thời gian ("năm nay" bị lọc thành học kỳ 20251–20253, có lần tự thêm "khoá 2023");
- quên điều kiện nghiệp vụ (vd "số sinh viên" phải là sinh viên đang học).

**Hướng giải quyết:** làm theo mô hình *semantic layer* của Looker (Google), Cube và Snowflake Cortex Analyst. LLM không
viết SQL nữa mà chỉ **hiểu câu hỏi và điền một phiếu truy vấn có cấu trúc**, dùng đúng các thành phần đã khai báo.
SQL do **engine** sinh ra từ phiếu, theo định nghĩa đã khai.

## 2. Kiến trúc tổng quan

```mermaid
flowchart LR
    subgraph ADMIN["Người quản trị khai báo"]
        SL["<b>Semantic Layer</b><br/>bảng · cột · mô tả<br/>giá trị · cách gọi<br/>chỉ tiêu · điều kiện lọc<br/>quan hệ nối bảng"]
        SUB["<b>Chủ đề (view)</b><br/>chọn cột / chỉ tiêu cho AI<br/>hướng dẫn · phạm vi mặc định<br/>câu hỏi mẫu"]
        SL --> SUB
    end
    subgraph BOT["Chatbot"]
        AI["<b>LLM</b><br/>chọn chủ đề<br/>điền phiếu<br/>viết câu trả lời"]
        ENG["<b>Code + Engine</b><br/>kiểm phiếu · dịch thời gian<br/>sinh SQL · chạy"]
        AI -- phiếu JSON --> ENG
    end
    SUB --> AI
    SL --> ENG
    ENG --> DB[(ClickHouse)]
```

Có ba lớp:

| Lớp | Vai trò | Tương đương |
|---|---|---|
| **Semantic Layer** | "Từ điển" của dữ liệu: nghĩa của cột, giá trị và cách người dùng gọi, công thức chỉ tiêu, quan hệ giữa các bảng | *cube* của Cube, *view* của LookML |
| **Chủ đề (view)** | Chọn ra một nhóm bảng, cột và chỉ tiêu cho một loại câu hỏi, kèm hướng dẫn riêng | *view* của Cube, *Explore* của Looker |
| **Luồng chatbot** | Từ câu hỏi đến câu trả lời | Cortex Analyst / Looker Conversational Analytics |

**Phân công AI / code:**

| AI (LLM) làm | Code làm |
|---|---|
| Phân loại câu hỏi | Kiểm phiếu theo định nghĩa đã khai |
| Chọn chủ đề | Dịch thời gian ("năm nay" → 2025) theo lịch học kỳ |
| Điền phiếu (chọn chỉ tiêu, cột, giá trị) | Áp phạm vi mặc định, điều kiện của chỉ tiêu |
| Viết câu trả lời từ kết quả | Sinh SQL, nối bảng, chạy truy vấn, vẽ biểu đồ |

Hiện có 6 chủ đề: Hồ sơ sinh viên, Điểm học phần, Kết quả học tập tích luỹ, Kết quả học tập theo học kỳ, Lớp hành chính,
Danh mục đào tạo.

## 3. Luồng xử lý qua một ví dụ

```mermaid
flowchart TD
    Q([Câu hỏi]) --> R["① Router — AI<br/>phân loại"]
    R --> P["② Chọn chủ đề — AI"]
    P --> S["③ Lập phiếu — AI"]
    S --> C{"④ Kiểm phiếu — code"}
    C -- "sai: gửi lỗi, AI sửa 1 lần" --> S
    C -- đúng --> F["⑤ Hoàn thiện phiếu — code<br/>thời gian · phạm vi mặc định"]
    F --> E["⑥ Engine sinh SQL"]
    E --> X["⑦ Kiểm cú pháp · chạy · biểu đồ<br/>· AI viết câu trả lời"]
    X --> A([Câu trả lời])
```

Câu hỏi xuyên suốt:

> **"Top 5 ngành có nhiều sinh viên nữ nhất trong khoá tuyển năm nay"**

Các đoạn prompt, phiếu, SQL và kết quả dưới đây là **dữ liệu thật** từ hệ thống. Riêng câu trả lời của AI ở bước ②③
được giả lập để minh hoạ (không gọi API); lỗi ở bước ④ được cố ý tạo ra để minh hoạ cơ chế sửa.

### ① Router: phân loại câu hỏi

AI phân loại câu hỏi thành: chào hỏi, quy chế, ngoài phạm vi hoặc **câu hỏi số liệu**. Câu nối tiếp (vd *"còn nam
thì sao?"*) được viết lại cho đủ nghĩa. Câu ví dụ là câu hỏi số liệu nên đi tiếp.

### ② Chọn chủ đề

**Đầu vào:** câu hỏi và một **thẻ tóm tắt** cho mỗi chủ đề (tên, mô tả, các bảng, tối đa 20 tên chỉ tiêu). Thẻ không có
danh sách cột để prompt ngắn. Trích một thẻ:

```
- ho_so_sinh_vien "Hồ sơ sinh viên": Thông tin cá nhân, ngành, khoá, trạng thái học của sinh viên.
  Mặc định chỉ tính sinh viên đang học.
  Bảng chính: Sinh viên. Nối thêm: Khoá - ngành, Ngành, Trình độ đào tạo, …
  Chỉ tiêu: Số sinh viên đang học; Số sinh viên nhập học (mọi trạng thái); Tỉ lệ sinh viên nữ (%); …
```

**Đầu ra:**

```json
{"view": "ho_so_sinh_vien", "missing": null,
 "reason": "Đếm sinh viên nữ theo ngành và khoá — thuộc hồ sơ sinh viên"}
```

Nếu không chủ đề nào phù hợp (`view = null`), chatbot trả lời *"chưa trả lời được bằng các chủ đề hiện có"* kèm danh
sách chủ đề, không đoán.

### ③ Lập phiếu

**Đầu vào:** câu hỏi và đầy đủ chủ đề đã chọn. Chủ đề *Hồ sơ sinh viên* có 240 cột trên 6 bảng, nhưng chỉ **44 cột đã
được chọn** được đưa vào prompt. Các phần chính:

*a) Gợi ý giá trị* — code dò câu hỏi, so với cách gọi đã khai rồi đặt ngay dưới câu hỏi (cách làm của Cortex Analyst):

```
GIÁ TRỊ CÂU HỎI NHẮC TỚI (tham khảo; …):
- "sinh viên nữ" (cách gọi đã khai) → sinh_vien.gioi_tinh = 'Nữ'
```

*b) Cột* — mỗi cột kèm mô tả, giá trị thật và cách gọi, lấy từ Semantic Layer:

```
- sinh_vien.gioi_tinh (cột SinhVien.gioiTinh): Giới tính. Nam 29.802, Nữ 12.461, trống 8.862.
  Giá trị: 'Nam' | 'Nữ'. Cách gọi giá trị: sinh viên nữ/nữ giới → 'Nữ'.
- khoa_nganh.nam_khoa_nam_nhap_hoc (cột KhoaNganh.namBatDau): Năm khoá (năm nhập học), 2012–2025. …
```

*c) Chỉ tiêu* — kèm mô tả và điều kiện "Luôn lọc":

```
- so_sv_nu "Số sinh viên nữ" (bảng SinhVien). Đếm sinh viên giới tính Nữ. Luôn lọc: sv_nu.
```

*d) Hướng dẫn của chủ đề, phạm vi mặc định, tối đa 6 câu hỏi mẫu gần nhất (kèm phiếu đúng):*

```
PHẠM VI MẶC ĐỊNH của view: sv_dang_hoc (trangThaiHoc = 'Đang học') — …
- Tỉ lệ sinh viên nữ theo hình thức đào tạo
  → {"measures": ["ty_le_nu"], "dimensions": ["sinh_vien.hinh_thuc_dao_tao"]}
```

**Đầu ra:** phiếu JSON. Khuôn phiếu được sinh theo chủ đề: các ô chỉ tiêu và cột chỉ nhận đúng tên có trong chủ đề, nên
AI không thể ghi tên lạ. Các ô chính:

| Ô | Ý nghĩa |
|---|---|
| `measures` | chỉ tiêu cần tính |
| `dimensions` | cột chia nhóm |
| `filters` | điều kiện câu hỏi nói ra (cụm chữ, cột, phép so, giá trị thật) |
| `period_range`, `period_by` | thời gian theo kỳ / năm học — **chép nguyên cụm chữ**, không tự tính |
| `date_range`, `granularity` | khoảng ngày trên cột ngày tháng |
| `calc` | % trên tổng, so với kỳ trước |
| `order`, `top_n` | xếp hạng |
| `all_scope` | bỏ phạm vi mặc định ("tất cả sinh viên") |
| `not_in_view`, `clarification` | phần chủ đề không có; câu hỏi lại khi câu hỏi có hai nghĩa |
| `reason` | một câu giải thích |

Phiếu lần đầu (có lỗi cố ý):

```json
{"measures": ["so_sinh_vien"], "dimensions": ["nganh.ten_nganh"],
 "filters": [{"phrase": "nữ", "member": "sinh_vien.gioi_tinh", "op": "=", "value": "Female"}],
 "period_range": ["năm nay"], "order": "desc", "top_n": 5}
```

### ④ Kiểm phiếu

Code kiểm phiếu **theo định nghĩa đã khai**, không đoán theo chữ:

| Kiểm | Ví dụ |
|---|---|
| Giá trị có thật trong cột | `'Female'` không có trong `'Nam' \| 'Nữ'` |
| Nối bảng không gây đếm trùng | dựa vào chiều quan hệ nhiều → một / một → nhiều |
| Không mâu thuẫn điều kiện của chỉ tiêu | "tỉ lệ nữ" mà lọc thêm "nữ" |
| Phép tính, thời gian, phép so số hợp lệ | so `>` trên cột chữ |

Phiếu sai thì code gửi lỗi lại cho AI **một lần**. Thông điệp thật:

```
Phiếu trên sai:
- Cụm "nữ": Giá trị 'Female' không có trong danh sách đóng của SinhVien.gioiTinh: 'Nam' | 'Nữ'.
Hãy lập lại phiếu. …
```

Phiếu lần hai:

```json
{"measures": ["so_sv_nu"], "dimensions": ["nganh.ten_nganh"], "filters": [],
 "period_range": ["năm nay"], "order": "desc", "top_n": 5,
 "reason": "Đếm sinh viên nữ, chia theo ngành, lọc khoá năm nay, lấy 5 ngành cao nhất"}
```

Nếu sửa một lần vẫn sai, phần sai bị bỏ và được ghi vào mục **"Cần lưu ý"** của câu trả lời. Code không tự sửa thay AI.

### ⑤ Hoàn thiện phiếu

**Dịch thời gian.** AI chỉ chép cụm `"năm nay"`. Code dịch như sau:

1. Đọc bảng lịch học kỳ `HocKy` trong dữ liệu. Kỳ có cờ `kyHienTai = 1` là *Học kỳ 2 năm học 2025-2026*, năm bắt đầu
   **2025**.
2. Bảng Sinh viên đã khai cột kỳ / năm là `KhoaNganh.namBatDau` (loại *năm*).
3. Kết quả: `KhoaNganh.namBatDau = 2025`, ghi chú *"năm học 2025–2026"* để đưa vào câu trả lời.

Khi phần mềm đào tạo chuyển cờ sang kỳ mới, cách hiểu "năm nay" tự đổi theo.

**Phạm vi mặc định.** Câu hỏi không nói về trạng thái học, nên áp phạm vi của chủ đề: `trangThaiHoc = 'Đang học'`.

### ⑥ Engine sinh SQL

Engine đổi từng phần của phiếu sang SQL theo định nghĩa:

| Phiếu | Nguồn định nghĩa | SQL |
|---|---|---|
| `so_sv_nu` | công thức chỉ tiêu + "Luôn lọc: sv_nu" | `COUNT(*)` + `gioiTinh = 'Nữ'` |
| `nganh.ten_nganh` | quan hệ đã duyệt `SinhVien.maNganh = Nganh.ma` | `JOIN Nganh`, `GROUP BY` |
| "năm nay" | bước ⑤ + quan hệ `SinhVien.maKhoaNganh = KhoaNganh.ma` | `JOIN KhoaNganh`, `namBatDau = 2025` |
| phạm vi mặc định | điều kiện lọc `sv_dang_hoc` | `trangThaiHoc = 'Đang học'` |
| `desc`, `5` | | `ORDER BY … DESC LIMIT 5` |

SQL thật do engine sinh:

```sql
SELECT t1.`ten` AS `ten`, COUNT(*) AS `so_sv_nu`
FROM `SinhVien` AS t0
INNER JOIN `Nganh` AS t1 ON t0.`maNganh` = t1.`ma`
INNER JOIN `KhoaNganh` AS t2 ON t0.`maKhoaNganh` = t2.`ma`
WHERE (t0.gioiTinh = 'Nữ')
  AND (t2.`namBatDau` = 2025)
  AND (t0.`trangThaiHoc` = 'Đang học')
GROUP BY t1.`ten`
ORDER BY `so_sv_nu` DESC
LIMIT 5 WITH TIES
```

Không có dòng nào trong SQL do AI viết.

### ⑦ Kiểm cú pháp, chạy, trả lời

- `EXPLAIN` kiểm cú pháp trước khi chạy. Lỗi thì báo "bộ máy chưa chạy được phiếu này", không để AI viết SQL thay.
- Kết quả thật trên ClickHouse:

| Ngành | Số sinh viên nữ |
|---|---|
| Quản trị kinh doanh | 483 |
| Công nghệ thông tin | 278 |
| Marketing | 273 |
| Kế toán | 203 |
| Công nghệ đa phương tiện | 166 |

- **Biểu đồ** do code chọn theo dạng kết quả: một cột nhóm + một con số → thanh ngang, xếp giảm dần.
- **Câu trả lời** do AI viết, chỉ được dùng số trong bảng kết quả, nêu rõ mốc thời gian (*khoá tuyển năm học
  2025–2026, sinh viên đang học*).
- Kèm popup **"Vì sao ra kết quả này?"** (phiếu, các điều kiện đã áp, SQL) và nút **"Mở trong Khám phá"** để người dùng
  tự xem tiếp.

**Chi phí:** một câu thông thường gọi LLM 4 lần (router, chọn chủ đề, lập phiếu, viết câu trả lời), thêm 1 lần nếu
phải sửa phiếu. Khoảng 150 đ một câu với gpt-4o-mini. Câu trùng nguyên văn câu mẫu đã duyệt thì bỏ qua bước lập phiếu.

## 4. Người quản trị khai báo ở đâu

Toàn bộ nghĩa nghiệp vụ nằm trong khai báo trên giao diện, **không nằm trong code**. Vì vậy cách làm dùng được cho bảng
và domain khác.

| Khai báo | Ở đâu | Dùng ở bước |
|---|---|---|
| Mô tả bảng, cột; cách gọi cột | Semantic Layer › Cột | ③ AI đọc |
| Giá trị và cách gọi giá trị | Semantic Layer › Cột | ③ gợi ý giá trị, ④ kiểm giá trị |
| Chỉ tiêu (công thức, mô tả, "Luôn lọc") | Semantic Layer › Đo lường | ② ③ AI đọc, ⑥ engine tính |
| Điều kiện lọc có tên | Semantic Layer › Điều kiện lọc | ⑤ ⑥ engine tự áp |
| Quan hệ nối bảng (đã duyệt, có chiều) | Semantic Layer › Quan hệ | ④ chống đếm trùng, ⑥ JOIN |
| Cột kỳ / năm của bảng | Semantic Layer › Thời gian | ⑤ dịch thời gian |
| Cột / chỉ tiêu đưa cho AI (tick) | Chủ đề › Thành phần cho AI | ③ quyết định prompt có gì |
| Hướng dẫn cho AI, phạm vi mặc định | Chủ đề | ③ ⑤ |
| Câu hỏi mẫu kèm phiếu đúng | Chủ đề › Câu hỏi mẫu, Hỏi thử | ③ ví dụ cho AI |

Giao diện có thêm các công cụ hỗ trợ khai báo:

- **Thước độ nặng:** đếm số cột đưa cho AI (gọn ≤ 50, nặng > 80) và nút **"Gợi ý gọn"** đề xuất bỏ cột thừa, tính từ dữ
  liệu (cột gần như trống, cột kỹ thuật, khoá trùng nghĩa).
- **Sơ đồ view:** bảng chính và các bảng nối vào, cột dùng để nối, số cột đang đưa cho AI ở từng bảng (giống LookML
  Diagram / Cube Data Graph).
- **Hỏi thử:** gõ câu hỏi để xem AI hiểu thành phiếu gì và kết quả ra sao, rồi lưu thành câu hỏi mẫu nếu đúng.

**Chatbot sai thì sửa ở đâu:**

| Hiện tượng | Sửa |
|---|---|
| Chọn nhầm chủ đề | Mô tả chủ đề |
| Không thấy cột / chỉ tiêu cần dùng | Tick thêm trong chủ đề |
| Chọn nhầm chỉ tiêu hoặc cột gần nghĩa | Mô tả chỉ tiêu / cột; thêm câu hỏi mẫu |
| Không hiểu cách gọi ("NCS", "ThS") | Cách gọi giá trị |
| Hiểu đúng nhưng con số sai | Công thức chỉ tiêu, điều kiện lọc, quan hệ |

## 5. Kết quả đánh giá

Bộ đánh giá gồm 93 câu hỏi có đáp án (`config/benchmark_qldt_eval.json`).

| Lần đo | Kết quả |
|---|---|
| Trước khi chuyển sang luồng chủ đề (14/11/2026) | 61/93 |
| Luồng chủ đề, 20 câu đầu, có gợi ý giá trị | 18/20 |
| Luồng chủ đề, 20 câu đầu, không có gợi ý giá trị | 17/20 |

**Chưa đo lại đủ 93 câu** sau các thay đổi gần nhất (đưa nội dung chủ đề, hướng dẫn và 29 câu hỏi mẫu vào). Các câu hỏi
mẫu được soạn riêng, không trùng nguyên văn bộ đánh giá, để kết quả đo không bị ảo.

## 6. Hạn chế và hướng tiếp theo

**Hạn chế hiện tại:**

- **Bộ dịch thời gian** chỉ hiểu một danh sách cụm cố định (năm nay, năm trước, kỳ này, kỳ trước, N năm gần đây, từ …
  đến …). Vừa phát hiện *"3 năm trước"* bị hiểu nhầm thành *"năm trước"* (bỏ mất số 3), và *"cách đây 3 năm"* chưa hiểu.
  Cần sửa để cụm mơ hồ được trả lại cho AI hoặc hỏi lại người dùng.
- **Mô hình nhỏ** (gpt-4o-mini): đôi khi chọn nhầm giữa các chỉ tiêu gần nghĩa, phụ thuộc nhiều vào chất lượng mô tả.
- **Chưa có phân quyền theo dòng và che thông tin cá nhân** (đã có công tắc, chưa bật).
- Domain nhân sự (`tcns`) **chưa có chủ đề**, vẫn chạy luồng cũ (AI tự viết SQL).
- Một số ô trên Semantic Layer (giá trị mặc định, kiểu thời gian, vai trò "phân nhóm") hiện không ảnh hưởng tới chatbot.

**Hướng tiếp theo:**

1. Đo lại đủ 93 câu để có số liệu mới.
2. Sửa bộ dịch thời gian cho các cụm có con số ("N năm trước", "cách đây N năm").
3. Vòng phản hồi: người dùng đánh dấu câu trả lời sai, người quản trị xem phiếu và lưu thành câu hỏi mẫu.
4. Kiểm tra khai báo tự động: cột thiếu mô tả, cách gọi trùng giữa hai chỉ tiêu, quan hệ thiếu chiều.
5. Bật phân quyền theo dòng và che thông tin cá nhân; dựng chủ đề cho domain `tcns`.

## Phụ lục: file code chính

| Bước | File |
|---|---|
| Thứ tự các bước | `graph/builder.py` |
| ① Router | `agents/router_agent.py` |
| ②–⑤ Chọn chủ đề, lập + kiểm + hoàn thiện phiếu | `agents/view_planner.py`, `agents/plan_evidence.py`, `prompts/schema_select.py` |
| Khung chủ đề đưa vào prompt | `semantic/views.py`, `semantic/dictionary.py` |
| Dịch thời gian | `semantic/timeframe.py` |
| ⑥ Engine sinh SQL | `semantic/compile.py`, `semantic/engine.py` |
| ⑦ Kiểm, chạy, trả lời | `agents/sql_check_agent.py`, `agents/executor_agent.py`, `agents/chart_agent.py`, `agents/answer_agent.py` |
| API chủ đề, câu hỏi mẫu, Hỏi thử | `api/routers/subject_areas.py` |
