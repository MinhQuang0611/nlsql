import { Fragment, useEffect, useMemo, useState } from 'react';
import styled from 'styled-components';
import { Input, Spin, message } from 'antd';
import ThunderboltOutlined from '@ant-design/icons/ThunderboltOutlined';
import SaveOutlined from '@ant-design/icons/SaveOutlined';
import WarningOutlined from '@ant-design/icons/WarningOutlined';
import { Btn, Callout, Chip, Chips, K, api } from './ui';
import { MemberTable, Segment } from './ViewMembers';
import { Preview, PreviewView, ViewQuery } from './ViewExamples';

// Hỏi thử trong một chủ đề — như "Test" của Looker Conversational Analytics / thử câu hỏi trên semantic model của Cortex:
// người khai gõ câu hỏi như người dùng chat, hệ thống lập phiếu bằng đúng luồng chatbot (quy định nghiệp vụ liên quan,
// câu mẫu đã duyệt, gợi ý giá trị) và chạy ra số. Điểm nhìn chính là "AI hiểu là…" — phiếu viết thành chữ — để thấy
// ngay sai ở đâu; sai thì sửa mô tả / thành phần, hoặc lưu thành câu mẫu rồi sửa phiếu. API /subject-areas/{id}/try.
interface TryResult {
  query?: ViewQuery;
  preview?: Preview;
  notes?: string[];
  knowledge?: string[];
  example_id?: number | null;
  reason?: string | null;
  clarification?: string;
  options?: string[];
  unanswerable?: string;
}

const OP: Record<string, string> = {
  '=': '=',
  '!=': '≠',
  '>': '>',
  '>=': '≥',
  '<': '<',
  '<=': '≤',
  contains: 'chứa',
};
const GRAIN: Record<string, string> = {
  day: 'ngày',
  week: 'tuần',
  month: 'tháng',
  quarter: 'quý',
  year: 'năm',
};
const show = (v: unknown) => (Array.isArray(v) ? v.join(', ') : String(v));

const Wrap = styled.div`
  display: grid;
  gap: 16px;
  .ask {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 8px;
  }
  .ask .ant-input {
    height: 40px;
    font-size: 14.5px;
  }
  .ask button {
    height: 40px;
  }
  .help {
    margin-top: 6px;
    font-size: 12.5px;
    color: ${K.muted};
  }
  .recent {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    margin-top: 10px;
    font-size: 12px;
    color: ${K.faint};
  }
  .recent button {
    cursor: pointer;
  }
  .loading {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 18px;
    border: 1px dashed ${K.line};
    border-radius: 12px;
    font-size: 13.5px;
    color: ${K.muted};
  }
`;

// Thẻ kết quả: đầu thẻ là câu hỏi + "AI hiểu là" (phiếu thành chữ, cột nhãn hẹp bên trái như form đọc của Looker), rồi
// những gì hệ thống tự áp, cần lưu ý, quy định đã đọc, bảng kết quả, và hành động.
const Card = styled.article`
  background: #fff;
  border: 1px solid ${K.line};
  border-radius: 12px;
  overflow: hidden;
  > header {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    padding: 16px 18px 6px;
  }
  > header .q {
    flex: 1;
    min-width: 0;
    font-size: 15px;
    font-weight: 600;
    letter-spacing: -0.005em;
    line-height: 1.4;
    color: ${K.ink};
  }
  .eyebrow {
    display: block;
    margin-bottom: 2px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: ${K.faint};
  }
  .body {
    display: grid;
    gap: 14px;
    padding: 6px 18px 16px;
  }
  dl {
    display: grid;
    grid-template-columns: 96px minmax(0, 1fr);
    gap: 8px 14px;
    margin: 0;
    padding: 12px 14px;
    border-radius: 10px;
    background: ${K.alt};
  }
  dt {
    padding-top: 3px;
    font-size: 12px;
    font-weight: 500;
    color: ${K.muted};
  }
  dd {
    margin: 0;
    min-width: 0;
    font-size: 13.5px;
    color: ${K.ink};
  }
  .applied {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    font-size: 12px;
    color: ${K.muted};
  }
  .read {
    font-size: 12px;
    line-height: 1.5;
    color: ${K.faint};
  }
  .read b {
    font-weight: 500;
    color: ${K.muted};
  }
  > footer {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    padding: 12px 18px;
    border-top: 1px solid ${K.line};
    background: ${K.alt};
  }
  > footer .hint {
    flex: 1;
    min-width: 220px;
    font-size: 12.5px;
    line-height: 1.5;
    color: ${K.muted};
  }
  @media (max-width: 640px) {
    dl {
      grid-template-columns: minmax(0, 1fr);
      gap: 2px;
    }
    dd + dt {
      margin-top: 8px;
    }
  }
`;

