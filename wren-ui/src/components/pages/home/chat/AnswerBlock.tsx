import { useState } from 'react';
import styled from 'styled-components';
import { message as toast } from 'antd';
import CopyOutlined from '@ant-design/icons/CopyOutlined';
import CheckOutlined from '@ant-design/icons/CheckOutlined';
import CodeOutlined from '@ant-design/icons/CodeOutlined';
import ClockCircleOutlined from '@ant-design/icons/ClockCircleOutlined';
import WarningOutlined from '@ant-design/icons/WarningOutlined';
import ArrowRightOutlined from '@ant-design/icons/ArrowRightOutlined';
import ChatChartAnswer from '@/components/chart/ChatChartAnswer';
import AnswerExplanation, {
  Explanation,
} from '@/components/chat/AnswerExplanation';
import { KIND, T } from '@/components/pages/explore/theme';
import RichText from './RichText';
import { useAnswerFeedback } from './AnswerFeedback';

// Một câu trả lời của chatbot. Thứ tự đọc: câu trả lời → "phiếu" (chatbot đã hiểu câu hỏi thành chỉ tiêu / phân nhóm
// / bộ lọc nào — cùng màu loại trường với trang Khám phá) → số liệu (một con số thì hiện to, nhiều dòng thì bảng /
// biểu đồ) → hành động (vì sao, mở trong Khám phá, SQL) → câu hỏi tiếp.
export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  sql?: string;
  data?: Record<string, any>[];
  chart_config?: any;
  recommend_questions?: string[];
  execution_time_ms?: number;
  slowest_node?: string;
  explanation?: Explanation | null;
  plan_ref?: any;
  error?: boolean;
  id?: string;
  answer_id?: string; // mã câu trả lời từ /chat — gửi kèm khi bấm 👍 / 👎
}

const Wrap = styled.div`
  min-width: 0;
  .err {
    display: flex;
    gap: 10px;
    align-items: flex-start;
    padding: 10px 12px;
    border-radius: 10px;
    background: #fef3f2;
    border: 1px solid #fecdca;
    color: #912018;
    font-size: 14px;
    line-height: 1.55;
  }
  .err .anticon {
    margin-top: 4px;
  }
`;

// Phiếu: một dòng chữ nhạt nói chatbot đã hiểu câu hỏi thành gì — tên chỉ tiêu tô màu đo lường, phân nhóm tô màu phân
// nhóm (cùng màu với trang Khám phá), còn lại là chữ xám. Không dùng chip để câu trả lời vẫn là thứ nổi nhất.
const Slip = styled.p`
  margin: 10px 0 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: ${T.text3};
  .m {
    color: ${KIND.measure.fg};
    font-weight: 500;
  }
  .d {
    color: ${KIND.dimension.fg};
    font-weight: 500;
  }
  .t {
    color: ${KIND.time.fg};
    font-weight: 500;
  }
  .f {
    color: ${T.text2};
    font-weight: 500;
  }
  .sep {
    margin: 0 6px;
    color: #c4c7c5;
  }
`;

const Hero = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 14px;
  .fig {
    min-width: 180px;
    padding: 14px 18px;
    border-radius: 12px;
    background: ${T.panel};
    box-shadow:
      0 0 0 1px ${T.line},
      0 1px 2px rgba(32, 33, 36, 0.04);
  }
  .fig .l {
    font-size: 12px;
    font-weight: 500;
    color: ${T.text2};
  }
  .fig .v {
    margin-top: 2px;
    font-size: 32px;
    font-weight: 600;
    line-height: 1.15;
    letter-spacing: -0.02em;
    color: ${T.text};
    font-variant-numeric: tabular-nums;
  }
`;

const Actions = styled.div`
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 16px;
  margin-top: 12px;
  font-size: 12.5px;
  color: ${T.text3};
  .ant-btn-link {
    color: ${T.text2};
    font-size: 12.5px !important;
  }
  .ant-btn-link:hover,
  .ant-btn-link:focus {
    color: ${T.text};
  }
  .act {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: ${T.text2};
    cursor: pointer;
  }
  .act:hover {
    color: ${T.text};
  }
  .act[aria-expanded='true'] {
    color: ${T.text};
    font-weight: 500;
  }
  .act:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 2px;
    border-radius: 4px;
  }
  .time {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    margin-left: auto;
    font-variant-numeric: tabular-nums;
  }
