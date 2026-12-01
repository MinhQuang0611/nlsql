# PTIT AI Assistant (nlsql) — Tài liệu kỹ thuật

26/11/2026 · Dành cho người mới vào dự án: đọc mục 1–3 để hiểu hệ thống, mục 6 để biết khai báo gì trên giao diện.

**Mục lục**

1. Hệ thống làm gì
2. Kiến trúc tổng quan và mô tả từng khối
3. Luồng hoạt động: một câu hỏi đi qua hệ thống
4. Phân quyền & đăng nhập
5. Bảo vệ dữ liệu cá nhân
6. Hướng dẫn khai báo trên giao diện (điền gì, ở đâu)
7. Dữ liệu
8. Công nghệ & kỹ thuật
9. Mô tả API
10. Cấu hình, vận hành, hạn chế
11. Thuật ngữ

---

## 1. Hệ thống làm gì

PTIT AI Assistant là **chatbot hỏi đáp số liệu bằng tiếng Việt** trên dữ liệu quản lý đào tạo của Học viện. Người dùng gõ
câu hỏi như "Có bao nhiêu sinh viên đang học chia theo giới tính?", hệ thống trả lời bằng chữ, kèm bảng, biểu đồ và phần
giải thích "Vì sao ra kết quả này?".

![Câu trả lời của chatbot](img/tai_lieu_ky_thuat/s15_chat_tra_loi.png)

*Hình 1. Một câu trả lời: câu chữ, dòng tóm tắt cách tính, biểu đồ, câu hỏi gợi ý tiếp theo.*

**Ý tưởng chính — AI không tự viết SQL.** Cách làm giống điền một phiếu yêu cầu:

1. Người làm mô hình **khai trước ý nghĩa dữ liệu** trên giao diện: bảng nào chứa gì, cột nào nghĩa là gì, chỉ tiêu
   "số sinh viên đang học" tính thế nào, bảng nào nối với bảng nào. Phần khai báo này gọi là **Semantic Layer**.
2. Khi có câu hỏi, AI chỉ **chọn trong những gì đã khai** để điền một **phiếu** (chỉ tiêu nào, chia theo gì, lọc gì,
   thời gian nào).
3. **Code** của hệ thống đọc phiếu và dựng câu SQL, tự chèn điều kiện phân quyền, rồi chạy trên CSDL.

Nhờ vậy AI không bịa được tên bảng / cột, công thức chỉ tiêu luôn đúng như đã duyệt, và ai xem được dữ liệu nào do code
quyết định, không do AI.

## 2. Kiến trúc tổng quan

![Kiến trúc tổng quan](img/tai_lieu_ky_thuat/01_kien_truc.png)

*Hình 2. Các khối của hệ thống. Màu tím: AI; xanh: code của hệ thống; vàng: phân quyền; xám: nơi lưu dữ liệu. Mũi tên ghi
rõ thứ được gửi đi.*

### 2.1 Mô tả từng khối

| Khối | Làm gì | Code ở đâu |
|---|---|---|
| **Giao diện web** | Trang cho người hỏi (Chat, Khám phá, Dashboard) và cho người làm mô hình / quản trị (Semantic Layer, Quy định nghiệp vụ, Phân quyền). Gọi backend qua HTTPS, gửi kèm token đăng nhập | `wren-ui/` (Next.js) |
| **① Cổng phân quyền** | Mọi request đi qua đây trước. Đọc token → tra tài khoản trong CSDL nội bộ → biết "ai đang hỏi" (nhóm, thuộc tính như `don_vi = KCN1`) → ghi vào ngữ cảnh của request để các khối sau dùng. Chặn đường dẫn mà tài khoản không được gọi | `api/access_middleware.py`, `api/auth.py`, `semantic/access.py` |
| **② Bộ xử lý hỏi đáp** | Chuỗi các bước (đồ thị LangGraph): phân loại câu hỏi → chọn chủ đề → điền phiếu → kiểm phiếu → dựng SQL → chạy → viết câu trả lời. Chỉ khối này gọi OpenAI | `graph/builder.py`, `agents/*.py` |
| **③ Semantic Layer** | "Từ điển dữ liệu": bảng, cột, chỉ tiêu, quan hệ, thời gian, chủ đề, câu mẫu, chính sách quyền. Bộ xử lý đọc ở đây để biết đưa trường nào cho AI | `semantic/dictionary.py`, `semantic/views.py` |
| **④ Bộ dựng SQL** | Nhận phiếu → dựng SQL. Chỉ nối bảng theo quan hệ đã duyệt, áp điều kiện mặc định của chủ đề và **tự chèn điều kiện quyền** của người hỏi. Trang Khám phá cũng dùng chung bộ này nên số liệu hai nơi luôn khớp | `semantic/engine.py`, `semantic/compile.py` |
| **⑤ API quản trị** | Lưu những gì người làm mô hình khai trên giao diện (bảng, cột, chủ đề, câu mẫu, tài khoản, quyền) vào CSDL nội bộ | `api/routers/*.py` |
| **OpenAI** (bên ngoài) | Mô hình `gpt-4o-mini`. Chỉ nhận câu hỏi, mô tả trường, và kết quả **đã che** thông tin cá nhân (mục 5) | `utils/llm.py` |
| **PostgreSQL nội bộ** | Mọi thứ hệ thống tự quản: khai báo Semantic Layer, chủ đề, câu mẫu, tài khoản, lịch sử chat, phản hồi | `db/`, `api/models/` |
| **Qdrant** | Kho vector: tìm câu hỏi thường gặp (FAQ), quy định chữ, chỉ tiêu gần nghĩa | `utils/`, `semantic/metric_index.py` |
| **ClickHouse `qldt`** | Dữ liệu đào tạo thật của trường. Hệ thống **chỉ đọc**, không sửa | — |
| **Redis** | Lưu tạm kết quả truy vấn 1 giờ (cùng câu SQL thì không chạy lại) | — |

### 2.2 Ai dùng phần nào

