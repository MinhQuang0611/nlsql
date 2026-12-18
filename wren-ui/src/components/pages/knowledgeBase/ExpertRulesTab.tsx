import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import styled from 'styled-components';
import { Input, Modal, Popconfirm, Select, Spin, message } from 'antd';
import AutoComplete from 'antd/lib/auto-complete'; // src/import/antd.ts không xuất AutoComplete
import SearchOutlined from '@ant-design/icons/SearchOutlined';
import PlusOutlined from '@ant-design/icons/PlusOutlined';
import EditOutlined from '@ant-design/icons/EditOutlined';
import DeleteOutlined from '@ant-design/icons/DeleteOutlined';
import BranchesOutlined from '@ant-design/icons/BranchesOutlined';
import CheckOutlined from '@ant-design/icons/CheckOutlined';
import CloseOutlined from '@ant-design/icons/CloseOutlined';
import ExclamationCircleOutlined from '@ant-design/icons/ExclamationCircleOutlined';
import ReloadOutlined from '@ant-design/icons/ReloadOutlined';
import TableOutlined from '@ant-design/icons/TableOutlined';
import { Segments, TypeIcon } from '@/components/pages/semanticLayer/members';
import {
  ColumnDict,
  NAME_PATTERN,
  OPS,
  TableListItem,
  getTable,
  isNumericType,
  listTables,
  toSlug,
} from '@/components/pages/semanticLayer/api';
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
  Sentence,
  Sheet,
  Split,
  api,
  editorName,
  fold,
  formatTime,
} from './ui';

// Quy tắc có điều kiện (bảng expert_rule, API /api/v1/expert-rules): ngưỡng nghiệp vụ lưu thành cột / phép so / giá
// trị để luồng hỏi đáp tự điền vào kế hoạch và lint kiểm SQL — LLM không chép lại con số. Giống dimension "yesno"
// của Looker / segment của Cube: một điều kiện có tên, kèm kết luận khi thoả / không thoả.
type Scalar = string | number;

interface Condition {
  table: string;
  column: string;
  op: string;
  values: Scalar[];
  expr?: string;
}

interface Rule {
  id?: number;
  name: string;
  label: string;
  description?: string | null;
  conditions: Condition[];
  combine: 'AND' | 'OR';
  outcome_true: string;
  outcome_false?: string | null;
  exceptions?: string | null;
  synonyms: string[];
  examples: string[];
  updated_by?: string | null;
  updated_at?: string;
}

interface Count {
  key: string;
  table?: string;
  expr?: string;
  count?: number;
  total?: number;
  error?: string;
}

const BASE = '/api/v1/expert-rules';
const NO_VALUE_OPS = new Set(['IS NULL', 'IS NOT NULL']);
const MULTI_OPS = new Set(['IN', 'NOT IN']);
const OP_SIGN: Record<string, string> = { '>=': '≥', '<=': '≤', '!=': '≠' };

const emptyRule = (): Rule => ({
  name: '',
  label: '',
  description: '',
  conditions: [{ table: '', column: '', op: '<', values: [] }],
  combine: 'AND',
  outcome_true: '',
  outcome_false: '',
  exceptions: '',
  synonyms: [],
  examples: [],
});

const condKey = (r: Pick<Rule, 'conditions' | 'combine'>) =>
  JSON.stringify([
    r.combine,
    r.conditions.map((c) => [c.table, c.column, c.op, c.values]),
  ]);

const opLabel = (op: string) => OPS.find((o) => o.value === op)?.label || op;

const CondRow = styled.div`
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr) minmax(0, 1.25fr) 112px minmax(
      0,
      0.8fr
    ) 32px;
  gap: 8px;
  align-items: center;
  & + & {
    margin-top: 8px;
  }
  .j {
    font-size: 11px;
    font-weight: 600;
    color: ${K.blue};
    text-align: center;
  }
  @media (max-width: 900px) {
    grid-template-columns: 34px minmax(0, 1fr) minmax(0, 1fr);
    > :nth-child(4),
    > :nth-child(5) {
      grid-column: 2 / span 1;
    }
  }
`;

