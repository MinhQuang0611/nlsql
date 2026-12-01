import { useCallback, useEffect, useMemo, useState } from 'react';
import styled from 'styled-components';
import { Input, Select, Spin, Switch } from 'antd';
import SearchOutlined from '@ant-design/icons/SearchOutlined';
import LeftOutlined from '@ant-design/icons/LeftOutlined';
import RightOutlined from '@ant-design/icons/RightOutlined';
import CaretUpOutlined from '@ant-design/icons/CaretUpOutlined';
import CaretDownOutlined from '@ant-design/icons/CaretDownOutlined';
import CloseOutlined from '@ant-design/icons/CloseOutlined';
import LockOutlined from '@ant-design/icons/LockOutlined';
import EditOutlined from '@ant-design/icons/EditOutlined';
import WarningOutlined from '@ant-design/icons/WarningOutlined';
import { ColumnDict, ColumnStats, ValuesOut, getColumnStats, getValues } from '@/components/pages/semanticLayer/api';
import { T } from '@/components/pages/explore/theme';
import { Glyph, isNumber, roleOf } from './roles';

// Tab "Dữ liệu": xem các dòng thật của bảng như bảng kết quả của Looker — tiêu đề cột tô theo vai trò, tên tiếng Việt
// trên tên kỹ thuật, bấm tiêu đề để sắp xếp, bấm một cột để xem hồ sơ cột (tỉ lệ có dữ liệu, số giá trị khác nhau,
// giá trị hay gặp). Cột thông tin cá nhân bị che ở backend, không gợi ý giá trị.
interface Preview {
  columns: string[];
  rows: (string | number | boolean | null)[][];
  total: number;
  offset: number;
  limit: number;
  sort: string | null;
  desc: boolean;
}

