import { useEffect, useMemo, useRef, useState } from 'react';
import { Input, Modal, Select, Spin } from 'antd';
import SearchOutlined from '@ant-design/icons/SearchOutlined';
import PlusOutlined from '@ant-design/icons/PlusOutlined';
import CopyOutlined from '@ant-design/icons/CopyOutlined';
import DeleteOutlined from '@ant-design/icons/DeleteOutlined';
import ReloadOutlined from '@ant-design/icons/ReloadOutlined';
import ApartmentOutlined from '@ant-design/icons/ApartmentOutlined';
import WarningOutlined from '@ant-design/icons/WarningOutlined';
import { ColumnDict, FilterDef, METRIC_AGGS, MetricAgg, MetricDef, NAME_PATTERN, testMetric, toSlug } from '@/components/pages/semanticLayer/api';
import { KIND, T } from '@/components/pages/explore/theme';
import { Btn, Card, Code, Detail, List, Result, Split, fold, yamlLines } from './kit';
import { Glyph } from './roles';

// Tab "Đo lường": danh sách chỉ tiêu như member list của Cube (ký hiệu # cam) + chi tiết: form, khối định nghĩa dạng
// YAML của Cube (type / sql / filters) cập nhật theo form, và giá trị hiện tại tính trên dữ liệu thật.
const COLUMN_AGGS = new Set(['SUM', 'AVG', 'MIN', 'MAX']);
const CUBE_TYPE: Record<MetricAgg, string> = {
  COUNT_ROWS: 'count',
  COUNT: 'count',
  COUNT_DISTINCT: 'count_distinct',
  SUM: 'sum',
  AVG: 'avg',
  MIN: 'min',
  MAX: 'max',
  RAW: 'number',
  DERIVED: 'number',
};
const GROUPS: { key: string; label: string; aggs: MetricAgg[] }[] = [
  { key: 'count', label: 'Đếm', aggs: ['COUNT_ROWS', 'COUNT', 'COUNT_DISTINCT'] },
  { key: 'sum', label: 'Tổng / trung bình', aggs: ['SUM', 'AVG'] },
  { key: 'minmax', label: 'Lớn / nhỏ nhất', aggs: ['MIN', 'MAX'] },
  { key: 'derived', label: 'Dẫn xuất', aggs: ['DERIVED'] },
  { key: 'raw', label: 'Tự viết', aggs: ['RAW'] },
];

export const formula = (m: MetricDef) => {
  if (m.aggregation === 'COUNT_ROWS') return 'COUNT(*)';
  if (m.aggregation === 'RAW' || m.aggregation === 'DERIVED') return m.raw_expr || '';
  if (!m.column) return '';
  return m.aggregation === 'COUNT_DISTINCT' ? `COUNT(DISTINCT ${m.column})` : `${m.aggregation}(${m.column})`;
};

function problemOf(m: MetricDef, columns: ColumnDict[], all: MetricDef[], index: number): string | null {
  if (!m.name) return 'Chưa có tên mã.';
  if (!NAME_PATTERN.test(m.name)) return 'Tên mã chỉ gồm chữ thường không dấu, số, gạch dưới.';
  if (all.some((x, i) => i !== index && x.name === m.name)) return 'Tên mã trùng với chỉ tiêu khác.';
  if (m.aggregation === 'RAW') return m.raw_expr?.trim() ? null : 'Chưa viết công thức.';
  if (m.aggregation === 'DERIVED') {
    const refs = Array.from((m.raw_expr || '').matchAll(/\{([a-z][a-z0-9_]*)\}/g)).map((x) => x[1]);
    if (!refs.length) return 'Công thức dẫn xuất phải tham chiếu chỉ tiêu, dạng {ten_chi_tieu}.';
    if (refs.includes(m.name)) return 'Chỉ tiêu không được tham chiếu chính nó.';
    const missing = refs.find((r) => !all.some((x, i) => i !== index && x.name === r));
    return missing ? `Không có chỉ tiêu ${missing} trong bảng này.` : null;
  }
  if (m.aggregation === 'COUNT_ROWS') return null;
  const col = columns.find((c) => c.column_name === m.column);
  if (!col) return 'Chưa chọn cột để tính.';
  const allowed = col.aggregations || [];
  if (COLUMN_AGGS.has(m.aggregation)) {
    if (col.semantic_role !== 'measure')
      return `${m.aggregation} chỉ dùng cho cột Đo lường. Cột ${col.column_name} đang là “${col.semantic_role || 'chưa chọn vai trò'}” — đổi ở tab Cột nếu đúng là số đo.`;
    if (!allowed.length) return `Cột ${col.column_name} chưa khai phép gom cho phép ở tab Cột.`;
  }
  if (col.semantic_role === 'measure' && allowed.length && !allowed.includes(m.aggregation as never))
    return `Cột ${col.column_name} không cho phép ${m.aggregation}. Phép gom hợp lệ: ${allowed.join(', ')}.`;
  return null;
}

