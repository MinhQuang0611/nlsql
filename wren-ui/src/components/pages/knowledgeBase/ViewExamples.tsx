import { useCallback, useEffect, useMemo, useState } from 'react';
import styled from 'styled-components';
import { Drawer, Input, Popconfirm, Select, Spin, message } from 'antd';
// InputNumber không có trong src/import/antd.ts (alias của 'antd') — lấy thẳng từ gói.
import InputNumber from 'antd/lib/input-number';
import PlusOutlined from '@ant-design/icons/PlusOutlined';
import EditOutlined from '@ant-design/icons/EditOutlined';
import DeleteOutlined from '@ant-design/icons/DeleteOutlined';
import ThunderboltOutlined from '@ant-design/icons/ThunderboltOutlined';
import CaretRightOutlined from '@ant-design/icons/CaretRightOutlined';
import CloseOutlined from '@ant-design/icons/CloseOutlined';
import WarningOutlined from '@ant-design/icons/WarningOutlined';
import {
  Btn,
  Callout,
  Chip,
  Chips,
  Field,
  K,
  api,
  editorName,
  formatTime,
} from './ui';
import { MemberTable, Members, Segment } from './ViewMembers';

// Câu hỏi mẫu của chủ đề — như golden query của Looker / câu mẫu kèm truy vấn đúng của Cube AI. Phòng nghiệp vụ duyệt
// "câu hỏi → phiếu đúng": câu trùng thì chatbot dùng thẳng phiếu đã duyệt; câu khác thì AI được xem các câu mẫu gần nhất.
// Lập phiếu thử bằng chính luồng chatbot (một lượt AI), sửa nếu cần, chạy thử ra số rồi lưu.
// API /api/v1/subject-areas/{id}/examples (agents/view_planner.py lập phiếu, semantic/engine.py chạy thử).
type Value = string | number | (string | number)[];

interface Filter {
  member: string;
  op: string;
  value: Value;
  phrase?: string;
}

export interface ViewQuery {
  measures: string[];
  dimensions: string[];
  filters: Filter[];
  segment: string | null;
  segment_mode?: 'count' | 'entity' | null;
  order: 'asc' | 'desc' | null;
  top_n: number | null;
  // các ô AI ghi khi lập phiếu (agents/view_planner.py) — giữ nguyên khi lưu câu mẫu
  period_range?: string[] | null;
  period_by?: 'year' | 'semester' | null;
  time_dimension?: string | null;
  date_range?: string | null;
  granularity?: string | null;
  calc?: 'percent_of_total' | 'change_vs_previous' | null;
  calc_of?: string | null;
  all_scope_phrase?: string | null;
}

interface Example {
  id: number;
  question: string;
  query: ViewQuery;
  note?: string | null;
  updated_by?: string | null;
  updated_at?: string;
}

export interface Preview {
  sql: string | null;
  columns: string[];
  rows: (string | number | boolean | null)[][];
  applied: {
    label: string;
    member: string;
    value: Value;
    source: 'default' | 'time';
    note?: string | null;
  }[];
  note: string | null;
}

const OPS = [
  { value: '=', label: 'là' },
  { value: '!=', label: 'không là' },
  { value: '>', label: 'lớn hơn' },
  { value: '>=', label: 'từ' },
  { value: '<', label: 'nhỏ hơn' },
  { value: '<=', label: 'đến' },
  { value: 'contains', label: 'có chứa' },
];
const OP_SIGN: Record<string, string> = {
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

const emptyQuery = (): ViewQuery => ({
  measures: [],
  dimensions: [],
  filters: [],
  segment: null,
  order: null,
  top_n: null,
});

const show = (v: Value) => (Array.isArray(v) ? v.join(', ') : String(v));

/** "7480201, 7480202" → ['7480201', '7480202']; "3.2" → 3.2 — số giữ kiểu số để phép so lớn / nhỏ đúng. */
const parse = (text: string): Value => {
  const parts = text
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => (/^-?\d+(\.\d+)?$/.test(x) && !/^0\d/.test(x) ? Number(x) : x));
  return parts.length === 1 ? parts[0] : parts;
};