interface Props {
  subjectId: number;
  byName: Record<string, MemberTable>;
  segments: Segment[];
  examples?: { id: number; question: string }[] | null;
  onSaveExample: (question: string, query: ViewQuery, preview?: Preview | null) => void;
  // hỏi ngay một câu khi mở (từ trang Câu hỏi cần xem: "Hỏi thử lại") — đổi `nonce` để hỏi lại
  initial?: { question: string; nonce: number } | null;
}

export default function SubjectTry({
  subjectId,
  byName,
  segments,
  examples,
  onSaveExample,
  initial,
}: Props) {
  const [question, setQuestion] = useState('');
  const [asked, setAsked] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<TryResult | null>(null);
  const [recent, setRecent] = useState<string[]>([]);

  const colLabel = (m: string) => {
    const [t, c] = m.split('.');
    const tl = byName[t]?.label || t;
    return `${byName[t]?.columns?.find((x) => x.name === c)?.label || c} · ${tl}`;
  };
  const col = (m: string) => colLabel(m).split(' · ')[0];
  const metrics = useMemo(
    () => Object.values(byName).flatMap((t) => t.metrics),
    [byName],
  );
  const metricLabel = (n: string) =>
    metrics.find((m) => m.name === n)?.label || n;
  const segLabel = (n: string) =>
    segments.find((s) => s.name === n)?.label || n;

  const ask = async (text = question) => {
    const q = text.trim();
    if (q.length < 3) return message.error('Nhập câu hỏi.');
    setQuestion(q);
    setAsked(q);
    setBusy(true);
    setRes(null);
    try {
      const r = await api<TryResult>(
        `/api/v1/subject-areas/${subjectId}/try`,
        { method: 'POST', body: JSON.stringify({ question: q }) },
      );
      setRes(r);
      setRecent((list) => [q, ...list.filter((x) => x !== q)].slice(0, 5));
    } catch (e) {
      message.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  // Mở từ trang Câu hỏi cần xem ("Hỏi thử lại"): hỏi ngay câu đó với khai báo hiện tại.
  useEffect(() => {
    if (initial?.question) ask(initial.question);
  }, [initial?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // Phiếu → các dòng "AI hiểu là" (bỏ dòng trống).
  const rows = (q: ViewQuery): [string, React.ReactNode][] => {
    const out: [string, React.ReactNode][] = [];
    out.push([
      'Tính',
      q.measures.length ? (
        <Chips>
          {q.measures.map((m) => (
            <Chip key={m} $tone="orange" title={m}>
              {metricLabel(m)}
            </Chip>
          ))}
        </Chips>
      ) : (
        <span style={{ color: K.muted }}>liệt kê (không tính con số)</span>
      ),
    ]);
    if (q.dimensions.length)
      out.push([
        q.measures.length ? 'Chia theo' : 'Hiện cột',
        <Chips key="d">
          {q.dimensions.map((d) => (
            <Chip key={d} $tone="blue" title={d}>
              {col(d)}
            </Chip>
          ))}
        </Chips>,
      ]);
    if (q.filters.length)
      out.push([
        'Lọc',
        <Chips key="f">
          {q.filters.map((f, i) => (
            <Chip key={i} title={`${f.member}${f.phrase ? ` · “${f.phrase}”` : ''}`}>
              {col(f.member)} {OP[f.op] || f.op} {show(f.value)}
            </Chip>
          ))}
        </Chips>,
      ]);
    const time: string[] = [
      ...(q.period_range || []),
      ...(q.period_by
        ? [`theo từng ${q.period_by === 'year' ? 'năm' : 'học kỳ'}`]
        : []),
      ...(q.time_dimension && (q.date_range || q.granularity)
        ? [
            `${col(q.time_dimension)}${q.date_range ? `: ${q.date_range}` : ''}${q.granularity ? ` · theo ${GRAIN[q.granularity] || q.granularity}` : ''}`,
          ]
        : []),
    ];
    if (time.length)
      out.push([
        'Thời gian',
        <Chips key="t">
          {time.map((x) => (
            <Chip key={x}>⏱ {x}</Chip>
          ))}
        </Chips>,
      ]);
    if (q.segment) out.push(['Quy tắc', segLabel(q.segment)]);
    if (q.calc)
      out.push([
        'Phép tính',
        q.calc === 'percent_of_total'
          ? `% trên tổng${q.calc_of ? ` (nhóm theo ${col(q.calc_of)})` : ''}`
          : 'chênh lệch so với kỳ trước',
      ]);
    if (q.order)
      out.push([
        'Xếp hạng',
        `${q.order === 'desc' ? 'nhiều nhất' : 'ít nhất'} trước${q.top_n ? ` · lấy ${q.top_n}` : ''}`,
      ]);
    if (q.all_scope_phrase)
      out.push(['Phạm vi', `toàn bộ (bỏ mặc định) — “${q.all_scope_phrase}”`]);
    return out;
  };

  return (
    <Wrap>
      <div>
        <div className="ask">
          <Input
            placeholder="Gõ câu hỏi như người dùng chat…"
            aria-label="Câu hỏi thử"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onPressEnter={() => ask()}
            disabled={busy}
          />
          <Btn
            type="button"
            $kind="primary"
            onClick={() => ask()}
            disabled={busy}
          >
            <ThunderboltOutlined /> {busy ? 'Đang hỏi…' : 'Hỏi thử'}
          </Btn>
        </div>
        <div className="help">
          Chạy đúng luồng chatbot trong chủ đề này — mỗi lần hỏi là một lượt
          gọi AI (khoảng 150 đ). Không lưu gì cho tới khi bạn bấm “Lưu thành câu
          mẫu”.
        </div>
        {(recent.length > 0 || (examples || []).length > 0) && (
          <div className="recent">
            <span>{recent.length ? 'Vừa hỏi' : 'Thử lại câu mẫu'}</span>
            {(recent.length ? recent : (examples || []).map((e) => e.question))
              .slice(0, 5)
              .map((x) => (
                <Chip
                  as="button"
                  type="button"
                  key={x}
                  onClick={() => ask(x)}
                  disabled={busy}
                >
                  {x}
                </Chip>
              ))}
          </div>
        )}
      </div>

      {busy && (
        <div className="loading" role="status">
          <Spin size="small" /> AI đang lập phiếu cho “{asked}”…
        </div>
      )}

      {res?.clarification && (
        <Callout $tone="amber">
          <WarningOutlined />
          <span>
            AI hỏi lại: {res.clarification}
            {!!res.options?.length && (
              <Chips style={{ marginTop: 8 }}>
                {res.options.map((o) => (
                  <Chip
                    as="button"
                    type="button"
                    key={o}
                    style={{ cursor: 'pointer' }}
                    onClick={() => ask(o)}
                  >
                    {o}
                  </Chip>
                ))}
              </Chips>
            )}
          </span>
        </Callout>
      )}
      {res?.unanswerable && (
        <Callout $tone="red">
          <WarningOutlined />
          <span>
            {res.unanswerable}
            <span style={{ display: 'block', marginTop: 4, color: K.muted }}>
              Nếu chủ đề có dữ liệu này: kiểm tra trường / chỉ tiêu đã có trong
              “Thành phần cho AI” và có mô tả, cách gọi rõ ràng chưa.
            </span>
          </span>
        </Callout>
      )}

      {res?.query && (
        <Card aria-label="Kết quả hỏi thử">
          <header>
            <div className="q">
              <span className="eyebrow">Câu hỏi</span>
              {asked}
            </div>
            {res.example_id && (
              <Chip $tone="green" title="Câu hỏi trùng câu mẫu đã duyệt">
                theo câu mẫu #{res.example_id}
              </Chip>
            )}
          </header>
          <div className="body">
            <div>
              <span className="eyebrow">AI hiểu là</span>
              <dl>
                {rows(res.query).map(([k, v]) => (
                  <Fragment key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </Fragment>
                ))}
              </dl>
            </div>
            {!!res.preview?.applied.length && (
              <div className="applied">
                <span>Hệ thống tự áp:</span>
                {res.preview.applied.map((a, i) => (
                  <Chip key={i} title={a.note || a.member}>
                    {a.source === 'time'
                      ? `“${a.label}” → ${col(a.member)} = ${show(a.value)}`
                      : `mặc định: ${col(a.member)} = ${show(a.value)}`}
                  </Chip>
                ))}
              </div>
            )}
            {!!res.notes?.length && (
              <Callout $tone="amber">
                <WarningOutlined />
                <span>
                  <b>Cần lưu ý</b>
                  {res.notes.map((n, i) => (
                    <span key={i} style={{ display: 'block', marginTop: 2 }}>
                      {n}
                    </span>
                  ))}
                </span>
              </Callout>
            )}
            {!!res.knowledge?.length && (
              <div className="read">
                <b>Đã đọc quy định:</b> {res.knowledge.join(' · ')}
              </div>
            )}
            {res.preview && (
              <PreviewView preview={res.preview} colLabel={colLabel} />
            )}
          </div>
          <footer>
            <span className="hint">
              Phiếu đúng thì lưu làm câu mẫu để chatbot luôn làm đúng; phiếu sai
              thì lưu rồi sửa phiếu trong khung câu mẫu.
            </span>
            <Btn
              type="button"
              $kind="primary"
              onClick={() =>
                res.query && onSaveExample(asked, res.query, res.preview)
              }
            >
              <SaveOutlined /> Lưu thành câu mẫu
            </Btn>
          </footer>
        </Card>
      )}

      {!busy && !res && (
        <Callout $tone="gray">
          <span>
            Gõ một câu người dùng hay hỏi về chủ đề này. Bạn sẽ thấy AI hiểu
            thành chỉ tiêu, cách chia, điều kiện lọc, thời gian nào — và con số
            ra sao.
          </span>
        </Callout>
      )}
    </Wrap>
  );
}
