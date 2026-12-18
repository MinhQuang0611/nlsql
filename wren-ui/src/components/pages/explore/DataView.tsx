import { useMemo, useState } from 'react';
import styled from 'styled-components';
import { Dropdown, Menu, Select, Spin, Tooltip, message } from 'antd';
import CaretUpOutlined from '@ant-design/icons/CaretUpOutlined';
import CaretDownOutlined from '@ant-design/icons/CaretDownOutlined';
import CloseOutlined from '@ant-design/icons/CloseOutlined';
import CopyOutlined from '@ant-design/icons/CopyOutlined';
import ClockCircleOutlined from '@ant-design/icons/ClockCircleOutlined';
import FilterOutlined from '@ant-design/icons/FilterOutlined';
import LockOutlined from '@ant-design/icons/LockOutlined';
import WarningOutlined from '@ant-design/icons/WarningOutlined';
import DownloadOutlined from '@ant-design/icons/DownloadOutlined';
import SwapOutlined from '@ant-design/icons/SwapOutlined';
import FunctionOutlined from '@ant-design/icons/FunctionOutlined';
import CheckOutlined from '@ant-design/icons/CheckOutlined';
import {
  CALC_LABEL,
  CalcType,
  Result,
  ResultColumn,
  TableCalc,
  columnKey,
  formatCell,
} from './types';
import { KIND, Kind, T } from './theme';

// Khối dữ liệu như Explore của Looker: bảng có cột số thứ tự xám, tiêu đề cột tô nền theo loại (phân nhóm xanh, đo
// lường cam đào, thời gian xanh lá) với nhãn ABC / 123, tên bảng nhỏ phía trên tên trường; thanh dưới "Kết quả | SQL",
// số dòng · thời gian · lúc chạy, giới hạn dòng. Tab SQL như "Generated SQL" của Cube.
const LIMITS = [50, 100, 500, 1000];
// Cột phép tính (table calculation) — xanh ngọc như Looker tô cột phép tính khác cột trường.
const CALC = { fg: '#00796b', head: '#e0f2f1', tag: 'ƒ' };