const Twin = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  align-items: start;
  gap: 16px;
  @media (max-width: 760px) {
    grid-template-columns: 1fr;
  }
`;

const Outcome = styled.div<{ $ok: boolean }>`
  display: flex;
  align-items: flex-start;
  gap: 10px;
  font-size: 14.5px;
  line-height: 1.5;
  color: ${(p) => (p.$ok ? K.ink : K.ink2)};
  .mark {
    width: 22px;
    height: 22px;
    flex-shrink: 0;
    display: inline-grid;
    place-items: center;
    border-radius: 50%;
    font-size: 11px;
    color: ${(p) => (p.$ok ? K.ok : K.muted)};
    background: ${(p) => (p.$ok ? K.okSoft : '#f2f4f7')};
  }
`;

const Examples = styled.ul`
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 6px;
  li {
    font-size: 14px;
    color: ${K.ink};
    padding-left: 14px;
    position: relative;
  }
  li::before {
    content: '';
    position: absolute;
    left: 0;
    top: 0.65em;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: #d0d5dd;
  }
`;

const Big = styled.div`
  margin-top: 8px;
  .n {
    font-size: 30px;
    font-weight: 600;
    letter-spacing: -0.02em;
    line-height: 1.15;
    font-variant-numeric: tabular-nums;
  }
  .of {
    margin-top: 2px;
    font-size: 13px;
    color: ${K.muted};
  }
  .meter {
    margin-top: 14px;
    height: 8px;
    border-radius: 4px;
    background: #f2f4f7;
    overflow: hidden;
  }
  .meter b {
    display: block;
    height: 100%;
    min-width: 2px;
    background: ${K.ok};
    border-radius: 4px;
  }
  .pct {
    display: flex;
    justify-content: space-between;
    margin-top: 6px;
    font-size: 12.5px;
    color: ${K.muted};
    font-variant-numeric: tabular-nums;
  }
  code {
    display: block;
    margin-top: 14px;
    padding-top: 12px;
    border-top: 1px solid ${K.line};
    font-family: ${K.mono};
    font-size: 12px;
    color: ${K.blue};
    overflow-wrap: anywhere;
  }