| Người dùng | Trang | Làm gì |
|---|---|---|
| Người hỏi (GV khoa, Phòng Đào tạo…) | Trang chủ, Khám phá, Dashboard | Hỏi số liệu, tự kéo thả, xem bảng tổng hợp — chỉ thấy dữ liệu trong quyền mình |
| Người làm mô hình | Semantic Layer, Quy định nghiệp vụ, Danh mục, FAQ | Khai ý nghĩa dữ liệu, chủ đề, câu mẫu (mục 6) |
| Quản trị | Phân quyền | Tạo tài khoản, gán nhóm, đặt quyền dữ liệu |

## 3. Luồng hoạt động

### 3.1 Một câu hỏi đi qua hệ thống

![Luồng xử lý một câu hỏi](img/tai_lieu_ky_thuat/02_luong_cau_hoi.png)

*Hình 3. Câu "Có bao nhiêu sinh viên nữ đang học?" do GV khoa CNTT hỏi. AI làm 4 bước (tím), còn lại là code.*

| # | Bước | Ai làm | Chuyện gì xảy ra | Code |
|---|---|---|---|---|
| 1 | Người dùng hỏi | — | Giao diện gửi câu hỏi + token | `wren-ui/src/components/pages/home/chat/` |
| 2 | Nhận ra người hỏi | Code | Cổng phân quyền: `gv_cntt` thuộc nhóm `khoa`, `don_vi = KCN1` | `api/access_middleware.py` |
| 3 | Phân loại câu hỏi | AI | Hỏi số liệu / hỏi quy định / chào hỏi / câu hỏi thường gặp (FAQ khớp thì trả lời ngay) | `agents/router_agent.py` |
| 4 | Chọn chủ đề | AI | Chọn "Hồ sơ sinh viên" — chỉ trong các chủ đề người hỏi được vào. Câu hỏi trùng câu mẫu → dùng luôn phiếu đã duyệt, bỏ qua bước 5 | `agents/view_planner.py` |
| 5 | Điền phiếu | AI | AI nhận danh sách trường của chủ đề (đã bỏ trường bị ẩn với người hỏi) và điền phiếu JSON: `so_sinh_vien`, lọc `gioi_tinh = Nữ` | `agents/view_planner.py` |
| 6 | Kiểm phiếu | Code | Giá trị "Nữ" có thật trong dữ liệu? Thời gian hợp lệ? Sai → trả lỗi để AI điền lại một lần | `agents/view_planner.py` |
| 7 | Dựng SQL + chèn quyền | Code | Phiếu → SQL; tự thêm `JOIN Nganh … AND maDonVi = 'KCN1'` theo quyền | `semantic/engine.py` |
| 8 | Chạy trên CSDL | Code | Kiểm cú pháp (EXPLAIN) → chạy trên ClickHouse → lưu Redis. Lần kiểm cuối: SQL phải do bộ dựng tạo dưới quyền người hỏi mới được chạy | `agents/executor_agent.py` |
| 9 | Viết câu trả lời | AI | AI nhận tối đa 10 dòng kết quả (cột cá nhân đã che) và viết câu trả lời; chọn biểu đồ; gợi ý câu hỏi tiếp | `agents/answer_agent.py`, `agents/chart_agent.py` |

Một câu hỏi số liệu gọi AI khoảng 4–6 lần. Câu trùng câu mẫu bỏ được bước điền phiếu.

### 3.2 Người hỏi thấy gì trên giao diện

![Màn hình chào](img/tai_lieu_ky_thuat/s14_chat_chao.png)

*Hình 4. Màn hình chào. Viên vàng "Theo quyền của GV khoa CNTT" cho biết đang hỏi dưới quyền ai. Các nút chủ đề và câu
gợi ý chỉ hiện những gì người này hỏi được và có số liệu.*

![Vì sao ra kết quả này](img/tai_lieu_ky_thuat/s16_chat_vi_sao.png)

*Hình 5. Bấm "Vì sao ra kết quả này?": chỉ tiêu đã dùng, chia theo gì, điều kiện luôn áp, khung vàng ghi rõ dữ liệu đã bị
giới hạn theo quyền nào, các bước xử lý, phiếu AI điền và câu SQL.*

### 3.3 Các luồng khác

- **Khám phá / Dashboard:** người dùng tự chọn chủ đề → trường, chỉ tiêu, bộ lọc. Đi thẳng vào bộ dựng SQL (không qua
  AI), nên cùng con số và cùng quyền với chatbot. Bấm một con số để xem dòng chi tiết. Dashboard ghép nhiều ô Khám phá.
- **Khai báo mô hình:** người làm mô hình sửa trên giao diện → API quản trị lưu vào CSDL nội bộ → có hiệu lực trong
  ≤ 2 phút. Chi tiết ở mục 6.
- **Phản hồi:** người hỏi bấm 👎 → câu hỏi hiện ở "Câu hỏi cần xem" → người làm mô hình sửa mô tả hoặc thêm câu mẫu.

## 4. Phân quyền & đăng nhập

![Cùng câu hỏi, ba người ba kết quả](img/tai_lieu_ky_thuat/03_phan_quyen.png)

*Hình 6. AI điền cùng một phiếu cho mọi người. Khác biệt nằm ở bước code dựng SQL: mỗi người được chèn điều kiện theo
quyền của mình.*

### 4.1 Khái niệm

| Khái niệm | Ý nghĩa | Ví dụ |
|---|---|---|
| Nhóm | Gán cho tài khoản, dùng để khớp với chính sách của chủ đề | `khoa`, `phong_dao_tao` |
| Thuộc tính | Giá trị riêng của tài khoản, bộ lọc dòng đọc qua `{ securityContext.<tên> }` | `don_vi = KCN1` |
| Chính sách (của chủ đề) | Mỗi nhóm thấy dòng nào (lọc theo cột nào) và trường nào (ẩn trường nào) | Nhóm `khoa`: lọc `Ngành › Mã đơn vị = don_vi`, ẩn cột cá nhân |
| Chặn mặc định | Chủ đề đã khai chính sách thì nhóm không có chính sách sẽ không vào được | Tài khoản chưa có nhóm → không thấy chủ đề nào |
| Xem với quyền của | Quản trị đóng vai một tài khoản để thử quyền | Quản trị xem như GV khoa CNTT |

