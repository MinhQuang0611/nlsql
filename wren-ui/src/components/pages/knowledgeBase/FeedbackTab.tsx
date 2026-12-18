import { useCallback, useEffect, useMemo, useState } from 'react';
import styled from 'styled-components';
import { Input, Spin, message } from 'antd';
import SearchOutlined from '@ant-design/icons/SearchOutlined';
import DislikeOutlined from '@ant-design/icons/DislikeOutlined';
import LikeOutlined from '@ant-design/icons/LikeOutlined';
import FlagOutlined from '@ant-design/icons/FlagOutlined';
import ExperimentOutlined from '@ant-design/icons/ExperimentOutlined';
import SaveOutlined from '@ant-design/icons/SaveOutlined';
import CheckOutlined from '@ant-design/icons/CheckOutlined';
import RichText from '@/components/pages/home/chat/RichText';
import {
  Blank,
  Body,
  Btn,
  Callout,
  Chip,
  Chips,
  DetailHead,
  Item,
  K,
  Pane,
  Panel,
  Section,
  Sheet,
  Split,
  api,
  editorName,
  fold,
  formatTime,
} from './ui';
import type { SubjectFocus } from './SubjectAreasTab';
import type { ViewQuery } from './ViewExamples';

// Câu hỏi cần xem — vòng phản hồi kiểu Cortex Analyst: câu trả lời bị người dùng báo sai (👎) hoặc máy tự gắn cờ (không
// trả lời được, phải hỏi lại, có "Cần lưu ý", 0 dòng, lỗi chạy, người dùng hỏi lại câu gần giống). Đọc theo thứ tự:
// người dùng nói gì → chatbot đã hiểu gì → câu trả lời; cột phải là cách xử lý: hỏi thử lại sau khi sửa khai báo, lưu
// phiếu đúng thành câu mẫu, hoặc đánh dấu đã xử lý. API /api/v1/feedback.
const BASE = '/api/v1/feedback';
const REASON: Record<string, string> = {
  understand: 'Hiểu sai câu hỏi',
  filter: 'Lọc / thời gian sai',
  number: 'Số liệu sai',
  missing: 'Thiếu thông tin',
};
type View = 'open' | 'done' | 'good';
const VIEWS: [View, string][] = [
  ['open', 'Cần xem'],
  ['done', 'Đã xử lý'],
  ['good', 'Báo đúng'],
];

interface Row {
  id: number;
  question: string;
  subject?: string | null;
  rating?: 'up' | 'down' | null;
  reasons: string[];
  comment?: string | null;
  auto_reasons: string[];
  status: 'open' | 'resolved' | 'ignored';
  resolution?: string | null;
  resolved_by?: string | null;
  row_count?: number | null;
  created_at: string;
  updated_at: string;
}
interface Full extends Row {
  answer?: string | null;
  sql?: string | null;
  data: Record<string, any>[];
  explanation?: any;
}

const Seg = styled.div`
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 2px;
  padding: 2px;
  border-radius: 8px;
  background: #f2f4f7;
  button {
    appearance: none;
    height: 28px;
    border: 0;
    border-radius: 6px;
    background: none;
    font: inherit;
    font-size: 12.5px;
    font-weight: 500;
    color: ${K.muted};
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
  }
  button[aria-selected='true'] {
    background: #fff;
    color: ${K.ink};
    box-shadow: 0 1px 2px rgba(16, 24, 40, 0.08);
  }
  button:focus-visible {
    outline: 2px solid ${K.brand};
    outline-offset: -2px;
  }
  .n {
    font-variant-numeric: tabular-nums;
    color: ${K.faint};
  }
  button[aria-selected='true'] .n {
    color: ${K.brand};
  }
`;