const Box = styled.section`
  display: flex;
  flex-direction: column;
  min-height: 320px;
  flex: 1 0 320px;
  background: ${T.panel};
  border: 1px solid ${T.line};
  border-radius: 8px;
  overflow: hidden;
  .scroll {
    position: relative;
    flex: 1;
    min-height: 260px;
    overflow: auto;
  }
  .scroll.stale table {
    opacity: 0.4;
  }
  table {
    border-collapse: separate;
    border-spacing: 0;
    min-width: 100%;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    transition: opacity 0.15s ${T.ease};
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
  th.num,
  td.num {
    text-align: right;
  }
  th .h {
    appearance: none;
    position: relative;
    display: grid;
    grid-template-columns: auto 1fr;
    column-gap: 8px;
    align-items: end;
    width: 100%;
    min-width: 140px;
    border: 0;
    background: none;
    padding: 8px 30px 8px 10px;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  /* chừa chỗ cho nút ƒ / xoay cạnh nút bỏ cột để không đè lên tên cột */
  th.wide .h {
    padding-right: 54px;
  }
  th .h:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: -2px;
  }
  th .tag {
    grid-row: 1 / span 2;
    align-self: center;
    font-family: ${T.mono};
    font-size: 10px;
    font-weight: 700;
    opacity: 0.8;
  }
  th .tb {
    font-size: 11.5px;
    color: ${T.text2};
    white-space: nowrap;
  }
  th .lb {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 13px;
    font-weight: 600;
    color: ${T.text};
    white-space: nowrap;
  }
  th .lb .anticon {
    font-size: 10px;
  }
  /* cột hẹp: tên cột cắt bằng dấu … trước các nút ở mép phải (tên đủ ở tooltip của nút tiêu đề) */
  th .tb,
  th .lb .tx {
    display: inline-block;
    max-width: 240px;
    overflow: hidden;
    text-overflow: ellipsis;
    vertical-align: bottom;
  }
  th .rm {
    position: absolute;
    top: 50%;
    right: 6px;
    transform: translateY(-50%);
    appearance: none;
    width: 20px;
    height: 20px;
    display: inline-grid;
    place-items: center;
    border: 0;
    border-radius: 4px;
    background: none;
    color: ${T.text2};
    font-size: 10px;
    cursor: pointer;
    opacity: 0;
  }
  th:hover .rm,
  th .rm:focus-visible {
    opacity: 1;
  }
  th .rm:hover,
  th .pv:hover {
    background: rgba(32, 33, 36, 0.1);
    color: ${T.text};
  }
  th .pv {
    position: absolute;
    top: 50%;
    right: 28px;
    transform: translateY(-50%);
    appearance: none;
    width: 20px;
    height: 20px;
    display: inline-grid;
    place-items: center;
    border: 0;
    border-radius: 4px;
    background: none;
    color: ${T.text2};
    font-size: 11px;
    cursor: pointer;
    opacity: 0;
  }
  th:hover .pv,
  th .pv:focus-visible,
  th .pv.on {
    opacity: 1;
  }
  th .pv.on {
    color: #174ea6;
    background: #d2e3fc;
  }
  th.pvh {
    text-align: center;
    font-size: 12px;
    font-weight: 600;
    color: ${T.text};
    padding: 6px 10px;
    border-bottom: 1px solid ${T.line};
  }
  th.pvh .k {
    font-weight: 500;
    color: ${T.text2};
  }
  th.calc .tb {
    color: ${CALC.fg};
  }
  th .fx {
    position: absolute;
    top: 50%;
    right: 28px;
    transform: translateY(-50%);
    appearance: none;
    width: 20px;
    height: 20px;
    display: inline-grid;
    place-items: center;
    border: 0;
    border-radius: 4px;
    background: none;
    color: ${T.text2};
    font-size: 11px;
    cursor: pointer;
    opacity: 0;
  }
  th:hover .fx,
  th .fx:focus-visible,
  th .fx.on {
    opacity: 1;
  }
  th .fx.on {
    color: ${CALC.fg};
    background: ${CALC.head};
  }
  th .fx:hover {
    background: rgba(32, 33, 36, 0.1);
  }
  td.calc {
    color: ${T.text2};
  }
  tfoot td {
    position: sticky;
    bottom: 0;
    height: 34px;
    background: #f8f9fa;
    border-top: 1px solid ${T.line};
    font-weight: 600;
    color: ${T.text};
  }
  tfoot td.idx {
    font-weight: 700;
    color: ${T.text2};
  }
  footer .dl[aria-pressed='true'] {
    border-color: #aecbfa;
    background: #e8f0fe;
    color: #174ea6;
  }
  td .drill {
    appearance: none;
    border: 0;
    padding: 0;
    background: none;
    font: inherit;
    color: inherit;
    cursor: pointer;
    font-variant-numeric: tabular-nums;
    border-bottom: 1px dotted transparent;
  }
  td .drill:hover {
    color: #174ea6;
    border-bottom-color: #174ea6;
  }
  td .drill:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 2px;
    border-radius: 2px;
  }
  th .cell {
    position: relative;
  }
  th.idx,
  td.idx {
    position: sticky;
    left: 0;
    width: 44px;
    min-width: 44px;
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
  td.idx {
    z-index: 0;
  }
  td {
    height: 32px;
    padding: 0 10px;
    border-right: 1px solid ${T.lineSoft};
    border-bottom: 1px solid ${T.lineSoft};
    white-space: nowrap;
    max-width: 420px;
    overflow: hidden;
    text-overflow: ellipsis;
    color: ${T.text};
  }
  tbody tr:hover td {
    background: #f8f9fa;
  }
  tbody tr:hover td.idx {
    background: #f1f3f4;
  }
  td.null {
    color: ${T.text3};
  }
  .stale-bar {
    position: sticky;
    top: 0;
    left: 0;
    z-index: 4;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 14px;
    font-size: 13px;
    color: #7a4b00;
    background: #fef7e0;
    border-bottom: 1px solid #fbe3a6;
  }
  .stale-bar a {
    font-weight: 600;
    color: #7a4b00;
    text-decoration: underline;
  }
  .blank {
    display: grid;
    place-items: center;
    height: 100%;
    min-height: 260px;
    padding: 24px;
    text-align: center;
    font-size: 13px;
    color: ${T.text2};
  }
  .blank h3 {
    margin: 0 0 6px;
    font-size: 16px;
    font-weight: 600;
    color: ${T.text};
  }
  .err {
    display: flex;
    gap: 10px;
    margin: 16px;
    padding: 12px 14px;
    border-radius: 8px;
    font-size: 13px;
    line-height: 1.55;
    color: #a50e0e;
    background: #fce8e6;
  }
  .sql {
    flex: 1;
    overflow: auto;
    padding: 14px 16px;
    display: grid;
    align-content: start;
    gap: 14px;
  }
  .sql .why {
    font-size: 13px;
    color: ${T.text2};
  }
  .sql .cap {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 6px;
    font-size: 12px;
    color: ${T.text2};
  }
  .sql pre {
    margin: 0;
    padding: 12px 14px;
    border-radius: 6px;
    border: 1px solid ${T.line};
    background: #f8f9fa;
    font-family: ${T.mono};
    font-size: 12.5px;
    line-height: 1.7;
    color: ${T.text};
    overflow-x: auto;
    white-space: pre;
  }
  .sql .kw {
    color: #1967d2;
    font-weight: 600;
  }
  .sql .str {
    color: #137333;
  }
  .copy {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 10px;
    border: 1px solid ${T.line};
    border-radius: 999px;
    background: #fff;
    font: inherit;
    font-size: 12px;
    color: ${T.text};
    cursor: pointer;
  }
  .copy:hover {
    background: ${T.hover};
  }
  .copy:active {
    transform: scale(0.97);
  }
  > footer {
    display: flex;
    align-items: center;
    gap: 16px;
    flex-wrap: wrap;
    padding: 8px 12px;
    border-top: 1px solid ${T.line};
    background: ${T.panel};
    font-size: 12px;
    color: ${T.text2};
    font-variant-numeric: tabular-nums;
  }
  .seg {
    display: inline-flex;
    padding: 2px;
    border: 1px solid ${T.line};
    border-radius: 999px;
  }
  .seg button {
    appearance: none;
    height: 28px;
    padding: 0 16px;
    border: 0;
    border-radius: 999px;
    background: none;
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    color: ${T.text2};
    cursor: pointer;
    transition:
      background 0.12s ${T.ease},
      color 0.12s ${T.ease};
  }
  .seg button[aria-selected='true'] {
    color: #174ea6;
    background: #e8f0fe;
  }
  .seg button:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 1px;
  }
  footer .sp {
    flex: 1;
  }
  footer .lim {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  footer .warn {
    color: #b06000;
  }
  footer .dl {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 12px;
    border: 1px solid ${T.line};
    border-radius: 999px;
    background: ${T.panel};
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    color: ${T.text2};
    cursor: pointer;
    transition:
      background 0.12s ${T.ease},
      color 0.12s ${T.ease};
  }
  footer .dl:hover:not(:disabled) {
    background: ${T.hover};
    color: ${T.text};
  }
  footer .dl:active:not(:disabled) {
    transform: scale(0.97);
  }
  footer .dl:disabled {
    color: ${T.text3};
    cursor: not-allowed;
  }
  footer .dl:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 1px;
  }
`;

