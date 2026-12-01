# Semantic Layer trong chatbot hỏi đáp số liệu đào tạo: thiết kế và hiện trạng

*15/11/2026 · bản Word: [docs/BAO_CAO_SEMANTIC_LAYER.docx](../BAO_CAO_SEMANTIC_LAYER.docx)*

Chatbot trả lời câu hỏi tiếng Việt về dữ liệu đào tạo bằng cách đi qua một **Semantic Layer**: AI chỉ hiểu câu hỏi và
điền phiếu, máy viết SQL theo định nghĩa đã khai. Báo cáo trình bày ý tưởng, những gì người quản trị khai báo, một câu
hỏi chạy thật từ đầu đến cuối và việc tiếp theo.

## 1. Ý tưởng chính

Nếu để AI tự viết SQL, nó có thể bịa tên cột, nối bảng sai hay hiểu sai "năm nay" mà câu SQL vẫn chạy ra một con số,
nên không ai biết là sai. Hệ thống chia việc làm ba, giống Looker và Cube:

- **AI** chỉ hiểu câu hỏi và điền một *phiếu*: cần tính chỉ tiêu nào, chia theo gì, lọc gì.
- **Semantic Layer** giữ định nghĩa do người quản trị khai: cột nghĩa là gì, chỉ tiêu tính ra sao, bảng nối thế nào.
- **Engine** đọc phiếu và định nghĩa rồi tự viết SQL. Không dòng SQL nào do AI viết.

![Mọi bên dùng dữ liệu đi qua cùng một Semantic Layer](img/bc_h1_vi_tri.png)

*Hình 1. Chatbot, trang Khám phá và dashboard dùng chung một Semantic Layer.*

## 2. Người quản trị khai báo gì

Mọi nghĩa nghiệp vụ nằm trong khai báo trên giao diện, không nằm trong code, nên thêm bảng hay domain mới chỉ cần khai
báo, không sửa chương trình.

| Khai báo | Ở đâu | Để làm gì |
|---|---|---|
| Giá trị và cách gọi | Semantic Layer › Cột | AI hiểu "nữ giới" là `'Nữ'`, "nghiên cứu sinh" là mã `9` |
| Chỉ tiêu, điều kiện lọc | Semantic Layer › Đo lường, Điều kiện lọc | Máy tính đúng con số, tự thêm điều kiện như "chỉ tính sinh viên đang học" |
| Quan hệ giữa các bảng | Semantic Layer › Quan hệ | Máy tự nối bảng, không đếm trùng |
| Cột kỳ / năm | Semantic Layer › Thời gian | Hiểu "năm nay", "kỳ trước" theo lịch học kỳ thật |
| Thành phần cho AI, hướng dẫn, câu hỏi mẫu | Quy định nghiệp vụ › Chủ đề | AI chỉ được chọn trong phạm vi này |

## 3. Một câu hỏi chạy từ đầu đến cuối

Lấy câu **"Số sinh viên đang học theo từng trình độ đào tạo"**. Hình dưới là đường đi của câu hỏi; ba ảnh sau lấy từ
chính lần chạy thật của chatbot, số trên ảnh khớp số bước.

![Đường đi của một câu hỏi](img/bc_h2_hanh_trinh.png)

*Hình 2. Đường đi của một câu hỏi · 6 bước.*

![Câu trả lời chatbot gửi cho người dùng](img/bc_buoc_5_6_tra_loi.png)

*Bước 5 và 6: câu trả lời người dùng nhận được, gồm số liệu máy chạy ra, biểu đồ và câu trả lời AI viết.*

![Phần Vì sao ra kết quả này](img/bc_buoc_1_4_vi_sao.png)

*Bước 1 đến 4: bấm "Vì sao ra kết quả này?" để xem AI chọn chủ đề nào, điền phiếu gì và máy tự thêm điều kiện gì.*

![Sơ đồ nối bảng của chủ đề Hồ sơ sinh viên](img/bc_buoc_4_noi_bang.png)

*Bước 4: máy biết nối hai bảng nhờ quan hệ đã khai; sơ đồ nằm ở tab Thành phần cho AI của chủ đề.*

Câu hỏi không thuộc chủ đề nào thì chatbot trả lời "chưa trả lời được"; câu có hai nghĩa thì chatbot hỏi lại người dùng.
Phiếu và câu SQL thật của ví dụ nằm ở Phụ lục.

## 4. Khi chatbot hiểu sai

Người quản trị sửa khai báo trên giao diện, không sửa code. Phần "Vì sao ra kết quả này?" cho biết chatbot hiểu sai ở
bước nào.

| Hiện tượng | Sửa ở |
|---|---|
| Chọn nhầm chủ đề | Mô tả chủ đề |
| Chọn nhầm chỉ tiêu gần nghĩa | Mô tả chỉ tiêu, thêm câu hỏi mẫu |
| Không hiểu cách gọi ("NCS", "ThS") | Cách gọi giá trị |
| Hiểu đúng nhưng con số sai | Công thức chỉ tiêu, điều kiện lọc, quan hệ |

## 5. Hiện trạng và việc tiếp theo

Luồng chủ đề đang chạy thật với 6 chủ đề và 29 câu hỏi mẫu cho dữ liệu đào tạo. Việc đang làm là đo lại bộ 93 câu, sửa
bộ dịch thời gian ("3 năm trước" đang bị hiểu nhầm thành "năm trước") và lưu lại câu hỏi chưa trả lời được để bổ sung
khai báo.

![Lộ trình 6 giai đoạn](img/bc_h3_lo_trinh.png)

*Hình 3. Lộ trình · 6 giai đoạn.*

**Giới hạn.** Bước hiểu câu hỏi vẫn do AI làm nên vẫn có thể chọn nhầm chỉ tiêu gần nghĩa. Cách làm này loại bỏ các lỗi
khó phát hiện nhất (bịa cột, nối sai, đếm trùng, sai công thức); lỗi còn lại là hiểu nhầm ý, và người dùng thấy được qua
phần "Vì sao ra kết quả này?".

## Kết luận

AI chỉ hiểu câu hỏi và điền phiếu; định nghĩa, phép nối bảng và mốc thời gian do khai báo quyết định và máy áp dụng. Vì
nghĩa nghiệp vụ nằm trong khai báo chứ không nằm trong code, hệ thống mở rộng được sang bảng và domain khác mà không sửa
chương trình.

## Phụ lục: phiếu và SQL của ví dụ

Phiếu AI điền (rút từ lần chạy thật):

```json
{
  "subject": "Hồ sơ sinh viên",
  "metric": "so_sinh_vien",
  "group_by": ["Trình độ đào tạo › Mã trình độ", "Trình độ đào tạo › Tên trình độ"],
  "reason": "Câu hỏi yêu cầu số sinh viên đang học theo từng trình độ đào tạo, vì vậy chọn chỉ tiêu số sinh viên đang học và nhóm theo trình độ đào tạo."
}
```

SQL do engine viết từ phiếu, không dòng nào do AI viết:

```sql
SELECT t1.`ma` AS `ma`, t1.`ten` AS `ten`, COUNT(*) AS `so_sinh_vien`
FROM `SinhVien` AS t0
INNER JOIN `TrinhDoDaoTao` AS t1 ON t0.`maTrinhDo` = t1.`ma`
WHERE (t0.trangThaiHoc = 'Đang học')
GROUP BY t1.`ma`, t1.`ten`
ORDER BY `so_sinh_vien` DESC
```
