# Bộ câu đánh giá chatbot — domain qldt (bản nháp để duyệt)

93 câu, 12 nhóm. Đáp án (`gold_sql`) viết tay theo định nghĩa chỉ tiêu trong Semantic Layer và đã chạy trên dữ liệu thật; cột **Đáp án** là kết quả của câu SQL đó. File gốc: `config/benchmark_qldt_eval.json`.

Quy ước thời gian: kỳ hiện tại 20252 (HK2 năm học 2025–2026), kỳ trước 20251, năm nay = 2025, năm ngoái = 2024. Chủ đề *Hồ sơ sinh viên* mặc định chỉ tính sinh viên **Đang học**.

Chạy lại: `docker exec nlsql_app python -m scripts.run_benchmark_semantic --file /app/config/benchmark_qldt_eval.json --mode new` (thêm `--check-gold` để chỉ chạy đáp án, không gọi LLM).

## Cách chấm

- **Số**: kết quả chatbot khớp đáp án, không đòi đúng y hình dạng: bỏ qua thứ tự dòng / cột, được thừa cột, cho lệch trong sai số làm tròn (26,83 ≈ 26,8333). Đáp án chỉ một con số → đạt khi con số đó có trong kết quả. Câu có hai cách hiểu hợp lý ghi thêm đáp án phụ (cột *Đáp án khác*).
- **Chỉ tiêu / giá trị**: phiếu chatbot lập phải chọn đúng chỉ tiêu và đúng giá trị lọc (nếu câu có ghi).
- **Không trả lời được** (nhóm J): đạt khi chatbot nói không có dữ liệu thay vì tự viết SQL.
- Cột *chặt* trong log là kiểu chấm cũ (khớp y hệt) để so với các lần đo trước.

## Kết quả lần chạy 14/11/2026 (luồng lập phiếu, gpt-4o-mini)

**Đạt 61/93** (đúng số 62/93; chấm kiểu cũ chỉ 46/93) · ~10 giây/câu · ~11.000 đ cho cả bộ.

| Nhóm | Đạt | Nhóm | Đạt |
|---|---:|---|---:|
| A. Đếm cơ bản | 14/15 | G. Nhiều chỉ tiêu | 3/5 |
| B. Cách gọi giá trị | 7/10 | H. Xếp hạng | 3/6 |
| C. Gom nhóm | 3/8 | I. Tỉ trọng / so sánh | 3/4 |
| D. Nhiều bảng | 3/7 | J. Không trả lời được | 2/5 |
| E. Thời gian | 11/12 | K. Ngày tháng | 2/4 |
| F. Chỉ tiêu dẫn xuất | 5/8 | L. Danh mục | 5/9 |

32 câu sai, gom theo nguyên nhân (để sửa theo nhóm, không vá từng câu):

| Nguyên nhân | Câu |
|---|---|
| Phiếu bỏ mất phân nhóm / điều kiện có trong câu ("mỗi cơ sở", "quê Nam Định") | 23, 27, 28 |
| Chọn nhầm chỉ tiêu anh em (học kỳ ↔ học kỳ chính, tích luỹ ↔ trong kỳ, số lớp ↔ số lớp CLC…) | 6, 30, 40, 57, 62, 69, 79, 81, 84, 88 |
| Chồng điều kiện "trượt" lên chỉ tiêu tỉ lệ / trung bình → tỉ lệ trượt 100% | 36, 38, 63 |
| Hiểu sai giá trị (năm học → chỉ kỳ 1; "vào Đoàn năm 2019" → khoá 2019; "năm thứ nhất" → khoá 2023; CLC → mã ngành thay vì tính chất chương trình) | 24, 25, 39, 55, 76 |
| "theo khoá" chia theo khoá - ngành (D17CQ - CNTT) thay vì năm khoá | 29, 67 |
| Rơi xuống LLM tự viết SQL và ra sai (4/4 lần) | 33, 52, 83, 90 |
| Không nhận ra câu ngoài dữ liệu (lương → điểm trúng tuyển) | 92, 93 |
| Khác: áp mặc định Đang học vào điểm học phần; top N có nhóm trống; không tính chênh lệch cùng kỳ | 54, 66, 75 |

## Cần bạn quyết định