interface Props {
  domain: string;
  table: string;
  metrics: MetricDef[];
  filters: FilterDef[];
  columns: ColumnDict[];
  onChange: (metrics: MetricDef[]) => void;
  focus?: string | null; // tên mã cần chọn sẵn (từ màn hình kiểm tra mô hình)
  onGoFilters: () => void;
}

export default function MetricsTab({ domain, table, metrics, filters, columns, onChange, onGoFilters, focus }: Props) {
  const [sel, setSel] = useState(0);
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('all');
  const [value, setValue] = useState<{ v?: string; expr?: string; where?: string[]; err?: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => setSel(0), [table]);
  useEffect(() => {
    const i = focus ? metrics.findIndex((x) => x.name === focus) : -1;
    if (i >= 0) setSel(i);
  }, [focus, table]); // eslint-disable-line react-hooks/exhaustive-deps

  const m = metrics[sel] || null;
  const problems = useMemo(() => metrics.map((x, i) => problemOf(x, columns, metrics, i)), [metrics, columns]);
  const groupOf = (a: MetricAgg) => GROUPS.find((g) => g.aggs.includes(a))?.key || 'raw';
  const counts = useMemo(() => {
    const out: Record<string, number> = { all: metrics.length };
    metrics.forEach((x) => (out[groupOf(x.aggregation)] = (out[groupOf(x.aggregation)] || 0) + 1));
    return out;
  }, [metrics]); // eslint-disable-line react-hooks/exhaustive-deps

  const needle = fold(q.trim());
  const shown = metrics
    .map((x, i) => ({ x, i }))
    .filter(({ x }) => (group === 'all' || groupOf(x.aggregation) === group))
    .filter(({ x }) => !needle || fold(`${x.label || ''} ${x.name} ${x.synonyms.join(' ')} ${x.description}`).includes(needle));

  const run = async (target: MetricDef | null) => {
    if (!target || problemOf(target, columns, metrics, sel)) return setValue(null);
    setTesting(true);
    try {
      // tính thử chưa cần mô tả (lưu thì vẫn bắt buộc) — tạm dùng tên hiển thị
      const probe = { ...target, description: target.description || target.label || target.name || 'chỉ tiêu mới' };
      const r = await testMetric(domain, table, probe, filters, columns, metrics.filter((_, i) => i !== sel));
      setValue({
        v: typeof r.value === 'number' ? r.value.toLocaleString('vi-VN', { maximumFractionDigits: 2 }) : String(r.value ?? '—'),
        expr: r.expr,
        where: r.filter_exprs,
      });
    } catch (e) {
      setValue({ err: e.message });
    } finally {
      setTesting(false);
    }
  };

  // Tính lại sau khi ngừng sửa ~0,6 giây (chỉ đọc, ClickHouse ~ vài chục ms).
  const key = m ? JSON.stringify([m.aggregation, m.column, m.raw_expr, m.default_filters, filters]) : '';
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    setValue(null);
    timer.current = setTimeout(() => run(m), 600);
    return () => timer.current && clearTimeout(timer.current);
  }, [key, sel, table]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (patch: Partial<MetricDef>) => onChange(metrics.map((x, i) => (i === sel ? { ...x, ...patch } : x)));

  const add = () => {
    const blank: MetricDef = { name: '', label: '', description: '', synonyms: [], aggregation: 'COUNT_ROWS', column: null, raw_expr: null, default_filters: [], answer_note: null };
    onChange([...metrics, blank]);
    setSel(metrics.length);
    setQ('');
    setGroup('all');
  };
  const duplicate = () => {
    if (!m) return;
    onChange([...metrics, { ...m, name: `${m.name}_2`, label: `${m.label || m.name} (bản sao)` }]);
    setSel(metrics.length);
  };
  const remove = () =>
    m &&
    Modal.confirm({
      title: `Xoá chỉ tiêu “${m.label || m.name || 'chưa đặt tên'}”?`,
      content: 'Xoá khỏi bảng này. Chỉ mất hẳn khi bấm Lưu.',
      okText: 'Xoá',
      okButtonProps: { danger: true },
      cancelText: 'Huỷ',
      onOk: () => {
        onChange(metrics.filter((_, i) => i !== sel));
        setSel(Math.max(0, sel - 1));
      },
    });

  const aggInfo = m ? METRIC_AGGS.find((a) => a.value === m.aggregation) : null;
  const problem = m ? problems[sel] : null;
  const filterLabel = (n: string) => filters.find((f) => f.name === n)?.description || n;

  const yaml = m
    ? yamlLines([
        [0, `- name`, m.name || '…'],
        [1, 'title', m.label ? `"${m.label}"` : null],
        [1, 'type', CUBE_TYPE[m.aggregation]],
        ...(m.aggregation === 'COUNT_ROWS' ? [] : ([[1, 'sql', m.aggregation === 'RAW' || m.aggregation === 'DERIVED' ? `"${m.raw_expr || ''}"` : m.column || '…']] as [number, string, string][])),
        ...(m.default_filters.length
          ? ([[1, 'filters', null], ...m.default_filters.map((n) => [2, '- sql', `"${filters.find((f) => f.name === n)?.expr || n}"`])] as [number, string, string | null][])
          : []),
        ...(m.description ? ([[1, 'description', `"${m.description.slice(0, 60)}${m.description.length > 60 ? '…' : ''}"`]] as [number, string, string][]) : []),
      ].filter(([, , v], i) => !(i === 1 && v === null)) as [number, string, string | null][])
    : null;

  return (
    <Split>
      <List>
        <div className="top">
          <div className="row">
            <Input
              allowClear
              size="small"
              prefix={<SearchOutlined style={{ color: T.text3 }} />}
              placeholder="Tìm chỉ tiêu"
              aria-label="Tìm chỉ tiêu"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <Btn type="button" $kind="primary" className="sq" aria-label="Thêm chỉ tiêu" title="Thêm chỉ tiêu" onClick={add}>
              <PlusOutlined />
            </Btn>
          </div>
          <div className="chips" role="group" aria-label="Lọc theo cách tính">
            {[{ key: 'all', label: 'Tất cả' }, ...GROUPS]
              .filter((g) => g.key === 'all' || counts[g.key])
              .map((g) => (
                <button key={g.key} type="button" aria-pressed={group === g.key} onClick={() => setGroup(g.key)}>
                  {g.label}
                  <b>{counts[g.key] || 0}</b>
                </button>
              ))}
          </div>
        </div>
        <div className="items" role="list">
          {!shown.length && <div className="empty">{metrics.length ? 'Không có chỉ tiêu nào khớp.' : 'Bảng chưa có chỉ tiêu nào.'}</div>}
          {shown.map(({ x, i }) => (
            <button key={i} type="button" role="listitem" className="item" aria-current={i === sel} onClick={() => setSel(i)}>
              <span className="g" style={{ color: KIND.measure.fg }}>
                #
              </span>
              <span className="b">
                <span className="t">{x.label || x.name || 'Chỉ tiêu mới'}</span>
                <span className="c">{formula(x) || '—'}</span>
              </span>
              {problems[i] ? <span className="warn" title={problems[i] as string} /> : <span />}
            </button>
          ))}
        </div>
        <div className="foot">Chỉ tiêu là con số chatbot tính sẵn — câu hỏi khớp chỉ tiêu thì không để LLM tự viết công thức.</div>
      </List>

      {!m ? (
        <Card style={{ display: 'grid', placeItems: 'center', minHeight: 320 }}>
          <div style={{ textAlign: 'center', color: T.text2 }}>
            <div style={{ fontSize: 16, fontWeight: 600, color: T.text, marginBottom: 6 }}>Chưa có chỉ tiêu</div>
            Thêm chỉ tiêu như “Số sinh viên đang học” để chatbot đếm đúng một cách.
            <div style={{ marginTop: 14 }}>
              <Btn type="button" $kind="primary" onClick={add}>
                <PlusOutlined /> Thêm chỉ tiêu
              </Btn>
            </div>
          </div>
        </Card>
      ) : (
        <Detail>
          <Card aria-label="Chi tiết chỉ tiêu">
            <header>
              <span style={{ color: KIND.measure.fg, fontFamily: T.mono, fontWeight: 700 }}>#</span>
              <div className="t">
                <h2>{m.label || m.name || 'Chỉ tiêu mới'}</h2>
                <code>{m.name || 'chưa có tên mã'}</code>
              </div>
              {m.name && (
                <Btn as="a" href={`/catalog?domain=${domain}&asset=${encodeURIComponent(`metric:${table}.${m.name}`)}&tab=lineage`} title="Xem dòng dõi trong Danh mục dữ liệu">
                  <ApartmentOutlined /> Dòng dõi
                </Btn>
              )}
              <Btn type="button" className="sq" aria-label="Nhân bản" title="Nhân bản" onClick={duplicate}>
                <CopyOutlined />
              </Btn>
              <Btn type="button" $kind="danger" className="sq" aria-label="Xoá chỉ tiêu" title="Xoá" onClick={remove}>
                <DeleteOutlined />
              </Btn>
            </header>
            <div className="sec">
              <h4>Tên</h4>
              <div className="two">
                <label className="f">
                  <span>Tên hiển thị</span>
                  <Input placeholder="ví dụ: Số sinh viên đang học" value={m.label || ''} onChange={(e) => update({ label: e.target.value })} />
                </label>
                <label className="f">
                  <span>Tên mã</span>
                  <div className="with">
                    <Input
                      status={m.name && !NAME_PATTERN.test(m.name) ? 'error' : undefined}
                      placeholder="so_sv_dang_hoc"
                      style={{ fontFamily: T.mono }}
                      value={m.name}
                      onChange={(e) => update({ name: e.target.value })}
                    />
                    <Btn type="button" disabled={!(m.label || m.description)} onClick={() => update({ name: toSlug(m.label || m.description) })}>
                      Tạo từ tên
                    </Btn>
                  </div>
                </label>
              </div>
            </div>
            <div className="sec">
              <h4>Cách tính</h4>
              <div className="two">
                <label className="f">
                  <span>Phép tính</span>
                  <Select
                    value={m.aggregation}
                    options={METRIC_AGGS.map((a) => ({ value: a.value, label: a.label }))}
                    onChange={(aggregation: MetricAgg) =>
                      update({ aggregation, column: aggregation === 'COUNT_ROWS' || aggregation === 'RAW' || aggregation === 'DERIVED' ? null : m.column })
                    }
                  />
                </label>
                {aggInfo?.needsColumn && (
                  <label className="f">
                    <span>Trên cột</span>
                    <Select
                      showSearch
                      optionFilterProp="label"
                      placeholder="chọn cột"
                      value={m.column || undefined}
                      options={columns.map((c) => ({
                        value: c.column_name,
                        label: `${c.display_name || c.column_name} · ${c.column_name}`,
                      }))}
                      onChange={(column) => update({ column })}
                    />
                  </label>
                )}
              </div>
              {m.aggregation === 'DERIVED' && (
                <label className="f">
                  <span>Công thức từ chỉ tiêu khác</span>
                  <Input.TextArea
                    autoSize={{ minRows: 2, maxRows: 5 }}
                    style={{ fontFamily: T.mono, fontSize: 12.5 }}
                    placeholder="ví dụ: round({so_sv_thoi_hoc} * 100.0 / nullIf({so_sv_toan_bo}, 0), 2)"
                    value={m.raw_expr || ''}
                    onChange={(e) => update({ raw_expr: e.target.value })}
                  />
                  <small>
                    Bấm để chèn chỉ tiêu. Chỉ tiêu có điều kiện luôn lọc riêng được tự đổi sang phép gom có điều kiện (countIf…), nên
                    tử số và mẫu số khác điều kiện vẫn đúng trong một câu.
                  </small>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {metrics
                      .filter((x, i) => i !== sel && x.name)
                      .map((x) => (
                        <button
                          key={x.name}
                          type="button"
                          onClick={() => update({ raw_expr: `${(m.raw_expr || '').replace(/\s+$/, '')}${m.raw_expr ? ' ' : ''}{${x.name}}` })}
                          title={x.label || x.name}
                          style={{
                            appearance: 'none',
                            border: '1px solid #f9cfa8',
                            background: KIND.measure.bg,
                            color: KIND.measure.fg,
                            borderRadius: 999,
                            padding: '2px 10px',
                            fontFamily: T.mono,
                            fontSize: 12,
                            cursor: 'pointer',
                          }}
                        >
                          {`{${x.name}}`}
                        </button>
                      ))}
                  </div>
                </label>
              )}
              {m.aggregation === 'RAW' && (
                <label className="f">
                  <span>Công thức SQL</span>
                  <Input.TextArea
                    autoSize={{ minRows: 2, maxRows: 6 }}
                    style={{ fontFamily: T.mono, fontSize: 12.5 }}
                    placeholder="một biểu thức gom, ví dụ: countIf(diemChu = 'F') / count() * 100"
                    value={m.raw_expr || ''}
                    onChange={(e) => update({ raw_expr: e.target.value })}
                  />
                </label>
              )}
              <label className="f">
                <span>Luôn lọc theo</span>
                <Select
                  mode="multiple"
                  allowClear
                  placeholder="không lọc — tính trên mọi dòng"
                  value={m.default_filters}
                  options={filters.filter((f) => f.name).map((f) => ({ value: f.name, label: f.description || f.name }))}
                  onChange={(v: string[]) => update({ default_filters: v })}
                />
                <small>
                  Điều kiện tự áp dù câu hỏi không nhắc, ví dụ chỉ đếm sinh viên đang học.{' '}
                  <a role="button" tabIndex={0} onClick={onGoFilters} onKeyDown={(e) => e.key === 'Enter' && onGoFilters()}>
                    Tạo điều kiện lọc mới
                  </a>
                </small>
              </label>
            </div>
            <div className="sec">
              <h4>Cho chatbot hiểu</h4>
              <label className="f">
                <span>Mô tả</span>
                <Input.TextArea
                  autoSize={{ minRows: 2, maxRows: 6 }}
                  placeholder="Chỉ tiêu này đếm / tính gì, khác các chỉ tiêu gần giống ở điểm nào"
                  value={m.description}
                  onChange={(e) => update({ description: e.target.value })}
                />
              </label>
              <label className="f">
                <span>Cách người dùng gọi</span>
                <Select
                  mode="tags"
                  open={false}
                  tokenSeparators={[',']}
                  placeholder="gõ rồi Enter, ví dụ: bao nhiêu sinh viên, số sv"
                  value={m.synonyms}
                  onChange={(v: string[]) => update({ synonyms: v })}
                />
              </label>
              <label className="f">
                <span>Câu ghi chú bắt buộc trong câu trả lời</span>
                <Input
                  placeholder="ví dụ: Chỉ tính sinh viên đang học, không gồm bảo lưu."
                  value={m.answer_note || ''}
                  onChange={(e) => update({ answer_note: e.target.value || null })}
                />
              </label>
            </div>
          </Card>

          <div className="side">
            <Card aria-label="Giá trị hiện tại">
              <header>
                <div className="t">
                  <h3>Giá trị hiện tại</h3>
                </div>
                <Btn type="button" className="sq" aria-label="Tính lại" title="Tính lại" onClick={() => run(m)} disabled={testing || !!problem}>
                  <ReloadOutlined spin={testing} />
                </Btn>
              </header>
              <Result>
                {problem ? (
                  <div className="warn">
                    <WarningOutlined style={{ marginTop: 3 }} />
                    <span>{problem}</span>
                  </div>
                ) : value?.err ? (
                  <div className="err">
                    <WarningOutlined style={{ marginTop: 3 }} />
                    <span>{value.err}</span>
                  </div>
                ) : value?.v !== undefined ? (
                  <>
                    <div className="n">{value.v}</div>
                    <div className="of">
                      {m.label || m.name}
                      {m.default_filters.length ? ` · chỉ tính ${m.default_filters.map(filterLabel).join(', ')}` : ' · trên mọi dòng'}
                    </div>
                  </>
                ) : (
                  <Spin size="small" />
                )}
                <div className="note">Tính trên toàn bảng {table}, chưa áp điều kiện mặc định của chủ đề.</div>
              </Result>
            </Card>
            <Card aria-label="Định nghĩa">
              <header>
                <div className="t">
                  <h3>Định nghĩa</h3>
                </div>
                <span style={{ fontSize: 12, color: T.text3 }}>dạng YAML của Cube</span>
              </header>
              <Code>
                <span className="m">measures:</span>
                {'\n'}
                {yaml}
              </Code>
            </Card>
            {m.column && (
              <Card aria-label="Cột được tính">
                <header>
                  <div className="t">
                    <h3>Cột được tính</h3>
                  </div>
                </header>
                <div style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                  {(() => {
                    const c = columns.find((x) => x.column_name === m.column);
                    return (
                      <>
                        <Glyph dataType={c?.data_type} role={c?.semantic_role} />
                        <span style={{ fontWeight: 500 }}>{c?.display_name || m.column}</span>
                        <code style={{ fontFamily: T.mono, fontSize: 12, color: T.text2 }}>{m.column}</code>
                      </>
                    );
                  })()}
                </div>
              </Card>
            )}
          </div>
        </Detail>
      )}
    </Split>
  );
}