### 4.2 Hệ thống áp quyền ở đâu

| Lúc | Việc |
|---|---|
| Đăng nhập | `POST /auth/login` → token (12 giờ). Mật khẩu tạm → bắt đổi ở lần đầu. Sai 5 lần / 5 phút → khoá tạm |
| Mỗi request | Cổng phân quyền kiểm token → tra nhóm + thuộc tính (cache 30 giây) → đặt "người hỏi" cho cả lượt xử lý |
| Chọn chủ đề, đưa trường cho AI | Bỏ chủ đề nhóm không được vào; bỏ trường bị ẩn khỏi danh sách AI đọc |
| Dựng SQL | Thay `{ securityContext.don_vi }` bằng giá trị của người hỏi, chèn điều kiện vào SQL |
| Chạy SQL | Chỉ chạy SQL do bộ dựng tạo dưới quyền người hỏi; đường "AI tự viết SQL" bị tắt với tài khoản bị giới hạn |

Chính sách hiện có: nhóm `phong_dao_tao` thấy hết; nhóm `khoa` chỉ thấy dòng của khoa mình và không thấy cột cá nhân;
chủ đề "Danh mục đào tạo" không lọc.

Chế độ hiện tại `AUTH_REQUIRED=false`: không đăng nhập vẫn dùng được với quyền quản trị (để demo). Bật `true` thì mọi API
trừ đăng nhập đều cần token.

## 5. Bảo vệ dữ liệu cá nhân

![Dữ liệu gửi cho AI đã bị che](img/tai_lieu_ky_thuat/04_du_lieu_ca_nhan.png)

*Hình 7. Người có quyền thấy giá trị thật trên màn hình; bản gửi cho AI viết câu trả lời đã bị che. Ví dụ minh hoạ, không
phải dữ liệu thật.*

Nguyên tắc: **AI chỉ thấy mô tả dữ liệu khi dựng truy vấn; dữ liệu thật nếu đi qua AI phải đã bị che; ai xem được gì do
phân quyền quyết định, không do AI.**

### 5.1 Đánh dấu cột cá nhân

37 cột của bảng `SinhVien` được đánh dấu **Thông tin cá nhân** trên Semantic Layer (họ tên, ngày sinh, SĐT, email, quê quán,
dân tộc, tôn giáo, đảng viên, CCCD, tài khoản ngân hàng, sức khoẻ…). Cột không cần cho hỏi đáp (CCCD, tài khoản ngân hàng,
sức khoẻ…) không đưa vào chủ đề nào, nên không ai hỏi ra được. Cách đánh dấu: mục 6.2.

### 5.2 Gửi gì cho OpenAI

| Bước | Gửi đi | Có dữ liệu thật? |
|---|---|---|
| Tìm FAQ / quy định | Câu hỏi | Không |
| Phân loại, chọn chủ đề | Câu hỏi, lịch sử chat, mô tả chủ đề | Không |
| Điền phiếu | Câu hỏi + **mô tả trường** (tên, ý nghĩa, cách gọi, giá trị chung như "Nam / Nữ", "Đang học") | Không |
| Dựng SQL, chạy SQL | — (code của hệ thống, không gửi ra ngoài) | — |
| Viết câu trả lời | Câu hỏi + tối đa 10 dòng kết quả, **cột cá nhân đã che** | Đã che |
| Chọn biểu đồ (khi cần) | Tên cột + 3 dòng mẫu, **cột cá nhân đã che** | Đã che |
| Câu hỏi gợi ý | Câu hỏi, câu trả lời bằng chữ, tên các trường được xem | Không |

Cách che (`utils/pii.py`): chữ giữ ký tự đầu mỗi từ (`Nguyễn Văn An` → `N••• V••• A•••`), dãy số giữ 2 số đầu và 2 số cuối
(`0912345678` → `09••••••78`). Chỉ bản gửi đi bị che; bảng hiển thị cho người có quyền vẫn là giá trị thật. OpenAI không
dùng dữ liệu API để huấn luyện mô hình nhưng giữ tối đa 30 ngày để giám sát lạm dụng (muốn không lưu phải đăng ký Zero Data
Retention).

### 5.3 Ai xem được gì

- Nhóm `khoa` không thấy 8 cột cá nhân của chủ đề Hồ sơ sinh viên (họ tên ở các chủ đề khác), chỉ thấy dòng thuộc khoa
  mình; cột bị ẩn bị bỏ khỏi danh sách AI đọc và khỏi trang Khám phá.
- Trang Khám phá luôn hiển thị cột cá nhân dạng đã che.
- Tra tên trong câu hỏi (gợi ý giá trị) tắt với tài khoản bị giới hạn.

### 5.4 Lưu trữ

| Nơi | Lưu gì | Thời hạn |
|---|---|---|
| `conversations`, `messages` | Câu hỏi, câu trả lời, SQL | Chưa đặt thời hạn |
| Redis | Kết quả truy vấn (khoá theo câu SQL) | 1 giờ |
| Trình duyệt (localStorage) | Lịch sử chat của chính người dùng, token đăng nhập | Tới khi xoá / đăng xuất |
| Nhật ký máy chủ | Số dòng, thời gian chạy (không ghi dữ liệu kết quả) | Theo cấu hình Docker |

### 5.5 Việc còn phải làm trước khi dùng thật

- Bật bắt buộc đăng nhập (`AUTH_REQUIRED=true`), đổi mật khẩu quản trị, bỏ `AUTH_DEMO_ACCOUNTS`.
- Tách **dữ liệu cá nhân nhạy cảm** (dân tộc, tôn giáo, đảng viên, sức khoẻ…): mặc định ẩn với mọi nhóm, chỉ cho đếm qua
  chỉ tiêu đã khai.
- Che theo quyền (hiện chỉ có thấy hết / ẩn hẳn).
- Nhật ký truy cập cột cá nhân; thời hạn lưu lịch sử hội thoại; xoá trạng thái chat cũ không còn dùng (`checkpoint_*`).
- Phía tổ chức: Zero Data Retention với OpenAI hoặc mô hình chạy nội bộ; đánh giá tác động khi chuyển dữ liệu cá nhân ra
  nước ngoài theo Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15 (hiệu lực 01/01/2026).

