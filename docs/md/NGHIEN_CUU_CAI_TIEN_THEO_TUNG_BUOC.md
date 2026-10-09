# Cải tiến pipeline nlsql theo từng bước — tổng hợp nghiên cứu Text-to-SQL 2025–2026

Oct 8, 2026

> Tài liệu này nối tiếp [TONG_QUAN_BAI_TOAN_VA_NGHIEN_CUU.md](TONG_QUAN_BAI_TOAN_VA_NGHIEN_CUU.md) (24/09/2026). Bản đó khảo sát toàn cảnh lĩnh vực: benchmark, SOTA, sản phẩm, đánh giá. Bản này đi theo **từng node** của pipeline hiện tại, đối chiếu code với các nghiên cứu mới nhất, và đề xuất cải tiến cụ thể cho từng node. Những gì bản cũ đã viết chỉ được nhắc lại khi cần.

## Tóm tắt

Pipeline đã có đủ các khối chuẩn. Nghiên cứu năm 2026 cho thấy phần còn thiếu nằm ở bốn chỗ: viết lại câu hỏi trước khi truy xuất, gắn giá trị thật vào điều kiện lọc, kiểm tra ngữ nghĩa sau khi chạy, và nêu rõ giả định trong câu trả lời. Không chỗ nào trong số này đòi hỏi đổi model.

Ba phát hiện từ việc đọc code mà tài liệu cũ chưa nêu:

