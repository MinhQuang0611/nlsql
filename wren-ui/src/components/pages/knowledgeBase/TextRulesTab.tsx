import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import styled from 'styled-components';
import { Input, Modal, Popconfirm, Spin, message } from 'antd';
import SearchOutlined from '@ant-design/icons/SearchOutlined';
import PlusOutlined from '@ant-design/icons/PlusOutlined';
import EditOutlined from '@ant-design/icons/EditOutlined';
import DeleteOutlined from '@ant-design/icons/DeleteOutlined';
import TableOutlined from '@ant-design/icons/TableOutlined';
import ReadOutlined from '@ant-design/icons/ReadOutlined';
import ExperimentOutlined from '@ant-design/icons/ExperimentOutlined';
import WarningOutlined from '@ant-design/icons/WarningOutlined';
import { Segments } from '@/components/pages/semanticLayer/members';
import { TableListItem, listTables } from '@/components/pages/semanticLayer/api';
import IndexStatus, { IndexStatusHandle } from './IndexStatus';
import {
  Blank,
  Body,
  Btn,
  Callout,
  Chip,
  Chips,
  DetailHead,
  Field,
  Item,
  K,
  Pane,
  Panel,
  SaveBar,
  Section,
  Sheet,
  Split,
  api,
  fold,
  formatTime,
} from './ui';

// Quy định chữ (bảng QuyDinhNghiepVu + Qdrant knowledge_collection, API /api/v1/knowledge). Node knowledge tìm 5 quy
// định gần nghĩa câu hỏi nhất và dán vào prompt — giống "instructions / glossary" của data agent Looker và rule
// "agent_requested" của Cube. Ô "Thử câu hỏi" làm vai trò "Preview your agent" của Looker: xem chatbot sẽ đọc gì.
interface Rule {
  id: string;
  tu_khoa: string;
  dinh_nghia_sql_logic: string;
  updated_at: string;
  score?: number | null;
}

type Draft = { id?: string; tu_khoa: string; dinh_nghia_sql_logic: string };
type Scope = 'all' | 'data' | 'general';

const BASE = '/api/v1/knowledge';
const SEARCH_LIMIT = 5; // agents/knowledge_agent.py: _SEARCH_LIMIT

const splitKeywords = (text: string) =>
  (text || '')
    .split(/\s*(?:[,;\n]|\.\s)\s*/)
    .map((x) => x.trim())
    .filter(Boolean);

const oneLine = (text: string) => (text || '').replace(/\s*\n+\s*/g, ' · ');

// Lỗi gọi OpenAI khi tạo vector câu hỏi: nói rõ hậu quả thay vì in nguyên JSON.
const friendlyError = (msg: string) =>
  /credit|quota|429/i.test(msg)
    ? 'Không tạo được vector cho câu hỏi: tài khoản OpenAI dùng cho embedding đã hết hạn mức (lỗi 429). Khi đó node tìm quy định của chatbot cũng không tìm được gì.'
    : msg;

interface Mention {
  table: string;
  label: string;
  columns: string[];
}

// Bảng / cột đã khai mà quy định nhắc tới (KqhtTichLuy hoặc KqhtTichLuy.trungBinhThang4).
function findMentions(text: string, tables: TableListItem[]): Mention[] {
  const out: Record<string, Mention> = {};
  tables.forEach((t) => {
    const re = new RegExp(`\\b${t.dataset_name}(?:\\.(\\w+))?\\b`, 'g');
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      if (!out[t.dataset_name])
        out[t.dataset_name] = {
          table: t.dataset_name,
          label: t.display_name || t.excel_desc || t.dataset_name,
          columns: [],
        };
      const hit = out[t.dataset_name];
      if (m[1] && !hit.columns.includes(m[1])) hit.columns.push(m[1]);
    }
  });
  return Object.values(out);
}

