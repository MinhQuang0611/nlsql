# Vì sao chuyển từ Text-to-SQL sang Semantic Layer — và luồng mới chạy thế nào

Tài liệu chuẩn bị thuyết trình. Cách kể: cho **cùng một câu hỏi** đi qua hai luồng, để thấy luồng cũ hỏng ở đâu và luồng
mới sửa chỗ đó bằng gì.

**Câu hỏi xuyên suốt:** *"Bao nhiêu sinh viên nữ đang học ở cơ sở TP.HCM, theo từng ngành?"*
(có chỉ tiêu, có chia nhóm, có lọc, có ghép bảng)

---

## Phần 1 — Text-to-SQL chạy thế nào, và hỏng ở đâu

### Luồng chạy

```
Câu hỏi
 → ① Tìm bảng: nhúng câu hỏi thành vector, so với 253 bảng + 4.266 cột
               → khoảng 20 bảng ứng viên → AI chọn vài bảng
 → ② AI đọc TOÀN BỘ cột của các bảng đã chọn
               (SinhVien 113 cột + Nganh 52 cột = 165 cột)
               + 5 quy định gần nghĩa nhất + 3 câu ví dụ gần nhất
 → ③ AI tự viết nguyên câu SQL (chọn bảng, ghép bảng, công thức đếm, điều kiện lọc)
 → Hệ thống chỉ kiểm CÚ PHÁP (EXPLAIN) → chạy → AI viết câu trả lời
```

4 lượt gọi AI mỗi câu hỏi. Thứ AI được đọc phụ thuộc vào phép so "giống nghĩa": có lúc bảng đúng chỉ đứng hạng 26/253
(câu "bao nhiêu ngành đào tạo" — rất nhiều bảng tên `…DaoTao` cũng khớp chữ "đào tạo").

### AI phải tự đoán 3 thứ

| AI phải đoán | Với câu ví dụ, có thể sai thế nào | Hậu quả |
|---|---|---|
| **① Bảng nào, cột nào** | "cơ sở TP.HCM" lọc nhầm cột **Nơi sinh** (cũng có giá trị "Thành phố Hồ Chí Minh") thay vì cột **Cơ sở đào tạo** | ra số sinh viên *sinh ra* ở TP.HCM, không phải học ở cơ sở TP.HCM |
| **② Nghĩa nghiệp vụ, giá trị** | quên lọc "đang học"; ghi "TP.HCM" trong khi dữ liệu ghi mã **HVCS**; "năm nay" tự đoán thành một năm cố định | đếm lẫn sinh viên đã tốt nghiệp; ra 0 dòng; sai năm |
| **③ Ghép bảng, đếm** | ghép qua cột **chuyên ngành** thay vì ngành chính (cả hai cùng trỏ sang bảng Ngành); ghép sai đường nên đếm trùng | mất khoảng 2/3 sinh viên (chỉ ~32% có chuyên ngành); con số phình to |

**Lỗi thật đã gặp ở luồng cũ** (ghi lại trong mã nguồn khi sửa):
- "năm nay tuyển bao nhiêu sinh viên" → lọc cả 3 học kỳ, đếm sinh viên đang học thay vì mới nhập học, có lần tự thêm
  "khoá 2023" (`semantic/timeframe.py`);
- cột `trinhDo` bị hiểu là trình độ đào tạo, thật ra là "năm thứ mấy" (`semantic/views.py`);
- "giảng viên" bị đọc thành "đảng viên" (`agents/view_planner.py`);
- "cntt udu" bị hiểu thành Đại học Đà Nẵng (`agents/answer_agent.py`).

### Vấn đề cốt lõi

- **Sai mà trông như đúng.** Cái sai nằm trong một câu SQL dài mà người hỏi không đọc được; SQL vẫn chạy, câu trả lời
  vẫn tự tin. Với số liệu, sai mà trông như đúng còn nguy hiểm hơn không trả lời.
- **Vá kiểu chắp vá.** Mỗi lần sai lại thêm một luật vào prompt — có thật trong `config.py` (`TABLE_RULES`):
  *"đếm sinh viên có JOIN thì dùng COUNT(DISTINCT ma)"*, *"hỏi ngành thì KHÔNG dùng KhoaNganh"*. Luật rải rác 4 nơi,
  viết "BẮT BUỘC" nhưng AI vẫn có lúc lờ đi, và mỗi luật chỉ đúng cho một bảng.

### Điều nhận ra

> Các luật vá đó thực chất là **định nghĩa nghiệp vụ**, chỉ đang được viết bằng văn xuôi để mong AI làm theo.
> Vậy viết chúng thành một tầng riêng, có cấu trúc, có kiểm tra — **Semantic Layer** — cách Looker, Cube,
> Snowflake Cortex Analyst đang làm. Và không cho AI viết SQL nữa: AI chỉ chọn trong các định nghĩa đã duyệt.