// Cặp "người dùng nói" | "chatbot đã hiểu" đặt cạnh nhau — chỗ quản trị viên so để thấy sai ở bước nào.
const Compare = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr);
  gap: 0;
  > div {
    padding: 18px 24px 16px;
    min-width: 0;
  }
  > div + div {
    border-left: 1px solid ${K.line};
  }
  h4 {
    margin: 0 0 10px;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.02em;
    text-transform: uppercase;
    color: ${K.muted};
  }
  .quote {
    margin: 10px 0 0;
    padding: 8px 12px;
    border-left: 3px solid ${K.brand};
    background: ${K.brandSoft};
    border-radius: 0 8px 8px 0;
    font-size: 13.5px;
    line-height: 1.55;
    color: ${K.ink};
  }
  .flags {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    gap: 6px;
    font-size: 13.5px;
    line-height: 1.5;
    color: ${K.ink2};
  }
  .flags li {
    display: grid;
    grid-template-columns: 16px minmax(0, 1fr);
    gap: 8px;
  }
  .flags .anticon {
    margin-top: 4px;
    color: ${K.warn};
    font-size: 12px;
  }
  dl {
    margin: 0;
    display: grid;
    grid-template-columns: 88px minmax(0, 1fr);
    gap: 8px 12px;
    font-size: 13.5px;
  }
  dt {
    color: ${K.muted};
    font-weight: 500;
    padding-top: 3px;
  }
  dd {
    margin: 0;
    min-width: 0;
  }
  .none {
    color: ${K.faint};
  }
  @media (max-width: 900px) {
    grid-template-columns: minmax(0, 1fr);
    > div + div {
      border-left: 0;
      border-top: 1px solid ${K.line};
    }
  }
