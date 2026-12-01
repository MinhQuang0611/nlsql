# Luồng chatbot hỏi đáp số liệu (cập nhật 15/11/2026)

Cách làm theo Looker / Cube / Cortex Analyst: **AI chỉ điền phiếu bằng các trường đã khai của một chủ đề, máy (engine)
viết SQL từ phiếu**. Không có luật bắt chữ trong code, không để AI tự viết SQL (trừ domain chưa có chủ đề).

> Xem sơ đồ: mở file này trên GitHub / GitLab, hoặc VS Code với tiện ích "Markdown Preview Mermaid Support".

## 1. Toàn cảnh

```mermaid
flowchart TD
    Q([Người dùng hỏi]) --> R

    R["① Router — AI<br/>phân loại câu hỏi,<br/>viết lại câu nối tiếp cho đủ nghĩa"]
    R -->|"câu chào · quy chế · ngoài phạm vi"| FAQ
    R -->|"câu hỏi số liệu"| K

    FAQ{"② FAQ<br/>có câu soạn sẵn?"}
    FAQ -->|trúng| A_FAQ([Trả câu soạn sẵn])
    FAQ -->|trượt| A_KB([Trả lời từ Quy định chữ])

    K["③ Tìm Quy định chữ liên quan<br/><i>chỉ dùng khi viết câu trả lời</i>"] --> PICK

    PICK["④ Chọn chủ đề — AI<br/>đọc thẻ mô tả 6 chủ đề"]
    PICK -->|"không chủ đề nào có"| NO([Chưa trả lời được —<br/>gợi ý các chủ đề hiện có])
    PICK --> EX

    EX{"Trùng nguyên văn<br/>câu mẫu đã duyệt?"}
    EX -->|có| DONE
    EX -->|không| SLIP

    SLIP["⑤ Lập phiếu — AI<br/>chỉ dùng trường / chỉ tiêu của chủ đề"]
    SLIP -->|"câu mơ hồ"| ASK([Hỏi lại người dùng<br/>kèm nút chọn])
    SLIP -->|"thứ chủ đề không có"| NO
    SLIP --> CHECK

    CHECK{"⑥ Kiểm phiếu — code<br/>theo định nghĩa đã khai"}
    CHECK -->|"sai → gửi lỗi,<br/>AI lập lại 1 lần"| SLIP
    CHECK -->|"đúng (hoặc đã sửa 1 lần)"| DONE

    DONE["⑦ Hoàn thiện phiếu — code<br/>dịch thời gian · áp phạm vi mặc định"] --> ENG

    ENG["⑧ Engine — viết SQL từ phiếu<br/><i>cùng bộ máy với trang Khám phá</i>"] --> EXP
    EXP{"⑨ Kiểm cú pháp<br/>(EXPLAIN)"}
    EXP -->|lỗi| ERR([Báo: bộ máy chưa chạy được phiếu này])
    EXP -->|được| RUN

    RUN["⑩ Chạy SQL trên ClickHouse<br/><i>0 dòng cũng là câu trả lời</i>"] --> ANS
    ANS["⑪ Biểu đồ + ⑫ Viết câu trả lời — AI"] --> OUT([Câu trả lời + popup<br/>'Vì sao ra kết quả này?'<br/>+ nút 'Mở trong Khám phá'])

    classDef ai fill:#eff8ff,stroke:#175cd3,color:#1f2329;
    classDef code fill:#f9fafb,stroke:#98a2b3,color:#1f2329;
    classDef end1 fill:#ecfdf3,stroke:#067647,color:#1f2329;
    classDef stop fill:#fffaeb,stroke:#b54708,color:#1f2329;
    class R,PICK,SLIP,ANS ai;
    class K,DONE,ENG,EXP,RUN,CHECK,EX,FAQ code;
    class OUT,A_FAQ,A_KB end1;
    class NO,ASK,ERR stop;
```

**Chú thích màu:** xanh dương = bước AI làm · xám = bước code làm · xanh lá = trả lời · vàng = dừng sớm (hỏi lại,
không trả lời được, lỗi).

**Một câu thông thường gọi AI 4 lần** (① router, ④ chọn chủ đề, ⑤ lập phiếu, ⑫ viết câu trả lời), thêm 1 lần nếu phiếu
sai phải lập lại — khoảng 150 đ / câu.

## 2. Bước ⑤ — AI đọc gì khi lập phiếu

```mermaid
flowchart LR
    subgraph IN["AI đọc"]
        direction TB
        G["Hướng dẫn cho AI<br/>của chủ đề"]
        M["Trường · chỉ tiêu · quy tắc<br/>(mô tả, giá trị, cách gọi)"]
        D["Phạm vi mặc định<br/>vd: chỉ tính đang học"]
        E["Câu mẫu gần nhất<br/>(tối đa 6)"]
        H["Gợi ý giá trị câu hỏi nhắc tới<br/>'nghiên cứu sinh' → trình độ = 9"]
        P["Phiếu của câu trước<br/>(câu nối tiếp)"]
    end
    IN --> AI["AI lập phiếu"]
    AI --> OUT
    subgraph OUT["Phiếu"]
        direction TB
        o1["Chỉ tiêu: con số cần tính"]
        o2["Chia theo: nhóm"]
        o3["Lọc: điều kiện"]
        o4["Thời gian: 'năm nay', 'kỳ trước', theo từng kỳ…"]
        o5["Phép tính: % trên tổng, so với kỳ trước"]
        o6["Xếp hạng: nhiều / ít nhất, top N"]
        o7["Phạm vi: toàn bộ (bỏ mặc định)"]
    end
```