`;

const Sql = styled.pre`
  position: relative;
  margin: 10px 0 0;
  padding: 12px 44px 12px 14px;
  border-radius: 10px;
  background: #f8f9fa;
  box-shadow: inset 0 0 0 1px ${T.lineSoft};
  font-family: ${T.mono};
  font-size: 12.5px;
  line-height: 1.6;
  color: ${T.text};
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 320px;
  overflow: auto;
  .cp {
    position: absolute;
    top: 8px;
    right: 8px;
    appearance: none;
    display: inline-grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border: 0;
    border-radius: 6px;
    background: ${T.panel};
    box-shadow: 0 0 0 1px ${T.line};
    color: ${T.text2};
    cursor: pointer;
  }
  .cp:hover {
    color: ${T.text};
  }
`;

const Next = styled.div`
  margin-top: 16px;
  .h {
    font-size: 12px;
    font-weight: 500;
    color: ${T.text3};
    margin-bottom: 6px;
  }
  .list {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
  }
  button {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    max-width: 100%;
    padding: 6px 10px 6px 8px;
    border: 0;
    border-radius: 8px;
    background: none;
    font: inherit;
    font-size: 13.5px;
    text-align: left;
    color: ${T.text};
    cursor: pointer;
    transition: background 0.12s ${T.ease};
  }
  button .anticon {
    font-size: 11px;
    color: ${T.text3};
    transition: transform 0.15s ${T.ease};
  }
  button:hover:not(:disabled) {
    background: ${T.hover};
  }
  button:hover:not(:disabled) .anticon {
    transform: translateX(2px);
    color: ${T.brand};
  }
  button:disabled {
    color: ${T.text3};
    cursor: default;
  }
  button:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: -2px;
  }
