import { useEffect, useState } from 'react';
import styled from 'styled-components';
import { Popconfirm, Select, Spin, Tooltip } from 'antd';
import CompassOutlined from '@ant-design/icons/CompassOutlined';
import DeleteOutlined from '@ant-design/icons/DeleteOutlined';
import ColumnWidthOutlined from '@ant-design/icons/ColumnWidthOutlined';
import ArrowLeftOutlined from '@ant-design/icons/ArrowLeftOutlined';
import ArrowRightOutlined from '@ant-design/icons/ArrowRightOutlined';
import WarningOutlined from '@ant-design/icons/WarningOutlined';
import ChartView, { VIZ, Viz } from '@/components/pages/explore/ChartView';
import { SavedQuery } from '@/components/pages/explore/SavedQueries';
import { KIND, T } from '@/components/pages/explore/theme';
import {
  Result,
  api,
  formatCell,
  toParams,
} from '@/components/pages/explore/types';

// Một ô của dashboard (như tile của Looker): chạy truy vấn đã lưu qua cùng API trang Khám phá, hiện thành biểu đồ / số
// liệu / bảng gọn. Ô chỉ trỏ tới truy vấn đã lưu — sửa truy vấn ở Khám phá thì ô tự theo.
export type TileViz = Viz | 'table';

export interface TileDef {
  id: string;
  saved_query_id: number;
  title?: string | null;
  viz: TileViz;
  w: 1 | 2;
}

const TABLE_ROWS = 10;

const Card = styled.article<{ $w: 1 | 2 }>`
  grid-column: span ${(p) => p.$w};
  display: flex;
  flex-direction: column;
  min-width: 0;
  background: ${T.panel};
  border: 1px solid ${T.line};
  border-radius: 10px;
  @media (max-width: 900px) {
    grid-column: span 1;
  }
  > header {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 12px 12px 8px 16px;
  }
  .t {
    min-width: 0;
    flex: 1;
  }
  .t h3 {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    letter-spacing: -0.005em;
    color: ${T.text};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .t .s {
    margin-top: 2px;
    font-size: 12px;
    color: ${T.text3};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .flt {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 6px;
  }
  .flt span {
    max-width: 100%;
    padding: 0 8px;
    border-radius: 999px;
    font-size: 11.5px;
    line-height: 20px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .flt .on {
    color: #174ea6;
    background: #e8f0fe;
  }
  .flt .off {
    color: ${T.text3};
    background: ${T.hover};
  }
  .acts {
    display: flex;
    align-items: center;
    gap: 2px;
    opacity: 0.45;
    transition: opacity 0.12s ${T.ease};
  }
  &:hover .acts,
  &:focus-within .acts {
    opacity: 1;
  }
  .acts .ant-select {
    width: 118px;
    font-size: 12.5px;
  }
  .ic {
    appearance: none;
    display: inline-grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: ${T.text2};
    cursor: pointer;
  }
  .ic:hover:not(:disabled) {
    background: ${T.hover};
    color: ${T.text};
  }
  .ic:disabled {
    color: ${T.text3};
    opacity: 0.5;
    cursor: not-allowed;
  }
  .ic.danger:hover {
    color: #c5221f;
  }
  .ic:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 1px;
  }
  .body {
    flex: 1;
    min-height: 120px;
    padding: 0 16px 14px;
  }
  .state {
    display: grid;
    place-items: center;
    min-height: 160px;
    font-size: 13px;
    color: ${T.text2};
    text-align: center;
  }
  .state.err {
    color: #a50e0e;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12.5px;
  }
  th {
    padding: 6px 8px;
    text-align: left;
    font-weight: 600;
    font-size: 11.5px;
    color: ${T.text2};
    border-bottom: 1px solid ${T.line};
    white-space: nowrap;
  }
  th.m {
    background: ${KIND.measure.bg};
  }
  td {
    padding: 5px 8px;
    border-bottom: 1px solid ${T.lineSoft};
    color: ${T.text};
    white-space: nowrap;
    max-width: 240px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .num {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .more {
    margin-top: 6px;
    font-size: 12px;
    color: ${T.text3};
  }
`;

interface Props {
  tile: TileDef;
  saved: SavedQuery | undefined;
  domain: string;
  viewLabel: string;
  refresh: number;
  // bộ lọc chung của dashboard áp được cho ô này (ô có bảng của trường) / không áp được
  filters?: {
    table: string;
    column: string;
    values: string[];
    label: string;
  }[];
  ignored?: string[];
  first: boolean;
  last: boolean;
  onChange: (t: TileDef) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
}