Ví dụ — *"Có bao nhiêu nghiên cứu sinh đang theo học?"*

| Ô của phiếu | AI ghi |
|---|---|
| Chỉ tiêu | Số sinh viên đang học |
| Lọc | Trình độ = 9 (nghiên cứu sinh) |
| → Engine viết | `SELECT count() FROM SinhVien … WHERE trangThaiHoc = 'Đang học' AND maTrinhDo = '9'` |
| → Kết quả | 54 |

## 3. Bước ⑥ — Kiểm phiếu (code, không đoán theo chữ)

| Kiểm | Sai thì |
|---|---|
| Giá trị có thật trong cột; cách gọi đã khai đổi ra giá trị thật | gửi lỗi cho AI |
| Nối bảng không làm đếm trùng | gửi lỗi cho AI |
| Không mâu thuẫn điều kiện "luôn lọc" của chỉ tiêu (vd "tỉ lệ nữ" mà lọc thêm nữ) | gửi lỗi cho AI |
| Phép tính đủ thông tin; cụm thời gian dịch được; cột ngày ghi đúng ô | gửi lỗi cho AI |
| Phiếu không trống; AI khai "không có" mà chủ đề có trường khớp | gửi lỗi cho AI |

Sau **một** lượt sửa vẫn sai → bỏ phần sai và ghi vào **"Cần lưu ý"** của câu trả lời. Code không tự thêm / đổi gì
thay AI.

## 4. Người quản trị chỉnh ở đâu

```mermaid
flowchart LR
    subgraph UI1["Quy định nghiệp vụ › Chủ đề"]
        a1["Hướng dẫn cho AI"]
        a2["Thành phần cho AI<br/>(thước độ nặng + Gợi ý gọn)"]
        a3["Câu hỏi mẫu"]
        a4["Điều kiện mặc định"]
        a5["Hỏi thử"]
    end
    subgraph UI2["Semantic Layer"]
        b1["Mô tả trường"]
        b2["Cách gọi giá trị"]
        b3["Chỉ tiêu"]
        b4["Quy tắc có điều kiện"]
    end
    UI1 --> S5["Bước ⑤<br/>AI lập phiếu"]
    UI2 --> S5
    a5 -. "thử ngay sau khi sửa" .-> S5
```

| Chatbot hiểu sai vì… | Sửa ở |
|---|---|
| Không biết nghĩa một trường / giá trị | Semantic Layer › mô tả trường, cách gọi giá trị |
| Chọn nhầm chỉ tiêu | Semantic Layer › mô tả chỉ tiêu; hoặc thêm câu mẫu |
| Quy ước chung của chủ đề | Chủ đề › Hướng dẫn cho AI |
| Loại câu hay hỏi vẫn lập sai | Chủ đề › Hỏi thử → Lưu thành câu mẫu, sửa phiếu |
| Bỏ sót điều kiện vì chủ đề quá nhiều trường | Chủ đề › Thành phần cho AI › Gợi ý gọn |

## 5. Hiện trạng nội dung (15/11/2026)

| Chủ đề | Trường cho AI | Câu mẫu | Hướng dẫn |
|---|---|---|---|
| Hồ sơ sinh viên | 44 | 7 | có |
| Điểm học phần | 32 | 5 | có |
| Kết quả học tập tích luỹ | 26 | 5 | có |
| Kết quả học tập theo học kỳ | 34 | 4 | có |
| Lớp hành chính | 18 | 4 | có |
| Danh mục đào tạo | 33 | 4 | có |

## 6. Ngoại lệ và công tắc

- **Domain chưa có chủ đề** (hiện là `tcns`): chạy luồng cũ — AI tự chọn bảng và viết SQL.
- Công tắc trong `config.py` (đổi bằng biến môi trường):

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `SEMANTIC_PLANNER` | `view` | `view` = luồng chủ đề ở trên; `dictionary` = luồng cũ |
| `SEMANTIC_VIEW_FALLBACK` | `false` | `true` = không lập được phiếu thì rơi về luồng cũ (AI viết SQL) |
| `SEMANTIC_EVIDENCE_CHECK` | `false` | `true` = bật thêm các lớp kiểm bằng so chữ (của mình, Looker / Cube không có) |
| `SEMANTIC_PLANNER_KNOWLEDGE` | `false` | `true` = đưa 5 quy định chữ tìm theo độ giống vào bước lập phiếu |
| `SEMANTIC_PII_PROTECTION` | `false` | `true` = che thông tin cá nhân (chưa bật) |

## 7. File code chính

| Bước | File |
|---|---|
| Thứ tự các bước | `graph/builder.py` |
| ① Router | `agents/router_agent.py` |
| ④–⑦ Chọn chủ đề, lập + kiểm + hoàn thiện phiếu | `agents/view_planner.py`, `agents/plan_evidence.py`, `prompts/schema_select.py` |
| Khung chủ đề AI đọc, độ nặng | `semantic/views.py` |
| Dịch thời gian | `semantic/timeframe.py`, `agents/schema_agent.py` (`_apply_timeframe`) |
| ⑧ Engine | `semantic/engine.py`, `semantic/compile.py` |
| ⑨–⑩ Kiểm, chạy | `agents/compile_agent.py`, `agents/sql_check_agent.py`, `agents/executor_agent.py`, `agents/data_check_agent.py` |
| ⑫ Viết câu trả lời | `agents/answer_agent.py` |
| API chủ đề, câu mẫu, Hỏi thử | `api/routers/subject_areas.py` |