const Prose = styled.div`
  font-size: 14.5px;
  line-height: 1.7;
  color: ${K.ink};
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  p {
    margin: 0;
  }
  p + p,
  p + table,
  table + p {
    margin-top: 8px;
  }
  code {
    font-family: ${K.mono};
    font-size: 12.5px;
    color: ${K.blue};
    background: ${K.blueSoft};
    border-radius: 4px;
    padding: 1px 5px;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13.5px;
    line-height: 1.5;
    white-space: normal;
    border: 1px solid ${K.line};
    border-radius: 8px;
  }
  td {
    padding: 6px 10px;
    border-top: 1px solid ${K.line};
    vertical-align: top;
  }
  tr:first-child td {
    border-top: 0;
  }
  td:first-child {
    font-family: ${K.mono};
    font-size: 12.5px;
    color: ${K.ink2};
    white-space: nowrap;
    width: 1%;
  }
`;

const Stat = styled.div`
  display: flex;
  justify-content: space-between;
  margin-top: 8px;
  font-size: 12.5px;
  color: ${K.muted};
`;

const Tester = styled.div`
  margin-top: 12px;
  display: grid;
  gap: 8px;
  .quick {
    appearance: none;
    border: 0;
    background: none;
    padding: 0;
    font: inherit;
    font-size: 12.5px;
    color: ${K.blue};
    cursor: pointer;
    text-align: left;
  }
  .quick:hover {
    text-decoration: underline;
  }
  ol {
    list-style: none;
    margin: 6px 0 0;
    padding: 0;
    display: grid;
    gap: 2px;
  }
  li button {
    appearance: none;
    width: 100%;
    display: grid;
    grid-template-columns: 18px minmax(0, 1fr);
    gap: 8px;
    border: 0;
    background: transparent;
    padding: 8px 6px;
    border-radius: 8px;
    font: inherit;
    text-align: left;
    cursor: pointer;
    color: ${K.ink};
  }
  li button:hover {
    background: #f2f4f7;
  }
  li.self button {
    background: ${K.brandSoft};
  }
  .n {
    font-size: 12px;
    font-weight: 600;
    color: ${K.muted};
    padding-top: 1px;
    font-variant-numeric: tabular-nums;
  }
  .tt {
    display: block;
    font-size: 13px;
    font-weight: 500;
    line-height: 1.4;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 4px;
    font-size: 11.5px;
    color: ${K.muted};
    font-variant-numeric: tabular-nums;
  }
  .bar i {
    flex: 1;
    height: 4px;
    border-radius: 2px;
    background: #f2f4f7;
    overflow: hidden;
  }
  .bar i b {
    display: block;
    height: 100%;
    background: ${K.blue};
    border-radius: 2px;
  }
  .tag {
    font-size: 11px;
    font-weight: 600;
    color: ${K.brand};
    margin-left: 6px;
  }
`;