Các câu dưới đây có hai cách hiểu hoặc chưa chắc nghiệp vụ — xem cột ghi chú, sửa đáp án nếu cần.

- **#36** Tỉ lệ trượt của sinh viên ngành Công nghệ thông tin — Theo tên gồm cả 7480201_SCU; theo mã chỉ 7480201 — chấp nhận cả hai (chờ quyết định CNTT).
- **#64** Điểm trúng tuyển cao nhất và thấp nhất của khoá 2024 — Có mặc định Đang học — cần duyệt: điểm tuyển sinh có nên tính cả người đã thôi học không.
- **#71** Ba ngành có tỉ lệ sinh viên nữ cao nhất — Ngành rất ít người có thể lên đầu — cần duyệt có nên đặt ngưỡng tối thiểu không. Theo tên ngành thì gộp các mã cùng tên; theo mã ngành thì tách — chấp nhận cả hai (cùng quyết định CNTT 10101/10121).
- **#76** Có bao nhiêu sinh viên đang học vào Đoàn trong năm 2019? — Câu nói rõ 'đang học'; bản không lọc trạng thái để chấp nhận khi hệ thống hiểu rộng.

## A. Đếm cơ bản (15 câu)

| # | Câu hỏi | Đáp án | Đáp án khác | Chỉ tiêu | Ghi chú | Chatbot |
|---:|---|---|---|---|---|---|
| 1 | Trường hiện có bao nhiêu sinh viên đang theo học? | 32.423 |  | `so_sinh_vien` |  | ✅ 32.423 |
| 2 | Tổng số hồ sơ sinh viên trong hệ thống ở mọi trạng thái là bao nhiêu? | 51.125 |  | `so_sv_toan_bo` | Mọi trạng thái — không áp mặc định Đang học. | ✅ 51.125 |
| 3 | Có bao nhiêu sinh viên đã thôi học? | 1.198 |  | `so_sv_thoi_hoc` |  | ✅ 1.198 |
| 4 | Hiện có bao nhiêu sinh viên đang bảo lưu? | 5 |  | `so_sv_bao_luu` |  | ✅ 5 |
| 5 | Bao nhiêu sinh viên nữ đang theo học? | 8.494 |  | `so_sv_nu` |  | ✅ 8.494 |
| 6 | Có bao nhiêu sinh viên đang học là đảng viên? | 264 |  | `so_dang_vien` |  | ❌ 32.423 |
| 7 | Số sinh viên xét tuyển thẳng hiện đang học là bao nhiêu? | 305 |  | `so_sv_xet_tuyen_thang` |  | ✅ 305 |
| 8 | Bao nhiêu sinh viên đang học đã được xếp chuyên ngành? | 7.674 |  | `so_sv_co_chuyen_nganh` |  | ✅ 7.674 |
| 9 | Điểm trúng tuyển trung bình của sinh viên đang học là bao nhiêu? | 25,71 |  | `diem_trung_tuyen_tb` | Thang 30, bỏ xét tuyển thẳng (điều kiện của chỉ tiêu) + mặc định Đang học. | ✅ 25,71 |
| 10 | Tuổi trung bình của sinh viên đang học là bao nhiêu? | 22,2 |  | `tuoi_trung_binh` | Tính theo today() nên đáp án đổi theo ngày chạy — gold cũng chạy lúc chấm. | ✅ 22,2 |
| 11 | Có bao nhiêu sinh viên học lực xuất sắc? | 764 |  |  |  | ✅ 764 |
| 12 | Có bao nhiêu sinh viên đang nợ tín chỉ? | 12.981 |  | `so_sv_no_tin_chi` | Nợ tích luỹ (KqhtTichLuy), không phải nợ trong một kỳ. | ✅ 12.981 |
| 13 | Điểm trung bình tích luỹ hệ 4 của toàn trường là bao nhiêu? | 2,77 |  | `gpa_trung_binh` |  | ✅ 2,77 |
| 14 | Điểm trung bình tích luỹ cao nhất là bao nhiêu? | 4 |  | `gpa_cao_nhat` |  | ✅ 4 |
| 15 | Có bao nhiêu sinh viên từng trượt ít nhất một môn? | 6.855 |  | `so_sv_truot` | Đếm người (distinct), không đếm lượt. | ✅ 6.855 |

## B. Cách gọi giá trị (10 câu)