## 6. Hướng dẫn khai báo trên giao diện

Phần này dành cho người làm mô hình. Thứ tự khai báo cho một bảng / chủ đề mới:

![Thứ tự khai báo](img/tai_lieu_ky_thuat/05_quy_trinh_khai_bao.png)

*Hình 8. Sáu bước, làm lần lượt từ trái sang phải. Bước 1–3 ở trang Semantic Layer, bước 4–5 ở Quy định nghiệp vụ,
bước 6 ở Phân quyền.*

Mọi trang đều ở `https://chat.smartql.ript.vn`. Sửa xong bấm **Lưu**; có hiệu lực với chatbot trong ≤ 2 phút.

### 6.1 Đăng nhập

![Trang đăng nhập](img/tai_lieu_ky_thuat/s01_dang_nhap.png)

*Hình 9. Đăng nhập bằng tên đăng nhập + mật khẩu. Các nút "tài khoản demo" chỉ để thử quyền, sẽ bỏ khi dùng thật.*

### 6.2 Bước 1 — Khai bảng & cột (Semantic Layer › Cột)

Vào **Semantic Layer**, chọn bảng ở cây bên trái, mở tab **Cột**.

![Danh sách cột](img/tai_lieu_ky_thuat/s02_sl_cot.png)

*Hình 10. Mỗi dòng là một cột. Cột "Cho chatbot" cho biết cột đã đủ mô tả chưa (Mô tả, số cách gọi). Bật "Ẩn cột trống /
kỹ thuật" để chỉ thấy cột cần khai.*

Bấm vào một cột để mở hồ sơ cột:

![Hồ sơ một cột](img/tai_lieu_ky_thuat/s03_sl_cot_sua.png)

*Hình 11. Hồ sơ cột "Trạng thái học".*

| Ô | Điền gì | Ví dụ (cột `trangThaiHoc`) |
|---|---|---|
| Tên hiển thị | Tên tiếng Việt người dùng hiểu | Trạng thái học |
| Vai trò | Khoá / Phân nhóm (dùng để chia, lọc) / Đo lường (số để cộng, trung bình) / Thời gian / Thuộc tính | Phân nhóm |
| Mô tả | Cột chứa gì, khác cột giống nó ở đâu. AI đọc ô này để chọn cột | "Trạng thái học hiện tại: Đang học, Đã tốt nghiệp, Thôi học…" |
| Cách người dùng gọi | Các cách người dùng hay nói, mỗi cách một thẻ | trạng thái học, tình trạng học tập |
| Khoá chính / Khoá ngoại, Bảng tham chiếu | Chỉ cho cột khoá | — |
| Đơn vị, Kiểu thời gian, Phép gom được dùng | Cột số: đơn vị và phép tính hợp lệ; cột ngày: kiểu thời gian | — |
| **Thông tin cá nhân** | Bật nếu cột chứa dữ liệu cá nhân → bị che khi gửi AI, dùng cho phân quyền (mục 5) | Tắt |
| Danh sách giá trị cố định | Bật cho cột phân loại ≤ 50 giá trị; bấm để lấy giá trị thật từ dữ liệu | Đang học, Đã tốt nghiệp, Thôi học… |
| Người dùng gọi là (từng giá trị) | Cách gọi khác của từng giá trị, để AI hiểu câu hỏi đời thường | Đang học → "còn học", "đang theo học"; Thôi học → "nghỉ học", "bỏ học" |

Ở tab **Thông tin chung** của bảng: mô tả bảng ("bảng chứa gì, khác bảng giống nó ở đâu", ≥ 60 ký tự) và "một dòng là gì"
(ví dụ: một dòng là một sinh viên).

### 6.3 Bước 2 — Chỉ tiêu & điều kiện lọc (Semantic Layer › Đo lường, Điều kiện lọc)

**Chỉ tiêu** là con số tính sẵn, đã duyệt công thức. Câu hỏi khớp chỉ tiêu thì AI không tự nghĩ công thức.

![Khai chỉ tiêu](img/tai_lieu_ky_thuat/s04_sl_do_luong.png)

*Hình 12. Chỉ tiêu "Số sinh viên đang học": giữa là các ô cần điền; phải là giá trị hiện tại (bấm để thử ra số) và định
nghĩa dạng văn bản.*

| Ô | Điền gì | Ví dụ |
|---|---|---|
| Tên hiển thị / Tên mã | Tên tiếng Việt; tên mã không dấu (bấm "Tạo từ tên") | Số sinh viên đang học / `so_sinh_vien` |
| Phép tính | Đếm số dòng, Đếm không trùng, Tổng, Trung bình, Tỉ lệ… | Đếm số dòng |
| Luôn lọc theo | Điều kiện tự áp dù câu hỏi không nhắc | Sinh viên đang học |
| Mô tả | Chỉ tiêu tính gì, không tính gì | "Chỉ đếm sinh viên Đang học. Không tính đã tốt nghiệp, thôi học…" |
| Cách người dùng gọi | Các cách hỏi hay gặp | bao nhiêu sinh viên, số sv, quy mô sinh viên |
| Câu ghi chú bắt buộc | (Tuỳ chọn) câu luôn kèm trong câu trả lời | — |

Sau khi điền, xem ô **Giá trị hiện tại** ra đúng số mong đợi (ví dụ 32.423) rồi mới lưu.

**Điều kiện lọc** (tab Điều kiện lọc): đặt tên cho một điều kiện hay dùng, ví dụ "Sinh viên đang học" =
`trangThaiHoc = 'Đang học'`. Dùng lại ở ô "Luôn lọc theo" của chỉ tiêu và ở điều kiện mặc định của chủ đề.

### 6.4 Bước 3 — Quan hệ & thời gian (Semantic Layer › Quan hệ, Thời gian)

![Quan hệ giữa bảng](img/tai_lieu_ky_thuat/s05_sl_quan_he.png)