`;

const Data = styled.div`
  margin-top: 12px;
  overflow-x: auto;
  border: 1px solid ${K.line};
  border-radius: 8px;
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }
  th,
  td {
    padding: 7px 10px;
    text-align: left;
    white-space: nowrap;
    border-bottom: 1px solid ${K.line};
  }
  th {
    background: #f9fafb;
    font-weight: 500;
    color: ${K.muted};
  }
  tr:last-child td {
    border-bottom: 0;
  }
  td.num {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .more {
    padding: 6px 10px;
    font-size: 12px;
    color: ${K.muted};
    background: #f9fafb;
  }
`;

const Code = styled.pre`
  margin: 8px 0 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: #f8f9fa;
  border: 1px solid ${K.line};
  font-family: ${K.mono};
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 280px;
  overflow: auto;
`;

const Act = styled.div`
  display: grid;
  gap: 10px;
  margin-top: 12px;
  .what {
    font-size: 12.5px;
    line-height: 1.5;
    color: ${K.muted};
  }
  ${Btn} {
    justify-content: center;
  }
  textarea {
    width: 100%;
    min-height: 64px;
    padding: 8px 10px;
    border: 1px solid #d0d5dd;
    border-radius: 8px;
    font: inherit;
    font-size: 13px;
    line-height: 1.5;
    resize: vertical;
  }
  textarea:focus {
    outline: 2px solid ${K.brand};
    outline-offset: -1px;
    border-color: transparent;
  }
  .row {
    display: flex;
    gap: 8px;
  }
  .row > * {
    flex: 1;
  }
  .quote {
    padding: 6px 10px;
    border-left: 3px solid ${K.line};
    background: #f9fafb;
    border-radius: 0 6px 6px 0;
    color: ${K.ink2};
  }
`;

const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

// Phiếu chỉ hiện các ô có giá trị — bỏ null / [] / chuỗi rỗng cho dễ đọc.
const compact = (q: Record<string, any>) =>
  Object.fromEntries(
    Object.entries(q || {}).filter(
      ([, v]) =>
        v !== null &&
        v !== undefined &&
        v !== '' &&
        !(Array.isArray(v) && !v.length),
    ),
  );

function sourceOf(r: Row): { tone: 'orange' | 'amber' | 'green'; label: string; icon: React.ReactNode } {
  if (r.rating === 'down')
    return { tone: 'orange', label: 'Người dùng báo sai', icon: <DislikeOutlined /> };
  if (r.rating === 'up')
    return { tone: 'green', label: 'Người dùng báo đúng', icon: <LikeOutlined /> };
  return { tone: 'amber', label: 'Máy gắn cờ', icon: <FlagOutlined /> };
}

interface Props {
  domain: string;
  onCount?: (n: number) => void;
  onOpenSubject: (f: Omit<SubjectFocus, 'nonce'>) => void;
}

export default function FeedbackTab({ domain, onCount, onOpenSubject }: Props) {
  const [view, setView] = useState<View>('open');
  const [rows, setRows] = useState<Row[]>([]);
  const [counts, setCounts] = useState<Record<View, number>>({ open: 0, done: 0, good: 0 });
  const [loading, setLoading] = useState(false);
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<number | null>(null);
  const [detail, setDetail] = useState<Full | null>(null);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [list, c] = await Promise.all([
        api<Row[]>(`${BASE}?domain=${domain}&view=${view}`),
        api<Record<View, number>>(`${BASE}/counts?domain=${domain}`),
      ]);
      setRows(list);
      setCounts(c);
      onCount?.(c.open);
    } catch (e) {
      message.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [domain, view, onCount]);

  useEffect(() => {
    load();
  }, [load]);

  // Tên chủ đề dễ đọc (diem_hoc_phan → "Điểm học phần").
  useEffect(() => {
    api<{ name: string; label: string }[]>(`/api/v1/subject-areas?domain=${domain}`)
      .then((list) => setLabels(Object.fromEntries(list.map((s) => [s.name, s.label]))))
      .catch(() => setLabels({}));
  }, [domain]);

  const shown = useMemo(() => {
    const needle = fold(q);
    return rows.filter(
      (r) =>
        !needle ||
        fold(`${r.question} ${r.comment || ''} ${labels[r.subject || ''] || ''}`).includes(needle),
    );
  }, [rows, q, labels]);

  useEffect(() => {
    if (!shown.length) {
      setSelected(null);
      return;
    }
    if (selected == null || !shown.some((r) => r.id === selected)) setSelected(shown[0].id);
  }, [shown, selected]);

  useEffect(() => {
    setDetail(null);
    setNote('');
    if (selected == null) return;
    api<Full>(`${BASE}/${selected}`)
      .then(setDetail)
      .catch((e) => message.error(e.message));
  }, [selected]);

  const setStatus = async (status: Row['status']) => {
    if (!detail) return;
    setSaving(true);
    try {
      await api(`${BASE}/${detail.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, resolution: note || null, resolved_by: editorName() }),
      });
      message.success(status === 'open' ? 'Đã mở lại' : status === 'resolved' ? 'Đã đánh dấu đã xử lý' : 'Đã bỏ qua');
      await load();
    } catch (e) {
      message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const list = (
    <Pane aria-label="Danh sách câu hỏi cần xem">
      <div className="top">
        <Seg role="tablist" aria-label="Lọc">
          {VIEWS.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)}>
              {label}
              <span className="n">{counts[k]}</span>
            </button>
          ))}
        </Seg>
        <Input
          allowClear
          prefix={<SearchOutlined style={{ color: K.faint }} />}
          placeholder="Tìm câu hỏi, ghi chú, chủ đề"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <div className="list">
        {loading && !rows.length ? (
          <div className="empty">
            <Spin size="small" />
          </div>
        ) : !shown.length ? (
          <div className="empty">
            {q ? `Không có câu nào khớp “${q}”.` : view === 'open' ? 'Không còn câu nào cần xem.' : 'Chưa có câu nào.'}
          </div>
        ) : (
          shown.map((r) => {
            const src = sourceOf(r);
            const why = r.reasons.length
              ? r.reasons.map((x) => REASON[x] || x).join(' · ')
              : r.comment || r.auto_reasons[0] || src.label;
            return (
              <button
                key={r.id}
                type="button"
                className="item"
                aria-current={r.id === selected}
                onClick={() => setSelected(r.id)}
              >
                <span className="ic" style={{ color: src.tone === 'orange' ? K.orange : src.tone === 'green' ? K.ok : K.warn }}>
                  {src.icon}
                </span>
                <span className="body">
                  <span className="t" title={r.question}>
                    {r.question}
                  </span>
                  <span className="s">{why}</span>
                </span>
                <span className="side">{formatTime(r.created_at).split(' ')[1] || ''}</span>
              </button>
            );
          })
        )}
      </div>
      <div className="foot">Người dùng bấm 👎 dưới câu trả lời, hoặc máy gắn cờ câu đáng ngờ.</div>
    </Pane>
  );

  if (!detail)
    return (
      <Split>
        {list}
        <div>
          {selected == null ? (
            <Blank>
              <div>
                <h3>{view === 'open' ? 'Không còn câu nào cần xem' : 'Chưa có câu nào'}</h3>
                Câu vào đây khi người dùng bấm 👎 dưới câu trả lời, hoặc khi chatbot không trả lời được, phải hỏi lại,
                ra 0 dòng, có mục “Cần lưu ý”, hay người dùng hỏi lại gần như cùng câu.
              </div>
            </Blank>
          ) : (
            <Blank>
              <Spin />
            </Blank>
          )}
        </div>
      </Split>
    );

  const e = detail.explanation || {};
  const s = e.summary || {};
  const warnings: string[] = e.plan?.warnings || [];
  const ref = e.plan_ref as { view?: string; query?: ViewQuery } | undefined;
  const subject = detail.subject || ref?.view || null;
  const src = sourceOf(detail);
  const cols = detail.data.length ? Object.keys(detail.data[0]) : [];
  const metrics = [s.metric, ...(s.extra_metrics || [])].filter(Boolean);
  const dims: string[] = (s.group_by || []).map((g: string) => g.split('›').pop()?.trim() || g);
  const values: any[] = (s.values || []).filter((v: any) => v.source !== 'default');
  // điều kiện câu hỏi không nói mà vẫn áp: "luôn lọc" của chỉ tiêu + mặc định của chủ đề
  const defaults: string[] = [
    ...(s.metric?.defaults || []).map((x: any) => x.label),
    ...(s.values || [])
      .filter((v: any) => v.source === 'default')
      .map((v: any) => v.phrase || `${v.column} = ${v.value}`),
  ];

  return (
    <Split>
      {list}
      <div>
        <DetailHead>
          <div className="grow">
            <div className="kb-detail__title">{detail.question}</div>
            <div className="kb-detail__meta" style={{ marginTop: 8 }}>
              <Chips>
                <Chip $tone={src.tone}>
                  {src.icon} {src.label}
                </Chip>
                {subject && <Chip $tone="blue">{labels[subject] || subject}</Chip>}
                {detail.status !== 'open' && (
                  <Chip $tone="green">
                    <CheckOutlined /> {detail.status === 'resolved' ? 'Đã xử lý' : 'Bỏ qua'}
                  </Chip>
                )}
                <span style={{ fontSize: 13, color: K.muted, alignSelf: 'center' }}>{formatTime(detail.created_at)}</span>
              </Chips>
            </div>
          </div>
        </DetailHead>

        <Body>
          <div>
            <Sheet>
              <Compare>
                <div>
                  <h4>Vì sao cần xem</h4>
                  {detail.rating === 'down' && (
                    <>
                      {detail.reasons.length ? (
                        <Chips>
                          {detail.reasons.map((x) => (
                            <Chip key={x} $tone="orange">
                              {REASON[x] || x}
                            </Chip>
                          ))}
                        </Chips>
                      ) : (
                        <span className="none">Người dùng không chọn lý do.</span>
                      )}
                      {detail.comment && <p className="quote">“{detail.comment}”</p>}
                    </>
                  )}
                  {detail.rating === 'up' && <span className="none">Người dùng báo câu trả lời đúng.</span>}
                  {!!detail.auto_reasons.length && (
                    <ul className="flags" style={{ marginTop: detail.rating ? 12 : 0 }}>
                      {detail.auto_reasons.map((x) => (
                        <li key={x}>
                          <FlagOutlined />
                          <span>{x}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <h4>Chatbot đã hiểu</h4>
                  {metrics.length || dims.length || values.length || defaults.length ? (
                    <dl>
                      <dt>Chủ đề</dt>
                      <dd>{s.view_label || (subject && labels[subject]) || <span className="none">—</span>}</dd>
                      <dt>Chỉ tiêu</dt>
                      <dd>
                        {metrics.length ? (
                          <Chips>
                            {metrics.map((m: any) => (
                              <Chip key={m.label} $tone="orange">
                                {m.label}
                              </Chip>
                            ))}
                          </Chips>
                        ) : (
                          <span className="none">liệt kê, không tính con số</span>
                        )}
                      </dd>
                      {!!dims.length && (
                        <>
                          <dt>Chia theo</dt>
                          <dd>
                            <Chips>
                              {dims.map((d) => (
                                <Chip key={d} $tone="blue">
                                  {d}
                                </Chip>
                              ))}
                            </Chips>
                          </dd>
                        </>
                      )}
                      <dt>Lọc</dt>
                      <dd>
                        {values.length ? (
                          <Chips>
                            {values.map((v, i) => (
                              <Chip
                                key={i}
                                $tone={v.source === 'time' ? 'green' : 'gray'}
                                title={v.phrase ? `từ “${v.phrase}”` : undefined}
                              >
                                {v.column} {v.op || '='} {String(v.value)}
                                {v.source === 'default' && <span className="code">mặc định</span>}
                                {v.source === 'time' && <span className="code">thời gian</span>}
                              </Chip>
                            ))}
                          </Chips>
                        ) : (
                          <span className="none">không lọc</span>
                        )}
                      </dd>
                      {!!defaults.length && (
                        <>
                          <dt>Luôn áp</dt>
                          <dd>
                            <Chips>
                              {defaults.map((x) => (
                                <Chip key={x} title="Câu hỏi không nói nhưng chỉ tiêu / chủ đề luôn áp">
                                  {x}
                                </Chip>
                              ))}
                            </Chips>
                          </dd>
                        </>
                      )}
                    </dl>
                  ) : (
                    <span className="none">Chatbot không lập được phiếu cho câu này.</span>
                  )}
                  {!!warnings.length && (
                    <Callout style={{ marginTop: 12 }}>
                      <span>Cần lưu ý: {warnings.join('; ')}</span>
                    </Callout>
                  )}
                </div>
              </Compare>

              <Section aria-labelledby="fb-answer">
                <header>
                  <h3 id="fb-answer">Câu trả lời</h3>
                </header>
                {detail.answer ? <RichText text={detail.answer} /> : <span style={{ color: K.faint }}>—</span>}
                {!!cols.length && (
                  <Data>
                    <table>
                      <thead>
                        <tr>
                          {cols.map((c) => (
                            <th key={c} style={isNum(detail.data[0][c]) ? { textAlign: 'right' } : undefined}>
                              {c}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {detail.data.slice(0, 8).map((r, i) => (
                          <tr key={i}>
                            {cols.map((c) => (
                              <td key={c} className={isNum(r[c]) ? 'num' : undefined}>
                                {isNum(r[c]) ? Number(r[c]).toLocaleString('vi-VN') : String(r[c] ?? '')}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {(detail.row_count || 0) > 8 && <div className="more">… còn {(detail.row_count || 0) - 8} dòng</div>}
                  </Data>
                )}
              </Section>

              {(detail.sql || ref?.query) && (
                <Section aria-labelledby="fb-tech">
                  <header>
                    <h3 id="fb-tech">Phiếu và SQL</h3>
                    <p>Phiếu là thứ AI điền; SQL do engine viết từ phiếu.</p>
                  </header>
                  {ref?.query && (
                    <Item>
                      <div className="k">Phiếu</div>
                      <div className="v">
                        <Code>{JSON.stringify(compact(ref.query), null, 2)}</Code>
                      </div>
                    </Item>
                  )}
                  {detail.sql && (
                    <Item>
                      <div className="k">SQL</div>
                      <div className="v">
                        <Code>{detail.sql}</Code>
                      </div>
                    </Item>
                  )}
                </Section>
              )}
            </Sheet>
          </div>

          <div>
            <Panel>
              <h3>Xử lý</h3>
              <Act>
                <Btn
                  type="button"
                  disabled={!subject}
                  onClick={() => subject && onOpenSubject({ subject, tab: 'try', question: detail.question })}
                  title={subject ? undefined : 'Câu này chưa vào chủ đề nào'}
                >
                  <ExperimentOutlined /> Hỏi thử lại
                </Btn>
                <div className="what">Sau khi sửa mô tả, cách gọi hay hướng dẫn của chủ đề — xem chatbot giờ hiểu thế nào.</div>
                <Btn
                  type="button"
                  disabled={!subject || !ref?.query}
                  onClick={() =>
                    subject &&
                    ref?.query &&
                    onOpenSubject({ subject, tab: 'examples', question: detail.question, query: ref.query })
                  }
                  title={ref?.query ? undefined : 'Câu này chưa có phiếu để sửa'}
                >
                  <SaveOutlined /> Sửa phiếu → lưu thành câu mẫu
                </Btn>
                <div className="what">Mở khung câu mẫu với phiếu chatbot đã lập; sửa cho đúng rồi lưu — lần sau câu này dùng thẳng phiếu đúng.</div>
              </Act>
            </Panel>
            <Panel>
              <h3>{detail.status === 'open' ? 'Kết thúc' : 'Đã xử lý'}</h3>
              {detail.status === 'open' ? (
                <Act>
                  <textarea
                    value={note}
                    maxLength={2000}
                    onChange={(ev) => setNote(ev.target.value)}
                    placeholder="Đã sửa gì (không bắt buộc), ví dụ: thêm vào Hướng dẫn cho AI"
                    aria-label="Ghi chú xử lý"
                  />
                  <div className="row">
                    <Btn type="button" $kind="primary" disabled={saving} onClick={() => setStatus('resolved')}>
                      <CheckOutlined /> Đã xử lý
                    </Btn>
                    <Btn type="button" disabled={saving} onClick={() => setStatus('ignored')}>
                      Bỏ qua
                    </Btn>
                  </div>
                </Act>
              ) : (
                <Act>
                  <div className="what" style={{ color: K.ink2 }}>
                    {detail.status === 'resolved' ? 'Đã xử lý' : 'Bỏ qua'} {formatTime(detail.updated_at)}
                    {detail.resolved_by ? ` · ${detail.resolved_by}` : ''}
                    {detail.resolution && <p className="quote" style={{ margin: '8px 0 0' }}>{detail.resolution}</p>}
                  </div>
                  <Btn type="button" disabled={saving} onClick={() => setStatus('open')}>
                    Mở lại
                  </Btn>
                </Act>
              )}
              <div className="foot">
                Chọn nhầm chủ đề → sửa mô tả chủ đề · nhầm chỉ tiêu → mô tả chỉ tiêu hoặc câu mẫu · không hiểu cách gọi
                → cách gọi giá trị · con số sai → công thức, điều kiện lọc, quan hệ.
              </div>
            </Panel>
          </div>
        </Body>
      </div>
    </Split>
  );
}