1. **Truy xuất bỏ qua lịch sử hội thoại.** `faq`, `schema`, `knowledge` và few-shot đều embed nguyên văn `user_query`. Với câu hỏi nối tiếp như "còn năm 2023 thì sao?", cả bốn bước truy xuất đều tìm bằng một câu không có thực thể nào. Một benchmark năm 2026 đo được rằng thiếu bộ nhớ hội thoại thì execution accuracy rơi về 0 ngay từ lượt thứ ba ([Tummalapenta & Addanki, 2026](https://arxiv.org/abs/2605.26394)).
2. **Vòng sửa lỗi không cho model xem câu SQL đã hỏng.** `retry_hint` chỉ chứa thông báo lỗi, không chứa `generated_sql` của lần trước ([sql_gen_agent.py:74](../../agents/sql_gen_agent.py#L74)). Model phải viết lại từ đầu thay vì sửa đúng chỗ, trái với cách MAC-SQL và các refiner khác làm.
3. **Câu trả lời được viết từ 10 dòng đầu.** `answer_agent` chỉ gửi 10 dòng preview cho LLM ([answer_agent.py:67](../../agents/answer_agent.py#L67)), trong khi kết quả có thể tới 1.000 dòng. Nếu người dùng hỏi tổng hay trung bình trên danh sách dài, LLM chỉ có thể đoán.

Năm việc nên làm trước, xếp theo tỉ lệ lợi ích trên công sức:

| # | Việc | Node | Thêm lượt LLM | Bằng chứng |
|---|---|---|---|---|
| 1 | Router trả thêm câu hỏi đã viết lại, dùng cho mọi bước truy xuất | router | 0 | Rewrite-then-parse; benchmark bộ nhớ hội thoại |
| 2 | Đưa SQL lỗi vào prompt sửa; khi ra 0 dòng thì chạy thử từng điều kiện WHERE | sql_gen, data_check | 0 | MAC-SQL; SDE-SQL, APEX-SQL; FLINT |
| 3 | Tra giá trị thật cho cột lọc (cột ít giá trị đưa thẳng vào schema, cột nhiều giá trị dùng ngram) | node mới hoặc schema | 0 | FLINT: 64–96% lỗi là sai giá trị lọc |
| 4 | Semantic layer có cấu trúc, tra theo bảng đã chọn thay vì chỉ tìm vector | knowledge | 0 | +17–23 điểm trên ClickHouse; 98% so với 4% truy xuất quy tắc |
| 5 | Câu trả lời tính số liệu bằng code và nêu cách hiểu đã dùng | answer | 0 | PlanPool; QueryProof |

Cả năm việc đều không tăng số lượt gọi LLM. Hiện pipeline tốn 3 lượt cho một câu hỏi dữ liệu.

---

## 1. Phạm vi và cách làm

**Câu hỏi nghiên cứu.** Với từng node trong pipeline nlsql hiện tại, nghiên cứu Text-to-SQL đến tháng 10/2026 đề xuất cải tiến gì, bằng chứng mạnh tới đâu, và áp vào code hiện tại thế nào?

**Đầu vào nội bộ.** Code ở nhánh `DungDQ` (commit `6316a8f`): `graph/builder.py`, toàn bộ `agents/`, `prompts/`, `utils/schema_format.py`, `config.py`. Tài liệu `TONG_QUAN_BAI_TOAN_VA_NGHIEN_CUU.md`, `TRANG_THAI_HIEN_TAI.md` §9–10 và `plan_semantic_layer.md`.

**Tìm tài liệu.** Tìm trên arXiv, ACL Anthology và kỷ yếu VLDB/EDBT ngày 2026-10-08, theo từ khóa của từng node: schema linking, value retrieval, candidate selection, self-correction, ambiguity/abstention, multi-turn rewriting, semantic layer, few-shot selection, cost routing, tiếng Việt. Ưu tiên bài từ 2025 trở đi. Mọi số liệu trong bảng đều được đối chiếu với trang abstract hoặc bản HTML của bài.

**Mức độ tin cậy.** Phần lớn bài năm 2026 mới là preprint trên arXiv, chưa qua bình duyệt. Bài đã được nhận đăng ghi rõ hội nghị. Gần như mọi kết quả đều đo bằng tiếng Anh, trên SQLite, Snowflake hoặc BigQuery. Vì vậy mức tăng cụ thể không chuyển thẳng sang nlsql được. Thứ chuyển được là **hướng** của tác động và **loại lỗi** mà mỗi kỹ thuật nhắm tới.

---

## 2. Năm xu hướng nghiên cứu từ 2025 đến nay

Đây là những gì thay đổi so với bức tranh trong tài liệu cũ.

**2.1. Schema linking được tách thành bài toán truy xuất riêng.** Thay vì để LLM tự chọn bảng, các bài mới đo recall của bước chọn schema như một hệ truy xuất. Truy xuất hai chiều (bảng trước rồi cột, và cột trước rồi bảng) thu hẹp một nửa khoảng cách giữa dùng full schema và dùng schema hoàn hảo ([Nahid et al., EACL 2026 Findings](https://arxiv.org/abs/2510.14296)). Fine-tune embedder bằng câu hỏi tổng hợp từ chính schema, không cần nhãn, đưa recall@10 từ 60,4% lên 75,6%. Một embedder 305M tham số khi đó ngang các model 4–8B ([Zeng et al., 2026](https://arxiv.org/abs/2607.13311)).

**2.2. Ở schema thật, lỗi chính là gắn giá trị, không phải viết SQL.** FLINT, hệ thống đang chạy trên dữ liệu tài chính, thấy 64–96% lỗi của các baseline đến từ giá trị lọc sai. Bỏ agent tra cứu giá trị thì độ đúng của điều kiện lọc rơi từ 94% xuống 10% ([Sehanobish et al., EMNLP 2026 Industry](https://arxiv.org/abs/2610.03524)). Đây là cùng loại lỗi với `'DANG_HOC'` thay cho `'Đang học'` mà nlsql đã gặp.

**2.3. Nội dung ngữ nghĩa quan trọng hơn chọn model.** Trên ClickHouse, thêm 4 KB tài liệu mô tả measure và quy ước làm cả ba model hàng đầu tăng 17–23 điểm. Khác biệt giữa các model không có ý nghĩa thống kê ([Rumiantsau & Fokeev, 2026](https://arxiv.org/abs/2604.25149)). Một ablation khác tách riêng từng phần của context layer. Nội dung ngữ nghĩa đưa độ chính xác câu khó từ 13,9–37,0% lên 55,1–77,4%. Khi quy tắc được cấp qua một "data contract" có cấu trúc, agent lấy đúng quy tắc 98% số lần, so với 4% khi chỉ nhét vào prompt ([Ye, 2026](https://arxiv.org/abs/2609.22259)).

**2.4. Chọn ứng viên bằng kiểm chứng thay vì bỏ phiếu.** DPC dựng một DB nhỏ nhất đủ để hai câu SQL ứng viên cho kết quả khác nhau, rồi so với lời giải bằng Pandas. Cách này hơn self-consistency tới 2,2 điểm ([Li et al., ACL 2026](https://arxiv.org/abs/2604.15163)). SIRIUS-SQL phân loại kết quả chạy thành lỗi, timeout, rỗng, rồi sửa riêng từng loại trước khi chọn ([Luo et al., 2026](https://arxiv.org/abs/2606.01246)).

**2.5. "Đúng nhưng tự giả định" bị coi là lỗi.** Agent thường dừng hỏi lại quá sớm, và kể cả khi đã lập kế hoạch thì vẫn bỏ qua những câu hỏi làm rõ mà chính nó đã nhận ra ([Li et al., 2026](https://arxiv.org/abs/2610.02739)). Trên WarehouseReliabilityBench, khoảng một nửa câu trả lời đúng là hỏi lại, từ chối hoặc báo không trả lời được. Thêm cổng kiểm tra theo luật sau khi chạy làm tỉ lệ "báo thành công nhưng sai" giảm từ 75,4% xuống 35,1% ([Lee, 2026](https://arxiv.org/abs/2608.09254)).

Ngoài năm xu hướng trên còn một hướng nữa: **khám phá dữ liệu trước khi viết SQL cuối.** Agent chạy các truy vấn thăm dò nhỏ để kiểm giả thuyết về giá trị và phân bố dữ liệu. APEX-SQL dùng cách này đạt 70,65% trên BIRD và 51,01% trên Spider 2.0-Snow ([Cao et al., KDD 2026](https://arxiv.org/abs/2602.16720)). SDE-SQL gọi các truy vấn này là "SQL probe" ([2025](https://arxiv.org/abs/2506.07245)).

---

## 3. Pipeline hiện tại và các điểm cải tiến

```mermaid
flowchart TD
  Q[Câu hỏi + lịch sử] --> FAQ[faq<br/>vector, ngưỡng 0.70]
  FAQ --> R[router · 1 LLM<br/>intent + domain]
  R --> S[schema<br/>vector bảng/cột + từ vựng + LLM chọn]
  R --> K[knowledge<br/>vector top-5]
  S --> G[sql_gen · 1 LLM<br/>plan → sql, 3 few-shot]
  K --> G
  G --> C[sql_check<br/>regex + EXPLAIN]
  C -->|≤3| G
  C --> E[execute<br/>cache, LIMIT 1000]
  E --> DC[data_check<br/>0 dòng / NULL]
  DC -->|≤1| G
  DC --> CH[chart · luật]
  CH --> A[answer · 1 LLM<br/>10 dòng preview]

  R -. "① viết lại câu hỏi" .-> S
  S -. "③ tra giá trị" .-> G
  K -. "④ semantic layer" .-> G
  DC -. "② thăm dò từng điều kiện" .-> G
  A -. "⑤ số liệu tính bằng code" .-> A
```

Các mục dưới đây đi lần lượt theo thứ tự node. Mỗi mục gồm bốn phần: hiện trạng trong code, vấn đề, nghiên cứu liên quan và đề xuất. Mức công sức ghi theo ba bậc: **S** dưới 1 ngày, **M** 2–5 ngày, **L** trên 1 tuần.

### 3.1. `faq` — khớp câu hỏi có sẵn

**Hiện trạng.** Embed `user_query` rồi tìm trong `faq_collection`. Nếu cosine ≥ 0,70 thì trả nguyên câu trả lời đã lưu và kết thúc graph ([faq_agent.py:16](../../agents/faq_agent.py#L16), [:80](../../agents/faq_agent.py#L80)).

**Vấn đề.**

- Bước này bỏ qua lịch sử. Một câu nối tiếp ngắn có thể khớp nhầm một FAQ rồi kết thúc graph trước khi tới router.
- Ngưỡng cosine tuyệt đối không ổn định. Chính `schema_agent` đã ghi lại rằng cosine giữa câu hỏi ngắn và mô tả ngắn chỉ quanh 0,4–0,6 với `text-embedding-3-small`. Vì vậy 0,70 có thể vừa bỏ sót câu diễn đạt khác, vừa bắt nhầm hai câu chỉ khác một thực thể, ví dụ "ngành CNTT" và "ngành ATTT".
- Câu trả lời lưu sẵn là văn bản tĩnh. Nếu câu FAQ có số liệu thì nó sẽ cũ dần theo dữ liệu.
- Bước này dùng `QdrantClient` đồng bộ bên trong node async, nên chặn event loop.

**Nghiên cứu liên quan.** Các hệ thống thương mại lưu **truy vấn đã xác minh** (cặp câu hỏi và SQL) thay vì câu trả lời. Khi khớp, hệ thống chạy lại SQL, nên số liệu luôn mới ([Snowflake Cortex Analyst](https://www.snowflake.com/en/engineering-blog/cortex-analyst-text-to-sql-accuracy-bi/), [Databricks Genie](https://www.databricks.com/blog/how-build-production-ready-genie-spaces-and-build-trust-along-way)). Với việc khớp câu gần giống nhau, cách phổ biến là truy xuất bằng vector rồi xếp lại bằng cross-encoder. Schema-First Retrieval đo được cross-encoder tăng recall cột thêm 11,1 điểm ([Agrawal & Indukuri, 2026](https://arxiv.org/abs/2606.28387)).

**Đề xuất.**

| Đề xuất | Công sức | Ghi chú |
|---|---|---|
| Chuyển `faq` ra sau router để dùng câu đã viết lại (xem 3.2), hoặc bỏ qua `faq` khi `history` khác rỗng | S | Đổi cạnh trong `builder.py` |
| Hai loại mục FAQ: mục văn bản thuần (quy chế) giữ nguyên; mục có số liệu lưu SQL đã duyệt và đi thẳng tới `execute` | M | Gộp với kho few-shot thành một "kho truy vấn đã xác minh" |
| Khi điểm nằm giữa 0,60 và 0,80, so thực thể đã che (xem 3.6) hoặc dùng reranker trước khi chấp nhận | S | Ngăn khớp "CNTT" với "ATTT" |
| Đổi sang `AsyncQdrantClient` như `schema_agent` | S | |

### 3.2. `router` — intent, domain, và bước còn thiếu: viết lại câu hỏi

**Hiện trạng.** Một lượt LLM trả về `intent`, `domain` và `clarification_question` ([router_agent.py:84–98](../../agents/router_agent.py#L84-L98)). Chỉ router, `sql_gen` và `answer` được xem lịch sử hội thoại.

**Vấn đề.**

- **Câu hỏi nối tiếp làm hỏng cả bốn bước truy xuất.** Đây là lỗ hổng lớn nhất trong toàn pipeline. `schema_agent` ([schema_agent.py:287](../../agents/schema_agent.py#L287)), `knowledge_agent` ([knowledge_agent.py:133](../../agents/knowledge_agent.py#L133)), few-shot ([sql_gen_agent.py:88](../../agents/sql_gen_agent.py#L88)) và `faq` đều embed nguyên văn câu người dùng gõ. "Còn khoa Điện tử thì sao?" không chứa từ nào trỏ tới bảng sinh viên. `sql_gen` có đọc lịch sử, nhưng chỉ chọn được trong số bảng mà `schema` đã đưa cho nó.
- **Câu mơ hồ chỉ có hai lối ra:** hỏi lại rồi dừng, hoặc đi tiếp như thể câu hỏi rõ ràng. Không có lựa chọn "chọn một cách hiểu mặc định rồi nói rõ ra".
- **Không có intent cho câu hợp lệ nhưng không trả lời được**, ví dụ hỏi về dữ liệu không có trong DB. Những câu này sẽ đi hết pipeline và có thể trả về một con số sai.

**Nghiên cứu liên quan.**

- Hướng *rewrite-then-parse*: viết lại câu hỏi nối tiếp thành câu hỏi độc lập, rồi dùng pipeline một lượt như bình thường. Đây là hướng chính cho Text-to-SQL hội thoại, từ [QURG](https://arxiv.org/abs/2305.06655) đến [Bridge-SQL](https://link.springer.com/chapter/10.1007/978-981-92-0372-7_8), bài năm 2026 căn chỉnh bộ viết lại theo sở thích của parser.
- Trên EnterpriseMem-Bench, không có bộ nhớ thì execution accuracy về 0 từ lượt 3. Bộ nhớ làm việc (cửa sổ các lượt gần nhất) đóng góp nhiều nhất. Thêm các thành phần phức tạp hơn cho kết quả thất thường, từ +14 tới −16 điểm ([2605.26394](https://arxiv.org/abs/2605.26394)). Vì vậy một bước viết lại đơn giản là lựa chọn hợp lý.
- [TIDE-Bench (EMNLP 2026)](https://arxiv.org/abs/2608.29543) đo hai hiện tượng nlsql sẽ gặp: mơ hồ dây chuyền, tức hỏi lại nhiều tầng, và đổi ý, tức người dùng rút lại điều kiện đã nêu. Cả 12 LLM được thử đều yếu ở việc nhận ra người dùng đã đổi ý.
- [AmbiSQL (SIGMOD 2026 demo)](https://arxiv.org/abs/2508.15276) phân loại mơ hồ thành hai nhóm: do dữ liệu và do suy luận của LLM. Bốn loại liên quan trực tiếp tới nlsql: mơ hồ về schema ("học lực" theo kỳ hay tích lũy), về giá trị, về phép toán, và về phạm vi thời gian ("năm nay" là năm học hay năm dương lịch). AmbiSQL hỏi lại bằng câu trắc nghiệm.
- [PRACTIQ](https://arxiv.org/abs/2410.11076) và [TrustSQL](https://arxiv.org/abs/2403.15879) đưa câu không trả lời được vào benchmark và chấm điểm việc từ chối đúng lúc.

**Đề xuất.**

| Đề xuất | Công sức | Ghi chú |
|---|---|---|
| Thêm trường `standalone_query` vào `RouteSchema`. Router viết lại câu hỏi thành câu đầy đủ, có thực thể và thời gian. `schema`, `knowledge`, few-shot và `faq` dùng trường này | S | **0 lượt LLM thêm.** Giữ `user_query` gốc cho `answer` |
| Thêm intent `unanswerable`. Prompt router liệt kê ngắn những mảng dữ liệu mà domain *có* | S | Cần câu không trả lời được trong benchmark để đo |
| Với câu mơ hồ nhẹ, chọn cách hiểu mặc định theo semantic layer và ghi vào state (`assumptions`) để `answer` nêu ra. Chỉ hỏi lại khi các cách hiểu cho kết quả khác hẳn nhau | M | Câu hỏi làm rõ nên dạng trắc nghiệm, theo AmbiSQL |
| Router trả thêm `difficulty` (dễ, vừa, khó) để định tuyến model và số ứng viên (xem 3.6) | S | Định tuyến theo độ khó giữ độ chính xác gần model mạnh nhất mà rẻ hơn ([Malekpour et al., NeurIPS TRL 2024](https://arxiv.org/abs/2411.04319)) |

### 3.3. `schema` — chọn bảng

**Hiện trạng.** Ba tầng tín hiệu gồm vector bảng, vector cột và từ vựng bỏ dấu, cộng thêm prior theo số dòng, được gộp bằng trọng số cố định 0,40/0,30/0,20/0,10 ([schema_agent.py:49](../../agents/schema_agent.py#L49)). 20 ứng viên đầu cùng bảng có `TABLE_RULES` được đưa cho LLM chọn. Toàn bộ cột của bảng được chọn đi vào prompt.

**Vấn đề.**

- Chỉ có chiều xuôi: chọn bảng xong mới viết SQL. Nếu `sql_gen` cần một cột của bảng không được chọn thì không có đường quay lại.
- Bảng trung gian để JOIN chỉ có khi LLM tự nhận ra, nhờ danh sách `fk_tables`. Không có bước tìm đường nối giữa các bảng đã chọn trên đồ thị khóa ngoại.
- `scripts/index_table_questions.py` đã sinh 10–20 câu hỏi mẫu cho mỗi bảng vào `table_questions_collection`, nhưng **không node nào đọc collection này lúc chạy**.
- Trọng số cố định được chỉnh tay trên 12 câu.

**Nghiên cứu liên quan.**

- Truy xuất hai chiều: [Nahid et al. (EACL 2026 Findings)](https://arxiv.org/abs/2510.14296) và [RSL-SQL](https://arxiv.org/abs/2411.00073). RSL-SQL viết SQL nháp, lấy các cột mà bản nháp dùng rồi bổ sung vào schema. Cách này giữ 94% cột cần thiết khi bỏ 83% số cột.
- Tìm đường trên đồ thị khóa ngoại: [SchemaGraphSQL](https://arxiv.org/abs/2505.18363) và cách FLINT duyệt chuỗi khóa ngoại để cắt schema ([2610.03524](https://arxiv.org/abs/2610.03524)).
- Câu hỏi lịch sử làm tín hiệu chọn bảng: trên SEDE, thêm lịch sử truy vấn đưa recall@5 của bảng từ 52,1% lên 92,3% ([Schema-First Retrieval](https://arxiv.org/abs/2606.28387)). Câu hỏi tổng hợp cho từng bảng là phiên bản không cần log thật của ý này. Đó cũng là dữ liệu huấn luyện trong cách fine-tune embedder không cần nhãn ([2607.13311](https://arxiv.org/abs/2607.13311)).
- Nén schema: qldt có nhiều nhóm bảng gần giống nhau (`DotNhapHoc*`, `*DaoTao`). DBCC gộp các bảng đồng dạng thành một mẫu và tách cột lặp lại. Trên tập con lớn nhất của Spider 2.0-Snow, cách này nén context từ 2,6 triệu xuống 34,7 nghìn token ([Liu et al., 2026](https://arxiv.org/abs/2606.28601)).
- [EviLink](https://arxiv.org/abs/2605.29670): với câu hỏi có nhiều cách viết SQL, giữ lại các cột cần cho *mọi* cách viết, và đánh dấu cột chỉ cần cho một vài cách là không chắc chắn.

**Đề xuất.**

| Đề xuất | Công sức | Ghi chú |
|---|---|---|
| Dùng `standalone_query` (3.2) | S | Phụ thuộc 3.2 |
| Thêm tầng thứ tư: tìm trong `table_questions_collection`, bảng của câu hỏi mẫu khớp nhất được cộng điểm. Câu hỏi trong kho truy vấn đã xác minh cũng cộng điểm cho bảng mà SQL của nó dùng | S | Collection đã có sẵn |
| Sau khi LLM chọn bảng, tìm đường ngắn nhất trên đồ thị 502 khóa ngoại để nối các bảng đã chọn, rồi tự thêm bảng trung gian | M | Thuần code, dùng `fk_tables` có trong payload |
| Chiều ngược: sau `sql_gen`, dùng SQLGlot lấy danh sách bảng và cột trong SQL. Nếu có bảng ngoài `relevant_tables` thì nạp schema bảng đó và cho phép thêm một vòng | M | Gộp với vòng retry sẵn có, không thêm lượt khi không cần |
| Cắt cột: chỉ giữ cột khớp vector hoặc từ vựng, cột khóa và cột có quy tắc. Các cột còn lại chỉ ghi tên, không ghi mô tả | M | Đo token và recall cột trước khi bật |
| Khi benchmark đã đủ 100 câu: học trọng số gộp bằng hồi quy logistic trên nhãn "bảng đúng", thay cho trọng số chỉnh tay | S | Cần benchmark trước |

### 3.4. `knowledge` — tri thức nghiệp vụ

**Hiện trạng.** Lấy top-5 từ `knowledge_collection` với ngưỡng 0,01, tức gần như không lọc ([knowledge_agent.py:28](../../agents/knowledge_agent.py#L28)). Quy tắc nghiệp vụ và đoạn văn quy chế được trộn chung vào `business_context`.

**Vấn đề.** Câu hỏi nào cũng nhận đủ 5 đoạn, kể cả khi không đoạn nào liên quan. Quy tắc tìm bằng vector theo câu hỏi, không theo bảng đã chọn. Vì thế quy tắc của `DiemHocPhan` có thể không xuất hiện dù bảng này đã được chọn. Thực tế `TABLE_RULES` đang vá chỗ này bằng cách gắn quy tắc trực tiếp vào schema.

**Nghiên cứu liên quan.** Như mục 2.3, cách cấp quy tắc quan trọng không kém nội dung quy tắc: lấy theo cấu trúc đạt 98%, nhét vào prompt đạt 4% ([2609.22259](https://arxiv.org/abs/2609.22259)). Khuyến nghị của bài đó là: *ngữ nghĩa trước, khung truy xuất sau, macro tính sẵn chỉ dùng ở chỗ agent đã thất bại*. Semantic Path Compilation đi xa hơn: LLM chỉ gắn cụm từ vào khái niệm, còn đi đồ thị và dựng SQL do code làm. Trên 38 câu bảo hiểm, cách này đúng 37 câu (97,4%), baseline đúng 21 câu (55,3%), và không có lần nào chạy ra kết quả sai ([Ai, 2026](https://arxiv.org/abs/2608.16663)).

**Đề xuất.** Phần lớn đã nằm trong [plan_semantic_layer.md](plan_semantic_layer.md). Nghiên cứu mới ủng hộ kế hoạch đó và thêm ba điểm:

| Đề xuất | Công sức | Ghi chú |
|---|---|---|
| Lấy quy tắc theo **bảng đã chọn** (tra trực tiếp) cộng với **cụm từ trong câu hỏi** (khớp alias), thay vì chỉ dùng vector | M | Thay thế `TABLE_RULES` cứng |
| Tách collection: quy chế dạng văn bản cho `knowledge_query`, quy tắc SQL cho `sql_gen` | S | |
| Đặt ngưỡng thật cho đoạn văn bản (theo thứ hạng hoặc reranker), không dùng 0,01 | S | Giảm nhiễu trong prompt |
| Với chỉ tiêu đã duyệt, cho phép biên dịch thẳng ra SQL, không cần LLM viết | L | Hướng SPC. Đã có trong kế hoạch là "nhánh chỉ tiêu, 2 lượt LLM" |

### 3.5. (Node mới) Tra giá trị

**Hiện trạng.** Chưa có. LLM chỉ thấy một dòng mẫu cho mỗi bảng (`Sample:` trong `format_schema_context`).

**Vấn đề.** Đây là lỗi đã đo được: `'DANG_HOC'` thay cho `'Đang học'`. Lỗi này qua được EXPLAIN và trả 0 dòng. Nó sẽ còn xảy ra với tên ngành, tên khoa, mã lớp và tên viết tắt.

**Nghiên cứu liên quan.** [CHESS](https://arxiv.org/abs/2405.16755) dùng LLM trích từ khóa, LSH tìm giá trị gần đúng, rồi lọc bằng edit distance và embedding. FLINT dùng một "lookup agent" chạy truy vấn thật trên bảng tham chiếu, có phễu lọc giữ 98% recall ([2610.03524](https://arxiv.org/abs/2610.03524)). Như đã nêu ở 2.2, đây là nút thắt lớn nhất trên schema thật.

**Đề xuất.**

| Đề xuất | Công sức | Ghi chú |
|---|---|---|
| Cột chuỗi có dưới khoảng 50 giá trị phân biệt: liệt kê đủ giá trị vào `schema_json` lúc index | S | Roadmap ưu tiên 2. Rẻ nhất, bịt đúng lỗi đã đo |
| Cột chuỗi nhiều giá trị (tên ngành, đơn vị, lớp): router hoặc `schema` trích các cụm thực thể, rồi tra bằng `ngramSearchCaseInsensitive`/`ngramDistance` của ClickHouse hoặc `pg_trgm` của PostgreSQL trên các cột đã chọn. Lấy top-5 giá trị thật đưa vào prompt | M | Không cần thêm hạ tầng. Truy vấn chạy song song với `knowledge` |
| Bảng từ đồng nghĩa và viết tắt tiếng Việt (CNTT, ATTT, ĐTBTL…), quản lý trong semantic layer | S | Gộp với alias của 3.4 |

### 3.6. `sql_gen` — sinh SQL

**Hiện trạng.** Một lượt gọi LLM có cấu trúc, sinh `plan` trước rồi `sql`. Few-shot là 3 ví dụ gần nhất theo embedding của nguyên câu hỏi ([sql_gen_agent.py:44](../../agents/sql_gen_agent.py#L44)), lấy từ kho 10 ví dụ. Khi retry, prompt chỉ thêm danh sách lỗi ([:74](../../agents/sql_gen_agent.py#L74)).

**Vấn đề.**

- **Retry không thấy SQL cũ.** Model nhận "lỗi: không có cột X" nhưng không biết mình đã viết gì. Kết quả là nó viết lại từ đầu, có thể sửa được lỗi này nhưng sinh ra lỗi khác. Việc này cũng tốn thêm token output.
- Few-shot chọn theo độ giống của *toàn câu*, nên dễ bị thực thể chi phối. "Bao nhiêu sinh viên ngành CNTT" sẽ gần "danh sách sinh viên CNTT" hơn là gần "bao nhiêu cán bộ khoa Điện tử", dù câu sau mới có cùng cấu trúc SQL.
- Mọi câu hỏi đều chỉ có một ứng viên, kể cả câu khó.

**Nghiên cứu liên quan.**

- Sửa có xem SQL cũ: [MAC-SQL](https://arxiv.org/abs/2312.11242) cho refiner xem câu SQL, thông báo lỗi và schema. [SQL-of-Thought](https://arxiv.org/abs/2509.00581) phân loại lỗi trước rồi mới sửa theo loại.
- Few-shot theo khung câu hỏi: [DAIL-SQL](https://arxiv.org/abs/2308.15363) và [OpenSearch-SQL](https://arxiv.org/abs/2502.14913) che thực thể trong câu hỏi trước khi so độ giống. OpenSearch-SQL đạt 72,28% trên BIRD test. Với tiếng Việt, [ViR² (VJSTE 2026)](https://vietnamscience.vjst.vn/index.php/vjste/article/view/1364) chọn ví dụ bằng truy xuất ngữ nghĩa rồi xếp lại theo cấu trúc cú pháp và độ đa dạng. Trên ViText2SQL, cách này hơn các phương pháp tương đương tới 5 điểm exact match.
- Nhiều ứng viên: [CHASE-SQL](https://arxiv.org/abs/2410.01943), [SIRIUS-SQL](https://arxiv.org/abs/2606.01246), [DPC](https://arxiv.org/abs/2604.15163). Cách rẻ nhất là self-consistency theo kết quả: sinh N câu, chạy cả N, gom các câu cho cùng kết quả, rồi chọn nhóm lớn nhất. Độ phân tán giữa các nhóm cũng là một tín hiệu độ tin cậy dùng được cho việc từ chối.
- Chi phí: model suy luận (reasoning) quét ít hơn 44,5% dữ liệu so với model thường mà độ chính xác như nhau. Model thường có lúc sinh truy vấn tốn gấp 3,4 lần mức trung bình, chủ yếu do thiếu bộ lọc phân vùng hoặc JOIN kém hiệu quả ([Deochake & Mukhopadhyay, 2026](https://arxiv.org/abs/2512.22364)). Điểm này đáng chú ý với các bảng điểm lớn trên ClickHouse.

**Đề xuất.**

| Đề xuất | Công sức | Ghi chú |
|---|---|---|
| Đưa `generated_sql` của lần trước vào `SQL_GEN_RETRY_HINT` cùng lỗi, và yêu cầu "sửa tối thiểu" | S | **Ưu tiên cao, chỉ sửa vài dòng** |
| Few-shot theo câu đã che thực thể: lúc index, lưu thêm embedding của câu đã thay thực thể bằng nhãn loại (`<NGÀNH>`, `<NĂM>`). Lúc chạy, lấy kết hợp hai danh sách, một theo câu gốc và một theo câu đã che | M | Cần kho few-shot lớn hơn 10 câu mới có tác dụng |
| Với câu `difficulty = khó`: sinh 3 ứng viên song song (khác few-shot hoặc temperature), chạy cả 3, chọn theo đa số kết quả. Nếu không có đa số thì gắn cờ độ tin cậy thấp | M | Thêm khoảng 2 lượt LLM chạy song song, chỉ cho phần câu khó. Làm sau khi benchmark xác nhận lỗi sinh SQL còn đáng kể |
| Định tuyến model: câu dễ dùng model nhỏ, câu khó dùng `sql_gen_model` mạnh | S | Dựa vào `difficulty` của router |

### 3.7. `sql_check` — kiểm tra trước khi chạy

**Hiện trạng.** Regex chặn từ khóa ghi ([sql_check_agent.py:23](../../agents/sql_check_agent.py#L23)), sau đó EXPLAIN.

**Vấn đề.** Regex vừa bắt nhầm vừa bỏ sót. Nó bắt nhầm khi một chuỗi giá trị chứa chữ `Update` hay `Delete`. Nó bỏ sót những lệnh nguy hiểm không có trong danh sách, ví dụ hàm bảng `url()`, `file()`, `remote()` hay `SETTINGS` của ClickHouse. EXPLAIN chỉ bắt được lỗi cú pháp và lỗi tên. Các lỗi ngữ nghĩa đã biết thì qua được hết: JOIN bằng `_id`, chia hai số nguyên trong ClickHouse, `COUNT(*)` sau JOIN một-nhiều.

**Nghiên cứu liên quan.** Tự sửa chỉ dựa trên phản hồi thực thi thường chỉ sửa được lỗi cú pháp ([SQLCritic](https://arxiv.org/abs/2503.07996)). [SQLens](https://arxiv.org/abs/2506.04494) gom tín hiệu lỗi từ DB và từ LLM để tìm lỗi ngữ nghĩa theo từng mệnh đề. Cách này cho F1 phát hiện lỗi cao hơn 25,78% so với để LLM tự đánh giá, và tăng execution accuracy tới 20%. Nhiều tín hiệu trong đó là luật tĩnh, ví dụ JOIN không theo khóa ngoại, hay so sánh giá trị không tồn tại. [DexterSQL](https://arxiv.org/abs/2608.11889) cũng dùng sửa lỗi theo luật. Theo ablation của bài [2609.22259](https://arxiv.org/abs/2609.22259), cổng kiểm tra có quản trị đã chặn đủ 166 câu lệnh ghi mà các cấu hình không có cổng sinh ra.

**Đề xuất.**

| Đề xuất | Công sức | Ghi chú |
|---|---|---|
| Thay regex bằng SQLGlot: parse theo dialect của domain, chỉ chấp nhận cây có gốc là SELECT hoặc WITH, kiểm tra danh sách bảng nằm trong schema của domain, cấm các hàm bảng nguy hiểm | M | Đã nằm trong khuyến nghị phân quyền. Vẫn giữ user DB chỉ đọc làm lớp chặn cuối |
| Bộ luật ngữ nghĩa tĩnh chạy trên cây SQLGlot. Mỗi luật vi phạm trả về một lỗi cụ thể cho `sql_gen`: (a) JOIN trên cột `_id`; (b) JOIN giữa hai cột không có khóa ngoại nào nối; (c) chia số nguyên trong ClickHouse; (d) aggregate trên bảng "một" sau JOIN một-nhiều mà không có DISTINCT; (e) so sánh cột enum với giá trị không có trong danh sách giá trị (cần 3.5) | M | Không tốn lượt LLM. Mỗi luật nên lấy từ một lỗi đã gặp trong log |

### 3.8. `execute` — chạy truy vấn

**Hiện trạng.** Thêm `LIMIT 1000` nếu chuỗi SQL chưa chứa chữ `LIMIT` ([executor_agent.py:91](../../agents/executor_agent.py#L91)). Có cache Redis theo SQL.

**Vấn đề và đề xuất.** Node này ít liên quan tới độ chính xác, nên chỉ có vài điểm nhỏ:

- Kiểm tra `"LIMIT" in sql` sẽ bỏ qua câu có LIMIT nằm trong subquery, nên câu ngoài không bị giới hạn. Với ClickHouse, `ch_execute` lấy hết dòng rồi mới cắt. Nên kiểm tra LIMIT ở mức ngoài cùng bằng SQLGlot, và đặt `max_execution_time`, `max_result_rows` ở settings của user ClickHouse.
- Trả về `truncated = row_count >= MAX_ROWS` để `answer` biết kết quả đã bị cắt.

### 3.9. `data_check` — kiểm tra kết quả

**Hiện trạng.** Luật cho bốn trường hợp: lỗi thực thi, 0 dòng, một ô NULL, toàn NULL. Được retry đúng 1 lần ([data_check_agent.py:27](../../agents/data_check_agent.py#L27)). Phản hồi khi ra 0 dòng là một đoạn chung chung ([:71](../../agents/data_check_agent.py#L71)).

**Vấn đề.** Phản hồi "0 dòng, hãy rà lại JOIN và WHERE" không cho `sql_gen` biết *điều kiện nào* làm rỗng kết quả. Kết quả sai mà trông hợp lệ (§9.2 của TRANG_THAI) thì không bị bắt.

**Nghiên cứu liên quan.** Truy vấn thăm dò của [SDE-SQL](https://arxiv.org/abs/2506.07245) và [APEX-SQL](https://arxiv.org/abs/2602.16720). Vòng đời gắn với kết quả thực thi của [SIRIUS-SQL](https://arxiv.org/abs/2606.01246), sửa riêng cho kết quả rỗng. Cổng kiểm tra sau thực thi của [QueryProof](https://arxiv.org/abs/2608.09254). [SQLHD](https://arxiv.org/abs/2512.22250) phát hiện ảo giác bằng metamorphic testing không cần đáp án chuẩn, F1 69,36–82,76%. Cách này tốn nhiều lượt chạy nên hợp để đánh giá offline hơn là chạy online.

**Đề xuất.**

| Đề xuất | Công sức | Ghi chú |
|---|---|---|
| **Thăm dò từng điều kiện khi ra 0 dòng.** Dùng SQLGlot tách WHERE thành các điều kiện. Với mỗi điều kiện, chạy `SELECT count() FROM <bảng> WHERE <điều kiện>`, và kiểm tra từng JOIN bằng count trước và sau JOIN. Điều kiện nào ra 0 thì lấy thêm `SELECT DISTINCT <cột> ... LIMIT 20` rồi gửi về `sql_gen`, ví dụ: "`trangThaiHoc = 'DANG_HOC'` khớp 0 dòng. Các giá trị có: 'Đang học', 'Bảo lưu', …" | M | **0 lượt LLM**, vài truy vấn count nhẹ. Phản hồi từ chung chung thành chính xác. Bổ sung cho 3.5 với những cột chưa index giá trị |
| Kiểm tra độ hợp lý bằng `column_profiles` có sẵn: số đếm âm, tỉ lệ ngoài [0,1], câu "bao nhiêu" mà trả nhiều dòng, một khóa thực thể lặp nhiều lần (dấu hiệu JOIN nhân dòng) | S | Chỉ cảnh báo. Khi chắc chắn mới retry |
| Ghi `confidence` vào state từ các tín hiệu đã có: số lần retry, luật nào bị vi phạm, độ đồng thuận ứng viên (nếu có). `answer` dùng giá trị này để quyết định có thêm câu cảnh báo hay không | S | Nền cho từ chối có hiệu chỉnh sau này |

### 3.10. `chart` — chọn biểu đồ

Node này đã chuyển sang chọn bằng luật và chỉ gọi LLM khi cần. Nghiên cứu NL2VIS ([nvBench 2.0](https://arxiv.org/abs/2503.12880), [VisEval](https://arxiv.org/abs/2407.00981)) chưa cho thấy lý do để đổi. Chỉ có một đề xuất nhỏ: sau khi `answer` đã nêu giả định, dùng cùng giả định đó cho tiêu đề biểu đồ thay vì cắt 60 ký tự đầu của câu hỏi.

### 3.11. `answer` — viết câu trả lời

**Hiện trạng.** LLM nhận 10 dòng đầu cùng `row_count`, rồi viết câu trả lời tiếng Việt và stream ra client ([answer_agent.py:24](../../agents/answer_agent.py#L24)).

**Vấn đề.** Với danh sách dài, mọi con số tổng hợp mà LLM nêu ra đều không có cơ sở. LLM không thấy `sql_reasoning`, nên không nêu được cách hiểu đã dùng, ví dụ "đang học" được hiểu là `trangThaiHoc = 'Đang học'`. Người dùng không có cách nào phát hiện câu trả lời đúng với SQL nhưng sai với ý họ.

**Nghiên cứu liên quan.** Bài về underspecification năm 2026 coi việc *im lặng giả định* là lỗi, kể cả khi kết quả đúng ([2610.02739](https://arxiv.org/abs/2610.02739)). Swiggy Hermes nêu giả định kèm điểm tin cậy, BigQuery Conversational Analytics trích dẫn ngữ cảnh đã dùng (xem tài liệu cũ, mục Hệ thống và sản phẩm).

**Đề xuất.**

| Đề xuất | Công sức | Ghi chú |
|---|---|---|
| Tính sẵn bằng code (`data_profiler` đã có): tổng, trung bình, min, max và top-k cho từng cột số. Đưa phần tóm tắt này vào prompt cùng 10 dòng mẫu, kèm cờ `truncated` | S | LLM chỉ diễn đạt, không tính |
| Đưa `sql_reasoning` và `assumptions` vào prompt. Yêu cầu một câu ngắn "Cách hiểu: …" khi có giả định | S | Không thêm lượt LLM |
| Khi `confidence` thấp: nêu rõ, gợi ý cách hỏi cụ thể hơn, và hiện nút gắn cờ trên wren-ui | S–M | Nền cho vòng phản hồi |

---

## 4. Các việc xuyên suốt

**Đánh giá theo từng node.** Mọi đề xuất trên chỉ chứng minh được giá trị khi có benchmark. Ngoài execution accuracy cuối cùng, nên đo cho từng node:

- router: độ đúng intent, và độ đúng của câu viết lại, chấm bằng cách so bảng mà `schema` chọn từ câu viết lại với bảng đúng;
- schema: recall@k của bảng và của cột;
- tra giá trị: tỉ lệ điều kiện lọc dùng đúng giá trị thật;
- sql_check, data_check: số lỗi bắt được và số lần retry sửa thành công;
- answer: tỉ lệ câu nêu đúng giả định.

Benchmark cần có ba nhóm câu mà bộ 12 câu hiện chưa có: câu nối tiếp, câu mơ hồ và câu không trả lời được.

**Cẩn trọng với chính thước đo.** Một nghiên cứu năm 2026 cho thấy chỉ đổi cách xác định nhãn đúng sai (một DB so với một bộ nhiều DB biến thể) đã làm rủi ro thật cao hơn rủi ro báo cáo 2,7–10,2 điểm. Với nhãn của chuyên gia, chứng chỉ từ chối hiệu chỉnh ở mức rủi ro 10% thực ra mang 17–20% rủi ro ([Liu et al., 2026](https://arxiv.org/abs/2609.25938)). Nếu sau này đặt ngưỡng từ chối, nên hiệu chỉnh trên nhãn người duyệt chứ không trên execution match. [ROSE](https://arxiv.org/abs/2604.12988) là một thước đo dựa trên LLM chấm theo ý định người hỏi. Mức đồng thuận với chuyên gia của nó cao hơn thước đo đứng thứ hai gần 24% theo Cohen's kappa, nên đáng thử để chấm những câu có nhiều đáp án đúng.

**Embedding tiếng Việt.** Mọi bước truy xuất đang dùng `text-embedding-3-small`. [VN-MTEB (EACL 2026 Findings)](https://arxiv.org/abs/2507.21500) là bộ đo phù hợp để chọn embedder cho tiếng Việt. Tuy vậy, kết quả của [2607.13311](https://arxiv.org/abs/2607.13311) gợi ý rằng thích nghi embedder với chính schema (câu hỏi tổng hợp từ `table_questions_collection` làm dữ liệu) có thể đáng giá hơn việc đổi sang một embedder lớn hơn. Nên thử cả hai trên recall@k của bảng.

**Vòng phản hồi.** Kho truy vấn đã xác minh (3.1), kho few-shot (3.6) và câu hỏi lịch sử cho schema (3.3) nên là **một** kho duy nhất. Mỗi mục là một cặp câu hỏi và SQL có người duyệt và ngày duyệt. Câu bị người dùng gắn cờ trên wren-ui đi vào hàng chờ duyệt. Ba node cùng đọc một nguồn.

---

## 5. Lộ trình đề xuất

Thứ tự dưới đây khớp với roadmap trong `TRANG_THAI_HIEN_TAI.md`: semantic layer, value profiling, benchmark, phân quyền. Nó chỉ chèn thêm các việc nhỏ có tác động lớn mà nghiên cứu và việc đọc code vừa chỉ ra.

| Đợt | Việc | Node | Công sức | Thêm lượt LLM | Cách đo |
|---|---|---|---|---|---|
| 0 | Thêm 30–50 câu vào benchmark: câu nối tiếp, mơ hồ, không trả lời được, lọc theo enum | — | M | — | Là nền đo cho mọi việc sau |
| 1 | `standalone_query` trong router | router → schema, knowledge, few-shot, faq | S | 0 | Recall bảng trên câu nối tiếp |
| 1 | SQL cũ trong retry hint | sql_gen | S | 0 | Tỉ lệ retry thành công |
| 1 | Liệt kê giá trị cột ít giá trị trong schema | schema index | S | 0 | Số câu enum đúng |
| 1 | Tóm tắt số liệu bằng code, `sql_reasoning` trong answer | answer | S | 0 | Đánh giá tay 20 câu danh sách dài |
| 2 | Thăm dò từng điều kiện khi 0 dòng | data_check | M | 0 | Tỉ lệ sửa thành công ở vòng data_check |
| 2 | SQLGlot thay regex, cộng luật ngữ nghĩa tĩnh | sql_check | M | 0 | Số lỗi bắt trước khi chạy |
| 2 | Tầng `table_questions`, tìm đường trên đồ thị khóa ngoại | schema | M | 0 | Recall@5 bảng |
| 2 | Tra giá trị bằng ngram cho cột nhiều giá trị | node mới | M | 0 | Độ đúng điều kiện lọc |
| 3 | Semantic layer theo `plan_semantic_layer.md`, lấy quy tắc theo bảng | knowledge | L | 0 hoặc −1 | Theo kế hoạch §11 |
| 3 | Intent `unanswerable`, `assumptions`, `confidence` | router, answer | M | 0 | Reliability Score |
| 4 | Nhiều ứng viên cho câu khó, định tuyến model theo độ khó | sql_gen | M | khoảng +2, song song, chỉ câu khó | EX trên câu khó, độ trễ p95 |
| 4 | Thích nghi embedder theo schema | toàn bộ truy xuất | L | 0 | Recall@k |

Đợt 4 chỉ nên làm khi benchmark của đợt 0–3 cho thấy lỗi còn lại chủ yếu nằm ở bước sinh SQL. Theo cả nghiên cứu ([2604.25149](https://arxiv.org/abs/2604.25149), [2609.22259](https://arxiv.org/abs/2609.22259)) lẫn §9.2 của nlsql, nhiều khả năng lỗi không nằm ở đó.

---

## 6. Hạn chế

- **Bằng chứng chủ yếu là preprint.** Trong các bài 2026 được dùng, chỉ một số đã được nhận đăng ở hội nghị (ACL, EACL Findings, KDD, EMNLP, SIGMOD demo). Nhiều bài còn lại chỉ có một tác giả và benchmark nhỏ, như 38 câu, 100 câu hay 400 tác vụ tổng hợp. Mức tăng tuyệt đối nên được coi là chỉ báo về hướng, không phải dự báo cho nlsql.
- **Khác ngôn ngữ và dialect.** Gần như không bài nào thử trên tiếng Việt hay tên cột tiếng Việt không dấu. Bài trên ClickHouse duy nhất ([2604.25149](https://arxiv.org/abs/2604.25149)) dùng dữ liệu bán lẻ tiếng Anh.
- **Ước lượng công sức là ước lượng thô**, dựa trên việc đọc code, chưa làm thử.
- **Chưa đo trên nlsql.** Các phát hiện ở phần Tóm tắt đến từ việc đọc code. Tác động thực tế của chúng cần đo bằng benchmark có câu nối tiếp và câu danh sách dài.

---

## Tài liệu tham khảo

Tra cứu và đối chiếu ngày 2026-10-08. Tài liệu đã có trong bản tổng quan ngày 24/09 không lặp lại ở đây, trừ khi được trích trực tiếp.

**Schema linking và nén context**

- Nahid, M. M. H., Rafiei, D., Zhang, W., & Zhang, Y. (2026). [Rethinking schema linking: A context-aware bidirectional retrieval approach for Text-to-SQL](https://arxiv.org/abs/2510.14296). *Findings of EACL 2026*.
- Zeng, Q., Yu, P., Mehta, A., Zhao, F., & Samdani, R. (2026). [Finding the right tables and columns: A benchmark and corpus-adaptive embeddings for SQL schema retrieval](https://arxiv.org/abs/2607.13311). arXiv:2607.13311.
- Zheng, H., et al. (2026). [EviLink: Multi-path schema linking with uncertainty-guided evidence acquisition](https://arxiv.org/abs/2605.29670). arXiv:2605.29670.
- Agrawal, A., & Indukuri, S. (2026). [Schema-first retrieval: Embedding catalogs for natural language analytics](https://arxiv.org/abs/2606.28387). arXiv:2606.28387.
- Liu, J., Liao, W., Gao, X., Zhao, J., & Wang, Y. (2026). [Database context compression for Text-to-SQL on real-world large databases](https://arxiv.org/abs/2606.28601). arXiv:2606.28601.
- [SchemaGraphSQL](https://arxiv.org/abs/2505.18363) (2025), arXiv:2505.18363. [RSL-SQL](https://arxiv.org/abs/2411.00073) (2024), arXiv:2411.00073.

**Giá trị, khám phá dữ liệu, semantic layer**

- Sehanobish, A., Coelho, B. G., Michel, G., Zhi, S., Faucon-Morin, V., & Howell, K. (2026). [From benchmarks to production: A Text-to-SQL system for complex financial data (FLINT)](https://arxiv.org/abs/2610.03524). *EMNLP 2026 Industry Track*.
- Cao, B., Liao, W., Sun, Y., Fang, D., Li, H., & Lam, W. (2026). [APEX-SQL: Talking to the data via agentic exploration for Text-to-SQL](https://arxiv.org/abs/2602.16720). *KDD 2026*.
- [SDE-SQL: Self-driven exploration with SQL probes](https://arxiv.org/abs/2506.07245) (2025). arXiv:2506.07245.
- Rumiantsau, M., & Fokeev, I. (2026). [Semantic layers for reliable LLM-powered data analytics](https://arxiv.org/abs/2604.25149). arXiv:2604.25149.
- Ye, Q. (2026). [Which part of the context layer does the work?](https://arxiv.org/abs/2609.22259). arXiv:2609.22259.
- Ai, Y. (2026). [Bounded semantic planning and deterministic compilation for reliable enterprise Text-to-SQL](https://arxiv.org/abs/2608.16663). arXiv:2608.16663.
- [CHESS](https://arxiv.org/abs/2405.16755) (2024), arXiv:2405.16755.

**Sinh, chọn và sửa SQL**

- Li, B., Ou, O. K. H., Yu, Y., & Luo, Y. (2026). [DPC: Training-free Text-to-SQL candidate selection via dual-paradigm consistency](https://arxiv.org/abs/2604.15163). *ACL 2026*.
- Luo, L., et al. (2026). [SIRIUS-SQL: Anchoring multi-candidate Text-to-SQL in execution feedback](https://arxiv.org/abs/2606.01246). arXiv:2606.01246.
- Gong, Y., Lei, C., Qin, X., Vaidya, K., Narayanaswamy, B., & Kraska, T. (2025). [SQLens: An end-to-end framework for error detection and correction in Text-to-SQL](https://arxiv.org/abs/2506.04494). arXiv:2506.04494.
- [SQLCritic](https://arxiv.org/abs/2503.07996) (2025); [SQL-of-Thought](https://arxiv.org/abs/2509.00581) (2025); [DexterSQL](https://arxiv.org/abs/2608.11889) (2026).
- Yang, B., Xia, Y., Sun, W., & Liu, Y. (2025). [Hallucination detection for LLM-based Text-to-SQL via two-stage metamorphic testing (SQLHD)](https://arxiv.org/abs/2512.22250). arXiv:2512.22250.
- [OpenSearch-SQL](https://arxiv.org/abs/2502.14913) (2025), arXiv:2502.14913. [DAIL-SQL](https://arxiv.org/abs/2308.15363), [MAC-SQL](https://arxiv.org/abs/2312.11242), [CHASE-SQL](https://arxiv.org/abs/2410.01943).
- Dinh, M. H., & Tran, T. K. (2026). [ViR²: Beam-guided semantic and syntactic example selection for prompting Vietnamese Text-to-SQL](https://vietnamscience.vjst.vn/index.php/vjste/article/view/1364). *Vietnam Journal of Science, Technology and Engineering*.

**Hội thoại, mơ hồ, từ chối**

- Tummalapenta, R. K., & Addanki, S. (2026). [Memory architectures for multi-turn Text-to-SQL](https://arxiv.org/abs/2605.26394). arXiv:2605.26394.
- Liu, Y., et al. (2026). [TIDE-Bench: Evaluating LLMs on conversational Text-to-SQL under chain ambiguity and intent drift](https://arxiv.org/abs/2608.29543). *EMNLP 2026*.
- Li, W.-Z., Gong, Y., Kanellis, K., & Narayanaswamy, B. M. (2026). [Beyond correctness: Resolving underspecification in agentic Text-to-SQL](https://arxiv.org/abs/2610.02739). arXiv:2610.02739.
- Ding, Z., Lin, Y., Zeng, T., Zhu, R., Ding, B., & Zhou, J. (2026). [AmbiSQL: Interactive ambiguity detection and resolution for Text-to-SQL](https://arxiv.org/abs/2508.15276). *SIGMOD 2026 Demo*.
- Lee, M. (2026). [Business truth, not SQL accuracy: A rule-gated 7B analytics agent (QueryProof)](https://arxiv.org/abs/2608.09254). arXiv:2608.09254.
- [QURG](https://arxiv.org/abs/2305.06655) (2023); [Bridge-SQL](https://link.springer.com/chapter/10.1007/978-981-92-0372-7_8) (2026); [PRACTIQ](https://arxiv.org/abs/2410.11076); [TrustSQL](https://arxiv.org/abs/2403.15879).

**Đánh giá, chi phí, embedding**

- Liu, J., Qiao, D., Zhang, Y., & Chen, X. (2026). [Certified against which oracle? Execution labels set the reported risk of conformal abstention for Text-to-SQL](https://arxiv.org/abs/2609.25938). arXiv:2609.25938.
- Pei, W., Hou, S., Li, B., Chen, H., Shi, Z., & Luo, Y. (2026). [ROSE: An intent-centered evaluation metric for NL2SQL](https://arxiv.org/abs/2604.12988). arXiv:2604.12988.
- Deochake, S., & Mukhopadhyay, D. (2026). [Cost-aware Text-to-SQL: An empirical study](https://arxiv.org/abs/2512.22364). arXiv:2512.22364.
- Malekpour, M., Shaheen, N., Khomh, F., & Mhedhbi, A. (2024). [Towards optimizing SQL generation via LLM routing](https://arxiv.org/abs/2411.04319). *NeurIPS 2024 TRL Workshop*.
- [VN-MTEB: Vietnamese massive text embedding benchmark](https://arxiv.org/abs/2507.21500). *Findings of EACL 2026*.

---

*Ghi chú: Tài liệu được soạn với sự hỗ trợ của công cụ AI (Claude) để tìm, đọc và tổng hợp nguồn. Số liệu đã được đối chiếu với trang gốc của từng bài, nhưng cần kiểm lại trước khi trích dẫn chính thức.*