// CSV các dòng đang hiện: tiêu đề "Bảng · Trường", số giữ dạng thô (dấu chấm thập phân) để Excel / Sheets tính tiếp,
// BOM UTF-8 để Excel đọc đúng tiếng Việt. Cột thông tin cá nhân đã bị che từ máy chủ.
export function downloadCsv(
  result: Pick<Result, 'columns' | 'rows'>,
  name = 'kham-pha',
) {
  const cell = (v: unknown) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = result.columns.map((c) =>
    cell(c.table_label ? `${c.table_label} · ${c.label}` : c.label),
  );
  const lines = [
    head.join(','),
    ...result.rows.map((r) => r.map(cell).join(',')),
  ];
  const blob = new Blob(['\ufeff' + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  a.href = url;
  a.download = `${name}-${stamp}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function highlight(sql: string) {
  const re =
    /('(?:[^']|'')*')|\b(SELECT|FROM|INNER JOIN|LEFT JOIN|ON|WHERE|AND|OR|GROUP BY|ORDER BY|LIMIT|AS|DESC|ASC|IN|NOT)\b/g;
  const out: React.ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(sql))) {
    out.push(sql.slice(last, m.index));
    out.push(
      <span key={i++} className={m[1] ? 'str' : 'kw'}>
        {m[0]}
      </span>,
    );
    last = m.index + m[0].length;
  }
  out.push(sql.slice(last));
  return out;
}

const kindOf = (c: ResultColumn): Kind =>
  c.kind === 'measure'
    ? 'measure'
    : c.grain || /date|time/i.test(c.data_type || '')
      ? 'time'
      : 'dimension';

const fmt = (v: unknown, c: ResultColumn) => formatCell(v, c);

const ago = (d: Date | null) => {
  if (!d) return '';
  const s = Math.round((Date.now() - d.getTime()) / 1000);
  return s < 10
    ? 'vừa xong'
    : `lúc ${d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`;
};

interface Props {
  result: Result | null;
  running: boolean;
  error: string | null;
  stale: boolean;
  ranAt: Date | null;
  limit: number;
  canRun: boolean;
  onLimit: (n: number) => void;
  onSort: (key: string) => void;
  onRemove: (c: ResultColumn) => void;
  onRun: () => void;
  pivot?: string | null; // dimKey cột phân nhóm đang xoay thành cột
  onPivot?: (key: string | null) => void;
  // bấm vào một con số → danh sách các dòng tạo nên nó (giá trị phân nhóm của ô + đo lường)
  onDrill?: (
    values: { column: ResultColumn; value: string | number | boolean | null }[],
    measure: ResultColumn,
    value: string | number | boolean | null,
  ) => void;
  calcs?: TableCalc[];
  onCalc?: (metric: string, type: CalcType) => void; // bật / tắt một phép tính trên cột đo lường
  totals?: boolean;
  onTotals?: (on: boolean) => void;
}

const PIVOT_MAX = 30;

type Cell = string | number | boolean | null;
interface ViewCol extends ResultColumn {
  calc?: TableCalc;
  of?: string; // nhãn đo lường gốc của cột phép tính
}

export default function DataView(p: Props) {
  const [tab, setTab] = useState<'data' | 'sql'>('data');
  const { result } = p;

  const copy = (text: string) =>
    navigator.clipboard
      ?.writeText(text)
      .then(() => message.success('Đã chép SQL.'))
      .catch(() => message.error('Không chép được.'));

  // Xoay: cần một cột phân nhóm làm cột + ít nhất một đo lường; các cột phân nhóm còn lại làm hàng.
  const pivotKey = p.pivot || null;
  const pIdx =
    result && pivotKey
      ? result.columns.findIndex(
          (c) => c.kind === 'dimension' && columnKey(c) === pivotKey,
        )
      : -1;
  const pivotOn =
    !!result && pIdx >= 0 && result.columns.some((c) => c.kind === 'measure');

  // Bảng hiển thị = cột kết quả + cột phép tính đứng ngay sau đo lường gốc (như table calculation của Looker: tính trên
  // các dòng đang hiện, theo thứ tự đang sắp) + dòng Tổng do DB tính lại không chia nhóm.
  const view = useMemo(() => {
    if (!result) return null;
    const calcs = p.calcs || [];
    const cols: ViewCol[] = [];
    result.columns.forEach((c) => {
      cols.push(c);
      if (c.kind !== 'measure') return;
      calcs
        .filter((x) => x.metric === c.metric)
        .forEach((x) =>
          cols.push({
            ...c,
            key: `c:${x.type}:${c.metric}`,
            label: CALC_LABEL[x.type],
            calc: x,
            of: c.label,
          }),
        );
    });
    const at = (m: string) => result.columns.findIndex((c) => c.metric === m);
    const sums: Record<string, number> = {};
    calcs.forEach((x) => {
      const j = at(x.metric);
      sums[x.metric] = result.rows.reduce(
        (s, r) => s + (typeof r[j] === 'number' ? (r[j] as number) : 0),
        0,
      );
    });
    const src = Object.fromEntries(result.columns.map((c, j) => [c.key, j]));
    const rows: Cell[][] = result.rows.map((r, i) =>
      cols.map((c) => {
        if (!c.calc) return r[src[c.key]];
        const j = at(c.calc.metric);
        const v = r[j];
        if (typeof v !== 'number') return null;
        if (c.calc.type === 'pct')
          return sums[c.calc.metric]
            ? Math.round((v * 10000) / sums[c.calc.metric]) / 100
            : null;
        const prev = i > 0 ? result.rows[i - 1][j] : null;
        return typeof prev === 'number'
          ? Math.round((v - prev) * 100) / 100
          : null;
      }),
    );
    const totals = result.totals
      ? cols.map((c) =>
          c.kind !== 'measure'
            ? null
            : c.calc
              ? c.calc.type === 'pct'
                ? 100
                : null
              : result.totals?.[c.key] ?? null,
        )
      : null;
    return { cols, rows, totals };
  }, [result, p.calcs]);
  const hasDims = !!result?.columns.some((c) => c.kind === 'dimension');
  const hasMeasures = !!result?.columns.some((c) => c.kind === 'measure');

  const cellValue = (
    v: string | number | boolean | null,
    c: ResultColumn,
    values: { column: ResultColumn; value: string | number | boolean | null }[],
  ) =>
    c.kind === 'measure' && p.onDrill && v !== null ? (
      <button
        type="button"
        className="drill"
        title="Xem danh sách phía sau con số này"
        onClick={() => p.onDrill?.(values, c, v)}
      >
        {fmt(v, c)}
      </button>
    ) : (
      fmt(v, c)
    );

  const calcHeader = (c: ViewCol) => (
    <th
      key={c.key}
      className="num calc"
      style={{ background: CALC.head }}
      scope="col"
    >
      <div className="cell">
        <span
          className="h"
          style={{ cursor: 'default' }}
          title={`${c.label} của ${c.of} — tính trên các dòng đang hiện`}
        >
          <span className="tag" style={{ color: CALC.fg }}>
            {CALC.tag}
          </span>
          <span className="tb">Phép tính</span>
          <span className="lb">
            <span className="tx">
              {c.label}
              <span style={{ fontWeight: 400, color: T.text2 }}> · {c.of}</span>
            </span>
          </span>
        </span>
        <button
          type="button"
          className="rm"
          aria-label={`Bỏ phép tính ${c.label}`}
          onClick={() => c.calc && p.onCalc?.(c.calc.metric, c.calc.type)}
        >
          <CloseOutlined />
        </button>
      </div>
    </th>
  );

  const header = (c: ViewCol) => {
    if (c.calc) return calcHeader(c);
    const k = kindOf(c);
    const sorted = result?.sort.key === c.key ? result.sort.dir : null;
    const always = [
      ...(c.always || []),
      ...(c.subject_always || []).map((x) => `${x} (mặc định của chủ đề)`),
    ];
    return (
      <th
        key={c.key}
        className={
          [
            c.numeric && 'num',
            ((c.kind === 'measure' && p.onCalc && c.metric) ||
              (c.kind === 'dimension' && p.onPivot)) &&
              'wide',
          ]
            .filter(Boolean)
            .join(' ') || undefined
        }
        style={{ background: KIND[k].head }}
        scope="col"
      >
        <div className="cell">
          <button
            type="button"
            className="h"
            onClick={() => p.onSort(c.key)}
            aria-sort={
              sorted === 'asc'
                ? 'ascending'
                : sorted === 'desc'
                  ? 'descending'
                  : undefined
            }
            title={`${c.kind === 'measure' ? 'Đo lường' : c.table_label} · ${c.label} — bấm để sắp xếp`}
          >
            <span className="tag" style={{ color: KIND[k].fg }}>
              {k === 'time' ? <ClockCircleOutlined /> : KIND[k].tag}
            </span>
            <span className="tb">
              {c.kind === 'measure' ? 'Đo lường' : c.table_label}
            </span>
            <span className="lb">
              {c.pii && <LockOutlined aria-label="Thông tin cá nhân" />}
              <span className="tx">{c.label}</span>
              {always.length > 0 && (
                <Tooltip title={`Luôn lọc: ${always.join('; ')}`}>
                  <FilterOutlined
                    aria-label={`Luôn lọc: ${always.join('; ')}`}
                  />
                </Tooltip>
              )}
              {sorted === 'asc' && <CaretUpOutlined />}
              {sorted === 'desc' && <CaretDownOutlined />}
            </span>
          </button>
          {c.kind === 'dimension' && p.onPivot && (
            <Tooltip
              title={
                pivotOn && pivotKey === columnKey(c)
                  ? 'Bỏ xoay'
                  : 'Xoay thành cột (pivot)'
              }
            >
              <button
                type="button"
                className={`pv${pivotOn && pivotKey === columnKey(c) ? ' on' : ''}`}
                aria-label={`Xoay ${c.label} thành cột`}
                aria-pressed={pivotOn && pivotKey === columnKey(c)}
                onClick={() =>
                  p.onPivot?.(
                    pivotOn && pivotKey === columnKey(c) ? null : columnKey(c),
                  )
                }
              >
                <SwapOutlined />
              </button>
            </Tooltip>
          )}
          {c.kind === 'measure' && p.onCalc && c.metric && (
            <Dropdown
              trigger={['click']}
              overlay={
                <Menu
                  onClick={({ key }) =>
                    p.onCalc?.(c.metric as string, key as CalcType)
                  }
                  items={(Object.keys(CALC_LABEL) as CalcType[]).map((t) => ({
                    key: t,
                    label: CALC_LABEL[t],
                    icon: (p.calcs || []).some(
                      (x) => x.metric === c.metric && x.type === t,
                    ) ? (
                      <CheckOutlined />
                    ) : (
                      <span style={{ display: 'inline-block', width: 14 }} />
                    ),
                  }))}
                />
              }
            >
              <button
                type="button"
                className={`fx${(p.calcs || []).some((x) => x.metric === c.metric) ? ' on' : ''}`}
                aria-label={`Phép tính trên ${c.label}`}
                title="Thêm phép tính: % trên tổng, chênh lệch so với dòng trên"
              >
                <FunctionOutlined />
              </button>
            </Dropdown>
          )}
          <button
            type="button"
            className="rm"
            aria-label={`Bỏ cột ${c.label}`}
            onClick={() => p.onRemove(c)}
          >
            <CloseOutlined />
          </button>
        </div>
      </th>
    );
  };

  // Bảng xoay như Looker: giá trị của cột xoay thành nhóm cột, mỗi nhóm có đủ các đo lường; hàng là các cột phân
  // nhóm còn lại. Tối đa PIVOT_MAX giá trị để bảng còn đọc được.
  const pivotTable = (res: Result) => {
    const pc = res.columns[pIdx];
    const rowCols = res.columns
      .map((c, j) => ({ c, j }))
      .filter((x) => x.c.kind === 'dimension' && x.j !== pIdx);
    const ms = res.columns
      .map((c, j) => ({ c, j }))
      .filter((x) => x.c.kind === 'measure');
    const pvals: (string | number | boolean | null)[] = [];
    res.rows.forEach((r) => {
      if (!pvals.some((x) => x === r[pIdx])) pvals.push(r[pIdx]);
    });
    pvals.sort((a, b) =>
      a === null
        ? 1
        : b === null
          ? -1
          : String(a).localeCompare(String(b), 'vi', { numeric: true }),
    );
    const shown = pvals.slice(0, PIVOT_MAX);
    const rows = new Map<
      string,
      {
        dims: (string | number | boolean | null)[];
        cells: Map<string, (string | number | boolean | null)[]>;
      }
    >();
    res.rows.forEach((r) => {
      const k = JSON.stringify(rowCols.map((x) => r[x.j]));
      if (!rows.has(k))
        rows.set(k, { dims: rowCols.map((x) => r[x.j]), cells: new Map() });
      rows.get(k)!.cells.set(JSON.stringify(r[pIdx]), r);
    });
    return (
      <>
        {pvals.length > PIVOT_MAX && (
          <div className="stale-bar">
            <WarningOutlined /> {pc.label} có {pvals.length} giá trị — chỉ xoay{' '}
            {PIVOT_MAX} giá trị đầu.
          </div>
        )}
        <table aria-label="Kết quả (bảng xoay)" aria-busy={p.running}>
          <thead>
            <tr>
              <th className="idx" scope="col" rowSpan={2} />
              {rowCols.map((x) => (
                <th
                  key={x.c.key}
                  rowSpan={2}
                  scope="col"
                  style={{
                    background: KIND[kindOf(x.c)].head,
                    verticalAlign: 'bottom',
                  }}
                >
                  {header(x.c).props.children}
                </th>
              ))}
              {shown.map((v) => (
                <th
                  key={String(v)}
                  className="pvh"
                  colSpan={ms.length}
                  scope="colgroup"
                  style={{ background: KIND[kindOf(pc)].head }}
                >
                  <span className="k">{pc.label}: </span>
                  {v === null ? '—' : fmt(v, pc)}
                </th>
              ))}
            </tr>
            <tr>
              {shown.map((v) =>
                ms.map((m) => (
                  <th
                    key={`${String(v)}-${m.c.key}`}
                    className="num"
                    scope="col"
                    style={{ background: KIND.measure.head }}
                  >
                    <div
                      className="cell"
                      style={{
                        padding: '6px 10px',
                        fontSize: 12,
                        fontWeight: 600,
                      }}
                    >
                      {m.c.label}
                    </div>
                  </th>
                )),
              )}
              {!shown.length && <th />}
            </tr>
          </thead>
          <tbody>
            {Array.from(rows.values()).map((row, i) => (
              <tr key={i}>
                <td className="idx">{i + 1}</td>
                {row.dims.map((v, k) => (
                  <td key={k} className={v === null ? 'null' : undefined}>
                    {fmt(v, rowCols[k].c)}
                  </td>
                ))}
                {shown.map((pv) => {
                  const r = row.cells.get(JSON.stringify(pv));
                  const dims = [
                    ...rowCols.map((x, k) => ({
                      column: x.c,
                      value: row.dims[k],
                    })),
                    { column: pc, value: pv },
                  ];
                  return ms.map((m) => (
                    <td
                      key={`${String(pv)}-${m.c.key}`}
                      className={`num${!r || r[m.j] === null ? ' null' : ''}`}
                    >
                      {r ? cellValue(r[m.j], m.c, dims) : '—'}
                    </td>
                  ));
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </>
    );
  };

  let body: React.ReactNode;
  if (p.error) {
    body = (
      <div className="scroll">
        <div className="err" role="alert">
          <WarningOutlined style={{ marginTop: 3 }} />
          <span>{p.error}</span>
        </div>
      </div>
    );
  } else if (!result) {
    body = (
      <div className="scroll">
        <div className="blank">
          {p.running ? (
            <Spin />
          ) : (
            <div>
              <h3>
                {p.canRun
                  ? 'Bấm Chạy để xem kết quả'
                  : 'Chạy truy vấn để xem kết quả ở đây'}
              </h3>
              Chọn phân nhóm và đo lường ở panel Trường bên phải.
            </div>
          )}
        </div>
      </div>
    );
  } else if (tab === 'sql') {
    body = (
      <div className="sql">
        {result.sql.length > 1 && (
          <div className="why">
            Các đo lường có điều kiện luôn lọc khác nhau nên chạy{' '}
            {result.sql.length} câu riêng rồi ghép theo cột phân nhóm — con số
            khớp cách chatbot tính từng chỉ tiêu.
          </div>
        )}
        {result.sql.map((s, i) => (
          <div key={i}>
            <div className="cap">
              <span>
                {result.sql.length > 1 ? `Câu ${i + 1}` : 'Câu SQL đã chạy'}
              </span>
              <button type="button" className="copy" onClick={() => copy(s)}>
                <CopyOutlined /> Chép
              </button>
            </div>
            <pre>{highlight(s)}</pre>
          </div>
        ))}
      </div>
    );
  } else {
    body = (
      <div className={`scroll${p.stale ? ' stale' : ''}`}>
        {p.stale && (
          <div className="stale-bar">
            <WarningOutlined /> Truy vấn đã đổi —{' '}
            <a
              role="button"
              tabIndex={0}
              onClick={p.onRun}
              onKeyDown={(e) => e.key === 'Enter' && p.onRun()}
            >
              chạy lại
            </a>{' '}
            để cập nhật.
          </div>
        )}
        {pivotOn ? (
          pivotTable(result)
        ) : (
          <table aria-label="Kết quả" aria-busy={p.running}>
            <thead>
              <tr>
                <th className="idx" scope="col" />
                {(view?.cols || result.columns).map(header)}
              </tr>
            </thead>
            <tbody>
              {(view?.rows || result.rows).map((r, i) => {
                const raw = result.rows[i];
                const dims = result.columns
                  .map((c, j) => ({ column: c, value: raw[j] }))
                  .filter((x) => x.column.kind === 'dimension');
                return (
                  <tr key={i}>
                    <td className="idx">{i + 1}</td>
                    {(view?.cols || result.columns).map((c: ViewCol, j) => {
                      const v = r[j];
                      return (
                        <td
                          key={c.key}
                          className={
                            [
                              c.numeric ? 'num' : '',
                              v === null ? 'null' : '',
                              c.calc ? 'calc' : '',
                            ]
                              .filter(Boolean)
                              .join(' ') || undefined
                          }
                          title={v === null ? 'trống' : String(v)}
                        >
                          {c.calc
                            ? v === null
                              ? '—'
                              : `${c.calc.type === 'delta' && typeof v === 'number' && v > 0 ? '+' : ''}${fmt(v, c)}${
                                  c.calc.type === 'pct' ? '%' : ''
                                }`
                            : cellValue(v, c, dims)}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
            {view?.totals && result.rows.length > 0 && (
              <tfoot>
                <tr>
                  <td className="idx">Σ</td>
                  {view.cols.map((c, j) => {
                    const firstDim = view.cols.findIndex(
                      (x) => x.kind === 'dimension',
                    );
                    const v = view.totals?.[j] ?? null;
                    return (
                      <td key={c.key} className={c.numeric ? 'num' : undefined}>
                        {j === firstDim
                          ? 'Tổng'
                          : c.kind === 'measure' && v !== null
                            ? `${fmt(v, c)}${c.calc?.type === 'pct' ? '%' : ''}`
                            : ''}
                      </td>
                    );
                  })}
                </tr>
              </tfoot>
            )}
          </table>
        )}
        {!result.rows.length && (
          <div className="blank">Không có dòng nào thoả bộ lọc.</div>
        )}
      </div>
    );
  }

  return (
    <Box aria-label="Dữ liệu">
      {body}
      <footer>
        <div className="seg" role="tablist" aria-label="Xem">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'data'}
            onClick={() => setTab('data')}
          >
            Kết quả
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'sql'}
            onClick={() => setTab('sql')}
          >
            SQL
          </button>
        </div>
        {p.running && <Spin size="small" />}
        {result && !p.running && (
          <span>
            {result.rows.length.toLocaleString('vi-VN')} dòng ·{' '}
            {(result.elapsed_ms / 1000).toLocaleString('vi-VN', {
              maximumFractionDigits: 3,
            })}{' '}
            s{p.ranAt ? ` · ${ago(p.ranAt)}` : ''}
          </span>
        )}
        {result?.truncated && (
          <span className="warn">
            Còn dòng chưa hiện — tăng giới hạn hoặc lọc bớt
          </span>
        )}
        <span className="sp" />
        {p.onTotals && (
          <Tooltip title="Dòng Tổng cuối bảng — hệ thống tính lại không chia nhóm, nên tỉ lệ / trung bình ra đúng">
            <button
              type="button"
              className="dl"
              aria-pressed={!!p.totals}
              disabled={!hasDims || !hasMeasures || pivotOn}
              onClick={() => p.onTotals?.(!p.totals)}
            >
              Σ Tổng
            </button>
          </Tooltip>
        )}
        <Tooltip
          title={
            result?.truncated
              ? 'Chỉ tải các dòng đang hiện — tăng giới hạn dòng để tải thêm.'
              : 'Tải các dòng đang hiện thành tệp CSV (mở bằng Excel)'
          }
        >
          <button
            type="button"
            className="dl"
            disabled={!result || !result.rows.length || p.running}
            onClick={() =>
              result &&
              downloadCsv(
                view && !pivotOn
                  ? {
                      columns: view.cols,
                      rows: view.totals
                        ? [
                            ...view.rows,
                            view.totals.map((v, j) =>
                              j === 0 && view.cols[0].kind === 'dimension'
                                ? 'Tổng'
                                : v,
                            ),
                          ]
                        : view.rows,
                    }
                  : result,
              )
            }
          >
            <DownloadOutlined /> Tải CSV
          </button>
        </Tooltip>
        <span className="lim">
          Giới hạn dòng
          <Select
            size="small"
            aria-label="Giới hạn dòng"
            value={p.limit}
            style={{ width: 84 }}
            options={LIMITS.map((n) => ({
              value: n,
              label: n.toLocaleString('vi-VN'),
            }))}
            onChange={p.onLimit}
          />
        </span>
      </footer>
    </Box>
  );
}