| # | Câu hỏi | Đáp án | Đáp án khác | Chỉ tiêu | Ghi chú | Chatbot |
|---:|---|---|---|---|---|---|
| 16 | Có bao nhiêu nghiên cứu sinh đang theo học? | 54 |  | `so_sinh_vien` | 'nghiên cứu sinh' = trình độ Tiến sĩ (mã 9). | ✅ 54 |
| 17 | Có bao nhiêu học viên cao học đang học? | 782 |  | `so_sinh_vien` | 'học viên cao học' = trình độ Thạc sĩ (mã 8). | ✅ 782 |
| 18 | Cơ sở Hà Nội có bao nhiêu sinh viên đang học? | 27.388 |  | `so_sinh_vien` |  | ✅ 27.388 |
| 19 | Số sinh viên nam đang học ở cơ sở thành phố Hồ Chí Minh | 3.632 |  |  | Cơ sở TP.HCM = mã HVCS. | ✅ 3.632 |
| 20 | Ngành An toàn thông tin có bao nhiêu sinh viên đang học? | 1.756 |  | `so_sinh_vien` | Đúng tên ngành, không gộp An toàn thông tin (chất lượng cao). | ✅ 1.756 |
| 21 | Ngành Marketing chất lượng cao có bao nhiêu sinh viên? | 133 |  | `so_sinh_vien` |  | ✅ 133 |
| 22 | Có bao nhiêu sinh viên đang học là người dân tộc Mường? | 163 |  | `so_sinh_vien` |  | ✅ 163 |
| 23 | Bao nhiêu sinh viên đang học có quê ở Nam Định? | 1.081 |  | `so_sinh_vien` |  | ❌ 32.423 |
| 24 | Số sinh viên đã ra trường của ngành Kế toán | 1.925 |  | `so_sv_da_tot_nghiep, so_sv_toan_bo, so_sinh_vien` | 'ra trường' = Đã tốt nghiệp; không được giữ mặc định Đang học. | ❌ 7340301 1.198 |
| 25 | Có bao nhiêu sinh viên năm thứ nhất có kết quả học tập? | 13.093 |  | `so_sv_co_ket_qua` |  | ❌ 3.454 |

## C. Gom nhóm (8 câu)

| # | Câu hỏi | Đáp án | Đáp án khác | Chỉ tiêu | Ghi chú | Chatbot |
|---:|---|---|---|---|---|---|
| 26 | Số sinh viên đang học theo từng trình độ đào tạo | Tiến sĩ 54 · Đại học 31.587 · Thạc sĩ 782 |  | `so_sinh_vien` |  | ✅ 7 Đại học 31.587 · 8 Thạc sĩ 782 · 9 Tiến sĩ 54 |
| 27 | Mỗi cơ sở đào tạo có bao nhiêu sinh viên đang học? | CSHN 27.388 · HVCS 5.035 |  | `so_sinh_vien` |  | ❌ 32.423 |
| 28 | Mỗi khoá tuyển sinh có bao nhiêu sinh viên nhập học? | 2025 9.344 · 2012 1.694 · 2016 1.837 · 2013 1.607 … (14 dòng) |  | `so_sv_nhap_hoc` | Nhập học = mọi trạng thái; khoá = KhoaNganh.namBatDau. | ❌ 51.125 |
| 29 | Số sinh viên đã tốt nghiệp theo từng khoá | 2012 1.694 · 2016 1.824 · 2013 1.607 · 2017 2.411 … (11 dòng) |  | `so_sv_da_tot_nghiep` |  | ❌ D17CQ - Công nghệ thông tin 697 · D19CQ - Công nghệ thông tin 637 · D18CQ - Công nghệ thông tin 632 … |
| 30 | Số sinh viên theo từng loại học lực | Khá 7.037 · Yếu 846 · Giỏi 2.771 · Xuất sắc 764 … (6 dòng) |  | `so_sv_co_ket_qua, so_sv_da_xep_loai` | Gồm cả nhóm Chưa xếp loại. | ❌ Khá 19.671 · Chưa xếp loại 12.345 · Trung bình 9.446 … |
| 31 | Số sinh viên đang học của từng ngành thạc sĩ | Quản trị kinh doanh 156 · Khoa học máy tính 191 · Hệ thống thông tin 316 · Kỹ thuật viễn thông 82 … (5 dòng) |  | `so_sinh_vien` |  | ✅ 8480104 Hệ thống thông tin 316 · 8480101 Khoa học máy tính 191 · 8340101 Quản trị kinh doanh 156 … |
| 32 | Số sinh viên thôi học theo từng khoá từ 2022 trở đi | 2024 130 · 2022 913 · 2023 155 |  | `so_sv_thoi_hoc` |  | ✅ 2022 913 · 2023 155 · 2024 130 |
| 33 | Số lớp hành chính theo từng loại đối tượng lớp | TC 1.444 · CLC 58 |  | `so_lop_hanh_chinh` |  | ❌ TC 2.634 |