`;

interface Props {
  domain: string;
  domains: string[];
  onDomain: (d: string) => void;
  onCount?: (n: number) => void;
}

export default function ExpertRulesTab({ domain, onCount }: Props) {
  const [rules, setRules] = useState<Rule[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tables, setTables] = useState<TableListItem[]>([]);
  const [cols, setCols] = useState<Record<string, ColumnDict[]>>({});
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<number | null>(null);
  const [draft, setDraft] = useState<Rule | null>(null);
  const [saving, setSaving] = useState(false);
  const [count, setCount] = useState<Count | null>(null);
  const [counting, setCounting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api<Rule[]>(`${BASE}?domain=${domain}`);
      setRules(list);
      onCount?.(list.length);
      return list;
    } catch (e) {
      setError(e.message);
      return [] as Rule[];
    } finally {
      setLoading(false);
    }
  }, [domain, onCount]);

  useEffect(() => {
    setSelected(null);
    setDraft(null);
    setCols({});
    load();
    listTables(domain)
      .then((list) => setTables(list.filter((t) => t.saved)))
      .catch(() => setTables([]));
  }, [domain, load]);

  const requested = useRef<Set<string>>(new Set());
  const loadCols = useCallback(
    (table: string) => {
      if (!table || requested.current.has(`${domain}:${table}`)) return;
      requested.current.add(`${domain}:${table}`);
      getTable(domain, table)
        .then((d) => setCols((p) => ({ ...p, [table]: d.columns || [] })))
        .catch(() => setCols((p) => ({ ...p, [table]: [] })));
    },
    [domain],
  );

  useEffect(() => {
    rules.forEach((r) => r.conditions.forEach((c) => loadCols(c.table)));
  }, [rules, loadCols]);

  const tableLabel = (t: string) => {
    const x = tables.find((y) => y.dataset_name === t);
    return x?.display_name || x?.excel_desc || t;
  };
  const colOf = (c: Condition) =>
    (cols[c.table] || []).find((x) => x.column_name === c.column);
  const colName = (c: Condition) => colOf(c)?.display_name || c.column;

  const summary = (r: Rule) =>
    r.conditions
      .map((c) =>
        NO_VALUE_OPS.has(c.op)
          ? `${colName(c)} ${opLabel(c.op)}`
          : `${colName(c)} ${OP_SIGN[c.op] || c.op} ${c.values.join(', ')}`,
      )
      .join(r.combine === 'AND' ? ' và ' : ' hoặc ');

  const shown = useMemo(() => {
    const needle = fold(q);
    return rules.filter(
      (r) =>
        !needle ||
        fold(
          `${r.label} ${r.name} ${r.outcome_true} ${r.synonyms.join(' ')} ${r.description || ''}`,
        ).includes(needle),
    );
  }, [rules, q]);

  useEffect(() => {
    if (draft && !draft.id) return;
    if (!shown.length) return;
    if (selected == null || !shown.some((r) => r.id === selected))
      setSelected(shown[0].id ?? null);
  }, [shown, selected, draft]);

  const current = rules.find((r) => r.id === selected) || null;
  const view = draft || current;
  const dirty =
    !!draft &&
    JSON.stringify(draft) !== JSON.stringify(draft.id ? current : emptyRule());

  // Đếm số dòng thoả quy tắc trên dữ liệu thật (ClickHouse, ~40ms). Tự đếm khi xem; khi sửa thì bấm "Đếm thử".
  const runCount = useCallback(
    async (r: Rule) => {
      const key = condKey(r);
      const conds = r.conditions.filter((c) => c.table && c.column);
      if (!conds.length)
        return setCount({ key, error: 'Chưa có điều kiện để đếm.' });
      setCounting(true);
      try {
        const res = await api<{
          table: string;
          expr: string;
          count: number;
          total: number;
        }>(`${BASE}/test?domain=${domain}`, {
          method: 'POST',
          body: JSON.stringify({ conditions: wire(conds), combine: r.combine }),
        });
        setCount({ key, ...res });
      } catch (e) {
        setCount({ key, error: e.message });
      } finally {
        setCounting(false);
      }
    },
    [domain],
  );

  const currentKey = current ? condKey(current) : '';
  useEffect(() => {
    if (current && !draft) runCount(current);
  }, [currentKey, draft == null]); // eslint-disable-line react-hooks/exhaustive-deps

  const guard = (go: () => void) => {
    if (!dirty) return go();
    Modal.confirm({
      title: 'Bỏ thay đổi chưa lưu?',
      content: 'Quy tắc đang sửa có thay đổi chưa lưu.',
      okText: 'Bỏ thay đổi',
      cancelText: 'Ở lại',
      okButtonProps: { danger: true },
      onOk: go,
    });
  };

  const pick = (id?: number) =>
    guard(() => {
      setDraft(null);
      setSelected(id ?? null);
    });

  const startNew = () =>
    guard(() => {
      setDraft(emptyRule());
      setSelected(null);
      setCount(null);
    });

  const startEdit = () => {
    if (!current) return;
    const copy: Rule = JSON.parse(JSON.stringify(current));
    copy.conditions = copy.conditions.map(({ table, column, op, values }) => ({
      table,
      column,
      op,
      values,
    }));
    setDraft(copy);
  };

  const cancel = () => {
    setDraft(null);
    if (selected == null && shown.length) setSelected(shown[0].id ?? null);
  };

  const patch = (p: Partial<Rule>) => setDraft((r) => (r ? { ...r, ...p } : r));
  const patchCond = (i: number, p: Partial<Condition>) => {
    if (!draft) return;
    const conditions = draft.conditions.slice();
    conditions[i] = { ...conditions[i], ...p };
    patch({ conditions });
  };
  // Ô ngưỡng giữ nguyên chữ đang gõ ("3." để gõ tiếp "3.25"); chỉ đổi sang số khi gửi đi (lưu / đếm thử).
  const cast = (c: Condition, v: Scalar): Scalar => {
    const t = String(v).trim();
    return isNumericType(colOf(c)?.data_type) && t !== '' && !isNaN(Number(t))
      ? Number(t)
      : v;
  };
  const wire = (conds: Condition[]) =>
    conds.map((c) => ({
      table: c.table,
      column: c.column,
      op: c.op,
      values: c.values.map((v) => cast(c, v)),
    }));

  const save = async () => {
    if (!draft) return;
    if (!draft.label.trim()) return message.error('Nhập tên hiển thị.');
    if (!NAME_PATTERN.test(draft.name))
      return message.error(
        'Tên mã chỉ gồm chữ thường không dấu, số, gạch dưới.',
      );
    if (!draft.outcome_true.trim())
      return message.error('Nhập kết luận khi thoả điều kiện.');
    setSaving(true);
    try {
      const body = JSON.stringify({
        ...draft,
        conditions: wire(draft.conditions),
        updated_by: editorName(),
      });
      const saved = draft.id
        ? await api<Rule>(`${BASE}/${draft.id}`, { method: 'PUT', body })
        : await api<Rule>(`${BASE}?domain=${domain}`, { method: 'POST', body });
      message.success('Đã lưu quy tắc.');
      setDraft(null);
      await load();
      setSelected(saved.id ?? null);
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
      message.success('Đã xoá quy tắc.');
      setSelected(null);
      await load();
    } catch (e) {
      message.error(e.message);
    }
  };

  const tableOptions = tables.map((t) => ({
    value: t.dataset_name,
    label: `${t.display_name || t.excel_desc || t.dataset_name} · ${t.dataset_name}`,
  }));

  const pane = (
    <Pane aria-label="Danh sách quy tắc có điều kiện">
      <div className="top">
        <div style={{ display: 'flex', gap: 8 }}>
          <Input
            allowClear
            prefix={<SearchOutlined style={{ color: K.faint }} />}
            placeholder="Tìm quy tắc"
            aria-label="Tìm quy tắc"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <Btn
            $kind="primary"
            onClick={startNew}
            aria-label="Thêm quy tắc"
            title="Thêm quy tắc"
            style={{ padding: '0 10px' }}
          >
            <PlusOutlined />
          </Btn>
        </div>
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
                  <span className={`t${draft.label ? '' : ' new'}`}>
                    {draft.label || 'Quy tắc mới'}
                  </span>
                  <span className="s">Chưa lưu</span>
                </span>
                <span />
              </button>
            )}
            {!shown.length && !(draft && !draft.id) && (
              <div className="empty">
                {q
                  ? `Không có quy tắc nào khớp “${q}”.`
                  : 'Chưa có quy tắc nào.'}
              </div>
            )}
            {shown.map((r) => (
              <button
                type="button"
                key={r.id}
                className="item"
                aria-current={!(draft && !draft.id) && r.id === selected}
                onClick={() => pick(r.id)}
              >
                <span className="ic">
                  <BranchesOutlined />
                </span>
                <span className="body">
                  <span className="t">{r.label}</span>
                  <span className="s">{summary(r)}</span>
                </span>
                <span />
              </button>
            ))}
          </>
        )}
      </div>
      <div className="foot">
        Ngưỡng ở đây được đưa thẳng vào truy vấn — LLM không chép lại con số.
      </div>
    </Pane>
  );

  const countPanel = (r: Rule) => {
    const fresh = count && count.key === condKey(r) ? count : null;
    const pct = fresh?.total ? (100 * (fresh.count || 0)) / fresh.total : 0;
    return (
      <Panel aria-labelledby="er-count">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <h3
            id="er-count"
            style={{ margin: 0, fontSize: 13, fontWeight: 500, color: K.muted }}
          >
            Trong dữ liệu hiện tại
          </h3>
          <Btn className="sm" onClick={() => runCount(r)} disabled={counting}>
            <ReloadOutlined spin={counting} /> {draft ? 'Đếm thử' : 'Đếm lại'}
          </Btn>
        </div>
        {fresh?.error ? (
          <Callout
            $tone={/cùng một bảng|Chưa có/.test(fresh.error) ? 'gray' : 'red'}
            style={{ marginTop: 12 }}
          >
            <ExclamationCircleOutlined />
            <span>{fresh.error}</span>
          </Callout>
        ) : fresh ? (
          <Big>
            <div className="n">
              {(fresh.count || 0).toLocaleString('vi-VN')}
            </div>
            <div className="of">
              trên {(fresh.total || 0).toLocaleString('vi-VN')} dòng ·{' '}
              {tableLabel(fresh.table || '')}
            </div>
            <div className="meter" aria-hidden>
              <b style={{ width: `${Math.min(100, pct)}%` }} />
            </div>
            <div className="pct">
              <span>thoả quy tắc</span>
              <span>
                {pct.toLocaleString('vi-VN', {
                  maximumFractionDigits: pct < 1 ? 2 : 1,
                })}
                %
              </span>
            </div>
            <code>{fresh.expr}</code>
          </Big>
        ) : (
          <div className="foot">
            {counting
              ? 'Đang đếm…'
              : draft
                ? 'Bấm “Đếm thử” để xem điều kiện khớp bao nhiêu dòng.'
                : 'Chưa đếm.'}
          </div>
        )}
        <div className="foot">
          Kết quả lệch xa kỳ vọng thường do sai cột hoặc sai thang điểm. Đếm thử
          chỉ làm được khi mọi điều kiện cùng một bảng.
        </div>
      </Panel>
    );
  };

  const readSheet = (r: Rule) => {
    const table = r.conditions[0]?.table;
    return (
      <Sheet>
        <Section aria-labelledby="er-when">
          <header>
            <h3 id="er-when">Điều kiện</h3>
            <p>
              Ngưỡng lấy theo quy chế. Câu hỏi “có bị / có đủ / bao nhiêu…” về
              quy tắc này dùng đúng điều kiện dưới đây.
            </p>
          </header>
          {table && (
            <Item>
              <div className="k">Bảng</div>
              <div className="v">
                <Chips>
                  <Chip
                    as="a"
                    href={`/semantic-layer?domain=${domain}&table=${table}`}
                    title={`Mở bảng ${table}`}
                  >
                    <TableOutlined />
                    {tableLabel(table)}
                    <span className="code">{table}</span>
                  </Chip>
                </Chips>
              </div>
            </Item>
          )}
          <Item>
            <div className="k">
              {r.conditions.length > 1
                ? r.combine === 'AND'
                  ? 'Thoả tất cả'
                  : 'Thoả một trong'
                : 'Khi'}
            </div>
            <div className="v">
              <Sentence>
                {r.conditions.map((c, i) => {
                  const col = colOf(c);
                  return (
                    <div className="cond" key={i}>
                      {i > 0 && (
                        <span className="join">
                          {r.combine === 'AND' ? 'VÀ' : 'HOẶC'}
                        </span>
                      )}
                      <span className="field" title={`${c.table}.${c.column}`}>
                        <TypeIcon
                          dataType={col?.data_type}
                          role={col?.semantic_role}
                        />
                        {colName(c)}
                        {c.table !== table && (
                          <span className="tb">· {tableLabel(c.table)}</span>
                        )}
                      </span>
                      <span className="op">{opLabel(c.op)}</span>
                      {!NO_VALUE_OPS.has(c.op) &&
                        c.values.map((v) => (
                          <span className="val" key={String(v)}>
                            {String(v)}
                          </span>
                        ))}
                    </div>
                  );
                })}
              </Sentence>
            </div>
          </Item>
        </Section>

        <Section aria-labelledby="er-then">
          <header>
            <h3 id="er-then">Kết luận</h3>
            <p>Câu trả lời dùng đúng các câu này, kèm số liệu thật.</p>
          </header>
          <Item>
            <div className="k">Khi thoả</div>
            <div className="v">
              <Outcome $ok>
                <span className="mark">
                  <CheckOutlined />
                </span>
                {r.outcome_true}
              </Outcome>
            </div>
          </Item>
          <Item>
            <div className="k">Khi không thoả</div>
            <div className="v">
              {r.outcome_false ? (
                <Outcome $ok={false}>
                  <span className="mark">
                    <CloseOutlined />
                  </span>
                  {r.outcome_false}
                </Outcome>
              ) : (
                <span className="none">Không khai</span>
              )}
            </div>
          </Item>
          <Item>
            <div className="k">Luôn nhắc</div>
            <div className="v">
              {r.exceptions ? (
                <Callout>
                  <ExclamationCircleOutlined />
                  <span>{r.exceptions}</span>
                </Callout>
              ) : (
                <span className="none">Không có ngoại lệ</span>
              )}
            </div>
          </Item>
        </Section>

        <Section aria-labelledby="er-ask">
          <header>
            <h3 id="er-ask">Cách người dùng hỏi</h3>
          </header>
          <Item>
            <div className="k">Cách gọi</div>
            <div className="v">
              {r.synonyms.length ? (
                <Chips>
                  {r.synonyms.map((s) => (
                    <Chip key={s}>{s}</Chip>
                  ))}
                </Chips>
              ) : (
                <span className="none">Chưa có</span>
              )}
            </div>
          </Item>
          <Item>
            <div className="k">Câu hỏi mẫu</div>
            <div className="v">
              {r.examples.length ? (
                <Examples>
                  {r.examples.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </Examples>
              ) : (
                <span className="none">Chưa có</span>
              )}
            </div>
          </Item>
        </Section>

        <Section aria-labelledby="er-note">
          <header>
            <h3 id="er-note">Căn cứ và ghi chú</h3>
          </header>
          {r.description ? (
            <div
              style={{
                fontSize: 14.5,
                lineHeight: 1.7,
                whiteSpace: 'pre-wrap',
              }}
            >
              {r.description}
            </div>
          ) : (
            <span style={{ color: K.faint, fontSize: 13.5 }}>
              Chưa ghi căn cứ (điều khoản quy chế, nguồn ngưỡng).
            </span>
          )}
        </Section>
      </Sheet>
    );
  };

  const editSheet = (r: Rule) => (
    <Sheet>
      <Section aria-labelledby="ere-name">
        <header>
          <h3 id="ere-name">Tên</h3>
        </header>
        <Twin>
          <Field>
            <span>Tên hiển thị</span>
            <Input
              autoFocus
              placeholder="ví dụ: Cảnh báo học vụ"
              value={r.label}
              onChange={(e) => patch({ label: e.target.value })}
            />
          </Field>
          <Field>
            <span>Tên mã</span>
            <div style={{ display: 'flex', gap: 8 }}>
              <Input
                status={
                  r.name && !NAME_PATTERN.test(r.name) ? 'error' : undefined
                }
                placeholder="ví dụ: canh_bao_hoc_vu"
                value={r.name}
                style={{ fontFamily: K.mono }}
                onChange={(e) => patch({ name: e.target.value })}
              />
              <Btn
                type="button"
                onClick={() => patch({ name: toSlug(r.label) })}
                disabled={!r.label}
              >
                Tạo từ tên
              </Btn>
            </div>
            <small>Chữ thường không dấu, số, gạch dưới.</small>
          </Field>
        </Twin>
      </Section>

      <Section aria-labelledby="ere-when">
        <header
          style={{
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <h3 id="ere-when">Điều kiện</h3>
            <p style={{ margin: '2px 0 0', fontSize: 13, color: K.muted }}>
              Ngưỡng lấy theo quy chế.
            </p>
          </div>
          {r.conditions.length > 1 && (
            <Segments role="group" aria-label="Cách nối điều kiện">
              <button
                type="button"
                aria-pressed={r.combine === 'AND'}
                onClick={() => patch({ combine: 'AND' })}
              >
                Thoả tất cả (VÀ)
              </button>
              <button
                type="button"
                aria-pressed={r.combine === 'OR'}
                onClick={() => patch({ combine: 'OR' })}
              >
                Thoả một trong (HOẶC)
              </button>
            </Segments>
          )}
        </header>
        {r.conditions.map((c, i) => {
          const columns = cols[c.table] || [];
          const col = colOf(c);
          const samples = (col?.sample_values || [])
            .filter((v) => v !== null)
            .map((v) => String(v));
          return (
            <CondRow key={i}>
              <span className="j">
                {i === 0 ? 'Khi' : r.combine === 'AND' ? 'VÀ' : 'HOẶC'}
              </span>
              <Select
                showSearch
                optionFilterProp="label"
                placeholder="Bảng"
                aria-label={`Bảng của điều kiện ${i + 1}`}
                options={tableOptions}
                value={c.table || undefined}
                onChange={(table) => {
                  patchCond(i, { table, column: '', values: [] });
                  loadCols(table);
                }}
              />
              <Select
                showSearch
                optionFilterProp="label"
                placeholder="Cột"
                aria-label={`Cột của điều kiện ${i + 1}`}
                disabled={!c.table}
                options={columns.map((x) => ({
                  value: x.column_name,
                  label: `${x.display_name || x.column_name} · ${x.column_name}`,
                }))}
                value={c.column || undefined}
                onChange={(column) => patchCond(i, { column, values: [] })}
              />
              <Select
                aria-label={`Phép so của điều kiện ${i + 1}`}
                options={OPS}
                value={c.op}
                onChange={(op) =>
                  patchCond(i, {
                    op,
                    values: NO_VALUE_OPS.has(op) ? [] : c.values,
                  })
                }
              />
              {NO_VALUE_OPS.has(c.op) ? (
                <span />
              ) : MULTI_OPS.has(c.op) ? (
                <Select
                  mode="tags"
                  aria-label={`Giá trị của điều kiện ${i + 1}`}
                  placeholder="gõ rồi Enter"
                  options={samples.map((v) => ({ value: v }))}
                  value={c.values.map(String)}
                  onChange={(v: string[]) => patchCond(i, { values: v })}
                />
              ) : (
                <AutoComplete
                  options={samples.map((v) => ({ value: v }))}
                  filterOption={(input, o) =>
                    String(o?.value || '')
                      .toLowerCase()
                      .includes(input.toLowerCase())
                  }
                  value={c.values.length ? String(c.values[0]) : ''}
                  onChange={(v: string) =>
                    patchCond(i, { values: v === '' ? [] : [v] })
                  }
                >
                  <Input
                    aria-label={`Giá trị của điều kiện ${i + 1}`}
                    placeholder="ngưỡng"
                  />
                </AutoComplete>
              )}
              {r.conditions.length > 1 ? (
                <Btn
                  type="button"
                  $kind="quiet"
                  aria-label={`Xoá điều kiện ${i + 1}`}
                  style={{ padding: 0, width: 32, justifyContent: 'center' }}
                  onClick={() =>
                    patch({
                      conditions: r.conditions.filter((_, j) => j !== i),
                    })
                  }
                >
                  <DeleteOutlined />
                </Btn>
              ) : (
                <span />
              )}
            </CondRow>
          );
        })}
        <div
          style={{ display: 'flex', gap: 8, marginTop: 12, paddingLeft: 42 }}
        >
          <Btn
            type="button"
            className="sm"
            onClick={() =>
              patch({
                conditions: [
                  ...r.conditions,
                  {
                    table: r.conditions[0]?.table || '',
                    column: '',
                    op: '=',
                    values: [],
                  },
                ],
              })
            }
          >
            <PlusOutlined /> Thêm điều kiện
          </Btn>
        </div>
      </Section>

      <Section aria-labelledby="ere-then">
        <header>
          <h3 id="ere-then">Kết luận</h3>
        </header>
        <Twin>
          <Field>
            <span>Khi thoả điều kiện</span>
            <Input
              placeholder="ví dụ: Bị cảnh báo học vụ"
              value={r.outcome_true}
              onChange={(e) => patch({ outcome_true: e.target.value })}
            />
          </Field>
          <Field>
            <span>Khi không thoả (tuỳ chọn)</span>
            <Input
              placeholder="ví dụ: Không bị cảnh báo"
              value={r.outcome_false || ''}
              onChange={(e) => patch({ outcome_false: e.target.value })}
            />
          </Field>
        </Twin>
        <Field style={{ marginTop: 14 }}>
          <span>Luôn nhắc khi trả lời (ngoại lệ, tuỳ chọn)</span>
          <Input.TextArea
            autoSize={{ minRows: 2, maxRows: 6 }}
            placeholder="ví dụ: Sinh viên chưa có kết quả tích luỹ thì không kết luận được."
            value={r.exceptions || ''}
            onChange={(e) => patch({ exceptions: e.target.value })}
          />
        </Field>
      </Section>

      <Section aria-labelledby="ere-ask">
        <header>
          <h3 id="ere-ask">Cách người dùng hỏi</h3>
        </header>
        <Twin>
          <Field>
            <span>Cách gọi (gõ rồi Enter)</span>
            <Select
              mode="tags"
              open={false}
              tokenSeparators={[',']}
              placeholder="ví dụ: cảnh báo học vụ, bị cảnh báo"
              value={r.synonyms}
              onChange={(v: string[]) => patch({ synonyms: v })}
            />
          </Field>
          <Field>
            <span>Câu hỏi mẫu (gõ rồi Enter)</span>
            <Select
              mode="tags"
              open={false}
              placeholder="ví dụ: sinh viên X có bị cảnh báo không"
              value={r.examples}
              onChange={(v: string[]) => patch({ examples: v })}
            />
          </Field>
        </Twin>
      </Section>

      <Section aria-labelledby="ere-note">
        <header>
          <h3 id="ere-note">Căn cứ và ghi chú</h3>
        </header>
        <Input.TextArea
          aria-label="Căn cứ và ghi chú"
          autoSize={{ minRows: 2, maxRows: 8 }}
          placeholder="ví dụ: Điều 12 quy chế đào tạo — cảnh báo khi điểm TB học kỳ dưới 1.0"
          value={r.description || ''}
          onChange={(e) => patch({ description: e.target.value })}
        />
      </Section>
      <SaveBar>
        <span className="note">
          {dirty ? 'Có thay đổi chưa lưu' : 'Chưa có thay đổi'}
        </span>
        <Btn onClick={cancel}>Huỷ</Btn>
        <Btn $kind="primary" onClick={save} disabled={saving || !dirty}>
          {saving ? 'Đang lưu…' : r.id ? 'Lưu thay đổi' : 'Thêm quy tắc'}
        </Btn>
      </SaveBar>
    </Sheet>
  );

  let detail: React.ReactNode;
  if (!view) {
    detail = (
      <Blank>
        <div>
          <h3>{loading ? 'Đang tải…' : 'Chưa có quy tắc'}</h3>
          {!loading &&
            'Thêm quy tắc cho các ngưỡng như cảnh báo học vụ, xếp loại học lực.'}
        </div>
      </Blank>
    );
  } else {
    detail = (
      <>
        <DetailHead>
          <div className="grow">
            <div className="kb-detail__title">
              {draft
                ? draft.id
                  ? draft.label || 'Sửa quy tắc'
                  : 'Thêm quy tắc'
                : view.label}
              {!draft && <span className="kb-detail__code">{view.name}</span>}
            </div>
            <div className="kb-detail__meta">
              {draft
                ? 'Điều kiện viết bằng cột và ngưỡng cụ thể để hệ thống tự kiểm với dữ liệu.'
                : `Cập nhật ${formatTime(view.updated_at)}${view.updated_by ? ` bởi ${view.updated_by}` : ''}`}
            </div>
          </div>
          {!draft && (
            <div className="actions">
              <Btn onClick={startEdit}>
                <EditOutlined /> Sửa
              </Btn>
              <Popconfirm
                title={`Xoá quy tắc “${view.label}”?`}
                okText="Xoá"
                cancelText="Huỷ"
                okButtonProps={{ danger: true }}
                onConfirm={remove}
              >
                <Btn $kind="danger" aria-label="Xoá quy tắc">
                  <DeleteOutlined /> Xoá
                </Btn>
              </Popconfirm>
            </div>
          )}
        </DetailHead>
        <Body>
          {draft ? editSheet(draft) : readSheet(view)}
          <div>{countPanel(view)}</div>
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
