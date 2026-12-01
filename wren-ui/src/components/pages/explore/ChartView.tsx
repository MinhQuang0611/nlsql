import { useEffect, useMemo, useRef, useState } from 'react';
import styled from 'styled-components';
import CaretRightOutlined from '@ant-design/icons/CaretRightOutlined';
import BarChartOutlined from '@ant-design/icons/BarChartOutlined';
import { Result, ResultColumn, isYear } from './types';
import { T } from './theme';

// Khối "Biểu đồ" như mục Visualization của Explore Looker / Chart của Playground Cube. Dạng chọn tự động theo kết quả
// (skill dataviz): không phân nhóm → ô số liệu (không vẽ biểu đồ một cột); một phân nhóm thời gian → đường; một phân
// nhóm khác → cột (nhiều nhóm / nhãn dài → thanh ngang xếp từ lớn đến nhỏ); hai phân nhóm → cột chồng, chuỗi màu theo
// bảng màu cố định (tối đa 8, phần dư gộp "Khác"). Nhiều đo lường → mỗi đo lường một biểu đồ nhỏ (không hai trục).
// Bảng màu: palette chuẩn của skill dataviz, đã chạy validate_palette.js trên nền trắng (PASS; 3 màu dưới 3:1 →
// luôn có bảng số liệu ngay dưới + chú thích).
const SERIES = [
  '#2a78d6',
  '#eb6834',
  '#1baf7a',
  '#eda100',
  '#e87ba4',
  '#008300',
  '#6250d6',
  '#e34948',
];
const OTHER = '#9aa0a6';
const MAX_SERIES = 8;
const MAX_BARS = 20; // cột đứng
const MAX_HBARS = 15; // thanh ngang — giữ biểu đồ không cao quá, bảng vẫn thấy được

export type Viz = 'auto' | 'bar' | 'hbar' | 'line' | 'single';
export const VIZ: { key: Viz; label: string }[] = [
  { key: 'auto', label: 'Tự chọn' },
  { key: 'bar', label: 'Cột' },
  { key: 'hbar', label: 'Thanh ngang' },
  { key: 'line', label: 'Đường' },
  { key: 'single', label: 'Số liệu' },
];

const Box = styled.section`
  background: ${T.panel};
  border: 1px solid ${T.line};
  border-radius: 8px;
  > .top {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 10px 6px 14px;
  }
  > .top .tg {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 10px;
    border: 0;
    background: none;
    padding: 4px 0;
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    color: ${T.text};
    cursor: pointer;
  }
  > .top .tg .car {
    font-size: 10px;
    color: ${T.text3};
    transition: transform 0.15s ${T.ease};
  }
  > .top .tg[aria-expanded='true'] .car {
    transform: rotate(90deg);
  }
  > .top .tg:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 2px;
  }
  .seg {
    display: inline-flex;
    margin-left: auto;
    padding: 2px;
    border: 1px solid ${T.line};
    border-radius: 999px;
  }
  .seg button {
    appearance: none;
    height: 26px;
    padding: 0 12px;
    border: 0;
    border-radius: 999px;
    background: none;
    font: inherit;
    font-size: 12.5px;
    font-weight: 500;
    color: ${T.text2};
    cursor: pointer;
  }
  .seg button[aria-pressed='true'] {
    color: #174ea6;
    background: #e8f0fe;
  }
  .seg button:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .seg button:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 1px;
  }
  .body {
    padding: 4px 14px 14px;
    border-top: 1px solid ${T.lineSoft};
  }
  .vega {
    width: 100%;
  }
  .note {
    margin-top: 6px;
    font-size: 12px;
    color: ${T.text2};
  }
  .empty {
    padding: 28px 0;
    text-align: center;
    font-size: 13px;
    color: ${T.text2};
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
    gap: 12px;
    padding-top: 10px;
  }
  .tile {
    padding: 14px 16px;
    border: 1px solid ${T.line};
    border-radius: 8px;
  }
  .tile .l {
    font-size: 12.5px;
    color: ${T.text2};
  }
  .tile .v {
    margin-top: 4px;
    font-size: 30px;
    font-weight: 600;
    letter-spacing: -0.02em;
    line-height: 1.15;
    font-variant-numeric: tabular-nums;
    color: ${T.text};
  }
  .tile .s {
    margin-top: 4px;
    font-size: 12px;
    color: ${T.text3};
  }
  &.bare {
    border: 0;
    border-radius: 0;
    background: none;
  }
  &.bare .top {
    display: none;
  }
  &.bare .body {
    padding: 0;
    border-top: 0;
  }
`;