// Nội dung: đoạn thường + khối "mã<TAB>tên" vẽ thành bảng nhỏ; tên bảng / cột tô dạng mã.
function RuleText({ text, tables }: { text: string; tables: TableListItem[] }) {
  const pattern = useMemo(() => {
    const names = tables.map((t) => t.dataset_name).sort((a, b) => b.length - a.length);
    return names.length ? new RegExp(`\\b((?:${names.join('|')})(?:\\.\\w+)?)\\b`, 'g') : null;
  }, [tables]);
  const mark = (line: string, key: string) => {
    if (!pattern) return line;
    const parts = line.split(pattern);
    return parts.map((p, i) => (i % 2 ? <code key={`${key}-${i}`}>{p}</code> : <Fragment key={`${key}-${i}`}>{p}</Fragment>));
  };
  const blocks: { kind: 'p' | 'table'; lines: string[] }[] = [];
  (text || '').split('\n').forEach((line) => {
    const kind = line.includes('\t') ? 'table' : 'p';
    const last = blocks[blocks.length - 1];
    if (last && last.kind === kind && kind === 'table') last.lines.push(line);
    else blocks.push({ kind, lines: [line] });
  });
  return (
    <Prose>
      {blocks.map((b, i) =>
        b.kind === 'table' && b.lines.length > 1 ? (
          <table key={i}>
            <tbody>
              {b.lines.map((l, j) => (
                <tr key={j}>
                  {l.split('\t').map((cell, k) => (
                    <td key={k}>{mark(cell, `${i}-${j}-${k}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p key={i}>{mark(b.lines.join('\n'), String(i)) || ' '}</p>
        ),
      )}
    </Prose>
  );
}

interface Props {
  domain: string;
  initialQuery?: string;
  onCount?: (n: number) => void;
}

export default function TextRulesTab({ domain, initialQuery, onCount }: Props) {
  const [rules, setRules] = useState<Rule[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tables, setTables] = useState<TableListItem[]>([]);
  const [q, setQ] = useState('');
  const [scope, setScope] = useState<Scope>('all');
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null); // khác null = đang sửa / thêm
  const [saving, setSaving] = useState(false);
  const [probe, setProbe] = useState('');
  const [hits, setHits] = useState<Rule[] | null>(null);
  const [probing, setProbing] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const statusRef = useRef<IndexStatusHandle>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api<Rule[]>(BASE);
      setRules(list);
      onCount?.(list.length);
      return list;
    } catch (e) {
      setError(e.message);
      return [] as Rule[];
    } finally {
      setLoading(false);
    }
  }, [onCount]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    listTables(domain)
      .then((list) => setTables(list.filter((t) => t.saved)))
      .catch(() => setTables([]));
  }, [domain]);

  // Mở từ popup "Vì sao ra kết quả này?" của trang chat: /business-rules?q=<tiêu đề quy định>
  useEffect(() => {
    if (initialQuery) setQ(initialQuery);
  }, [initialQuery]);

  const mentionsOf = useCallback(
    (r: { tu_khoa: string; dinh_nghia_sql_logic: string }) =>
      findMentions(`${r.tu_khoa}\n${r.dinh_nghia_sql_logic}`, tables),
    [tables],
  );

  const linked = useMemo(() => {
    const out: Record<string, boolean> = {};
    rules.forEach((r) => (out[r.id] = mentionsOf(r).length > 0));
    return out;
  }, [rules, mentionsOf]);

  const counts = useMemo(() => {
    const data = rules.filter((r) => linked[r.id]).length;
    return { all: rules.length, data, general: rules.length - data };
  }, [rules, linked]);

  const shown = useMemo(() => {
    const needle = fold(q);
    return rules.filter(
      (r) =>
        (scope === 'all' || (scope === 'data') === !!linked[r.id]) &&
        (!needle || fold(`${r.tu_khoa} ${r.dinh_nghia_sql_logic}`).includes(needle)),
    );
  }, [rules, q, scope, linked]);

  // Luôn có một mục đang xem nếu danh sách không rỗng (và không đang thêm mới).
  useEffect(() => {
    if (draft && !draft.id) return;
    if (!shown.length) return;
    if (!selected || !shown.some((r) => r.id === selected)) setSelected(shown[0].id);
  }, [shown, selected, draft]);

  const current = rules.find((r) => r.id === selected) || null;
  const dirty =
    !!draft &&
    (draft.id
      ? !!current && (draft.tu_khoa !== current.tu_khoa || draft.dinh_nghia_sql_logic !== current.dinh_nghia_sql_logic)
      : !!(draft.tu_khoa.trim() || draft.dinh_nghia_sql_logic.trim()));

  const guard = (go: () => void) => {
    if (!dirty) return go();
    Modal.confirm({
      title: 'Bỏ thay đổi chưa lưu?',
      content: 'Quy định đang sửa có thay đổi chưa lưu.',
      okText: 'Bỏ thay đổi',
      cancelText: 'Ở lại',
      okButtonProps: { danger: true },
      onOk: go,
    });
  };

  const pick = (id: string) =>
    guard(() => {
      setDraft(null);
      setSelected(id);
    });

  const startNew = () =>
    guard(() => {
      setDraft({ tu_khoa: '', dinh_nghia_sql_logic: '' });
      setSelected(null);
    });

  const startEdit = () =>
    current && setDraft({ id: current.id, tu_khoa: current.tu_khoa, dinh_nghia_sql_logic: current.dinh_nghia_sql_logic });

  const cancel = () => {
    setDraft(null);
    if (!selected && shown.length) setSelected(shown[0].id);
  };

  const afterChange = async () => {
    const list = await load();
    statusRef.current?.refresh();
    return list;
  };

  const save = async () => {
    if (!draft) return;
    const body = { tu_khoa: draft.tu_khoa.trim(), dinh_nghia_sql_logic: draft.dinh_nghia_sql_logic.trim() };
    if (!body.tu_khoa) return message.error('Nhập cách người dùng gọi (từ khoá).');
    if (!body.dinh_nghia_sql_logic) return message.error('Nhập nội dung quy định.');
    setSaving(true);
    try {
      const saved = draft.id
        ? await api<Rule>(`${BASE}/${draft.id}`, { method: 'PUT', body: JSON.stringify(body) })
        : await api<Rule>(BASE, { method: 'POST', body: JSON.stringify(body) });
      message.success(draft.id ? 'Đã lưu quy định.' : 'Đã thêm quy định.');
      setDraft(null);
      await afterChange();
      setSelected(saved.id);
    } catch (e) {
      message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!current) return;
    try {
      await api(`${BASE}/${current.id}`, { method: 'DELETE' });
      message.success('Đã xoá quy định.');
      setSelected(null);
      await afterChange();
    } catch (e) {
      message.error(e.message);
    }
  };

  const runProbe = async (text: string) => {
    const query = text.trim();
    if (!query) return;
    setProbe(query);
    setProbing(true);
    setProbeError(null);
    try {
      setHits(await api<Rule[]>(`${BASE}/search?q=${encodeURIComponent(query)}`));
    } catch (e) {
      setHits(null);
      setProbeError(friendlyError(e.message));
    } finally {
      setProbing(false);
    }
  };

  const view = draft || current;
  const mentions = view ? mentionsOf(view) : [];
  const keywords = splitKeywords(view?.tu_khoa || '');

  const pane = (
    <Pane aria-label="Danh sách quy định chữ">
      <div className="top">
        <div style={{ display: 'flex', gap: 8 }}>
          <Input
            allowClear
            prefix={<SearchOutlined style={{ color: K.faint }} />}
            placeholder="Tìm quy định"
            aria-label="Tìm quy định"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <Btn $kind="primary" onClick={startNew} aria-label="Thêm quy định" title="Thêm quy định" style={{ padding: '0 10px' }}>
            <PlusOutlined />
          </Btn>
        </div>
        <Segments role="group" aria-label="Loại quy định">
          {(
            [
              ['all', 'Tất cả', 'Mọi quy định'],
              ['data', 'Gắn bảng', 'Quy định nhắc tới bảng / cột đã khai'],
              ['general', 'Chung', 'Kiến thức chung: địa chỉ, quy chế, thuật ngữ — không gắn bảng nào'],
            ] as [Scope, string, string][]
          ).map(([k, label, hint]) => (
            <button key={k} type="button" title={hint} aria-pressed={scope === k} onClick={() => setScope(k)}>
              {label}
              <b>{counts[k]}</b>
            </button>
          ))}
        </Segments>
      </div>
      <div className="list">
        {loading && !rules.length ? (
          <div className="empty">
            <Spin size="small" />
          </div>
        ) : error ? (
          <div className="empty">{error}</div>
        ) : (
          <>
            {draft && !draft.id && (
              <button type="button" className="item" aria-current>
                <span className="ic">
                  <PlusOutlined />
                </span>
                <span className="body">
                  <span className={`t${draft.tu_khoa ? '' : ' new'}`}>{draft.tu_khoa || 'Quy định mới'}</span>
                  <span className="s">Chưa lưu</span>
                </span>
                <span />
              </button>
            )}
            {!shown.length && !(draft && !draft.id) && (
              <div className="empty">{q ? `Không có quy định nào khớp “${q}”.` : 'Chưa có quy định nào.'}</div>
            )}
            {shown.map((r) => (
              <button
                type="button"
                key={r.id}
                className="item"
                aria-current={!(draft && !draft.id) && r.id === selected}
                onClick={() => pick(r.id)}
              >
                <span className="ic" title={linked[r.id] ? 'Gắn với bảng' : 'Kiến thức chung'}>
                  {linked[r.id] ? <TableOutlined /> : <ReadOutlined />}
                </span>
                <span className="body">
                  <span className="t">{r.tu_khoa}</span>
                  <span className="s">{oneLine(r.dinh_nghia_sql_logic)}</span>
                </span>
                <span />
              </button>
            ))}
          </>
        )}
      </div>
      <div className="foot">
        <IndexStatus ref={statusRef} apiBase={BASE} agentName="Node tìm quy định nghiệp vụ" variant="inline" />
      </div>
    </Pane>
  );

  const tester = (
    <Panel aria-labelledby="probe-title">
      <h3 id="probe-title">
        <ExperimentOutlined /> Thử câu hỏi
      </h3>
      <div className="foot" style={{ marginTop: 4 }}>
        Gõ câu như người dùng hỏi để xem chatbot sẽ đọc {SEARCH_LIMIT} quy định nào.
      </div>
      <Tester>
        <Input.Search
          placeholder="ví dụ: bao nhiêu sinh viên cận xuất sắc"
          aria-label="Câu hỏi thử"
          enterButton="Thử"
          loading={probing}
          value={probe}
          onChange={(e) => setProbe(e.target.value)}
          onSearch={runProbe}
        />
        {current && !draft && (
          <button type="button" className="quick" onClick={() => runProbe(current.tu_khoa)}>
            Tìm quy định gần giống quy định này
          </button>
        )}
        {probeError && (
          <Callout $tone="red">
            <WarningOutlined />
            <span>{probeError}</span>
          </Callout>
        )}
        {hits && !probeError && (
          <ol aria-label="Quy định chatbot sẽ đọc">
            {!hits.length && <li style={{ fontSize: 13, color: K.muted }}>Không tìm thấy quy định nào.</li>}
            {hits.map((h, i) => {
              const score = Math.max(0, Math.min(1, h.score ?? 0));
              return (
                <li key={h.id} className={h.id === selected && !draft ? 'self' : undefined}>
                  <button type="button" onClick={() => pick(h.id)} title={h.tu_khoa}>
                    <span className="n">{i + 1}</span>
                    <span style={{ minWidth: 0 }}>
                      <span className="tt">{h.tu_khoa}</span>
                      <span className="bar">
                        {h.score != null && (
                          <>
                            <i>
                              <b style={{ width: `${Math.round(score * 100)}%` }} />
                            </i>
                            {score.toFixed(2)}
                          </>
                        )}
                        {h.id === selected && !draft && <span className="tag">đang xem</span>}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </Tester>
      <div className="foot">
        Chatbot lấy {SEARCH_LIMIT} quy định gần nghĩa câu hỏi nhất rồi gửi kèm cho LLM. Hai quy định gần giống nhau thì
        nên gộp, tránh mâu thuẫn.
      </div>
    </Panel>
  );

  let detail: React.ReactNode;
  if (!view) {
    detail = (
      <Blank>
        <div>
          <h3>{loading ? 'Đang tải…' : 'Chưa chọn quy định'}</h3>
          {!loading && 'Chọn một quy định bên trái hoặc thêm quy định mới.'}
        </div>
      </Blank>
    );
  } else {
    detail = (
      <>
        <DetailHead>
          <div className="grow">
            <div className="kb-detail__title">
              {draft ? (draft.id ? 'Sửa quy định' : 'Thêm quy định') : current?.tu_khoa}
            </div>
            <div className="kb-detail__meta">
              {draft
                ? 'Lưu xong, quy định được nạp vào kho tìm kiếm để chatbot dùng.'
                : `Cập nhật ${formatTime(current?.updated_at)} · ${current?.dinh_nghia_sql_logic.length.toLocaleString('vi-VN')} ký tự`}
            </div>
          </div>
          {!draft && current && (
            <div className="actions">
              <Btn onClick={startEdit}>
                <EditOutlined /> Sửa
              </Btn>
              <Popconfirm
                title="Xoá quy định này?"
                okText="Xoá"
                cancelText="Huỷ"
                okButtonProps={{ danger: true }}
                onConfirm={remove}
              >
                <Btn $kind="danger" aria-label="Xoá quy định">
                  <DeleteOutlined /> Xoá
                </Btn>
              </Popconfirm>
            </div>
          )}
        </DetailHead>
        <Body>
          <Sheet>
            <Section aria-labelledby="tr-call">
              <header>
                <h3 id="tr-call">Cách người dùng gọi</h3>
                <p>Từ khoá và nội dung cùng được dùng để tìm quy định theo nghĩa câu hỏi.</p>
              </header>
              {draft ? (
                <Field>
                  <Input
                    autoFocus
                    placeholder="ví dụ: sinh viên cận xuất sắc, gần xuất sắc"
                    aria-label="Từ khoá"
                    value={draft.tu_khoa}
                    onChange={(e) => setDraft({ ...draft, tu_khoa: e.target.value })}
                  />
                  <small>Ngăn cách các cách gọi bằng dấu phẩy.</small>
                </Field>
              ) : null}
              <Chips style={{ marginTop: draft ? 10 : 0 }}>
                {keywords.length ? (
                  keywords.map((k) => <Chip key={k}>{k}</Chip>)
                ) : (
                  <span style={{ color: K.faint, fontSize: 13.5 }}>Chưa có từ khoá.</span>
                )}
              </Chips>
            </Section>

            <Section aria-labelledby="tr-body">
              <header>
                <h3 id="tr-body">Nội dung gửi cho chatbot</h3>
                <p>Viết cụ thể để làm theo được: điều kiện, cột, giá trị. Ngưỡng số nên khai ở tab Quy tắc có điều kiện.</p>
              </header>
              {draft ? (
                <>
                  <Input.TextArea
                    aria-label="Nội dung quy định"
                    autoSize={{ minRows: 8, maxRows: 24 }}
                    placeholder="ví dụ: Sinh viên cận xuất sắc là sinh viên có KqhtTichLuy.trungBinhThang4 từ 3.2 đến dưới 3.6."
                    value={draft.dinh_nghia_sql_logic}
                    onChange={(e) => setDraft({ ...draft, dinh_nghia_sql_logic: e.target.value })}
                  />
                  <Stat>
                    <span>Tên bảng / cột viết đúng như trong cơ sở dữ liệu sẽ được nhận ra.</span>
                    <span>{draft.dinh_nghia_sql_logic.length.toLocaleString('vi-VN')} ký tự</span>
                  </Stat>
                </>
              ) : (
                <RuleText text={current?.dinh_nghia_sql_logic || ''} tables={tables} />
              )}
            </Section>

            <Section aria-labelledby="tr-ref">
              <header>
                <h3 id="tr-ref">Nhắc tới trong dữ liệu</h3>
                <p>Bảng và cột đã khai ở trang Semantic Layer mà quy định này nói tới.</p>
              </header>
              {mentions.length ? (
                <div>
                  {mentions.map((m) => (
                    <Item key={m.table}>
                      <div className="k">
                        <a className="tlink" href={`/semantic-layer?domain=${domain}&table=${m.table}`} title={`Mở bảng ${m.table}`}>
                          {m.label}
                        </a>
                      </div>
                      <div className="v">
                        <Chips>
                          <Chip $tone="gray">
                            <TableOutlined />
                            <span className="code">{m.table}</span>
                          </Chip>
                          {m.columns.map((c) => (
                            <Chip key={c} $tone="blue">
                              <span className="code">{c}</span>
                            </Chip>
                          ))}
                        </Chips>
                      </div>
                    </Item>
                  ))}
                </div>
              ) : (
                <span style={{ color: K.muted, fontSize: 13.5 }}>
                  Không nhắc tới bảng nào — đây là kiến thức chung (địa chỉ, quy chế, cách hiểu một thuật ngữ).
                </span>
              )}
            </Section>
            {draft && (
              <SaveBar>
                <span className="note">{dirty ? 'Có thay đổi chưa lưu' : 'Chưa có thay đổi'}</span>
                <Btn onClick={cancel}>Huỷ</Btn>
                <Btn $kind="primary" onClick={save} disabled={saving || !dirty}>
                  {saving ? 'Đang lưu…' : draft.id ? 'Lưu thay đổi' : 'Thêm quy định'}
                </Btn>
              </SaveBar>
            )}
          </Sheet>
          <div>{tester}</div>
        </Body>
      </>
    );
  }

  return (
    <Split>
      {pane}
      <div style={{ minWidth: 0 }}>{detail}</div>
    </Split>
  );
}