*Hình 13. Mỗi thẻ là một cách nối từ bảng này sang bảng khác (nhiều → một). Nhãn xanh "Đã duyệt" là đang được dùng; "Chờ
duyệt" thì chưa.*

Làm gì: với mỗi quan hệ đề xuất, bấm **Kiểm tra** (hệ thống kiểm kiểu dữ liệu, tính duy nhất, dòng không nối được) → đọc
kết quả → **Duyệt** nếu đúng. Chỉ quan hệ đã duyệt mới được bộ dựng SQL dùng để nối bảng. Nối sai thì **Thu hồi**.

![Cột thời gian](img/tai_lieu_ky_thuat/s06_sl_thoi_gian.png)

*Hình 14. Tab Thời gian: trái là "bây giờ" theo lịch học kỳ thật (kỳ trước, năm học này…); dưới là ô chọn cột kỳ / năm của
bảng.*

Làm gì: chọn **cột thời gian chính** của bảng (cột ngày), và nếu dữ liệu theo học kỳ thì chọn **cột kỳ / năm** cùng loại
giá trị (Năm, Mã học kỳ). Nhờ đó câu "năm ngoái", "3 kỳ gần đây" được code quy đổi đúng.

### 6.5 Bước 4 — Chủ đề (Quy định nghiệp vụ › Chủ đề)

Chủ đề gom các bảng hay hỏi cùng nhau (ví dụ "Hồ sơ sinh viên" = Sinh viên + Ngành + Khoá – ngành + Lớp…). AI chọn chủ đề
trước, rồi chỉ thấy các trường trong chủ đề đó.

![Tổng quan chủ đề](img/tai_lieu_ky_thuat/s07_cd_tong_quan.png)

*Hình 15. Tab Tổng quan: bảng chính, số chỉ tiêu, số trường đưa cho AI (thanh "Gọn"), số câu mẫu, điều kiện mặc định,
hướng dẫn cho AI.*

| Ô | Điền gì | Ví dụ |
|---|---|---|
| Tên, mô tả | Chủ đề trả lời được câu hỏi gì. AI đọc mô tả để chọn chủ đề | "Thông tin cá nhân, ngành, khoá, trạng thái học của sinh viên…" |
| Bảng chính / bảng đi kèm | Bảng chứa con số chính và các bảng nối thêm để chia / lọc | SinhVien + KhoaNganh, Nganh, LopHanhChinh… |
| Điều kiện mặc định | Áp khi câu hỏi không nói khác | Sinh viên đang học |
| Hướng dẫn cho AI | Lưu ý nghiệp vụ, mỗi ý một dòng | "Khoá (D20, K20…) là Năm khoá của Khoá – ngành" |

![Thành phần cho AI](img/tai_lieu_ky_thuat/s08_cd_thanh_phan.png)

*Hình 16. Tab Thành phần cho AI: chọn trường và chỉ tiêu AI được thấy. Thanh đo "độ nặng" nên ở vùng xanh (khoảng 20–50
trường) — đưa quá nhiều trường AI dễ chọn nhầm.*

### 6.6 Bước 5 — Câu hỏi mẫu & hỏi thử (Chủ đề › Câu hỏi mẫu, Hỏi thử)

![Câu hỏi mẫu](img/tai_lieu_ky_thuat/s09_cd_cau_mau.png)

*Hình 17. Mỗi câu mẫu = câu hỏi + phiếu đúng (thẻ đỏ: chỉ tiêu; thẻ xám: chia theo / lọc). Câu hỏi trùng câu mẫu thì
chatbot dùng thẳng phiếu này; câu khác thì AI xem các câu mẫu gần nhất để điền theo.*

Làm gì:

1. Vào tab **Hỏi thử**, gõ câu hỏi thật người dùng hay hỏi.
2. Xem phiếu và kết quả. Đúng → **Lưu thành câu mẫu**. Sai → sửa mô tả cột / chỉ tiêu (bước 1–2) rồi hỏi lại, không thêm
   luật bắt chữ.
3. Mỗi chủ đề 4–8 câu mẫu, mỗi câu một kiểu hỏi khác nhau (đếm, chia theo, so sánh, xếp hạng, theo thời gian…).

### 6.7 Bước 6 — Phân quyền (Phân quyền › Người dùng, Quyền dữ liệu)

**Người dùng:** tạo tài khoản, gán nhóm, đặt thuộc tính.

![Danh sách người dùng](img/tai_lieu_ky_thuat/s11_pq_nguoi_dung.png)

*Hình 18. Bảng người dùng. Cột Nhóm sửa trực tiếp tại ô. Nút ⋯ cuối dòng: Sửa (thuộc tính), Đặt lại mật khẩu, Xem với
quyền này, Tắt.*

| Ô | Điền gì | Ví dụ |
|---|---|---|
| Tên đăng nhập, Họ tên | — | `gv_cntt`, GV khoa CNTT |
| Vai trò | Người hỏi / Soạn mô hình / Duyệt mô hình / Quản trị | Người hỏi |
| Nhóm | Khớp với nhóm trong chính sách | `khoa` |
| Thuộc tính | Tên + giá trị, dùng cho lọc dòng | `don_vi = KCN1` |
| Mật khẩu | "Đặt lại mật khẩu" tạo mật khẩu tạm, người dùng đổi ở lần đăng nhập đầu | — |

**Quyền dữ liệu:** chọn nhóm bên trái, đặt quyền cho từng chủ đề.

![Quyền dữ liệu theo nhóm](img/tai_lieu_ky_thuat/s12_pq_quyen_du_lieu.png)

*Hình 19. Nhóm `khoa`: mỗi dòng là một chủ đề. Cột "Xem dữ liệu": Toàn bộ / Lọc theo thuộc tính / Chặn. Cột "Trường được
xem": mọi trường hoặc ẩn một số trường.*

Chọn "Lọc theo thuộc tính…" để mở hộp lọc dòng:

![Lọc dòng theo thuộc tính](img/tai_lieu_ky_thuat/s13_pq_loc_dong.png)