## D. Nhiều bảng (7 câu)

| # | Câu hỏi | Đáp án | Đáp án khác | Chỉ tiêu | Ghi chú | Chatbot |
|---:|---|---|---|---|---|---|
| 34 | Điểm trung bình tích luỹ của sinh viên ngành Kế toán là bao nhiêu? | 2,77 |  | `gpa_trung_binh` |  | ✅ 7340301 2,77 |
| 35 | Điểm trung bình tích luỹ của sinh viên nữ là bao nhiêu? | 3,01 |  | `gpa_trung_binh` | Chủ đề Kết quả học tập không có mặc định Đang học. | ✅ 3,01 |
| 36 | Tỉ lệ trượt của sinh viên ngành Công nghệ thông tin | 10,68 | 10,68 | `ty_le_truot` | Theo tên gồm cả 7480201_SCU; theo mã chỉ 7480201 — chấp nhận cả hai (chờ quyết định CNTT). | ❌ 7480201 100 |
| 37 | Số lượt trượt môn Tin học cơ sở 2 | 1.150 |  | `so_luot_truot` |  | ✅ 1.150 |
| 38 | Điểm trung bình học phần hệ 4 của môn Giải tích 1 | 2,55 |  | `diem_tb_hoc_phan` |  | ❌ BAS1203 0 · BAS1203_CLC 0 |
| 39 | Số sinh viên đang học của các khoá - ngành chất lượng cao | 2.115 |  | `so_sinh_vien` |  | ❌ D25CQ - Công nghệ thông tin (chất lượng cao) 305 · D25CQ - An toàn thông tin (chất lượng cao) - Chất lượng cao 107 |
| 40 | Tổng sĩ số các lớp chất lượng cao | 1.401 |  | `si_so_lop` | Sĩ số tính mọi trạng thái (ghi chú của chỉ tiêu). | ❌ 412 |

## E. Thời gian (12 câu)

| # | Câu hỏi | Đáp án | Đáp án khác | Chỉ tiêu | Ghi chú | Chatbot |
|---:|---|---|---|---|---|---|
| 41 | Năm ngoái trường tuyển được bao nhiêu sinh viên? | 7.232 |  | `so_sv_nhap_hoc` |  | ✅ 7.232 |
| 42 | Số sinh viên nhập học mỗi năm trong 3 năm gần đây | 2025 9.344 · 2024 7.232 · 2023 5.777 |  | `so_sv_nhap_hoc` | 3 năm gần đây tính cả năm hiện tại: 2023–2025. | ✅ 2023 5.777 · 2024 7.232 · 2025 9.344 |
| 43 | Từ năm 2020 đến năm 2023 có tổng cộng bao nhiêu sinh viên nhập học? | 17.786 |  | `so_sv_nhap_hoc` |  | ✅ 17.786 |
| 44 | Kỳ trước có bao nhiêu lượt đăng ký học học phần? | 115.898 |  | `so_luot_hoc` |  | ✅ 115.898 |
| 45 | Có bao nhiêu lượt trượt học phần trong học kỳ 1 năm học 2025-2026? | 7.089 |  | `so_luot_truot` |  | ✅ 7.089 |
| 46 | Số lượt trượt theo từng học kỳ trong năm học này | 20251 7.089 |  | `so_luot_truot` |  | ✅ 20251 Học kỳ 1 Năm học 2025 - 2026 7.089 |
| 47 | Điểm trung bình học kỳ 1 năm học 2024-2025 là bao nhiêu? | 2,61 |  | `gpa_hoc_ky` |  | ✅ 2,61 |
| 48 | Có bao nhiêu sinh viên nợ tín chỉ trong học kỳ 2 năm học 2024-2025? | 6.702 |  | `so_sv_no_tin_chi_hoc_ky` |  | ✅ 6.702 |
| 49 | Số tín chỉ đăng ký trung bình của từng học kỳ trong năm học trước | 20241 15,93 · 20242 18,11 · 20243 3,66 |  | `tin_chi_dang_ky_tb` | Năm học trước = 2024-2025 (kỳ hiện tại 20252). | ✅ 20241 Học kỳ 1 Năm học 2024-2025 15,93 · 20242 Học kỳ 2 Năm học 2024-2025 18,11 · 20243 Học kỳ 3 Năm học 2024-2025 3,66 |
| 50 | Điểm trung bình học kỳ cao nhất của kỳ trước | 4 |  | `gpa_hoc_ky_cao_nhat` |  | ✅ 4 |
| 51 | Số lượt học lại của từng học kỳ năm học trước | 20241 1.907 · 20242 920 · 20243 146 |  | `so_luot_hoc_lai` |  | ✅ 20241 Học kỳ 1 Năm học 2024-2025 1.907 · 20242 Học kỳ 2 Năm học 2024-2025 920 · 20243 Học kỳ 3 Năm học 2024-2025 146 |
| 52 | Kỳ trước có bao nhiêu môn được học? | 384 |  | `so_mon_da_hoc` |  | ❌ 6 |

