import styled from 'styled-components';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Popover, Select, Table, Tooltip } from 'antd';
import TableOutlined from '@ant-design/icons/TableOutlined';
import BarChartOutlined from '@ant-design/icons/BarChartOutlined';
import LineChartOutlined from '@ant-design/icons/LineChartOutlined';
import PieChartOutlined from '@ant-design/icons/PieChartOutlined';
import SlidersOutlined from '@ant-design/icons/SlidersOutlined';
import { T } from '@/components/pages/explore/theme';

// Khối dữ liệu dưới câu trả lời chat: bảng / biểu đồ đổi được ngay tại chỗ (vega-lite nạp qua CDN ở _app.tsx). Cùng
// bảng màu và kiểu trục với biểu đồ trang Khám phá. Chọn sẵn trục theo kiểu dữ liệu: trục giá trị luôn là cột số (cấu
// hình LLM đôi khi chọn nhầm cột mã), trục nhóm ưu tiên cột chữ có tên (ten) hơn cột mã.
declare global {
  interface Window {
    vegaEmbed: any;
  }
}

type ChartType = 'table' | 'bar' | 'line' | 'pie' | 'area' | 'scatter';

const TYPES: { key: ChartType; label: string; icon: React.ReactNode }[] = [
  { key: 'table', label: 'Bảng', icon: <TableOutlined /> },
  { key: 'bar', label: 'Cột', icon: <BarChartOutlined /> },
  { key: 'line', label: 'Đường', icon: <LineChartOutlined /> },
  { key: 'pie', label: 'Tròn', icon: <PieChartOutlined /> },
];

const MARK: Record<string, string> = {
  bar: 'bar',
  line: 'line',
  area: 'area',
  pie: 'arc',
  scatter: 'point',
};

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

const Panel = styled.div`
  margin-top: 14px;
  border: 1px solid ${T.line};
  border-radius: 12px;
  background: ${T.panel};
  overflow: hidden;
`;

const Bar = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 8px 0 10px;
  .seg {
    display: inline-flex;
    gap: 2px;
    padding: 2px;
    border-radius: 8px;
    background: ${T.hover};
  }
  .seg button {
    appearance: none;
    display: inline-grid;
    place-items: center;
    width: 30px;
    height: 26px;
    border: 0;
    border-radius: 6px;
    background: none;
    font-size: 14px;
    color: ${T.text3};
    cursor: pointer;
    transition:
      background 0.12s ${T.ease},
      color 0.12s ${T.ease};
  }
  .seg button:hover {
    color: ${T.text};
  }
  .seg button[aria-pressed='true'] {
    background: ${T.panel};
    color: ${T.text};
    box-shadow:
      0 0 0 1px rgba(32, 33, 36, 0.06),
      0 1px 2px rgba(32, 33, 36, 0.08);
  }
  .tune {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 10px;
    border: 0;
    border-radius: 8px;
    background: none;
    font: inherit;
    font-size: 12.5px;
    color: ${T.text2};
    cursor: pointer;
  }
  .tune:hover {
    background: ${T.hover};
    color: ${T.text};
  }
  .seg button:focus-visible,
  .tune:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 1px;
  }
`;

const Axes = styled.div`
  display: grid;
  gap: 10px;
  width: 240px;
  label {
    display: grid;
    gap: 4px;
  }
  label > span {
    font-size: 12px;
    font-weight: 500;
    color: ${T.text2};
  }
`;

const Area = styled.div`
  padding: 12px 14px 8px;
  min-height: 300px;
  .ant-table {
    font-variant-numeric: tabular-nums;
  }
  .ant-table-thead > tr > th {
    background: #f8f9fa;
    font-size: 12px;
    font-weight: 600;
    color: ${T.text2};
  }
  .ant-table-tbody > tr > td {
    color: ${T.text};
  }
  &.table {
    min-height: 0;
    padding: 8px 0 0;
  }
  &.table .ant-pagination {
    margin: 10px 12px !important;
  }
