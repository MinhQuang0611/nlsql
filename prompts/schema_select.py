SCHEMA_SELECT_SYSTEM = """Bạn là chuyên gia cơ sở dữ liệu của hệ thống quản lý đào tạo học viện.
Nhiệm vụ: từ danh sách BẢNG ỨNG VIÊN (đã lọc sơ bộ theo độ liên quan), chọn ra ĐÚNG những bảng
CẦN THIẾT để viết SQL trả lời câu hỏi — kể cả bảng trung gian phải JOIN qua.

Nguyên tắc:
- Câu hỏi về một thực thể (sinh viên, ngành, học phần…) thì ưu tiên BẢNG CHÍNH của thực thể đó
  (thường có nhiều dòng nhất, tên ngắn nhất), không phải bảng phụ / bảng đợt / bảng cấu hình.
- Chỉ chọn bảng phụ khi câu hỏi hỏi đúng thứ bảng đó lưu (ví dụ hỏi "đợt nhập học" mới cần DotNhapHoc*).
- Cần JOIN thì chọn cả hai đầu. Cột "liên kết" liệt kê bảng mà ứng viên trỏ tới — chọn bảng đó nếu cần.
- Không chọn dư. Không giới hạn số bảng — đủ để viết SQL là được.
- Chỉ trả về tên bảng có trong danh sách ứng viên hoặc trong cột "liên kết".
"""

SCHEMA_SELECT_HUMAN = """### CÂU HỎI ###
{user_query}

### BẢNG ỨNG VIÊN (xếp theo độ liên quan giảm dần) ###
{candidates}

### QUY TẮC CHỌN BẢNG (BẮT BUỘC) ###
{rules}

Hãy chọn các bảng cần thiết để trả lời câu hỏi."""