// Nạp vega-embed lúc chạy (tránh lỗi ESM top-level-await khi build), giống components/chart.
// vega / vega-lite / vega-embed đã nạp từ CDN ở pages/_document.tsx (biến toàn cục) — dùng bản đó; import module
// vega-embed trong bản build này lỗi ngay lúc nạp. Dịch vega-lite → vega bằng compile rồi mới embed, như components/chart.
type Embed = (
  el: HTMLElement,
  spec: unknown,
  opts: unknown,
) => Promise<{ finalize: () => void }>;
type Compile = (spec: unknown) => { spec: unknown };
const loadEmbed = async (): Promise<{ embed: Embed; compile: Compile }> => {
  const w = window as unknown as {
    vegaEmbed?: Embed;
    vegaLite?: { compile: Compile };
  };
  for (let i = 0; i < 40 && (!w.vegaEmbed || !w.vegaLite); i++)
    await new Promise((r) => setTimeout(r, 100));
  if (w.vegaEmbed && w.vegaLite)
    return { embed: w.vegaEmbed, compile: w.vegaLite.compile };
  const [vl, ve] = await Promise.all([
    import('vega-lite'),
    import('vega-embed'),
  ]);
  return {
    embed: ve.default as unknown as Embed,
    compile: vl.compile as unknown as Compile,
  };
};

const fmtNum = (v: unknown) =>
  typeof v === 'number'
    ? v.toLocaleString('vi-VN', { maximumFractionDigits: 2 })
    : v === null || v === undefined
      ? '—'
      : String(v);

const isTimeCol = (c?: ResultColumn) =>
  !!c && (!!c.grain || /date|time/i.test(c.data_type || ''));

interface Props {
  result: Result | null;
  stale: boolean;
  // Ô dashboard: chỉ phần vẽ (không viền, không thanh "Biểu đồ" / chọn dạng); dạng do ô quyết định.
  bare?: boolean;
  viz?: Viz;
}

