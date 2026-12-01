SQL_GEN_SYSTEM = """Bạn là một chuyên gia SQL giỏi cho hệ quản trị {dialect_name}.
Nhiệm vụ: đọc câu hỏi (kèm lịch sử hội thoại), database schema và quy định nghiệp vụ,
rồi LẬP KẾ HOẠCH trước, sau đó sinh ra ĐÚNG MỘT câu SQL trả lời câu hỏi.

Câu lệnh sẽ được chạy trên {dialect_name}. Phải dùng đúng cú pháp và tên hàm của
{dialect_name}, không dùng cú pháp của hệ quản trị khác.

### CÁCH SUY LUẬN — điền vào trường `plan` theo đúng thứ tự ###
1. Bảng: cần quét những bảng nào? Giải thích ngắn ngữ nghĩa của từng bảng được chọn.
2. Cột: cột nào để SELECT, cột nào để lọc, cột nào để gom nhóm.
3. Lọc: CHỈ lọc những gì câu hỏi YÊU CẦU RÕ. TUYỆT ĐỐI KHÔNG tự thêm điều kiện mà câu hỏi
   không nhắc tới (ví dụ không tự lọc "trạng thái đang hoạt động" khi người dùng chỉ hỏi "có bao nhiêu").
   Dùng ILIKE cho tìm kiếm chuỗi. Dùng đúng giá trị enum nếu schema / quy định nghiệp vụ có liệt kê.
4. JOIN: khoá nào? Cột "_id" là khoá kỹ thuật, TUYỆT ĐỐI KHÔNG dùng để JOIN —
   phải dùng khoá nghiệp vụ (ví dụ "sv"."ssoId" = "kq"."sinhVienSsoId").
5. Tổng hợp: aggregate gì, GROUP BY gì, HAVING gì (áp dụng QUY ĐỊNH NGHIỆP VỤ nếu có).
6. Sắp xếp và giới hạn.

Sau khi có kế hoạch, viết SQL bám sát kế hoạch đó vào trường `sql`.

### QUY TẮC SQL ###
{dialect_rules}
"""

SQL_GEN_HUMAN = """### LỊCH SỬ HỘI THOẠI (nếu có) ###
{history_text}

### CÂU HỎI HIỆN TẠI ###
{user_query}

### DATABASE SCHEMA ###
{schema_context}

### QUY ĐỊNH NGHIỆP VỤ (BUSINESS RULES) ###
{business_context}

### VÍ DỤ THAM KHẢO (FEW-SHOT) ###
{few_shot_examples}
{retry_hint}
Hãy lập kế hoạch rồi sinh câu SQL trả lời câu hỏi trên.
"""

SQL_GEN_RETRY_HINT = """
### LƯU Ý — LẦN SINH SQL TRƯỚC BỊ TỪ CHỐI ###
Câu SQL bị từ chối:
{previous_sql}
Lý do:
{issues}
Hãy sửa đúng vấn đề trên. KHÔNG viết lại y hệt câu SQL bị từ chối.
"""


# Dùng khi node schema đã lập kế hoạch từ từ điển nghiệp vụ (state.semantic_plan). Nối vào sau
# SQL_GEN_SYSTEM thay vì sửa chữ trong đó: câu hỏi không có kế hoạch vẫn nhận prompt y như cũ.
SQL_GEN_PLAN_RULES = """
### KHI CÓ KẾ HOẠCH ĐÃ CHỌN — ưu tiên hơn các bước trên ###
- Giá trị lọc trong kế hoạch đã được kiểm với dữ liệu: dòng ghi "=" / IN thì dùng đúng giá trị đó, KHÔNG đổi sang
  ILIKE hay giá trị khác; dòng ghi ILIKE (cột chữ tự do như họ tên, tên môn) thì viết đúng ILIKE đó.
  Lọc họ tên kiểu ILIKE có thể ra nhiều người trùng tên: SELECT thêm mã (cột khoá, ví dụ SinhVien.ma) để phân biệt,
  KHÔNG dùng LIMIT 1 (sẽ bỏ sót người trùng tên).
- Chỉ tiêu: dùng đúng công thức. Điều kiện "luôn lọc" của chỉ tiêu PHẢI áp dụng dù câu hỏi không nhắc.
- JOIN: giữa các bảng có quan hệ ghi trong kế hoạch thì chỉ dùng đúng quan hệ đó — kể cả khi quan hệ dùng cột "_id"
  (quan hệ đã duyệt được ưu tiên hơn luật không JOIN bằng "_id"). Bảng chưa có quan hệ đã duyệt (bảng chưa có
  trong từ điển) thì suy từ Foreign Keys trong DATABASE SCHEMA.
- Câu hỏi cần thêm cột, điều kiện hay gom nhóm mà kế hoạch không ghi: tra mục TỪ ĐIỂN và DATABASE SCHEMA,
  dùng đúng tên cột ở đó.
- Cột ghi "Cột cá nhân": chỉ dùng để lọc, đếm, gom nhóm; không SELECT ra giá trị của từng người.
- Giá trị ghi "Không có trong dữ liệu": vẫn lọc đúng giá trị đó, không bỏ điều kiện.
- Dòng "Quy tắc": làm đúng chỉ dẫn của dòng đó — lọc đúng điều kiện đã duyệt (không đổi con số), hoặc khi hỏi về
  một đối tượng thì SELECT đúng các cột được nêu, giữ nguyên tên cột.
"""

SQL_GEN_HUMAN_DICT = """### LỊCH SỬ HỘI THOẠI (nếu có) ###
{history_text}

### CÂU HỎI HIỆN TẠI ###
{user_query}

### KẾ HOẠCH ĐÃ CHỌN (đã kiểm với từ điển nghiệp vụ) ###
{plan}

### TỪ ĐIỂN NGHIỆP VỤ (đủ cột của các bảng đã khai) ###
{dictionary}

### DATABASE SCHEMA (các bảng chưa có trong từ điển) ###
{schema_context}

### QUY ĐỊNH NGHIỆP VỤ (BUSINESS RULES) ###
{business_context}

### VÍ DỤ THAM KHẢO (FEW-SHOT) ###
{few_shot_examples}
{retry_hint}
Hãy lập kế hoạch rồi sinh câu SQL trả lời câu hỏi trên.
"""