const Wrap = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 12px;
  min-height: 0;
  height: 100%;
  .grid {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    background: ${T.panel};
    border: 1px solid ${T.line};
    border-radius: 8px;
    overflow: hidden;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    padding: 10px 12px;
    border-bottom: 1px solid ${T.line};
    font-size: 13px;
    color: ${T.text2};
  }
  .bar .sp {
    flex: 1;
  }
  .bar label {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    cursor: pointer;
  }
  .scroll {
    position: relative;
    flex: 1;
    min-height: 320px;
    overflow: auto;
  }
  table {
    border-collapse: separate;
    border-spacing: 0;
    min-width: 100%;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }
  th {
    position: sticky;
    top: 0;
    z-index: 1;
    padding: 0;
    text-align: left;
    vertical-align: bottom;
    border-right: 1px solid rgba(32, 33, 36, 0.08);
    border-bottom: 1px solid ${T.line};
  }
  th button {
    appearance: none;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    column-gap: 6px;
    align-items: end;
    width: 100%;
    min-width: 132px;
    max-width: 280px;
    border: 0;
    background: none;
    padding: 8px 10px;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  th button:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: -2px;
  }
  th .g {
    grid-row: 1 / span 2;
    align-self: center;
  }
  th .vi {
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: 13px;
    font-weight: 600;
    color: ${T.text};
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  th .vi .anticon {
    font-size: 10px;
    color: ${T.text2};
  }
  th .code {
    font-family: ${T.mono};
    font-size: 11px;
    color: ${T.text2};
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  th.on {
    box-shadow: inset 0 -2px 0 ${T.brand};
  }
  th.idx,
  td.idx {
    position: sticky;
    left: 0;
    width: 52px;
    min-width: 52px;
    padding: 0 10px;
    text-align: right;
    font-size: 12px;
    color: ${T.text3};
    background: #f8f9fa;
    border-right: 1px solid ${T.line};
  }
  th.idx {
    z-index: 3;
  }
  td {
    height: 32px;
    max-width: 280px;
    padding: 0 10px;
    border-right: 1px solid ${T.lineSoft};
    border-bottom: 1px solid ${T.lineSoft};
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    color: ${T.text};
    cursor: pointer;
  }
  td.num {
    text-align: right;
  }
  td.null {
    color: ${T.text3};
  }
  td.on {
    background: #fff8f8;
  }
  tbody tr:hover td {
    background: #f8f9fa;
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 12px;
    border-top: 1px solid ${T.line};
    font-size: 12px;
    color: ${T.text2};
    font-variant-numeric: tabular-nums;
  }
  .foot .sp {
    flex: 1;
  }
  .pg {
    appearance: none;
    width: 28px;
    height: 28px;
    display: inline-grid;
    place-items: center;
    border: 1px solid ${T.line};
    border-radius: 6px;
    background: #fff;
    color: ${T.text};
    cursor: pointer;
  }
  .pg:disabled {
    color: ${T.text3};
    cursor: not-allowed;
  }
  .pg:not(:disabled):hover {
    background: ${T.hover};
  }
  .err {
    display: flex;
    gap: 10px;
    margin: 16px;
    padding: 12px 14px;
    border-radius: 8px;
    font-size: 13px;
    color: #a50e0e;
    background: #fce8e6;
  }
  @media (max-width: 1100px) {
    grid-template-columns: minmax(0, 1fr);
  }
`;

const Profile = styled.aside`
  width: 300px;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: ${T.panel};
  border: 1px solid ${T.line};
  border-radius: 8px;
  overflow: hidden;
  @media (max-width: 1100px) {
    width: auto;
  }
  header {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 14px 14px 10px;
    border-bottom: 1px solid ${T.line};
  }
  header .t {
    flex: 1;
    min-width: 0;
  }
  header h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    color: ${T.text};
  }
  header code {
    font-family: ${T.mono};
    font-size: 12px;
    color: ${T.text2};
  }
  .x {
    appearance: none;
    width: 28px;
    height: 28px;
    display: inline-grid;
    place-items: center;
    border: 0;
    border-radius: 6px;
    background: none;
    color: ${T.text2};
    cursor: pointer;
  }
  .x:hover {
    background: ${T.hover};
  }
  .body {
    flex: 1;
    overflow-y: auto;
    padding: 12px 14px 16px;
    display: grid;
    align-content: start;
    gap: 14px;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    height: 22px;
    padding: 0 8px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 600;
  }
  dl {
    margin: 0;
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 6px 12px;
    font-size: 13px;
  }
  dt {
    color: ${T.text2};
  }
  dd {
    margin: 0;
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: ${T.text};
  }
  .meter {
    height: 6px;
    border-radius: 3px;
    background: #eef0f2;
    overflow: hidden;
  }
  .meter b {
    display: block;
    height: 100%;
    background: #1967d2;
  }
  h4 {
    margin: 0 0 6px;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: ${T.text3};
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 6px;
  }
  li {
    display: grid;
    gap: 3px;
    font-size: 13px;
  }
  li .r {
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }
  li .v {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  li .n {
    color: ${T.text2};
    font-variant-numeric: tabular-nums;
  }
  li .b {
    height: 4px;
    border-radius: 2px;
    background: #e8f0fe;
    overflow: hidden;
  }
  li .b i {
    display: block;
    height: 100%;
    background: #8ab4f8;
  }
  .note {
    font-size: 12.5px;
    color: ${T.text2};
  }
  .edit {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 32px;
    border: 1px solid ${T.line};
    border-radius: 999px;
    background: #fff;
    font: inherit;
    font-size: 13px;
    color: ${T.text};
    cursor: pointer;
  }
  .edit:hover {
    background: ${T.hover};
  }
`;

const fmt = (v: unknown) => {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'number') return v.toLocaleString('vi-VN', { maximumFractionDigits: 4 });
  return String(v);
};

interface Props {
  domain: string;
  table: string;
  columns: ColumnDict[];
  onEditColumn: (name: string) => void;
}

export default function DataTab({ domain, table, columns, onEditColumn }: Props) {
  const [data, setData] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [limit, setLimit] = useState(50);
  const [offset, setOffset] = useState(0);
  const [sort, setSort] = useState<{ col: string; desc: boolean } | null>(null);
  const [q, setQ] = useState('');
  const [hideEmpty, setHideEmpty] = useState(true);
  const [stats, setStats] = useState<ColumnStats | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [values, setValues] = useState<ValuesOut | null>(null);
  const [valuesLoading, setValuesLoading] = useState(false);

  const byName = useMemo(() => Object.fromEntries(columns.map((c) => [c.column_name, c])), [columns]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const p = new URLSearchParams({ limit: String(limit), offset: String(offset) });
      if (sort) {
        p.set('sort', sort.col);
        p.set('desc', String(sort.desc));
      }
      const res = await fetch(`/api/v1/dictionary/${domain}/tables/${encodeURIComponent(table)}/preview?${p}`);
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.detail || `Lỗi ${res.status}`);
      setData(body);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [domain, table, limit, offset, sort]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setOffset(0);
    setSort(null);
    setFocus(null);
    setStats(null);
    getColumnStats(domain, table).then(setStats).catch(() => setStats(null));
  }, [domain, table]);

  useEffect(() => {
    setValues(null);
    if (!focus || byName[focus]?.is_pii) return;
    setValuesLoading(true);
    getValues(domain, table, focus, { limit: 12 })
      .then(setValues)
      .catch(() => setValues(null))
      .finally(() => setValuesLoading(false));
  }, [domain, table, focus]); // eslint-disable-line react-hooks/exhaustive-deps

  const needle = q.trim().toLowerCase();
  const visible = useMemo(() => {
    if (!data) return [] as number[];
    return data.columns
      .map((name, i) => ({ name, i }))
      .filter(({ name }) => {
        const c = byName[name];
        if (needle) return `${name} ${c?.display_name || ''}`.toLowerCase().includes(needle);
        const s = stats?.columns[name];
        return !hideEmpty || !s || s.filled > 0;
      })
      .map(({ i }) => i);
  }, [data, byName, needle, hideEmpty, stats]);

  const hidden = data ? data.columns.length - visible.length : 0;
  const total = data?.total || 0;
  const fc = focus ? byName[focus] : null;
  const fs = focus ? stats?.columns[focus] : null;
  const maxCount = Math.max(1, ...(values?.values || []).map((v) => v.count));

  const toggleSort = (col: string) => {
    setOffset(0);
    setSort((s) => (s?.col === col ? (s.desc ? null : { col, desc: true }) : { col, desc: false }));
  };

  return (
    <Wrap>
      <div className="grid">
        <div className="bar">
          <Input
            allowClear
            size="small"
            prefix={<SearchOutlined style={{ color: T.text3 }} />}
            placeholder="Tìm cột"
            aria-label="Tìm cột"
            style={{ width: 220 }}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <label>
            <Switch size="small" checked={hideEmpty} onChange={setHideEmpty} aria-label="Ẩn cột trống" />
            Ẩn cột trống{hideEmpty && hidden > 0 && !needle ? ` (${hidden})` : ''}
          </label>
          <span className="sp" />
          <span>Bấm tiêu đề để sắp xếp · bấm một ô để xem hồ sơ cột</span>
        </div>
        <div className="scroll">
          {loading && !data && (
            <div style={{ display: 'grid', placeItems: 'center', height: 240 }}>
              <Spin />
            </div>
          )}
          {error && (
            <div className="err" role="alert">
              <WarningOutlined style={{ marginTop: 3 }} />
              {error}
            </div>
          )}
          {data && (
            <table aria-label={`Dữ liệu bảng ${table}`} aria-busy={loading} style={{ opacity: loading ? 0.5 : 1 }}>
              <thead>
                <tr>
                  <th className="idx" scope="col" />
                  {visible.map((i) => {
                    const name = data.columns[i];
                    const c = byName[name];
                    const r = roleOf(c?.semantic_role);
                    const sorted = sort?.col === name ? (sort.desc ? 'desc' : 'asc') : null;
                    return (
                      <th key={name} scope="col" className={focus === name ? 'on' : undefined} style={{ background: r.bg }}>
                        <button
                          type="button"
                          onClick={() => toggleSort(name)}
                          aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined}
                          title={`${c?.display_name || name} · ${name} · ${c?.data_type || ''} — bấm để sắp xếp`}
                        >
                          <span className="g">
                            <Glyph dataType={c?.data_type} role={c?.semantic_role} />
                          </span>
                          <span className="vi">
                            {c?.display_name || name}
                            {c?.is_pii && <LockOutlined aria-label="Thông tin cá nhân" />}
                            {sorted === 'asc' && <CaretUpOutlined />}
                            {sorted === 'desc' && <CaretDownOutlined />}
                          </span>
                          <span className="code">{name}</span>
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row, ri) => (
                  <tr key={ri}>
                    <td className="idx">{(data.offset + ri + 1).toLocaleString('vi-VN')}</td>
                    {visible.map((i) => {
                      const name = data.columns[i];
                      const v = row[i];
                      const cls = [
                        isNumber(byName[name]?.data_type) && typeof v === 'number' ? 'num' : '',
                        v === null || v === '' ? 'null' : '',
                        focus === name ? 'on' : '',
                      ]
                        .filter(Boolean)
                        .join(' ');
                      return (
                        <td key={name} className={cls || undefined} title={v === null ? 'trống' : String(v)} onClick={() => setFocus(name)}>
                          {fmt(v)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {data && !data.rows.length && (
            <div style={{ padding: 32, textAlign: 'center', color: T.text2 }}>Bảng chưa có dòng nào.</div>
          )}
        </div>
        <div className="foot">
          <span>
            Dòng {total ? (offset + 1).toLocaleString('vi-VN') : 0}–{Math.min(offset + limit, total).toLocaleString('vi-VN')} /{' '}
            {total.toLocaleString('vi-VN')}
          </span>
          {loading && <Spin size="small" />}
          <span className="sp" />
          <Select
            size="small"
            aria-label="Số dòng mỗi trang"
            value={limit}
            style={{ width: 110 }}
            options={[50, 100, 200].map((n) => ({ value: n, label: `${n} dòng` }))}
            onChange={(n) => {
              setLimit(n);
              setOffset(0);
            }}
          />
          <button type="button" className="pg" aria-label="Trang trước" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))}>
            <LeftOutlined />
          </button>
          <button
            type="button"
            className="pg"
            aria-label="Trang sau"
            disabled={offset + limit >= total}
            onClick={() => setOffset(offset + limit)}
          >
            <RightOutlined />
          </button>
        </div>
      </div>

      {focus && (
        <Profile aria-label={`Hồ sơ cột ${focus}`}>
          <header>
            <Glyph dataType={fc?.data_type} role={fc?.semantic_role} />
            <div className="t">
              <h3>{fc?.display_name || focus}</h3>
              <code>
                {focus} · {fc?.data_type}
              </code>
            </div>
            <button type="button" className="x" aria-label="Đóng hồ sơ cột" onClick={() => setFocus(null)}>
              <CloseOutlined />
            </button>
          </header>
          <div className="body">
            <div>
              <span className="pill" style={{ color: roleOf(fc?.semantic_role).fg, background: roleOf(fc?.semantic_role).bg }}>
                {roleOf(fc?.semantic_role).label}
              </span>
            </div>
            {fs && stats && (
              <div style={{ display: 'grid', gap: 8 }}>
                <dl>
                  <dt>Có dữ liệu</dt>
                  <dd>
                    {stats.total ? Math.round((100 * fs.filled) / stats.total) : 0}% · {fs.filled.toLocaleString('vi-VN')} dòng
                  </dd>
                  <dt>Giá trị khác nhau</dt>
                  <dd>{fs.distinct.toLocaleString('vi-VN')}</dd>
                </dl>
                <div className="meter" aria-hidden>
                  <b style={{ width: `${stats.total ? (100 * fs.filled) / stats.total : 0}%` }} />
                </div>
              </div>
            )}
            {fc?.description && <div className="note">{fc.description}</div>}
            <div>
              <h4>Giá trị hay gặp</h4>
              {fc?.is_pii ? (
                <div className="note">
                  <LockOutlined /> Thông tin cá nhân — không liệt kê giá trị.
                </div>
              ) : valuesLoading ? (
                <Spin size="small" />
              ) : values?.values.length ? (
                <ul>
                  {values.values.map((v, i) => (
                    <li key={i}>
                      <span className="r">
                        <span className="v" title={String(v.value)}>
                          {v.value === null ? '—' : String(v.value)}
                          {v.label !== null && v.label !== undefined && String(v.label) !== String(v.value) ? ` · ${v.label}` : ''}
                        </span>
                        <span className="n">{v.count.toLocaleString('vi-VN')}</span>
                      </span>
                      <span className="b" aria-hidden>
                        <i style={{ width: `${(100 * v.count) / maxCount}%` }} />
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="note">Chưa lấy được giá trị.</div>
              )}
            </div>
            <button type="button" className="edit" onClick={() => onEditColumn(focus)}>
              <EditOutlined /> Sửa cột này
            </button>
          </div>
        </Profile>
      )}
    </Wrap>
  );
}