export default function ChartView({
  result,
  stale,
  bare,
  viz: fixedViz,
}: Props) {
  const [open, setOpen] = useState(true);
  const [ownViz, setViz] = useState<Viz>('auto');
  const viz = fixedViz ?? ownViz;
  const ref = useRef<HTMLDivElement>(null);
  const view = useRef<{ finalize: () => void } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');

  const plan = useMemo(() => {
    if (!result || !result.rows.length) return null;
    const dims = result.columns
      .map((c, i) => ({ c, i }))
      .filter((x) => x.c.kind === 'dimension');
    const meas = result.columns
      .map((c, i) => ({ c, i }))
      .filter((x) => x.c.kind === 'measure');
    if (!meas.length)
      return {
        kind: 'none' as const,
        reason: 'Chọn ít nhất một đo lường để vẽ biểu đồ.',
      };
    if (!dims.length || viz === 'single')
      return { kind: 'tiles' as const, dims, meas };
    if (dims.length > 2 || (dims.length === 2 && meas.length > 1))
      return {
        kind: 'none' as const,
        reason:
          'Biểu đồ vẽ được tối đa 2 trường phân nhóm, và chỉ 1 đo lường khi có 2 phân nhóm — bỏ bớt trường, hoặc xem bảng bên dưới.',
      };
    const d0 = dims[0];
    // Cột năm dạng số (khoá 2024, năm học 2025) cũng là thời gian: vẽ theo thứ tự năm, không theo độ lớn.
    const time = isTimeCol(d0.c) || result.rows.every((r) => r[d0.i] === null || isYear(r[d0.i], d0.c));
    const cats = new Set(result.rows.map((r) => String(r[d0.i]))).size;
    const longLabels = result.rows.some(
      (r) => String(r[d0.i] ?? '').length > 14,
    );
    const form: 'bar' | 'hbar' | 'line' =
      viz === 'bar' || viz === 'hbar' || viz === 'line'
        ? viz
        : time
          ? 'line'
          : cats > 12 || longLabels
            ? 'hbar'
            : 'bar';
    return { kind: 'chart' as const, dims, meas, form, time, cats };
  }, [result, viz]);

  useEffect(() => {
    let cancelled = false;
    view.current?.finalize();
    view.current = null;
    setError(null);
    setNote('');
    if (!open || !plan || plan.kind !== 'chart' || !ref.current || !result)
      return;
    const { dims, meas, form, time } = plan;
    const d0 = dims[0];
    const d1 = dims[1];
    const lab = (c: ResultColumn) => c.label;

    // Dữ liệu dạng dài: mỗi dòng × mỗi đo lường. Chuỗi (màu) = phân nhóm thứ 2.
    let rows = result.rows.map((r) => ({
      x: r[d0.i] === null ? '(trống)' : r[d0.i],
      s: d1 ? (r[d1.i] === null ? '(trống)' : String(r[d1.i])) : null,
      vals: meas.map((m) =>
        typeof r[m.i] === 'number' ? (r[m.i] as number) : Number(r[m.i]) || 0,
      ),
    }));
    let note = '';
    // Gộp chuỗi dư vào "Khác" (không sinh màu thứ 9).
    let seriesOrder: string[] = [];
    if (d1) {
      const totals: Record<string, number> = {};
      rows.forEach(
        (r) =>
          (totals[r.s as string] = (totals[r.s as string] || 0) + r.vals[0]),
      );
      seriesOrder = Object.keys(totals).sort((a, b) => totals[b] - totals[a]);
      if (seriesOrder.length > MAX_SERIES) {
        const keep = new Set(seriesOrder.slice(0, MAX_SERIES - 1));
        rows = rows.map((r) =>
          keep.has(r.s as string) ? r : { ...r, s: 'Khác' },
        );
        note = `Gộp ${seriesOrder.length - (MAX_SERIES - 1)} nhóm nhỏ của “${lab(d1.c)}” vào “Khác”.`;
        seriesOrder = [...seriesOrder.slice(0, MAX_SERIES - 1), 'Khác'];
      }
    }
    // Thanh / cột không thời gian: chỉ vẽ MAX_BARS nhóm lớn nhất.
    // Thứ tự nhóm chung cho mọi biểu đồ nhỏ: theo đo lường đầu tiên, lớn → nhỏ (thời gian thì theo thời gian).
    const totals: Record<string, number> = {};
    rows.forEach(
      (r) => (totals[String(r.x)] = (totals[String(r.x)] || 0) + r.vals[0]),
    );
    let order = Object.keys(totals).sort((a, b) => totals[b] - totals[a]);
    const cap = form === 'hbar' ? MAX_HBARS : MAX_BARS;
    if (!time && form !== 'line' && order.length > cap) {
      note = [
        note,
        `Vẽ ${cap} nhóm lớn nhất trên ${order.length} — xem đủ ở bảng bên dưới.`,
      ]
        .filter(Boolean)
        .join(' ');
      order = order.slice(0, cap);
      const keep = new Set(order);
      rows = rows.filter((r) => keep.has(String(r.x)));
    }
    // Độ mịn năm: giá trị là số (2024) — vẽ trục thứ tự, không phải mốc thời gian (sẽ bị hiểu là mili-giây).
    const temporal = isTimeCol(d0.c) && d0.c.grain !== 'year' && d0.c.grain !== 'quarter';
    if (time && !temporal) rows = rows.map((r) => ({ ...r, x: String(r.x) }));

    const values = rows.flatMap((r) =>
      meas.map((m, k) => ({ x: r.x, s: r.s, m: lab(m.c), v: r.vals[k] })),
    );
    const xField = { field: 'x', title: lab(d0.c) };
    const colors = d1
      ? {
          field: 's',
          title: lab(d1.c),
          scale: {
            domain: seriesOrder,
            range: seriesOrder.map((s, i) =>
              s === 'Khác' ? OTHER : SERIES[i % SERIES.length],
            ),
          },
          legend: { orient: 'top', title: null, symbolType: 'square' },
        }
      : { value: SERIES[0] };
    const tooltip = [
      { field: 'x', title: lab(d0.c), type: temporal ? 'temporal' : 'nominal' },
      ...(d1 ? [{ field: 's', title: lab(d1.c) }] : []),
      {
        field: 'v',
        title: meas.length > 1 ? 'Giá trị' : lab(meas[0].c),
        format: ',.4~f',
      },
    ];
    const one = (measure: string) => {
      const data = { values: values.filter((v) => v.m === measure) };
      if (form === 'line')
        return {
          data,
          height: 240,
          mark: {
            type: 'line',
            strokeWidth: 2,
            point: { filled: true, size: 64 },
          },
          encoding: {
            x: {
              ...xField,
              type: temporal ? 'temporal' : 'ordinal',
              sort: 'ascending',
              axis: { labelAngle: 0, title: null },
            },
            y: {
              field: 'v',
              type: 'quantitative',
              title: null,
              axis: { format: '~s' },
            },
            color: colors,
            tooltip,
          },
        };
      const horizontal = form === 'hbar';
      const n0 = order.length;
      const cat = {
        ...xField,
        type: time ? 'ordinal' : 'nominal',
        sort: time ? 'ascending' : order,
        axis: {
          title: null,
          labelLimit: 220,
          labelAngle: horizontal || n0 <= 8 ? 0 : -30,
        },
      };
      const val = {
        field: 'v',
        type: 'quantitative',
        stack: d1 ? 'zero' : null,
        title: null,
        axis: { format: '~s' },
      };
      const n = new Set(data.values.map((v) => String(v.x))).size;
      return {
        data,
        ...(horizontal ? { height: Math.max(96, n * 24) } : { height: 240 }),
        mark: {
          type: 'bar',
          cornerRadiusEnd: d1 ? 0 : 4,
          stroke: d1 ? '#ffffff' : null,
          strokeWidth: d1 ? 2 : 0,
        },
        encoding: horizontal
          ? { y: cat, x: val, color: colors, tooltip }
          : { x: cat, y: val, color: colors, tooltip },
      };
    };
    const spec = {
      $schema: 'https://vega.github.io/schema/vega-lite/v5.json',
      width: 'container',
      autosize: { type: 'fit-x', contains: 'padding' },
      config: {
        font: 'Be Vietnam Pro, system-ui, sans-serif',
        view: { stroke: null },
        axis: {
          labelColor: '#5f6368',
          titleColor: '#5f6368',
          labelFontSize: 11.5,
          titleFontSize: 12,
          titleFontWeight: 500,
          domain: false,
          ticks: false,
          grid: true,
          gridColor: '#eef0f2',
          labelPadding: 6,
        },
        axisBand: { grid: false },
        legend: { labelColor: '#3c4043', labelFontSize: 12, symbolSize: 90 },
        bar: { binSpacing: 2 },
        scale: { bandPaddingInner: 0.28 },
      },
      ...(meas.length > 1
        ? {
            vconcat: meas.map((m) => ({
              ...one(lab(m.c)),
              width: 'container',
              title: {
                text: lab(m.c),
                anchor: 'start',
                fontSize: 13,
                fontWeight: 600,
                color: '#202124',
              },
            })),
            spacing: 24,
          }
        : one(lab(meas[0].c))),
    };

    loadEmbed()
      .then(({ embed, compile }) =>
        embed(ref.current as HTMLDivElement, compile(spec).spec, {
          mode: 'vega',
          renderer: 'svg',
          actions: false,
          formatLocale: {
            decimal: ',',
            thousands: '.',
            grouping: [3],
            currency: ['', ' ₫'],
          },
          timeFormatLocale: {
            dateTime: '%x, %X',
            date: '%d/%m/%Y',
            time: '%H:%M:%S',
            periods: ['SA', 'CH'],
            days: [
              'Chủ nhật',
              'Thứ hai',
              'Thứ ba',
              'Thứ tư',
              'Thứ năm',
              'Thứ sáu',
              'Thứ bảy',
            ],
            shortDays: ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'],
            months: [
              'Tháng 1',
              'Tháng 2',
              'Tháng 3',
              'Tháng 4',
              'Tháng 5',
              'Tháng 6',
              'Tháng 7',
              'Tháng 8',
              'Tháng 9',
              'Tháng 10',
              'Tháng 11',
              'Tháng 12',
            ],
            shortMonths: [
              'Th1',
              'Th2',
              'Th3',
              'Th4',
              'Th5',
              'Th6',
              'Th7',
              'Th8',
              'Th9',
              'Th10',
              'Th11',
              'Th12',
            ],
          },
        }),
      )
      .then((res) => {
        if (cancelled) return res.finalize();
        view.current = res;
        setNote(note);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e?.message || e));
      });
    return () => {
      cancelled = true;
    };
  }, [plan, open, result]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => view.current?.finalize(), []);

  const canSingle = !!plan && plan.kind !== 'none';

  return (
    <Box aria-label="Biểu đồ" className={bare ? 'bare' : undefined}>
      <div className="top">
        <button
          type="button"
          className="tg"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <CaretRightOutlined className="car" />
          <BarChartOutlined style={{ color: T.text2 }} />
          Biểu đồ
        </button>
        {open && (
          <div className="seg" role="group" aria-label="Dạng biểu đồ">
            {VIZ.map((v) => (
              <button
                key={v.key}
                type="button"
                aria-pressed={viz === v.key}
                disabled={
                  !result ||
                  (v.key === 'single'
                    ? !canSingle
                    : v.key !== 'auto' &&
                      plan?.kind !== 'chart' &&
                      viz !== v.key)
                }
                onClick={() => setViz(v.key)}
              >
                {v.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {open && (
        <div className="body" style={{ opacity: stale ? 0.45 : 1 }}>
          {!result ? (
            <div className="empty">Chạy truy vấn để vẽ biểu đồ.</div>
          ) : !result.rows.length ? (
            <div className="empty">Không có dòng nào để vẽ.</div>
          ) : plan?.kind === 'none' ? (
            <div className="empty">{plan.reason}</div>
          ) : plan?.kind === 'tiles' ? (
            <div className="tiles">
              {plan.meas.map((m) => {
                const total = plan.dims.length
                  ? result.rows.reduce(
                      (s, r) =>
                        s +
                        (typeof r[m.i] === 'number' ? (r[m.i] as number) : 0),
                      0,
                    )
                  : (result.rows[0][m.i] as number);
                const additive =
                  !/tỉ lệ|tỷ lệ|trung bình|%|cao nhất|thấp nhất|tuổi/i.test(
                    m.c.label,
                  );
                return (
                  <div className="tile" key={m.c.key}>
                    <div className="l">{m.c.label}</div>
                    <div className="v">
                      {plan.dims.length && !additive ? '—' : fmtNum(total)}
                    </div>
                    {plan.dims.length > 0 && (
                      <div className="s">
                        {additive
                          ? `tổng ${result.rows.length.toLocaleString('vi-VN')} dòng`
                          : 'không cộng dồn được — xem bảng'}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <>
              {error && (
                <div className="empty" style={{ color: '#a50e0e' }}>
                  Không vẽ được biểu đồ: {error}
                </div>
              )}
              <div className="vega" ref={ref} />
              {note && <div className="note">{note}</div>}
            </>
          )}
        </div>
      )}
    </Box>
  );
}