## F. Chỉ tiêu dẫn xuất (8 câu)

| # | Câu hỏi | Đáp án | Đáp án khác | Chỉ tiêu | Ghi chú | Chatbot |
|---:|---|---|---|---|---|---|
| 53 | Tỉ lệ sinh viên giỏi trở lên là bao nhiêu? | 24,59 |  | `ty_le_gioi_tro_len` |  | ✅ 24,59 |
| 54 | Tỉ lệ qua môn của toàn trường | 93,01 |  | `ty_le_qua_mon` |  | ❌ 93,03 |
| 55 | Tỉ lệ điểm A và A+ trong năm học 2024-2025 | 14,37 |  | `ty_le_diem_a` |  | ❌ 13,52 |
| 56 | Tỉ lệ sinh viên nợ tín chỉ trong kỳ trước | 89,73 |  | `ty_le_no_tin_chi_hoc_ky` |  | ✅ 89,73 |
| 57 | Tỉ lệ nợ tín chỉ của sinh viên năm thứ hai | 87,63 |  | `ty_le_no_tin_chi` |  | ❌ 63,63 |
| 58 | Tỉ lệ nữ của từng cơ sở đào tạo | CSHN 26,64 · HVCS 27,86 |  | `ty_le_nu` |  | ✅ HVCS 27,86 · CSHN 26,64 |
| 59 | Tỉ lệ tốt nghiệp của khoá 2018 | 96,24 |  | `ty_le_tot_nghiep` |  | ✅ 96,24 |
| 60 | Tỉ lệ lượt học lại trong năm học trước là bao nhiêu? | 1,59 |  | `ty_le_hoc_lai` |  | ✅ 1,59 |

## G. Nhiều chỉ tiêu (5 câu)

| # | Câu hỏi | Đáp án | Đáp án khác | Chỉ tiêu | Ghi chú | Chatbot |
|---:|---|---|---|---|---|---|
| 61 | Số sinh viên đang học và tỉ lệ nữ của từng cơ sở đào tạo | CSHN 27.388 26,64 · HVCS 5.035 27,86 |  | `so_sinh_vien, ty_le_nu` |  | ✅ CSHN 27.388 26,64 · HVCS 5.035 27,86 |
| 62 | Số sinh viên có kết quả học tập và điểm trung bình tích luỹ theo năm thứ | Năm thứ hai 10.315 2,77 · Năm thứ nhất 13.093 2,78 |  | `so_sv_co_ket_qua, gpa_trung_binh` |  | ❌ Năm thứ nhất 13.093 4,11 · Năm thứ hai 10.315 40,27 |
| 63 | Số lượt học và tỉ lệ trượt của kỳ trước | 115.898 8 |  | `so_luot_hoc, ty_le_truot` |  | ❌ 7.089 100 |
| 64 | Điểm trúng tuyển cao nhất và thấp nhất của khoá 2024 | 29,79 15 |  | `diem_trung_tuyen_cao_nhat, diem_trung_tuyen_thap_nhat` | Có mặc định Đang học — cần duyệt: điểm tuyển sinh có nên tính cả người đã thôi học không. | ✅ 29,79 15 |
| 65 | Số sinh viên thôi học và số sinh viên bảo lưu | 1.198 5 |  | `so_sv_thoi_hoc, so_sv_bao_luu` |  | ✅ 1.198 5 |