*Hình 20. Chọn cột cần lọc (Ngành › Mã đơn vị quản lý ngành) và thuộc tính người dùng (`don_vi`). Ô Tóm tắt đọc lại bằng
câu: "Người trong nhóm khoa được xem các dòng có Mã đơn vị bằng don_vi của họ".*

Bấm **Lưu thay đổi** ở thanh dưới. Kiểm tra lại bằng nút "Xem với quyền này" ở trang Người dùng hoặc tab **Quyền truy
cập** của chủ đề:

![Quyền truy cập của chủ đề](img/tai_lieu_ky_thuat/s10_cd_quyen.png)

*Hình 21. Tab Quyền truy cập ở chủ đề: đọc chính sách thành câu cho từng nhóm (trường nào, dòng nào).*

### 6.8 Kiểm tra trước khi xong

| Việc | Ở đâu |
|---|---|
| Mô hình không còn lỗi đỏ | Nút **Kiểm tra mô hình** trên đầu trang Semantic Layer |
| Chỉ tiêu ra đúng số | Semantic Layer › Đo lường › Giá trị hiện tại |
| Câu hỏi thật trả lời đúng | Chủ đề › Hỏi thử |
| Quyền đúng | Đăng nhập tài khoản demo hoặc "Xem với quyền của", hỏi một câu, xem khung vàng trong "Vì sao" |

## 7. Dữ liệu

### 7.1 Dữ liệu nghiệp vụ (ClickHouse `qldt`, chỉ đọc)

CSDL có **253 bảng**; **11 bảng** đã khai trên Semantic Layer (đủ cho câu hỏi về sinh viên, điểm, kết quả học tập, lớp,
danh mục đào tạo):

| Bảng | Tên hiển thị | Số dòng | Số cột | Chỉ tiêu đã khai |
|---|---|---:|---:|---:|
| `SinhVien` | Sinh viên | 51.125 | 113 | 26 |
| `DiemHocPhan` | Điểm học phần | 304.478 | 31 | 17 |
| `KqhtTichLuy` | Kết quả học tập tích luỹ | 23.408 | 24 | 12 |
| `KqhtHocKy` | Kết quả học tập theo học kỳ | 52.979 | 36 | 9 |
| `LopHanhChinhSinhVien` | Sinh viên trong lớp hành chính | 51.346 | 14 | 4 |
| `LopHanhChinh` | Lớp hành chính | 1.502 | 20 | 4 |
| `HocPhan` | Học phần (môn học) | 1.885 | 32 | 5 |
| `KhoaNganh` | Khoá – ngành | 386 | 24 | 6 |
| `Nganh` | Ngành | 76 | 52 | 5 |
| `HocKy` | Học kỳ | 40 | 41 | 3 |
| `TrinhDoDaoTao` | Trình độ đào tạo | 3 | 17 | 1 |

Lưu ý: 34/76 ngành chưa có mã đơn vị (khoa) → 828 sinh viên không thuộc khoa nào; dữ liệu điểm đầy đủ từ HK1 2024–2025.

### 7.2 Semantic Layer (khai trên giao diện, lưu ở CSDL nội bộ)

| Thành phần | Số lượng | Ý nghĩa |
|---|---:|---|
| Bảng đã khai | 11 | Mô tả bảng, "một dòng là gì", nhóm nghiệp vụ |
| Cột | 404 | Tên hiển thị, mô tả, vai trò, cách gọi, danh sách giá trị + cách gọi giá trị, dấu "thông tin cá nhân" |
| Chỉ tiêu | 92 | Công thức đã duyệt, điều kiện luôn lọc, cách gọi |
| Điều kiện lọc có tên | 47 | Ví dụ "Sinh viên đang học" |
| Quan hệ đã duyệt | 16 | Khoá nối giữa bảng (đã kiểm) |
| Quy tắc có điều kiện | 5 | Ví dụ "học lực xuất sắc" = GPA ≥ ngưỡng |
| Chủ đề | 6 | Bảng + thành phần cho AI + mặc định + hướng dẫn + quyền |
| Câu mẫu đã duyệt | 34 | Câu hỏi + phiếu đúng |
| Cột thông tin cá nhân | 37 | Dùng cho che dữ liệu và phân quyền |

Sáu chủ đề:

| Chủ đề | Bảng chính | Bảng đi kèm |
|---|---|---|
| Hồ sơ sinh viên | SinhVien | KhoaNganh, Nganh, TrinhDoDaoTao, LopHanhChinhSinhVien, LopHanhChinh |
| Điểm học phần | DiemHocPhan | HocPhan, SinhVien, KhoaNganh, Nganh, HocKy, LopHanhChinhSinhVien, LopHanhChinh |
| Kết quả học tập tích luỹ | KqhtTichLuy | SinhVien, KhoaNganh, Nganh, TrinhDoDaoTao, LopHanhChinhSinhVien, LopHanhChinh |
| Kết quả học tập theo học kỳ | KqhtHocKy | SinhVien, KhoaNganh, Nganh, HocKy, TrinhDoDaoTao, LopHanhChinhSinhVien, LopHanhChinh |
| Lớp hành chính | LopHanhChinh, LopHanhChinhSinhVien | SinhVien, KhoaNganh, Nganh |
| Danh mục đào tạo | Nganh, KhoaNganh, HocPhan, HocKy, TrinhDoDaoTao | — |

### 7.3 CSDL nội bộ (PostgreSQL)

| Bảng | Chứa gì | Số dòng |
|---|---|---:|
| `dataset_dictionary`, `column_dictionary` | Bảng / cột đã khai, chỉ tiêu, điều kiện lọc, cột thời gian | 11 / 404 |
| `relationship_contract` | Quan hệ giữa bảng (đề xuất, đã kiểm, đã duyệt / thu hồi) | 29 |
| `subject_area` | Chủ đề: bảng, thành phần cho AI, mặc định, hướng dẫn, chính sách quyền | 6 |
| `view_example` | Câu mẫu đã duyệt | 34 |
| `expert_rule` | Quy tắc có điều kiện | 5 |
| `QuyDinhNghiepVu` | Quy định chữ (văn bản nghiệp vụ) | 40 |
| `FAQ` | Câu hỏi thường gặp | 6 |
| `app_user` | Tài khoản: vai trò, nhóm, thuộc tính, mật khẩu (băm scrypt) | 8 |
| `conversations`, `messages` | Lịch sử hội thoại | 523 / 1.253 |
| `chat_feedback` | Phản hồi 👍/👎 | 3 |
| `dashboard`, `saved_query` | Dashboard, truy vấn đã lưu | 1 / 0 |
| `checkpoint*` | Trạng thái chat của phiên bản cũ, không còn dùng (nên xoá — mục 5.5) | 22.700 |