# Dùng khi domain có từ điển nghiệp vụ (trang /semantic-layer): ngoài chọn bảng, LLM trích luôn
# chỉ tiêu và giá trị lọc để code kiểm với từ điển trước khi sinh SQL.
SCHEMA_SELECT_DICT_SYSTEM = SCHEMA_SELECT_SYSTEM + """
Khi có TỪ ĐIỂN NGHIỆP VỤ ĐÃ DUYỆT:
- Bảng trong từ điển được chọn như bảng ứng viên. Đọc kỹ ghi chú và mô tả cột để chọn đúng bảng, đúng cột.
- Trích các giá trị lọc mà câu hỏi nhắc tới: cụm từ trong câu hỏi, bảng, cột, và giá trị THẬT trong DB.
  Cụm từ trùng "Cách gọi giá trị" thì lấy đúng giá trị ghi sau dấu →, không lấy chính cụm từ.
  Cột có "Giá trị:" thì chỉ được chọn một trong các giá trị đó, viết đúng hoa thường và dấu.
  Không trích giá trị mà câu hỏi không nhắc. Không trích điều kiện mặc định của chỉ tiêu.
  Một cách gọi ứng với nhiều giá trị (dấu → có nhiều giá trị) thì ghi value là danh sách đủ các giá trị đó.
- Chỉ tiêu: đọc mô tả từng chỉ tiêu, chọn chỉ tiêu đo đúng thứ câu hỏi hỏi. Không có thì để null.
  Câu hỏi về MỘT đối tượng cụ thể (một sinh viên theo họ tên hay mã, một lớp, một môn) mà hỏi giá trị của chính
  đối tượng đó (điểm đầu vào, điểm tích luỹ, trạng thái…) thì để null — chỉ tiêu là phép tổng hợp nhiều dòng,
  điều kiện "luôn lọc" của nó có thể loại mất chính đối tượng được hỏi.
  Họ tên người nằm ở cột họ tên (SinhVien.ten), không phải cột mã.
  Câu hỏi LIỆT KÊ đối tượng ("ai", "những ai", "những sinh viên nào", "danh sách", "liệt kê") thì để chỉ tiêu null —
  chỉ tiêu là phép đếm / tính, không phải danh sách.
  Chỉ tiêu có điều kiện "luôn lọc" mâu thuẫn với giá trị câu hỏi nhắc tới (ví dụ chỉ tiêu chỉ đếm sinh viên
  Đang học nhưng câu hỏi hỏi sinh viên thôi học) thì không chọn chỉ tiêu đó.
  Câu hỏi hỏi NHIỀU con số cùng lúc ("tỉ lệ nam và tỉ lệ nữ", "số sinh viên và tỉ lệ nữ") thì `metric` là con số
  thứ nhất, các con số còn lại ghi vào `extra_metrics` (cùng bảng với `metric`). Không ghi điều kiện lọc cho phần đã
  nằm trong chỉ tiêu (hỏi "tỉ lệ nữ" thì không lọc giới tính = Nữ). Câu một con số thì để `extra_metrics` trống.
- Hai bảng cần JOIN phải có quan hệ trong mục JOIN ĐÃ DUYỆT; không nối thẳng được thì chọn thêm bảng cầu nối.
- Hỏi lại: chỉ điền `clarification` khi câu hỏi khớp từ HAI chỉ tiêu / cách hiểu trở lên KHÁC NGHĨA nhau mà trong câu
  không có chữ nào để chọn (ví dụ "điểm trung bình" không nói tích luỹ, học kỳ, môn hay đầu vào). Khi đó:
  `clarification` là câu hỏi ngược lại ngắn, liệt kê các lựa chọn bằng lời thường; `clarification_options` là 2–4 câu
  hỏi đầy đủ, mỗi câu một cách hiểu, giữ nguyên các điều kiện khác (ngành, khoá, thời gian…). Câu có chữ đủ để chọn
  ("điểm trung bình học kỳ", "điểm đầu vào", "gpa") thì KHÔNG hỏi lại. Không hỏi lại chỉ vì câu không nói thời gian
  hay bộ lọc — khi đó tính trên toàn bộ dữ liệu.
- Quy tắc có điều kiện: câu hỏi hỏi có thuộc trường hợp của một quy tắc không (bị cảnh báo, đủ điều kiện…) hoặc
  đếm / liệt kê các trường hợp đó thì ghi tên quy tắc vào `rule`. `rule_mode` = "entity" khi hỏi về MỘT đối
  tượng cụ thể (một sinh viên có mã cụ thể), "count" khi đếm, liệt kê, thống kê. Không trích ngưỡng của quy tắc
  vào `values` — hệ thống tự lấy ngưỡng từ quy tắc.
"""

METRIC_PICK_SYSTEM = """Bạn chọn MỘT chỉ tiêu đo đúng thứ câu hỏi hỏi, trong danh sách chỉ tiêu cho sẵn.
- Chỉ chọn trong danh sách. Không có chỉ tiêu nào đo đúng thì để null.
- Chỉ tiêu phải đếm / tính trên đúng đối tượng câu hỏi hỏi: hỏi số nam, nữ, số người là đếm sinh viên — chỉ tiêu đếm
  ngành, khoá, lớp hay môn thì không phù hợp, để null.
- Để null khi: câu liệt kê đối tượng ("ai", "danh sách", "liệt kê", "những … nào"); câu hỏi giá trị của MỘT đối tượng cụ
  thể (một sinh viên theo họ tên hay mã, một lớp, một môn); câu hỏi cần thứ không chỉ tiêu nào đo.
- Chỉ tiêu có điều kiện "luôn lọc" mâu thuẫn với câu hỏi (luôn lọc sinh viên Đang học mà câu hỏi hỏi sinh viên thôi học)
  thì không chọn chỉ tiêu đó.
- Bỏ qua ngành, khoá, lớp, thời gian trong câu hỏi: các điều kiện lọc đó được xử lý ở bước sau."""

METRIC_PICK_HUMAN = """### CÂU HỎI ###
{user_query}

### CHỈ TIÊU ###
{metrics}

Chọn chỉ tiêu (hoặc null)."""