const List = styled.div`
  display: grid;
  gap: 8px;
  .ex {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 12px;
    align-items: start;
    padding: 12px 14px;
    border: 1px solid ${K.line};
    border-radius: 10px;
    background: #fff;
  }
  .q {
    font-size: 14px;
    font-weight: 600;
    color: ${K.ink};
    line-height: 1.45;
  }
  .meta {
    margin-top: 6px;
    font-size: 12px;
    color: ${K.faint};
  }
  .acts {
    display: flex;
    gap: 4px;
  }
  .empty {
    padding: 18px;
    border: 1px dashed #d0d5dd;
    border-radius: 10px;
    text-align: center;
    font-size: 13.5px;
    color: ${K.muted};
  }
`;

const Editor = styled.div`
  display: grid;
  gap: 18px;
  .step {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: ${K.muted};
  }
  .step b {
    display: inline-grid;
    place-items: center;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: #f2f4f7;
    color: ${K.ink2};
    font-size: 11px;
    letter-spacing: 0;
  }
  .ask {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 8px;
  }
  .grid2 {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 14px;
  }
  .frow {
    display: grid;
    grid-template-columns: minmax(0, 1.4fr) 112px minmax(0, 1fr) 32px;
    gap: 6px;
    align-items: center;
  }
  .frow + .frow {
    margin-top: 6px;
  }
  .x {
    appearance: none;
    width: 32px;
    height: 32px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: ${K.faint};
    cursor: pointer;
  }
  .x:hover {
    color: ${K.ink};
    background: #f2f4f7;
  }
`;

/** Kết quả chạy thử một phiếu (dùng ở khung câu mẫu và ô Hỏi thử). */
export const ResultBox = styled.div`
    border: 1px solid ${K.line};
    border-radius: 10px;
    overflow: hidden;
  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    padding: 8px 12px;
    border-bottom: 1px solid ${K.line};
    background: ${K.alt};
    font-size: 12.5px;
    color: ${K.muted};
  }
  .stale {
    color: ${K.warn};
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }
  th,
  td {
    padding: 6px 12px;
    border-bottom: 1px solid ${K.line};
    text-align: left;
    white-space: nowrap;
  }
  th {
    font-family: ${K.mono};
    font-size: 11.5px;
    font-weight: 500;
    color: ${K.muted};
  }
  td {
    color: ${K.ink};
  }
  td.num {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  pre {
    margin: 0;
    padding: 10px 12px;
    max-height: 180px;
    overflow: auto;
    font-family: ${K.mono};
    font-size: 11.5px;
    color: ${K.ink2};
    background: ${K.alt};
    border-top: 1px solid ${K.line};
    white-space: pre-wrap;
  }
`;

