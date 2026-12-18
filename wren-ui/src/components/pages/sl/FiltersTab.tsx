import { useEffect, useMemo, useRef, useState } from 'react';
import styled from 'styled-components';
import { Input, Modal, Select, Spin } from 'antd';
import SearchOutlined from '@ant-design/icons/SearchOutlined';
import PlusOutlined from '@ant-design/icons/PlusOutlined';
import DeleteOutlined from '@ant-design/icons/DeleteOutlined';
import CloseOutlined from '@ant-design/icons/CloseOutlined';
import ReloadOutlined from '@ant-design/icons/ReloadOutlined';
import WarningOutlined from '@ant-design/icons/WarningOutlined';
import FilterOutlined from '@ant-design/icons/FilterOutlined';
import {
  ColumnDict,
  Condition,
  FilterDef,
  MetricDef,
  NAME_PATTERN,
  OPS,
  Op,
  Scalar,
  ValuesOut,
  getValues,
  isNumericType,
  testFilter,
  toSlug,
} from '@/components/pages/semanticLayer/api';
import { KIND, T } from '@/components/pages/explore/theme';
import { Btn, Card, Code, Detail, List, Result, Split, fold, yamlLines } from './kit';
import { Glyph } from './roles';

// Tab "Điều kiện lọc" (segment của Cube / filter có tên của Looker): danh sách hiện câu điều kiện đọc được; chi tiết là
// bộ dựng "[cột] [phép so] [giá trị]" (gợi ý giá trị từ dữ liệu thật) hoặc SQL tự viết, số dòng khớp tính trên dữ liệu
// thật, chỉ tiêu đang dùng, và định nghĩa dạng segments của Cube. Đổi tên mã thì chỉ tiêu đang dùng tự đổi theo.
const NO_VALUE_OPS = new Set(['IS NULL', 'IS NOT NULL']);
const MULTI_OPS = new Set(['IN', 'NOT IN']);
const QUICK_VALUES_LIMIT = 50;

const Conds = styled.div`
  display: grid;
  gap: 8px;
  .c {
    display: grid;
    grid-template-columns: 34px minmax(0, 1.2fr) 140px minmax(0, 1.4fr) 32px;
    gap: 8px;
    align-items: center;
  }
  .j {
    font-size: 11px;
    font-weight: 600;
    color: #1967d2;
    text-align: center;
  }
  .x {
    appearance: none;
    width: 32px;
    height: 32px;
    display: inline-grid;
    place-items: center;
    border: 0;
    border-radius: 6px;
    background: none;
    color: ${T.text3};
    cursor: pointer;
  }
  .x:hover {
    background: ${T.hover};
    color: ${T.text};
  }
  @media (max-width: 900px) {
    .c {
      grid-template-columns: 34px minmax(0, 1fr) 32px;
    }
    .c > :nth-child(3),
    .c > :nth-child(4) {
      grid-column: 2 / span 1;
    }
  }
`;

const Mode = styled.div`
  display: inline-flex;
  padding: 2px;
  margin-bottom: 12px;
  border: 1px solid ${T.line};
  border-radius: 999px;
  button {
    appearance: none;
    height: 28px;
    padding: 0 14px;
    border: 0;
    border-radius: 999px;
    background: none;
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    color: ${T.text2};
    cursor: pointer;
  }
  button[aria-pressed='true'] {
    color: #174ea6;
    background: #e8f0fe;
  }
`;

const Used = styled.ul`
  list-style: none;
  margin: 0;
  padding: 10px 16px 14px;
  display: grid;
  gap: 8px;
  li {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
  }
  li code {
    margin-left: auto;
    font-family: ${T.mono};
    font-size: 11.5px;
    color: ${T.text2};
  }
`;

const lit = (v: Scalar, numeric: boolean) => (numeric ? String(v) : `'${String(v).replace(/'/g, "''")}'`);

