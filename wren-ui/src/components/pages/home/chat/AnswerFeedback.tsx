import { useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import LikeOutlined from '@ant-design/icons/LikeOutlined';
import LikeFilled from '@ant-design/icons/LikeFilled';
import DislikeOutlined from '@ant-design/icons/DislikeOutlined';
import DislikeFilled from '@ant-design/icons/DislikeFilled';
import { T } from '@/components/pages/explore/theme';
import type { ChatMessage } from './AnswerBlock';

// Vòng phản hồi kiểu Cortex Analyst: 👍 / 👎 nằm cuối hàng hành động, chữ xám — không tranh chỗ với câu trả lời.
// 👎 mở ngay dưới hàng một khung "Sai ở đâu?" (chọn nhanh + ghi thêm, đều không bắt buộc). Gửi về /api/v1/feedback
// kèm câu hỏi, câu trả lời, SQL, vài dòng kết quả và phần giải thích — quản trị viên xem ở Quy định nghiệp vụ ›
// Câu hỏi cần xem. Đã bấm thì nhớ trong trình duyệt theo mã câu trả lời.
const REASONS: [string, string][] = [
  ['understand', 'Hiểu sai câu hỏi'],
  ['filter', 'Lọc / thời gian sai'],
  ['number', 'Số liệu sai'],
  ['missing', 'Thiếu thông tin'],
];

const Thumbs = styled.span`
  display: inline-flex;
  align-items: center;
  gap: 2px;
  .q {
    margin-right: 4px;
  }
  button {
    appearance: none;
    display: inline-grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: ${T.text3};
    font-size: 14px;
    cursor: pointer;
    transition:
      background 0.12s ${T.ease},
      color 0.12s ${T.ease};
  }
  button:hover:not(:disabled) {
    background: ${T.hover};
    color: ${T.text};
  }
  button:active:not(:disabled) {
    transform: scale(0.94);
  }
  button[aria-pressed='true'] {
    color: ${T.text};
  }
  button.down[aria-pressed='true'] {
    color: ${T.brand};
  }
  button:disabled {
    cursor: default;
  }
  button:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 1px;
  }
  .done {
    margin-left: 6px;
    color: ${T.text3};
  }
`;

const Box = styled.div`
  flex: 1 0 100%;
  margin-top: 8px;
  padding: 14px 16px;
  border-radius: 12px;
  background: ${T.panel};
  box-shadow:
    0 0 0 1px ${T.line},
    0 1px 2px rgba(32, 33, 36, 0.04);
  color: ${T.text};
  .h {
    font-size: 13px;
    font-weight: 600;
  }
  .sub {
    margin-top: 2px;
    font-size: 12.5px;
    color: ${T.text3};
  }
  .opts {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 10px;
  }
  .opt {
    appearance: none;
    height: 30px;
    padding: 0 12px;
    border-radius: 999px;
    border: 1px solid ${T.line};
    background: #fff;
    font: inherit;
    font-size: 13px;
    color: ${T.text2};
    cursor: pointer;
    transition:
      border-color 0.12s ${T.ease},
      background 0.12s ${T.ease},
      color 0.12s ${T.ease};
  }
  .opt:hover {
    border-color: #c4c7c5;
    color: ${T.text};
  }
  .opt[aria-pressed='true'] {
    border-color: ${T.brand};
    background: #fdf0ef;
    color: ${T.brand};
    font-weight: 500;
  }
  .opt:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 2px;
  }
  textarea {
    display: block;
    width: 100%;
    min-height: 64px;
    margin-top: 10px;
    padding: 8px 10px;
    border: 1px solid ${T.line};
    border-radius: 8px;
    background: #fbfbfc;
    font: inherit;
    font-size: 13.5px;
    line-height: 1.5;
    color: ${T.text};
    resize: vertical;
  }
  textarea:focus {
    outline: none;
    border-color: #9aa0a6;
    background: #fff;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 10px;
  }
  .err {
    margin-right: auto;
    font-size: 12.5px;
    color: ${T.brand};
  }
  .btn {
    appearance: none;
    height: 32px;
    padding: 0 14px;
    border-radius: 8px;
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    border: 1px solid transparent;
    background: none;
    color: ${T.text2};
  }
  .btn:hover:not(:disabled) {
    background: ${T.hover};
    color: ${T.text};
  }
  .btn.primary {
    background: ${T.brand};
    color: #fff;
  }
  .btn.primary:hover:not(:disabled) {
    background: ${T.brandHover};
  }
  .btn:disabled {
    opacity: 0.6;
    cursor: default;
  }
  .btn:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 2px;
  }
`;

const key = (id?: string) => (id ? `chat_feedback:${id}` : null);
const remembered = (id?: string): 'up' | 'down' | null => {
  const k = key(id);
  if (!k) return null;
  try {
    const v = window.localStorage.getItem(k);
    return v === 'up' || v === 'down' ? v : null;
  } catch {
    return null;
  }
};

interface Props {
  msg: ChatMessage;
  question?: string;
}

export function useAnswerFeedback({ msg, question }: Props) {
  const [rating, setRating] = useState<'up' | 'down' | null>(null);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => setRating(remembered(msg.answer_id)), [msg.answer_id]);

  const send = async (r: 'up' | 'down', reasons: string[] = [], comment = '') => {
    setSending(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          answer_id: msg.answer_id,
          domain: msg.explanation?.domain,
          question: question || '(không rõ câu hỏi)',
          answer: msg.content,
          sql: msg.sql,
          data: (msg.data || []).slice(0, 20),
          explanation: msg.explanation,
          rating: r,
          reasons,
          comment: comment || null,
        }),
      });
      if (!res.ok) throw new Error(`Lỗi ${res.status}`);
      setRating(r);
      setOpen(false);
      const k = key(msg.answer_id);
      if (k) {
        try {
          window.localStorage.setItem(k, r);
        } catch {
          /* trình duyệt chặn lưu — chỉ mất phần nhớ đã bấm */
        }
      }
    } catch (e) {
      setError('Chưa gửi được, thử lại sau.');
    } finally {
      setSending(false);
    }
  };

  const thumbs = (
    <Thumbs aria-label="Đánh giá câu trả lời">
      <button
        type="button"
        aria-pressed={rating === 'up'}
        disabled={sending || rating === 'up'}
        onClick={() => send('up')}
        title="Câu trả lời đúng"
        aria-label="Câu trả lời đúng"
      >
        {rating === 'up' ? <LikeFilled /> : <LikeOutlined />}
      </button>
      <button
        type="button"
        className="down"
        aria-pressed={rating === 'down' || open}
        aria-expanded={open}
        disabled={sending}
        onClick={() => {
          setOpen((v) => !v);
          setError(null);
          setTimeout(() => noteRef.current?.focus(), 0);
        }}
        title="Câu trả lời sai"
        aria-label="Câu trả lời sai"
      >
        {rating === 'down' ? <DislikeFilled /> : <DislikeOutlined />}
      </button>
      {rating && !open && (
        <span className="done" role="status">
          {rating === 'up' ? 'Cảm ơn bạn' : 'Đã ghi nhận — sẽ được xem lại'}
        </span>
      )}
    </Thumbs>
  );

  const panel = open ? (
    <Box role="group" aria-label="Báo câu trả lời sai">
      <div className="h">Sai ở đâu?</div>
      <div className="sub">
        Chọn nếu biết, không bắt buộc. Bấm “Vì sao ra kết quả này?” để xem
        chatbot đã hiểu câu hỏi thành gì.
      </div>
      <div className="opts">
        {REASONS.map(([k, label]) => (
          <button
            key={k}
            type="button"
            className="opt"
            aria-pressed={picked.includes(k)}
            onClick={() =>
              setPicked((p) =>
                p.includes(k) ? p.filter((x) => x !== k) : [...p, k],
              )
            }
          >
            {label}
          </button>
        ))}
      </div>
      <textarea
        ref={noteRef}
        value={note}
        maxLength={2000}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Ghi thêm, ví dụ: “năm học này phải là 2025–2026”"
        aria-label="Ghi thêm"
      />
      <div className="row">
        {error && <span className="err">{error}</span>}
        <button type="button" className="btn" onClick={() => setOpen(false)}>
          Huỷ
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={sending}
          onClick={() => send('down', picked, note.trim())}
        >
          {sending ? 'Đang gửi…' : 'Gửi'}
        </button>
      </div>
    </Box>
  ) : null;

  return { thumbs, panel };
}