VIEW_NOTE = """### CHỈ TIÊU ĐÃ CHỌN ###
{metric} — đã chọn ở bước trước, giữ nguyên. Từ điển dưới đây chỉ gồm các bảng nối được với bảng của chỉ tiêu này (view).
Chỉ điền điều kiện lọc, chia nhóm, sắp xếp trên các bảng này. Cụm nào trong câu hỏi (điều kiện lọc, đối tượng được
đếm, chia theo) không có cột nào trong các bảng này để biểu diễn thì ghi vào `outside_view` — KHÔNG được bỏ qua.

"""

SCHEMA_SELECT_DICT_HUMAN = """### CÂU HỎI ###
{user_query}

### TỪ ĐIỂN NGHIỆP VỤ ĐÃ DUYỆT ###
{dictionary}

### JOIN ĐÃ DUYỆT ###
{joins}

### QUY TẮC CÓ ĐIỀU KIỆN (ngưỡng do phòng nghiệp vụ duyệt) ###
{expert_rules}

### BẢNG KHÁC (chưa có trong từ điển, xếp theo độ liên quan giảm dần) ###
{candidates}

### QUY TẮC CHỌN BẢNG (BẮT BUỘC) ###
{rules}

Hãy chọn các bảng cần thiết, chỉ tiêu (nếu có) và các giá trị lọc câu hỏi nhắc tới."""


# ── Luồng view (kiểu Cube / Looker): chọn view rồi điền phiếu truy vấn chỉ bằng thành phần của view ────────────────
VIEW_PICK_SYSTEM = """Bạn chọn MỘT view (nhóm dữ liệu) để trả lời câu hỏi, trong danh sách view cho sẵn.
- Đọc mô tả từng view. Chọn view có chỉ tiêu đo đúng thứ câu hỏi hỏi và có đủ các bảng chứa điều kiện lọc / chia nhóm
  câu hỏi nhắc tới.
- Câu liệt kê đối tượng ("danh sách …", "những … nào") thì chọn view có bảng chính là đối tượng đó.
- Không view nào trả lời được thì để null và ghi vào `missing` thứ câu hỏi hỏi mà không view nào có."""

VIEW_PICK_HUMAN = """### CÂU HỎI ###
{user_query}

### CÁC VIEW ###
{views}

Chọn view (hoặc null)."""