### 7.4 Qdrant và Redis

| Collection Qdrant | Số điểm | Dùng cho |
|---|---:|---|
| `knowledge_collection` | 40 | Tìm quy định chữ liên quan câu hỏi |
| `faq_collection` | 6 | Khớp câu hỏi thường gặp |
| `metric_collection_qldt` | 92 | Tìm chỉ tiêu gần nghĩa |

Redis: cache kết quả truy vấn 1 giờ, khoá theo chính câu SQL (SQL có điều kiện quyền khác nhau → khoá khác nhau).

## 8. Công nghệ & kỹ thuật

### 8.1 Công nghệ

| Lớp | Công nghệ |
|---|---|
| Backend | Python 3.12, FastAPI, uvicorn, SQLAlchemy 2 (async), Pydantic v2, Alembic |
| Điều phối AI | LangGraph, LangChain, `langchain-openai`; structured output (JSON schema) |
| Mô hình | `gpt-4o-mini`; embedding `text-embedding-3-small` |
| SQL | Bộ dựng SQL riêng (`semantic/engine.py`), `clickhouse-sqlalchemy` |
| Giao diện | Next.js 14, React 18, TypeScript, antd 4, styled-components; biểu đồ Vega-Lite |
| Hạ tầng | Docker Compose (5 container); dev: `uvicorn --reload` + `yarn dev` |

### 8.2 Kỹ thuật chính

| Kỹ thuật | Làm gì |
|---|---|
| Semantic layer | Khai ý nghĩa dữ liệu một lần: cột, giá trị, chỉ tiêu, quan hệ, thời gian |
| Chủ đề | Mỗi chủ đề là một "khung" gồm bảng + thành phần AI được chọn |
| Phiếu | AI chỉ điền phiếu JSON; tên trường / chỉ tiêu là danh sách cố định lấy từ chủ đề → AI không bịa được tên |
| Kiểm phiếu + trả lại | Code kiểm giá trị, thời gian, phép so; sai thì trả lỗi để AI điền lại một lần |
| Dịch thời gian bằng code | AI chép nguyên cụm "năm ngoái", "3 kỳ gần đây"; code quy đổi theo lịch học kỳ thật |
| Dựng SQL bằng code | Nối bảng theo quan hệ đã duyệt, chiều nhiều → một; chỉ tiêu ở nhiều bảng thì gom riêng rồi ghép (không nhân dòng) |
| Câu mẫu | Câu hỏi trùng câu mẫu → dùng thẳng phiếu đã duyệt; câu mẫu cũng là câu gợi ý |
| Phân quyền dữ liệu | Chính sách trên chủ đề; code chèn điều kiện vào SQL |
| Che dữ liệu cá nhân | Che cột cá nhân trước khi gửi kết quả cho AI |
| Giải thích | "Vì sao": phiếu AI điền, chỉ tiêu, điều kiện, SQL, giới hạn quyền |

## 9. Mô tả API

Base URL: `https://chat.smartql.ript.vn/api/v1`. Xem và thử trực tiếp ở Swagger: `https://chat.smartql.ript.vn/docs` (tự
tắt khi chạy `APP_ENV=production`). Gửi token bằng header `Authorization: Bearer <token>`. Quản trị thử quyền người khác:
header `X-View-As: <tên đăng nhập>`.

### 9.1 Hỏi đáp

| Method | Path | Chức năng |
|---|---|---|
| POST | `/chat`, `/qldt/chat` | Hỏi, trả câu trả lời + SQL + dữ liệu + biểu đồ + giải thích |
| POST | `/chat/stream`, `/qldt/chat/stream` | Như trên, trả dần qua SSE |
| GET | `/chat/suggestions?domain&per_topic` | Câu hỏi gợi ý theo chủ đề, theo quyền người hỏi |
| POST | `/chart`, `/chat_to_chart` | Dựng biểu đồ từ dữ liệu / từ câu hỏi |
| POST | `/feedback` | Gửi 👍/👎 cho một câu trả lời |

**Request** `POST /chat`

| Trường | Bắt buộc | Ghi chú |
|---|---|---|
| `query` | Có | Câu hỏi |
| `session_id` | Không | Phiên chat (giữ ngữ cảnh câu hỏi nối tiếp) |
| `history` | Không | `[{role, content, plan_ref?}]` — câu nối tiếp sửa trên phiếu câu trước |
| `num_recommend` | Không | Số câu gợi ý tiếp theo (0–10, mặc định 3) |

**Response:** `answer`, `answer_format`, `sql`, `data[]`, `chart_config`, `intent`, `clarification_question` (khi câu hỏi
mơ hồ), `recommend_questions[]`, `explanation` (phiếu, chỉ tiêu, điều kiện, các bước, giới hạn quyền), `answer_id`, thời
gian từng bước.

### 9.2 Semantic Layer & Khám phá (`/dictionary/{domain}`)

| Nhóm | Endpoint | Chức năng |
|---|---|---|
| Bảng | `GET /tables`, `GET/PUT /tables/{table}`, `GET /tables/{table}/columns` | Danh sách, xem, lưu khai báo bảng |
| Hỗ trợ khai | `GET …/values`, `…/column-stats`, `…/grain-profile`, `…/preview`; `POST …/test-filter`, `…/test-metric` | Giá trị cột, thống kê, xem trước, thử điều kiện / chỉ tiêu |
| Quan hệ | `GET …/relationships`, `POST /relationships/verify`, `POST /relationships/{id}/approve`, `…/revoke` | Đề xuất, kiểm, duyệt, thu hồi |
| Mô hình | `GET /graph`, `GET /catalog`, `GET /calendar`, `GET /validate` | Sơ đồ, danh mục, lịch học kỳ, rà lỗi mô hình |
| Khám phá | `GET /explore-views`, `GET /explore/views/{name}/fields`, `POST /explore`, `POST /explore/drill` | Chủ đề, trường, chạy truy vấn, xem dòng chi tiết |