---

## Phần 2 — Luồng mới chạy thế nào

### Khai một lần (người quản trị, trên giao diện, không viết code)

| Khai gì | Ở đâu | Ví dụ cho câu hỏi trên |
|---|---|---|
| **Cột**: mô tả, giá trị thật (hệ thống tự đọc từ dữ liệu), **cách gọi** | Semantic Layer › Cột › "Giá trị và cách gọi" | Cơ sở đào tạo: `CSHN`, `HVCS`; cách gọi "cơ sở TP.HCM", "cơ sở hồ chí minh" → `HVCS` |
| **Chỉ tiêu**: công thức đã duyệt, "luôn lọc" | Semantic Layer › Đo lường | "Số sinh viên đang học" = đếm số dòng, luôn lọc trạng thái Đang học |
| **Quan hệ**: máy kiểm trên dữ liệu (kiểu khớp, cột đích không trùng, không mồ côi), người duyệt | Semantic Layer › Quan hệ | Sinh viên → Ngành qua `maNganh` **đã duyệt**; qua `maChuyenNganh` máy kiểm đạt nhưng **không duyệt** (sẽ thành đường ghép thứ hai) |
| **Thời gian**: cột kỳ / năm của bảng, cột thời gian chính | Semantic Layer › Thời gian | bảng điểm tính theo mã học kỳ |
| **Chủ đề**: bảng chính, tick trường và chỉ tiêu cho AI, hướng dẫn, câu mẫu, phạm vi mặc định | trang Chủ đề | Hồ sơ sinh viên: 44 trường, 26 chỉ tiêu, 12 câu mẫu; mặc định chỉ tính sinh viên đang học |

Hiện có: 11 bảng đã khai (trên 253), 92 chỉ tiêu, 16 quan hệ, 6 chủ đề.

### Mỗi câu hỏi — 8 bước, AI chỉ làm bước 2 và bước 4

| # | Bước | Ai làm | Với câu ví dụ |
|---|---|---|---|
| 1 | Phân loại câu hỏi | AI | câu hỏi số liệu |
| 2 | **Chọn chủ đề** | **AI** | "Hồ sơ sinh viên" — chọn 1 trong 6 thẻ chủ đề |
| 3 | Dựng view + gợi ý giá trị | Code | đưa cho AI: 44 trường, 26 chỉ tiêu, hướng dẫn, câu mẫu giống nhất, dòng HÔM NAY; gợi ý *"nữ" → Giới tính = Nữ*, *"cơ sở TP.HCM" → Cơ sở đào tạo = HVCS* |
| 4 | **Điền phiếu** | **AI** | Tính: Số sinh viên đang học · Chia theo: Tên ngành · Lọc: Giới tính = Nữ, Cơ sở đào tạo = HVCS |
| 5 | Kiểm phiếu | Code | giá trị có thật trong cột, không mâu thuẫn chỉ tiêu, thời gian không tự đoán — sai thì trả AI sửa (1 lần); còn sai thì ghi vào "Cần lưu ý" |
| 6 | Dịch thời gian, áp mặc định | Code | câu này không có thời gian; "đang học" đã nằm trong chỉ tiêu |
| 7 | **Ghép SQL** | Code | xem bên dưới |
| 8 | Chạy, trả lời | Code + AI | biểu đồ; AI viết câu trả lời chỉ từ số trong kết quả; nút **"Vì sao ra kết quả này?"** (cách tính, phiếu AI điền, SQL) |

### Bước 7 — mỗi mảnh SQL lấy từ đâu

```sql
SELECT n.ten, COUNT(*)                     -- công thức chỉ tiêu (đã duyệt)
FROM SinhVien                              -- bảng của chỉ tiêu = điểm xuất phát
JOIN Nganh n ON maNganh = n.ma             -- quan hệ đã duyệt: không thể ghép nhầm chuyên ngành
WHERE trangThaiHoc = 'Đang học'            -- "luôn lọc" của chỉ tiêu: không thể quên
  AND gioiTinh = 'Nữ' AND maCSDT = 'HVCS'  -- phiếu AI điền (lọc)
GROUP BY n.ten                             -- phiếu AI điền (chia theo)
```

AI không chọn bảng, không viết JOIN, không viết công thức. Hệ thống biết bảng xuất phát từ **chỉ tiêu**, biết cần ghép
thêm bảng nào từ **các cột** trong phiếu, và ghép theo **quan hệ đã duyệt**, luôn xuôi chiều **nhiều → một** (nhiều sinh
viên → một ngành), nên mỗi sinh viên khớp đúng một ngành — không nhân dòng.

### Nếu câu hỏi có thời gian