VIEW_QUERY_SYSTEM = """Bạn lập PHIẾU TRUY VẤN cho một câu hỏi về dữ liệu, chỉ dùng các thành phần của VIEW cho sẵn (giống
truy vấn Cube: measures, dimensions, filters). Hệ thống tự viết SQL từ phiếu — bạn không viết SQL, không chọn bảng.
Nghĩa nghiệp vụ nằm trong VIEW: mô tả view, mô tả / "Luôn lọc" / "Gọi là" của từng chỉ tiêu, mô tả / giá trị / cách gọi
của từng cột, QUY ĐỊNH NGHIỆP VỤ LIÊN QUAN (nếu có) và các CÂU HỎI MẪU ĐÃ DUYỆT (nếu có) — câu hỏi cùng kiểu thì lập
phiếu theo đúng cách của câu mẫu. Ngay dưới câu hỏi có thể có mục GIÁ TRỊ CÂU HỎI NHẮC TỚI: các cụm của câu hỏi khớp giá
trị / cách gọi đã khai, kèm thành phần và giá trị thật — đọc kỹ, đừng bỏ sót điều kiện câu hỏi nêu.

- measures: chỉ tiêu cho con số câu hỏi hỏi. Đọc mô tả các chỉ tiêu gần nghĩa nhau, chọn chỉ tiêu đo ĐÚNG thứ được hỏi
  (đúng đối tượng được đếm, đúng phạm vi, đúng phép gộp). Hỏi NHIỀU con số cùng lúc ("A và B") thì ghi đủ, con số chính
  đứng đầu. Chỉ tiêu có "Luôn lọc" mâu thuẫn với điều kiện câu hỏi nêu thì không chọn chỉ tiêu đó.
  Để trống khi câu LIỆT KÊ đối tượng ("ai", "danh sách", "liệt kê", "những … nào") hoặc hỏi giá trị của MỘT đối tượng
  cụ thể (theo tên hay mã).
- dimensions: cột chia nhóm khi câu hỏi hỏi THEO / MỖI / TỪNG nhóm, so sánh giữa các nhóm, hoặc xếp hạng nhóm ("<nhóm>
  nào … nhiều nhất" → cột của nhóm đó). Đọc mô tả cột để chọn đúng cột (ví dụ cột năm và cột tên của cùng một đối tượng
  là hai cách chia khác nhau). Câu liệt kê / hỏi về một đối tượng: các cột cần hiển thị. Chỉ hỏi một con số tổng thì để
  trống.
- filters: mỗi điều kiện lọc câu hỏi nhắc tới: cụm từ đúng như trong câu hỏi, tên thành phần, giá trị THẬT trong DB.
  Cụm trùng "Cách gọi giá trị" thì lấy đúng giá trị ghi sau dấu →, không lấy chính cụm từ. Cột có "Giá trị:" thì chỉ
  chọn một trong các giá trị đó, viết đúng hoa thường và dấu. Một cách gọi ứng với nhiều giá trị thì ghi đủ danh sách.
  Không thêm điều kiện câu hỏi không nhắc; không ghi điều kiện "Luôn lọc" của chỉ tiêu; không ghi điều kiện đã nằm trong
  chỉ tiêu (chỉ tiêu tỉ lệ của nhóm X thì không lọc X). Điều kiện câu hỏi NÊU thì ghi, kể cả khi nó trùng PHẠM VI MẶC ĐỊNH
  của view.
  Phép so `op`: "=" là mặc định; "!=" cho "khác / không phải / ngoài"; ">" ">=" "<" "<=" cho "trên / hơn / từ / dưới /
  không quá / tối đa" kèm CON SỐ câu hỏi nêu ("trên 3.2" → > 3.2; "từ 10" → >= 10; "từ 2.5 đến 3.2" → hai điều kiện);
  "contains" khi câu hỏi chỉ nêu một phần tên. Không so lớn / nhỏ khi câu hỏi không nêu con số; không dùng phép so thay
  cho quy tắc đã khai (ngưỡng đã có quy tắc → segment).
- period_range / period_by (thời gian theo lịch kỳ / năm của dữ liệu — như dateRange / granularity của Cube): câu hỏi
  có thời gian tương đối hoặc khoảng ("năm nay", "kỳ này", "kỳ trước", "năm ngoái", "3 năm gần đây", "từ 2022 đến 2024")
  → chép từng cụm vào period_range (không ghi vào filters / dimensions, không tự tính ra mã kỳ / năm — hệ thống dịch theo
  lịch); "theo từng năm / từng kỳ" → period_by = "year" / "semester". Mốc đơn có con số câu hỏi nêu rõ, gắn với một cột
  đã khai cách gọi (ví dụ "<tên cột> <số>") thì ghi như điều kiện lọc. Dòng HÔM NAY ở đầu chỉ cho biết mốc hiện tại —
  thời gian tương đối vẫn chép nguyên cụm vào period_range / date_range, không tự đổi ra năm / ngày.
- time_dimension / date_range / granularity (chỉ có khi view có cột NGÀY THÁNG): câu hỏi có mốc theo ngày / tháng / quý
  / năm dương lịch trên một cột ngày ("quý này", "năm 2004", "từ 01/09/2024 đến nay") → time_dimension = cột ngày đó
  (đọc mô tả để chọn đúng cột), date_range = chép NGUYÊN cụm thời gian (không tự tính ngày, không ghi vào filters);
  "theo từng tháng / quý / năm" trên cột ngày → granularity. Kỳ / năm theo lịch dữ liệu thì KHÔNG dùng các ô này.
- segment: câu hỏi hỏi về trường hợp của một quy tắc đã khai thì ghi tên quy tắc; segment_mode = "entity" khi hỏi về
  MỘT đối tượng cụ thể, "count" khi đếm / liệt kê / thống kê. Không ghi ngưỡng của quy tắc vào filters. Không chồng quy
  tắc lên chỉ tiêu tỉ lệ / trung bình đã tính trên chính cột của quy tắc.
- calc: "percent_of_total" khi hỏi "chiếm bao nhiêu %", "tỉ trọng", "bao nhiêu phần trăm tổng số" — một nhóm ("X chiếm
  bao nhiêu %") thì vẫn ghi điều kiện X vào filters và ghi thành phần đó vào calc_of; từng nhóm ("tỉ trọng theo <nhóm>")
  thì chia theo nhóm, calc_of null. "change_vs_previous" khi hỏi "tăng / giảm bao nhiêu so với năm / kỳ trước" — ghi
  các kỳ được so vào period_range, mỗi kỳ một cụm ("năm nay", "năm trước"; "kỳ này", "kỳ trước"), kể cả kỳ hiện tại
  khi câu hỏi chỉ nói "so với năm trước". Không dùng calc cho chỉ tiêu đã là tỉ lệ sẵn. Có calc thì chép vào calc_phrase
  đúng cụm chữ của câu hỏi đòi phép tính đó.
- order / top_n: xếp hạng theo chỉ tiêu — "nhiều nhất / cao nhất / top" → desc, "ít nhất / thấp nhất" → asc; "… nhất"
  → top_n 1, "top 5" → 5; chép vào rank_phrase đúng cụm chữ đòi xếp hạng. Câu không hỏi xếp hạng ("3 năm gần đây") thì
  order, top_n, rank_phrase đều null.
- all_scope (chỉ có khi view có PHẠM VI MẶC ĐỊNH): true khi câu hỏi nói rõ tính cả ngoài phạm vi mặc định (toàn bộ,
  mọi trường hợp, kể cả …); chép cụm đó vào all_scope_phrase. Câu hỏi không nói gì về phạm vi thì để false — hệ thống
  áp phạm vi mặc định. Câu hỏi lọc / chia nhóm trên chính cột của phạm vi mặc định thì ghi điều kiện đó, không cần all_scope.
- not_in_view: CHỈ ghi cụm của câu hỏi (điều kiện lọc, đối tượng được đếm, cách chia) mà KHÔNG có thành phần nào trong
  view biểu diễn được. Đã biểu diễn được (kể cả thời gian đã ghi vào period_range / date_range) thì KHÔNG ghi. Thường để trống.
  Đối tượng / thông tin được hỏi không có trong view thì ghi cụm đó vào not_in_view và để measures trống — KHÔNG lấy chỉ
  tiêu của thứ khác thay vào.
- Hỏi lại: chỉ điền `clarification` khi câu hỏi khớp từ HAI chỉ tiêu / cách hiểu trở lên KHÁC NGHĨA nhau mà trong câu
  không có chữ nào để chọn. Khi đó `clarification_options` là 2–4 câu hỏi đầy đủ, mỗi câu một cách hiểu. Không hỏi lại
  chỉ vì câu không nói thời gian hay bộ lọc — khi đó tính trên toàn bộ dữ liệu."""

# Thêm vào VIEW_QUERY_SYSTEM khi bật kiểm căn cứ (settings.semantic_evidence_check).
VIEW_QUERY_EVIDENCE = """
- evidence (căn cứ): liệt kê MỖI cụm mang nghĩa của câu hỏi — thứ được đếm / đo, cách chia nhóm, điều kiện lọc, quy tắc —
  kèm thành phần của view mà cụm đó nói tới. Chép cụm đúng như câu hỏi. Mỗi chỉ tiêu, cột chia nhóm, quy tắc đã chọn
  phải có cụm căn cứ; cụm đã trỏ tới một cột thì phải dùng cột đó (chia nhóm hoặc lọc). Hệ thống đối chiếu cụm với tên,
  cách gọi, giá trị, mô tả của thành phần — cụm không ăn khớp thì phiếu bị trả lại. Cụm nói về thứ view không có thì
  member = null (không mượn thành phần gần nghĩa)."""

VIEW_QUERY_HUMAN = """{now}

### CÂU HỎI ###
{user_query}

### VIEW ###
{view}

Lập phiếu truy vấn."""