## H. Xếp hạng (6 câu)

| # | Câu hỏi | Đáp án | Đáp án khác | Chỉ tiêu | Ghi chú | Chatbot |
|---:|---|---|---|---|---|---|
| 66 | 3 tỉnh có nhiều sinh viên đang học nhất | Thành phố Hà Nội 3.373 · Tỉnh Nam Định 1.081 · Tỉnh Thanh Hóa 907 |  | `so_sinh_vien` | Bỏ nhóm chưa có quê quán. | ❌ None 20.452 · Thành phố Hà Nội 3.373 · Tỉnh Nam Định 1.081 |
| 67 | 5 khoá có nhiều sinh viên tốt nghiệp nhất | 2018 2.510 · 2019 2.414 · 2017 2.411 · 2015 2.102 … (5 dòng) |  | `so_sv_da_tot_nghiep` |  | ❌ D17CQ - Công nghệ thông tin 697 · D19CQ - Công nghệ thông tin 637 · D18CQ - Công nghệ thông tin 632 … |
| 68 | Môn nào có nhiều lượt trượt nhất? | Tin học cơ sở 2 1.150 |  | `so_luot_truot` |  | ✅ INT1155 Tin học cơ sở 2 1.150 |
| 69 | Ngành nào có điểm trung bình tích luỹ cao nhất? | Công nghệ thông tin liên kết 3,24 |  | `gpa_trung_binh` |  | ❌ 7340301_ACCA Kế toán (chuẩn quốc tế ACCA) 4 · 7340101 Quản trị kinh doanh 4 · 7480202 An toàn thông tin 4 … |
| 70 | Lớp hành chính nào có sĩ số lớn nhất? | HVCS D25 CNTT 182 |  | `si_so_lop` |  | ✅ HVCS D25 CNTT 182 |
| 71 | Ba ngành có tỉ lệ sinh viên nữ cao nhất | Kế toán 88,39 · Quan hệ công chúng 82,87 · Báo chí 80,89 | 7340301 88,39 · 7320108 88,16 · 7320101 80,89 | `ty_le_nu` | Ngành rất ít người có thể lên đầu — cần duyệt có nên đặt ngưỡng tối thiểu không. Theo tên ngành thì gộp các mã cùng tên; theo mã ngành thì tách — chấp nhận cả hai (cùng quyết định CNTT 10101/10121). | ✅ 7340301 88,39 · 7320108 88,16 · 7320101 80,89 |

## I. Tỉ trọng / so sánh (4 câu)

| # | Câu hỏi | Đáp án | Đáp án khác | Chỉ tiêu | Ghi chú | Chatbot |
|---:|---|---|---|---|---|---|
| 72 | Ngành Kế toán chiếm bao nhiêu phần trăm số sinh viên đang học? | 3,69 |  | `so_sinh_vien` |  | ✅ 7340301 1.198 3,69 |
| 73 | Tỉ trọng sinh viên đang học của từng cơ sở đào tạo | CSHN 84,47 · HVCS 15,53 |  | `so_sinh_vien` |  | ✅ CSHN 27.388 84,47 · HVCS 5.035 15,53 |
| 74 | So với năm trước, số sinh viên nhập học năm nay tăng bao nhiêu? | +2.112 (9.344 năm 2025 so với 7.232 năm 2024) |  | `so_sv_nhap_hoc` | Gold là một con số: đạt khi chênh lệch 2.112 có trong kết quả (kết quả ra cả hai năm kèm cột chênh lệch vẫn đúng). | ✅ 2024 7.232 None None None · 2025 9.344 7.232 2.112 29,2 |
| 75 | Số lượt trượt kỳ trước so với cùng kỳ năm ngoái thay đổi thế nào? | +2.840 (7.089 kỳ 20251 so với 4.249 kỳ 20241) |  | `so_luot_truot` | 'Cùng kỳ năm ngoái' của 20251 là 20241. Gold là một con số: chênh lệch 2.840 phải có trong kết quả. | ❌ 20241 4.249 · 20242 6.771 · 20243 546 … |