- **Theo học kỳ / năm học** ("năm học trước", "kỳ trước", "3 năm gần đây"): AI chỉ **chép nguyên cụm**; code lấy ngày
  thật hôm nay, tra **lịch học kỳ** ra mã kỳ / năm học (vd năm học 2025–2026 → `20251, 20252, 20253`), rồi lọc trên
  **cột kỳ / năm đã khai** của bảng. AI không chọn cột này.
- **Theo ngày tháng** ("vào Đảng năm 2024", "3 ngày trước"): AI chọn **cột ngày** (một bảng có thể có nhiều cột ngày) và
  chép cụm; code đổi ra khoảng ngày.
- AI tự ghi một năm cố định cho cụm "năm nay" → phiếu bị **trả lại**. Dữ liệu chưa có đến mốc được hỏi → câu trả lời
  ghi rõ "chưa có số liệu".

---

## Phần 3 — Ghép hai phần lại

| Text-to-SQL bắt AI đoán | Luồng mới thay bằng |
|---|---|
| ① Bảng nào, cột nào (trong 253 bảng, 165 cột) | **Chủ đề + view**: danh mục cố định, đã chọn lọc, có tên và mô tả tiếng Việt |
| ② Nghĩa nghiệp vụ, giá trị | **Chỉ tiêu** đã duyệt, **cách gọi** giá trị, **lịch học kỳ** cho thời gian |
| ③ Ghép bảng, đếm | **Quan hệ đã duyệt**, ghép xuôi chiều nhiều → một |
| Chỉ kiểm cú pháp | **Kiểm nghĩa của phiếu**, sai thì trả AI sửa |
| Sai nằm trong SQL, không ai đọc được | Sai nằm trên **phiếu ngắn**, xem được ở "Vì sao ra kết quả này?" |
| Sửa bằng luật trong prompt / code | Sửa **mô tả, cách gọi, câu mẫu** trên giao diện |

**Nói thật về giới hạn:** luồng mới không làm AI hết sai — nó thu hẹp chỗ AI có thể sai và làm cái sai lộ ra. Ví dụ
thật trong bộ 93 câu: "cơ sở **thành phố** Hồ Chí Minh" AI vẫn chọn nhầm cột Nơi sinh (ra 49 thay vì 3.632), vì cách gọi
của cơ sở chưa có đúng cụm đó. Nhưng cái sai **hiện trên phiếu** ("lọc: Nơi sinh"), và sửa bằng cách **thêm một cách
gọi** trên giao diện — không sửa code.

### Câu chốt

> "Text-to-SQL bắt AI đoán ba thứ — bảng nào, nghĩa là gì, ghép thế nào — và cái sai giấu trong SQL. Em biến ba thứ đó
> thành định nghĩa khai sẵn và duyệt một lần trong Semantic Layer. AI chỉ còn chọn chủ đề và điền phiếu; SQL do hệ
> thống ghép. Đúng nhờ cấu trúc, không nhờ lời dặn."

---

## Phụ lục A — Các khái niệm, nói một câu

| Khái niệm | Một câu |
|---|---|
| **Semantic Layer** | Nơi khai định nghĩa nghiệp vụ một lần: cột, chỉ tiêu, quan hệ, thời gian. |
| **Chủ đề** | Một "thực đơn" cho một loại câu hỏi: bảng chính + các bảng ghép xuôi được + các trường đã tick. |
| **View** | Bản mô tả bằng chữ của một chủ đề, code tự sinh, đưa cho AI đọc trước khi điền phiếu. |
| **Phiếu** | Kế hoạch ngắn AI trả về dạng JSON: tính gì, chia theo gì, lọc gì, thời gian nào. Khung phiếu cố định trong code; mỗi ô chỉ được chọn trong danh sách của chủ đề. |
| **Chỉ tiêu (measure)** | Công thức tính ra con số, khai trên bảng mà nó đếm ("Số lượt trượt" đếm các dòng điểm có điểm F → thuộc bảng điểm). |
| **Chiều (dimension)** | Một cột đã chọn vào chủ đề — dùng để chia nhóm (ô `dimensions`) hoặc lọc (ô `filters`), giống kéo một trường vào vùng Hàng hay vùng Lọc của bảng Pivot. |
| **Điều kiện lọc** | Cột + phép so + **giá trị thật** ("cơ sở TP.HCM" → `Cơ sở đào tạo = HVCS`); cụm chữ gốc của câu hỏi được giữ nguyên trong phiếu. |
| **Quan hệ / nhiều → một** | Cột của bảng A trỏ tới cột không trùng của bảng B; nhiều sinh viên → một ngành; chỉ ghép xuôi chiều này nên không nhân dòng. |
| **Nhân dòng** | Ghép bảng làm một sinh viên hiện nhiều lần → đếm ra số lớn hơn thật mà không lỗi nào báo. |
| **Câu mẫu** | Câu hỏi kèm phiếu đúng đã duyệt; AI làm theo khi gặp câu cùng kiểu; câu trùng nguyên văn thì dùng thẳng phiếu mẫu. |