export function PreviewView({
  preview,
  colLabel,
  stale = false,
}: {
  preview: Preview;
  colLabel: (m: string) => string;
  stale?: boolean;
}) {
  const [showSql, setShowSql] = useState(false);
  const numeric = (s: Preview, j: number) =>
    s.rows.some((r) => typeof r[j] === 'number');
  return (
    <ResultBox>
                <div className="bar">
                  {stale && (
                    <span className="stale">
                      Kết quả của phiếu trước khi sửa ·
                    </span>
                  )}
                  {preview.note ? (
                    <span>{preview.note}</span>
                  ) : (
                    <span>
                      {preview.rows.length} dòng
                      {preview.rows.length >= 50 ? ' (hiện 50 dòng đầu)' : ''}
                    </span>
                  )}
                  {preview.applied.map((a, i) => (
                    <Chip
                      key={i}
                      title={a.note || a.member}
                      style={{ minHeight: 22, fontSize: 12 }}
                    >
                      {a.source === 'time'
                        ? `“${a.label}” = ${show(a.value)}`
                        : `mặc định: ${colLabel(a.member).split(' · ')[0]} = ${show(a.value)}`}
                    </Chip>
                  ))}
                  {preview.sql && (
                    <button
                      type="button"
                      onClick={() => setShowSql((v) => !v)}
                      style={{
                        marginLeft: 'auto',
                        border: 0,
                        background: 'none',
                        color: K.blue,
                        cursor: 'pointer',
                        font: 'inherit',
                      }}
                    >
                      {showSql ? 'Ẩn SQL' : 'Xem SQL'}
                    </button>
                  )}
                </div>
                {preview.columns.length > 0 && (
                  <div style={{ maxHeight: 260, overflow: 'auto' }}>
                    <table>
                      <thead>
                        <tr>
                          {preview.columns.map((c, j) => (
                            <th
                              key={c}
                              style={
                                numeric(preview, j)
                                  ? { textAlign: 'right' }
                                  : undefined
                              }
                            >
                              {c}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {preview.rows.map((r, i) => (
                          <tr key={i}>
                            {r.map((v, j) => (
                              <td
                                key={j}
                                className={
                                  typeof v === 'number' ? 'num' : undefined
                                }
                              >
                                {v === null
                                  ? '—'
                                  : typeof v === 'number'
                                    ? v.toLocaleString('vi-VN', {
                                        maximumFractionDigits: 2,
                                      })
                                    : String(v)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {showSql && preview.sql && <pre>{preview.sql}</pre>}
              </ResultBox>
  );
}

interface Props {
  subjectId: number;
  members: Members | null | undefined;
  byName: Record<string, MemberTable>;
  segments: Segment[];
  onItems?: (items: { id: number; question: string }[]) => void; // để dải tóm tắt / tab Tổng quan biết câu mẫu
  // mở sẵn khung "Thêm câu mẫu" với câu hỏi + phiếu (từ ô Hỏi thử) — đổi `nonce` để mở lại
  seed?: {
    question: string;
    query: ViewQuery;
    preview?: Preview | null;
    nonce: number;
  } | null;
  onSeedDone?: () => void; // đã mở khung theo seed — để trang xoá seed, quay lại tab không mở lại
}

export default function ViewExamples({
  subjectId,
  members,
  byName,
  segments,
  onItems,
  seed,
  onSeedDone,
}: Props) {
  const [items, setItems] = useState<Example[] | null>(null);
  const [open, setOpen] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [question, setQuestion] = useState('');
  const [query, setQuery] = useState<ViewQuery>(emptyQuery());
  const [note, setNote] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewSig, setPreviewSig] = useState('');
  const [ask, setAsk] = useState<{
    text: string;
    options?: string[];
    tone: 'amber' | 'red';
  } | null>(null);
  const [busy, setBusy] = useState<'draft' | 'preview' | 'save' | null>(null);
  const [ver, setVer] = useState(0); // đổi khi phiếu được thay cả (lập phiếu thử / mở câu khác) để ô giá trị nạp lại

  const load = useCallback(
    () =>
      api<Example[]>(`/api/v1/subject-areas/${subjectId}/examples`)
        .then((list) => {
          setItems(list);
          onItems?.(list.map((e) => ({ id: e.id, question: e.question })));
        })
        .catch(() => setItems([])),
    [subjectId], // eslint-disable-line react-hooks/exhaustive-deps
  );
  useEffect(() => {
    setItems(null);
    load();
  }, [load]);

  // ── nhãn ──
  const colLabel = (m: string) => {
    const [t, c] = m.split('.');
    const tl = byName[t]?.label || t;
    return `${byName[t]?.columns?.find((x) => x.name === c)?.label || c} · ${tl}`;
  };
  const allMetrics = useMemo(
    () => Object.values(byName).flatMap((t) => t.metrics),
    [byName],
  );
  const metricLabel = (n: string) =>
    allMetrics.find((m) => m.name === n)?.label || n;
  const segLabel = (n: string) =>
    segments.find((s) => s.name === n)?.label || n;

  const dimOptions = (members?.dimensions || []).map((m) => ({
    value: m,
    label: colLabel(m),
  }));
  const measureOptions = (members?.measures || []).map((m) => ({
    value: m,
    label: metricLabel(m),
  }));
  const segOptions = (members?.segments || []).map((s) => ({
    value: s,
    label: segLabel(s),
  }));

  const chips = (q: ViewQuery) => (
    <Chips style={{ marginTop: 8 }}>
      {q.measures.map((m) => (
        <Chip key={`m${m}`} $tone="orange" title={m}>
          {metricLabel(m)}
        </Chip>
      ))}
      {q.dimensions.map((d) => (
        <Chip key={`d${d}`} $tone="blue" title={d}>
          theo {colLabel(d).split(' · ')[0]}
        </Chip>
      ))}
      {q.filters.map((f, i) => (
        <Chip key={`f${i}`} title={f.member}>
          {colLabel(f.member).split(' · ')[0]} {OP_SIGN[f.op] || f.op}{' '}
          {show(f.value)}
        </Chip>
      ))}
      {q.segment && (
        <Chip $tone="green" title={q.segment}>
          {segLabel(q.segment)}
        </Chip>
      )}
      {q.order && (
        <Chip $tone="amber">
          {q.order === 'desc' ? 'nhiều nhất' : 'ít nhất'}
          {q.top_n ? ` · top ${q.top_n}` : ''}
        </Chip>
      )}
      {(q.period_range || []).map((p) => (
        <Chip key={`p${p}`} title="Thời gian theo lịch — dịch lúc hỏi">
          ⏱ {p}
        </Chip>
      ))}
      {q.period_by && (
        <Chip>⏱ theo từng {q.period_by === 'year' ? 'năm' : 'học kỳ'}</Chip>
      )}
      {q.time_dimension && (q.date_range || q.granularity) && (
        <Chip title={q.time_dimension}>
          ⏱ {colLabel(q.time_dimension).split(' · ')[0]}
          {q.date_range ? `: ${q.date_range}` : ''}
          {q.granularity ? ` · theo ${GRAIN[q.granularity] || q.granularity}` : ''}
        </Chip>
      )}
      {q.calc && (
        <Chip $tone="amber">
          {q.calc === 'percent_of_total' ? '% trên tổng' : 'so với kỳ trước'}
        </Chip>
      )}
      {q.all_scope_phrase && (
        <Chip title="Bỏ phạm vi mặc định của chủ đề">
          toàn bộ: {q.all_scope_phrase}
        </Chip>
      )}
    </Chips>
  );

  // ── ngăn sửa ──
  const sig = JSON.stringify(query);
  const stale = !!preview && previewSig !== sig;

  const start = (e?: Example) => {
    setEditId(e?.id ?? null);
    setQuestion(e?.question || '');
    setQuery(e ? { ...emptyQuery(), ...e.query } : emptyQuery());
    setNote(e?.note || '');
    setPreview(null);
    setPreviewSig('');
    setAsk(null);
    setVer((v) => v + 1);
    setOpen(true);
  };

  // Từ ô Hỏi thử: mở khung thêm câu mẫu với câu hỏi + phiếu AI vừa lập (và kết quả chạy thử nếu có).
  useEffect(() => {
    if (!seed) return;
    start();
    const q = { ...emptyQuery(), ...seed.query };
    setQuestion(seed.question);
    setQuery(q);
    setPreview(seed.preview || null);
    setPreviewSig(seed.preview ? JSON.stringify(q) : '');
    onSeedDone?.();
  }, [seed?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = (p: Partial<ViewQuery>) => setQuery((q) => ({ ...q, ...p }));
  const setFilter = (i: number, p: Partial<Filter>) =>
    patch({
      filters: query.filters.map((f, j) => (j === i ? { ...f, ...p } : f)),
    });

  const draft = async (text = question) => {
    if (text.trim().length < 3) return message.error('Nhập câu hỏi.');
    setQuestion(text);
    setBusy('draft');
    setAsk(null);
    try {
      const r = await api<{
        query?: ViewQuery;
        preview?: Preview;
        clarification?: string;
        options?: string[];
        unanswerable?: string;
      }>(`/api/v1/subject-areas/${subjectId}/examples/draft`, {
        method: 'POST',
        body: JSON.stringify({ question: text.trim() }),
      });
      if (r.clarification)
        setAsk({ text: r.clarification, options: r.options, tone: 'amber' });
      else if (r.unanswerable) setAsk({ text: r.unanswerable, tone: 'red' });
      else if (r.query) {
        const q = { ...emptyQuery(), ...r.query };
        setQuery(q);
        setVer((v) => v + 1);
        setPreview(r.preview || null);
        setPreviewSig(JSON.stringify(q));
      }
    } catch (e) {
      message.error(e.message);
    } finally {
      setBusy(null);
    }
  };

  const runPreview = async () => {
    setBusy('preview');
    try {
      const r = await api<{ query: ViewQuery; preview: Preview }>(
        `/api/v1/subject-areas/${subjectId}/examples/preview`,
        {
          method: 'POST',
          body: JSON.stringify({ question: question.trim(), query }),
        },
      );
      setPreview(r.preview);
      setPreviewSig(sig);
    } catch (e) {
      message.error(e.message);
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (question.trim().length < 3) return message.error('Nhập câu hỏi.');
    setBusy('save');
    try {
      const body = JSON.stringify({
        question: question.trim(),
        query,
        note: note.trim() || null,
        updated_by: editorName(),
      });
      if (editId)
        await api(`/api/v1/subject-areas/examples/${editId}`, {
          method: 'PUT',
          body,
        });
      else
        await api(`/api/v1/subject-areas/${subjectId}/examples`, {
          method: 'POST',
          body,
        });
      message.success(editId ? 'Đã cập nhật câu mẫu.' : 'Đã thêm câu mẫu.');
      setOpen(false);
      load();
    } catch (e) {
      message.error(e.message);
    } finally {
      setBusy(null);
    }
  };

  const remove = async (e: Example) => {
    try {
      await api(`/api/v1/subject-areas/examples/${e.id}`, { method: 'DELETE' });
      message.success('Đã xoá câu mẫu.');
      load();
    } catch (err) {
      message.error(err.message);
    }
  };

  const hasQuery = query.measures.length > 0 || query.dimensions.length > 0;

  return (
    <>
      <List>
        {items === null ? (
          <div className="empty">
            <Spin size="small" />
          </div>
        ) : !items.length ? (
          <div className="empty">
            Chưa có câu mẫu. Thêm vài câu hay hỏi nhất — chatbot sẽ lập phiếu
            theo đúng cách đã duyệt.
          </div>
        ) : (
          items.map((e) => (
            <div className="ex" key={e.id}>
              <div style={{ minWidth: 0 }}>
                <div className="q">{e.question}</div>
                {chips(e.query)}
                <div className="meta">
                  {e.note ? `${e.note} · ` : ''}
                  {e.updated_by ? `${e.updated_by} · ` : ''}
                  {formatTime(e.updated_at)}
                </div>
              </div>
              <div className="acts">
                <Btn
                  type="button"
                  $kind="quiet"
                  aria-label="Sửa câu mẫu"
                  title="Sửa"
                  onClick={() => start(e)}
                >
                  <EditOutlined />
                </Btn>
                <Popconfirm
                  title="Xoá câu mẫu này?"
                  okText="Xoá"
                  cancelText="Huỷ"
                  okButtonProps={{ danger: true }}
                  onConfirm={() => remove(e)}
                >
                  <Btn
                    type="button"
                    $kind="quiet"
                    aria-label="Xoá câu mẫu"
                    title="Xoá"
                  >
                    <DeleteOutlined />
                  </Btn>
                </Popconfirm>
              </div>
            </div>
          ))
        )}
        <div>
          <Btn type="button" onClick={() => start()}>
            <PlusOutlined /> Thêm câu mẫu
          </Btn>
        </div>
      </List>

      <Drawer
        title={editId ? 'Sửa câu mẫu' : 'Thêm câu mẫu'}
        visible={open}
        width={760}
        onClose={() => setOpen(false)}
        destroyOnClose
        footer={
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span
              style={{
                marginRight: 'auto',
                fontSize: 13,
                color: stale ? K.warn : K.muted,
              }}
            >
              {stale
                ? 'Phiếu đã sửa — chạy thử lại để kiểm số trước khi lưu.'
                : preview
                  ? 'Đã chạy thử với phiếu này.'
                  : 'Nên chạy thử để kiểm số trước khi lưu.'}
            </span>
            <Btn type="button" onClick={() => setOpen(false)}>
              Huỷ
            </Btn>
            <Btn
              type="button"
              $kind="primary"
              onClick={save}
              disabled={!hasQuery || busy === 'save'}
            >
              {busy === 'save'
                ? 'Đang lưu…'
                : editId
                  ? 'Lưu thay đổi'
                  : 'Lưu câu mẫu'}
            </Btn>
          </div>
        }
      >
        <Editor>
          <div>
            <div className="step">
              <b>1</b> Câu hỏi
            </div>
            <div className="ask" style={{ marginTop: 8 }}>
              <Input
                autoFocus
                placeholder="ví dụ: Kỳ trước có bao nhiêu sinh viên nợ tín chỉ theo từng ngành?"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onPressEnter={() => draft()}
              />
              <Btn
                type="button"
                onClick={() => draft()}
                disabled={busy === 'draft'}
              >
                <ThunderboltOutlined />{' '}
                {busy === 'draft' ? 'Đang lập…' : 'Lập phiếu thử'}
              </Btn>
            </div>
            <small
              style={{
                display: 'block',
                marginTop: 6,
                fontSize: 12.5,
                color: K.muted,
              }}
            >
              AI lập phiếu như khi chatbot trả lời (một lượt AI). Thời gian
              như “kỳ trước”, “năm nay” được giữ dạng chữ trong phiếu — lúc hỏi
              hệ thống mới dịch theo lịch, nên câu mẫu luôn đúng thời điểm.
            </small>
            {ask && (
              <Callout $tone={ask.tone} style={{ marginTop: 10 }}>
                <WarningOutlined />
                <span>
                  {ask.text}
                  {!!ask.options?.length && (
                    <Chips style={{ marginTop: 8 }}>
                      {ask.options.map((o) => (
                        <Chip
                          as="button"
                          key={o}
                          type="button"
                          style={{ cursor: 'pointer' }}
                          onClick={() => draft(o)}
                        >
                          {o}
                        </Chip>
                      ))}
                    </Chips>
                  )}
                </span>
              </Callout>
            )}
          </div>

          <div>
            <div className="step">
              <b>2</b> Phiếu
            </div>
            <div className="grid2" style={{ marginTop: 8 }}>
              <Field as="div">
                <span>Chỉ tiêu</span>
                <Select
                  mode="multiple"
                  optionFilterProp="label"
                  placeholder="con số câu hỏi hỏi — để trống nếu là câu liệt kê"
                  value={query.measures}
                  options={measureOptions}
                  onChange={(v: string[]) => patch({ measures: v })}
                />
              </Field>
              <Field as="div">
                <span>
                  {query.measures.length || query.segment
                    ? 'Chia theo'
                    : 'Cột hiển thị'}
                </span>
                <Select
                  mode="multiple"
                  optionFilterProp="label"
                  placeholder={
                    query.measures.length
                      ? 'theo từng ngành, khoá…'
                      : 'các cột cần liệt kê'
                  }
                  value={query.dimensions}
                  options={dimOptions}
                  onChange={(v: string[]) => patch({ dimensions: v })}
                />
              </Field>
            </div>
            <Field as="div" style={{ marginTop: 14 }}>
              <span>Điều kiện lọc</span>
              {query.filters.map((f, i) => (
                <div className="frow" key={`${ver}-${i}`}>
                  <Select
                    showSearch
                    optionFilterProp="label"
                    value={f.member || undefined}
                    placeholder="trường"
                    options={dimOptions}
                    onChange={(v: string) => setFilter(i, { member: v })}
                  />
                  <Select
                    value={f.op}
                    options={OPS}
                    onChange={(v: string) => setFilter(i, { op: v })}
                  />
                  <Input
                    placeholder="giá trị (nhiều giá trị: phẩy)"
                    defaultValue={show(f.value)}
                    onBlur={(e) =>
                      setFilter(i, { value: parse(e.target.value) })
                    }
                  />
                  <button
                    type="button"
                    className="x"
                    aria-label="Bỏ điều kiện"
                    onClick={() =>
                      patch({
                        filters: query.filters.filter((_, j) => j !== i),
                      })
                    }
                  >
                    <CloseOutlined />
                  </button>
                </div>
              ))}
              <div>
                <Btn
                  type="button"
                  $kind="quiet"
                  onClick={() =>
                    patch({
                      filters: [
                        ...query.filters,
                        { member: '', op: '=', value: '' },
                      ],
                    })
                  }
                >
                  <PlusOutlined /> Thêm điều kiện
                </Btn>
              </div>
            </Field>
            <div className="grid2" style={{ marginTop: 14 }}>
              <Field as="div">
                <span>Quy tắc nghiệp vụ</span>
                <Select
                  allowClear
                  placeholder={
                    segOptions.length ? 'không dùng' : 'chủ đề chưa có quy tắc'
                  }
                  disabled={!segOptions.length}
                  value={query.segment || undefined}
                  options={segOptions}
                  onChange={(v?: string) =>
                    patch({
                      segment: v || null,
                      segment_mode: v ? 'count' : null,
                    })
                  }
                />
              </Field>
              <Field as="div">
                <span>Xếp hạng</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <Select
                    style={{ flex: 1 }}
                    value={query.order || ''}
                    options={[
                      { value: '', label: 'không xếp hạng' },
                      { value: 'desc', label: 'nhiều nhất trước' },
                      { value: 'asc', label: 'ít nhất trước' },
                    ]}
                    onChange={(v: string) =>
                      patch({
                        order: (v || null) as ViewQuery['order'],
                        top_n: v ? query.top_n : null,
                      })
                    }
                  />
                  <InputNumber
                    min={1}
                    max={100}
                    placeholder="top"
                    disabled={!query.order}
                    value={query.top_n ?? undefined}
                    onChange={(v) => patch({ top_n: v ? Number(v) : null })}
                    style={{ width: 84 }}
                  />
                </div>
              </Field>
            </div>
            <Field style={{ marginTop: 14 }}>
              <span>Ghi chú (tuỳ chọn)</span>
              <Input
                placeholder="ví dụ: theo quy định đào tạo, tính cả sinh viên bảo lưu"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </Field>
          </div>

          <div>
            <div className="step" style={{ justifyContent: 'space-between' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <b>3</b> Chạy thử
              </span>
              <Btn
                type="button"
                onClick={runPreview}
                disabled={!hasQuery || busy === 'preview'}
              >
                <CaretRightOutlined />{' '}
                {busy === 'preview' ? 'Đang chạy…' : 'Chạy thử'}
              </Btn>
            </div>
            {preview ? (
              <div style={{ marginTop: 8 }}>
                <PreviewView
                  preview={preview}
                  colLabel={colLabel}
                  stale={stale}
                />
              </div>
            ) : (
              <div style={{ marginTop: 8, fontSize: 13, color: K.muted }}>
                Chạy thử bằng đúng bộ máy chatbot dùng, để kiểm con số trước khi
                duyệt.
              </div>
            )}
          </div>
        </Editor>
      </Drawer>
    </>
  );
}