`;

interface Props {
  chartConfig: {
    chart_type?: string;
    x_axis?: string | null;
    y_axis?: string | null;
    group_by?: string | null;
    title?: string | null;
    x_label?: string | null;
    y_label?: string | null;
  };
  data: Record<string, any>[];
  /** tên cột → tên hiển thị (vd. so_sinh_vien → "Số sinh viên đang học") */
  labels?: Record<string, string>;
}

const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

const fmt = (v: unknown) =>
  isNum(v)
    ? Number.isInteger(v) && (v as number) >= 1900 && (v as number) <= 2100
      ? String(v) // năm
      : (v as number).toLocaleString('vi-VN', { maximumFractionDigits: 2 })
    : v === null || v === undefined
      ? '—'
      : String(v);

async function embedder(): Promise<any> {
  for (let i = 0; i < 40 && !window.vegaEmbed; i++)
    await new Promise((r) => setTimeout(r, 100));
  return window.vegaEmbed;
}

export default function ChatChartAnswer({
  chartConfig,
  data,
  labels = {},
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const columns = useMemo(
    () => (data && data.length ? Object.keys(data[0]) : []),
    [data],
  );
  const numeric = useMemo(
    () =>
      columns.filter(
        (c) =>
          data.some((r) => isNum(r[c])) &&
          data.every((r) => r[c] === null || isNum(r[c])),
      ),
    [columns, data],
  );
  const textual = columns.filter((c) => !numeric.includes(c));
  const label = (c: string | null) => (c ? labels[c] || c : '');
  // tiêu đề trục chỉ hiện khi có tên dễ đọc — tên cột thô (ten, ma) thì bỏ
  const axisTitle = (c: string | null) => (c && labels[c]) || null;

  const pickX = () => {
    const x = chartConfig?.x_axis;
    if (x && columns.includes(x) && !(numeric.includes(x) && textual.length))
      return x;
    return (
      textual.find((c) => /ten|name/i.test(c)) ||
      textual[0] ||
      columns[0] ||
      null
    );
  };
  const pickY = (x: string | null) => {
    const y = chartConfig?.y_axis;
    if (y && numeric.includes(y) && y !== x) return y;
    return numeric.find((c) => c !== x) || numeric[0] || null;
  };
  const pickType = (): ChartType => {
    const t = (chartConfig?.chart_type || 'bar').toLowerCase();
    if (!numeric.length || t === 'number' || t === 'table') return 'table';
    return (TYPES.some((x) => x.key === t) ? t : 'bar') as ChartType;
  };

  const [type, setType] = useState<ChartType>(pickType);
  const [x, setX] = useState<string | null>(pickX);
  const [y, setY] = useState<string | null>(() => pickY(pickX()));
  const [color, setColor] = useState<string | null>(
    chartConfig?.group_by && columns.includes(chartConfig.group_by)
      ? chartConfig.group_by
      : null,
  );

  useEffect(() => {
    const nx = pickX();
    setType(pickType());
    setX(nx);
    setY(pickY(nx));
    setColor(
      chartConfig?.group_by && columns.includes(chartConfig.group_by)
        ? chartConfig.group_by
        : null,
    );
  }, [chartConfig, columns]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (type === 'table' || !ref.current || !x || !y) return;
    let alive = true;
    const mark = MARK[type] || 'bar';
    const xType =
      isNum(data[0]?.[x]) && !/^(nam|year)/i.test(x)
        ? 'quantitative'
        : 'nominal';
    const enc: any =
      mark === 'arc'
        ? {
            theta: {
              field: y,
              type: 'quantitative',
              stack: true,
              title: axisTitle(y),
            },
            color: {
              field: x,
              type: 'nominal',
              title: axisTitle(x),
              scale: { range: SERIES },
            },
          }
        : {
            x: {
              field: x,
              type: mark === 'point' ? xType : 'nominal',
              title: axisTitle(x),
              sort: mark === 'bar' && !color ? '-y' : undefined,
              axis: { labelAngle: data.length > 6 ? -40 : 0, labelLimit: 140 },
            },
            y: { field: y, type: 'quantitative', title: axisTitle(y) },
            color: color
              ? {
                  field: color,
                  type: 'nominal',
                  title: axisTitle(color),
                  scale: { range: SERIES },
                }
              : { value: SERIES[0] },
          };
    enc.tooltip = columns.map((c) => ({
      field: c,
      title: label(c),
      type: numeric.includes(c) ? 'quantitative' : 'nominal',
      ...(numeric.includes(c) ? { format: ',.4~f' } : {}),
    }));
    const spec = {
      $schema: 'https://vega.github.io/schema/vega-lite/v5.json',
      width: 'container',
      height: 280,
      autosize: { type: 'fit', contains: 'padding' },
      data: { values: data },
      mark: {
        type: mark,
        ...(mark === 'bar' ? { cornerRadiusEnd: 4, maxBandSize: 48 } : {}),
        ...(mark === 'line' ? { point: { size: 50 }, strokeWidth: 2 } : {}),
        ...(mark === 'area' ? { line: true, opacity: 0.25 } : {}),
        ...(mark === 'arc'
          ? { innerRadius: 60, stroke: '#fff', strokeWidth: 2 }
          : {}),
        ...(mark === 'point' ? { size: 64, filled: true } : {}),
      },
      encoding: enc,
      config: {
        view: { stroke: 'transparent' },
        font: "'Be Vietnam Pro', system-ui, -apple-system, 'Segoe UI', sans-serif",
        locale: { number: { decimal: ',', thousands: '.', grouping: [3] } },
        axis: {
          labelColor: '#5f6368',
          titleColor: '#5f6368',
          labelFontSize: 11.5,
          titleFontSize: 12,
          titleFontWeight: 500,
          gridColor: '#eef0f2',
          domainColor: '#dadce0',
          tickColor: '#dadce0',
        },
        legend: {
          labelColor: '#3c4043',
          titleColor: '#5f6368',
          labelFontSize: 12,
        },
      },
    };
    embedder().then((embed) => {
      if (alive && embed && ref.current)
        embed(ref.current, spec, { actions: false, renderer: 'svg' }).catch(
          () => undefined,
        );
    });
    return () => {
      alive = false;
    };
  }, [type, x, y, color, data]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!columns.length) return null;
  const opts = (list: string[]) =>
    list.map((c) => ({ value: c, label: label(c) }));

  const axes = (
    <Axes>
      <label>
        <span>{type === 'pie' ? 'Nhóm' : 'Trục ngang'}</span>
        <Select
          size="small"
          value={x || undefined}
          onChange={setX}
          options={opts(columns)}
          dropdownMatchSelectWidth={false}
        />
      </label>
      <label>
        <span>Giá trị</span>
        <Select
          size="small"
          value={y || undefined}
          onChange={setY}
          options={opts(numeric)}
          dropdownMatchSelectWidth={false}
        />
      </label>
      {type !== 'pie' && (
        <label>
          <span>Tô màu theo</span>
          <Select
            size="small"
            allowClear
            placeholder="không"
            value={color || undefined}
            onChange={(v) => setColor(v || null)}
            options={opts(textual.filter((c) => c !== x))}
            dropdownMatchSelectWidth={false}
          />
        </label>
      )}
    </Axes>
  );

  return (
    <Panel>
      <Bar>
        <div className="seg" role="group" aria-label="Kiểu hiển thị">
          {TYPES.filter((t) => t.key === 'table' || numeric.length).map((t) => (
            <Tooltip key={t.key} title={t.label} mouseEnterDelay={0.3}>
              <button
                type="button"
                aria-pressed={type === t.key}
                aria-label={t.label}
                onClick={() => setType(t.key)}
              >
                {t.icon}
              </button>
            </Tooltip>
          ))}
        </div>
        {type !== 'table' && (
          <Popover trigger="click" placement="bottomRight" content={axes}>
            <button type="button" className="tune" aria-label="Chỉnh trục">
              <SlidersOutlined /> Trục
            </button>
          </Popover>
        )}
      </Bar>
      <Area className={type === 'table' ? 'table' : undefined}>
        {type === 'table' ? (
          <Table
            dataSource={data.map((r, i) => ({ ...r, __k: i }))}
            rowKey="__k"
            columns={columns.map((c) => ({
              title: label(c),
              dataIndex: c,
              key: c,
              ellipsis: true,
              align: numeric.includes(c) ? ('right' as const) : undefined,
              render: (v: unknown) => fmt(v),
              sorter: numeric.includes(c)
                ? (a: any, b: any) => (a[c] ?? 0) - (b[c] ?? 0)
                : undefined,
            }))}
            pagination={
              data.length > 10
                ? {
                    pageSize: 10,
                    size: 'small',
                    showTotal: (t: number) =>
                      `${t.toLocaleString('vi-VN')} dòng`,
                  }
                : false
            }
            size="small"
            scroll={{ x: 'max-content' }}
          />
        ) : (
          <div ref={ref} style={{ width: '100%', minHeight: 280 }} />
        )}
      </Area>
    </Panel>
  );
}
