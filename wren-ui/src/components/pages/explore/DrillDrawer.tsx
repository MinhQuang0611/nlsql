import styled from 'styled-components';
import { Drawer, Spin } from 'antd';
import DownloadOutlined from '@ant-design/icons/DownloadOutlined';
import CompassOutlined from '@ant-design/icons/CompassOutlined';
import WarningOutlined from '@ant-design/icons/WarningOutlined';
import LockOutlined from '@ant-design/icons/LockOutlined';
import { downloadCsv } from './DataView';
import { KIND, T } from './theme';
import { DrillResult, ResultColumn, formatCell } from './types';

// Danh sách phía sau một con số — như drill-down của Looker: bấm vào ô đo lường thì hiện các dòng (sinh viên, lượt học…)
// tạo nên con số đó, cùng bộ lọc, cùng điều kiện luôn lọc của chỉ tiêu và mặc định của chủ đề. API /explore/drill.
const Body = styled.div`
  display: grid;
  gap: 12px;
  .ctx {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 26px;
    padding: 2px 10px;
    border-radius: 999px;
    font-size: 12.5px;
    background: ${KIND.dimension.bg};
    color: ${KIND.dimension.fg};
  }
  .chip.m {
    background: ${KIND.measure.bg};
    color: ${KIND.measure.fg};
    font-weight: 600;
  }
  .note {
    font-size: 12.5px;
    color: ${T.text2};
  }
  .note.warn {
    color: #b06000;
  }
  .tbl {
    border: 1px solid ${T.line};
    border-radius: 8px;
    overflow: auto;
    max-height: calc(100vh - 260px);
  }
  table {
    width: 100%;
    border-collapse: separate;
    border-spacing: 0;
    font-size: 13px;
  }
  th {
    position: sticky;
    top: 0;
    z-index: 1;
    padding: 6px 10px;
    text-align: left;
    font-size: 12px;
    font-weight: 600;
    color: ${T.text};
    background: ${KIND.dimension.head};
    border-bottom: 1px solid ${T.line};
    white-space: nowrap;
  }
  th .tb {
    display: block;
    font-size: 11px;
    font-weight: 400;
    color: ${T.text2};
  }
  td {
    height: 30px;
    padding: 0 10px;
    border-bottom: 1px solid ${T.lineSoft};
    white-space: nowrap;
    color: ${T.text};
  }
  td.num {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  td.idx,
  th.idx {
    width: 44px;
    text-align: right;
    color: ${T.text3};
    font-size: 12px;
    background: #f8f9fa;
  }
`;

const Actions = styled.div`
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  .btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 14px;
    border: 1px solid ${T.line};
    border-radius: 999px;
    background: ${T.panel};
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    color: ${T.text};
    cursor: pointer;
  }
  .btn:hover:not(:disabled) {
    background: ${T.hover};
  }
  .btn:disabled {
    color: ${T.text3};
    cursor: not-allowed;
  }
  .btn:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 2px;
  }
`;

const show = (v: unknown, c?: ResultColumn) => formatCell(v, c);

interface Props {
  open: boolean;
  loading: boolean;
  error: string | null;
  data: DrillResult | null;
  context: { label: string; value: unknown }[];
  measure: { label: string; value: unknown } | null;
  onClose: () => void;
  onOpenQuery: (d: DrillResult) => void;
}

export default function DrillDrawer({
  open,
  loading,
  error,
  data,
  context,
  measure,
  onClose,
  onOpenQuery,
}: Props) {
  return (
    <Drawer
      title="Danh sách phía sau con số"
      visible={open}
      width={820}
      onClose={onClose}
      destroyOnClose
      className="kb-admin"
      footer={
        <Actions>
          <button
            type="button"
            className="btn"
            disabled={!data || !data.rows.length}
            onClick={() => data && downloadCsv(data, 'chi-tiet')}
          >
            <DownloadOutlined /> Tải CSV
          </button>
          <button
            type="button"
            className="btn"
            disabled={!data}
            onClick={() => data && onOpenQuery(data)}
          >
            <CompassOutlined /> Mở thành truy vấn
          </button>
        </Actions>
      }
    >
      <Body>
        <div className="ctx">
          {measure && (
            <span className="chip m">
              {measure.label}:{' '}
              {show(measure.value, { numeric: true } as ResultColumn)}
            </span>
          )}
          {context.map((c, i) => (
            <span key={i} className="chip">
              {c.label} = {show(c.value)}
            </span>
          ))}
        </div>
        {loading ? (
          <div style={{ display: 'grid', placeItems: 'center', padding: 48 }}>
            <Spin />
          </div>
        ) : error ? (
          <div className="note warn" role="alert">
            <WarningOutlined /> {error}
          </div>
        ) : data ? (
          <>
            <div className={`note${data.truncated ? ' warn' : ''}`}>
              {data.truncated
                ? `Hiện ${data.limit.toLocaleString('vi-VN')} dòng đầu — mở thành truy vấn để xem thêm hoặc lọc bớt.`
                : `${data.rows.length.toLocaleString('vi-VN')} dòng`}
              {data.metric.label !== measure?.label &&
                ` · các dòng của “${data.metric.label}” (tử số của tỉ lệ)`}
            </div>
            <div className="tbl">
              <table aria-label="Danh sách chi tiết">
                <thead>
                  <tr>
                    <th className="idx" />
                    {data.columns.map((c) => (
                      <th key={c.key} scope="col">
                        <span className="tb">{c.table_label}</span>
                        {c.pii && (
                          <LockOutlined
                            aria-label="Thông tin cá nhân"
                            style={{ marginRight: 4 }}
                          />
                        )}
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r, i) => (
                    <tr key={i}>
                      <td className="idx">{i + 1}</td>
                      {data.columns.map((c, j) => (
                        <td
                          key={c.key}
                          className={c.numeric ? 'num' : undefined}
                        >
                          {show(r[j], c)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : null}
      </Body>
    </Drawer>
  );
}