`;

const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const num = (v: number) =>
  Number.isInteger(v) && v >= 1900 && v <= 2100
    ? String(v)
    : v.toLocaleString('vi-VN', { maximumFractionDigits: 2 });
const seconds = (ms: number) =>
  `${(ms / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} giây`;

const OPS: Record<string, string> = {
  '=': '',
  '!=': '≠ ',
  '>': '> ',
  '>=': '≥ ',
  '<': '< ',
  '<=': '≤ ',
  IN: '',
  'NOT IN': 'không phải ',
};

interface Props {
  msg: ChatMessage;
  busy: boolean;
  onAsk: (q: string) => void;
  question?: string; // câu người dùng hỏi — gửi kèm phản hồi
}

export default function AnswerBlock({ msg, busy, onAsk, question }: Props) {
  const [showSql, setShowSql] = useState(false);
  const [copied, setCopied] = useState(false);
  const feedback = useAnswerFeedback({ msg, question });
  const e = msg.explanation;
  const s = e?.summary;
  const plan = e?.plan;
  const failed = msg.error || /^❌/.test(msg.content || '');
  const data = msg.data || [];

  // Tên cột dễ đọc: cột chỉ tiêu mang tên chỉ tiêu (so_sinh_vien → "Số sinh viên đang học").
  const labels: Record<string, string> = {};
  [plan?.metric, ...(plan?.extra_metrics || [])].forEach((m) => {
    if (m?.name) labels[m.name] = m.label;
  });

  // Cột phân nhóm lấy tên theo thứ tự phân nhóm của phiếu ("Trình độ đào tạo › Tên trình độ" → "Tên trình độ").
  const dimCols = (data.length ? Object.keys(data[0]) : []).filter(
    (c) => !labels[c],
  );
  if (s?.group_by?.length && dimCols.length === s.group_by.length)
    dimCols.forEach((c, i) => {
      labels[c] = s.group_by[i].split('›').pop()?.trim() || c;
    });

  // Một dòng, các cột đều là số → hiện thành ô số to thay vì biểu đồ một cột.
  const cols = data.length ? Object.keys(data[0]) : [];
  const figures =
    data.length === 1 &&
    cols.length <= 4 &&
    cols.every((c) => isNum(data[0][c]))
      ? cols
      : null;

  const parts: React.ReactNode[] = [];
  if (s) {
    if (s.view_label) parts.push(<span key="v">{s.view_label}</span>);
    [s.metric, ...(s.extra_metrics || [])].filter(Boolean).forEach((m, i) =>
      parts.push(
        <span key={`m${i}`} className="m" title="Chỉ tiêu">
          {m.label}
        </span>,
      ),
    );
    const dims = (s.group_by || []).map((g) => g.split('›').pop()?.trim() || g);
    if (dims.length)
      parts.push(
        <span key="d">
          theo{' '}
          {dims.map((d, i) => (
            <span key={d}>
              {i > 0 && ', '}
              <span className="d">{d}</span>
            </span>
          ))}
        </span>,
      );
    (s.values || [])
      .filter((v) => v.source !== 'default')
      .forEach((v, i) =>
        parts.push(
          <span
            key={`f${i}`}
            className={v.source === 'time' ? 't' : 'f'}
            title={`${v.column} ${v.op || '='} ${v.value}${v.phrase ? ` — từ “${v.phrase}”` : ''}`}
          >
            {OPS[v.op || '='] ?? `${v.op} `}
            {v.value}
          </span>,
        ),
      );
    const defaults = [
      ...(s.metric?.defaults || []).map((d) => d.label),
      ...(s.values || [])
        .filter((v) => v.source === 'default')
        .map((v) => v.phrase || v.value),
    ];
    if (defaults.length)
      parts.push(
        <span
          key="def"
          title="Điều kiện mặc định — câu hỏi không nói nhưng chỉ tiêu luôn áp"
        >
          {defaults.join(', ')} (mặc định)
        </span>,
      );
  }
  const slip = parts.length > 1 && (
    <Slip aria-label="Chatbot hiểu câu hỏi thành">
      {parts.map((p, i) => (
        <span key={i}>
          {i > 0 && <span className="sep">·</span>}
          {p}
        </span>
      ))}
    </Slip>
  );

  const total = s?.total_ms;
  const copySql = () => {
    if (!msg.sql) return;
    navigator.clipboard.writeText(msg.sql).then(() => {
      setCopied(true);
      toast.success('Đã chép SQL');
      setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <Wrap>
      {failed ? (
        <div className="err" role="alert">
          <WarningOutlined />
          <span>
            {(msg.content || '').replace(/^❌\s*(Error:)?\s*/, '') ||
              'Không gửi được câu hỏi.'}
          </span>
        </div>
      ) : (
        <RichText text={msg.content} />
      )}

      {slip}

      {figures ? (
        <Hero>
          {figures.map((c) => (
            <div key={c} className="fig">
              <div className="l">{labels[c] || s?.metric?.label || c}</div>
              <div className="v">{num(data[0][c])}</div>
            </div>
          ))}
        </Hero>
      ) : (
        data.length > 0 && (
          <ChatChartAnswer
            chartConfig={msg.chart_config || {}}
            data={data}
            labels={labels}
          />
        )
      )}

      {(e || msg.sql || !failed) && (
        <Actions>
          {(e || msg.sql) && (
            <AnswerExplanation explanation={e} sql={msg.sql} />
          )}
          {msg.sql && (
            <button
              type="button"
              className="act"
              aria-expanded={showSql}
              onClick={() => setShowSql((v) => !v)}
            >
              <CodeOutlined /> SQL
            </button>
          )}
          <span className="time">
            {typeof total === 'number' && total > 0 && (
              <span title="Thời gian xử lý câu hỏi">
                <ClockCircleOutlined /> {seconds(total)}
              </span>
            )}
            {!failed && feedback.thumbs}
          </span>
          {feedback.panel}
        </Actions>
      )}
      {showSql && msg.sql && (
        <Sql>
          {msg.sql}
          <button
            type="button"
            className="cp"
            onClick={copySql}
            aria-label="Chép SQL"
            title="Chép SQL"
          >
            {copied ? <CheckOutlined /> : <CopyOutlined />}
          </button>
        </Sql>
      )}

      {!!msg.recommend_questions?.length && (
        <Next>
          <div className="h">Hỏi tiếp</div>
          <div className="list">
            {msg.recommend_questions.map((q) => (
              <button
                key={q}
                type="button"
                disabled={busy}
                onClick={() => onAsk(q)}
              >
                <ArrowRightOutlined />
                {q}
              </button>
            ))}
          </div>
        </Next>
      )}
    </Wrap>
  );
}