export default function Tile({
  tile,
  saved,
  domain,
  viewLabel,
  refresh,
  filters = [],
  ignored = [],
  first,
  last,
  onChange,
  onMove,
  onRemove,
}: Props) {
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!saved) return;
    let alive = true;
    setLoading(true);
    setError(null);
    api<Result>(`/api/v1/dictionary/${domain}/explore`, {
      method: 'POST',
      // bộ lọc của dashboard thay bộ lọc cùng cột của truy vấn đã lưu (như Looker: filter dashboard ghi đè)
      body: JSON.stringify({
        ...saved.query,
        filters: [
          ...(saved.query.filters || []).filter(
            (f) =>
              !filters.some(
                (x) => x.table === f.table && x.column === f.column,
              ),
          ),
          ...filters.map((x) => ({
            table: x.table,
            column: x.column,
            op: 'IN',
            values: x.values,
          })),
        ],
        limit: Math.min(saved.query.limit || 100, 500),
      }),
    })
      .then((r) => alive && setResult(r))
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [saved, domain, refresh, JSON.stringify(filters)]); // eslint-disable-line react-hooks/exhaustive-deps

  const title = tile.title || saved?.name || 'Ô không còn truy vấn';
  const exploreHref = saved
    ? `/explore?${new URLSearchParams(toParams(saved.query, domain)).toString()}`
    : undefined;

  let body: React.ReactNode;
  if (!saved) {
    body = (
      <div className="state err">
        <span>
          <WarningOutlined /> Truy vấn đã lưu của ô này đã bị xoá — xoá ô hoặc
          chọn truy vấn khác.
        </span>
      </div>
    );
  } else if (loading && !result) {
    body = (
      <div className="state">
        <Spin size="small" />
      </div>
    );
  } else if (error) {
    body = (
      <div className="state err">
        <span>
          <WarningOutlined /> {error}
        </span>
      </div>
    );
  } else if (result && tile.viz === 'table') {
    body = (
      <>
        <div style={{ overflowX: 'auto' }}>
          <table aria-label={title}>
            <thead>
              <tr>
                {result.columns.map((c) => (
                  <th
                    key={c.key}
                    className={
                      c.kind === 'measure'
                        ? 'm num'
                        : c.numeric
                          ? 'num'
                          : undefined
                    }
                  >
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.rows.slice(0, TABLE_ROWS).map((r, i) => (
                <tr key={i}>
                  {result.columns.map((c, j) => (
                    <td
                      key={c.key}
                      className={c.numeric ? 'num' : undefined}
                      title={String(r[j] ?? '')}
                    >
                      {formatCell(r[j], c)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {result.rows.length > TABLE_ROWS && (
          <div className="more">
            {TABLE_ROWS}/{result.rows.length.toLocaleString('vi-VN')} dòng — mở
            trong Khám phá để xem hết
          </div>
        )}
      </>
    );
  } else {
    body = (
      <ChartView result={result} stale={loading} bare viz={tile.viz as Viz} />
    );
  }

  return (
    <Card $w={tile.w} aria-label={title}>
      <header>
        <div className="t">
          <h3 title={title}>{title}</h3>
          <div className="s">
            {viewLabel}
            {saved
              ? ` · ${saved.query.metrics.length} chỉ tiêu · ${saved.query.dimensions.length} cột`
              : ''}
          </div>
          {(filters.length > 0 || ignored.length > 0) && (
            <div className="flt">
              {filters.map((f) => (
                <span key={f.label} className="on" title={f.values.join(', ')}>
                  {f.label}:{' '}
                  {f.values.length > 2
                    ? `${f.values.length} giá trị`
                    : f.values.join(', ')}
                </span>
              ))}
              {ignored.map((l) => (
                <span
                  key={l}
                  className="off"
                  title="Ô này không có bảng của trường lọc — giữ nguyên số liệu"
                >
                  không áp: {l}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="acts">
          <Select
            size="small"
            bordered={false}
            aria-label="Kiểu hiển thị"
            value={tile.viz}
            onChange={(viz: TileViz) => onChange({ ...tile, viz })}
            options={[
              ...VIZ.map((v) => ({ value: v.key, label: v.label })),
              { value: 'table', label: 'Bảng' },
            ]}
            dropdownMatchSelectWidth={false}
          />
          <Tooltip title={tile.w === 2 ? 'Thu về nửa hàng' : 'Giãn cả hàng'}>
            <button
              type="button"
              className="ic"
              aria-label={tile.w === 2 ? 'Thu về nửa hàng' : 'Giãn cả hàng'}
              onClick={() => onChange({ ...tile, w: tile.w === 2 ? 1 : 2 })}
            >
              <ColumnWidthOutlined />
            </button>
          </Tooltip>
          <Tooltip title="Đưa lên trước">
            <button
              type="button"
              className="ic"
              aria-label="Đưa lên trước"
              disabled={first}
              onClick={() => onMove(-1)}
            >
              <ArrowLeftOutlined />
            </button>
          </Tooltip>
          <Tooltip title="Đưa ra sau">
            <button
              type="button"
              className="ic"
              aria-label="Đưa ra sau"
              disabled={last}
              onClick={() => onMove(1)}
            >
              <ArrowRightOutlined />
            </button>
          </Tooltip>
          {exploreHref && (
            <Tooltip title="Mở trong Khám phá">
              <a
                className="ic"
                href={exploreHref}
                target="_blank"
                rel="noopener"
                aria-label="Mở trong Khám phá"
              >
                <CompassOutlined />
              </a>
            </Tooltip>
          )}
          <Popconfirm
            title="Bỏ ô này khỏi dashboard?"
            okText="Bỏ"
            cancelText="Huỷ"
            okButtonProps={{ danger: true }}
            onConfirm={onRemove}
          >
            <button type="button" className="ic danger" aria-label="Bỏ ô">
              <DeleteOutlined />
            </button>
          </Popconfirm>
        </div>
      </header>
      <div className="body">{body}</div>
    </Card>
  );
}