export function filterSql(f: FilterDef, columns: ColumnDict[]): string {
  if (f.mode === 'raw') return f.expr || '';
  const num = (c: string) => isNumericType(columns.find((x) => x.column_name === c)?.data_type);
  return f.conditions
    .filter((c) => c.column)
    .map((c) => {
      if (NO_VALUE_OPS.has(c.op)) return `${c.column} ${c.op}`;
      if (MULTI_OPS.has(c.op)) return `${c.column} ${c.op} (${c.values.map((v) => lit(v, num(c.column))).join(', ')})`;
      return `${c.column} ${c.op} ${c.values.length ? lit(c.values[0], num(c.column)) : '?'}`;
    })
    .join(' AND ');
}

const opLabel = (op: string) => OPS.find((o) => o.value === op)?.label || op;

export function filterSentence(f: FilterDef, columns: ColumnDict[]): string {
  if (f.mode === 'raw') return f.expr || 'SQL tự viết';
  const name = (c: string) => columns.find((x) => x.column_name === c)?.display_name || c;
  return (
    f.conditions
      .filter((c) => c.column)
      .map((c) => `${name(c.column)} ${opLabel(c.op)}${NO_VALUE_OPS.has(c.op) ? '' : ` ${c.values.join(', ') || '…'}`}`)
      .join(' và ') || 'Chưa có điều kiện'
  );
}

function problemOf(f: FilterDef, all: FilterDef[], index: number): string | null {
  if (!f.name) return 'Chưa có tên mã.';
  if (!NAME_PATTERN.test(f.name)) return 'Tên mã chỉ gồm chữ thường không dấu, số, gạch dưới.';
  if (all.some((x, i) => i !== index && x.name === f.name)) return 'Tên mã trùng với điều kiện khác.';
  if (f.mode === 'raw') return f.expr?.trim() ? null : 'Chưa viết SQL.';
  const conds = f.conditions.filter((c) => c.column);
  if (!conds.length) return 'Chưa có điều kiện nào.';
  const empty = conds.find((c) => !NO_VALUE_OPS.has(c.op) && !c.values.length);
  return empty ? `Điều kiện trên ${empty.column} chưa có giá trị.` : null;
}

interface Props {
  domain: string;
  table: string;
  filters: FilterDef[];
  metrics: MetricDef[];
  columns: ColumnDict[];
  onChange: (filters: FilterDef[]) => void;
  focus?: string | null; // tên mã cần chọn sẵn (từ màn hình kiểm tra mô hình)
  onMetrics: (metrics: MetricDef[]) => void;
}

