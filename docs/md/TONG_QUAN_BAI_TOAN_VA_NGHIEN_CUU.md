# Định nghĩa bài toán

Bài toán là biến một câu hỏi ngôn ngữ tự nhieen thành câu SQL chạy được trên đúng cơ sở dữ liệu, rồi trình bày kết quả thành văn bản, bảng hoặc biểu đồ.

**Input** gồm bốn thứ:

- Câu hỏi q của người dùng, viết bằng tiếng Việt tự nhiên, có thể viết tắt hoặc thiếu dấu.
- Lịch sử hội thoại H, vì câu sau thường dựa vào câu trước.
- Tập cơ sở dữ liệu D₁…Dₙ. Mỗi cái có schema S gồm bảng, cột, khóa ngoại và mô tả tiếng Việt.
- Tri thức nghiệp vụ K, ví dụ định nghĩa "sinh viên xuất sắc" hay "lượt học".

**Output** gồm domain được chọn, câu SQL theo đúng dialect của engine, kết quả thực thi, câu trả lời tiếng Việt và cấu hình biểu đồ.

Tiêu chí đúng phổ biến nhất là execution accuracy: kết quả chạy câu SQL sinh ra trùng với kết quả chạy câu SQL chuẩn. Hai câu SQL khác chữ vẫn được tính đúng nếu cho cùng kết quả.

| Biến thể                    | Ý nghĩa                                | Trong nlsql                                         |
| ----------------------------- | ---------------------------------------- | --------------------------------------------------- |
| Một CSDL                     | Người dùng đã biết hỏi DB nào    | Endpoint riêng cho qldt và tcns                   |
| Nhiều CSDL (routing)         | Hệ thống tự chọn DB                  | Node router chọn qldt hoặc tcns ở endpoint chung |
| Join chéo nhiều CSDL        | Một câu cần dữ liệu từ hai DB      | Chưa làm                                          |
| Hội thoại nhiều lượt     | Câu hỏi phụ thuộc lượt trước     | Có truyền lịch sử chat                          |
| Mơ hồ hoặc ngoài phạm vi | Cần hỏi lại hoặc từ chối           | Intent ambiguous và out\_of\_scope                 |
| Hỏi quy định               | Trả lời từ văn bản, không cần SQL | Intent knowledge\_query                             |
| Text-to-dashboard             | Chọn biểu đồ phù hợp từ kết quả | Node chart                                          |

Phạm vi dự án là **chỉ đọc**. Lệnh ghi bị chặn bằng cờ ALLOW\_WRITE\_SQL=false và regex ở bước kiểm tra SQL.

Hai CSDL nghiệp vụ hiện có là Quản lý đào tạo (qldt: sinh viên, ngành, học phần, điểm, tốt nghiệp, học bổng) và Tổ chức cán bộ nhân sự (tcns: cán bộ, đơn vị, hợp đồng, lương).

## Hệ thống nlsql hiện tại

nlsql là một pipeline đa tác nhân trên LangGraph gồm 13 node, tốn 3 lượt gọi LLM cho một câu hỏi dữ liệu thông thường.

```mermaid
flowchart TD
  Q[Câu hỏi tiếng Việt] --> FAQ[faq<br/>khớp FAQ trên Qdrant]
  FAQ -->|điểm ≥ 0.70| OUT1[Trả lời có sẵn]
  FAQ --> R[router · 1 LLM<br/>domain + intent]
  R -->|mơ hồ| CL[Hỏi lại người dùng]
  R --> S[schema<br/>chọn bảng + cột]
  R --> K[knowledge<br/>RAG quy định]
  S --> G[sql_gen · 1 LLM<br/>plan rồi sql]
  K --> G
  G --> C[sql_check<br/>chặn lệnh ghi + EXPLAIN]
  C -->|lỗi, tối đa 3 lần| G
  C --> E[execute<br/>cache Redis, LIMIT 1000]
  E --> DC[data_check<br/>0 dòng / NULL]
  DC -->|tối đa 1 lần| G
  DC --> CH[chart<br/>chọn biểu đồ theo luật]
  CH --> A[answer · 1 LLM<br/>stream tiếng Việt]
```

Hai vòng tự sửa bắt hai lớp lỗi khác nhau. Vòng sql\_check bắt lỗi cú pháp và sai tên cột, còn vòng data\_check bắt kết quả rỗng hoặc NULL. Cả hai đều không bắt được lỗi chọn nhầm bảng khi kết quả vẫn trông hợp lệ.

| Thành phần               | Công nghệ                                                               |
| -------------------------- | ------------------------------------------------------------------------- |
| Điều phối               | LangGraph StateGraph                                                      |
| LLM                        | OpenAI. Mẫu cấu hình dùng gpt-5.4-mini, riêng sinh SQL dùng gpt-5.4 |
| Embedding và vector store | text-embedding-3-small, Qdrant                                            |
| CSDL nghiệp vụ           | ClickHouse hoặc PostgreSQL, chọn theo từng domain                      |
| Cache                      | Redis                                                                     |
| API                        | FastAPI, stream token qua SSE                                             |
| Giao diện                 | wren-ui, fork từ WrenAI (Next.js)                                        |

**Schema linking hai tầng.** Mỗi bảng và mỗi cột là một điểm riêng trên Qdrant. Điểm xếp hạng kết hợp 0.4 · bảng + 0.3 · cột tốt nhất + 0.2 · khớp từ vựng bỏ dấu + 0.1 · prior theo số dòng. Sau đó LLM chọn từ tối đa 20 ứng viên.

**Tri thức nghiệp vụ** đến từ hai nguồn. Một là bảng quy định đồng bộ từ Google Sheet sang Qdrant. Hai là khối quy tắc TABLE\_RULES viết cứng trong cấu hình, ví dụ "lượt học" là đếm bảng DiemHocPhan.