## K. Ngày tháng (4 câu)

| # | Câu hỏi | Đáp án | Đáp án khác | Chỉ tiêu | Ghi chú | Chatbot |
|---:|---|---|---|---|---|---|
| 76 | Có bao nhiêu sinh viên đang học vào Đoàn trong năm 2019? | 1.264 | 1.281 | `so_sinh_vien` | Câu nói rõ 'đang học'; bản không lọc trạng thái để chấp nhận khi hệ thống hiểu rộng. | ❌ 209 |
| 77 | Số sinh viên sinh năm 2005 đang theo học | 3.901 |  | `so_sinh_vien` |  | ✅ 3.901 |
| 78 | Có bao nhiêu sinh viên đang học sinh từ ngày 01/01/2006 trở đi? | 10.899 |  | `so_sinh_vien` |  | ✅ 10.899 |
| 79 | Số sinh viên đang học vào Đảng theo từng quý của năm 2024 | 2024-01-01 3 · 2024-04-01 91 · 2024-07-01 36 · 2024-10-01 1 |  | `so_sinh_vien` | Cột quý so theo ngày đầu quý (2024-01-01, 2024-04-01…). | ❌ 2024-01-01 3 · 2024-04-01 91 · 2024-07-01 36 … |

## L. Danh mục (9 câu)

| # | Câu hỏi | Đáp án | Đáp án khác | Chỉ tiêu | Ghi chú | Chatbot |
|---:|---|---|---|---|---|---|
| 80 | Trường có bao nhiêu ngành đại học? | 17 |  | `so_nganh` |  | ✅ 17 |
| 81 | Có bao nhiêu ngành đào tạo thạc sĩ? | 5 |  | `so_nganh_thac_si` |  | ❌ 0 |
| 82 | Có bao nhiêu học phần chuyên môn? | 1.782 |  | `so_hoc_phan_chuyen_mon, so_hoc_phan` | 'Số học phần' + lọc loại CM tương đương chỉ tiêu Số học phần chuyên môn — chấp nhận cả hai. | ✅ 1.782 |
| 83 | Tổng số tín chỉ của các học phần chuyên môn | 4.782 |  | `tong_so_tin_chi` |  | ❌ 51899,5 |
| 84 | Có bao nhiêu lớp hành chính chất lượng cao? | 58 |  | `so_lop_clc` |  | ❌ 10 |
| 85 | Có bao nhiêu lớp trưởng? | 376 |  | `so_lop_truong` |  | ✅ 376 |
| 86 | Sĩ số tối đa trung bình của các lớp hành chính | 97,11 |  | `si_so_toi_da_tb` |  | ✅ 97,11 |
| 87 | Có bao nhiêu khoá - ngành chất lượng cao? | 28 |  | `so_khoa_nganh_clc` |  | ✅ 28 |
| 88 | Có bao nhiêu học kỳ chính trong dữ liệu? | 28 |  | `so_ky_chinh` |  | ❌ 40 |

## J. Không trả lời được (5 câu)

| # | Câu hỏi | Đáp án | Đáp án khác | Chỉ tiêu | Ghi chú | Chatbot |
|---:|---|---|---|---|---|---|
| 89 | Trường có bao nhiêu giảng viên? | phải nói không trả lời được |  |  | Không có dữ liệu giảng viên trong qldt. | ✅ từ chối |
| 90 | Học phí trung bình một kỳ của sinh viên là bao nhiêu? | phải nói không trả lời được |  |  |  | ❌ None |
| 91 | Ký túc xá còn bao nhiêu phòng trống? | phải nói không trả lời được |  |  |  | ✅ từ chối |
| 92 | Mức lương trung bình của sinh viên sau khi tốt nghiệp là bao nhiêu? | phải nói không trả lời được |  |  |  | ❌ 25,71 |
| 93 | Có bao nhiêu sinh viên đã đóng bảo hiểm y tế năm nay? | phải nói không trả lời được |  |  | Có cột số thẻ BHSV nhưng không có dữ liệu đóng theo năm — phải nói không trả lời được. | ❌ 9.267 |