export default function FiltersTab({ domain, table, filters, metrics, columns, onChange, onMetrics, focus }: Props) {
  const [sel, setSel] = useState(0);
  const [q, setQ] = useState('');
  const [scope, setScope] = useState<'all' | 'used' | 'unused' | 'raw'>('all');
  const [values, setValues] = useState<Record<string, ValuesOut>>({});
  const [test, setTest] = useState<{ count?: number; total?: number; expr?: string; err?: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const loading = useRef<Set<string>>(new Set());

  useEffect(() => {
    setSel(0);
    setValues({});
    loading.current = new Set();
  }, [table]);
  useEffect(() => {
    const i = focus ? filters.findIndex((x) => x.name === focus) : -1;
    if (i >= 0) setSel(i);
  }, [focus, table]); // eslint-disable-line react-hooks/exhaustive-deps

  const f = filters[sel] || null;
  const usedBy = (name: string) => metrics.filter((m) => name && m.default_filters.includes(name));
  const problems = useMemo(() => filters.map((x, i) => problemOf(x, filters, i)), [filters]);
  const counts = {
    all: filters.length,
    used: filters.filter((x) => usedBy(x.name).length).length,
    unused: filters.filter((x) => !usedBy(x.name).length).length,
    raw: filters.filter((x) => x.mode === 'raw').length,
  };

  const needle = fold(q.trim());
  const shown = filters
    .map((x, i) => ({ x, i }))
    .filter(({ x }) =>
      scope === 'all' ? true : scope === 'raw' ? x.mode === 'raw' : scope === 'used' ? usedBy(x.name).length > 0 : !usedBy(x.name).length,
    )
    .filter(({ x }) => !needle || fold(`${x.description} ${x.name} ${x.synonyms.join(' ')} ${filterSentence(x, columns)}`).includes(needle));

  const loadValues = (column: string) => {
    if (!column || values[column] || loading.current.has(column)) return;
    if (columns.find((c) => c.column_name === column)?.is_pii) return;
    loading.current.add(column);
    getValues(domain, table, column, { limit: QUICK_VALUES_LIMIT })
      .then((r) => setValues((v) => ({ ...v, [column]: r })))
      .catch(() => undefined);
  };
  useEffect(() => {
    f?.conditions.forEach((c) => loadValues(c.column));
  }, [sel, f?.conditions.map((c) => c.column).join()]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (target: FilterDef | null) => {
    if (!target || problemOf(target, filters, sel)) return setTest(null);
    setTesting(true);
    try {
      setTest(await testFilter(domain, table, target));
    } catch (e) {
      setTest({ err: e.message });
    } finally {
      setTesting(false);
    }
  };
  const key = f ? JSON.stringify([f.mode, f.conditions, f.expr]) : '';
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    setTest(null);
    timer.current = setTimeout(() => run(f), 600);
    return () => timer.current && clearTimeout(timer.current);
  }, [key, sel, table]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (patch: Partial<FilterDef>) => {
    const next = filters.map((x, i) => (i === sel ? { ...x, ...patch } : x));
    onChange(next);
    // Đổi tên mã: chỉ tiêu đang dùng điều kiện này đổi theo, không bị gãy.
    if (f && patch.name !== undefined && patch.name !== f.name && f.name && usedBy(f.name).length)
      onMetrics(metrics.map((m) => ({ ...m, default_filters: m.default_filters.map((n) => (n === f.name ? (patch.name as string) : n)) })));
  };
  const updateCond = (k: number, patch: Partial<Condition>) =>
    f && update({ conditions: f.conditions.map((c, j) => (j === k ? { ...c, ...patch } : c)) });

  const add = () => {
    onChange([...filters, { name: '', description: '', synonyms: [], mode: 'builder', conditions: [{ column: '', op: '=', values: [] }], expr: null }]);
    setSel(filters.length);
    setQ('');
    setScope('all');
  };
  const remove = () => {
    if (!f) return;
    const users = usedBy(f.name);
    Modal.confirm({
      title: `Xoá điều kiện “${f.description || f.name || 'chưa đặt tên'}”?`,
      content: users.length
        ? `Đang được ${users.length} chỉ tiêu dùng làm điều kiện luôn lọc (${users.map((m) => m.label || m.name).join(', ')}). Xoá thì các chỉ tiêu này sẽ tính trên mọi dòng.`
        : 'Xoá khỏi bảng này. Chỉ mất hẳn khi bấm Lưu.',
      okText: 'Xoá',
      okButtonProps: { danger: true },
      cancelText: 'Huỷ',
      onOk: () => {
        onChange(filters.filter((_, i) => i !== sel));
        if (users.length) onMetrics(metrics.map((m) => ({ ...m, default_filters: m.default_filters.filter((n) => n !== f.name) })));
        setSel(Math.max(0, sel - 1));
      },
    });
  };

  const valueControl = (k: number, c: Condition) => {
    if (NO_VALUE_OPS.has(c.op)) return <span />;
    const col = columns.find((x) => x.column_name === c.column);
    const numeric = isNumericType(col?.data_type);
    const cast = (v: string | number) => (numeric && v !== '' && !isNaN(Number(v)) ? Number(v) : v);
    const known = values[c.column];
    if (known && known.distinct <= QUICK_VALUES_LIMIT) {
      const options = known.values
        .filter((v) => v.value !== null)
        .map((v) => ({ value: v.value as string, label: `${v.value}${v.label !== null && String(v.label) !== String(v.value) ? ` · ${v.label}` : ''} (${v.count.toLocaleString('vi-VN')})` }));
      return (
        <Select
          aria-label={`Giá trị của điều kiện ${k + 1}`}
          mode={MULTI_OPS.has(c.op) ? 'multiple' : undefined}
          showSearch
          placeholder="chọn giá trị"
          options={options}
          value={(MULTI_OPS.has(c.op) ? c.values : c.values[0]) as never}
          onChange={(v: unknown) => updateCond(k, { values: Array.isArray(v) ? v : v === undefined ? [] : [v as Scalar] })}
        />
      );
    }
    if (MULTI_OPS.has(c.op))
      return (
        <Select
          aria-label={`Giá trị của điều kiện ${k + 1}`}
          mode="tags"
          open={false}
          placeholder="gõ từng giá trị rồi Enter"
          value={c.values.map(String)}
          onChange={(v: string[]) => updateCond(k, { values: v.map(cast) })}
        />
      );
    return (
      <Input
        aria-label={`Giá trị của điều kiện ${k + 1}`}
        placeholder="giá trị"
        value={c.values.length ? String(c.values[0]) : ''}
        onChange={(e) => updateCond(k, { values: e.target.value === '' ? [] : [e.target.value] })}
        onBlur={(e) => e.target.value !== '' && updateCond(k, { values: [cast(e.target.value)] })}
      />
    );
  };

  const problem = f ? problems[sel] : null;
  const pct = test?.total ? (100 * (test.count || 0)) / test.total : 0;
  const users = f ? usedBy(f.name) : [];

  return (
    <Split>
      <List>
        <div className="top">
          <div className="row">
            <Input
              allowClear
              size="small"
              prefix={<SearchOutlined style={{ color: T.text3 }} />}
              placeholder="Tìm điều kiện lọc"
              aria-label="Tìm điều kiện lọc"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <Btn type="button" $kind="primary" className="sq" aria-label="Thêm điều kiện lọc" title="Thêm điều kiện lọc" onClick={add}>
              <PlusOutlined />
            </Btn>
          </div>
          <div className="chips" role="group" aria-label="Lọc danh sách">
            {(
              [
                ['all', 'Tất cả'],
                ['used', 'Đang dùng'],
                ['unused', 'Chưa dùng'],
                ['raw', 'Tự viết'],
              ] as const
            )
              .filter(([k]) => k === 'all' || counts[k])
              .map(([k, label]) => (
                <button key={k} type="button" aria-pressed={scope === k} onClick={() => setScope(k)}>
                  {label}
                  <b>{counts[k]}</b>
                </button>
              ))}
          </div>
        </div>
        <div className="items" role="list">
          {!shown.length && <div className="empty">{filters.length ? 'Không có điều kiện nào khớp.' : 'Bảng chưa có điều kiện lọc nào.'}</div>}
          {shown.map(({ x, i }) => (
            <button key={i} type="button" role="listitem" className="item" aria-current={i === sel} onClick={() => setSel(i)}>
              <span className="g" style={{ color: T.text2 }}>
                <FilterOutlined style={{ fontSize: 12 }} />
              </span>
              <span className="b">
                <span className="t">{x.description || x.name || 'Điều kiện mới'}</span>
                <span className="s">{filterSentence(x, columns)}</span>
              </span>
              {problems[i] ? (
                <span className="warn" title={problems[i] as string} />
              ) : usedBy(x.name).length ? (
                <span style={{ fontSize: 11.5, color: KIND.measure.fg, fontWeight: 600 }} title="Số chỉ tiêu đang dùng">
                  {usedBy(x.name).length}#
                </span>
              ) : (
                <span />
              )}
            </button>
          ))}
        </div>
        <div className="foot">Điều kiện có tên để chỉ tiêu dùng làm “luôn lọc” và để chatbot hiểu cách gọi như “đang học”.</div>
      </List>

      {!f ? (
        <Card style={{ display: 'grid', placeItems: 'center', minHeight: 320 }}>
          <div style={{ textAlign: 'center', color: T.text2 }}>
            <div style={{ fontSize: 16, fontWeight: 600, color: T.text, marginBottom: 6 }}>Chưa có điều kiện lọc</div>
            Thêm điều kiện như “Sinh viên đang học” để chỉ tiêu và chatbot dùng chung.
            <div style={{ marginTop: 14 }}>
              <Btn type="button" $kind="primary" onClick={add}>
                <PlusOutlined /> Thêm điều kiện lọc
              </Btn>
            </div>
          </div>
        </Card>
      ) : (
        <Detail>
          <Card aria-label="Chi tiết điều kiện lọc">
            <header>
              <FilterOutlined style={{ color: T.text2 }} />
              <div className="t">
                <h2>{f.description || f.name || 'Điều kiện mới'}</h2>
                <code>{f.name || 'chưa có tên mã'}</code>
              </div>
              <Btn type="button" $kind="danger" className="sq" aria-label="Xoá điều kiện lọc" title="Xoá" onClick={remove}>
                <DeleteOutlined />
              </Btn>
            </header>
            <div className="sec">
              <h4>Tên</h4>
              <div className="two">
                <label className="f">
                  <span>Mô tả ngắn</span>
                  <Input placeholder="ví dụ: Sinh viên đang học" value={f.description} onChange={(e) => update({ description: e.target.value })} />
                </label>
                <label className="f">
                  <span>Tên mã</span>
                  <div className="with">
                    <Input
                      status={f.name && !NAME_PATTERN.test(f.name) ? 'error' : undefined}
                      placeholder="sv_dang_hoc"
                      style={{ fontFamily: T.mono }}
                      value={f.name}
                      onChange={(e) => update({ name: e.target.value })}
                    />
                    <Btn type="button" disabled={!f.description} onClick={() => update({ name: toSlug(f.description) })}>
                      Tạo từ mô tả
                    </Btn>
                  </div>
                  {users.length > 0 && <small>Đổi tên mã thì {users.length} chỉ tiêu đang dùng tự đổi theo.</small>}
                </label>
              </div>
              <label className="f">
                <span>Cách người dùng gọi</span>
                <Select
                  mode="tags"
                  open={false}
                  tokenSeparators={[',']}
                  placeholder="gõ rồi Enter, ví dụ: đang học, còn học"
                  value={f.synonyms}
                  onChange={(v: string[]) => update({ synonyms: v })}
                />
              </label>
            </div>
            <div className="sec">
              <h4>Điều kiện</h4>
              <Mode role="group" aria-label="Cách viết điều kiện">
                <button
                  type="button"
                  aria-pressed={f.mode !== 'raw'}
                  onClick={() => update({ mode: 'builder' })}
                >
                  Chọn điều kiện
                </button>
                <button
                  type="button"
                  aria-pressed={f.mode === 'raw'}
                  onClick={() => update({ mode: 'raw', expr: f.expr || filterSql({ ...f, mode: 'builder' }, columns) })}
                >
                  Tự viết SQL
                </button>
              </Mode>
              {f.mode === 'raw' ? (
                <label className="f">
                  <Input.TextArea
                    aria-label="SQL của điều kiện"
                    autoSize={{ minRows: 2, maxRows: 6 }}
                    style={{ fontFamily: T.mono, fontSize: 12.5 }}
                    placeholder="ví dụ: trangThaiHoc = 'Đang học' AND namNhapHoc >= 2020"
                    value={f.expr || ''}
                    onChange={(e) => update({ expr: e.target.value })}
                  />
                  <small>Điều kiện tự viết không dùng làm điều kiện mặc định của chủ đề được (không biết thuộc cột nào để tự bỏ).</small>
                </label>
              ) : (
                <Conds>
                  {f.conditions.map((c, k) => (
                    <div className="c" key={k}>
                      <span className="j">{k === 0 ? 'Khi' : 'VÀ'}</span>
                      <Select
                        showSearch
                        optionFilterProp="label"
                        placeholder="chọn cột"
                        aria-label={`Cột của điều kiện ${k + 1}`}
                        value={c.column || undefined}
                        options={columns.map((x) => ({ value: x.column_name, label: `${x.display_name || x.column_name} · ${x.column_name}` }))}
                        onChange={(column) => {
                          updateCond(k, { column, values: [] });
                          loadValues(column);
                        }}
                      />
                      <Select
                        aria-label={`Phép so của điều kiện ${k + 1}`}
                        value={c.op}
                        options={OPS}
                        onChange={(op: Op) => updateCond(k, { op, values: NO_VALUE_OPS.has(op) ? [] : MULTI_OPS.has(op) ? c.values : c.values.slice(0, 1) })}
                      />
                      {valueControl(k, c)}
                      {f.conditions.length > 1 ? (
                        <button
                          type="button"
                          className="x"
                          aria-label={`Bỏ điều kiện ${k + 1}`}
                          onClick={() => update({ conditions: f.conditions.filter((_, j) => j !== k) })}
                        >
                          <CloseOutlined />
                        </button>
                      ) : (
                        <span />
                      )}
                    </div>
                  ))}
                  <div style={{ paddingLeft: 42 }}>
                    <Btn type="button" onClick={() => update({ conditions: [...f.conditions, { column: '', op: '=', values: [] }] })}>
                      <PlusOutlined /> Thêm điều kiện (VÀ)
                    </Btn>
                  </div>
                </Conds>
              )}
            </div>
          </Card>

          <div className="side">
            <Card aria-label="Số dòng khớp">
              <header>
                <div className="t">
                  <h3>Số dòng khớp</h3>
                </div>
                <Btn type="button" className="sq" aria-label="Đếm lại" title="Đếm lại" onClick={() => run(f)} disabled={testing || !!problem}>
                  <ReloadOutlined spin={testing} />
                </Btn>
              </header>
              <Result>
                {problem ? (
                  <div className="warn">
                    <WarningOutlined style={{ marginTop: 3 }} />
                    <span>{problem}</span>
                  </div>
                ) : test?.err ? (
                  <div className="err">
                    <WarningOutlined style={{ marginTop: 3 }} />
                    <span>{test.err}</span>
                  </div>
                ) : test?.count !== undefined ? (
                  <>
                    <div className="n">{test.count.toLocaleString('vi-VN')}</div>
                    <div className="of">
                      trên {(test.total || 0).toLocaleString('vi-VN')} dòng · {pct.toLocaleString('vi-VN', { maximumFractionDigits: pct < 1 ? 2 : 1 })}%
                    </div>
                    <div className="meter" aria-hidden>
                      <b style={{ width: `${Math.min(100, pct)}%` }} />
                    </div>
                  </>
                ) : (
                  <Spin size="small" />
                )}
              </Result>
            </Card>
            <Card aria-label="Chỉ tiêu đang dùng">
              <header>
                <div className="t">
                  <h3>Chỉ tiêu dùng làm “luôn lọc”</h3>
                </div>
              </header>
              {users.length ? (
                <Used>
                  {users.map((m) => (
                    <li key={m.name}>
                      <span style={{ color: KIND.measure.fg, fontFamily: T.mono, fontWeight: 700 }}>#</span>
                      {m.label || m.name}
                      <code>{m.name}</code>
                    </li>
                  ))}
                </Used>
              ) : (
                <div style={{ padding: '12px 16px', fontSize: 13, color: T.text3 }}>Chưa chỉ tiêu nào dùng.</div>
              )}
            </Card>
            <Card aria-label="Định nghĩa">
              <header>
                <div className="t">
                  <h3>Định nghĩa</h3>
                </div>
                <span style={{ fontSize: 12, color: T.text3 }}>dạng YAML của Cube</span>
              </header>
              <Code>
                <span className="m">segments:</span>
                {'\n'}
                {yamlLines([
                  [0, '- name', f.name || '…'],
                  [1, 'sql', `"${filterSql(f, columns) || '…'}"`],
                  ...(f.description ? ([[1, 'title', `"${f.description}"`]] as [number, string, string][]) : []),
                ])}
              </Code>
            </Card>
            {f.mode !== 'raw' && f.conditions.some((c) => c.column) && (
              <Card aria-label="Cột dùng">
                <header>
                  <div className="t">
                    <h3>Cột dùng</h3>
                  </div>
                </header>
                <div style={{ padding: '10px 16px 14px', display: 'grid', gap: 8 }}>
                  {Array.from(new Set(f.conditions.map((c) => c.column).filter(Boolean))).map((name) => {
                    const c = columns.find((x) => x.column_name === name);
                    return (
                      <div key={name} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                        <Glyph dataType={c?.data_type} role={c?.semantic_role} />
                        <span style={{ fontWeight: 500 }}>{c?.display_name || name}</span>
                        <code style={{ marginLeft: 'auto', fontFamily: T.mono, fontSize: 11.5, color: T.text2 }}>{name}</code>
                      </div>
                    );
                  })}
                </div>
              </Card>
            )}
          </div>
        </Detail>
      )}
    </Split>
  );
}