### 9.3 Chủ đề, câu mẫu, quy định

| Nhóm | Endpoint | Chức năng |
|---|---|---|
| Chủ đề | `GET/POST /subject-areas`, `PUT/DELETE /subject-areas/{id}`, `GET /subject-areas/options`, `/segments` | Quản lý chủ đề (kèm `access_policy`) |
| Thành phần | `POST /subject-areas/members/compact`, `/members/signals` | Gợi ý thành phần gọn cho AI |
| Câu mẫu | `GET/POST /subject-areas/{id}/examples`, `POST …/examples/draft`, `…/examples/preview`, `PUT/DELETE /subject-areas/examples/{id}` | Soạn, chạy thử, lưu câu mẫu |
| Hỏi thử | `POST /subject-areas/{id}/try` | Hỏi thử trong một chủ đề |
| Quy tắc | `GET/POST /expert-rules`, `PUT/DELETE /expert-rules/{id}`, `POST /expert-rules/test` | Quy tắc có điều kiện |
| Quy định chữ | `GET/POST /knowledge`, `PUT/DELETE /knowledge/{id}`, `GET /knowledge/search`, `POST /knowledge/reindex` | Văn bản nghiệp vụ |
| FAQ | `GET/POST /faq`, `PUT/DELETE /faq/{id}`, `GET /faq/search`, `POST /faq/reindex` | Câu hỏi thường gặp |
| Phản hồi | `GET /feedback`, `GET /feedback/counts`, `GET/PATCH /feedback/{id}` | Câu hỏi cần xem |
| Dashboard | `GET/POST /dashboards`, `PUT/DELETE /dashboards/{id}`, `GET/POST /saved-queries`, `PUT/DELETE /saved-queries/{id}` | Dashboard, truy vấn đã lưu |

### 9.4 Đăng nhập & phân quyền

| Method | Path | Chức năng |
|---|---|---|
| GET | `/auth/config` | Có bắt đăng nhập không; danh sách tài khoản demo |
| POST | `/auth/login` | Đăng nhập → `{token, expires_at, user}` |
| POST | `/auth/demo-login` | Đăng nhập nhanh tài khoản demo (tạm) |
| GET | `/auth/me` | Người đang đăng nhập / đang được xem với quyền của |
| POST | `/auth/password` | Đổi mật khẩu |
| GET | `/access/users` | Danh sách tài khoản |
| POST | `/access/users` | Tạo tài khoản (chỉ quản trị) |
| PUT / DELETE | `/access/users/{id}` | Sửa nhóm, thuộc tính, vai trò, đặt lại mật khẩu, tắt / xoá (chỉ quản trị) |
| GET | `/access/vocabulary` | Nhóm và thuộc tính đang dùng |

Tài khoản vai trò "Người hỏi" chỉ gọi được: hỏi đáp, gợi ý, Khám phá, Dashboard (xem), phản hồi, đăng nhập; còn lại trả 403.

## 10. Cấu hình, vận hành, hạn chế

### 10.1 Cấu hình (`.env`, không ghi giá trị bí mật vào tài liệu)

| Biến | Ý nghĩa |
|---|---|
| `OPENAI_MODEL`, `RECOMMEND_MODEL` | Mô hình AI (hiện `gpt-4o-mini`) |
| `SEMANTIC_PLANNER=view` | Bật luồng chủ đề |
| `AUTH_REQUIRED` | Bắt đăng nhập (hiện `false`) |
| `AUTH_SECRET` | Khoá ký token |
| `AUTH_DEMO_ACCOUNTS` | Tài khoản có nút đăng nhập nhanh (tạm cho demo) |

### 10.2 Vận hành

- Khởi động: `docker compose up -d`. Sửa code backend tự nạp lại (`--reload`); giao diện chạy `yarn dev`.
- Đổi `.env` của container: `docker compose up -d --no-build --no-deps app`.
- Sửa mô hình trên giao diện: hiệu lực trong ≤ 2 phút; sửa quyền người dùng: ≤ 30 giây.
- Bộ câu hỏi đánh giá: `config/benchmark_qldt_eval.json`; chạy `python -m scripts.run_benchmark_semantic --mode new` (gọi
  AI thật, có tốn phí).

### 10.3 Hạn chế đã biết

- Chọn nhầm chủ đề là sai cả câu (chưa có bước chọn lại).
- Đăng nhập đang ở chế độ demo; các việc bảo mật trước khi dùng thật: mục 5.5.
- Chưa lọc theo lớp hành chính cho dữ liệu sinh viên (cần lọc qua bảng trung gian).

## 11. Thuật ngữ

| Từ | Nghĩa |
|---|---|
| Semantic Layer | Phần khai ý nghĩa dữ liệu (bảng, cột, chỉ tiêu, quan hệ, thời gian) trên giao diện |
| Chủ đề (view) | Nhóm bảng hay hỏi cùng nhau + các trường AI được thấy |
| Phiếu | JSON AI điền: chỉ tiêu, chia theo, lọc, thời gian, xếp hạng |
| Chỉ tiêu (measure) | Con số tính sẵn với công thức đã duyệt, ví dụ "Số sinh viên đang học" |
| Phân nhóm (dimension) | Cột dùng để chia / lọc, ví dụ Giới tính, Ngành |
| Câu mẫu | Câu hỏi + phiếu đúng đã duyệt |
| Điều kiện mặc định | Điều kiện tự áp khi câu hỏi không nói khác |
| Chính sách quyền | Quy định trên chủ đề: nhóm nào thấy dòng / trường nào |
| Thuộc tính người dùng | Giá trị riêng của tài khoản (ví dụ `don_vi`) dùng để lọc dòng |
| Che (mask) | Thay giá trị cá nhân bằng dạng `N••• V••• A•••` trước khi gửi AI |
